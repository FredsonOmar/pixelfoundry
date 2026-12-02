import assert from 'node:assert/strict';
import {
  cleanFrameTitle, duplicateFrame, frameDelayMs, gifDelays, moveFrame,
  normalizeDuration, onionLayers, remapResults, removeFrame,
} from '../js/frames.js';
import { encodeGif, gifColourInfo } from '../js/gif.js';

const frame = (name, duration = null) => ({ name, duration, data: new Uint8ClampedArray(4), canvas: null });
const a = frame('a');
const b = frame('b');
const c = frame('c');

// ---- durations
assert.equal(frameDelayMs(a, 12), 1000 / 12);
assert.equal(frameDelayMs({ duration: 200 }, 12), 200);
assert.equal(frameDelayMs({ duration: 5 }, 12), 10);
assert.equal(frameDelayMs({ duration: 999999 }, 12), 60_000);
assert.deepEqual(gifDelays([a, { duration: 250 }], 10), [100, 250]);
assert.equal(normalizeDuration(''), null);
assert.equal(normalizeDuration('abc'), null);
assert.equal(normalizeDuration(0), null);
assert.equal(normalizeDuration('125.4'), 125);
assert.equal(normalizeDuration(4), 10);

// ---- reorder keeps object identity
const moved = moveFrame([a, b, c], 0, 2);
assert.deepEqual(moved.map((f) => f.name), ['b', 'c', 'a']);
assert.equal(moved[2], a);
assert.deepEqual(moveFrame([a, b, c], 9, 1).map((f) => f.name), ['a', 'b', 'c']);
assert.deepEqual(moveFrame([a, b, c], 1, 99).map((f) => f.name), ['a', 'c', 'b']);

// ---- duplicate copies pixels, not references
const src = { name: 'walk', data: new Uint8ClampedArray([1, 2, 3, 4]), canvas: {} };
const dup = duplicateFrame([src], 0);
assert.equal(dup.length, 2);
assert.equal(dup[1].name, 'walk copy');
assert.notEqual(dup[1].data, src.data);
assert.deepEqual(Array.from(dup[1].data), [1, 2, 3, 4]);
assert.equal(dup[1].canvas, null);
assert.equal(duplicateFrame([src], 4).length, 1);

// ---- delete never empties the strip
assert.deepEqual(removeFrame([a, b], 0).map((f) => f.name), ['b']);
assert.equal(removeFrame([a], 0).length, 1);
assert.equal(removeFrame([a, b], 7).length, 2);

// ---- names
assert.equal(cleanFrameTitle('  walk   01  '), 'walk 01');
assert.equal(cleanFrameTitle('   ', 'frame'), 'frame');
assert.equal(cleanFrameTitle(null, 'x'), 'x');
assert.equal(cleanFrameTitle('x'.repeat(200)).length, 120);

// ---- results follow frames across edits
const results = new Map([[0, { id: 'ra' }], [1, { id: 'rb' }]]);
const before = [a, b];
const after = [b, c, a];
const remapped = remapResults(results, before, after);
assert.equal(remapped.size, 2);
assert.equal(remapped.get(0).id, 'rb');
assert.equal(remapped.get(2).id, 'ra');
assert.equal(remapped.has(1), false);
assert.equal(remapResults(new Map(), before, after).size, 0);

// ---- onion neighbours stay in range
assert.deepEqual(onionLayers(0, 3, 1, 1), [{ index: 1, side: 'after', distance: 1 }]);
assert.deepEqual(onionLayers(2, 3, 1, 1), [{ index: 1, side: 'before', distance: 1 }]);
assert.deepEqual(onionLayers(1, 3, 2, 0), [{ index: 0, side: 'before', distance: 1 }]);
assert.deepEqual(onionLayers(0, 1, 2, 2), []);
assert.deepEqual(onionLayers(-1, 3), []);

// ---- the encoder honours frame.delayMs over the shared delay
const pixels = (r, g, b) => new Uint8ClampedArray([r, g, b, 255, r, g, b, 255, r, g, b, 255, r, g, b, 255]);
const gif = encodeGif([
  { w: 2, h: 2, data: pixels(255, 0, 0), delayMs: 40 },
  { w: 2, h: 2, data: pixels(0, 0, 255), delayMs: 250 },
], { delayMs: 100, loop: 0 });
const bytes = new Uint8Array(await gif.arrayBuffer());
const delays = [];
for (let i = 0; i + 8 < bytes.length; i++) {
  if (bytes[i] === 0x21 && bytes[i + 1] === 0xf9 && bytes[i + 2] === 4) {
    delays.push(bytes[i + 4] | (bytes[i + 5] << 8));
  }
}
assert.deepEqual(delays, [4, 25]);

