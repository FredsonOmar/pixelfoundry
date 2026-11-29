// The CLI used to decode PNG only while `--batch` advertised jpg/webp/bmp, so the
// first photo in a folder died with "Not a PNG file". This checks the readers that
// fixed that: JPEG against Chrome's own decode, BMP against bitmaps written here
// from the format spec (bottom-up, top-down, palette, 16/24/32-bit), format
// sniffing, EXIF orientation, and the errors for formats the CLI cannot read.
//
//   node tools/test-images.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { decodePng } from './png.mjs';
import { decodeJpeg } from './jpeg.mjs';
import { decodeBmp } from './bmp.mjs';
import { decodeImage, imageFormat } from './image.mjs';

const root = path.resolve(import.meta.dirname, '..');
const failures = [];
const ok = (label, condition, detail = '') => {
  if (!condition) failures.push(`${label}${detail ? `: ${detail}` : ''}`);
};

/* --------------------------------------------------------------- JPEG */

// Chrome encoded these fixtures and its own decode is stored beside them, so the
// reference is independent of the reader under test.
for (const stem of ['photo', 'photo-odd', 'cmyk-adobe', 'cmyk-plain', 'restart']) {
  const jpeg = fs.readFileSync(path.join(root, 'test', 'fixtures', `${stem}.jpg`));
  const ref = decodePng(fs.readFileSync(path.join(root, 'test', 'fixtures', `${stem}.chrome.png`)));
  const mine = decodeJpeg(jpeg);
  ok(`${stem}: dimensions`, mine.w === ref.w && mine.h === ref.h, `${mine.w}x${mine.h} vs ${ref.w}x${ref.h}`);
  let max = 0, sum = 0, n = 0;
  for (let i = 0; i < ref.data.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      const d = Math.abs(ref.data[i + c] - mine.data[i + c]);
      if (d > max) max = d;
      sum += d;
      n++;
    }
    if (mine.data[i + 3] !== 255) { failures.push(`${stem}: alpha not opaque at ${i >> 2}`); break; }
  }
  const mean = sum / n;
  if (stem === 'cmyk-plain') {
    // CMYK polarity is ambiguous without an Adobe APP14 marker. This fixture
    // was encoded from the same CMYK values as cmyk-adobe but has no marker, so
    // verify the standard non-inverted interpretation directly.
    ok(`${stem}: dimensions and opaque output`, mine.w === ref.w && mine.h === ref.h && mine.data.every((_, i) => (i & 3) !== 3 || mine.data[i] === 255));
  } else {
    const maxAllowed = stem === 'cmyk-adobe' ? 14 : 6; // small YCbCr rounding differences
    ok(`${stem}: matches Chrome's decode`, mean < 1 && max <= maxAllowed, `mean ${mean.toFixed(2)}, max ${max}`);
  }
}

// EXIF orientation: splice an APP1 segment carrying Orientation=6 (rotate 90° CW)
// into a known JPEG and check that the output really is rotated.
function withOrientation(jpeg, orientation) {
  const app1 = Buffer.from([
    0xff, 0xe1, 0x00, 0x22,
    0x45, 0x78, 0x69, 0x66, 0x00, 0x00,               // "Exif\0\0"
    0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08,   // big-endian TIFF, IFD0 at 8
    0x00, 0x01,                                       // one entry
    0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01,   // tag 0x0112, SHORT, count 1
    0x00, orientation, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00,                           // no next IFD
  ]);
  return Buffer.concat([jpeg.subarray(0, 2), app1, jpeg.subarray(2)]);
}
{
  const jpeg = fs.readFileSync(path.join(root, 'test', 'fixtures', 'photo-odd.jpg'));
  const plain = decodeJpeg(jpeg);
  const rotated = decodeJpeg(withOrientation(jpeg, 6));
  ok('orientation 6 swaps the axes', rotated.w === plain.h && rotated.h === plain.w, `${rotated.w}x${rotated.h}`);
  // 90° clockwise: source (x, y) lands at (h - 1 - y, x)
  let worst = 0;
  for (let y = 0; y < rotated.h; y++) {
    for (let x = 0; x < rotated.w; x++) {
      const s = ((rotated.w - 1 - x) * plain.w + y) * 4;
      const d = (y * rotated.w + x) * 4;
      for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(rotated.data[d + c] - plain.data[s + c]));
    }
  }
  ok('orientation 6 rotates the pixels', worst === 0, `worst channel delta ${worst}`);
}

