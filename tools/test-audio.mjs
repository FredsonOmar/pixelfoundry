// Audio: WAV round-trip, bitcrusher levels and rate, radio band and layers,
// determinism, and the CLI's --audio mode end to end.
//
//   node tools/test-audio.mjs
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  AUDIO_PRESETS, bitcrush, decodeWav, encodeWav, normalizeAudioSettings, processAudio, radio,
} from '../js/audio.js';

const root = path.resolve(import.meta.dirname, '..');
const tmp = path.join(root, 'test', 'out', 'audio');
fs.mkdirSync(tmp, { recursive: true });
const failures = [];
const check = (ok, message) => { if (!ok) failures.push(message); };

const SR = 22050;
const tone = (freq, seconds = 1, amp = 0.5) => Float32Array.from({ length: Math.round(SR * seconds) }, (_, i) => amp * Math.sin((2 * Math.PI * freq * i) / SR));
const rms = (x, from = 0, to = x.length) => { let s = 0; for (let i = from; i < to; i++) s += x[i] * x[i]; return Math.sqrt(s / Math.max(1, to - from)); };

/* ------------------------------------------------------------ WAV codec */
{
  const left = tone(440, 0.2), right = tone(660, 0.2, 0.25);
  const wav = encodeWav([left, right], SR);
  check(wav.length === 44 + left.length * 4, `wav: ${wav.length} bytes, expected ${44 + left.length * 4}`);
  const back = decodeWav(wav);
  check(back.sampleRate === SR && back.channels.length === 2, `wav: read ${back.sampleRate} Hz, ${back.channels.length} channel(s)`);
  let worst = 0;
  for (let i = 0; i < left.length; i++) worst = Math.max(worst, Math.abs(back.channels[0][i] - left[i]), Math.abs(back.channels[1][i] - right[i]));
  check(worst < 1 / 32000, `wav: round-trip error ${worst}`);

  const code = (bytes) => { try { decodeWav(bytes); return null; } catch (error) { return error.code; } };
  check(code(new TextEncoder().encode('hello, not audio')) === 'PIXELMILL_AUDIO_FORMAT', 'wav: non-WAV bytes not refused with PIXELMILL_AUDIO_FORMAT');
  const adpcm = new Uint8Array(wav); new DataView(adpcm.buffer).setUint16(20, 2, true);
  check(code(adpcm) === 'PIXELMILL_AUDIO_CODEC', 'wav: compressed WAV not refused with PIXELMILL_AUDIO_CODEC');

  // 8-bit and 24-bit PCM, written by hand
  const make = (bits, samples) => {
    const width = bits / 8, buf = new Uint8Array(44 + samples.length * width), v = new DataView(buf.buffer);
    buf.set(new TextEncoder().encode('RIFF'), 0); v.setUint32(4, 36 + samples.length * width, true);
    buf.set(new TextEncoder().encode('WAVEfmt '), 8); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, 8000, true); v.setUint32(28, 8000 * width, true); v.setUint16(32, width, true); v.setUint16(34, bits, true);
    buf.set(new TextEncoder().encode('data'), 36); v.setUint32(40, samples.length * width, true);
    samples.forEach((s, i) => {
      const o = 44 + i * width;
      if (bits === 8) v.setUint8(o, Math.round(s * 127) + 128);
      else { const n = Math.round(s * 8388607); v.setUint8(o, n & 255); v.setUint8(o + 1, (n >> 8) & 255); v.setInt8(o + 2, n >> 16); }
    });
    return buf;
  };
  for (const bits of [8, 24]) {
    const read = decodeWav(make(bits, [0, 0.5, -0.5, 0.99]));
    const got = Array.from(read.channels[0]);
    // one 8-bit step is 1/128; 24-bit is exact to the 2nd decimal
    const tolerance = bits === 8 ? 1 / 128 + 1e-6 : 1e-5;
    const ok = [0, 0.5, -0.5, 0.99].every((want, i) => Math.abs(got[i] - want) <= tolerance);
    check(ok, `wav: ${bits}-bit read as ${got.map((x) => x.toFixed(4)).join(',')}`);
  }
}

