// Dithering + palette quantisation. Pure functions on {w,h,data} RGBA buffers.

import { SRGB_TO_LINEAR, hexToRgb, rgbToOklab, oklabToLinear, linearToByte } from './color.js';
import { BLUE_NOISE_RANKS, BLUE_NOISE_SIZE } from './bluenoise64.js';

/* ---------------------------------------------------------------- palettes */

export function compilePalette(hexColors) {
  const count = hexColors.length;
  const lin = new Float32Array(count * 3);
  const lab = new Float32Array(count * 3);
  const rgb = new Uint8Array(count * 3);
  const tmp = [0, 0, 0];
  for (let i = 0; i < count; i++) {
    const [r8, g8, b8] = hexToRgb(hexColors[i]);
    const r = SRGB_TO_LINEAR[r8], g = SRGB_TO_LINEAR[g8], b = SRGB_TO_LINEAR[b8];
    lin[i * 3] = r; lin[i * 3 + 1] = g; lin[i * 3 + 2] = b;
    rgb[i * 3] = r8; rgb[i * 3 + 1] = g8; rgb[i * 3 + 2] = b8;
    rgbToOklab(r, g, b, tmp);
    lab[i * 3] = tmp[0]; lab[i * 3 + 1] = tmp[1]; lab[i * 3 + 2] = tmp[2];
  }
  // Typical gap between neighbouring colours, used to scale ordered dithering.
  const step = [0, 0, 0];
  const stepSrgb = [0, 0, 0];
  if (count > 1) {
    for (let i = 0; i < count; i++) {
      let best = Infinity, bi = 0;
      for (let j = 0; j < count; j++) {
        if (i === j) continue;
        const d =
          (lin[i * 3] - lin[j * 3]) ** 2 +
          (lin[i * 3 + 1] - lin[j * 3 + 1]) ** 2 +
          (lin[i * 3 + 2] - lin[j * 3 + 2]) ** 2;
        if (d < best) { best = d; bi = j; }
      }
      step[0] += Math.abs(lin[i * 3] - lin[bi * 3]);
      step[1] += Math.abs(lin[i * 3 + 1] - lin[bi * 3 + 1]);
      step[2] += Math.abs(lin[i * 3 + 2] - lin[bi * 3 + 2]);
      stepSrgb[0] += Math.abs(rgb[i * 3] - rgb[bi * 3]) / 255;
      stepSrgb[1] += Math.abs(rgb[i * 3 + 1] - rgb[bi * 3 + 1]) / 255;
      stepSrgb[2] += Math.abs(rgb[i * 3 + 2] - rgb[bi * 3 + 2]) / 255;
    }
    for (let c = 0; c < 3; c++) { step[c] /= count; stepSrgb[c] /= count; }
  }
  return { count, lin, lab, rgb, step, stepSrgb };
}

/* ------------------------------------------------------- ordered matrices */

export function bayerMatrix(n) {
  let m = [[0]];
  while (m.length < n) {
    const s = m.length;
    const next = Array.from({ length: s * 2 }, () => new Array(s * 2).fill(0));
    for (let y = 0; y < s; y++) {
      for (let x = 0; x < s; x++) {
        const v = m[y][x] * 4;
        next[y][x] = v;
        next[y][x + s] = v + 2;
        next[y + s][x] = v + 3;
        next[y + s][x + s] = v + 1;
      }
    }
    m = next;
  }
  const size = n * n;
  const flat = new Float32Array(size);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) flat[y * n + x] = (m[y][x] + 0.5) / size;
  return flat;
}

function gaussianFootprint(sigma, radius) {
  const pts = [];
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const d2 = dx * dx + dy * dy;
      pts.push([dx, dy, Math.exp(-d2 / (2 * sigma * sigma))]);
    }
  }
  return pts;
}

