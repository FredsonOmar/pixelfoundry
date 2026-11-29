// Style passes: the moves that change the *language* of the art rather than
// just its resolution or palette. All of them run on the already-downscaled
// frame, so bands and lines land on whole pixels.
//
// Pipeline position (see pipeline.js):
//   downscale -> posterize -> hatch -> quantize -> tonemap -> cleanup -> shadow

import { hexToRgb } from './color.js';

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

function copy(img) {
  return { w: img.w, h: img.h, data: new Uint8ClampedArray(img.data) };
}

/**
 * Flatten shading into `levels` steps — the cel-shading move. Quantising each
 * channel separately would shift hues (an orange turns pink then green), so the
 * steps are taken on luminance and the colour is scaled to follow it: bands
 * appear, hue stays put. `bias` shifts the thresholds (+ = brighter), which is
 * how a hard 1-bit threshold is expressed: posterize(img, 2, 0.06).
 */
export function posterize(img, levels, bias = 0) {
  const n = Math.max(2, Math.min(32, Math.round(levels)));
  const step = n - 1;
  const lut = new Float32Array(256);
  for (let v = 0; v < 256; v++) {
    const t = (v / 255) * step + bias;
    lut[v] = clamp01(Math.round(Math.max(0, Math.min(step, t))) / step) * 255;
  }
  const out = copy(img);
  const d = out.data;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    const lum = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
    if (lum < 1) continue;
    const k = lut[Math.round(lum)] / lum;
    d[i] = d[i] * k;
    d[i + 1] = d[i + 1] * k;
    d[i + 2] = d[i + 2] * k;
  }
  return out;
}

/** Push chroma away from (or toward) grey — the "punchy palette" move. */
export function saturate(img, amount) {
  if (!amount || amount === 1) return img;
  const out = copy(img);
  const d = out.data;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    const lum = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
    d[i] = lum + (d[i] - lum) * amount;
    d[i + 1] = lum + (d[i + 1] - lum) * amount;
    d[i + 2] = lum + (d[i + 2] - lum) * amount;
  }
  return out;
}

/**
 * Diagonal hatching: shadows get struck lines whose density follows darkness,
 * like an engraving plate. `amount` 0..1 is how hard the lines bite.
 */
export function hatch(img, amount, period = 3, mode = 'fixed') {
  if (!(amount > 0)) return img;
  const p = Math.max(2, Math.round(period));
  const out = copy(img);
  const d = out.data;
  const w = out.w;
  // Engraving follows the form: lines run along the level sets, so their angle
  // comes from the gradient and is quantised into four directions to keep the
  // line work coherent instead of noisy. Flat areas fall back to the diagonal.
  const angles = mode === 'contour' ? isophoteBands(img) : null;
  const cosA = angles ? [1, Math.SQRT1_2, 0, -Math.SQRT1_2] : null;
  const sinA = angles ? [0, Math.SQRT1_2, 1, Math.SQRT1_2] : null;
  for (let y = 0; y < out.h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      if (d[o + 3] === 0) continue;
      const lum = (0.2126 * d[o] + 0.7152 * d[o + 1] + 0.0722 * d[o + 2]) / 255;
      const shade = 1 - lum;
      if (shade < 0.08) continue;
      let phase;
      if (angles) {
        const band = angles[y * w + x];
        if (band < 0) {
          phase = ((x + y) % p) / p;
        } else {
          const u = x * cosA[band] + y * sinA[band];
          phase = ((u % p) + p) % p / p;
        }
      } else {
        phase = ((x + y) % p) / p;
      }
      // the darker the pixel, the earlier in the period the line starts
      if (shade * amount > phase * 0.9) {
        const k = 1 - 0.42 * amount;
        d[o] *= k;
        d[o + 1] *= k;
        d[o + 2] *= k;
      }
    }
  }
  return out;
}

/**
 * Per-pixel hatch direction: +90° from the luminance gradient (along the level
 * set), snapped to 0/45/90/135°, or -1 where the surface is too flat to have a
 * direction worth following.
 */
function isophoteBands(img) {
  const { w, h, data } = img;
  const lum = new Float32Array(w * h);
  for (let i = 0, n = w * h; i < n; i++) {
    const o = i * 4;
    lum[i] = data[o + 3] === 0 ? 0 : (0.2126 * data[o] + 0.7152 * data[o + 1] + 0.0722 * data[o + 2]) / 255;
  }
  const bands = new Int8Array(w * h).fill(-1);
  const at = (x, y) => lum[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const gx = (at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1))
        - (at(x - 1, y - 1) + 2 * at(x - 1, y) + at(x - 1, y + 1));
      const gy = (at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1))
        - (at(x - 1, y - 1) + 2 * at(x, y - 1) + at(x + 1, y - 1));
      const mag = Math.hypot(gx, gy);
      if (mag < 0.12) continue;
      // isophote direction is perpendicular to the gradient; fold to 0..180°
      let deg = (Math.atan2(gy, gx) * 180) / Math.PI + 90;
      deg = ((deg % 180) + 180) % 180;
      bands[y * w + x] = Math.round(deg / 45) % 4;
    }
  }
  return bands;
}

/**
 * Remap luminance onto a colour ramp (2+ inks). By default each pixel snaps to
 * the nearest ink — flat, printed-looking; `blend` mixes between neighbouring
 * inks instead. This is what turns a quantised sprite into a two-ink print or a
 * riso poster.
 */
