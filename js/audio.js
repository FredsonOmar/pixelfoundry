// Audio "pixelation" and a weak-radio effect. Pure functions on Float32Array
// channels, no DOM and no Web Audio, so the app, the CLI and the tests run the
// same code and a given seed always gives the same file.
//
//   bitcrush: fewer bits per sample and a lower sample rate (sample-and-hold),
//             the audio equivalent of fewer colours and bigger pixels;
//   radio:    a narrow AM/telephone band, hiss, slow fading, dropouts, crackle
//             and a little distortion, all driven by one "signal" amount.

export const AUDIO_DEFAULTS = {
  bits: 16,            // 1..16; 16 leaves the samples alone
  rate: 0,             // target sample rate in Hz; 0 keeps the source rate
  signal: 1,           // 1 = clean, 0 = all but lost; drives every radio layer
  band: true,          // AM/telephone band-pass
  seed: 1,
  mix: 1,              // dry/wet
};

/** Clamp and fill in defaults, so stored or CLI-given settings are always usable. */
export function normalizeAudioSettings(input = {}) {
  const num = (v, fallback) => (Number.isFinite(Number(v)) ? Number(v) : fallback);
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  return {
    bits: clamp(Math.round(num(input.bits, AUDIO_DEFAULTS.bits)), 1, 16),
    rate: Math.max(0, Math.round(num(input.rate, AUDIO_DEFAULTS.rate))),
    signal: clamp(num(input.signal, AUDIO_DEFAULTS.signal), 0, 1),
    band: input.band === undefined ? AUDIO_DEFAULTS.band : Boolean(input.band),
    seed: Math.round(num(input.seed, AUDIO_DEFAULTS.seed)) >>> 0,
    mix: clamp(num(input.mix, AUDIO_DEFAULTS.mix), 0, 1),
  };
}

/** Named starting points, like the image styles. */
export const AUDIO_PRESETS = [
  { id: 'clean', name: 'Clean', settings: { bits: 16, rate: 0, signal: 1, band: false } },
  { id: '8bit', name: '8-bit console', settings: { bits: 8, rate: 11025, signal: 1, band: false } },
  { id: 'lofi', name: 'Lo-fi crunch', settings: { bits: 6, rate: 8000, signal: 1, band: false } },
  { id: 'am', name: 'AM radio', settings: { bits: 16, rate: 0, signal: 0.75, band: true } },
  { id: 'weak', name: 'Weak signal', settings: { bits: 10, rate: 0, signal: 0.4, band: true } },
  { id: 'lost', name: 'Almost lost', settings: { bits: 8, rate: 0, signal: 0.12, band: true } },
];

export function audioPresetById(id) {
  return AUDIO_PRESETS.find((p) => p.id === id) || null;
}

/* ------------------------------------------------------------ building blocks */

/** xorshift32: small, fast, and the same sequence on every machine. */
function rng(seed) {
  let s = (seed >>> 0) || 0x9e3779b9;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}

/** RBJ biquad coefficients (the "Audio EQ Cookbook"), normalised by a0. */
function biquad(type, freq, q, sampleRate) {
  const w0 = (2 * Math.PI * Math.min(freq, sampleRate * 0.49)) / sampleRate;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  let b0, b1, b2;
  if (type === 'lowpass') {
    b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = (1 - cos) / 2;
  } else if (type === 'highpass') {
    b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = (1 + cos) / 2;
  } else {
    // band-pass with 0 dB peak gain
    b0 = alpha; b1 = 0; b2 = -alpha;
  }
  const a0 = 1 + alpha;
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: (-2 * cos) / a0, a2: (1 - alpha) / a0 };
}

/** Run one biquad over a channel in place (transposed direct form II). */
function filterInPlace(x, c) {
  let z1 = 0, z2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i];
    const y = c.b0 * v + z1;
    z1 = c.b1 * v - c.a1 * y + z2;
    z2 = c.b2 * v - c.a2 * y;
    x[i] = y;
  }
}

/**
 * Bit depth and sample rate reduction. The rate step holds each sample for
 * `sampleRate / rate` input samples (no anti-alias filter, on purpose: the
 * aliasing is the sound), and the depth step rounds to 2^bits levels.
 */
export function bitcrush(channel, sampleRate, { bits = 16, rate = 0 } = {}) {
  const out = new Float32Array(channel.length);
  const step = rate > 0 && rate < sampleRate ? sampleRate / rate : 1;
  const levels = bits >= 16 ? 0 : 2 ** (bits - 1);
  let held = 0;
  let next = 0;
  for (let i = 0; i < channel.length; i++) {
    if (i >= next) {
      held = channel[i];
      if (levels) held = Math.round(held * levels) / levels;
      next += step;
    }
    out[i] = held;
  }
  return out;
}

/**
 * Slow random curves for fading and dropouts: value noise with smooth
 * interpolation between random knots `period` seconds apart, in 0..1.
 */
