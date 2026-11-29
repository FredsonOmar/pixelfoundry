// Saved projects: JSON with every source frame as base64 PNG plus the settings.
// Pure so the browser and the Node tests share exactly the same validation.

import { cleanFrameTitle, normalizeDuration } from './frames.js';

export const PROJECT_FORMAT = 'pixelfoundry-project';
export const LEGACY_PROJECT_FORMAT = 'pixelmill-project';
export const PROJECT_VERSION = 1;
export const MAX_PROJECT_FRAMES = 600;
export const MAX_PROJECT_PIXELS = 64_000_000;
export const MAX_PROJECT_BYTES = 96 * 1024 * 1024;
// Metadata lives outside the encoded-PNG budget; leave room for it, but refuse
// absurd files before reading them into a string.
export const MAX_PROJECT_FILE_BYTES = MAX_PROJECT_BYTES + 16 * 1024 * 1024;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

function projectError(message, code, extra) {
  const error = new Error(message);
  error.code = code;
  if (extra) Object.assign(error, extra);
  return error;
}

/** Build the on-disk document. Frames carry a bare base64 PNG (no data: prefix). */
export function buildProjectDocument({ settings, fps = 12, loop = true, index = 0, frames, created } = {}) {
  if (!Array.isArray(frames) || !frames.length) throw projectError('Nada para salvar: o lote está vazio.', 'PIXELMILL_PROJECT_EMPTY');
  if (frames.length > MAX_PROJECT_FRAMES) {
    throw projectError(
      `O projeto tem ${frames.length} frames; o limite é ${MAX_PROJECT_FRAMES}.`,
      'PIXELMILL_PROJECT_FRAME_LIMIT', { count: frames.length, limit: MAX_PROJECT_FRAMES },
    );
  }
  let encoded = 0;
  const built = frames.map((frame) => {
    const png = String(frame.png || '');
    encoded += png.length;
    if (encoded > MAX_PROJECT_BYTES) {
      throw projectError('Projeto grande demais para salvar com segurança.', 'PIXELMILL_PROJECT_TOO_LARGE');
    }
    return {
      name: cleanFrameTitle(frame.name, 'frame'),
      duration: normalizeDuration(frame.duration),
      png,
    };
  });
  return {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    created: created || new Date().toISOString(),
    settings: JSON.parse(JSON.stringify(settings || {})),
    fps: clamp(Math.round(Number(fps) || 12), 1, 60),
    loop: !!loop,
    index: clamp(Math.round(Number(index) || 0), 0, frames.length - 1),
    frames: built,
  };
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const PNG_IHDR = [0x49, 0x48, 0x44, 0x52];

/**
 * Read the dimensions from the IHDR chunk without decoding the image. This
 * lets a project be rejected for its pixel budget before a crafted PNG header
 * can make the browser allocate a huge bitmap.
 */
function pngHeader(base64) {
  try {
    // 24 bytes are enough for signature, IHDR length/type, width and height.
    const bin = atob(base64.slice(0, 32));
    if (bin.length < 24) return null;
    const bytes = Array.from(bin, (ch) => ch.charCodeAt(0));
    if (bytes.slice(0, 8).some((byte, k) => byte !== PNG_SIGNATURE[k])) return null;
    if (bytes[8] !== 0 || bytes[9] !== 0 || bytes[10] !== 0 || bytes[11] !== 13) return null;
    if (bytes.slice(12, 16).some((byte, k) => byte !== PNG_IHDR[k])) return null;
    const width = ((bytes[16] << 24) | (bytes[17] << 16) | (bytes[18] << 8) | bytes[19]) >>> 0;
    const height = ((bytes[20] << 24) | (bytes[21] << 16) | (bytes[22] << 8) | bytes[23]) >>> 0;
    if (!width || !height || width > 0x7fffffff || height > 0x7fffffff) return null;
    return { width, height };
  } catch { return null; }
}

export function parseProject(text) {
  let doc;
  try { doc = JSON.parse(String(text)); }
  catch { throw projectError('Arquivo de projeto inválido: não é JSON.', 'PIXELMILL_PROJECT_JSON'); }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw projectError('Arquivo de projeto inválido.', 'PIXELMILL_PROJECT_INVALID');
  if (doc.format !== PROJECT_FORMAT && doc.format !== LEGACY_PROJECT_FORMAT) throw projectError('Este arquivo não é um projeto do PixelFoundry.', 'PIXELMILL_PROJECT_FORMAT');
  const version = Number(doc.version);
  if (!Number.isInteger(version) || version < 1) throw projectError('Versão de projeto inválida.', 'PIXELMILL_PROJECT_VERSION');
  if (version > PROJECT_VERSION) {
    throw projectError(
      `Projeto criado por uma versão mais nova do PixelFoundry (v${version}); esta é a v${PROJECT_VERSION}.`,
      'PIXELMILL_PROJECT_NEWER', { version, current: PROJECT_VERSION },
    );
  }
  if (!doc.settings || typeof doc.settings !== 'object' || Array.isArray(doc.settings)) {
    throw projectError('Projeto sem ajustes válidos.', 'PIXELMILL_PROJECT_SETTINGS');
  }
  const list = doc.frames;
  if (!Array.isArray(list) || !list.length) throw projectError('Projeto sem frames.', 'PIXELMILL_PROJECT_NO_FRAMES');
  if (list.length > MAX_PROJECT_FRAMES) {
    throw projectError(
      `Projeto com ${list.length} frames; o limite é ${MAX_PROJECT_FRAMES}.`,
      'PIXELMILL_PROJECT_FRAME_LIMIT', { count: list.length, limit: MAX_PROJECT_FRAMES },
    );
  }
  let encoded = 0;
  let pixels = 0;
  const frames = list.map((raw, i) => {
    if (!raw || typeof raw !== 'object') throw projectError(`Frame ${i + 1} inválido.`, 'PIXELMILL_PROJECT_FRAME', { n: i + 1 });
    const png = String(raw.png || '');
    if (!png || png.length > MAX_PROJECT_BYTES || !BASE64.test(png)) {
      throw projectError(`Frame ${i + 1}: imagem ausente ou corrompida.`, 'PIXELMILL_PROJECT_IMAGE', { n: i + 1 });
    }
    encoded += png.length;
    if (encoded > MAX_PROJECT_BYTES) throw projectError('Projeto grande demais para abrir com segurança.', 'PIXELMILL_PROJECT_TOO_LARGE');
    const header = pngHeader(png);
    if (!header) {
      throw projectError(`Frame ${i + 1}: os dados não são um PNG.`, 'PIXELMILL_PROJECT_PNG', { n: i + 1 });
    }
    pixels += header.width * header.height;
    if (pixels > MAX_PROJECT_PIXELS) {
      throw projectError(
        `Projeto com ${pixels.toLocaleString('pt-BR')} pixels; o limite é ${MAX_PROJECT_PIXELS.toLocaleString('pt-BR')}.`,
        'PIXELMILL_PROJECT_PIXELS', { pixels, limit: MAX_PROJECT_PIXELS },
      );
    }
    return {
      name: cleanFrameTitle(raw.name, `frame ${i + 1}`),
      duration: normalizeDuration(raw.duration),
      png,
    };
  });
  const fps = clamp(Math.round(Number(doc.fps) || 12), 1, 60);
  return {
    created: typeof doc.created === 'string' ? doc.created : null,
    settings: doc.settings,
    fps,
    loop: doc.loop !== false,
    index: clamp(Math.round(Number(doc.index) || 0), 0, frames.length - 1),
    frames,
  };
}

/** Pixels a project will need once decoded; used before allocating canvases. */
export function projectPixels(frames) {
  return (frames || []).reduce((sum, frame) => sum + (Number(frame.w) || 0) * (Number(frame.h) || 0), 0);
}

/** Refuse a batch whose decoded canvases would exceed the project budget. */
export function assertProjectPixels(frames) {
  const pixels = projectPixels(frames);
  if (pixels > MAX_PROJECT_PIXELS) {
    throw projectError(
      `Projeto com ${pixels.toLocaleString('pt-BR')} pixels; o limite é ${MAX_PROJECT_PIXELS.toLocaleString('pt-BR')}.`,
      'PIXELMILL_PROJECT_PIXELS', { pixels, limit: MAX_PROJECT_PIXELS },
    );
  }
  return pixels;
}