/** Void-and-cluster blue noise threshold map (toroidal energy -> tiles seamlessly). */
export function blueNoiseMap(size = 64, seed = 1337, relaxPasses = 3) {
  const N = size * size;
  const sigma = 1.9;
  const radius = Math.ceil(sigma * 3);
  const foot = gaussianFootprint(sigma, radius);
  let s = seed >>> 0;
  const rnd = () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
  const energy = new Float32Array(N);
  const on = new Uint8Array(N);
  const addEnergy = (x, y, sign) => {
    for (let t = 0; t < foot.length; t++) {
      const f = foot[t];
      const nx = (x + f[0] + size) % size;
      const ny = (y + f[1] + size) % size;
      energy[ny * size + nx] += sign * f[2];
    }
  };
  const toggle = (idx, value) => {
    const x = idx % size, y = (idx / size) | 0;
    on[idx] = value ? 1 : 0;
    addEnergy(x, y, value ? 1 : -1);
  };
  for (let i = 0; i < N; i++) if (rnd() < 0.5) toggle(i, 1);
  for (let iter = 0; iter < N * relaxPasses; iter++) {
    let cluster = -1, clusterE = -Infinity;
    let voidIdx = -1, voidE = Infinity;
    for (let i = 0; i < N; i++) {
      if (on[i]) { if (energy[i] > clusterE) { clusterE = energy[i]; cluster = i; } }
      else if (energy[i] < voidE) { voidE = energy[i]; voidIdx = i; }
    }
    if (cluster < 0 || voidIdx < 0) break;
    toggle(cluster, 0);
    toggle(voidIdx, 1);
  }
  const rank = new Float32Array(N).fill(-1);
  for (let i = 0; i < N; i++) if (!on[i]) toggle(i, 1);
  let r = N - 1;
  while (r >= 0) {
    let cluster = -1, clusterE = -Infinity;
    for (let i = 0; i < N; i++) if (on[i] && energy[i] > clusterE) { clusterE = energy[i]; cluster = i; }
    if (cluster < 0) break;
    rank[cluster] = r--;
    toggle(cluster, 0);
  }
  for (let i = 0; i < N; i++) rank[i] = (rank[i] + 0.5) / N;
  return rank;
}

/** The shipped 64×64 table as thresholds: same values as `blueNoiseMap(64)`. */
export function bundledBlueNoise() {
  const bytes = atob(BLUE_NOISE_RANKS);
  const n = BLUE_NOISE_SIZE * BLUE_NOISE_SIZE;
  const map = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const rank = bytes.charCodeAt(i * 2) | (bytes.charCodeAt(i * 2 + 1) << 8);
    map[i] = (rank + 0.5) / n;
  }
  return map;
}

let blueCache = null;
function blueNoise() {
  if (!blueCache) blueCache = { size: BLUE_NOISE_SIZE, map: bundledBlueNoise() };
  return blueCache;
}

function hashNoise(x, y) {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = (h ^ (h >>> 13)) * 1274126177;
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967296;
}

/* --------------------------------------------------------- error diffusion */

const KERNELS = {
  fs: { div: 16, taps: [[1, 0, 7], [-1, 1, 3], [0, 1, 5], [1, 1, 1]] },
  fs_lite: { div: 8, taps: [[1, 0, 3], [-1, 1, 2], [0, 1, 3]] },
  atkinson: { div: 8, taps: [[1, 0, 1], [2, 0, 1], [-1, 1, 1], [0, 1, 1], [1, 1, 1], [0, 2, 1]] },
  jarvis: {
    div: 48,
    taps: [[1, 0, 7], [2, 0, 5], [-2, 1, 3], [-1, 1, 5], [0, 1, 7], [1, 1, 5], [2, 1, 3],
      [-2, 2, 1], [-1, 2, 3], [0, 2, 5], [1, 2, 3], [2, 2, 1]],
  },
  stucki: {
    div: 42,
    taps: [[1, 0, 8], [2, 0, 4], [-2, 1, 2], [-1, 1, 4], [0, 1, 8], [1, 1, 4], [2, 1, 2],
      [-2, 2, 1], [-1, 2, 2], [0, 2, 4], [1, 2, 2], [2, 2, 1]],
  },
  burkes: { div: 32, taps: [[1, 0, 8], [2, 0, 4], [-2, 1, 2], [-1, 1, 4], [0, 1, 8], [1, 1, 4], [2, 1, 2]] },
  sierra3: {
    div: 32,
    taps: [[1, 0, 5], [2, 0, 3], [-2, 1, 2], [-1, 1, 4], [0, 1, 5], [1, 1, 4], [2, 1, 2],
      [-1, 2, 2], [0, 2, 3], [1, 2, 2]],
  },
  sierra_lite: { div: 4, taps: [[1, 0, 2], [-1, 1, 1], [0, 1, 1]] },
};

