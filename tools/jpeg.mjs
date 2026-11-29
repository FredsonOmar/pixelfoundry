// Baseline JPEG reader, pure JS.
//
// The web app can read anything, because the browser decodes it. The CLI cannot:
// Node has no image decoder, so `--batch` used to advertise jpg/webp/bmp and then
// die with "Not a PNG file" on the first photo. This decodes the format photos and
// most render outputs actually use: baseline sequential Huffman JPEG (SOF0/SOF1),
// 8-bit, grayscale / YCbCr / RGB / CMYK / YCCK, any chroma subsampling, restart
// intervals and EXIF orientation.
//
// Progressive JPEG (SOF2) is rejected with a message that says so, rather than
// half-decoded. Nothing here reads or writes files.

const MAX_IMAGE_PIXELS = 100_000_000;

const ZIGZAG = new Int32Array([
  0, 1, 8, 16, 9, 2, 3, 10,
  17, 24, 32, 25, 18, 11, 4, 5,
  12, 19, 26, 33, 40, 48, 41, 34,
  27, 20, 13, 6, 7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36,
  29, 22, 15, 23, 30, 37, 44, 51,
  58, 59, 52, 45, 38, 31, 39, 46,
  53, 60, 61, 54, 47, 55, 62, 63,
]);

// IDCT basis: f(x,y) = Σv Σu F(u,v)·M[u][x]·M[v][y], M[u][x] = ½·C(u)·cos((2x+1)uπ/16)
const M = new Float64Array(64);
for (let u = 0; u < 8; u++) {
  const c = u === 0 ? 1 / Math.SQRT2 : 1;
  for (let x = 0; x < 8; x++) M[u * 8 + x] = 0.5 * c * Math.cos(((2 * x + 1) * u * Math.PI) / 16);
}

function idctBlock(src, out, outStride, outOffset) {
  // A block with only a DC coefficient is the common case in flat-shaded
  // renders: every sample is the same value, so skip 1024 multiplies.
  let ac = 0;
  for (let i = 1; i < 64; i++) ac += Math.abs(src[i]);
  if (ac === 0) {
    const v = Math.max(0, Math.min(255, Math.round(src[0] / 8 + 128)));
    for (let y = 0; y < 8; y++) {
      const o = outOffset + y * outStride;
      for (let x = 0; x < 8; x++) out[o + x] = v;
    }
    return;
  }
  const tmp = idctBlock.tmp;
  for (let v = 0; v < 8; v++) {
    const r = v * 8;
    for (let x = 0; x < 8; x++) {
      let s = 0;
      for (let u = 0; u < 8; u++) s += src[r + u] * M[u * 8 + x];
      tmp[r + x] = s;
    }
  }
  for (let y = 0; y < 8; y++) {
    const o = outOffset + y * outStride;
    for (let x = 0; x < 8; x++) {
      let s = 0;
      for (let v = 0; v < 8; v++) s += tmp[v * 8 + x] * M[v * 8 + y];
      const value = Math.round(s + 128);
      out[o + x] = value < 0 ? 0 : value > 255 ? 255 : value;
    }
  }
}
idctBlock.tmp = new Float64Array(64);

class BitReader {
  constructor(buf, pos) {
    this.buf = buf;
    this.pos = pos;
    this.bits = 0;
    this.count = 0;
    this.marker = 0;      // set when entropy data ends
    this.restart = -1;    // restart marker seen, if any
  }

  fill() {
    if (this.count > 24) return;
    if (this.marker) throw new Error('truncated JPEG entropy data');
    if (this.pos >= this.buf.length) throw new Error('truncated JPEG entropy data');
    let byte = this.buf[this.pos++];
    if (byte === 0xff && this.pos < this.buf.length) {
      const next = this.buf[this.pos];
      if (next === 0x00) {
        this.pos++;                       // stuffed byte: real data 0xFF
      } else if (next >= 0xd0 && next <= 0xd7) {
        this.pos++;
        this.restart = next;              // caller handles the restart
        this.marker = next;
        byte = 0;
      } else {
        this.marker = next;               // real marker: scan is over
        this.pos--;
        byte = 0;
      }
    }
    this.bits = (this.bits << 8) | byte;
    this.count += 8;
  }