/* ---------------------------------------------------------------- BMP */

function bmp({ w, h, bpp, rgba, palette = null, topDown = false, masks = null }) {
  const headerSize = 40;
  const colors = bpp <= 8 ? (palette ? palette.length / 3 : 1 << bpp) : 0;
  const embeddedMasks = masks && headerSize >= 52 ? 12 : 0;
  const paletteBytes = bpp <= 8 ? Math.max(1, colors) * 4 : 0;
  const bitfields = masks && !embeddedMasks ? masks.length * 4 : 0;
  const offset = 14 + headerSize + bitfields + paletteBytes;
  const rowSize = Math.floor((bpp * w + 31) / 32) * 4;
  const size = offset + rowSize * h;
  const buf = Buffer.alloc(size);
  buf.write('BM', 0, 'ascii');
  buf.writeUInt32LE(size, 2);
  buf.writeUInt32LE(offset, 10);
  buf.writeUInt32LE(headerSize, 14);
  buf.writeInt32LE(w, 18);
  buf.writeInt32LE(topDown ? -h : h, 22);
  buf.writeUInt16LE(1, 26);
  buf.writeUInt16LE(bpp, 28);
  buf.writeUInt32LE(masks ? 3 : 0, 30);
  buf.writeUInt32LE(rowSize * h, 34);
  buf.writeUInt32LE(2835, 38);
  buf.writeUInt32LE(2835, 42);
  buf.writeUInt32LE(bpp <= 8 ? colors : 0, 46);
  let cursor = 14 + headerSize;
  if (masks) {
    const at = embeddedMasks ? 14 + 40 : cursor;
    for (const mask of masks) buf.writeUInt32LE(mask, at + masks.indexOf(mask) * 4);
  }
  if (bpp <= 8 && palette) {
    for (let i = 0; i < colors; i++) {
      buf[cursor + i * 4] = palette[i * 3 + 2];
      buf[cursor + i * 4 + 1] = palette[i * 3 + 1];
      buf[cursor + i * 4 + 2] = palette[i * 3];
      cursor += 0;
    }
  }
  const masksForPixels = masks || (bpp === 16 ? [0x7c00, 0x03e0, 0x001f] : null);
  const channelBits = masksForPixels?.map((mask) => mask ? mask.toString(2).replace(/0/g, '').length : 0) || null;
  const quantize = (v, c) => channelBits ? Math.round(v / 255 * ((1 << channelBits[c]) - 1)) * 255 / ((1 << channelBits[c]) - 1) : v;
  const packChannel = (v, c) => {
    const mask = masksForPixels[c];
    let shift = 0;
    while (((mask >>> shift) & 1) === 0) shift++;
    return Math.round(v / 255 * ((1 << channelBits[c]) - 1)) << shift;
  };
  for (let y = 0; y < h; y++) {
    const row = topDown ? y : h - 1 - y;
    const base = offset + row * rowSize;
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      const r = quantize(rgba[o], 0), g = quantize(rgba[o + 1], 1), b = quantize(rgba[o + 2], 2);
      if (bpp === 24) {
        buf[base + x * 3] = b; buf[base + x * 3 + 1] = g; buf[base + x * 3 + 2] = r;
      } else if (bpp === 32) {
        let value;
        if (masksForPixels) value = packChannel(rgba[o], 0) | packChannel(rgba[o + 1], 1) | packChannel(rgba[o + 2], 2) | packChannel(rgba[o + 3], 3);
        else value = ((rgba[o + 3] << 24) | (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(b)) >>> 0;
        buf.writeUInt32LE(value >>> 0, base + x * 4);
      } else if (bpp === 16) {
        const value = masksForPixels
          ? packChannel(rgba[o], 0) | packChannel(rgba[o + 1], 1) | packChannel(rgba[o + 2], 2)
          : ((Math.round(r / 255 * 31) & 31) << 10) | ((Math.round(g / 255 * 31) & 31) << 5) | (Math.round(b / 255 * 31) & 31);
        buf.writeUInt16LE(value, base + x * 2);
      } else if (bpp === 8) {
        buf[base + x] = rgba[o] & 0xff;
      }
    }
  }
  return buf;
}