export const DITHER_METHODS = [
  { id: 'none', name: 'None (nearest colour)', group: 'none' },
  { id: 'bayer2', name: 'Bayer 2×2', group: 'ordered' },
  { id: 'bayer4', name: 'Bayer 4×4', group: 'ordered' },
  { id: 'bayer8', name: 'Bayer 8×8', group: 'ordered' },
  { id: 'bluenoise', name: 'Blue noise', group: 'ordered' },
  { id: 'noise', name: 'White noise', group: 'ordered' },
  { id: 'psx', name: 'PlayStation 4×4', group: 'ordered' },
  { id: 'fs', name: 'Floyd–Steinberg', group: 'diffusion' },
  { id: 'fs_lite', name: 'False Floyd–Steinberg', group: 'diffusion' },
  { id: 'atkinson', name: 'Atkinson', group: 'diffusion' },
  { id: 'jarvis', name: 'Jarvis–Judice–Ninke', group: 'diffusion' },
  { id: 'stucki', name: 'Stucki', group: 'diffusion' },
  { id: 'burkes', name: 'Burkes', group: 'diffusion' },
  { id: 'sierra3', name: 'Sierra', group: 'diffusion' },
  { id: 'sierra_lite', name: 'Sierra Lite', group: 'diffusion' },
];

const orderedMaps = new Map();
function orderedMap(method) {
  if (orderedMaps.has(method)) return orderedMaps.get(method);
  let entry;
  if (method === 'bayer2') entry = { size: 2, map: bayerMatrix(2) };
  else if (method === 'bayer4') entry = { size: 4, map: bayerMatrix(4) };
  else if (method === 'bayer8') entry = { size: 8, map: bayerMatrix(8) };
  else if (method === 'bluenoise') entry = blueNoise();
  // the console's offsets -4..+3 as thresholds, for palettes other than 15-bit
  else if (method === 'psx') entry = { size: 4, map: Float32Array.from(PSX_DITHER, (v) => (v + 4.5) / 8) };
  else entry = null;
  orderedMaps.set(method, entry);
  return entry;
}

/* ------------------------------------------------------ direct colour */

/**
 * The PlayStation GPU's dither table: an offset per position in each 4×4
 * block, added to the 8-bit R, G and B before they drop to 5 bits
 * (psx-spx, "GPU Dither"). Rows 2 and 3 are rows 0 and 1 shifted by two.
 */
export const PSX_DITHER = [
  -4, 0, -3, 1,
  2, -2, 3, -1,
  -3, 1, -4, 0,
  3, -1, 2, -2,
];

/**
 * Direct colour at `bits` per channel instead of a palette: 5 bits is the
 * PS1's 15-bit framebuffer (32 levels, 32 768 colours). Levels expand back to
 * 8 bits by bit replication, as a 15-bit framebuffer is shown.
 *
 * - 'psx' is the console itself: add the table offset, clamp, drop the low bits.
 * - 'none' rounds to the nearest level.
 * - ordered maps add one level of threshold; error diffusion carries the
 *   rounding error in level units with the method's kernel.
 */
