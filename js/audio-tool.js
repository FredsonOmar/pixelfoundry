// The audio dialog: open a sound (or a video's soundtrack), pixelate it or
// put it through a weak radio, listen, and download a WAV. The DSP is
// js/audio.js and runs in js/audio-worker.js; this file is the browser side:
// decoding, playback and the controls.

import { AUDIO_PRESETS, decodeWav, encodeWav, normalizeAudioSettings, processAudio } from './audio.js';

// 10 minutes of stereo at 48 kHz is ~230 MB as float; past that, refuse
export const AUDIO_MAX_SECONDS = 600;
export const AUDIO_SETTINGS_KEY = 'pixelmill.audio';

function loadStored(storage) {
  try { return normalizeAudioSettings(JSON.parse(storage?.getItem(AUDIO_SETTINGS_KEY) || '{}')); } catch { return normalizeAudioSettings(); }
}

function store(storage, settings) {
  try { storage?.setItem(AUDIO_SETTINGS_KEY, JSON.stringify(settings)); } catch { /* session only */ }
}

/**
 * Decode `file` at its own sample rate when that can be known. WAV is read
 * directly (exact samples, exact rate); anything else goes through the
 * browser, which resamples to its output rate and does not say what the
 * original was.
 */
async function decodeSound(file, context) {
  const bytes = await file.arrayBuffer();
  try {
    const wav = decodeWav(new Uint8Array(bytes));
    return { sampleRate: wav.sampleRate, channels: wav.channels, exact: true };
  } catch {
    const buffer = await context.decodeAudioData(bytes);
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c).slice());
    return { sampleRate: buffer.sampleRate, channels, exact: false };
  }
}

/** One worker per dialog; `run` falls back to this thread without Worker. */
function audioWorker(source) {
  let worker = null;
  try { worker = new Worker(new URL('./audio-worker.js', import.meta.url), { type: 'module' }); } catch { worker = null; }
  let seq = 0;
  const pending = new Map();
  const fail = (error) => { pending.forEach((job) => job.reject(error)); pending.clear(); };
  if (worker) {
    worker.onmessage = (event) => {
      const job = pending.get(event.data.id);
      if (!job) return;
      pending.delete(event.data.id);
      if (event.data.ok) job.resolve(event.data);
      else job.reject(new Error(event.data.error));
    };
    worker.onerror = (event) => { event.preventDefault(); fail(new Error('audio worker failed')); worker = null; };
    // the worker keeps its own copy; the page keeps the original for playback
    worker.postMessage({ id: 0, type: 'load', sampleRate: source.sampleRate, channels: source.channels.map((c) => c.slice()) });
  }
  const post = (message) => new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    worker.postMessage({ id, ...message });
  });
  return {
    async channels(settings) {
      if (!worker) return processAudio(source.channels, source.sampleRate, settings);
      return (await post({ type: 'process', settings })).channels;
    },
    async wav(settings) {
      if (!worker) return encodeWav(processAudio(source.channels, source.sampleRate, settings), source.sampleRate);
      return (await post({ type: 'wav', settings })).bytes;
    },
    close() { fail(new Error('closed')); worker?.terminate(); worker = null; },
  };
}

/**
 * @param {File} file  any audio or video the browser can decode
 * @param {object} ui  the app's modal helpers: { openModal, closeModal, button,
 *   download, tr, applyTranslations, notice, setCleanup, storage }
 */
