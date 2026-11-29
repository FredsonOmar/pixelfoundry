// Conversion worker: the pixel pipeline runs off the main thread, so dragging a
// slider over a 6000 px photo never freezes the UI. Falls back to the main
// thread automatically when Worker is unavailable (file://, old browsers).

import { convertFrame } from './pipeline.js';

self.onmessage = (event) => {
  const { id, frame, settings, shared } = event.data;
  try {
    const result = convertFrame(frame, settings, shared);
    self.postMessage({ id, ok: true, result });
  } catch (error) {
    self.postMessage({ id, ok: false, error: String((error && error.message) || error) });
  }
};
