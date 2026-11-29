// Animated GIF encoder (GIF89a) for the export path.
//
// The pipeline hands us frames that are already palette-quantised, so the hard
// part is done: this module builds one indexed palette for the whole animation,
// maps every frame onto it (alpha 0 becomes the transparent index) and writes
// LZW data. No dependencies, no canvas round-trip.

const MAX_COLORS = 256;

/** Build one palette from quantised frames: exact colours, most used first. */
function buildPalette(frames) {
  const counts = new Map();
  for (const frame of frames) {
    const d = frame.data;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 128) continue;
      const key = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2];
      counts.set(key, (counts.get(key) || 0) + 1);
    }
  }
  // one slot is spent on transparency when anything is see-through
  let transparent = false;
  for (const frame of frames) {
    const d = frame.data;
    for (let i = 3; i < d.length; i += 4) {
      if (d[i] < 128) { transparent = true; break; }
    }
    if (transparent) break;
  }
  const budget = transparent ? MAX_COLORS - 1 : MAX_COLORS;
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, budget).map((e) => e[0]);
  return { colors: sorted, transparent };
}

/** Nearest palette index by weighted RGB distance — only used past 256 colours. */
function nearest(colors, r, g, b) {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < colors.length; i++) {
    const c = colors[i];
    const dr = ((c >> 16) & 255) - r;
    const dg = ((c >> 8) & 255) - g;
    const db = (c & 255) - b;
    const d = dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11;
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}

function indexFrame(frame, palette, transparentIndex) {
  const { colors } = palette;
  const lookup = new Map();
  colors.forEach((c, i) => lookup.set(c, i));
  const d = frame.data;
  const n = frame.w * frame.h;
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    if (d[o + 3] < 128) { out[i] = transparentIndex; continue; }
    const key = (d[o] << 16) | (d[o + 1] << 8) | d[o + 2];
    const hit = lookup.get(key);
    out[i] = hit === undefined ? nearest(colors, d[o], d[o + 1], d[o + 2]) : hit;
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
  const sharedDelay = Math.max(2, Math.round(delayMs / 10));
  frames.forEach((frame, i) => {
    const own = Number(frame.delayMs);
    const delay = Number.isFinite(own) && own > 0 ? Math.max(2, Math.round(own / 10)) : sharedDelay;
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
