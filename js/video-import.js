// Sampling plan for video import: where to seek and how many frames fit.
// The app owns the <video> element; this module stays deterministic and DOM-free.

export const VIDEO_MAX_FRAMES = 600;
export const VIDEO_DEFAULT_FRAMES = 120;
export const VIDEO_MIN_FPS = 1;
export const VIDEO_MAX_FPS = 60;
export const VIDEO_MAX_SIDE = 1024;
export const VIDEO_TOTAL_PIXELS = 64_000_000;

const clamp = (value, lo, hi) => Math.min(hi, Math.max(lo, value));

function planError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

/**
 * Plan evenly spaced samples between start and end. Times land in the middle
 * of each slice, so a 1-second clip at 1 fps samples 0.5s instead of the frame
 * at 0 (which often shows a fade-in).
 */
export function planVideoFrames({
  duration,
  fps = 12,
  start = 0,
  end = duration,
  maxFrames = VIDEO_DEFAULT_FRAMES,
} = {}) {
  const total = Number(duration);
  if (!Number.isFinite(total) || total <= 0) throw planError('O vídeo não tem duração válida.', 'PIXELMILL_VIDEO_DURATION');
  const rate = clamp(Number(fps) || 12, VIDEO_MIN_FPS, VIDEO_MAX_FPS);
  const limit = Math.round(clamp(Number(maxFrames) || VIDEO_DEFAULT_FRAMES, 1, VIDEO_MAX_FRAMES));
  let from = Number(start);
  let to = Number(end);
  from = Number.isFinite(from) ? clamp(from, 0, total) : 0;
  to = Number.isFinite(to) ? clamp(to, 0, total) : total;
  if (to <= from) throw planError('O fim precisa ser depois do início.', 'PIXELMILL_VIDEO_RANGE_ORDER');
  if (to - from < 1 / Math.max(rate, 1)) throw planError('O trecho escolhido é curto demais para esse FPS.', 'PIXELMILL_VIDEO_RANGE_SHORT');
  const requested = Math.max(1, Math.ceil((to - from) * rate));
  const count = Math.min(requested, limit);
  const interval = (to - from) / count;
  const times = Array.from({ length: count }, (_, i) => from + (i + 0.5) * interval);
  return {
    start: from,
    end: to,
    // The requested rate stays available for the dialog, but it is not what
    // the imported sequence represents once the frame cap kicks in: 120
    // frames for a 60-second trim play at 2 fps, even if 30 fps was asked
    // for. effectiveFps keeps the whole trim at the right speed.
    fps: rate,
    effectiveFps: count / (to - from),
    maxFrames: limit,
    requested,
    count,
    interval,
    times,
  };
}

/** Long-edge downscale that keeps a video frame inside the import budget. */
export function videoFrameSize(width, height, maxSide = VIDEO_MAX_SIDE) {
  const w = Math.floor(Number(width));
  const h = Math.floor(Number(height));
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
    throw planError('O vídeo não informou um tamanho válido.', 'PIXELMILL_VIDEO_SIZE');
  }
  const side = Math.max(1, Math.floor(Number(maxSide) || VIDEO_MAX_SIDE));
  const scale = Math.min(1, side / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)), scale };
}

export function videoPixelBudget(width, height, frameCount, limit = VIDEO_TOTAL_PIXELS) {
  const pixels = Math.max(1, Math.floor(Number(width) || 0)) * Math.max(1, Math.floor(Number(height) || 0))
    * Math.max(1, Math.floor(Number(frameCount) || 0));
  return { pixels, fits: pixels <= limit, limit };
}
