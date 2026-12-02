// The audio dialog: open a sound (or a video's soundtrack), pixelate it or
// put it through a weak radio, listen, and download a WAV. The DSP is
// js/audio.js; this file is only the browser side (decoding and playback).

import { AUDIO_PRESETS, encodeWav, normalizeAudioSettings, processAudio } from './audio.js';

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
  let source = null;
  try {
    source = await context.decodeAudioData(await file.arrayBuffer());
  } catch {
    context.close();
    notice(tr('Could not decode {name}: the browser does not support this audio format.', { name: file.name }), 'error');
    return;
  }
  if (source.duration > AUDIO_MAX_SECONDS) {
    context.close();
    notice(tr('{name} is {s} s long; the audio tool takes up to {max} s.', {
      name: file.name, s: Math.round(source.duration), max: AUDIO_MAX_SECONDS,
    }), 'warning');
    return;
  }

  const channels = Array.from({ length: source.numberOfChannels }, (_, c) => source.getChannelData(c));
  let settings = loadStored(ui.storage);
  let processed = null;       // Float32Array[] for the current settings
  let playing = null;         // { node, which }
  let dirty = true;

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
  $('#au-file').textContent = `${file.name} · ${source.duration.toFixed(2)} s · ${source.numberOfChannels} ch · ${source.sampleRate} Hz`;
  for (const preset of AUDIO_PRESETS) {
    const option = document.createElement('option');
    option.value = preset.id;
    option.textContent = tr(preset.name);
    $('#au-preset').append(option);
  }

  const show = () => {
    $('#au-bits').value = String(settings.bits);
    $('#au-rate').value = String(settings.rate);
    if ($('#au-rate').value !== String(settings.rate)) {
      // a stored rate that is not in the menu: offer it as it is
      const option = document.createElement('option');
      option.value = String(settings.rate);
      option.textContent = `${settings.rate} Hz`;
      $('#au-rate').append(option);
      $('#au-rate').value = String(settings.rate);
    }
    $('#au-signal').value = String(settings.signal);
    $('#au-mix').value = String(settings.mix);
    $('#au-band').checked = settings.band;
    $('#au-readout').textContent = tr('{bits} bits · {rate} · signal {signal}%', {
      bits: settings.bits,
      rate: settings.rate ? `${settings.rate} Hz` : tr('original rate'),
      signal: Math.round(settings.signal * 100),
    });
  };

  const read = () => {
    settings = normalizeAudioSettings({
      ...settings,
      bits: Number($('#au-bits').value),
      rate: Number($('#au-rate').value),
      signal: Number($('#au-signal').value),
      mix: Number($('#au-mix').value),
      band: $('#au-band').checked,
    });
    dirty = true;
    store(ui.storage, settings);
    show();
  };

  const render = () => {
    if (!dirty && processed) return processed;
    processed = processAudio(channels, source.sampleRate, settings);
    dirty = false;
    return processed;
  };

  const stop = () => {
    if (!playing) return;
    try { playing.node.stop(); } catch { /* already ended */ }
    playing.node.disconnect();
    playing = null;
    playOriginal.textContent = tr('Play original');
    playResult.textContent = tr('Play result');
  };

  const play = async (which) => {
    const again = playing && playing.which === which;
    stop();
    if (again) return;
    if (context.state === 'suspended') await context.resume();
    let data = channels;
    if (which === 'result') {
      playResult.disabled = true;
      $('#au-readout').textContent = tr('Processing…');
      // let the label paint before the (synchronous) processing starts
      await new Promise((resolve) => setTimeout(resolve, 0));
      data = render();
      playResult.disabled = false;
      show();
    }
    const buffer = context.createBuffer(data.length, data[0].length, source.sampleRate);
    data.forEach((channel, c) => buffer.copyToChannel(channel, c));
    const node = context.createBufferSource();
    node.buffer = buffer;
    node.connect(context.destination);
    node.onended = () => { if (playing && playing.node === node) stop(); };
    node.start();
    playing = { node, which };
    (which === 'result' ? playResult : playOriginal).textContent = tr('Stop');
  };

  const playOriginal = button('Play original', () => play('original'));
  const playResult = button('Play result', () => play('result'), 'btn primary');
  $('#au-play-row').append(playOriginal, playResult);

  body.addEventListener('input', (e) => {
    if (e.target.id === 'au-preset') return;
    $('#au-preset').value = '';
    read();
    // a playing result is now stale; restart it with the new settings
    if (playing && playing.which === 'result') { stop(); play('result'); }
  });
  $('#au-preset').addEventListener('change', (e) => {
    const preset = AUDIO_PRESETS.find((p) => p.id === e.target.value);
    if (!preset) return;
    settings = normalizeAudioSettings({ ...settings, ...preset.settings });
    dirty = true;
    store(ui.storage, settings);
    show();
    if (playing && playing.which === 'result') { stop(); play('result'); }
  });

  const save = button('Download WAV', () => {
    const data = render();
    const stem = file.name.replace(/\.[^.]+$/, '') || 'audio';
    download(new Blob([encodeWav(data, source.sampleRate)], { type: 'audio/wav' }), `${stem}-pixelfoundry.wav`);
    notice(tr('{name} saved.', { name: `${stem}-pixelfoundry.wav` }), 'info');
  }, 'btn primary');

  show();
  openModal('Audio', body, null);
  const footer = document.querySelector('#modal-footer');
  footer.append(button('Close', closeModal), save);
  setCleanup(() => {
    stop();
    context.close();
  });
}