export function tonemap(img, colors, blend = false) {
  const stops = (colors || []).map((hex) => hexToRgb(hex)).filter(Boolean);
  if (stops.length < 2) return img;
  const out = copy(img);
  const d = out.data;
  const span = stops.length - 1;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    const lum = (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;
    const t = clamp01(lum) * span;
    if (!blend) {
      const ink = stops[Math.min(span, Math.max(0, Math.round(t)))];
      d[i] = ink[0];
      d[i + 1] = ink[1];
      d[i + 2] = ink[2];
      continue;
    }
    const k = Math.min(span - 1, Math.floor(t));
    const f = t - k;
    const a = stops[k];
    const b = stops[k + 1];
    d[i] = a[0] + (b[0] - a[0]) * f;
    d[i + 1] = a[1] + (b[1] - a[1]) * f;
    d[i + 2] = a[2] + (b[2] - a[2]) * f;
  }
  return out;
}

/**
 * Rotated dot screen: dot radius follows darkness, so shadow becomes a bigger
 * dot. This is print halftone, not ordered dithering — the pattern is
 * continuous-tone, and it survives palette reduction as visible dots.
 */
export function halftone(img, cell, angle = 45, bleach = 0.5) {
  const size = Math.max(2, Math.round(cell));
  if (size < 2) return img;
  const a = (angle * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const half = size / 2;
  const out = copy(img);
  const d = out.data;
  const w = out.w;
  for (let y = 0; y < out.h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      if (d[o + 3] === 0) continue;
      const lum = (0.2126 * d[o] + 0.7152 * d[o + 1] + 0.0722 * d[o + 2]) / 255;
      const u = x * cos + y * sin;
      const v = -x * sin + y * cos;
      const cx = Math.floor(u / size) * size + half;
      const cy = Math.floor(v / size) * size + half;
      const dist = Math.min(1, Math.hypot(u - cx, v - cy) / half);
      const radius = Math.pow(1 - lum, 0.85);
      if (dist < radius) {
        const k = 0.28 + 0.3 * lum;
        d[o] *= k;
        d[o + 1] *= k;
        d[o + 2] *= k;
      } else if (bleach > 0) {
        const lift = 1 - (1 - bleach) * (1 - lum);
        d[o] += (255 - d[o]) * lift;
        d[o + 1] += (255 - d[o + 1]) * lift;
        d[o + 2] += (255 - d[o + 2]) * lift;
      }
    }
  }
  return out;
}

/**
 * Edge-only ink drawing: a Sobel pass on luminance leaves dark lines on
 * transparent ground, so the result is a drawing rather than a shaded sprite.
 * Runs on the already-downscaled frame, where lines land on whole pixels.
 */
export function inklines(img, threshold = 0.22, color = '#0a0a0a') {
  const { w, h, data } = img;
  const lum = new Float32Array(w * h);
  for (let i = 0, n = w * h; i < n; i++) {
    const o = i * 4;
    lum[i] = data[o + 3] === 0
      ? 0
      : (0.2126 * data[o] + 0.7152 * data[o + 1] + 0.0722 * data[o + 2]) / 255;
  }
  const [r, g, b] = hexToRgb(color) || [10, 10, 10];
  const out = new Uint8ClampedArray(w * h * 4);
  const at = (x, y) => lum[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const gx = (at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1))
        - (at(x - 1, y - 1) + 2 * at(x - 1, y) + at(x - 1, y + 1));
      const gy = (at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1))
        - (at(x - 1, y - 1) + 2 * at(x, y - 1) + at(x + 1, y - 1));
      if (Math.hypot(gx, gy) / 4 > threshold) {
        const o = (y * w + x) * 4;
        out[o] = r;
        out[o + 1] = g;
        out[o + 2] = b;
        out[o + 3] = 255;
      }
    }
  }
  return { w, h, data: out };
}

/** Darken every `period`-th row — CRT scanlines. */
export function scanlines(img, strength, period = 2) {
  if (!(strength > 0)) return img;
  const step = Math.max(2, Math.round(period));
  const out = copy(img);
  const d = out.data;
  const w = out.w;
  const k = 1 - Math.min(0.9, strength);
  for (let y = 0; y < out.h; y++) {
    if (y % step !== 0) continue;
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      if (d[o + 3] === 0) continue;
      d[o] *= k;
      d[o + 1] *= k;
      d[o + 2] *= k;
    }
  }
  return out;
}

/**
 * Offset silhouette behind the sprite — the die-cut sticker move. Stays inside
 * the frame, so sheet cells keep their alignment.
 */
export function dropShadow(img, dx, dy, rgb, strength = 0.45) {
  const ox = Math.round(dx);
  const oy = Math.round(dy);
  if (!ox && !oy) return img;
  const { w, h } = img;
  const src = img.data;
  const out = new Uint8ClampedArray(src);
  const [r, g, b] = rgb;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const so = (y * w + x) * 4;
      if (src[so + 3] === 0) continue;
      const tx = x + ox;
      const ty = y + oy;
      if (tx < 0 || ty < 0 || tx >= w || ty >= h) continue;
      const to = (ty * w + tx) * 4;
      if (src[to + 3] !== 0) continue;
      out[to] = r;
      out[to + 1] = g;
      out[to + 2] = b;
      out[to + 3] = Math.round(255 * strength);
    }
  }
  return { w, h, data: out };
}

export const STYLIZE_DEFAULTS = {
  saturate: 1,
  posterize: 0,
  posterizeBias: 0,
  hatch: 0,
  hatchPeriod: 3,
  hatchMode: 'fixed',
  halftone: 0,
  halftoneAngle: 45,
  halftoneBleach: 0.5,
  inklines: 0,
  scanlines: 0,
  scanlinePeriod: 2,
  tonemap: null,
  shadow: { dx: 0, dy: 0, color: '#000000', strength: 0.45 },
};
