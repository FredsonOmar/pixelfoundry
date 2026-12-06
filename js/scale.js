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
      // Prefer the cluster that covers most of the cell; the darker one wins a tie.
      const pick = c0[3] >= c1[3] ? c0 : c1;
      out[o] = linearToByte(pick[0]);
      out[o + 1] = linearToByte(pick[1]);
      out[o + 2] = linearToByte(pick[2]);
      out[o + 3] = Math.round(Math.min(1, coverage) * 255);
    }
  }
  return { w: tw, h: th, data: out };
}

/**
 * Box average + local contrast around the cell mean. Low-contrast detail is
 * stretched by up to `amount`; strong edges (range >= 90) are left alone.
 * `amount` 1 would make this a plain box average.
 */
export const CONTRAST_AMOUNT = 1.6;
function contrastScale(src, sw, sh, tw, th, amount = CONTRAST_AMOUNT) {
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

// Grid contrast (on - off) / (on + off) needed before an image counts as pixel
// art. Upscaled art scores 0.8+ even with ±24 levels of noise; every photo
// fixture, small JPEGs included, stays below 0.6.
const GRID_MIN_SCORE = 0.7;
// Neighbour differences below this (summed over R, G and B) are compression or
// sensor noise, not edges; without the floor, smooth photos and dithered
// gradients spread weak energy that the phase search can line up.
const GRID_NOISE_FLOOR = 24;
// Fewer grid lines than this per axis and the phase search can find a "grid"
// by picking the few strongest columns of anything.
const GRID_MIN_CELLS = 4;

/**
 * Estimate the pixel-art grid of an already "pixelated" image: the period and,
 * per axis, the phase of the first grid line. `found` is false when no period
 * stands out (a photo or a painting), so callers can fall back to another method.
 */
export function detectPixelGrid(img, maxScale = 24) {
  const { w, h, data } = img;
  const colEnergy = new Float32Array(w);
  const rowEnergy = new Float32Array(h);
  for (let y = 1; y < h; y++) {
    for (let x = 1; x < w; x++) {
      const o = (y * w + x) * 4, p = ((y - 1) * w + x) * 4, q = (y * w + x - 1) * 4;
      const d = Math.abs(data[o] - data[p]) + Math.abs(data[o + 1] - data[p + 1]) + Math.abs(data[o + 2] - data[p + 2]);
      const d2 = Math.abs(data[o] - data[q]) + Math.abs(data[o + 1] - data[q + 1]) + Math.abs(data[o + 2] - data[q + 2]);
      if (d > GRID_NOISE_FLOOR) rowEnergy[y] += d - GRID_NOISE_FLOOR;
      if (d2 > GRID_NOISE_FLOOR) colEnergy[x] += d2 - GRID_NOISE_FLOOR;
    }
  }
  // Index 0 holds no edge (there is no pixel before it), so it never counts.
  // Best phase for one axis: mean energy on the grid lines vs between them.
  const axis = (arr, period) => {
    let best = { phase: 0, on: 0, off: 0, score: -Infinity };
    for (let phase = 0; phase < period; phase++) {
      let on = 0, off = 0, nOn = 0, nOff = 0;
      for (let i = 1; i < arr.length; i++) {
        if ((i - phase) % period === 0) { on += arr[i]; nOn++; } else { off += arr[i]; nOff++; }
      }
      if (!nOn || !nOff) continue;
      const s = on / nOn - off / nOff;
      if (s > best.score) best = { phase, on: on / nOn, off: off / nOff, score: s };
    }
    return best;
  };
  // Score = contrast (on - off) / (on + off). A raw difference favours multiples
  // of the true period: their phase search can pick the few strongest lines.
  // A multiple also keeps true lines in its "off" set, which contrast punishes.
  // Divisors of the true period tie with it on clean art (nothing between the
  // lines either way), so a tie goes to the larger period it divides.
  const TIE = 0.02;
  let best = { scale: 1, score: -Infinity, offsetX: 0, offsetY: 0, found: false };
  for (let p = 2; p <= Math.min(maxScale, Math.floor(Math.min(w, h) / GRID_MIN_CELLS)); p++) {
    const cx = axis(colEnergy, p), cy = axis(rowEnergy, p);
    const on = cx.on + cy.on, off = cx.off + cy.off;
    const s = on + off > 0 ? (on - off) / (on + off) : 0;
    const better = s > best.score + TIE || (s >= best.score - TIE && p % best.scale === 0);
    if (better) best = { scale: p, score: s, offsetX: cx.phase, offsetY: cy.phase, found: s >= GRID_MIN_SCORE };
  }
  if (!best.found) return { scale: 1, score: best.score, offsetX: 0, offsetY: 0, found: false };
  return best;
}

/** One sample per grid cell, from the cell centre: start, count and centre(i). */
function gridCells(size, period, phase) {
  // A sliver of at least half a cell at either end is a (cropped) cell; a
  // thinner one is dropped.
  const lead = phase >= period / 2;
  const start = lead ? phase - period : phase;
  const count = Math.max(1, Math.round((size - start) / period));
  return { count, center: (i) => Math.min(size - 1, Math.max(0, Math.floor(start + (i + 0.5) * period))) };
}

/**
 * Collapse pixel art that was upscaled (often by an AI model, often off by a
 * few pixels) back onto its own grid, one output pixel per cell. Returns the
 * source unchanged with `found: false` when there is no grid to find.
 */
export function snapToPixelGrid(img, maxScale = 24) {
  const grid = detectPixelGrid(img, maxScale);
  if (!grid.found) return { img, found: false, grid };
  const { w, h, data } = img;
  const cx = gridCells(w, grid.scale, grid.offsetX);
  const cy = gridCells(h, grid.scale, grid.offsetY);
  const out = new Uint8ClampedArray(cx.count * cy.count * 4);
  for (let y = 0; y < cy.count; y++) {
    const sy = cy.center(y);
    for (let x = 0; x < cx.count; x++) {
      const si = (sy * w + cx.center(x)) * 4, o = (y * cx.count + x) * 4;
      out[o] = data[si]; out[o + 1] = data[si + 1]; out[o + 2] = data[si + 2]; out[o + 3] = data[si + 3];
    }
  }
  return { img: { w: cx.count, h: cy.count, data: out }, found: true, grid };
}

function pixelArtFix(src, sw, sh, tw, th) {
  const snapped = snapToPixelGrid({ w: sw, h: sh, data: src });
  // No grid: this is not pixel art, so do what the default method would.
  if (!snapped.found) return kcentroidScale(src, sw, sh, tw, th);
  const aligned = snapped.img;
  if (aligned.w === tw && aligned.h === th) return aligned;
  return nearestScale(aligned.data, aligned.w, aligned.h, tw, th);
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
