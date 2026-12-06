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

/**
 * Flood fill from the border through the backdrop. A backdrop that changes
 * colour — a studio gradient, a wall and a floor, a vignette — is followed by
 * a model built from the border; when that model does not explain where the
 * fill stops, the key falls back to one flat colour, the border average.
 */
export function quickKey(img, opts = {}) {
  const tolerance = opts.tolerance ?? 0.12;
  const out = new Uint8ClampedArray(img.data);
  const straight = keyBackdrop(img, tolerance, false);
  let best = straight && straight.soft <= SOFT_STOP_MAX ? straight : null;
  if (!best) {
    // a radial falloff is curved, not straight: try the quadratic model
    const curved = keyBackdrop(img, tolerance, true);
    if (curved && curved.soft <= SOFT_STOP_MAX) best = curved;
  }
  const mask = best ? best.mask : flatBackdropMask(img, tolerance);
  if (mask) applyMask(out, img.w, img.h, mask, opts);
  return { w: img.w, h: img.h, data: out };
}

// Share of the fill's boundary that may stop inside open colour (where only
// the model said no) before the model is distrusted. Keyed backdrops stop at
// outlines (0 to 0.33 on the synthetic scenes); a flat-key case stops in open
// colour everywhere. Past this share the key falls back to the border average.
const SOFT_STOP_MAX = 0.5;
const RUN_DRIFT = 0.25;      // how fast a border run's reference follows it
const FILL_DRIFT = 0.1;      // how fast the fill's reference follows its path
const MODEL_SLACK = 1.5;     // Coons distance allowed, in tolerances
const CURVE_SLACK = 4;       // quadratic distance allowed, in tolerances
const BACKDROP_SHARE = 0.25; // border share that makes a run backdrop on its own
const MAX_GROUPS = 4;        // colour groups of backdrop runs kept apart
const CURVE_GAIN = 3;        // how much better a curved fit must be than a plane

/**
 * 1. Walk the border as one loop and cut it into runs where the colour jumps
 *    by more than the tolerance: a smooth gradient stays one run, a subject
 *    touching the edge becomes its own run, fenced by its outline.
 * 2. Backdrop runs: the longest run that reaches a corner, runs covering a
 *    quarter of the border, and corner runs that share one colour and together
 *    cover a quarter (a backdrop cut in pieces by a subject).
 * 3. Group the runs by colour. Each group gets a Coons patch over the border
 *    with its gaps bridged along the loop, so a wall and a floor are modelled
 *    apart and each one is exact in its own region. With `quadratic`, add a
 *    quadratic fit to the border for a radial falloff.
 * 4. The fill takes a pixel when it continues smoothly from its neighbour
 *    (through a slowly drifting reference) and sits close to one of the models.
 * Returns null when there is nothing to key.
 */