export function quantizeBits(img, bits = 5, opts = {}) {
  const { w, h, data } = img;
  const method = opts.method || 'none';
  const strength = opts.strength ?? 1;
  const serpentine = opts.serpentine !== false;
  const b = Math.max(1, Math.min(8, bits | 0));
  const max = (1 << b) - 1;
  const shift = 8 - b;
  const expand = new Uint8Array(max + 1);
  for (let v = 0; v <= max; v++) {
    // replicate the top bits into the low ones: 31 -> 255, 0 -> 0
    let out = 0;
    for (let s = 8 - b; s > -b; s -= b) out |= s >= 0 ? v << s : v >> -s;
    expand[v] = out;
  }
  const out = new Uint8ClampedArray(w * h * 4);
  const levels = max / 255;

  if (method === 'psx' || method === 'none' || strength === 0 || !KERNELS[method]) {
    const om = method === 'psx' || method === 'none' || strength === 0 ? null : orderedMap(method);
    const psxScale = (1 << shift) / 8 * strength;  // 1 at 5 bits: the table is in 8-bit units
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        if (data[o + 3] === 0) continue;
        if (method === 'psx' && strength !== 0) {
          const d = Math.round(PSX_DITHER[(y & 3) * 4 + (x & 3)] * psxScale);
          for (let c = 0; c < 3; c++) {
            const v = data[o + c] + d;
            out[o + c] = expand[(v < 0 ? 0 : v > 255 ? 255 : v) >> shift];
          }
        } else if (om || method === 'noise') {
          const t = (om ? om.map[(y % om.size) * om.size + (x % om.size)] : hashNoise(x, y + 1)) - 0.5;
          for (let c = 0; c < 3; c++) {
            const q = Math.floor(data[o + c] * levels + 0.5 + t * strength);
            out[o + c] = expand[q < 0 ? 0 : q > max ? max : q];
          }
        } else {
          for (let c = 0; c < 3; c++) out[o + c] = expand[Math.round(data[o + c] * levels)];
        }
        out[o + 3] = data[o + 3];
      }
    }
    return { w, h, data: out };
  }

  const kernel = KERNELS[method];
  const err = new Float32Array(w * h * 3);
  const wgt = strength / kernel.div;
  for (let y = 0; y < h; y++) {
    const reverse = serpentine && (y & 1) === 1;
    for (let xi = 0; xi < w; xi++) {
      const x = reverse ? w - 1 - xi : xi;
      const i = y * w + x;
      const o = i * 4;
      if (data[o + 3] === 0) continue;
      const e = [0, 0, 0];
      for (let c = 0; c < 3; c++) {
        const v = data[o + c] * levels + err[i * 3 + c];
        const q = Math.round(v);
        const level = q < 0 ? 0 : q > max ? max : q;
        out[o + c] = expand[level];
        e[c] = (v - level) * wgt;
      }
      out[o + 3] = data[o + 3];
      for (let t = 0; t < kernel.taps.length; t++) {
        const tap = kernel.taps[t];
        const nx = reverse ? x - tap[0] : x + tap[0];
        const ny = y + tap[1];
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const no = (ny * w + nx) * 3;
        err[no] += e[0] * tap[2];
        err[no + 1] += e[1] * tap[2];
        err[no + 2] += e[2] * tap[2];
      }
    }
  }
  return { w, h, data: out };
}

export function nearestIndex(lab, pal, wl, wc) {
  let best = 0, bd = Infinity;
  const L = lab[0], A = lab[1], B = lab[2];
  const P = pal.count;
  for (let p = 0; p < P; p++) {
    const dl = L - pal.lab[p * 3];
    const da = A - pal.lab[p * 3 + 1];
    const db = B - pal.lab[p * 3 + 2];
    const d = wl * dl * dl + wc * (da * da + db * db);
    if (d < bd) { bd = d; best = p; }
  }
  return best;
}

/**
 * Rewrite every colour of `img` to the closest palette entry, optionally dithered.
 * `space` selects where dithering happens: 'srgb' (perceptual, matches how the
 * palette looks) or 'linear' (physically correct light averaging).
 */
