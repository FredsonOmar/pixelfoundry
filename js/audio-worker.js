// Audio worker: the radio chain costs ~0.6 s per minute of stereo, too long
// to run on the page. The source channels arrive once ('load'); each
// 'process' message then carries only settings. Results go back as
// transferred buffers, so nothing large is copied.

import { encodeWav, processAudio } from './audio.js';

let source = null;

self.onmessage = (event) => {
  const { id, type } = event.data;
  try {
    if (type === 'load') {
      source = { channels: event.data.channels, sampleRate: event.data.sampleRate };
      self.postMessage({ id, ok: true });
      return;
    }
    if (!source) throw new Error('no audio loaded');
    const channels = processAudio(source.channels, source.sampleRate, event.data.settings);
    if (type === 'wav') {
      const bytes = encodeWav(channels, source.sampleRate);
      self.postMessage({ id, ok: true, bytes }, [bytes.buffer]);
      return;
    }
    self.postMessage({ id, ok: true, channels }, channels.map((c) => c.buffer));
  } catch (error) {
    self.postMessage({ id, ok: false, error: String((error && error.message) || error) });
  }
};
