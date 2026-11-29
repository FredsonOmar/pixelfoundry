// Minimal PNG reader/writer for the Node CLI (8/16-bit, non-interlaced + Adam7).
import zlib from 'node:zlib';

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function decodePng(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (!buf.subarray(0, 8).equals(PNG_SIG)) throw new Error('Not a PNG file');
  let pos = 8;
  let ihdr = null;
  const idat = [];
  let plte = null;
  let trns = null;
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    pos += 12 + len;
    if (type === 'IHDR') {
      ihdr = {
        width: data.readUInt32BE(0),
        height: data.readUInt32BE(4),
        bitDepth: data[8],
        colorType: data[9],
        interlace: data[12],
      };
    } else if (type === 'PLTE') plte = data;
    else if (type === 'tRNS') trns = data;
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
  }
  if (!ihdr) throw new Error('PNG missing IHDR');
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ihdr.colorType];
  if (!channels) throw new Error('Unsupported colour type ' + ihdr.colorType);
  const bpp = Math.max(1, (channels * ihdr.bitDepth) >> 3);
  const out = new Uint8ClampedArray(ihdr.width * ihdr.height * 4);

  const passes = ihdr.interlace === 1
    ? [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]]
    : [[0, 0, 1, 1]];

  let offset = 0;
  for (const [x0, y0, dx, dy] of passes) {
    const pw = Math.ceil((ihdr.width - x0) / dx);
    const ph = Math.ceil((ihdr.height - y0) / dy);
    if (pw <= 0 || ph <= 0) continue;
    const stride = Math.ceil((pw * channels * ihdr.bitDepth) / 8);
    const prev = new Uint8Array(stride);
    for (let y = 0; y < ph; y++) {
      const filter = raw[offset++];
      const line = Uint8Array.prototype.slice.call(raw, offset, offset + stride);
      offset += stride;
      const recon = new Uint8Array(stride);
      for (let i = 0; i < stride; i++) {
        const a = i >= bpp ? recon[i - bpp] : 0;
        const b = prev[i];
        let c = i >= bpp ? prev[i - bpp] : 0;
        let v = line[i];
        switch (filter) {
          case 0: break;
          case 1: v = (v + a) & 255; break;
          case 2: v = (v + b) & 255; break;
          case 3: v = (v + ((a + b) >> 1)) & 255; break;
          case 4: {
            const p = a + b - c;
            const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
            c = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
            v = (v + c) & 255;
            break;
          }
          default: throw new Error('Bad PNG filter ' + filter);
        }
        recon[i] = v;
      }
      recon.forEach((v, i) => { prev[i] = v; });
      for (let x = 0; x < pw; x++) {
        const px = x0 + x * dx, py = y0 + y * dy;
        if (px >= ihdr.width || py >= ihdr.height) continue;
        const o = (py * ihdr.width + px) * 4;
        const read = (ch) => {
          if (ihdr.bitDepth === 8) return recon[x * channels + ch];
          if (ihdr.bitDepth === 16) return recon[(x * channels + ch) * 2];
          const bit = x * channels + ch;
          const shift = 8 - ihdr.bitDepth - (bit % 8);
          return ((recon[(bit * ihdr.bitDepth) >> 3] >> shift) & ((1 << ihdr.bitDepth) - 1))
            * Math.round(255 / ((1 << ihdr.bitDepth) - 1));
        };
        if (ihdr.colorType === 0) { const g = read(0); out[o] = g; out[o + 1] = g; out[o + 2] = g; out[o + 3] = 255; }
        else if (ihdr.colorType === 2) { out[o] = read(0); out[o + 1] = read(1); out[o + 2] = read(2); out[o + 3] = 255; }
        else if (ihdr.colorType === 3) {
          const idx = read(0) / Math.round(255 / ((1 << ihdr.bitDepth) - 1));
          const i3 = (x * channels) >> (ihdr.bitDepth === 8 ? 0 : 0);
          const paletteIndex = ihdr.bitDepth === 8 ? recon[x] : idx;
          out[o] = plte[paletteIndex * 3];
          out[o + 1] = plte[paletteIndex * 3 + 1];
          out[o + 2] = plte[paletteIndex * 3 + 2];
          out[o + 3] = trns && paletteIndex < trns.length ? trns[paletteIndex] : 255;
          void i3;
        } else if (ihdr.colorType === 4) { const g = read(0); out[o] = g; out[o + 1] = g; out[o + 2] = g; out[o + 3] = read(1); }
        else { out[o] = read(0); out[o + 1] = read(1); out[o + 2] = read(2); out[o + 3] = read(3); }
      }
    }
  }
  return { w: ihdr.width, h: ihdr.height, data: out };
}

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = c ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

export function encodePng(img) {
  const { w, h, data } = img;
  const stride = w * 4;
  const raw = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (stride + 1)] = 0;
    Buffer.from(data.buffer, data.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    PNG_SIG,
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
