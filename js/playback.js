import { frameDelayMs } from './frames.js';

// A delayed tick may cross several frames, each with its own hold time.
export function advanceTimedPlayback(frames, index, elapsed, fps, loop) {
  if (!frames.length) return { index: 0, elapsed: 0, finished: true };
  elapsed = Number.isFinite(elapsed) ? Math.max(0, elapsed) : 0;
  let delay = frameDelayMs(frames[index], fps);
  while (elapsed >= delay) {
    elapsed -= delay;
    const next = advancePlayback(index, frames.length, 1, loop);
    index = next.index;
    if (next.finished) return { index, elapsed: 0, finished: true };
    delay = frameDelayMs(frames[index], fps);
  }
  return { index, elapsed, finished: false };
}

export function advancePlayback(index, frameCount, steps, loop) {
  if (!Number.isSafeInteger(frameCount) || frameCount < 1) return { index: 0, finished: true };
  const current = Number.isFinite(index) ? Math.min(frameCount - 1, Math.max(0, Math.trunc(index))) : 0;
  const advance = Number.isFinite(steps) ? Math.max(0, Math.trunc(steps)) : 0;
  if (loop) return { index: (current + (advance % frameCount)) % frameCount, finished: false };
  const remaining = frameCount - current;
  const finished = advance >= remaining;
  return { index: finished ? frameCount - 1 : current + advance, finished };
}
