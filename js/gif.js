// Animated GIF encoder (GIF89a) for the export path.
//
// The pipeline hands us frames that are already palette-quantised, so the hard
// part is done: this module builds one indexed palette for the whole animation,
// maps every frame onto it (alpha 0 becomes the transparent index) and writes
// LZW data. No dependencies, no canvas round-trip.

import { compilePalette, nearestIndex, paletteFromSamples } from './dither.js';
import { SRGB_TO_LINEAR, rgbToOklab } from './color.js';
import { gifCentiseconds } from './frames.js';

const MAX_COLORS = 256;

/** Distinct opaque colours across the frames, with how often each appears. */
function colourCounts(frames) {
  const counts = new Map();
  for (const frame of frames) {
    const d = frame.data;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 128) continue;
      const key = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2];
      counts.set(key, (counts.get(key) || 0) + 1);
    }
  }
  return counts;
}

/**
 * How the frames fit a GIF: `colours` distinct opaque colours, and `reduced`
 * when they are more than one GIF palette holds (15-bit PS1 frames often are),
 * so the export can say so.
 */
export function gifColourInfo(frames) {
  const colours = colourCounts(frames).size;
  return { colours, reduced: colours > MAX_COLORS - (hasTransparency(frames) ? 1 : 0) };
}

function hasTransparency(frames) {
  for (const frame of frames) {
    const d = frame.data;
    for (let i = 3; i < d.length; i += 4) if (d[i] < 128) return true;
  }
  return false;
}

/**
 * Build one palette for the whole animation. Frames are already quantised, so
 * usually every colour fits and is kept exactly, most used first. Past 255/256
 * colours, keeping the most frequent ones drops rare but distinct colours (a
 * small bright highlight, a shadow hue), so the palette is clustered from the
 * pixels instead, in Oklab, as the automatic palette is.
 */
function buildPalette(frames) {
  const counts = colourCounts(frames);
  // one slot is spent on transparency when anything is see-through
  const transparent = hasTransparency(frames);
  const budget = transparent ? MAX_COLORS - 1 : MAX_COLORS;
  if (counts.size <= budget) {
    return { colors: [...counts.entries()].sort((a, b) => b[1] - a[1]).map((e) => e[0]), transparent, exact: true };
  }
  // sample the distinct colours weighted by use, capped so a long animation stays fast
  const samples = [];
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  const keep = Math.min(1, 60000 / total);
  for (const [key, count] of counts) {
    const n = Math.max(1, Math.round(count * keep));
    const s = [SRGB_TO_LINEAR[(key >> 16) & 255], SRGB_TO_LINEAR[(key >> 8) & 255], SRGB_TO_LINEAR[key & 255]];
    for (let i = 0; i < n; i++) samples.push(s);
  }
  const colors = paletteFromSamples(samples, budget, { iterations: 6 }).map((hex) => parseInt(hex, 16));
  return { colors, transparent, exact: false };
}

function indexFrame(frame, palette, transparentIndex) {
  const { colors } = palette;
  const lookup = new Map();
  colors.forEach((c, i) => lookup.set(c, i));
  // nearest in Oklab, memoised: only colours the palette does not hold exactly
  let compiled = null;
  const lab = [0, 0, 0];
  const nearest = (key) => {
    if (!compiled) compiled = compilePalette(colors.map((c) => c.toString(16).padStart(6, '0')));
    rgbToOklab(SRGB_TO_LINEAR[(key >> 16) & 255], SRGB_TO_LINEAR[(key >> 8) & 255], SRGB_TO_LINEAR[key & 255], lab);
    const index = nearestIndex(lab, compiled, 1, 1);
    lookup.set(key, index);
    return index;
  };
  const d = frame.data;
  const n = frame.w * frame.h;
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    if (d[o + 3] < 128) { out[i] = transparentIndex; continue; }
    const key = (d[o] << 16) | (d[o + 1] << 8) | d[o + 2];
    const hit = lookup.get(key);
    out[i] = hit === undefined ? nearest(key) : hit;
  }
  return out;
}

/** Integer nearest-neighbour zoom of an index plane. */
function zoomIndices(indices, w, h, factor) {
  if (factor <= 1) return { indices, w, h };
  const W = w * factor;
  const H = h * factor;
  const out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    const sy = (y / factor) | 0;
    for (let x = 0; x < W; x++) {
      out[y * W + x] = indices[sy * w + ((x / factor) | 0)];
    }
  }
  return { indices: out, w: W, h: H };
}

class ByteStream {
  constructor() {
    this.bytes = [];
  }
  byte(v) { this.bytes.push(v & 255); }
  short(v) { this.byte(v); this.byte(v >> 8); }
  ascii(text) { for (const ch of text) this.byte(ch.charCodeAt(0)); }
  table(table) { for (const b of table) this.byte(b); }
  toUint8() { return new Uint8Array(this.bytes); }
}

