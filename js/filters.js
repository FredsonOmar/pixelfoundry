// Image filters applied before the palette step.

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function clone(img) {
  return { w: img.w, h: img.h, data: new Uint8ClampedArray(img.data) };
}

/** Median filter on RGB (alpha untouched). Radius in pixels. */
export function median(img, radius = 1) {
  const r = Math.round(radius);
  if (r < 1) return clone(img);
  const { w, h, data } = img;
  const out = new Uint8ClampedArray(data);
  const side = 2 * r + 1;
  const win = side * side;
  // Scratch buffers reused across pixels; insertion sort beats sort() here.
  const bufR = new Uint8Array(win);
  const bufG = new Uint8Array(win);
  const bufB = new Uint8Array(win);
  const mid = win >> 1;
  const insertionSort = (arr, n) => {
    for (let i = 1; i < n; i++) {
      const v = arr[i];
      let j = i - 1;
      while (j >= 0 && arr[j] > v) { arr[j + 1] = arr[j]; j--; }
      arr[j + 1] = v;
    }
  };
  for (let y = 0; y < h; y++) {
    const interiorRow = y >= r && y + r < h;
    for (let x = 0; x < w; x++) {
      // Clamp per sample, not per range: clipping the range shrinks the window at
      // the border while `mid` still points at the middle of a full window, so the
      // border used to read a stale neighbour instead of a median. Interior pixels
      // need no clamping at all, which is where the time goes.
      let n = 0;
      if (interiorRow && x >= r && x + r < w) {
        for (let dy = -r; dy <= r; dy++) {
          let o = ((y + dy) * w + x - r) * 4;
          for (let dx = -r; dx <= r; dx++) {
            bufR[n] = data[o]; bufG[n] = data[o + 1]; bufB[n] = data[o + 2];
            n++; o += 4;
          }
        }
      } else {
        for (let dy = -r; dy <= r; dy++) {
          const sy = clamp(y + dy, 0, h - 1);
          for (let dx = -r; dx <= r; dx++) {
            const o = (sy * w + clamp(x + dx, 0, w - 1)) * 4;
            bufR[n] = data[o]; bufG[n] = data[o + 1]; bufB[n] = data[o + 2];
            n++;
          }
        }
      }
      insertionSort(bufR, n);
      insertionSort(bufG, n);
      insertionSort(bufB, n);
      const o = (y * w + x) * 4;
      out[o] = bufR[mid];
      out[o + 1] = bufG[mid];
      out[o + 2] = bufB[mid];
    }
  }
  return { w, h, data: out };
}

/**
 * One axis of a box blur with a sliding window: each pixel costs an add and a
 * subtract per channel instead of re-reading 2r+1 samples, which is what makes
 * `blur` cheap at radius 6.
 */
function boxBlurPass(src, w, h, r, horizontal, dst) {
  const len = horizontal ? w : h;
  const lines = horizontal ? h : w;
  const stride = horizontal ? 4 : w * 4;
  const lineStep = horizontal ? w * 4 : 4;
  for (let line = 0; line < lines; line++) {
    const base = line * lineStep;
    const at = (i) => base + clamp(i, 0, len - 1) * stride;
    let r0 = 0, g0 = 0, b0 = 0, a0 = 0;
    for (let d = -r; d <= r; d++) {
      const o = at(d);
      const a = src[o + 3] / 255;
      r0 += src[o] * a; g0 += src[o + 1] * a; b0 += src[o + 2] * a; a0 += a;
    }
    for (let i = 0; i < len; i++) {
      const o = base + i * stride;
      dst[o] = a0 > 0 ? r0 / a0 : 0;
      dst[o + 1] = a0 > 0 ? g0 / a0 : 0;
      dst[o + 2] = a0 > 0 ? b0 / a0 : 0;
      dst[o + 3] = src[o + 3];
      const inO = at(i + r + 1);
      const inA = src[inO + 3] / 255;
      r0 += src[inO] * inA; g0 += src[inO + 1] * inA; b0 += src[inO + 2] * inA; a0 += inA;
      const outO = at(i - r);
      const outA = src[outO + 3] / 255;
      r0 -= src[outO] * outA; g0 -= src[outO + 1] * outA; b0 -= src[outO + 2] * outA; a0 -= outA;
    }
  }
}