// ---- a negative loop count produces a one-shot GIF (no NETSCAPE extension)
const hasLoopBlock = (buffer) => Buffer.from(buffer).includes(Buffer.from('NETSCAPE2.0'));
assert.equal(hasLoopBlock(bytes), true);
const once = new Uint8Array(await encodeGif([
  { w: 2, h: 2, data: pixels(255, 0, 0) },
  { w: 2, h: 2, data: pixels(0, 0, 255) },
], { delayMs: 100, loop: -1 }).arrayBuffer());
assert.equal(hasLoopBlock(once), false);

// ---- mixed frame sizes: the logical screen fits the largest frame, so no
// later frame is clipped by a smaller first frame.
const mixed = new Uint8Array(await encodeGif([
  { w: 2, h: 1, data: new Uint8ClampedArray([255, 0, 0, 255, 255, 0, 0, 255]) },
  { w: 3, h: 2, data: new Uint8ClampedArray([0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255, 255]) },
], { delayMs: 100, loop: -1 }).arrayBuffer());
assert.equal(mixed[6] | (mixed[7] << 8), 3);
assert.equal(mixed[8] | (mixed[9] << 8), 2);

// ---- GIF pixel round-trip: a tiny decoder keeps palette/LZW/transparency
// regressions visible without adding a runtime dependency.
function gifFirstFrame(bytes) {
  let p = 6;
  const u8 = () => bytes[p++];
  const u16 = () => { const v = bytes[p] | (bytes[p + 1] << 8); p += 2; return v; };
  const screenW = u16();
  const screenH = u16();
  const packed = u8(); u8(); u8();
  const global = [];
  if (packed & 0x80) {
    const n = 1 << ((packed & 7) + 1);
    for (let i = 0; i < n; i++) global.push(bytes[p++], bytes[p++], bytes[p++]);
  }
  let transparent = -1;
  for (;;) {
    const marker = u8();
    if (marker === 0x3b) throw new Error('GIF has no image');
    if (marker === 0x21) {
      const label = u8();
      if (label === 0xf9) {
        const n = u8();
        const flags = bytes[p];
        const t = bytes[p + 3];
        p += n;
        if (u8() !== 0) throw new Error('bad GIF control block');
        if (flags & 1) transparent = t;
      } else {
        for (;;) { const n = u8(); if (!n) break; p += n; }
      }
      continue;
    }
    if (marker !== 0x2c) throw new Error(`bad GIF marker ${marker}`);
    const left = u16();
    const top = u16();
    const w = u16();
    const h = u16();
    const ip = u8();
    let palette = global;
    if (ip & 0x80) {
      const n = 1 << ((ip & 7) + 1);
      palette = [];
      for (let i = 0; i < n; i++) palette.push(bytes[p++], bytes[p++], bytes[p++]);
    }
    const min = u8();
    const data = [];
    for (;;) { const n = u8(); if (!n) break; for (let i = 0; i < n; i++) data.push(bytes[p++]); }
    const indices = gifLzw(data, min, w * h);
    const rgba = new Uint8ClampedArray(screenW * screenH * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const index = indices[y * w + x];
      const o = ((top + y) * screenW + left + x) * 4;
      if (index === transparent) continue;
      rgba[o] = palette[index * 3];
      rgba[o + 1] = palette[index * 3 + 1];
      rgba[o + 2] = palette[index * 3 + 2];
      rgba[o + 3] = 255;
    }
    return { w: screenW, h: screenH, data: rgba };
  }
}