  bit() {
    if (this.count === 0) this.fill();
    this.count--;
    return (this.bits >> this.count) & 1;
  }

  /** Read n bits (n ≤ 16) as an unsigned value. */
  get(n) {
    while (this.count < n) this.fill();
    this.count -= n;
    return (this.bits >> this.count) & ((1 << n) - 1);
  }

  align() {
    this.count = 0;
    this.bits = 0;
  }

  /** Skip to just after `marker` (0xFFxx) and return its position. */
  findMarker() {
    this.align();
    let p = this.pos;
    const buf = this.buf;
    if (this.marker) {
      // a marker was already consumed while filling: resume after it
      const m = this.marker;
      this.marker = 0;
      if (m < 0xd0 || m > 0xd7) return { marker: m, pos: p + 2 };
    }
    while (p + 1 < buf.length) {
      if (buf[p] !== 0xff) { p++; continue; }
      let m = buf[p + 1];
      while (m === 0xff && p + 2 < buf.length) { p++; m = buf[p + 1]; }
      if (m === 0x00 || (m >= 0xd0 && m <= 0xd7)) { p += 2; continue; }
      this.pos = p + 2;
      return { marker: m, pos: p + 2 };
    }
    return { marker: 0xd9, pos: buf.length };
  }
}

function buildHuffman(counts, symbols) {
  const mincode = new Int32Array(17);
  const maxcode = new Int32Array(18).fill(-1);
  const valptr = new Int32Array(17);
  let code = 0;
  let k = 0;
  for (let l = 1; l <= 16; l++) {
    const n = counts[l - 1];
    valptr[l] = k;
    mincode[l] = code;
    code += n;
    k += n;
    maxcode[l] = n ? code - 1 : -1;
    code <<= 1;
  }
  return { mincode, maxcode, valptr, values: symbols };
}

function decodeHuffman(reader, h) {
  let code = 0;
  for (let l = 1; l <= 16; l++) {
    code = (code << 1) | reader.bit();
    const max = h.maxcode[l];
    if (max >= 0 && code <= max) return h.values[h.valptr[l] + code - h.mincode[l]];
  }
  throw new Error('bad Huffman code');
}

function receiveExtend(reader, n) {
  if (n === 0) return 0;
  const v = reader.get(n);
  return v < 1 << (n - 1) ? v - (1 << n) + 1 : v;
}

/** EXIF orientation (1..8) from an APP1 payload, or 1. */
function readOrientation(segment) {
  if (segment.length < 14) return 1;
  if (!(segment[0] === 0x45 && segment[1] === 0x78 && segment[2] === 0x69 && segment[3] === 0x66)) return 1;
  const tiff = 6;
  const order = (segment[tiff] << 8) | segment[tiff + 1];
  const little = order === 0x4949;
  if (!little && order !== 0x4d4d) return 1;
  const u16 = (o) => (little ? segment[o] | (segment[o + 1] << 8) : (segment[o] << 8) | segment[o + 1]);
  const u32 = (o) => (little
    ? segment[o] | (segment[o + 1] << 8) | (segment[o + 2] << 16) | (segment[o + 3] << 24)
    : (segment[o] << 24) | (segment[o + 1] << 16) | (segment[o + 2] << 8) | segment[o + 3]);
  if (u16(tiff + 2) !== 42) return 1;
  const ifd = tiff + u32(tiff + 4);
  if (ifd + 2 > segment.length) return 1;
  const count = u16(ifd);
  for (let i = 0; i < count; i++) {
    const entry = ifd + 2 + i * 12;
    if (entry + 12 > segment.length) break;
    if (u16(entry) === 0x0112) {
      const value = u16(entry + 8);
      return value >= 1 && value <= 8 ? value : 1;
    }
  }
  return 1;
}

