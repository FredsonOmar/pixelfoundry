// Downscaling strategies: nearest, box, K-centroid, Contrast, Pixel Art Fixer.

import { SRGB_TO_LINEAR, linearToByte } from './color.js';

export const SCALE_METHODS = [
  { id: 'kcentroid', name: 'K-centroid (flat colour blocks)' },
  { id: 'nearest', name: 'Nearest neighbour' },
  { id: 'box', name: 'Box average' },
  { id: 'contrast', name: 'Contrast (keep edges)' },
  { id: 'pixelart', name: 'Pixel Art Fixer (find the grid)' },
];

function forEachBlock(sw, sh, tw, th, fn) {
  const sx = sw / tw, sy = sh / th;
  for (let y = 0; y < th; y++) {
    const y0 = y * sy, y1 = y0 + sy;
    const iy0 = Math.max(0, Math.floor(y0)), iy1 = Math.min(sh, Math.ceil(y1));
    for (let x = 0; x < tw; x++) {
      const x0 = x * sx, x1 = x0 + sx;
      const ix0 = Math.max(0, Math.floor(x0)), ix1 = Math.min(sw, Math.ceil(x1));
      fn(x, y, ix0, ix1, iy0, iy1, x0, x1, y0, y1);
    }
  }
}

function boxAverage(src, sw, sh, tw, th) {
  const out = new Uint8ClampedArray(tw * th * 4);
  forEachBlock(sw, sh, tw, th, (x, y, ix0, ix1, iy0, iy1, x0, x1, y0, y1) => {
    let r = 0, g = 0, b = 0, a = 0, wsum = 0;
    for (let sy = iy0; sy < iy1; sy++) {
      const wy = Math.min(sy + 1, y1) - Math.max(sy, y0);
      if (wy <= 0) continue;
      for (let sxx = ix0; sxx < ix1; sxx++) {
        const wx = Math.min(sxx + 1, x1) - Math.max(sxx, x0);
        if (wx <= 0) continue;
        const wgt = wx * wy;
        const o = (sy * sw + sxx) * 4;
        const alpha = src[o + 3] / 255;
        r += SRGB_TO_LINEAR[src[o]] * wgt * alpha;
        g += SRGB_TO_LINEAR[src[o + 1]] * wgt * alpha;
        b += SRGB_TO_LINEAR[src[o + 2]] * wgt * alpha;
        a += alpha * wgt;
        wsum += wgt;
      }
    }
    const o = (y * tw + x) * 4;
    const al = wsum > 0 ? a / wsum : 0;
    if (a > 0) {
      out[o] = linearToByte(r / a);
      out[o + 1] = linearToByte(g / a);
      out[o + 2] = linearToByte(b / a);
    }
    out[o + 3] = Math.round(al * 255);
  });
  return { w: tw, h: th, data: out };
}

function nearestScale(src, sw, sh, tw, th) {
  const out = new Uint8ClampedArray(tw * th * 4);
  const sx = sw / tw, sy = sh / th;
  for (let y = 0; y < th; y++) {
    const srcY = Math.min(sh - 1, Math.floor(y * sy + sy / 2));
    for (let x = 0; x < tw; x++) {
      const srcX = Math.min(sw - 1, Math.floor(x * sx + sx / 2));
      const si = (srcY * sw + srcX) * 4, o = (y * tw + x) * 4;
      out[o] = src[si]; out[o + 1] = src[si + 1]; out[o + 2] = src[si + 2]; out[o + 3] = src[si + 3];
    }
  }
  return { w: tw, h: th, data: out };
}