export function quantize(img, pal, opts = {}) {
  const { w, h, data } = img;
  const method = opts.method || 'none';
  const strength = opts.strength ?? 1;
  const serpentine = opts.serpentine !== false;
  const material = opts.material ?? 0;
  const space = opts.space || 'srgb';
  const linearSpace = space === 'linear';
  const out = new Uint8ClampedArray(w * h * 4);
  const lab = [0, 0, 0];
  const wl = 1;
  const wc = 1 + 2.2 * material;
  const used = new Set();
  if (pal.count === 0) return { ...img, used: 0 };

  const match = (r, g, b) => {
    rgbToOklab(r, g, b, lab);
    return nearestIndex(lab, pal, wl, wc);
  };
  // After a downscale most pixels repeat a handful of colours, so matches on
  // byte input are memoised: same answer, without the scan over the palette.
  const memo = new Map();
  const matchByte = (r8, g8, b8) => {
    const key = (r8 << 16) | (g8 << 8) | b8;
    let p = memo.get(key);
    if (p === undefined) {
      p = match(SRGB_TO_LINEAR[r8], SRGB_TO_LINEAR[g8], SRGB_TO_LINEAR[b8]);
      memo.set(key, p);
    }
    return p;
  };
  const write = (o, p) => {
    out[o] = pal.rgb[p * 3];
    out[o + 1] = pal.rgb[p * 3 + 1];
    out[o + 2] = pal.rgb[p * 3 + 2];
    used.add(p);
  };

  if (method === 'none' || strength === 0) {
    for (let i = 0, n = w * h; i < n; i++) {
      const o = i * 4;
      if (data[o + 3] === 0) continue;
      const p = matchByte(data[o], data[o + 1], data[o + 2]);
      write(o, p);
      out[o + 3] = data[o + 3];
    }
    return { w, h, data: out, used: used.size };
  }

  const kernel = KERNELS[method];
  const isOrdered = !kernel;
  const om = isOrdered ? orderedMap(method) : null;

  if (isOrdered) {
    // Offset amplitude equals one palette step so coverage tracks tone linearly.
    const amp = linearSpace
      ? [pal.step[0] * strength, pal.step[1] * strength, pal.step[2] * strength]
      : [pal.stepSrgb[0] * 255 * strength, pal.stepSrgb[1] * 255 * strength, pal.stepSrgb[2] * 255 * strength];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        if (data[o + 3] === 0) continue;
        const m = (om ? om.map[(y % om.size) * om.size + (x % om.size)] : hashNoise(x, y + 1)) - 0.5;
        let p;
        if (linearSpace) {
          p = match(
            SRGB_TO_LINEAR[data[o]] + m * amp[0],
            SRGB_TO_LINEAR[data[o + 1]] + m * amp[1],
            SRGB_TO_LINEAR[data[o + 2]] + m * amp[2],
          );
        } else {
          const cr = Math.max(0, Math.min(255, data[o] + m * amp[0]));
          const cg = Math.max(0, Math.min(255, data[o + 1] + m * amp[1]));
          const cb = Math.max(0, Math.min(255, data[o + 2] + m * amp[2]));
          p = matchByte(cr | 0, cg | 0, cb | 0);
        }
        write(o, p);
        out[o + 3] = data[o + 3];
      }
    }
    return { w, h, data: out, used: used.size };
  }

  // Error diffusion with a float error plane in the chosen space.
  // The accumulated error is clamped to one palette step: without that, sparse
  // palettes (PICO-8, Game Boy) drift into loud colour speckles.
  const err = new Float32Array(w * h * 3);
  const wgt = strength / kernel.div;
  const errLimit = opts.errLimit ?? 0.55;
  const maxErr = linearSpace
    ? [pal.step[0] * errLimit || 0.25, pal.step[1] * errLimit || 0.25, pal.step[2] * errLimit || 0.25]
    : [pal.stepSrgb[0] * errLimit * 255 || 24, pal.stepSrgb[1] * errLimit * 255 || 24, pal.stepSrgb[2] * errLimit * 255 || 24];
  const clampErr = (v, c) => (v > maxErr[c] ? maxErr[c] : v < -maxErr[c] ? -maxErr[c] : v);
  for (let y = 0; y < h; y++) {
    const reverse = serpentine && (y & 1) === 1;
    for (let xi = 0; xi < w; xi++) {
      const x = reverse ? w - 1 - xi : xi;
      const i = y * w + x;
      const o = i * 4;
      const eo = i * 3;
      if (data[o + 3] === 0) { err[eo] = err[eo + 1] = err[eo + 2] = 0; continue; }
      let cr, cg, cb, p;
      if (linearSpace) {
        cr = SRGB_TO_LINEAR[data[o]] + clampErr(err[eo], 0);
        cg = SRGB_TO_LINEAR[data[o + 1]] + clampErr(err[eo + 1], 1);
        cb = SRGB_TO_LINEAR[data[o + 2]] + clampErr(err[eo + 2], 2);
        p = match(cr, cg, cb);
        cr = (cr - pal.lin[p * 3]) * wgt;
        cg = (cg - pal.lin[p * 3 + 1]) * wgt;
        cb = (cb - pal.lin[p * 3 + 2]) * wgt;
      } else {
        const vr = Math.max(0, Math.min(255, data[o] + clampErr(err[eo], 0)));
        const vg = Math.max(0, Math.min(255, data[o + 1] + clampErr(err[eo + 1], 1)));
        const vb = Math.max(0, Math.min(255, data[o + 2] + clampErr(err[eo + 2], 2)));
        p = matchByte(vr | 0, vg | 0, vb | 0);
        cr = (vr - pal.rgb[p * 3]) * wgt;
        cg = (vg - pal.rgb[p * 3 + 1]) * wgt;
        cb = (vb - pal.rgb[p * 3 + 2]) * wgt;
      }
      write(o, p);
      out[o + 3] = data[o + 3];
      for (let t = 0; t < kernel.taps.length; t++) {
        const tap = kernel.taps[t];
        const nx = reverse ? x - tap[0] : x + tap[0];
        const ny = y + tap[1];
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const no = (ny * w + nx) * 3;
        err[no] += cr * tap[2];
        err[no + 1] += cg * tap[2];
        err[no + 2] += cb * tap[2];
      }
    }
  }
  return { w, h, data: out, used: used.size };
}