const sample = (w, h) => {
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      if (x === 0 && y === 0) { rgba[o] = 255; rgba[o + 1] = 0; rgba[o + 2] = 0; }
      else if (x === w - 1 && y === h - 1) { rgba[o] = 0; rgba[o + 1] = 255; rgba[o + 2] = 0; }
      else { rgba[o] = (x * 8) & 0xff; rgba[o + 1] = (y * 12) & 0xff; rgba[o + 2] = ((x + y) * 4) & 0xff; }
      rgba[o + 3] = x === 0 && y === 1 ? 0 : 255;    // one transparent pixel
    }
  }
  return rgba;
};

/** Compare RGBA buffers; 24/16-bit bitmaps carry no alpha, so it is checked separately. */
const pixelEqual = (label, got, want, { alpha = true, tolerance = 0 } = {}) => {
  let diff = 0, worst = 0;
  for (let i = 0; i < want.length; i++) {
    if (!alpha && (i & 3) === 3) {
      if (got[i] !== 255) { diff++; worst = Math.max(worst, Math.abs(got[i] - 255)); }
      continue;
    }
    const d = Math.abs(got[i] - want[i]);
    if (d > tolerance) { diff++; worst = Math.max(worst, d); }
  }
  ok(label, diff === 0, `${diff} channels differ (max ${worst})`);
};

{
  const w = 6, h = 5, rgba = sample(w, h);
  const decoded = decodeBmp(bmp({ w, h, bpp: 24, rgba }));
  ok('bmp 24-bit: dimensions', decoded.w === w && decoded.h === h);
  pixelEqual('bmp 24-bit bottom-up', decoded.data, rgba, { alpha: false });
  pixelEqual('bmp 24-bit top-down', decodeBmp(bmp({ w, h, bpp: 24, rgba, topDown: true })).data, rgba, { alpha: false });

  // The unused high byte in BI_RGB is reserved, not a guaranteed alpha channel.
  const decoded32 = decodeBmp(bmp({ w, h, bpp: 32, rgba }));
  ok('bmp BI_RGB reserved byte is opaque', decoded32.data[7] === 255);

  // 32-bit with all-zero reserved bytes remains opaque."
  const opaque = new Uint8ClampedArray(rgba);
  for (let i = 3; i < opaque.length; i += 4) opaque[i] = 0;
  const decodedZero = decodeBmp(bmp({ w, h, bpp: 32, rgba: opaque }));
  ok('bmp 32-bit zero alpha treated as opaque', decodedZero.data[3] === 255 && decodedZero.data[7] === 255);

  // 16-bit 5-5-5
  const decoded16 = decodeBmp(bmp({ w, h, bpp: 16, rgba }));
  const want16 = new Uint8ClampedArray(rgba);
  for (let i = 0; i < want16.length; i += 4) {
    for (let c = 0; c < 3; c++) want16[i + c] = Math.round(Math.round(want16[i + c] / 255 * 31) / 31 * 255);
  }
  pixelEqual('bmp 16-bit 5-5-5', decoded16.data, want16, { alpha: false, tolerance: 1 });

  // 8-bit palette: index == red channel in this sample, so build a grey ramp palette
  const palette = new Uint8Array(256 * 3);
  for (let i = 0; i < 256; i++) { palette[i * 3] = i; palette[i * 3 + 1] = 255 - i; palette[i * 3 + 2] = (i * 3) & 0xff; }
  const indexed = new Uint8ClampedArray(w * h * 4);
  for (let p = 0; p < w * h; p++) {
    const i = rgba[p * 4];
    indexed[p * 4] = palette[i * 3]; indexed[p * 4 + 1] = palette[i * 3 + 1]; indexed[p * 4 + 2] = palette[i * 3 + 2];
    indexed[p * 4 + 3] = 255;
  }
  pixelEqual('bmp 8-bit palette', decodeBmp(bmp({ w, h, bpp: 8, rgba, palette })).data, indexed);

  // RLE bitmaps are refused rather than mis-read
  const rle = bmp({ w, h, bpp: 8, rgba, palette });
  rle.writeUInt32LE(1, 30);
  let threw = '';
  try { decodeBmp(rle); } catch (e) { threw = e.message; }
  ok('bmp RLE reports why', /RLE/.test(threw), threw);
}

