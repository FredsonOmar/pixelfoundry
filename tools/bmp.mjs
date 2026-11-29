// BMP reader, pure JS. Uncompressed Windows bitmaps only (BI_RGB and
// BI_BITFIELDS): 1, 4, 8, 16, 24 and 32 bits per pixel, bottom-up or top-down,
// with a palette when the depth needs one. RLE bitmaps and OS/2 headers are
// rejected with a message that says what to do instead.
//
// The CLI needs this for the same reason it needs the JPEG reader: it advertises
// bmp in `--batch --ext` and Node has no image decoder at all.

function masksFrom(bpp, compression, headerSize, file, dataOffset) {
  // BI_BITFIELDS masks live after a 40-byte header or inside a V2/V3+ header.
  if (compression === 3 || compression === 6) {
    const pos = headerSize >= 52 ? 14 + 40 : 14 + headerSize;
    const mask = (o) => file.readUInt32LE(o);
    const hasEmbeddedAlpha = headerSize >= 56;
    const alphaPos = hasEmbeddedAlpha ? 14 + 52 : pos + 12;
    const requiredMaskBytes = hasEmbeddedAlpha ? 12 : compression === 6 ? 16 : 12;
    if (pos + requiredMaskBytes > dataOffset) throw new Error('BMP bitfield masks are truncated');
    const alpha = bpp === 32 && (hasEmbeddedAlpha || compression === 6) ? mask(alphaPos) : 0;
    return [mask(pos), mask(pos + 4), mask(pos + 8), alpha];
  }
  // BI_RGB uses RGB555 for 16-bit and the conventional B,G,R,(unused) byte
  // layout for 32-bit. A zero alpha byte is normalized to opaque below.
  if (bpp === 16) return [0x7c00, 0x03e0, 0x001f, 0];
  if (bpp === 32) return [0x00ff0000, 0x0000ff00, 0x000000ff, 0];
  return null;
}

function shiftOf(mask) {
  if (!mask) return { shift: 0, bits: 0 };
  let shift = 0;
  while (((mask >> shift) & 1) === 0 && shift < 32) shift++;
  let bits = 0;
  while (((mask >> (shift + bits)) & 1) === 1 && shift + bits < 32) bits++;
  return { shift, bits };
}