function keyBackdrop(img, tolerance, quadratic) {
  const { w, h, data } = img;
  const n = w * h;
  const tol2 = tolerance * tolerance;
  const lin = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    lin[i * 3] = SRGB_TO_LINEAR[data[i * 4]];
    lin[i * 3 + 1] = SRGB_TO_LINEAR[data[i * 4 + 1]];
    lin[i * 3 + 2] = SRGB_TO_LINEAR[data[i * 4 + 2]];
  }
  const see = (i) => data[i * 4 + 3] < 8;
  const dist2 = (a, b) => {
    const dr = lin[a * 3] - lin[b * 3], dg = lin[a * 3 + 1] - lin[b * 3 + 1], db = lin[a * 3 + 2] - lin[b * 3 + 2];
    return dr * dr + dg * dg + db * db;
  };
  const distTo = (i, arr, o) => {
    const dr = lin[i * 3] - arr[o], dg = lin[i * 3 + 1] - arr[o + 1], db = lin[i * 3 + 2] - arr[o + 2];
    return dr * dr + dg * dg + db * db;
  };

  // the border as a loop: top left->right, right down, bottom right->left, left up
  const loop = [];
  for (let x = 0; x < w; x++) loop.push(x);
  for (let y = 1; y < h; y++) loop.push(y * w + w - 1);
  if (h > 1) for (let x = w - 2; x >= 0; x--) loop.push((h - 1) * w + x);
  if (w > 1) for (let y = h - 2; y > 0; y--) loop.push(y * w);
  const L = loop.length;
  const corners = new Set([0, w - 1, n - 1, (h - 1) * w]);

  const runOf = new Int32Array(L).fill(-1);
  const runs = [];
  let cur = null;
  for (let k = 0; k < L; k++) {
    const i = loop[k];
    if (see(i)) { cur = null; continue; }
    if (!cur || distTo(i, cur.ref, 0) > tol2) {
      cur = { id: runs.length, len: 0, corner: false, ref: lin.slice(i * 3, i * 3 + 3), sum: [0, 0, 0] };
      runs.push(cur);
    }
    cur.len++;
    if (corners.has(i)) cur.corner = true;
    for (let c = 0; c < 3; c++) {
      cur.sum[c] += lin[i * 3 + c];
      cur.ref[c] += (lin[i * 3 + c] - cur.ref[c]) * RUN_DRIFT;
    }
    runOf[k] = cur.id;
  }
  // the loop closes: join the last run into the first when they meet smoothly
  if (runs.length > 1 && runOf[0] >= 0 && runOf[L - 1] >= 0) {
    const first = runs[runOf[0]], last = runs[runOf[L - 1]];
    if (first !== last && dist2(loop[0], loop[L - 1]) <= tol2) {
      first.len += last.len;
      first.corner = first.corner || last.corner;
      for (let c = 0; c < 3; c++) first.sum[c] += last.sum[c];
      for (let k = 0; k < L; k++) if (runOf[k] === last.id) runOf[k] = first.id;
      last.len = 0;
    }
  }
  const live = runs.filter((r) => r.len > 0);
  if (!live.length) return null;
  const longest = live.reduce((m, r) => (r.corner ? Math.max(m, r.len) : m), 0);
  const isBack = new Uint8Array(runs.length);
  for (const r of live) {
    if ((r.corner && r.len === longest) || r.len >= BACKDROP_SHARE * L) isBack[r.id] = 1;
  }
  const mean = (r) => r.sum.map((v) => v / r.len);
  const meanDist2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  for (const r of live) {
    if (isBack[r.id] || !r.corner) continue;
    const m = mean(r);
    const group = live.filter((o) => o.corner && meanDist2(mean(o), m) <= tol2);
    if (group.length > 1 && group.reduce((s, o) => s + o.len, 0) >= BACKDROP_SHARE * L) {
      for (const o of group) isBack[o.id] = 1;
    }
  }
  const known = [];
  for (let k = 0; k < L; k++) if (runOf[k] >= 0 && isBack[runOf[k]]) known.push(k);
  if (!known.length) return null;

  // colour groups of the backdrop runs, single linkage on their means
  const groups = [];
  for (const r of live) {
    if (!isBack[r.id]) continue;
    const m = mean(r);
    const g = groups.find((o) => meanDist2(o.mean, m) <= tol2);
    if (g) g.runs.push(r.id);
    else groups.push({ mean: m, runs: [r.id] });
  }
  if (groups.length > MAX_GROUPS) {
    // keep the groups that cover the most border; the rest join their nearest
    const weight = (g) => g.runs.reduce((s, id) => s + runs[id].len, 0);
    const kept = groups.slice().sort((a, b) => weight(b) - weight(a)).slice(0, MAX_GROUPS);
    const dropped = groups.filter((g) => !kept.includes(g));
    for (const g of dropped) {
      let best = kept[0], bestD = Infinity;
      for (const o of kept) { const d = meanDist2(o.mean, g.mean); if (d < bestD) { bestD = d; best = o; } }
      best.runs.push(...g.runs);
    }
    groups.length = 0;
    groups.push(...kept);
  }
  for (const g of groups) {
    // border colours in sRGB with the gaps between this group's runs bridged
    g.border = new Float32Array(L * 3);
    const own = [];
    for (let k = 0; k < L; k++) if (runOf[k] >= 0 && g.runs.includes(runOf[k])) own.push(k);
    for (const k of own) for (let c = 0; c < 3; c++) g.border[k * 3 + c] = data[loop[k] * 4 + c];
    for (let j = 0; j < own.length; j++) {
      const a = own[j], b = own[(j + 1) % own.length];
      const gap = (b - a + L) % L || L;
      for (let s = 1; s < gap; s++) {
        const k = (a + s) % L, t = s / gap;
        for (let c = 0; c < 3; c++) g.border[k * 3 + c] = g.border[a * 3 + c] + (g.border[b * 3 + c] - g.border[a * 3 + c]) * t;
      }
    }
  }

  const at = new Int32Array(n);
  loop.forEach((i, k) => { at[i] = k; });
  const toLinear = (v) => {
    const k = clamp(v, 0, 255), f = Math.floor(k);
    return f >= 255 ? SRGB_TO_LINEAR[255] : SRGB_TO_LINEAR[f] + (SRGB_TO_LINEAR[f + 1] - SRGB_TO_LINEAR[f]) * (k - f);
  };
  // Coons patch of one group at (x, y): the four border values there, minus
  // the bilinear correction of the corners. Linear gradients and a wall/floor
  // split come out exact; sRGB values are interpolated, then made linear.
  const coons = (g, x, y, c) => {
    const B = g.border;
    const t = B[at[x] * 3 + c], b = B[at[(h - 1) * w + x] * 3 + c];
    const l = B[at[y * w] * 3 + c], r = B[at[y * w + w - 1] * 3 + c];
    const c00 = B[at[0] * 3 + c], c10 = B[at[w - 1] * 3 + c], c01 = B[at[(h - 1) * w] * 3 + c], c11 = B[at[n - 1] * 3 + c];
    const u = w > 1 ? x / (w - 1) : 0, v = h > 1 ? y / (h - 1) : 0;
    return toLinear((1 - v) * t + v * b + (1 - u) * l + u * r
      - ((1 - u) * (1 - v) * c00 + u * (1 - v) * c10 + (1 - u) * v * c01 + u * v * c11));
  };
  const modelTol2 = tol2 * MODEL_SLACK * MODEL_SLACK;

  let poly = null;
  if (quadratic) {
    // least squares fit over the backdrop border, per channel, in linear
    // light, on coordinates normalised to [-1, 1]; a radial falloff needs the
    // curved terms, so the plane is fitted too and the curve must beat it
    const nx = (i) => (w > 1 ? (i % w) / (w - 1) : 0) * 2 - 1;
    const ny = (i) => (h > 1 ? ((i / w) | 0) / (h - 1) : 0) * 2 - 1;
    const fit = (terms) => {
      const T = terms.length;
      const M = new Float64Array(T * T), rhs = new Float64Array(T * 3);
      for (const k of known) {
        const i = loop[k];
        const b = terms.map((t) => t(nx(i), ny(i)));
        for (let r = 0; r < T; r++) {
          for (let c = 0; c < T; c++) M[r * T + c] += b[r] * b[c];
          for (let ch = 0; ch < 3; ch++) rhs[r * 3 + ch] += b[r] * lin[i * 3 + ch];
        }
      }
      for (let r = 0; r < T; r++) M[r * T + r] += 1e-6; // a border with no spread still solves
      for (let col = 0; col < T; col++) {
        let pivot = col;
        for (let r = col + 1; r < T; r++) if (Math.abs(M[r * T + col]) > Math.abs(M[pivot * T + col])) pivot = r;
        if (Math.abs(M[pivot * T + col]) < 1e-12) return null;
        if (pivot !== col) {
          for (let c = 0; c < T; c++) { const t = M[col * T + c]; M[col * T + c] = M[pivot * T + c]; M[pivot * T + c] = t; }
          for (let ch = 0; ch < 3; ch++) { const t = rhs[col * 3 + ch]; rhs[col * 3 + ch] = rhs[pivot * 3 + ch]; rhs[pivot * 3 + ch] = t; }
        }
        for (let r = 0; r < T; r++) {
          if (r === col) continue;
          const f = M[r * T + col] / M[col * T + col];
          if (!f) continue;
          for (let c = col; c < T; c++) M[r * T + c] -= f * M[col * T + c];
          for (let ch = 0; ch < 3; ch++) rhs[r * 3 + ch] -= f * rhs[col * 3 + ch];
        }
      }
      const coef = Array.from({ length: T }, (_, r) => [rhs[r * 3] / M[r * T + r], rhs[r * 3 + 1] / M[r * T + r], rhs[r * 3 + 2] / M[r * T + r]]);
      let sum = 0;
      for (const k of known) {
        const i = loop[k];
        const b = terms.map((t) => t(nx(i), ny(i)));
        for (let ch = 0; ch < 3; ch++) {
          let p = 0;
          for (let r = 0; r < T; r++) p += coef[r][ch] * b[r];
          sum += (p - lin[i * 3 + ch]) ** 2;
        }
      }
      return { coef, terms, rms: Math.sqrt(sum / known.length) };
    };
    const plane = fit([(x, y) => 1, (x) => x, (x, y) => y]);
    const curve = fit([(x, y) => 1, (x) => x, (x, y) => y, (x) => x * x, (x, y) => x * y, (x, y) => y * y]);
    // a photo's border is no straighter than a curved fit makes it; a vignette is
    if (plane && curve && curve.rms <= tolerance && plane.rms >= CURVE_GAIN * curve.rms) {
      poly = { coef: curve.coef, terms: curve.terms, nx, ny };
    }
  }
  const curveTol2 = modelTol2 * CURVE_SLACK * CURVE_SLACK;
  const nearModel = (i) => {
    const x = i % w, y = (i / w) | 0;
    for (const g of groups) {
      let e = 0;
      for (let c = 0; c < 3; c++) e += (lin[i * 3 + c] - coons(g, x, y, c)) ** 2;
      if (e <= modelTol2) return true;
    }
    if (!poly) return false;
    const b = poly.terms.map((t) => t(poly.nx(i), poly.ny(i)));
    let e = 0;
    for (let c = 0; c < 3; c++) {
      let p = 0;
      for (let r = 0; r < 6; r++) p += poly.coef[r][c] * b[r];
      e += (p - lin[i * 3 + c]) ** 2;
    }
    return e <= curveTol2;
  };

  const mask = new Uint8Array(n); // 1 = background
  const ref = new Float32Array(n * 3);
  const hasRef = new Uint8Array(n);
  const queue = [];
  for (let k = 0; k < L; k++) {
    const i = loop[k];
    if (mask[i]) continue;
    if (see(i)) { mask[i] = 1; queue.push(i); continue; }
    if (!isBack[runOf[k]]) continue;
    mask[i] = 1; hasRef[i] = 1;
    ref.set(lin.subarray(i * 3, i * 3 + 3), i * 3);
    queue.push(i);
  }
  const push = (from, i) => {
    if (mask[i]) return;
    if (see(i)) {
      // see-through pixels pass the reference on
      mask[i] = 1;
      if (hasRef[from]) { hasRef[i] = 1; ref.copyWithin(i * 3, from * 3, from * 3 + 3); }
      queue.push(i);
      return;
    }
    if (!hasRef[from]) return;
    if (distTo(i, ref, from * 3) > tol2 || !nearModel(i)) return;
    mask[i] = 1; hasRef[i] = 1;
    for (let c = 0; c < 3; c++) ref[i * 3 + c] = ref[from * 3 + c] + (lin[i * 3 + c] - ref[from * 3 + c]) * FILL_DRIFT;
    queue.push(i);
  };
  for (let q = 0; q < queue.length; q++) {
    const i = queue[q];
    const x = i % w;
    if (x > 0) push(i, i - 1);
    if (x < w - 1) push(i, i + 1);
    if (i >= w) push(i, i - w);
    if (i + w < n) push(i, i + w);
  }

  // where did the fill stop: at an outline (a colour jump) or in smooth colour?
  let hard = 0, soft = 0;
  const edge = (i, j) => { if (!mask[j]) { if (dist2(i, j) > tol2) hard++; else soft++; } };
  for (let i = 0; i < n; i++) {
    if (!mask[i] || see(i)) continue;
    const x = i % w;
    if (x > 0) edge(i, i - 1);
    if (x < w - 1) edge(i, i + 1);
    if (i >= w) edge(i, i - w);
    if (i + w < n) edge(i, i + w);
  }
  return { mask, soft: soft / Math.max(1, hard + soft) };
}

/** Flood fill through colours close to the border average. */
function flatBackdropMask(img, tolerance) {
  const { w, h, data } = img;
  const [br, bg, bb, n] = sampleBorder(img);
  if (!n) return null;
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
  return mask;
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