/* ------------------------------------------------------------ bitcrusher */
{
  const x = tone(220, 0.5);
  for (const bits of [1, 2, 4, 8]) {
    const out = bitcrush(x, SR, { bits });
    const levels = new Set(Array.from(out, (v) => Math.round(v * 1e6)));
    check(levels.size <= 2 ** bits + 1, `bitcrush ${bits} bits: ${levels.size} levels`);
  }
  const held = bitcrush(x, SR, { rate: SR / 4 });
  let runs = 0;
  for (let i = 1; i < held.length; i++) if (held[i] !== held[i - 1]) runs++;
  check(Math.abs(runs - held.length / 4) < 3, `bitcrush rate: ${runs} changes, expected about ${held.length / 4}`);
  const untouched = bitcrush(x, SR, { bits: 16, rate: 0 });
  check(untouched.every((v, i) => v === x[i]), 'bitcrush: 16 bits at the source rate must leave samples alone');
}

/* ------------------------------------------------------------ radio */
{
  // the AM band keeps 1 kHz and cuts 60 Hz hum and 9 kHz hiss (measured after
  // the filters settle)
  const settle = Math.floor(SR / 4);
  const keep = rms(radio(tone(1000), SR, { signal: 1, band: true }), settle);
  const low = rms(radio(tone(60), SR, { signal: 1, band: true }), settle);
  const high = rms(radio(tone(9000), SR, { signal: 1, band: true }), settle);
  check(keep > 0.3, `radio band: 1 kHz kept at rms ${keep.toFixed(3)}`);
  check(low < keep * 0.1 && high < keep * 0.1, `radio band: 60 Hz ${low.toFixed(3)} and 9 kHz ${high.toFixed(3)} vs 1 kHz ${keep.toFixed(3)}`);

  // a lost signal adds noise over silence; a clean one adds none
  const silence = new Float32Array(SR);
  check(rms(radio(silence, SR, { signal: 1 })) === 0, 'radio: a clean signal must add no noise');
  const lostNoise = rms(radio(silence, SR, { signal: 0.1 }));
  check(lostNoise > 0.02, `radio: a weak signal adds noise (rms ${lostNoise.toFixed(4)})`);

  // the programme swings over time when the signal is weak (fading, dropouts).
  // Measured on the tone alone: with the same seed, subtracting the run on
  // silence removes the hiss and crackle that fill the gaps.
  const weak = radio(tone(1000, 4), SR, { signal: 0.4 });
  const noiseOnly = radio(new Float32Array(SR * 4), SR, { signal: 0.4 });
  const programme = weak.map((v, i) => v - noiseOnly[i]);
  const windows = [];
  const span = Math.floor(SR / 10);
  for (let w = 0; w + span <= programme.length; w += span) windows.push(rms(programme, w, w + span));
  const spread = Math.max(...windows) / Math.max(1e-6, Math.min(...windows));
  check(spread > 4, `radio: programme level spread ${spread.toFixed(2)}× over 4 s, expected fading`);

  // output stays in range even when driven hard
  const peak = weak.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  check(peak <= 1, `radio: peak ${peak}`);

  // same seed, same file; another seed, other noise
  const a = processAudio([tone(500, 0.5)], SR, { signal: 0.3, seed: 7 })[0];
  const b = processAudio([tone(500, 0.5)], SR, { signal: 0.3, seed: 7 })[0];
  const c = processAudio([tone(500, 0.5)], SR, { signal: 0.3, seed: 8 })[0];
  check(a.every((v, i) => v === b[i]), 'radio: the same seed must give the same samples');
  check(a.some((v, i) => v !== c[i]), 'radio: another seed must change the noise');
}

