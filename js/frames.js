// Frame-list operations shared by the app and the tests. Pure: no DOM, no canvas.

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** Duration of one frame in ms: an explicit value wins over the global fps. */
export function frameDelayMs(frame, fps = 12) {
  const own = Number(frame?.duration);
  if (Number.isFinite(own) && own > 0) return clamp(own, 10, 60_000);
  return 1000 / clamp(Number(fps) || 12, 1, 60);
}

/** Per-frame delays for the GIF encoder, in the same order as the sheet. */
export function gifDelays(frames, fps = 12) {
  return (frames || []).map((frame) => frameDelayMs(frame, fps));
}

export function gifCentiseconds(ms) {
  return Math.max(2, Math.round(ms / 10));
}

export function animationDurationMs(frames, fps, gif = false) {
  return frames.reduce((sum, frame) => {
    const ms = frameDelayMs(frame, fps);
    return sum + (gif ? gifCentiseconds(ms) * 10 : Math.round(ms));
  }, 0);
}

/** Normalise a duration typed by the user: empty/invalid means "use fps". */
export function normalizeDuration(value) {
  if (value === '' || value == null) return null;
  const n = Math.round(Number(value));
  if (!Number.isFinite(n) || n <= 0) return null;
  return clamp(n, 10, 60_000);
}

/** Move one frame, returning a new array (the caller keeps object identity). */
export function moveFrame(frames, from, to) {
  const list = (frames || []).slice();
  if (from < 0 || from >= list.length) return list;
  const target = clamp(Math.round(to), 0, list.length - 1);
  const [frame] = list.splice(from, 1);
  list.splice(target, 0, frame);
  return list;
}

/** Duplicate a frame. Copies pixel data so later edits cannot alias the original. */
export function duplicateFrame(frames, index) {
  const list = (frames || []).slice();
  const frame = list[index];
  if (!frame) return list;
  list.splice(index + 1, 0, {
    ...frame,
    name: `${frame.name || 'frame'} copy`,
    data: new Uint8ClampedArray(frame.data),
    canvas: null,
  });
  return list;
}

/** Drop a frame. Refuses to empty the list so the app always has a target. */
export function removeFrame(frames, index) {
  const list = (frames || []).slice();
  if (list.length <= 1 || index < 0 || index >= list.length) return list;
  list.splice(index, 1);
  return list;
}

/** Trim/normalise a user-visible frame name, keeping it non-empty. */
export function cleanFrameTitle(value, fallback = 'frame') {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
  return text || fallback;
}

/**
 * Carry every already-computed result over to the new frame order. Results are
 * keyed by index, so after a reorder/insert/delete the keys must follow the
 * frame objects they belong to; unknown frames simply start unconverted.
 */
export function remapResults(results, before, after) {
  const byFrame = new Map();
  (before || []).forEach((frame, i) => {
    if (results?.has(i)) byFrame.set(frame, results.get(i));
  });
  const next = new Map();
  (after || []).forEach((frame, i) => {
    if (byFrame.has(frame)) next.set(i, byFrame.get(frame));
  });
  return next;
}

/** Neighbour indices drawn as onion skin, nearest first. */
export function onionLayers(index, count, before = 1, after = 1) {
  const total = Math.max(0, Math.floor(Number(count) || 0));
  if (!total || index < 0 || index >= total) return [];
  const layers = [];
  for (let d = 1; d <= Math.max(0, before); d++) {
    const i = index - d;
    if (i >= 0) layers.push({ index: i, side: 'before', distance: d });
  }
  for (let d = 1; d <= Math.max(0, after); d++) {
    const i = index + d;
    if (i < total) layers.push({ index: i, side: 'after', distance: d });
  }
  return layers;
}
