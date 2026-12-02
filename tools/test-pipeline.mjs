// Visual smoke test: renders the fixtures through several presets into test/out/.
import fs from 'node:fs';
import path from 'node:path';
import { decodePng, encodePng } from './png.mjs';
import {
  convertFrame, makeSettings, paletteForFrames, paletteThumbnails, PRESETS, targetSize,
} from '../js/pipeline.js';
import { STYLES } from '../js/styles.js';
import { upscaleNearest, downscale } from '../js/scale.js';

const root = path.resolve(import.meta.dirname, '..');
const fixtures = path.join(root, 'test', 'fixtures');
const outDir = path.join(root, 'test', 'out');
fs.mkdirSync(outDir, { recursive: true });

function load(name) {
  return decodePng(fs.readFileSync(path.join(fixtures, name)));
}

/** Lay out labelled tiles side by side on a checkerboard. */
function montage(tiles, scale = 3) {
  const pad = 8;
  const up = tiles.map((t) => {
    if (!t.img) return null;
    const s = t.scale || scale;
    if (s >= 1) return upscaleNearest(t.img, s);
    return downscale(t.img, Math.max(1, Math.round(t.img.w * s)), Math.max(1, Math.round(t.img.h * s)), 'box');
  });
  const width = up.reduce((a, t) => a + (t ? t.w : 0) + pad, pad);
  const height = Math.max(...up.map((t) => (t ? t.h : 0))) + pad * 2;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      const c = ((x >> 3) + (y >> 3)) & 1 ? 60 : 40;
      data[o] = c; data[o + 1] = c; data[o + 2] = c + 4; data[o + 3] = 255;
    }
  }
  let x0 = pad;
  up.forEach((t, i) => {
    if (!t) return;
    for (let y = 0; y < t.h; y++) {
      for (let x = 0; x < t.w; x++) {
        const s = (y * t.w + x) * 4;
        const a = t.data[s + 3] / 255;
        if (!a) continue;
        const o = ((y + pad) * width + (x + x0)) * 4;
        for (let c = 0; c < 3; c++) data[o + c] = t.data[s + c] * a + data[o + c] * (1 - a);
      }
    }
    x0 += t.w + pad;
    void i;
  });
  return { w: width, h: height, data };
}

function run(label, frame, settings) {
  const t = Date.now();
  const res = convertFrame(frame, makeSettings(settings));
  const ms = Date.now() - t;
  console.log(`${label.padEnd(28)} ${res.w}x${res.h}  ${res.colors} colours  ${ms} ms`);
  return res;
}

const portrait = load('portrait.png');
const landscape = load('landscape.png');

console.log('source', portrait.w, portrait.h, landscape.w, landscape.h);

const tiles = [];
tiles.push({ img: portrait, scale: 0.28 });

const cases = [
  ['auto16 none 128', { targetPx: 128, palette: { mode: 'auto', count: 16 }, dither: { method: 'none' } }],
  ['auto16 fs 128', { targetPx: 128, palette: { mode: 'auto', count: 16 }, dither: { method: 'fs' } }],
  ['auto16 bayer4 128', { targetPx: 128, palette: { mode: 'auto', count: 16 }, dither: { method: 'bayer4' } }],
  ['pico8 fs 128', { targetPx: 128, palette: { mode: 'preset', id: 'pico8' }, dither: { method: 'fs' } }],
  ['gameboy bayer8', { targetPx: 128, palette: { mode: 'preset', id: 'gb-dmg' }, dither: { method: 'bayer8', strength: 0.9 } }],
  ['auto32 kuwahara', { targetPx: 96, palette: { mode: 'auto', count: 32 }, filters: { kuwahara: 2, median: 1 } }],
  ['bluenoise 2bit', { targetPx: 128, palette: { mode: 'custom', colors: ['000000', 'ffffff'] }, dither: { method: 'bluenoise' } }],
];

for (const [label, settings] of cases) {
  const res = run(label, portrait, settings);
  tiles.push({ img: res, scale: Math.max(1, Math.round(216 / Math.max(res.w, res.h))) });
}

for (const preset of PRESETS) {
  const res = run('preset ' + preset.name, landscape, { ...preset.settings, targetPx: Math.min(128, preset.settings.targetPx || 128) });
  tiles.push({ img: res, scale: Math.max(1, Math.round(216 / Math.max(res.w, res.h))) });
}

// Styles get their own row: each one must produce pixels, and a style that
// declares a small palette must not smuggle extra colours back in.
let styleFailures = 0;
const styleTiles = [];
for (const style of STYLES) {
  const settings = makeSettings(style.settings);
  const res = convertFrame(landscape, settings);
  const limit = settings.palette.mode === 'auto'
    ? settings.palette.count + 2
    : null;
  const ok = res.w > 0 && res.h > 0 && res.colors > 0 && (limit === null || res.colors <= limit + 6);
  if (!ok) {
    styleFailures++;
    console.log(`style ${style.id.padEnd(10)} FAILED  ${res.w}x${res.h}  ${res.colors} colours (limit ${limit})`);
  } else {
    console.log(`style ${style.id.padEnd(10)} ${String(res.w).padStart(4)}x${res.h}  ${String(res.colors).padStart(3)} colours`);
  }
  styleTiles.push({ img: res, scale: Math.max(1, Math.round(120 / Math.max(res.w, res.h))) });
}
if (styleFailures) {
  console.error(`${styleFailures} style(s) failed`);
  process.exitCode = 1;
}
const styleSheet = montage(styleTiles, 1);
fs.writeFileSync(path.join(outDir, 'styles.png'), encodePng(styleSheet));
console.log('wrote', path.join(outDir, 'styles.png'), styleSheet.w + 'x' + styleSheet.h);

const m = montage(tiles, 2);
fs.writeFileSync(path.join(outDir, 'montage.png'), encodePng(m));
console.log('wrote', path.join(outDir, 'montage.png'), m.w + 'x' + m.h);

// The app keeps the batch at output size and rebuilds the shared palette from
// that; it must be the palette the full sources give, with or without a key.
for (const bg of [{ enabled: false }, { enabled: true, mode: 'quick', tolerance: 0.12 }]) {
  const settings = makeSettings({ targetPx: 96, palette: { mode: 'auto', count: 12 }, bg });
  const full = paletteForFrames([portrait, landscape], settings);
  const thumbs = paletteForFrames(paletteThumbnails([portrait, landscape], settings), settings);
  if (full.join() !== thumbs.join()) {
    console.error(`shared palette from thumbnails differs (bg ${bg.enabled ? 'on' : 'off'}): ${full.join()} vs ${thumbs.join()}`);
    process.exitCode = 1;
  }
}
console.log('shared palette: thumbnails give the same colours as the full frames');

// single large output for inspection
const big = convertFrame(portrait, makeSettings({ targetPx: 96, palette: { mode: 'auto', count: 16 }, dither: { method: 'fs' } }));
fs.writeFileSync(path.join(outDir, 'portrait-auto16-fs.png'), encodePng(upscaleNearest(big, 6)));
console.log('target size check', JSON.stringify(targetSize(1200, 900, 96)));