export function blur(img, radius = 1) {
  const r = Math.round(radius);
  if (r < 1) return clone(img);
  const { w, h } = img;
  let a = new Uint8ClampedArray(img.data);
  let b = new Uint8ClampedArray(w * h * 4);
  for (let pass = 0; pass < 2; pass++) {
    boxBlurPass(a, w, h, r, true, b);
    boxBlurPass(b, w, h, r, false, a);
  }
  return { w, h, data: a };
}

export function sharpen(img, radius = 1, amount = 0.6) {
  const bl = blur(img, radius);
  const out = new Uint8ClampedArray(img.data);
  const { data } = img;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    for (let c = 0; c < 3; c++) {
      out[i + c] = clamp(data[i + c] + (data[i + c] - bl.data[i + c]) * amount, 0, 255);
    }
  }
  return { w: img.w, h: img.h, data: out };
}

export function bilateral(img, radius = 2, sigma = 40) {
  const r = Math.round(radius);
  if (r < 1) return clone(img);
  const { w, h, data } = img;
  const out = new Uint8ClampedArray(data);
  const cs = 2 * sigma * sigma;
  // exp(-space - colour) = exp(-space) * exp(-colour): both halves are tabulated
  // once, so the inner loop is two lookups and a multiply instead of a Math.exp
  const side = 2 * r + 1;
  const spatial = new Float64Array(side * side);
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      spatial[(dy + r) * side + (dx + r)] = Math.exp(-(dx * dx + dy * dy) / 4);
    }
  }
  const span = 3 * 255 * 255;
  const range = new Float64Array(span + 1);
  for (let i = 0; i <= span; i++) range[i] = Math.exp(-i / cs);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      if (data[o + 3] === 0) continue;
      const pr = data[o], pg = data[o + 1], pb = data[o + 2];
      let r0 = 0, g0 = 0, b0 = 0, wsum = 0;
      for (let dy = -r; dy <= r; dy++) {
        const sy = clamp(y + dy, 0, h - 1);
        const rowBase = (dy + r) * side + r;
        for (let dx = -r; dx <= r; dx++) {
          const so = (sy * w + clamp(x + dx, 0, w - 1)) * 4;
          const dr = data[so] - pr, dg = data[so + 1] - pg, db = data[so + 2] - pb;
          const wgt = spatial[rowBase + dx] * range[dr * dr + dg * dg + db * db];
          r0 += data[so] * wgt; g0 += data[so + 1] * wgt; b0 += data[so + 2] * wgt; wsum += wgt;
        }
      }
      out[o] = r0 / wsum; out[o + 1] = g0 / wsum; out[o + 2] = b0 / wsum;
    }
  }
  return { w, h, data: out };
}

export function kuwahara(img, radius = 2) {
  const r = Math.round(radius);
  if (r < 1) return clone(img);
  const { w, h, data } = img;
  const out = new Uint8ClampedArray(data);
  const n = (r + 1) * (r + 1);
  for (let y = 0; y < h; y++) {
    // pixels away from the border need no clamping at all: same additions in the
    // same order, without four clamp() calls per sample
    const interiorRow = y >= r && y + r < h;
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      let bestVar = Infinity, br = 0, bg = 0, bb = 0;
      const interior = interiorRow && x >= r && x + r < w;
      for (let q = 0; q < 4; q++) {
        let x0, y0;
        if (interior) {
          x0 = q % 2 === 0 ? x - r : x;
          y0 = q < 2 ? y - r : y;
        } else {
          x0 = q % 2 === 0 ? x - r : x;
          y0 = q < 2 ? y - r : y;
        }
        let sr = 0, sg = 0, sb = 0, sl = 0, sl2 = 0;
        for (let dy = 0; dy <= r; dy++) {
          if (interior) {
            let so = ((y0 + dy) * w + x0) * 4;
            for (let dx = 0; dx <= r; dx++) {
              sr += data[so]; sg += data[so + 1]; sb += data[so + 2];
              const l = 0.2126 * data[so] + 0.7152 * data[so + 1] + 0.0722 * data[so + 2];
              sl += l; sl2 += l * l;
              so += 4;
            }
          } else {
            const sy = clamp(y0 + dy, 0, h - 1);
            for (let dx = 0; dx <= r; dx++) {
              const sx = clamp(x0 + dx, 0, w - 1);
              const so = (sy * w + sx) * 4;
              sr += data[so]; sg += data[so + 1]; sb += data[so + 2];
              const l = 0.2126 * data[so] + 0.7152 * data[so + 1] + 0.0722 * data[so + 2];
              sl += l; sl2 += l * l;
            }
          }
        }
        const mean = sl / n;
        const variance = sl2 / n - mean * mean;
        if (variance < bestVar) { bestVar = variance; br = sr / n; bg = sg / n; bb = sb / n; }
      }
      out[o] = br; out[o + 1] = bg; out[o + 2] = bb;
    }
  }
  return { w, h, data: out };
}

