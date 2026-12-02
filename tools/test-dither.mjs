// Quantiser details that a visual smoke test would not catch.
//
//   node tools/test-dither.mjs
import { blueNoiseMap, bundledBlueNoise, compilePalette, nearestIndex, quantize } from '../js/dither.js';
import { SRGB_TO_LINEAR, rgbToOklab } from '../js/color.js';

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

if (failures.length) {
  console.error(`dither: ${failures.length} failure(s)`);
  for (const line of failures) console.error('  ' + line);
  process.exit(1);
}
console.log('dither: shipped blue noise matches blueNoiseMap(64), memoised matching matches a palette scan');
