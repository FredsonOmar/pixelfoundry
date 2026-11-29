// Pick a decoder from the file's own bytes, so the CLI does not have to trust the
// extension. Formats the browser handles but Node cannot are named in the error
// instead of failing as "Not a PNG file".
import { decodePng } from './png.mjs';
import { decodeJpeg } from './jpeg.mjs';
import { decodeBmp } from './bmp.mjs';

export const DECODED_FORMATS = ['png', 'jpg', 'jpeg', 'bmp'];

/** Format id from magic bytes, or 'unknown'. */
export function imageFormat(buffer) {
  if (!buffer || buffer.length < 4) return 'unknown';
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return 'png';
  if (buffer[0] === 0xff && buffer[1] === 0xd8) return 'jpeg';
  if (buffer[0] === 0x42 && buffer[1] === 0x4d) return 'bmp';
  if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46) return 'gif';
  if (buffer[0] === 0x52 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x46
    && buffer.length > 11 && buffer[8] === 0x57 && buffer[9] === 0x45 && buffer[10] === 0x42 && buffer[11] === 0x50) return 'webp';
  if ((buffer[0] === 0x49 && buffer[1] === 0x49 && buffer[2] === 0x2a) || (buffer[0] === 0x4d && buffer[1] === 0x4d && buffer[3] === 0x2a)) return 'tiff';
  if (buffer.length > 10 && buffer[0] === 0x76 && buffer[1] === 0x2f) return 'exr';
  return 'unknown';
}

export function decodeImage(buffer, name = 'input') {
  const format = imageFormat(buffer);
  if (format === 'png') return decodePng(buffer);
  if (format === 'jpeg') return decodeJpeg(buffer);
  if (format === 'bmp') return decodeBmp(buffer);
  if (format === 'unknown') {
    throw new Error(`${name}: not an image file the CLI can read (expected PNG, JPEG or BMP)`);
  }
  throw new Error(`${name}: ${format.toUpperCase()} is not decoded by the CLI (PNG, JPEG and BMP are); `
    + 'the web app reads anything the browser does, or re-save it as PNG');
}
