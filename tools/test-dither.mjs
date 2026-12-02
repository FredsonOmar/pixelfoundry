// Quantiser details that a visual smoke test would not catch.
//
//   node tools/test-dither.mjs
import fs from 'node:fs';
import path from 'node:path';
import { decodePng } from './png.mjs';
import {
  blueNoiseMap, bundledBlueNoise, compilePalette, extractPalette, nearestIndex, PSX_DITHER, quantize, quantizeBits,
} from '../js/dither.js';
import { downscale } from '../js/scale.js';
import { SRGB_TO_LINEAR, hexToRgb, rgbToOklab } from '../js/color.js';

const failures = [];
const check = (ok, message) => { if (!ok) failures.push(message); };

/* ----------------------- the shipped blue noise is blueNoiseMap(64) */
{
  const fresh = blueNoiseMap(64);
  const shipped = bundledBlueNoise();
  let differ = 0;
  for (let i = 0; i < fresh.length; i++) if (fresh[i] !== shipped[i]) differ++;
  check(shipped.length === fresh.length && differ === 0,
    `blue noise: ${differ} of ${fresh.length} thresholds differ; run node tools/gen-bluenoise.mjs`);
  const ranks = new Set(Array.from(shipped, (v) => Math.round(v * shipped.length - 0.5)));
  check(ranks.size === shipped.length, `blue noise: ${ranks.size} distinct ranks, expected ${shipped.length}`);
}

/* ---------------- memoised matching gives the same answer as a scan */
{
  const pal = compilePalette(['1d2b53', '7e2553', '008751', 'ab5236', '5f574f', 'c2c3c7', 'fff1e8', 'ff004d']);
  const w = 64, h = 64;
  const img = { w, h, data: new Uint8ClampedArray(w * h * 4) };
  let s = 3;
  for (let i = 0; i < w * h; i++) {
    s = (s * 1103515245 + 12345) >>> 0;
    img.data[i * 4] = s >>> 24; img.data[i * 4 + 1] = (s >>> 16) & 255; img.data[i * 4 + 2] = (s >>> 8) & 255;
    img.data[i * 4 + 3] = 255;
  }
  // repeat the first half so the memo is actually hit
  img.data.copyWithin(w * h * 2, 0, w * h * 2);
  const out = quantize(img, pal, { method: 'none' });
  const lab = [0, 0, 0];
  let differ = 0;
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    rgbToOklab(SRGB_TO_LINEAR[img.data[o]], SRGB_TO_LINEAR[img.data[o + 1]], SRGB_TO_LINEAR[img.data[o + 2]], lab);
    const p = nearestIndex(lab, pal, 1, 1);
    if (out.data[o] !== pal.rgb[p * 3] || out.data[o + 1] !== pal.rgb[p * 3 + 1] || out.data[o + 2] !== pal.rgb[p * 3 + 2]) differ++;
  }
  check(differ === 0, `quantize none: ${differ} pixels differ from a plain palette scan`);
}