/** Grow the opaque area by `px` pixels (dilate alpha + colour bleed). */
export function expandOutlines(img, px = 1) {
  const n = Math.round(px);
  if (n <= 0) return clone(img);
  const { w, h, data } = img;
  const out = new Uint8ClampedArray(data);
  for (let step = 0; step < n; step++) {
    const src = new Uint8ClampedArray(out);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        if (src[o + 3] > 8) continue;
        let sr = 0, sg = 0, sb = 0, sa = 0, cnt = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const sy = clamp(y + dy, 0, h - 1);
          for (let dx = -1; dx <= 1; dx++) {
            const sx = clamp(x + dx, 0, w - 1);
            const so = (sy * w + sx) * 4;
            if (src[so + 3] > 128) { sr += src[so]; sg += src[so + 1]; sb += src[so + 2]; sa += src[so + 3]; cnt++; }
          }
        }
        if (cnt) {
          out[o] = sr / cnt; out[o + 1] = sg / cnt; out[o + 2] = sb / cnt; out[o + 3] = sa / cnt;
        }
      }
    }
  }
  return { w, h, data: out };
}

/** Draw dark ink lines where the luminance gradient is strong. */
export function edgeLines(img, amount = 1, color = [0, 0, 0]) {
  if (amount <= 0) return clone(img);
  const { w, h, data } = img;
  const out = new Uint8ClampedArray(data);
  const lum = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    lum[i] = 0.2126 * data[o] + 0.7152 * data[o + 1] + 0.0722 * data[o + 2];
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const gx =
        lum[(y * w + clamp(x + 1, 0, w - 1))] - lum[(y * w + clamp(x - 1, 0, w - 1))];
      const gy =
        lum[clamp(y + 1, 0, h - 1) * w + x] - lum[clamp(y - 1, 0, h - 1) * w + x];
      const mag = Math.min(1, Math.hypot(gx, gy) / 140) * amount;
      if (mag <= 0.02) continue;
      const o = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) out[o + c] = out[o + c] * (1 - mag) + color[c] * mag;
    }
  }
  return { w, h, data: out };
}

/** Apply a filter chain described by simple objects. */
export function applyFilters(img, chain) {
  let cur = img;
  for (const f of chain) {
    switch (f.type) {
      case 'median': if (f.radius > 0) cur = median(cur, f.radius); break;
      case 'blur': if (f.radius > 0) cur = blur(cur, f.radius); break;
      case 'sharpen': if (f.amount > 0) cur = sharpen(cur, f.radius || 1, f.amount); break;
      case 'bilateral': if (f.radius > 0) cur = bilateral(cur, f.radius, f.sigma || 40); break;
      case 'kuwahara': if (f.radius > 0) cur = kuwahara(cur, f.radius); break;
      case 'outline': if (f.px > 0) cur = expandOutlines(cur, f.px); break;
      case 'edges': if (f.amount > 0) cur = edgeLines(cur, f.amount, f.color || [0, 0, 0]); break;
      default: break;
    }
  }
  return cur;
}