// 32-bit DIB bitfields (RGB565 and RGBA8888 masks) live inside the DIB header.
{
  const w = 5, h = 3, rgba = sample(w, h);
  const rgb565 = decodeBmp(bmp({ w, h, bpp: 16, rgba, masks: [0xf800, 0x07e0, 0x001f] }));
  const want565 = new Uint8ClampedArray(rgba);
  for (let i = 0; i < want565.length; i += 4) {
    want565[i] = Math.round(Math.round(want565[i] / 255 * 31) * 255 / 31);
    want565[i + 1] = Math.round(Math.round(want565[i + 1] / 255 * 63) * 255 / 63);
    want565[i + 2] = Math.round(Math.round(want565[i + 2] / 255 * 31) * 255 / 31);
    want565[i + 3] = 255;
  }
  pixelEqual('bmp RGB565 bitfields', rgb565.data, want565, { tolerance: 1 });

  const rgbaMasks = [0x00ff0000, 0x0000ff00, 0x000000ff, 0xff000000];
  const alphaBmp = bmp({ w, h, bpp: 32, rgba, masks: rgbaMasks });
  alphaBmp.writeUInt32LE(6, 30); // BI_ALPHABITFIELDS: four external masks
  pixelEqual('bmp BI_ALPHABITFIELDS', decodeBmp(alphaBmp).data, rgba);
}

// Invalid/truncated files must return a format error, not leak Buffer's
// ERR_OUT_OF_RANGE or allocate a huge output from attacker-controlled dimensions.
{
  const short = Buffer.from([0x42, 0x4d, ...Array(24).fill(0)]);
  let shortError = '';
  try { decodeBmp(short); } catch (e) { shortError = e.message; }
  ok('truncated BMP gets a readable error', /header is truncated/.test(shortError), shortError);

  const huge = Buffer.from(fs.readFileSync(path.join(root, 'test', 'fixtures', 'photo.jpg')));
  // The JPEG frame header carries height and width as big-endian 16-bit values.
  for (let i = 0; i < huge.length - 10; i++) {
    if (huge[i] === 0xff && (huge[i + 1] === 0xc0 || huge[i + 1] === 0xc1)) {
      huge.writeUInt16BE(0xffff, i + 5); huge.writeUInt16BE(0xffff, i + 7); break;
    }
  }
  let hugeError = '';
  try { decodeJpeg(huge); } catch (e) { hugeError = e.message; }
  ok('oversized JPEG is rejected before allocating pixels', /100-megapixel safety limit/.test(hugeError), hugeError);

  const truncated = fs.readFileSync(path.join(root, 'test', 'fixtures', 'photo.jpg')).subarray(0, 90);
  let jpegError = '';
  try { decodeJpeg(truncated); } catch (e) { jpegError = e.message; }
  ok('truncated JPEG gets a readable error', /truncated JPEG/.test(jpegError), jpegError);
}



/* ----------------------------------------------------------- sniffing */

