// Downscale methods and pixel cleanup: the cases that used to be silently wrong.
//
//   node tools/test-scale.mjs
import fs from 'node:fs';
import path from 'node:path';
import { decodePng } from './png.mjs';
import { detectPixelGrid, downscale, snapToPixelGrid } from '../js/scale.js';
import { removeStrayPixels } from '../js/bgremove.js';
import { convertFrame, makeSettings } from '../js/pipeline.js';

const root = path.resolve(import.meta.dirname, '..');
const failures = [];
const check = (ok, message) => { if (!ok) failures.push(message); };

/* --------------------------------------------------- contrast is not box */
{
  const portrait = decodePng(fs.readFileSync(path.join(root, 'test', 'fixtures', 'portrait.png')));
  const box = downscale(portrait, 64, Math.round(64 * portrait.h / portrait.w), 'box');
  const contrast = downscale(portrait, box.w, box.h, 'contrast');
  let differ = 0;
  for (let i = 0; i < box.data.length; i++) if (box.data[i] !== contrast.data[i]) differ++;
  check(differ > 0, 'contrast: identical to box average (the contrast pass did nothing)');
}

/* ------------------------------------------- pixel grid with an offset */
// 20 x 16 cells of 6 px, shifted so the first grid line sits at x = 3, y = 3:
// what an upscaled sprite looks like after a careless crop.
const COLORS = [[20, 20, 40], [230, 80, 60], [90, 200, 120], [250, 240, 200]];
const CELLS_X = 20, CELLS_Y = 16, CELL = 6, PHASE = 3;
let seed = 7;
const rnd = () => { seed = (seed * 1103515245 + 12345) >>> 0; return seed >>> 16; };
const cells = Array.from({ length: CELLS_X * CELLS_Y }, () => rnd() % COLORS.length);
const W = CELLS_X * CELL - PHASE, H = CELLS_Y * CELL - PHASE;
const art = { w: W, h: H, data: new Uint8ClampedArray(W * H * 4) };
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const cx = Math.floor((x + CELL - PHASE) / CELL), cy = Math.floor((y + CELL - PHASE) / CELL);
    const c = COLORS[cells[cy * CELLS_X + cx]];
    const o = (y * W + x) * 4;
    art.data[o] = c[0]; art.data[o + 1] = c[1]; art.data[o + 2] = c[2]; art.data[o + 3] = 255;
  }
}

function matchesCells(img, label) {
  if (img.w !== CELLS_X || img.h !== CELLS_Y) {
    failures.push(`${label}: ${img.w}x${img.h}, expected ${CELLS_X}x${CELLS_Y}`);
    return;
  }
  let wrong = 0;
  for (let i = 0; i < cells.length; i++) {
    const c = COLORS[cells[i]];
    if (img.data[i * 4] !== c[0] || img.data[i * 4 + 1] !== c[1] || img.data[i * 4 + 2] !== c[2]) wrong++;
  }
  check(wrong === 0, `${label}: ${wrong} of ${cells.length} cells have the wrong colour`);
}

{
  const grid = detectPixelGrid(art);
  check(grid.found, 'grid: not found on upscaled pixel art');
  check(grid.scale === CELL, `grid: period ${grid.scale}, expected ${CELL}`);
  check(grid.offsetX === PHASE && grid.offsetY === PHASE, `grid: phase ${grid.offsetX},${grid.offsetY}, expected ${PHASE},${PHASE}`);
  const snapped = snapToPixelGrid(art);
  check(snapped.found, 'snap: grid not found');
  matchesCells(snapped.img, 'snap');

  // the whole pipeline, through Pixel Art Fixer, must land on the same cells
  const settings = makeSettings({
    scaleMethod: 'pixelart', targetPx: 128, keepThinLines: 0,
    palette: { mode: 'custom', colors: COLORS.map((c) => c.map((v) => v.toString(16).padStart(2, '0')).join('')) },
  });
  matchesCells(convertFrame(art, settings), 'pipeline pixelart');
}