function slowNoise(length, sampleRate, period, random) {
  const span = Math.max(1, Math.round(period * sampleRate));
  const knots = new Float32Array(Math.ceil(length / span) + 2);
  for (let k = 0; k < knots.length; k++) knots[k] = random();
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const p = i / span;
    const k = Math.floor(p);
    const t = p - k;
    const s = t * t * (3 - 2 * t);
    out[i] = knots[k] + (knots[k + 1] - knots[k]) * s;
  }
  return out;
}

/** The AM/telephone band: ~100 Hz-5 kHz, narrowing as the signal weakens. */
function bandPass(x, sampleRate, weak) {
  const low = 120 + 280 * weak;
  const high = 4800 - 2400 * weak;
  filterInPlace(x, biquad('highpass', low, 0.707, sampleRate));
  filterInPlace(x, biquad('highpass', low, 0.707, sampleRate));
  filterInPlace(x, biquad('lowpass', high, 0.707, sampleRate));
  filterInPlace(x, biquad('lowpass', high, 0.707, sampleRate));
}

/**
 * Weak-radio layers on one channel, in the order a receiver applies them: the
 * overdriven detector, the fading and dropouts, the noise that comes in with
 * the carrier, then the audio band, which filters programme and noise alike.
 * `signal` 1 leaves only the band; as it falls, hiss rises, the level fades in
 * slow swells, short dropouts cut in, crackle pops and the detector clips.
 */
export function radio(channel, sampleRate, { signal = 1, band = true, seed = 1, channelIndex = 0 } = {}) {
  const x = new Float32Array(channel);
  const weak = 1 - signal;
  if (weak <= 0) {
    if (band) bandPass(x, sampleRate, 0);
    return x;
  }
  // each channel gets its own noise, the fading stays shared (same seed)
  const fadeRandom = rng(seed * 2654435761);
  const noiseRandom = rng(seed * 2246822519 + channelIndex * 3266489917 + 1);

  // the overdriven detector colours the programme without making it louder:
  // the saturation is scaled back to the programme's own RMS
  const drive = 1 + 2 * weak;
  let before = 0, after = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i];
    const d = Math.tanh(v * drive) / drive;
    before += v * v; after += d * d;
    x[i] = d;
  }
  const makeUp = after > 0 ? Math.sqrt(before / after) : 1;

  // fading: slow swells (about 1.5 s apart), deeper as the signal weakens
  const fade = slowNoise(x.length, sampleRate, 1.5, fadeRandom);
  // dropouts: where a faster curve dips under a threshold, the signal cuts out
  const drop = slowNoise(x.length, sampleRate, 0.25, fadeRandom);
  const dropAt = 0.32 * weak;

  // hiss: white noise through a gentle band, like receiver noise
  const hiss = new Float32Array(x.length);
  for (let i = 0; i < hiss.length; i++) hiss[i] = noiseRandom() * 2 - 1;
  filterInPlace(hiss, biquad('bandpass', 2600, 0.6, sampleRate));
  const hissLevel = 0.03 + 0.4 * weak * weak;

  // crackle: sparse impulses with a short decay
  const popRate = 18 * weak * weak;          // pops per second at full weakness
  const popChance = popRate / sampleRate;
  let pop = 0;
  const popDecay = Math.exp(-1 / (0.0015 * sampleRate));

  // the receiver's automatic gain: it falls fast when the carrier goes and
  // climbs back slower, so a cut-out neither clicks in nor snaps back
  let gain = 1;
  const fall = 1 - Math.exp(-1 / (0.004 * sampleRate));
  const rise = 1 - Math.exp(-1 / (0.04 * sampleRate));
  for (let i = 0; i < x.length; i++) {
    const depth = 1 - weak * 0.9 * fade[i];
    const target = drop[i] < dropAt ? 0.03 : depth;
    gain += (target - gain) * (target < gain ? fall : rise);
    if (noiseRandom() < popChance) pop = (noiseRandom() * 2 - 1) * (0.4 + 0.6 * noiseRandom());
    const crackle = pop;
    pop *= popDecay;
    // the hiss swells where the signal fades, as on a real receiver
    const noise = hiss[i] * hissLevel * (1.2 - gain) * 1.6 + crackle * weak;
    x[i] = x[i] * makeUp * gain + noise;
  }
  if (band) bandPass(x, sampleRate, weak);
  for (let i = 0; i < x.length; i++) x[i] = x[i] > 1 ? 1 : x[i] < -1 ? -1 : x[i];
  return x;
}

// the chain works at this peak level; see processAudio
const WORK_PEAK = 0.9;
const MAX_LIFT = 100;   // 40 dB: below that it is silence, not a quiet recording

/**
 * The whole chain on every channel: radio first (it shapes the sound), then
 * the bitcrusher (it is the "digitiser" the result goes through), then the
 * dry/wet mix. Returns new arrays; the input is not touched.
 *
 * The chain runs on the sound lifted to a fixed peak and is brought back to
 * the source's level after, so the bits, the hiss and the crackle sit at the
 * same place relative to the programme whether the file is loud or quiet (a
 * quiet soundtrack would otherwise vanish under the noise, or into silence at
 * 8 bits). With the AM band on, the receiver is mono, as AM broadcast is:
 * every channel carries the same mixed-down sound.
 */