export async function openAudioTool(file, ui) {
  const { openModal, closeModal, button, download, tr, applyTranslations, notice, setCleanup } = ui;
  if (!file) return;
  const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!Context) {
    notice(tr('This browser cannot decode audio.'), 'error');
    return;
  }
  const context = new Context();
  let source;
  try {
    source = await decodeSound(file, context);
  } catch {
    context.close();
    notice(tr('Could not decode {name}: the browser does not support this audio format.', { name: file.name }), 'error');
    return;
  }
  const frames = source.channels[0]?.length || 0;
  const duration = frames / source.sampleRate;
  if (!frames) {
    context.close();
    notice(tr('Could not decode {name}: the browser does not support this audio format.', { name: file.name }), 'error');
    return;
  }
  if (duration > AUDIO_MAX_SECONDS) {
    context.close();
    notice(tr('{name} is {s} s long; the audio tool takes up to {max} s.', {
      name: file.name, s: Math.round(duration), max: AUDIO_MAX_SECONDS,
    }), 'warning');
    return;
  }

  const worker = audioWorker(source);
  let settings = loadStored(ui.storage);
  let cache = null;          // { key, channels } for the last processed settings
  let playing = null;        // { node, which }
  // every play request gets a number; an older request that finishes
  // processing after a newer one started must not start its sound
  let request = 0;
  let closed = false;

  const body = document.createElement('div');
  body.className = 'audio-tool';
  body.innerHTML = `
    <div class="note" id="au-file"></div>
    <label class="field"><span data-i18n="Preset">Preset</span>
      <select id="au-preset"><option value="" data-i18n="Custom">Custom</option></select>
    </label>
    <div class="grid2">
      <label><span data-i18n="Bits">Bits</span><input id="au-bits" type="range" min="1" max="16" step="1" /></label>
      <label><span data-i18n="Sample rate">Sample rate</span>
        <select id="au-rate">
          <option value="0" data-i18n="Original">Original</option>
          <option value="22050">22 050 Hz</option>
          <option value="16000">16 000 Hz</option>
          <option value="11025">11 025 Hz</option>
          <option value="8000">8 000 Hz</option>
          <option value="5512">5 512 Hz</option>
          <option value="4000">4 000 Hz</option>
        </select>
      </label>
      <label><span data-i18n="Radio signal">Radio signal</span><input id="au-signal" type="range" min="0" max="1" step="0.01" /></label>
      <label><span data-i18n="Dry / wet">Dry / wet</span><input id="au-mix" type="range" min="0" max="1" step="0.05" /></label>
    </div>
    <label class="field checkbox"><input type="checkbox" id="au-band" /> <span data-i18n="AM radio band">AM radio band</span></label>
    <div class="note" id="au-readout" aria-live="polite"></div>
    <div class="row" id="au-play-row"></div>
    <div class="hint" data-i18n="Signal 1 is clean; lower it for hiss, fading, dropouts and crackle. The same file and settings always give the same result.">Signal 1 is clean; lower it for hiss, fading, dropouts and crackle. The same file and settings always give the same result.</div>
  `;
  applyTranslations(body);
  const $ = (sel) => body.querySelector(sel);
  $('#au-file').textContent = `${file.name} · ${duration.toFixed(2)} s · ${source.channels.length} ch · ${source.sampleRate} Hz`;
  for (const preset of AUDIO_PRESETS) {
    const option = document.createElement('option');
    option.value = preset.id;
    option.textContent = tr(preset.name);
    $('#au-preset').append(option);
  }

  const readout = () => tr('{bits} bits · {rate} · signal {signal}%', {
    bits: settings.bits,
    rate: settings.rate ? `${settings.rate} Hz` : tr('original rate'),
    signal: Math.round(settings.signal * 100),
  });

  const show = () => {
    $('#au-bits').value = String(settings.bits);
    if (![...$('#au-rate').options].some((o) => o.value === String(settings.rate))) {
      // a stored rate that is not in the menu: offer it as it is
      const option = document.createElement('option');
      option.value = String(settings.rate);
      option.textContent = `${settings.rate} Hz`;
      $('#au-rate').append(option);
    }
    $('#au-rate').value = String(settings.rate);
    $('#au-signal').value = String(settings.signal);
    $('#au-mix').value = String(settings.mix);
    $('#au-band').checked = settings.band;
    $('#au-readout').textContent = readout();
  };

  const setSettings = (next) => {
    settings = normalizeAudioSettings(next);
    store(ui.storage, settings);
    show();
  };

  /** The processed channels for the current settings, from the worker. */
  const processed = async () => {
    const key = JSON.stringify(settings);
    if (cache && cache.key === key) return cache.channels;
    const channels = await worker.channels(settings);
    cache = { key, channels };
    return channels;
  };

  const playOriginal = button('Play original', () => toggle('original'));
  const playResult = button('Play result', () => toggle('result'), 'btn primary');
  $('#au-play-row').append(playOriginal, playResult);

  const labels = () => {
    playOriginal.textContent = tr(playing?.which === 'original' ? 'Stop' : 'Play original');
    playResult.textContent = tr(playing?.which === 'result' ? 'Stop' : 'Play result');
  };

  const stop = () => {
    request++;                       // a play still processing must not start
    if (playing) {
      const { node } = playing;
      playing = null;
      node.onended = null;
      try { node.stop(); } catch { /* already ended */ }
      node.disconnect();
    }
    labels();
  };

  const start = async (which) => {
    const mine = ++request;
    let data = source.channels;
    if (which === 'result') {
      $('#au-readout').textContent = tr('Processing…');
      try {
        data = await processed();
      } catch (error) {
        if (closed || mine !== request) return;
        $('#au-readout').textContent = readout();
        notice(tr('Could not process the audio: {message}', { message: error.message }), 'error');
        return;
      }
      if (closed || mine !== request) return;
      $('#au-readout').textContent = readout();
    }
    if (context.state === 'suspended') await context.resume();
    if (closed || mine !== request) return;
    const buffer = context.createBuffer(data.length, data[0].length, source.sampleRate);
    data.forEach((channel, c) => buffer.copyToChannel(channel, c));
    const node = context.createBufferSource();
    node.buffer = buffer;
    node.connect(context.destination);
    node.onended = () => { if (playing?.node === node) stop(); };
    node.start();
    playing = { node, which };
    labels();
  };

  const toggle = (which) => {
    const again = playing?.which === which;
    stop();
    if (!again) start(which);
  };

  // a sound playing the old settings is restarted with the new ones; a burst of
  // slider events restarts once, after the last one
  let restartTimer = 0;
  const settingsChanged = () => {
    if (playing?.which !== 'result') return;
    clearTimeout(restartTimer);
    restartTimer = setTimeout(() => { if (playing?.which === 'result') { stop(); start('result'); } }, 150);
  };

  body.addEventListener('input', (e) => {
    if (e.target.id === 'au-preset') return;
    $('#au-preset').value = '';
    setSettings({
      ...settings,
      bits: Number($('#au-bits').value),
      rate: Number($('#au-rate').value),
      signal: Number($('#au-signal').value),
      mix: Number($('#au-mix').value),
      band: $('#au-band').checked,
    });
    settingsChanged();
  });
  $('#au-preset').addEventListener('change', (e) => {
    const preset = AUDIO_PRESETS.find((p) => p.id === e.target.value);
    if (!preset) return;
    setSettings({ ...settings, ...preset.settings });
    settingsChanged();
  });

  const save = button('Download WAV', async () => {
    save.disabled = true;
    try {
      const stem = file.name.replace(/\.[^.]+$/, '') || 'audio';
      const name = `${stem}-pixelfoundry.wav`;
      const bytes = await worker.wav(settings);
      if (closed) return;
      download(new Blob([bytes], { type: 'audio/wav' }), name);
      notice(tr('{name} saved.', { name }), 'info');
    } catch (error) {
      if (!closed) notice(tr('Could not process the audio: {message}', { message: error.message }), 'error');
    } finally {
      save.disabled = false;
    }
  }, 'btn primary');

  show();
  openModal('Audio', body, null);
  const footer = document.querySelector('#modal-footer');
  footer.append(button('Close', closeModal), save);
  setCleanup(() => {
    closed = true;
    clearTimeout(restartTimer);
    stop();
    worker.close();
    context.close();
  });
}