/* ------------------------------------------- no grid in a smooth image */
{
  const w = 160, h = 120;
  const smooth = { w, h, data: new Uint8ClampedArray(w * h * 4) };
  let s = 99;
  for (let i = 0; i < w * h; i++) {
    s = (s * 1103515245 + 12345) >>> 0;
    const x = i % w, y = (i / w) | 0;
    const n = ((s >>> 16) % 24) - 12;
    smooth.data[i * 4] = (x * 255) / w + n;
    smooth.data[i * 4 + 1] = (y * 255) / h + n;
    smooth.data[i * 4 + 2] = 128 + n;
    smooth.data[i * 4 + 3] = 255;
  }
  const grid = detectPixelGrid(smooth);
  check(!grid.found, `grid: "found" period ${grid.scale} in a smooth noisy gradient`);
  // without a grid the fixer must fall back instead of sampling a made-up one
  const out = downscale(smooth, 40, 30, 'pixelart');
  check(out.w === 40 && out.h === 30, `pixelart fallback: ${out.w}x${out.h}, expected 40x30`);
}

/* ------------------------- many periods and phases, clean and noisy */
// Raw on-minus-off scoring used to pick multiples of the period (24 for 6);
// contrast scoring with a divisor tie-break must land on the period itself.
{
  const PALETTE = [[20, 20, 40], [230, 80, 60], [90, 200, 120], [250, 240, 200], [120, 60, 160], [200, 200, 40]];
  let s = 1;
  const r = () => { s = (s * 1103515245 + 12345) >>> 0; return s >>> 16; };
  let wrong = 0, total = 0;
  for (const cell of [2, 3, 4, 5, 6, 8, 12, 16]) {
    for (const noise of [0, 16]) {
      for (let t = 0; t < 3; t++) {
        const nx = 24, ny = 20, px = r() % cell, py = r() % cell;
        const ids = Array.from({ length: nx * ny }, () => r() % PALETTE.length);
        const w = nx * cell - px, h = ny * cell - py;
        const data = new Uint8ClampedArray(w * h * 4);
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const c = PALETTE[ids[Math.floor((y + py) / cell) * nx + Math.floor((x + px) / cell)]];
            const o = (y * w + x) * 4;
            for (let k = 0; k < 3; k++) data[o + k] = c[k] + ((r() % (2 * noise + 1)) - noise);
            data[o + 3] = 255;
          }
        }
        const g = detectPixelGrid({ w, h, data });
        total++;
        if (!g.found || g.scale !== cell || g.offsetX !== (cell - px) % cell || g.offsetY !== (cell - py) % cell) wrong++;
      }
    }
  }
  check(wrong === 0, `grid sweep: ${wrong} of ${total} synthetic grids detected wrongly`);
}

/* ------------------------------ photos and renders are not pixel art */
{
  const dir = path.join(root, 'test', 'fixtures');
  for (const name of fs.readdirSync(dir).filter((f) => f.endsWith('.png'))) {
    const g = detectPixelGrid(decodePng(fs.readFileSync(path.join(dir, name))));
    check(!g.found, `grid: "found" period ${g.scale} in ${name} (score ${g.score.toFixed(3)})`);
  }
}

/* ----------------------------------------- strays on the image border */
{
  const w = 8, h = 8;
  const img = { w, h, data: new Uint8ClampedArray(w * h * 4) };
  for (let i = 0; i < w * h; i++) img.data.set([200, 30, 30, 255], i * 4);
  img.data.set([30, 30, 200, 255], (3 * w + 0) * 4);     // left edge
  img.data.set([30, 30, 200, 255], (0 * w + 0) * 4);     // corner
  img.data.set([30, 200, 30, 255], (4 * w + 4) * 4);     // interior
  const out = removeStrayPixels(img, 1);
  for (const [x, y] of [[0, 3], [0, 0], [4, 4]]) {
    const o = (y * w + x) * 4;
    check(out.data[o] === 200 && out.data[o + 1] === 30 && out.data[o + 2] === 30 && out.data[o + 3] === 255,
      `strays: pixel ${x},${y} is ${Array.from(out.data.slice(o, o + 4))}, expected the surrounding red`);
  }

  // a notch in a silhouette is shape, not a hole: it must stay open
  const sil = { w, h, data: new Uint8ClampedArray(w * h * 4) };
  for (let y = 0; y < 4; y++) for (let x = 0; x < w; x++) sil.data.set([200, 30, 30, 255], (y * w + x) * 4);
  sil.data[(3 * w + 4) * 4 + 3] = 0;                     // gap on the lower edge of the shape
  const kept = removeStrayPixels(sil, 1);
  check(kept.data[(3 * w + 4) * 4 + 3] === 0, 'strays: filled a notch on the edge of a silhouette');
}

if (failures.length) {
  console.error(`scale: ${failures.length} failure(s)`);
  for (const line of failures) console.error('  ' + line);
  process.exit(1);
}
console.log('scale: contrast, pixel grid (offset, fallback) and border strays ok');
