export function advancePlayback(index, frameCount, steps, loop) {
  if (!Number.isSafeInteger(frameCount) || frameCount < 1) return { index: 0, finished: true };
  const current = Number.isFinite(index) ? Math.min(frameCount - 1, Math.max(0, Math.trunc(index))) : 0;
  const advance = Number.isFinite(steps) ? Math.max(0, Math.trunc(steps)) : 0;
  if (loop) return { index: (current + (advance % frameCount)) % frameCount, finished: false };
  const remaining = frameCount - current;
  const finished = advance >= remaining;
  return { index: finished ? frameCount - 1 : current + advance, finished };
}