function gifLzw(data, min, expected) {
  const clear = 1 << min;
  const eoi = clear + 1;
  let dict;
  let codeSize;
  let next;
  const reset = () => {
    dict = [];
    for (let i = 0; i < clear; i++) dict[i] = Uint8Array.of(i);
    codeSize = min + 1;
    next = eoi + 1;
  };
  reset();
  let bit = 0;
  let prev = null;
  const out = [];
  const read = () => {
    let code = 0;
    for (let i = 0; i < codeSize; i++) {
      const b = data[bit >> 3];
      if (b === undefined) throw new Error('truncated GIF LZW data');
      code |= ((b >> (bit & 7)) & 1) << i;
      bit++;
    }
    return code;
  };
  while (out.length < expected) {
    const code = read();
    if (code === clear) { reset(); prev = null; continue; }
    if (code === eoi) break;
    let entry;
    if (code < dict.length && dict[code]) entry = dict[code];
    else if (code === next && prev) {
      entry = new Uint8Array(prev.length + 1);
      entry.set(prev);
      entry[prev.length] = prev[0];
    } else throw new Error(`bad GIF LZW code ${code}`);
    for (const value of entry) out.push(value);
    if (prev) {
      dict[next] = new Uint8Array(prev.length + 1);
      dict[next].set(prev);
      dict[next][prev.length] = entry[0];
      next++;
      if (next === (1 << codeSize) && codeSize < 12) codeSize++;
    }
    prev = entry;
  }
  assert.equal(out.length, expected);
  return out;
}

const roundW = 96;
const roundH = 96;
const roundColors = [[255, 0, 0, 255], [0, 255, 0, 255], [0, 0, 255, 255], [255, 255, 255, 0]];
const roundSource = new Uint8ClampedArray(roundW * roundH * 4);
let roundSeed = 1;
for (let i = 0; i < roundW * roundH; i++) {
  roundSeed = (Math.imul(roundSeed, 1664525) + 1013904223) >>> 0;
  roundSource.set(roundColors[(roundSeed >>> 16) & 3], i * 4);
}
const roundGif = new Uint8Array(await encodeGif([
  { w: roundW, h: roundH, data: roundSource },
], { delayMs: 100, loop: -1 }).arrayBuffer());
const roundDecoded = gifFirstFrame(roundGif);
assert.equal(roundDecoded.w, roundW);
assert.equal(roundDecoded.h, roundH);
for (let i = 0; i < roundSource.length; i += 4) {
  if (roundSource[i + 3] === 0) {
    assert.equal(roundDecoded.data[i + 3], 0);
  } else {
    assert.deepEqual(Array.from(roundDecoded.data.slice(i, i + 4)), Array.from(roundSource.slice(i, i + 4)));
  }
}

// ---- more colours than a GIF holds: a smooth 8192-colour field (each colour
// on two pixels) and one magenta pixel, the rarest colour, like a highlight.
// Keeping the 256 most frequent colours drops the highlight and covers only
// the top rows of the field; clustering keeps both close.
const manyW = 128, manyH = 128;
const many = new Uint8ClampedArray(manyW * manyH * 4);
for (let y = 0; y < manyH; y++) for (let x = 0; x < manyW; x++) {
  many.set([(x >> 1) * 4, y * 2, 100, 255], (y * manyW + x) * 4);
}
many.set([255, 0, 255, 255], (61 * manyW + 61) * 4);
assert.equal(gifColourInfo([{ w: manyW, h: manyH, data: many }]).reduced, true);
assert.equal(gifColourInfo([{ w: roundW, h: roundH, data: roundSource }]).reduced, false);
const manyDecoded = gifFirstFrame(new Uint8Array(await encodeGif([{ w: manyW, h: manyH, data: many }]).arrayBuffer()));
let manySum = 0;
for (let i = 0; i < many.length; i += 4) {
  manySum += Math.max(Math.abs(many[i] - manyDecoded.data[i]), Math.abs(many[i + 1] - manyDecoded.data[i + 1]), Math.abs(many[i + 2] - manyDecoded.data[i + 2]));
}
const spot = Array.from(manyDecoded.data.slice((61 * manyW + 61) * 4, (61 * manyW + 61) * 4 + 3));
assert.ok(spot[0] > 200 && spot[1] < 60 && spot[2] > 200, `the magenta pixel became ${spot}`);
// 256 colours tile the 2D gradient in steps of ~16 levels: ~8 is the floor
const manyMean = manySum / (manyW * manyH);
assert.ok(manyMean < 12, `mean max-channel error ${manyMean.toFixed(2)} over 8192 colours`);

console.log('frames: durations, reorder, duplicate, delete, rename, result remap, onion ranges, per-frame GIF delays, one-shot loops, mixed frame sizes and GIF palette/LZW round-trip verified, GIF colour reduction keeps rare colours');