export function processAudio(channels, sampleRate, input = {}) {
  const s = normalizeAudioSettings(input);
  let peak = 0;
  for (const channel of channels) for (let i = 0; i < channel.length; i++) peak = Math.max(peak, Math.abs(channel[i]));
  const lift = peak > 0 ? Math.min(MAX_LIFT, Math.max(1, WORK_PEAK / peak)) : 1;
  const mono = s.band && s.signal < 1 && channels.length > 1;
  const wetOf = (channel, channelIndex) => {
    const lifted = new Float32Array(channel.length);
    for (let i = 0; i < lifted.length; i++) lifted[i] = channel[i] * lift;
    let wet = radio(lifted, sampleRate, { signal: s.signal, band: s.band, seed: s.seed, channelIndex });
    wet = bitcrush(wet, sampleRate, { bits: s.bits, rate: s.rate });
    if (lift !== 1) for (let i = 0; i < wet.length; i++) wet[i] /= lift;
    return wet;
  };
  let wets;
  if (mono) {
    const sum = new Float32Array(channels[0].length);
    for (const channel of channels) for (let i = 0; i < sum.length; i++) sum[i] += channel[i] / channels.length;
    const wet = wetOf(sum, 0);
    wets = channels.map(() => wet.slice());
  } else {
    wets = channels.map(wetOf);
  }
  if (s.mix >= 1) return wets;
  return channels.map((channel, c) => {
    const out = new Float32Array(channel.length);
    for (let i = 0; i < out.length; i++) out[i] = channel[i] * (1 - s.mix) + wets[c][i] * s.mix;
    return out;
  });
}

/* --------------------------------------------------------------------- WAV */

/**
 * 16-bit PCM WAV. Output is always 16-bit: a crushed signal is still written
 * at full resolution, so every player opens it.
 */
export function encodeWav(channels, sampleRate) {
  const count = channels.length;
  const frames = count ? channels[0].length : 0;
  const dataBytes = frames * count * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const ascii = (offset, text) => { for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i)); };
  ascii(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);                       // PCM
  view.setUint16(22, count, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * count * 2, true);
  view.setUint16(32, count * 2, true);
  view.setUint16(34, 16, true);
  ascii(36, 'data');
  view.setUint32(40, dataBytes, true);
  let o = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < count; c++) {
      const v = Math.max(-1, Math.min(1, channels[c][i]));
      view.setInt16(o, v < 0 ? Math.round(v * 32768) : Math.round(v * 32767), true);
      o += 2;
    }
  }
  return new Uint8Array(buffer);
}

function audioError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

/**
 * Read a PCM WAV (8/16/24/32-bit integer or 32-bit float, any channel count)
 * into float channels. Anything else (compressed WAV, MP3...) is refused with
 * a stable code; the browser can decode those, the CLI cannot.
 */
export function decodeWav(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const tag = (o) => String.fromCharCode(data[o], data[o + 1], data[o + 2], data[o + 3]);
  if (data.length < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') {
    throw audioError('Not a WAV file.', 'PIXELMILL_AUDIO_FORMAT');
  }
  let fmt = null;
  let body = null;
  for (let o = 12; o + 8 <= data.length;) {
    const id = tag(o);
    const size = view.getUint32(o + 4, true);
    const start = o + 8;
    if (id === 'fmt ') {
      let format = view.getUint16(start, true);
      // WAVE_FORMAT_EXTENSIBLE carries the real format in its sub-format GUID
      if (format === 0xfffe && size >= 26) format = view.getUint16(start + 24, true);
      fmt = {
        format,
        channels: view.getUint16(start + 2, true),
        sampleRate: view.getUint32(start + 4, true),
        bits: view.getUint16(start + 14, true),
      };
    } else if (id === 'data') {
      body = data.subarray(start, Math.min(data.length, start + size));
    }
    o = start + size + (size & 1);
  }
  if (!fmt || !body) throw audioError('The WAV file has no audio data.', 'PIXELMILL_AUDIO_FORMAT');
  const { format, channels, sampleRate, bits } = fmt;
  const pcm = format === 1 && [8, 16, 24, 32].includes(bits);
  const float = format === 3 && bits === 32;
  if (!(pcm || float) || channels < 1 || sampleRate < 1) {
    throw audioError('Only uncompressed PCM or 32-bit float WAV is supported.', 'PIXELMILL_AUDIO_CODEC');
  }
  const width = bits / 8;
  const frames = Math.floor(body.length / (width * channels));
  const out = Array.from({ length: channels }, () => new Float32Array(frames));
  const bv = new DataView(body.buffer, body.byteOffset, body.byteLength);
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++) {
      const o = (i * channels + c) * width;
      let v;
      if (float) v = bv.getFloat32(o, true);
      else if (bits === 8) v = (bv.getUint8(o) - 128) / 128;
      else if (bits === 16) v = bv.getInt16(o, true) / 32768;
      else if (bits === 24) v = ((bv.getUint8(o) | (bv.getUint8(o + 1) << 8) | (bv.getInt8(o + 2) << 16))) / 8388608;
      else v = bv.getInt32(o, true) / 2147483648;
      out[c][i] = v;
    }
  }
  return { sampleRate, channels: out };
}