function applyOrientation(img, orientation) {
  const { w, h, data } = img;
  if (orientation === 2) {
    for (let y = 0; y < h; y++) {
      const row = y * w * 4;
      for (let x = 0; x < w >> 1; x++) {
        const a = row + x * 4, b = row + (w - 1 - x) * 4;
        for (let c = 0; c < 4; c++) { const t = data[a + c]; data[a + c] = data[b + c]; data[b + c] = t; }
      }
    }
    return img;
  }
  const rotate = orientation >= 5;
  const outW = rotate ? h : w;
  const outH = rotate ? w : h;
  const out = new Uint8ClampedArray(outW * outH * 4);
  for (let y = 0; y < outH; y++) {
    for (let x = 0; x < outW; x++) {
      let sx, sy;
      switch (orientation) {
        case 3: sx = w - 1 - x; sy = h - 1 - y; break;
        case 4: sx = x; sy = h - 1 - y; break;
        case 5: sx = y; sy = x; break;
        case 6: sx = y; sy = h - 1 - x; break;
        case 7: sx = w - 1 - y; sy = h - 1 - x; break;
        case 8: sx = w - 1 - y; sy = x; break;
        default: sx = x; sy = y;
      }
      const s = (sy * w + sx) * 4, d = (y * outW + x) * 4;
      out[d] = data[s]; out[d + 1] = data[s + 1]; out[d + 2] = data[s + 2]; out[d + 3] = data[s + 3];
    }
  }
  return { w: outW, h: outH, data: out };
}

/**
 * Expand one axis. Ratios of 2 use triangle ("fancy") upsampling — 3/4 of the
 * nearest sample plus 1/4 of its neighbour, the filter libjpeg and the browsers
 * use — so chroma edges do not step on pixel boundaries. Other ratios fall back
 * to nearest neighbour.
 */
function expandAxis(src, w, h, ratio, horizontal) {
  if (ratio === 1) return src;
  const ow = horizontal ? w * ratio : w;
  const oh = horizontal ? h : h * ratio;
  const out = new Uint8Array(ow * oh);
  for (let y = 0; y < oh; y++) {
    const sy = horizontal ? y : Math.floor(y / ratio);
    for (let x = 0; x < ow; x++) {
      const sx = horizontal ? Math.floor(x / ratio) : x;
      const near = src[sy * w + sx];
      if (ratio !== 2) { out[y * ow + x] = near; continue; }
      const step = horizontal ? (x & 1 ? 1 : -1) : (y & 1 ? 1 : -1);
      if (horizontal) {
        const nx = sx + step;
        const n = src[sy * w + (nx < 0 ? 0 : nx >= w ? w - 1 : nx)];
        out[y * ow + x] = (3 * near + n + 2) >> 2;
      } else {
        const ny = sy + step;
        const n = src[(ny < 0 ? 0 : ny >= h ? h - 1 : ny) * w + sx];
        out[y * ow + x] = (3 * near + n + 2) >> 2;
      }
    }
  }
  return out;
}

/** Crop a padded component plane to the image, upsampling chroma as it goes. */
function upsamplePlane(plane, c, hmax, vmax, width, height) {
  const ratioX = hmax / c.h;
  const ratioY = vmax / c.v;
  const subW = Math.min(plane.w, Math.ceil(width / ratioX));
  const subH = Math.min(plane.h, Math.ceil(height / ratioY));
  const sub = new Uint8Array(subW * subH);
  for (let y = 0; y < subH; y++) sub.set(plane.data.subarray(y * plane.w, y * plane.w + subW), y * subW);
  const wide = expandAxis(sub, subW, subH, ratioX, true);
  const wideStride = subW * ratioX;
  const tall = expandAxis(wide, wideStride, subH, ratioY, false);
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) out.set(tall.subarray(y * wideStride, y * wideStride + width), y * width);
  return out;
}