/* ------------------------------------------------------------ level and channels */
{
  // a quiet file gets the same treatment as a loud one, at its own level
  for (const preset of AUDIO_PRESETS) {
    const loud = processAudio([tone(500, 0.5, 0.8)], SR, preset.settings)[0];
    const quiet = processAudio([tone(500, 0.5, 0.02)], SR, preset.settings)[0];
    let worst = 0;
    for (let i = 0; i < loud.length; i++) worst = Math.max(worst, Math.abs(quiet[i] * 40 - loud[i]));
    check(worst < 0.02, `${preset.id}: a quiet file differs from a loud one by ${worst.toFixed(3)} once scaled`);
  }
  // the detector's overdrive colours the sound without making it louder (the
  // fading and dropouts take it lower on average)
  const driven = rms(radio(tone(1000, 1), SR, { signal: 0.5, band: false, seed: 3 }));
  const noise = rms(radio(new Float32Array(SR), SR, { signal: 0.5, band: false, seed: 3 }));
  const level = Math.sqrt(Math.max(0, driven ** 2 - noise ** 2)) / rms(tone(1000, 1));
  check(level > 0.3 && level < 1.05, `radio: programme level ${level.toFixed(2)}x after the detector`);
  // AM is mono: with the band on, both channels carry the same sound
  const [l, r] = processAudio([tone(500, 0.3), tone(700, 0.3)], SR, { signal: 0.5, band: true });
  check(l.every((v, i) => v === r[i]), 'radio: AM band output is not mono');
  const [l2, r2] = processAudio([tone(500, 0.3), tone(700, 0.3)], SR, { bits: 8, band: false });
  check(l2.some((v, i) => v !== r2[i]), 'bitcrush alone must keep stereo');
  // the noise goes through the band too: no hiss above the AM band
  const hiss = radio(new Float32Array(SR), SR, { signal: 0.2, band: true });
  const above = rms(radio(tone(9000), SR, { signal: 0.2, band: true }).map((v, i) => v - hiss[i]), Math.floor(SR / 4));
  check(above < 0.02, `radio: 9 kHz passes at ${above.toFixed(3)} on a weak signal`);
}

/* ------------------------------------------------------------ settings and presets */
{
  const s = normalizeAudioSettings({ bits: 40, rate: -5, signal: 2, mix: 'x', band: 0 });
  check(s.bits === 16 && s.rate === 0 && s.signal === 1 && s.mix === 1 && s.band === false, `normalize: ${JSON.stringify(s)}`);
  for (const preset of AUDIO_PRESETS) {
    const out = processAudio([tone(440, 0.3)], SR, preset.settings)[0];
    check(out.every(Number.isFinite), `preset ${preset.id}: produced a non-finite sample`);
  }
}

/* ------------------------------------------------------------ CLI */
{
  const input = path.join(tmp, 'in.wav');
  const output = path.join(tmp, 'out.wav');
  fs.writeFileSync(input, encodeWav([tone(440, 0.5), tone(440, 0.5)], SR));
  let report;
  try {
    const text = execFileSync(process.execPath, [path.join(root, 'cli.mjs'), '--audio', input, output,
      '--audio-preset', 'weak', '--audio-bits', '6', '--json'], { cwd: root, stdio: 'pipe' }).toString();
    report = JSON.parse(text);
  } catch (error) {
    failures.push(`cli: ${String(error.stderr || error.message).trim().split('\n').pop()}`);
  }
  if (report) {
    const out = decodeWav(fs.readFileSync(output));
    check(out.sampleRate === SR && out.channels.length === 2, `cli: wrote ${out.sampleRate} Hz × ${out.channels.length}`);
    check(report.settings && report.settings.bits === 6 && report.settings.signal === 0.4, `cli: report ${JSON.stringify(report.settings)}`);
    const levels = new Set(Array.from(out.channels[0], (v) => Math.round(v * 32)));
    check(levels.size <= 65, `cli: 6-bit output has ${levels.size} levels`);
  }
}

if (failures.length) {
  console.error(`audio: ${failures.length} failure(s)`);
  for (const line of failures) console.error('  ' + line);
  process.exit(1);
}
console.log('audio: WAV codec, bitcrusher, radio band/noise/fading, determinism and the CLI verified');