export function decodeBmp(buffer) {
  const file = buffer;
  if (file.length < 2 || file[0] !== 0x42 || file[1] !== 0x4d) throw new Error('not a BMP file');
  if (file.length < 54) throw new Error('BMP header is truncated');
  const dataOffset = file.readUInt32LE(10);
  const headerSize = file.readUInt32LE(14);
  if (headerSize === 12) throw new Error('OS/2 BMP headers are not supported; re-save as a Windows bitmap');
  if (headerSize < 40 || 14 + headerSize > file.length) throw new Error('unsupported or truncated Windows BMP header');
  if (dataOffset < 14 + headerSize || dataOffset > file.length) throw new Error('BMP pixel offset is invalid');
  const width = file.readInt32LE(18);
  const rawHeight = file.readInt32LE(22);
  const bpp = file.readUInt16LE(28);
  const compression = file.readUInt32LE(30);
  const topDown = rawHeight < 0;
  const height = Math.abs(rawHeight);
  if (width <= 0 || height <= 0) throw new Error('BMP has an empty image size');
  if (compression === 1 || compression === 2) throw new Error('RLE-compressed BMP is not supported; re-save as uncompressed');
  if (compression !== 0 && compression !== 3 && compression !== 6) throw new Error(`BMP compression ${compression} is not supported`);
  if (compression !== 0 && bpp !== 16 && bpp !== 32) throw new Error('BMP bitfields require 16-bit or 32-bit pixels');
  if (![1, 4, 8, 16, 24, 32].includes(bpp)) throw new Error(`BMP bit depth ${bpp} is not supported`);
  if (width * height > 100_000_000) throw new Error('BMP image dimensions exceed the 100-megapixel safety limit');

  // Palette, when the depth needs one.
  let palette = null;
  if (bpp <= 8) {
    const declared = file.readUInt32LE(46) || 0;
    const count = declared > 0 ? declared : 1 << bpp;
    if (count > (1 << bpp)) throw new Error(`BMP palette has too many entries for ${bpp}-bit pixels`);
    const start = 14 + headerSize;
    if (start + count * 4 > file.length) throw new Error('BMP palette is truncated');
    palette = new Uint8Array(count * 3);
    for (let i = 0; i < count; i++) {
      palette[i * 3] = file[start + i * 4 + 2];      // BMP stores B, G, R
      palette[i * 3 + 1] = file[start + i * 4 + 1];
      palette[i * 3 + 2] = file[start + i * 4];
    }
  }

  if (bpp <= 8 && dataOffset < 14 + headerSize + (file.readUInt32LE(46) || (1 << bpp)) * 4) {
    throw new Error('BMP palette overlaps pixel data');
  }
  const masks = masksFrom(bpp, compression, headerSize, file, dataOffset);
  if (compression === 3 || compression === 6) {
    const limit = bpp === 32 ? 0xffffffff : (1 << bpp) - 1;
    if (!masks || !masks[0] || !masks[1] || !masks[2] || masks.some((mask) => mask & ~limit)) throw new Error('BMP bitfield masks are invalid');
    const used = masks.filter(Boolean);
    for (let i = 0; i < used.length; i++) for (let j = i + 1; j < used.length; j++) if (used[i] & used[j]) throw new Error('BMP bitfield masks overlap');
    if (compression === 6 && !masks[3]) throw new Error('BMP alpha bitfield mask is missing');
  }
  const rowSize = Math.floor((bpp * width + 31) / 32) * 4;
  const pixelEnd = dataOffset + rowSize * height;
  if (!Number.isSafeInteger(pixelEnd) || pixelEnd > file.length) throw new Error('BMP pixel data is truncated');

  const out = new Uint8ClampedArray(width * height * 4);
  const channels = masks ? masks.map(shiftOf) : null;

  for (let y = 0; y < height; y++) {
    const srcRow = topDown ? y : height - 1 - y;
    const base = dataOffset + srcRow * rowSize;
    const outRow = y * width * 4;
    for (let x = 0; x < width; x++) {
      const o = outRow + x * 4;
      if (bpp === 24) {
        const p = base + x * 3;
        out[o] = file[p + 2]; out[o + 1] = file[p + 1]; out[o + 2] = file[p]; out[o + 3] = 255;
      } else if (bpp === 32 || bpp === 16) {
        const p = base + x * (bpp >> 3);
        const value = bpp === 32 ? file.readUInt32LE(p) : file.readUInt16LE(p);
        const read = (i) => {
          const { shift, bits } = channels[i];
          if (!bits) return 0;
          const raw = (value & masks[i]) >>> shift;
          const max = (1 << bits) - 1;
          return Math.round((raw / max) * 255);
        };
        out[o] = read(0); out[o + 1] = read(1); out[o + 2] = read(2);
        out[o + 3] = bpp === 32 && masks[3] ? read(3) : 255;
      } else {
        let index;
        if (bpp === 8) index = file[base + x];
        else if (bpp === 4) {
          const byte = file[base + (x >> 1)];
          index = x & 1 ? byte & 15 : byte >> 4;
        } else {
          const byte = file[base + (x >> 3)];
          index = (byte >> (7 - (x & 7))) & 1;
        }
        if (index * 3 + 2 >= palette.length) throw new Error(`BMP palette index ${index} is out of range`);
        out[o] = palette[index * 3]; out[o + 1] = palette[index * 3 + 1]; out[o + 2] = palette[index * 3 + 2];
        out[o + 3] = 255;
      }
    }
  }

  // Alpha is meaningful only for explicit BI_BITFIELDS alpha masks. A BI_RGB
  // high byte is reserved and often contains arbitrary data; ignore it.
  if (bpp === 32 && compression === 0) {
    for (let i = 3; i < out.length; i += 4) out[i] = 255;
  }
  // A 32-bit bitmap with an explicit alpha mask usually stores zero in every
  // alpha sample because it predates transparency; treat "all zero" as opaque.
  if (bpp === 32 && compression === 3 && masks[3]) {
    let anyAlpha = false;
    for (let i = 3; i < out.length; i += 4) if (out[i] !== 0) { anyAlpha = true; break; }
    if (!anyAlpha) for (let i = 3; i < out.length; i += 4) out[i] = 255;
  }

  return { w: width, h: height, data: out };
}
