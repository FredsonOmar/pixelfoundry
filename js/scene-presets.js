// Saved 3D scenes: camera orbit, light rig, backdrop, shadow and render size.
// Pure helpers so the rules can be tested without a browser or WebGL.

export const SCENE_PRESET_LIMIT = 30;
export const SCENE_PRESET_KEY = 'pixelmill.scenePresets';
export const SCENE_LIGHTS = ['studio', 'sunset', 'neon', 'soft', 'flat'];
export const SCENE_SIZES = [256, 512, 768, 1024];
// PS1 mode: vertical resolution of the render and its vertex grid
export const SCENE_PSX_LINES = [120, 160, 192, 240];
export const SCENE_PSX_TEXTURES = [0, 32, 64, 128, 256];

const clamp = (value, lo, hi) => Math.min(hi, Math.max(lo, value));
const isHex = (value) => /^#[0-9a-f]{6}$/i.test(String(value || ''));
const presetKey = (name) => String(name || '').trim().toLowerCase();

function presetError(message, code, limit) {
  const error = new Error(message);
  error.code = code;
  if (limit != null) error.limit = limit;
  return error;
}

/** Validate and clamp one stored preset; throws on a unusable name or camera. */
export function normalizeScenePreset(input) {
  if (!input || typeof input !== 'object') throw presetError('Preset inválido.', 'PIXELMILL_SCENE_INVALID');
  const name = String(input.name || '').trim().slice(0, 40);
  if (!name) throw presetError('O preset precisa de um nome.', 'PIXELMILL_SCENE_NAME');
  const view = input.view || {};
  const az = Number(view.az);
  const el = Number(view.el);
  const dist = Number(view.dist);
  if (![az, el, dist].every(Number.isFinite)) throw presetError('Câmera inválida no preset.', 'PIXELMILL_SCENE_CAMERA');
  const light = SCENE_LIGHTS.includes(input.light) ? input.light : 'studio';
  const mode = input.backdrop?.mode === 'color' ? 'color' : 'transparent';
  const color = isHex(input.backdrop?.color) ? String(input.backdrop.color).toLowerCase() : '#20242c';
  const size = SCENE_SIZES.includes(Number(input.size)) ? Number(input.size) : 512;
  // presets saved before PS1 mode existed come back with it off
  const psxIn = input.psx && typeof input.psx === 'object' ? input.psx : {};
  const unit = (value, fallback) => (Number.isFinite(Number(value)) ? clamp(Number(value), 0, 1) : fallback);
  const psx = {
    enabled: Boolean(psxIn.enabled),
    snap: unit(psxIn.snap, 1),
    affine: unit(psxIn.affine, 1),
    fog: unit(psxIn.fog, 0),
    res: SCENE_PSX_LINES.includes(Number(psxIn.res)) ? Number(psxIn.res) : 240,
    tex: psxIn.tex !== null && SCENE_PSX_TEXTURES.includes(Number(psxIn.tex)) ? Number(psxIn.tex) : 128,
  };
  return {
    name,
    view: {
      az: clamp(az, -360, 360),
      el: clamp(el, -89, 89),
      dist: clamp(dist, 0.25, 4),
    },
    light,
    backdrop: { mode, color },
    size,
    shadow: Boolean(input.shadow),
    psx,
  };
}

/** Parse a stored list, dropping malformed entries instead of losing them all. */
export function parseScenePresets(raw) {
  let list;
  try { list = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { return []; }
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list) {
    try {
      const preset = normalizeScenePreset(item);
      if (!out.some((p) => presetKey(p.name) === presetKey(preset.name))) out.push(preset);
    } catch { /* skip broken entry */ }
    if (out.length >= SCENE_PRESET_LIMIT) break;
  }
  return out;
}

/** Add or replace by name; the list never grows past SCENE_PRESET_LIMIT. */
export function addScenePreset(list, preset) {
  const next = Array.isArray(list) ? list.map((p) => normalizeScenePreset(p)) : [];
  const clean = normalizeScenePreset(preset);
  const index = next.findIndex((p) => presetKey(p.name) === presetKey(clean.name));
  if (index >= 0) {
    next[index] = clean;
    return next;
  }
  if (next.length >= SCENE_PRESET_LIMIT) {
    throw presetError(`Limite de ${SCENE_PRESET_LIMIT} presets; apague um antes de salvar outro.`, 'PIXELMILL_SCENE_LIMIT', SCENE_PRESET_LIMIT);
  }
  next.push(clean);
  return next;
}

export function removeScenePreset(list, name) {
  const key = presetKey(name);
  return (Array.isArray(list) ? list : []).filter((p) => presetKey(p.name) !== key);
}

export function loadScenePresets(storage = globalThis.localStorage) {
  if (!storage || typeof storage.getItem !== 'function') return [];
  try { return parseScenePresets(storage.getItem(SCENE_PRESET_KEY)); } catch { return []; }
}

/** Returns false when storage is unavailable (private mode, quota, etc.). */
export function saveScenePresets(list, storage = globalThis.localStorage) {
  if (!storage || typeof storage.setItem !== 'function') return false;
  try {
    storage.setItem(SCENE_PRESET_KEY, JSON.stringify(parseScenePresets(list)));
    return true;
  } catch { return false; }
}