/** LZW-compress one index plane into GIF sub-blocks. */
function lzw(indices, minCodeSize, stream) {
  const clearCode = 1 << minCodeSize;
  const eoiCode = clearCode + 1;
  let codeSize = minCodeSize + 1;
  let nextCode = eoiCode + 1;
  let dict = new Map();

  let bitBuffer = 0;
  let bitCount = 0;
  const block = [];
  const flushBlock = () => {
    if (!block.length) return;
    stream.byte(block.length);
    for (const b of block) stream.byte(b);
    block.length = 0;
  };
  const emit = (code) => {
    bitBuffer |= code << bitCount;
    bitCount += codeSize;
    while (bitCount >= 8) {
      block.push(bitBuffer & 255);
      bitBuffer >>= 8;
      bitCount -= 8;
      if (block.length === 255) flushBlock();
    }
  };
  const resetDict = () => {
    dict = new Map();
    codeSize = minCodeSize + 1;
    nextCode = eoiCode + 1;
  };

  emit(clearCode);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i];
    const key = (prefix << 8) | k;
    const found = dict.get(key);
    if (found !== undefined) {
      prefix = found;
      continue;
    }
    emit(prefix);
    dict.set(key, nextCode);
    nextCode++;
    // GIF: grow the code size when the dictionary outgrows it, and start a new
    // dictionary once the 12-bit ceiling is reached
    if (nextCode > (1 << codeSize) && codeSize < 12) codeSize++;
    if (nextCode >= 4096) {
      emit(clearCode);
      resetDict();
    }
    prefix = k;
  }
  emit(prefix);
  emit(eoiCode);
  if (bitCount > 0) block.push(bitBuffer & 255);
  flushBlock();
  stream.byte(0); // block terminator
}

/**
 * Encode frames as an animated GIF89a.
 * @param {Array<{w:number,h:number,data:Uint8ClampedArray}>} frames
 * @param {{scale?:number, delayMs?:number, loop?:number}} options
 *   A frame may carry its own `delayMs`; it wins over the shared delay.
 * @returns {Blob}
 */
export function encodeGif(frames, { scale = 1, delayMs = 80, loop = 0 } = {}) {
  const palette = buildPalette(frames);
  const transparentIndex = palette.transparent ? palette.colors.length : 0;
  const tableSize = Math.max(2, 1 << Math.ceil(Math.log2(Math.max(2, palette.colors.length + (palette.transparent ? 1 : 0)))));
  const padded = palette.colors.slice();
  while (padded.length < tableSize) padded.push(0);

  // The logical screen must fit every frame. Frames from a mixed image batch
  // can have different aspect ratios; sizing the screen from frame 0 would clip
  // any later frame that is wider or taller.
  const width = Math.max(...frames.map((frame) => Math.round(frame.w * scale)));
  const height = Math.max(...frames.map((frame) => Math.round(frame.h * scale)));
  const stream = new ByteStream();

  stream.ascii('GIF89a');
  stream.short(width);
  stream.short(height);
  // global colour table, 8 bits per channel, table size 2^(n+1)
  const bits = Math.log2(tableSize) - 1;
  stream.byte(0x80 | (7 << 4) | bits);
  stream.byte(transparentIndex);
  stream.byte(0);
  for (const c of padded) {
    stream.byte((c >> 16) & 255);
    stream.byte((c >> 8) & 255);
    stream.byte(c & 255);
  }

  // loop forever (or the requested count)
  if (loop >= 0) {
    stream.byte(0x21);
    stream.byte(0xff);
    stream.byte(11);
    stream.ascii('NETSCAPE2.0');
    stream.byte(3);
    stream.byte(1);
    stream.short(loop);
    stream.byte(0);
  }

  // GIF delay is 1/100 s; frames may carry their own duration (animation timing)
  const sharedDelay = gifCentiseconds(delayMs);
  frames.forEach((frame, i) => {
    const own = Number(frame.delayMs);
    const delay = Number.isFinite(own) && own > 0 ? gifCentiseconds(own) : sharedDelay;
    const zoomed = zoomIndices(indexFrame(frame, palette, transparentIndex), frame.w, frame.h, scale);
    stream.byte(0x21);
    stream.byte(0xf9);
    stream.byte(4);
    // disposal 2 (restore to background) clears a previous larger frame
    // before a smaller one is drawn, so mixed-aspect batches do not ghost.
    stream.byte((palette.transparent ? 0x01 : 0x00) | 0x08);
    stream.short(delay);
    stream.byte(transparentIndex);
    stream.byte(0);
    stream.byte(0x2c);
    stream.short(0);
    stream.short(0);
    stream.short(zoomed.w);
    stream.short(zoomed.h);
    stream.byte(0);
    const bitsPerPixel = Math.max(2, Math.ceil(Math.log2(tableSize)));
    stream.byte(bitsPerPixel);
    lzw(zoomed.indices, bitsPerPixel, stream);
    if (i === frames.length - 1) stream.byte(0x3b);
  });
  return new Blob([stream.toUint8()], { type: 'image/gif' });
}