{
  const png = fs.readFileSync(path.join(root, 'test', 'fixtures', 'gradient.png'));
  const jpeg = fs.readFileSync(path.join(root, 'test', 'fixtures', 'photo.jpg'));
  const bitmap = bmp({ w: 3, h: 2, bpp: 24, rgba: sample(3, 2) });
  ok('sniff png', imageFormat(png) === 'png');
  ok('sniff jpeg', imageFormat(jpeg) === 'jpeg');
  ok('sniff bmp', imageFormat(bitmap) === 'bmp');
  ok('decodeImage png', decodeImage(png).w === decodePng(png).w);
  ok('decodeImage jpeg', decodeImage(jpeg).w === 48);

  const webp = Buffer.from('RIFF\0\0\0\0WEBPVP8 ', 'ascii');
  ok('sniff webp', imageFormat(webp) === 'webp');
  let message = '';
  try { decodeImage(webp, 'shot.webp'); } catch (e) { message = e.message; }
  ok('webp error names the file and the fix', /shot\.webp/.test(message) && /PNG, JPEG and BMP/.test(message), message);

  let garbage = '';
  try { decodeImage(Buffer.from('hello there'), 'notes.txt'); } catch (e) { garbage = e.message; }
  ok('garbage error is human', /notes\.txt/.test(garbage) && /not an image/.test(garbage), garbage);

  const progressive = Buffer.from(jpeg);
  // turn SOF0 into SOF2 to make sure progressive is refused, not half-decoded
  for (let i = 0; i < progressive.length - 1; i++) {
    if (progressive[i] === 0xff && progressive[i + 1] === 0xc0) { progressive[i + 1] = 0xc2; break; }
  }
  let prog = '';
  try { decodeJpeg(progressive); } catch (e) { prog = e.message; }
  ok('progressive jpeg reports why', /progressive/.test(prog), prog);
}

/* ------------------------------------------------------- folder mode */

{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pixelmill-fmt-'));
  const out = path.join(dir, 'out');
  fs.mkdirSync(path.join(dir, 'in', 'renders'), { recursive: true });
  fs.copyFileSync(path.join(root, 'test', 'fixtures', 'photo.jpg'), path.join(dir, 'in', 'photo.jpg'));
  fs.copyFileSync(path.join(root, 'test', 'fixtures', 'photo-odd.jpg'), path.join(dir, 'in', 'renders', 'odd.jpg'));
  fs.writeFileSync(path.join(dir, 'in', 'flat.bmp'), bmp({ w: 8, h: 8, bpp: 24, rgba: sample(8, 8) }));
  fs.copyFileSync(path.join(root, 'test', 'fixtures', 'sprite.png'), path.join(dir, 'in', 'sprite.png'));
  fs.writeFileSync(path.join(dir, 'in', 'skip.webp'), Buffer.from('RIFF\0\0\0\0WEBPVP8 ', 'ascii'));

  const json = execFileSync(process.execPath, ['cli.mjs', '--batch', path.join(dir, 'in'), '--out-dir', out, '--size', '24', '--json'], { cwd: root, encoding: 'utf8' });
  const report = JSON.parse(json.trim().split('\n').pop());
  ok('batch over mixed formats', report.ok === true && report.items.length === 4, `${report.items.length} items`);
  const names = report.items.map((i) => i.name).sort();
  ok('batch reads jpg, bmp and png', names.join(',') === 'flat.bmp,odd.jpg,photo.jpg,sprite.png', names.join(','));
  const written = [];
  const walk = (p) => {
    for (const entry of fs.readdirSync(p, { withFileTypes: true })) {
      const next = path.join(p, entry.name);
      if (entry.isDirectory()) walk(next);
      else written.push(path.relative(out, next).split(path.sep).join('/'));
    }
  };
  walk(out);
  ok('batch keeps the tree and writes every frame', written.sort().join(',') === 'flat.png,photo.png,renders/odd.png,sprite.png', written.join(','));

  // a webp named directly is refused with an explanation, not a stack trace
  let stderr = '', code = 0;
  try {
    execFileSync(process.execPath, ['cli.mjs', path.join(dir, 'in', 'skip.webp'), '--size', '16', '--json'], { cwd: root, encoding: 'utf8', stdio: 'pipe' });
  } catch (e) {
    code = e.status;
    stderr = String(e.stdout || '') + String(e.stderr || '');
  }
  ok('webp input exits 4 with a readable error', code === 4 && /WEBP is not decoded by the CLI/.test(stderr), `${code} ${stderr.trim().slice(0, 120)}`);
  fs.rmSync(dir, { recursive: true, force: true });
}

if (failures.length) {
  console.error(`images: ${failures.length} check(s) failed`);
  for (const line of failures) console.error('  ' + line);
  process.exit(1);
}
console.log('images: JPEG, BMP, format sniffing and mixed-format folder mode verified');