export function decodeJpeg(buffer) {
  if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) throw new Error('not a JPEG file');

  let quant = [null, null, null, null];
  let huffDC = [null, null, null, null];
  let huffAC = [null, null, null, null];
  let frame = null;
  let restartInterval = 0;
  let adobe = null;
  let orientation = 1;
  let scan = null;
  let cmykInverted = null;
  let planes = null;

  let p = 2;
  const decodedScans = new Set();
  while (p < buffer.length) {
    if (buffer[p] !== 0xff) { p++; continue; }
    let marker = buffer[p + 1];
    while (marker === 0xff && p + 2 < buffer.length) { p++; marker = buffer[p + 1]; }
    p += 2;
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (marker === 0xd9) break;
    if (marker === 0x00) throw new Error('invalid JPEG marker stuffing outside entropy data');
    if (p + 2 > buffer.length) throw new Error('truncated JPEG marker');
    const length = (buffer[p] << 8) | buffer[p + 1];
    if (length < 2 || p + length > buffer.length) throw new Error('truncated JPEG segment');
    const segment = buffer.subarray(p + 2, p + length);
    const next = p + length;

    if (marker === 0xdb) {
      let q = 0;
      while (q < segment.length) {
        if (q + 1 > segment.length) throw new Error('truncated JPEG quantization table');
        const pq = segment[q] >> 4;
        const tq = segment[q] & 15;
        if (pq > 1 || tq > 3) throw new Error('invalid JPEG quantization table selector');
        q++;
        const bytes = pq ? 2 : 1;
        if (q + 64 * bytes > segment.length) throw new Error('truncated JPEG quantization table');
        const table = new Float64Array(64);
        for (let i = 0; i < 64; i++) {
          const value = pq ? (segment[q] << 8) | segment[q + 1] : segment[q];
          q += bytes;
          if (value === 0) throw new Error('invalid zero JPEG quantization value');
          table[ZIGZAG[i]] = value;
        }
        quant[tq] = table;
      }
    } else if (marker === 0xc4) {
      let q = 0;
      while (q < segment.length) {
        if (q + 17 > segment.length) throw new Error('truncated JPEG Huffman table');
        const tc = segment[q] >> 4;
        const th = segment[q] & 15;
        if (tc > 1 || th > 3) throw new Error('invalid JPEG Huffman table selector');
        q++;
        const counts = Array.from(segment.subarray(q, q + 16));
        q += 16;
        const total = counts.reduce((a, b) => a + b, 0);
        if (q + total > segment.length) throw new Error('truncated JPEG Huffman symbols');
        const symbols = Array.from(segment.subarray(q, q + total));
        q += total;
        const table = buildHuffman(counts, symbols);
        if (tc === 0) huffDC[th] = table; else huffAC[th] = table;
      }
    } else if (marker === 0xc0 || marker === 0xc1) {
      if (segment.length < 6) throw new Error('truncated JPEG frame header');
      const precision = segment[0];
      if (precision !== 8) throw new Error(`unsupported JPEG bit depth ${precision} (8-bit only)`);
      const height = (segment[1] << 8) | segment[2];
      const width = (segment[3] << 8) | segment[4];
      const count = segment[5];
      if (!width || !height || width * height > MAX_IMAGE_PIXELS) throw new Error('JPEG image dimensions are empty or exceed the 100-megapixel safety limit');
      if (![1, 3, 4].includes(count) || segment.length < 6 + count * 3) throw new Error(`unsupported or truncated JPEG component count ${count}`);
      const components = [];
      const ids = new Set();
      for (let i = 0; i < count; i++) {
        const o = 6 + i * 3;
        const id = segment[o], h = segment[o + 1] >> 4, v = segment[o + 1] & 15, tq = segment[o + 2];
        if (ids.has(id) || h < 1 || h > 4 || v < 1 || v > 4 || tq > 3) throw new Error('invalid JPEG component header');
        ids.add(id);
        components.push({ id, h, v, tq });
      }
      frame = { width, height, components };
    } else if (marker === 0xc2) {
      throw new Error('progressive JPEG is not supported (re-export as baseline, or use the web app)');
    } else if (marker === 0xc3 || (marker >= 0xc5 && marker <= 0xc7) || (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf)) {
      throw new Error(`unsupported JPEG coding process (marker 0x${marker.toString(16)})`);
    } else if (marker === 0xdd) {
      if (segment.length !== 2) throw new Error('invalid JPEG restart interval segment');
      restartInterval = (segment[0] << 8) | segment[1];
    } else if (marker === 0xe1) {
      orientation = readOrientation(segment);
    } else if (marker === 0xee) {
      if (segment.length >= 12 && segment[0] === 0x41 && segment[1] === 0x64 && segment[2] === 0x6f && segment[3] === 0x62 && segment[4] === 0x65) {
        adobe = { transform: segment[11] };
        cmykInverted = segment[11] === 0 || segment[11] === 2;
      }
    } else if (marker === 0xda) {
      if (!frame) throw new Error('JPEG scan before frame header');
      const count = segment[0];
      if (count < 1 || segment.length !== 1 + count * 2 + 3) throw new Error('truncated or malformed JPEG scan header');
      if (count > frame.components.length) throw new Error('JPEG scan has too many components');
      const parts = [];
      for (let i = 0; i < count; i++) {
        const o = 1 + i * 2;
        const component = frame.components.find((c) => c.id === segment[o]);
        if (!component) throw new Error('JPEG scan names an unknown component');
        if (decodedScans.has(component.id)) throw new Error('non-interleaved JPEG scans are not supported; re-export as a standard baseline JPEG');
        parts.push({ component, dc: segment[o + 1] >> 4, ac: segment[o + 1] & 15 });
      }
      const ss = segment[1 + count * 2], se = segment[2 + count * 2], ahAl = segment[3 + count * 2];
      if (ss !== 0 || se !== 63 || ahAl !== 0) throw new Error('non-sequential JPEG scans are not supported; re-export as baseline sequential');
      if (count !== frame.components.length) throw new Error('non-interleaved JPEG scans are not supported; re-export as a standard baseline JPEG');
      const spectral = { ss, se, ahAl };
      for (const part of parts) decodedScans.add(part.component.id);
      scan = { parts, spectral, pos: next };

      // Decode this scan into per-component sample planes.
      const { width, height, components } = frame;
      let hmax = 1, vmax = 1;
      for (const c of components) { hmax = Math.max(hmax, c.h); vmax = Math.max(vmax, c.v); }
      if (hmax * vmax > 10) throw new Error('JPEG sampling factors exceed the baseline limit');
      const mcusX = Math.ceil(width / (8 * hmax));
      const mcusY = Math.ceil(height / (8 * vmax));
      if (!planes) {
        planes = components.map((c) => {
          const pw = mcusX * c.h * 8;
          const ph = mcusY * c.v * 8;
          return { w: pw, h: ph, data: new Uint8Array(pw * ph) };
        });
      }
      const reader = new BitReader(buffer, next);
      const coef = new Float64Array(64);
      const preds = new Int32Array(components.length);
      let mcu = 0;
      const totalMcus = mcusX * mcusY;
      const restartEvery = restartInterval;

      for (let my = 0; my < mcusY; my++) {
        for (let mx = 0; mx < mcusX; mx++) {
          if (restartEvery && mcu > 0 && mcu % restartEvery === 0) {
            reader.align();
            const expected = 0xd0 + ((mcu / restartEvery - 1) & 7);
            let marker = reader.restart;
            reader.restart = -1;
            if (marker < 0) {
              let q = reader.pos;
              while (q + 1 < buffer.length && !(buffer[q] === 0xff && buffer[q + 1] >= 0xd0 && buffer[q + 1] <= 0xd7)) q++;
              if (q + 1 >= buffer.length) throw new Error('missing JPEG restart marker');
              marker = buffer[q + 1];
              reader.pos = q + 2;
            }
            reader.marker = 0;
            if (marker !== expected) throw new Error(`unexpected JPEG restart marker 0x${marker.toString(16)}; expected 0x${expected.toString(16)}`);
            preds.fill(0);
          }
          for (let si = 0; si < scan.parts.length; si++) {
            const part = scan.parts[si];
            const component = part.component;
            const ci = components.indexOf(component);
            const plane = planes[ci];
            const dcTable = huffDC[part.dc];
            const acTable = huffAC[part.ac];
            const qt = quant[component.tq];
            if (!dcTable || !acTable || !qt) throw new Error('JPEG scan is missing a table');
            for (let by = 0; by < component.v; by++) {
              for (let bx = 0; bx < component.h; bx++) {
                coef.fill(0);
                const t = decodeHuffman(reader, dcTable);
                preds[ci] += receiveExtend(reader, t);
                coef[0] = preds[ci] * qt[0];
                let k = 1;
                while (k < 64) {
                  const rs = decodeHuffman(reader, acTable);
                  const r = rs >> 4;
                  const s = rs & 15;
                  if (s === 0) {
                    if (r === 15) { k += 16; continue; }
                    break;
                  }
                  k += r;
                  if (k > 63) break;
                  coef[ZIGZAG[k]] = receiveExtend(reader, s) * qt[ZIGZAG[k]];
                  k++;
                }
                const px = (mx * component.h + bx) * 8;
                const py = (my * component.v + by) * 8;
                idctBlock(coef, plane.data, plane.w, py * plane.w + px);
              }
            }
          }
          mcu++;
        }
      }
      p = reader.pos;
      // find the next marker (end of scan / next scan)
      const found = reader.findMarker();
      if (found.marker >= 0xd0 && found.marker <= 0xd7) throw new Error('unexpected JPEG restart marker');
      p = found.pos - 2;    // reprocess the next marker in the main loop
      continue;
    }
    p = next;
  }

  if (!frame) throw new Error('JPEG has no frame header');
  const { width, height, components } = frame;
  if (!planes) throw new Error('JPEG has no image data');

  // Crop and upsample every component to full resolution.
  let hmax = 1, vmax = 1;
  for (const c of components) { hmax = Math.max(hmax, c.h); vmax = Math.max(vmax, c.v); }
  const full = components.map((c, i) => ({ w: width, h: height, data: upsamplePlane(planes[i], c, hmax, vmax, width, height) }));

  const data = new Uint8ClampedArray(width * height * 4);
  const transform = adobe ? adobe.transform : null;
  if (components.length === 1) {
    const y = full[0].data;
    for (let i = 0; i < width * height; i++) {
      const v = y[i];
      data[i * 4] = v; data[i * 4 + 1] = v; data[i * 4 + 2] = v; data[i * 4 + 3] = 255;
    }
  } else if (components.length === 3) {
    const rgb = transform === 0;        // Adobe flag 0 means the data is already RGB
    const [c0, c1, c2] = full;
    for (let i = 0; i < width * height; i++) {
      const o = i * 4;
      const a = c0.data[i], b = c1.data[i], c = c2.data[i];
      let r, g, bl;
      if (rgb) { r = a; g = b; bl = c; } else {
        r = a + 1.402 * (c - 128);
        g = a - 0.344136 * (b - 128) - 0.714136 * (c - 128);
        bl = a + 1.772 * (b - 128);
      }
      data[o] = r; data[o + 1] = g; data[o + 2] = bl; data[o + 3] = 255;
    }
  } else if (components.length === 4) {
    const ycck = transform === 2;
    // Adobe's APP14 transform 0 explicitly marks inverted CMYK. Without APP14,
    // polarity is ambiguous, so follow the common browser/libjpeg convention.
    const adobeCmyk = cmykInverted ?? true;
    for (let i = 0; i < width * height; i++) {
      const o = i * 4;
      const a = full[0].data[i], b = full[1].data[i], c = full[2].data[i], k = full[3].data[i];
      let cyan, magenta, yellow;
      if (ycck) {
        // Adobe YCCK stores inverted CMYK. YCbCr decodes to the inverted C/M/Y
        // planes, and the fourth component is inverted K: RGB = C'K'/255.
        const yy = a, cb = b - 128, cr = c - 128;
        cyan = yy + 1.402 * cr;
        magenta = yy - 0.344136 * cb - 0.714136 * cr;
        yellow = yy + 1.772 * cb;
        const ink = k / 255;
        data[o] = cyan * ink; data[o + 1] = magenta * ink; data[o + 2] = yellow * ink;
      } else if (adobeCmyk) {
        // Adobe APP14 transform 0 stores inverted CMYK components.
        const ink = k / 255;
        data[o] = a * ink; data[o + 1] = b * ink; data[o + 2] = c * ink;
      } else {
        // Unmarked CMYK is stored non-inverted.
        const ink = (255 - k) / 255;
        data[o] = (255 - a) * ink; data[o + 1] = (255 - b) * ink; data[o + 2] = (255 - c) * ink;
      }
      data[o + 3] = 255;
    }
  } else {
    throw new Error(`unsupported JPEG component count ${components.length}`);
  }

  let img = { w: width, h: height, data };
  if (orientation !== 1) img = applyOrientation(img, orientation);
  return img;
}