/* ------------------------------------ 15-bit direct colour, PS1 dither */
{
  const w = 64, h = 64;
  const img = { w, h, data: new Uint8ClampedArray(w * h * 4) };
  let s = 11;
  for (let i = 0; i < w * h; i++) {
    s = (s * 1103515245 + 12345) >>> 0;
    img.data[i * 4] = s >>> 24; img.data[i * 4 + 1] = (s >>> 16) & 255; img.data[i * 4 + 2] = (s >>> 8) & 255;
    img.data[i * 4 + 3] = 255;
  }
  // levels expand by bit replication: 0 -> 0, 16 -> 132, 31 -> 255
  const expand = (v5) => (v5 << 3) | (v5 >> 2);
  check(expand(31) === 255 && expand(16) === 132, 'rgb15: bit replication helper is wrong');

  // psx-spx: add the table offset for (x & 3, y & 3), saturate to 0..255, divide by 8
  const psx = quantizeBits(img, 5, { method: 'psx' });
  let wrong = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) {
        const v = Math.min(255, Math.max(0, img.data[o + c] + PSX_DITHER[(y & 3) * 4 + (x & 3)]));
        if (psx.data[o + c] !== expand(v >> 3)) wrong++;
      }
    }
  }
  check(wrong === 0, `rgb15 psx: ${wrong} channel values differ from the console's add-saturate-truncate`);

  for (const method of ['none', 'psx', 'bayer4', 'fs']) {
    const out = quantizeBits(img, 5, { method });
    const levels = new Set();
    for (let i = 0; i < out.data.length; i += 4) for (let c = 0; c < 3; c++) levels.add(out.data[i + c]);
    const stray = [...levels].filter((v) => v !== expand(v >> 3));
    check(stray.length === 0 && levels.size <= 32, `rgb15 ${method}: ${levels.size} levels, ${stray.length} not on the 5-bit grid`);
  }

  // error diffusion keeps the average tone of a flat mid grey between two levels
  const flat = { w: 32, h: 32, data: new Uint8ClampedArray(32 * 32 * 4).fill(127) };
  const fs = quantizeBits(flat, 5, { method: 'fs' });
  let sum = 0;
  for (let i = 0; i < fs.data.length; i += 4) sum += fs.data[i];
  const mean = sum / (32 * 32);
  check(Math.abs(mean - 127) < 2, `rgb15 fs: flat grey 127 averages ${mean.toFixed(2)}`);
  const levels = new Set(Array.from({ length: 32 * 32 }, (_, i) => fs.data[i * 4]));
  check(levels.size === 2, `rgb15 fs: flat grey should alternate between 2 levels, got ${levels.size}`);
}

/* ------------------------------------------- automatic palette quality */
// Error from each pixel to its nearest palette colour, in Oklab ×100 (~ΔE).
// Clustering in linear RGB scored p95 8.74 on these cases, in Oklab 6.71;
// the bound sits between them, so a regression to the old space fails.
{
  const root = path.resolve(import.meta.dirname, '..');
  const lab = (r, g, b) => rgbToOklab(SRGB_TO_LINEAR[r], SRGB_TO_LINEAR[g], SRGB_TO_LINEAR[b], [0, 0, 0]);
  let p95sum = 0, cases = 0;
  for (const name of ['portrait.png', 'landscape.png', 'sprite.png', 'sheet.png']) {
    const src = decodePng(fs.readFileSync(path.join(root, 'test', 'fixtures', name)));
    const k = Math.min(1, 160 / Math.max(src.w, src.h));
    const img = downscale(src, Math.round(src.w * k), Math.round(src.h * k), 'box');
    for (const count of [4, 8, 16, 32]) {
      const hexes = extractPalette(img, count);
      check(hexes.length === count, `palette ${name}: asked ${count} colours, got ${hexes.length}`);
      const pal = hexes.map((hex) => lab(...hexToRgb(hex)));
      const errs = [];
      for (let i = 0; i < img.data.length; i += 4) {
        if (img.data[i + 3] < 16) continue;
        const p = lab(img.data[i], img.data[i + 1], img.data[i + 2]);
        let best = Infinity;
        for (const q of pal) best = Math.min(best, (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2);
        errs.push(Math.sqrt(best) * 100);
      }
      errs.sort((a, b) => a - b);
      p95sum += errs[Math.floor(errs.length * 0.95)];
      cases++;
    }
  }
  const p95 = p95sum / cases;
  check(p95 < 7.7, `palette: average 95th-percentile error ${p95.toFixed(2)}, expected under 7.7`);
}

if (failures.length) {
  console.error(`dither: ${failures.length} failure(s)`);
  for (const line of failures) console.error('  ' + line);
  process.exit(1);
}
console.log('dither: shipped blue noise matches blueNoiseMap(64), memoised matching matches a palette scan, 15-bit colour follows the PS1 GPU, palette quality holds');
