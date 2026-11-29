// The fast filter paths must agree with the obvious implementations, byte for
// byte. These references are deliberately naive: they are the spec, the shipped
// code is the optimisation (sliding windows, tabulated weights, interior fast
// path). If a future "faster" version drifts, this fails.
//
//   node tools/test-filters.mjs
import fs from 'node:fs';
import path from 'node:path';
import { decodePng } from './png.mjs';
import { bilateral, blur, kuwahara, median, sharpen } from '../js/filters.js';

const root = path.resolve(import.meta.dirname, '..');
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/* ------------------------------------------------------------- references */

function refMedian(img, r) {
  const { w, h, data } = img;
  const out = new Uint8ClampedArray(data);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const vals = [[], [], []];
      // per-sample clamping, exactly as the shipped filter reads the window
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          const o = (clamp(y + dy, 0, h - 1) * w + clamp(x + dx, 0, w - 1)) * 4;
          for (let c = 0; c < 3; c++) vals[c].push(data[o + c]);
        }
      }
      const o = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) {
        vals[c].sort((a, b) => a - b);
        out[o + c] = vals[c][vals[c].length >> 1];
      }
    }
  }
  return out;
}

function refBlur(img, r) {
  const { w, h, data } = img;
  let cur = new Uint8ClampedArray(data);
  // the shipped blur applies the box twice per axis, so the reference does too
  for (const horizontal of [true, false, true, false]) {
    const next = new Uint8ClampedArray(cur.length);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let r0 = 0, g0 = 0, b0 = 0, a0 = 0;
        for (let d = -r; d <= r; d++) {
          const sx = horizontal ? clamp(x + d, 0, w - 1) : x;
          const sy = horizontal ? y : clamp(y + d, 0, h - 1);
          const o = (sy * w + sx) * 4;
          const a = cur[o + 3] / 255;
          r0 += cur[o] * a; g0 += cur[o + 1] * a; b0 += cur[o + 2] * a; a0 += a;
        }
        const o = (y * w + x) * 4;
        next[o] = a0 > 0 ? r0 / a0 : 0;
        next[o + 1] = a0 > 0 ? g0 / a0 : 0;
        next[o + 2] = a0 > 0 ? b0 / a0 : 0;
        next[o + 3] = cur[o + 3];
      }
    }
    cur = next;
  }
  return cur;
}

function refBilateral(img, r, sigma) {
  const { w, h, data } = img;
  const out = new Uint8ClampedArray(data);
  const cs = 2 * sigma * sigma;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      if (data[o + 3] === 0) continue;
      let r0 = 0, g0 = 0, b0 = 0, wsum = 0;
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          const so = (clamp(y + dy, 0, h - 1) * w + clamp(x + dx, 0, w - 1)) * 4;
          const dr = data[so] - data[o], dg = data[so + 1] - data[o + 1], db = data[so + 2] - data[o + 2];
          const wgt = Math.exp(-(dx * dx + dy * dy) / 4 - (dr * dr + dg * dg + db * db) / cs);
          r0 += data[so] * wgt; g0 += data[so + 1] * wgt; b0 += data[so + 2] * wgt; wsum += wgt;
        }
      }
      out[o] = r0 / wsum; out[o + 1] = g0 / wsum; out[o + 2] = b0 / wsum;
    }
  }
  return out;
}

function refKuwahara(img, r) {
  const { w, h, data } = img;
  const out = new Uint8ClampedArray(data);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      let bestVar = Infinity, best = [0, 0, 0];
      for (let q = 0; q < 4; q++) {
        const x0 = q % 2 === 0 ? x - r : x;
        const y0 = q < 2 ? y - r : y;
        let sr = 0, sg = 0, sb = 0, sl = 0, sl2 = 0, n = 0;
        for (let dy = 0; dy <= r; dy++) {
          for (let dx = 0; dx <= r; dx++) {
            const so = (clamp(y0 + dy, 0, h - 1) * w + clamp(x0 + dx, 0, w - 1)) * 4;
            sr += data[so]; sg += data[so + 1]; sb += data[so + 2];
            const l = 0.2126 * data[so] + 0.7152 * data[so + 1] + 0.0722 * data[so + 2];
            sl += l; sl2 += l * l; n++;
          }
        }
        const mean = sl / n;
        const variance = sl2 / n - mean * mean;
        if (variance < bestVar) { bestVar = variance; best = [sr / n, sg / n, sb / n]; }
      }
      out[o] = best[0]; out[o + 1] = best[1]; out[o + 2] = best[2];
    }
  }
  return out;
}

/* ------------------------------------------------------------------- cases */

const failures = [];
/**
 * Compare two RGBA buffers. `tolerance` allows the one-unit rounding a sliding
 * window can introduce; pixels that are essentially transparent are skipped
 * because premultiplied colour divided by a near-zero alpha is noise, not image.
 */
const same = (label, got, ref, alpha, tolerance = 0) => {
  if (got.length !== ref.length) { failures.push(`${label}: length`); return; }
  let diff = 0, worst = 0;
  for (let i = 0; i < got.length; i += 4) {
    if (alpha && alpha[i + 3] < 8) continue;
    for (let c = 0; c < 4; c++) {
      const d = Math.abs(got[i + c] - ref[i + c]);
      if (d > tolerance) { diff++; worst = Math.max(worst, d); }
    }
  }
  if (diff) failures.push(`${label}: ${diff} bytes differ (max ${worst})`);
};

const fixtures = ['portrait.png', 'gradient.png', 'sprite.png'].map((name) => {
  const img = decodePng(fs.readFileSync(path.join(root, 'test', 'fixtures', name)));
  // small enough for the references, big enough to include borders and interior
  const w = Math.min(img.w, 24), h = Math.min(img.h, 18);
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const s = (y * img.w + x) * 4;
      const d = (y * w + x) * 4;
      for (let c = 0; c < 4; c++) data[d + c] = img.data[s + c];
    }
  }
  return { name, img: { w, h, data } };
});

for (const { name, img } of fixtures) {
  for (const r of [1, 2, 3]) {
    same(`${name} median r${r}`, median(img, r).data, refMedian(img, r));
    same(`${name} blur r${r}`, blur(img, r).data, refBlur(img, r));
    same(`${name} kuwahara r${r}`, kuwahara(img, r).data, refKuwahara(img, r));
  }
  same(`${name} bilateral r2`, bilateral(img, 2, 40).data, refBilateral(img, 2, 40));
  same(`${name} bilateral r3 s60`, bilateral(img, 3, 60).data, refBilateral(img, 3, 60));
  same(`${name} sharpen`, sharpen(img, 1, 0.5).data, (() => {
    const bl = refBlur(img, 1);
    const out = new Uint8ClampedArray(img.data);
    for (let i = 0; i < img.data.length; i += 4) {
      if (img.data[i + 3] === 0) continue;
      for (let c = 0; c < 3; c++) {
        out[i + c] = clamp(img.data[i + c] + (img.data[i + c] - bl[i + c]) * 0.5, 0, 255);
      }
    }
    return out;
  })());
}

if (failures.length) {
  console.error(`filters: ${failures.length} mismatch(es) against the reference implementations`);
  for (const line of failures) console.error('  ' + line);
  process.exit(1);
}
console.log('filters: median, blur, kuwahara, bilateral and sharpen match their reference byte for byte');