/** Two-mean clustering inside every output cell: keeps flat fills, drops mush. */
function kcentroidScale(src, sw, sh, tw, th) {
  const out = new Uint8ClampedArray(tw * th * 4);
  const sx = sw / tw, sy = sh / th;
  const maxSamples = 36;
  for (let y = 0; y < th; y++) {
    for (let x = 0; x < tw; x++) {
      const x0 = x * sx, x1 = x0 + sx, y0 = y * sy, y1 = y0 + sy;
      const stepX = Math.max(1, (x1 - x0) / 6), stepY = Math.max(1, (y1 - y0) / 6);
      const samples = [];
      for (let sy2 = y0 + 0.5; sy2 < y1; sy2 += stepY) {
        for (let sx2 = x0 + 0.5; sx2 < x1; sx2 += stepX) {
          const ix = Math.min(sw - 1, Math.max(0, Math.floor(sx2)));
          const iy = Math.min(sh - 1, Math.max(0, Math.floor(sy2)));
          const o = (iy * sw + ix) * 4;
          if (src[o + 3] < 8) continue;
          samples.push([SRGB_TO_LINEAR[src[o]], SRGB_TO_LINEAR[src[o + 1]], SRGB_TO_LINEAR[src[o + 2]], src[o + 3] / 255]);
          if (samples.length >= maxSamples) break;
        }
        if (samples.length >= maxSamples) break;
      }
      const o = (y * tw + x) * 4;
      if (!samples.length) { out[o + 3] = 0; continue; }
      // Alpha coverage
      let aSum = 0, aCount = 0;
      for (const s of samples) { aSum += s[3]; aCount++; }
      const coverage = aSum / Math.max(1, Math.ceil(((x1 - x0) * (y1 - y0)) / (stepX * stepY)));
      // k=2 in linear space, deterministic initialisation on luminance
      let minL = Infinity, maxL = -Infinity, minP = samples[0], maxP = samples[0];
      for (const s of samples) {
        const L = 0.2126 * s[0] + 0.7152 * s[1] + 0.0722 * s[2];
        if (L < minL) { minL = L; minP = s; }
        if (L > maxL) { maxL = L; maxP = s; }
      }
      const c0 = [minP[0], minP[1], minP[2], 0];
      const c1 = [maxP[0], maxP[1], maxP[2], 0];
      for (let it = 0; it < 3; it++) {
        const acc = [[0, 0, 0, 0], [0, 0, 0, 0]];
        for (const s of samples) {
          const d0 = (s[0] - c0[0]) ** 2 + (s[1] - c0[1]) ** 2 + (s[2] - c0[2]) ** 2;
          const d1 = (s[0] - c1[0]) ** 2 + (s[1] - c1[1]) ** 2 + (s[2] - c1[2]) ** 2;
          const t = d0 <= d1 ? 0 : 1;
          acc[t][0] += s[0]; acc[t][1] += s[1]; acc[t][2] += s[2]; acc[t][3]++;
        }
        for (let k = 0; k < 2; k++) {
          if (acc[k][3]) {
            const c = k === 0 ? c0 : c1;
            c[0] = acc[k][0] / acc[k][3]; c[1] = acc[k][1] / acc[k][3]; c[2] = acc[k][2] / acc[k][3];
            c[3] = acc[k][3];
          } else {
            (k === 0 ? c0 : c1)[3] = 0;
          }
        }
      }
      // Prefer the cluster that covers most of the cell; average on a tie.
      const pick = c0[3] >= c1[3] ? c0 : c1;
      out[o] = linearToByte(pick[0]);
      out[o + 1] = linearToByte(pick[1]);
      out[o + 2] = linearToByte(pick[2]);
      out[o + 3] = Math.round(Math.min(1, coverage) * 255);
    }
  }
  return { w: tw, h: th, data: out };
}

/** Box average + local contrast around the cell mean. */
function contrastScale(src, sw, sh, tw, th, amount = 1) {
  const base = boxAverage(src, sw, sh, tw, th);
  const out = new Uint8ClampedArray(base.data);
  // Second pass: per-pixel local range (3x3 on the small image) to boost edges.
  const { w, h } = base;
  const lum = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    lum[i] = 0.2126 * base.data[o] + 0.7152 * base.data[o + 1] + 0.0722 * base.data[o + 2];
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let lo = 255, hi = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const v = lum[ny * w + nx];
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
      }
      const o = (y * w + x) * 4;
      const l = lum[y * w + x];
      const mid = (lo + hi) / 2;
      const k = 1 + (amount - 1) * (1 - Math.min(1, (hi - lo) / 90));
      const nl = Math.max(0, Math.min(255, mid + (l - mid) * k));
      if (base.data[o + 3] === 0) continue;
      const scale = l > 0.5 ? nl / l : 1;
      out[o] = Math.max(0, Math.min(255, base.data[o] * scale));
      out[o + 1] = Math.max(0, Math.min(255, base.data[o + 1] * scale));
      out[o + 2] = Math.max(0, Math.min(255, base.data[o + 2] * scale));
    }
  }
  return { w, h, data: out };
}

