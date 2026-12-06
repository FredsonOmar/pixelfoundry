// Conversion worker: the pixel pipeline runs off the main thread, so dragging a
// slider over a 6000 px photo never freezes the UI. Falls back to the main
// thread automatically when Worker is unavailable (file://, old browsers).
//
// Messages: { id, frame, settings, shared } converts one frame;
// { id, type: 'palette', frames, settings, keepThumbs } builds the batch's
// shared palette and, with keepThumbs, also returns the frames at output size
// so the next build can send those instead of the full sources.

import { convertFrame, paletteForFrames, paletteThumbnails } from './pipeline.js';

self.onmessage = (event) => {
  const { id, type, frame, frames, settings, shared, keepThumbs } = event.data;
  try {
    if (type === 'palette') {
      const thumbs = paletteThumbnails(frames, settings);
      const colors = paletteForFrames(thumbs, settings);
      if (!keepThumbs) {
        self.postMessage({ id, ok: true, result: { colors } });
        return;
      }
      self.postMessage({ id, ok: true, result: { colors, thumbs } }, thumbs.map((t) => t.data.buffer));
      return;
    }
    const result = convertFrame(frame, settings, shared);
    self.postMessage({ id, ok: true, result });
  } catch (error) {
    self.postMessage({ id, ok: false, error: String((error && error.message) || error) });
  }
};
