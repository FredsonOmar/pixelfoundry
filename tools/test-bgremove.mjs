import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { quickKey, removeStrayPixels } from '../js/bgremove.js';
import { decodePng } from './png.mjs';
import { downscale } from '../js/scale.js';

// ---- quick key on synthetic scenes: a disc with a dark outline on a backdrop
const W = 160, H = 120;
const lerp = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const noise = (x, y, amp) => (((x * 73856093) ^ (y * 19349663)) >>> 0) % (2 * amp + 1) - amp;
function scene(backdrop, { cx = W / 2, cy = H / 2, r0 = 34, fill = [200, 40, 50] } = {}) {
  const img = { w: W, h: H, data: new Uint8ClampedArray(W * H * 4) };
  const truth = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const r = Math.hypot(x - cx, y - cy);
    let c;
    if (r < r0) { c = r > r0 - 4 ? [40, 20, 20] : fill; truth[y * W + x] = 1; } else c = backdrop(x, y);
    img.data.set([...c, 255], (y * W + x) * 4);
  }
  return { img, truth };
}
function rate(out, truth) {
  let left = 0, bg = 0, lost = 0, sub = 0;
  for (let i = 0; i < truth.length; i++) {
    const opaque = out.data[i * 4 + 3] >= 128;
    if (truth[i]) { sub++; if (!opaque) lost++; } else { bg++; if (opaque) left++; }
  }
  return { left: left / bg, lost: lost / sub };
}
const opts = { tolerance: 0.1, edge: 0, softness: 0.35, hardAlpha: true };
const backdrops = {
  'flat white': [() => [245, 245, 245], 0.1],
  'studio gradient': [(x, y) => lerp([210, 225, 245], [250, 250, 250], y / (H - 1)), 0.1],
  'strong gradient': [(x, y) => lerp([60, 90, 160], [240, 240, 250], y / (H - 1)), 0.1],
  'diagonal gradient': [(x, y) => lerp([30, 30, 60], [250, 220, 180], (x + y) / (W + H - 2)), 0.1],
  'noisy gradient': [(x, y) => lerp([90, 110, 150], [230, 230, 240], y / (H - 1)).map((v) => v + noise(x, y, 8)), 0.2],
  'wall and floor': [(x, y) => (y < H * 0.6 ? [235, 230, 220] : [150, 120, 90]), 0.1],
  vignette: [(x, y) => lerp([235, 235, 235], [120, 120, 120], Math.min(1, Math.hypot(x - W / 2, y - H / 2) / 100)), 0.1],
};
const subjects = {
  centre: {},
  'on the bottom edge': { cy: H - 20 },
  'on the bottom edge, floor colour': { cy: H - 20, fill: [150, 120, 90] },
};
for (const [bname, [fn, tolerance]] of Object.entries(backdrops)) {
  for (const [sname, s] of Object.entries(subjects)) {
    const { img, truth } = scene(fn, s);
    const r = rate(quickKey(img, { ...opts, tolerance }), truth);
    assert.ok(r.left < 0.02, `${bname} / ${sname}: ${(100 * r.left).toFixed(1)}% of the backdrop left`);
    assert.ok(r.lost < 0.01, `${bname} / ${sname}: ${(100 * r.lost).toFixed(1)}% of the subject lost`);
  }
}
// a subject sitting in a corner keeps its corner
for (const name of ['studio gradient', 'wall and floor', 'vignette']) {
  const { img, truth } = scene(backdrops[name][0], { cx: 18, cy: H - 18, r0: 30 });
  const r = rate(quickKey(img, opts), truth);
  assert.ok(r.lost < 0.01 && r.left < 0.02, `${name}, corner subject: lost ${r.lost}, left ${r.left}`);
}
// a fully transparent frame stays as it is
{
  const empty = { w: 4, h: 4, data: new Uint8ClampedArray(64) };
  assert.deepEqual(Array.from(quickKey(empty, opts).data), Array.from(empty.data));
}

// ---- photos: the key must not eat into a scene with no backdrop
const fixtures = path.join(import.meta.dirname, '..', 'test', 'fixtures');
const keyedShare = (name) => {
  const src = decodePng(fs.readFileSync(path.join(fixtures, name)));
  const k = Math.min(1, 256 / Math.max(src.w, src.h));
  const out = quickKey(downscale(src, Math.round(src.w * k), Math.round(src.h * k), 'box'), opts);
  let n = 0;
  for (let i = 3; i < out.data.length; i += 4) if (out.data[i] < 128) n++;
  return n / (out.data.length / 4);
};
assert.ok(keyedShare('portrait.png') < 0.02, 'portrait photo keyed');
assert.ok(keyedShare('landscape.png') < 0.02, 'landscape photo keyed');
const sprite = keyedShare('sprite.png');
assert.ok(sprite > 0.5 && sprite < 0.6, `sprite backdrop share ${sprite}`);

// ---- stray pixels: a lone pixel on the edge goes, a solid block stays
{
  const w = 6, h = 6;
  const img = { w, h, data: new Uint8ClampedArray(w * h * 4) };
  const put = (x, y) => img.data.set([255, 0, 0, 255], (y * w + x) * 4);
  put(0, 2);
  for (let y = 2; y < 5; y++) for (let x = 2; x < 5; x++) put(x, y);
  const out = removeStrayPixels(img);
  assert.equal(out.data[(2 * w + 0) * 4 + 3], 0, 'edge stray pixel kept');
  assert.equal(out.data[(3 * w + 3) * 4 + 3], 255, 'block centre removed');
}

console.log('bgremove: quick key follows gradients, wall/floor and vignette backdrops, keeps edge and corner subjects, leaves photos alone; stray edge pixels removed');
