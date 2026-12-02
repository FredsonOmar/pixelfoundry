// Background handling and pixel cleanup.
// NOTE: this is a colour-key / edge-aware cutout, not a neural matte model.

import { SRGB_TO_LINEAR } from './color.js';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function sampleBorder(img) {
  const { w, h, data } = img;
  let r = 0, g = 0, b = 0, n = 0;
  const add = (x, y) => {
    const o = (y * w + x) * 4;
    if (data[o + 3] < 8) return;
    r += SRGB_TO_LINEAR[data[o]]; g += SRGB_TO_LINEAR[data[o + 1]]; b += SRGB_TO_LINEAR[data[o + 2]];
    n++;
  };
  for (let x = 0; x < w; x++) { add(x, 0); add(x, h - 1); }
  for (let y = 0; y < h; y++) { add(0, y); add(w - 1, y); }
  return n ? [r / n, g / n, b / n, n] : [0, 0, 0, 0];
}

/** Flood fill from the border through colours close to the border colour. */
export function quickKey(img, opts = {}) {
  const tolerance = opts.tolerance ?? 0.12;
  const { w, h, data } = img;
  const [br, bg, bb, n] = sampleBorder(img);
  const out = new Uint8ClampedArray(data);
  if (!n) return { w, h, data: out };
  const mask = new Uint8Array(w * h); // 1 = background
  const queue = [];
  const tol2 = tolerance * tolerance;
  const dist2 = (o) => {
    const r = SRGB_TO_LINEAR[data[o]] - br;
    const g = SRGB_TO_LINEAR[data[o + 1]] - bg;
    const b = SRGB_TO_LINEAR[data[o + 2]] - bb;
    return r * r + g * g + b * b;
  };
  const push = (x, y) => {
    const i = y * w + x;
    if (mask[i]) return;
    if (data[i * 4 + 3] < 8) { mask[i] = 1; queue.push(i); return; }
    if (dist2(i * 4) <= tol2) { mask[i] = 1; queue.push(i); }
  };
  for (let x = 0; x < w; x++) { push(x, 0); push(x, h - 1); }
  for (let y = 0; y < h; y++) { push(0, y); push(w - 1, y); }
  while (queue.length) {
    const i = queue.pop();
    const x = i % w, y = (i / w) | 0;
    if (x > 0) push(x - 1, y);
    if (x < w - 1) push(x + 1, y);
    if (y > 0) push(x, y - 1);
    if (y < h - 1) push(x, y + 1);
  }
  applyMask(out, w, h, mask, opts);
  return { w, h, data: out };
}

/** Key one explicit colour anywhere in the frame. */
export function colorKey(img, hexRgb, opts = {}) {
  const tolerance = opts.tolerance ?? 0.12;
  const { w, h, data } = img;
  const out = new Uint8ClampedArray(data);
  const tr = SRGB_TO_LINEAR[hexRgb[0]], tg = SRGB_TO_LINEAR[hexRgb[1]], tb = SRGB_TO_LINEAR[hexRgb[2]];
  const mask = new Uint8Array(w * h);
  const tol2 = tolerance * tolerance;
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    const r = SRGB_TO_LINEAR[data[o]] - tr;
    const g = SRGB_TO_LINEAR[data[o + 1]] - tg;
    const b = SRGB_TO_LINEAR[data[o + 2]] - tb;
    if (r * r + g * g + b * b <= tol2) mask[i] = 1;
  }
  applyMask(out, w, h, mask, opts);
  return { w, h, data: out };
}

function dilate(mask, w, h) {
  const out = new Uint8Array(mask);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (mask[y * w + x]) continue;
      for (let dy = -1; dy <= 1 && !out[y * w + x]; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          if (mask[ny * w + nx]) { out[y * w + x] = 1; break; }
        }
      }
    }
  }
  return out;
}

function erode(mask, w, h) {
  const out = new Uint8Array(mask);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!mask[y * w + x]) continue;
      for (let dy = -1; dy <= 1 && out[y * w + x]; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          if (!mask[ny * w + nx]) { out[y * w + x] = 0; break; }
        }
      }
    }
  }
  return out;
}

function applyMask(out, w, h, mask, opts) {
  // edge > 0 shrinks the subject, edge < 0 grows it, in whole pixels (the
  // fraction is dropped).
  const edge = opts.edge || 0;
  const steps = Math.floor(Math.abs(edge));
  let m = mask;
  for (let i = 0; i < steps; i++) m = edge > 0 ? dilate(m, w, h) : erode(m, w, h);
  const softness = clamp(opts.softness ?? 0.35, 0, 1);
  for (let i = 0; i < w * h; i++) {
    const a = m[i] ? 0 : 255;
    out[i * 4 + 3] = Math.round(out[i * 4 + 3] * (a / 255));
  }
  if (softness > 0.01) {
    // 1px feather around the cut edge using the alpha channel.
    const alpha = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) alpha[i] = out[i * 4 + 3] / 255;
    const tmp = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let s = 0, n = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = clamp(y + dy, 0, h - 1);
          for (let dx = -1; dx <= 1; dx++) {
            const nx = clamp(x + dx, 0, w - 1);
            s += alpha[ny * w + nx]; n++;
          }
        }
        tmp[y * w + x] = s / n;
      }
    }
    for (let i = 0; i < w * h; i++) {
      const v = clamp((tmp[i] - 0.5) / Math.max(0.05, softness) + 0.5, 0, 1);
      out[i * 4 + 3] = Math.round(out[i * 4 + 3] * (v > 0.92 ? 1 : v));
    }
  }
  if (opts.hardAlpha !== false) {
    for (let i = 0; i < w * h; i++) out[i * 4 + 3] = out[i * 4 + 3] >= 128 ? 255 : 0;
  }
}