/** Estimate the pixel-art grid period of an already "pixelated" image. */
export function detectPixelGrid(img, maxScale = 24) {
  const { w, h, data } = img;
  const colEnergy = new Float32Array(w);
  const rowEnergy = new Float32Array(h);
  for (let y = 1; y < h; y++) {
    for (let x = 1; x < w; x++) {
      const o = (y * w + x) * 4, p = ((y - 1) * w + x) * 4, q = (y * w + x - 1) * 4;
      const d = Math.abs(data[o] - data[p]) + Math.abs(data[o + 1] - data[p + 1]) + Math.abs(data[o + 2] - data[p + 2]);
      const d2 = Math.abs(data[o] - data[q]) + Math.abs(data[o + 1] - data[q + 1]) + Math.abs(data[o + 2] - data[q + 2]);
      rowEnergy[y] += d;
      colEnergy[x] += d2;
    }
  }
  const score = (arr, period) => {
    let on = 0, off = 0, nOn = 0, nOff = 0;
    for (let i = 0; i < arr.length; i++) {
      if (i % period === 0) { on += arr[i]; nOn++; } else { off += arr[i]; nOff++; }
    }
    return nOn && nOff ? on / nOn - off / nOff : 0;
  };
  let best = 1, bestScore = -Infinity;
  for (let p = 2; p <= Math.min(maxScale, Math.floor(w / 2)); p++) {
    const s = score(colEnergy, p) + score(rowEnergy, p);
    if (s > bestScore) { bestScore = s; best = p; }
  }
  return { scale: best, score: bestScore };
}

function pixelArtFix(src, sw, sh, tw, th) {
  const { scale } = detectPixelGrid({ w: sw, h: sh, data: src });
  // Snap the detected grid onto the requested output size.
  const snappedW = Math.max(1, Math.round(sw / scale));
  const snappedH = Math.max(1, Math.round(sh / scale));
  const aligned = nearestScale(src, sw, sh, snappedW, snappedH);
  if (snappedW === tw && snappedH === th) return aligned;
  return nearestScale(aligned.data, snappedW, snappedH, tw, th);
}

export function downscale(img, tw, th, method = 'kcentroid') {
  const { w, h, data } = img;
  tw = Math.max(1, Math.round(tw));
  th = Math.max(1, Math.round(th));
  if (tw === w && th === h) return { w, h, data: new Uint8ClampedArray(data) };
  switch (method) {
    case 'nearest': return nearestScale(data, w, h, tw, th);
    case 'box': return boxAverage(data, w, h, tw, th);
    case 'contrast': return contrastScale(data, w, h, tw, th);
    case 'pixelart': return pixelArtFix(data, w, h, tw, th);
    default: return kcentroidScale(data, w, h, tw, th);
  }
}

/** Nearest-neighbour integer upscale, used for previews and export. */
export function upscaleNearest(img, factor) {
  factor = Math.max(1, Math.round(factor));
  const { w, h, data } = img;
  const ow = w * factor, oh = h * factor;
  const out = new Uint8ClampedArray(ow * oh * 4);
  for (let y = 0; y < oh; y++) {
    const sy = (y / factor) | 0;
    for (let x = 0; x < ow; x++) {
      const sx = (x / factor) | 0;
      const si = (sy * w + sx) * 4, o = (y * ow + x) * 4;
      out[o] = data[si]; out[o + 1] = data[si + 1]; out[o + 2] = data[si + 2]; out[o + 3] = data[si + 3];
    }
  }
  return { w: ow, h: oh, data: out };
}