/** Collect (subsampled) linear-light samples from an image buffer. */
export function samplePixels(img, maxSamples = 24000) {
  const { w, h, data } = img;
  const total = w * h;
  const stride = Math.max(1, Math.floor(total / maxSamples));
  const pixels = [];
  for (let i = 0; i < total; i += stride) {
    const o = i * 4;
    if (data[o + 3] < 16) continue;
    pixels.push([
      SRGB_TO_LINEAR[data[o]],
      SRGB_TO_LINEAR[data[o + 1]],
      SRGB_TO_LINEAR[data[o + 2]],
    ]);
  }
  return pixels;
}

/** Palette extraction with median cut, then k-means refinement, in Oklab. */
export function extractPalette(img, count = 16, opts = {}) {
  return paletteFromSamples(samplePixels(img), count, opts);
}

/**
 * `samples` are linear-light RGB (from samplePixels). The clustering runs in
 * Oklab, the space the quantiser matches in, so the palette spends its slots
 * where the eye sees differences: on the fixtures that cuts the mean error by
 * about a tenth and the worst 5% of pixels by about a quarter, compared with
 * clustering in linear RGB (which crowds the highlights and starves shadows).
 */
export function paletteFromSamples(samples, count = 16, opts = {}) {
  if (!samples.length) return [];
  const pixels = samples.map((p) => rgbToOklab(p[0], p[1], p[2], [0, 0, 0]));
  let boxes = [pixels];
  while (boxes.length < count) {
    let bestBox = null, bestRange = -1, bestAxis = 0;
    for (const box of boxes) {
      if (box.length < 2) continue;
      for (let axis = 0; axis < 3; axis++) {
        let lo = Infinity, hi = -Infinity;
        for (const p of box) { if (p[axis] < lo) lo = p[axis]; if (p[axis] > hi) hi = p[axis]; }
        const range = hi - lo;
        if (range > bestRange) { bestRange = range; bestBox = box; bestAxis = axis; }
      }
    }
    if (!bestBox) break;
    bestBox.sort((a, b) => a[bestAxis] - b[bestAxis]);
    const mid = bestBox.length >> 1;
    boxes = boxes.filter((b) => b !== bestBox).concat([bestBox.slice(0, mid), bestBox.slice(mid)]);
  }
  let centers = boxes.filter((b) => b.length).map((box) => {
    const c = [0, 0, 0];
    for (const p of box) { c[0] += p[0]; c[1] += p[1]; c[2] += p[2]; }
    return [c[0] / box.length, c[1] / box.length, c[2] / box.length];
  });
  const iterations = opts.iterations ?? 4;
  for (let it = 0; it < iterations; it++) {
    const sums = centers.map(() => [0, 0, 0, 0]);
    for (const p of pixels) {
      let best = 0, bd = Infinity;
      for (let c = 0; c < centers.length; c++) {
        const d = (p[0] - centers[c][0]) ** 2 + (p[1] - centers[c][1]) ** 2 + (p[2] - centers[c][2]) ** 2;
        if (d < bd) { bd = d; best = c; }
      }
      sums[best][0] += p[0]; sums[best][1] += p[1]; sums[best][2] += p[2]; sums[best][3]++;
    }
    centers = centers.map((c, i) => (sums[i][3] ? [sums[i][0] / sums[i][3], sums[i][1] / sums[i][3], sums[i][2] / sums[i][3]] : c));
  }
  const rgb = [0, 0, 0];
  const hexes = centers.map((c) => {
    // an Oklab mean of in-gamut colours can land a hair outside; linearToByte clamps
    oklabToLinear(c[0], c[1], c[2], rgb);
    const r = linearToByte(rgb[0]), g = linearToByte(rgb[1]), b = linearToByte(rgb[2]);
    return ((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1);
  });
  return [...new Set(hexes)];
}