/** Force alpha to 0/255. */
export function hardAlpha(img, threshold = 128) {
  const out = new Uint8ClampedArray(img.data);
  for (let i = 3; i < out.length; i += 4) out[i] = out[i] >= threshold ? 255 : 0;
  return { w: img.w, h: img.h, data: out };
}

/** Majority filter: kills lone pixels that survived downscaling. */
export function removeStrayPixels(img, passes = 1) {
  let cur = new Uint8ClampedArray(img.data);
  const { w, h } = img;
  for (let p = 0; p < passes; p++) {
    const src = new Uint8ClampedArray(cur);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        if (src[o + 3] === 0) continue;
        // Neighbours outside the image are skipped, not clamped: clamping made
        // a border pixel its own neighbour, so border strays never went away.
        let same = 0, n = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            if (!dx && !dy) continue;
            const nx = x + dx;
            if (nx < 0 || nx >= w) continue;
            const so = (ny * w + nx) * 4;
            n++;
            if (src[so + 3] !== 0 && src[so] === src[o] && src[so + 1] === src[o + 1] && src[so + 2] === src[o + 2]) same++;
          }
        }
        if (n && same === 0) cur[o + 3] = 0; // isolated pixel
      }
    }
  }
  // Gently fill single-pixel holes so shapes stay readable. The hole takes the
  // *most common* neighbour colour, never an average: averaging invents colours
  // outside the palette and undoes the quantiser.
  const src = new Uint8ClampedArray(cur);
  const tally = new Map();
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      if (src[o + 3] !== 0) continue;
      tally.clear();
      let n = 0, avail = 0;
      // A hole is a gap with at most one see-through neighbour: 7 of 8 inside
      // the image, 4 of 5 on an edge, 2 of 3 in a corner. That refills a border
      // stray of an opaque picture without closing notches in a silhouette.
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= w || (!dx && !dy)) continue;
          avail++;
          const so = (ny * w + nx) * 4;
          if (src[so + 3] === 0) continue;
          const key = (src[so] << 16) | (src[so + 1] << 8) | src[so + 2];
          tally.set(key, (tally.get(key) || 0) + 1);
          n++;
        }
      }
      if (!n || n < avail - 1) continue;
      let best = -1, bestCount = 0;
      for (const [key, count] of tally) {
        if (count > bestCount) { best = key; bestCount = count; }
      }
      cur[o] = (best >> 16) & 255;
      cur[o + 1] = (best >> 8) & 255;
      cur[o + 2] = best & 255;
      cur[o + 3] = 255;
    }
  }
  return { w, h, data: cur };
}

/** Paint a 1px outline around the opaque silhouette. */
export function addOutline(img, rgb, mode = 'outside') {
  const { w, h, data } = img;
  const out = new Uint8ClampedArray(data);
  const [r, g, b] = rgb;
  if (mode === 'inside') {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        if (data[o + 3] === 0) continue;
        let edge = false;
        for (let dy = -1; dy <= 1 && !edge; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx, ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= w || ny >= h) { edge = true; break; }
            if (data[(ny * w + nx) * 4 + 3] === 0) { edge = true; break; }
          }
        }
        if (edge) { out[o] = r; out[o + 1] = g; out[o + 2] = b; }
      }
    }
    return { w, h, data: out };
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      if (data[o + 3] !== 0) continue;
      let touches = false;
      for (let dy = -1; dy <= 1 && !touches; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= w) continue;
          if (data[(ny * w + nx) * 4 + 3] !== 0) { touches = true; break; }
        }
      }
      if (touches) { out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = 255; }
    }
  }
  return { w, h, data: out };
}

/** Trim fully transparent margins; returns the trimmed image and offsets. */
export function trimTransparent(img) {
  const { w, h, data } = img;
  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] === 0) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) return { img, x: 0, y: 0 };
  const tw = maxX - minX + 1, th = maxY - minY + 1;
  if (tw === w && th === h) return { img, x: 0, y: 0 };
  const out = new Uint8ClampedArray(tw * th * 4);
  for (let y = 0; y < th; y++) {
    for (let x = 0; x < tw; x++) {
      const si = ((y + minY) * w + (x + minX)) * 4;
      const o = (y * tw + x) * 4;
      out[o] = data[si]; out[o + 1] = data[si + 1]; out[o + 2] = data[si + 2]; out[o + 3] = data[si + 3];
    }
  }
  return { img: { w: tw, h: th, data: out }, x: minX, y: minY };
}
