// Scene preset validation, replace-by-name, limit and storage round-trip.
import {
  addScenePreset, loadScenePresets, normalizeScenePreset, parseScenePresets,
  removeScenePreset, saveScenePresets, SCENE_PRESET_KEY, SCENE_PRESET_LIMIT,
} from '../js/scene-presets.js';

const failures = [];
const check = (label, ok, detail = '') => { if (!ok) failures.push(`${label}${detail ? ` — ${detail}` : ''}`); };

const base = {
  name: 'Hero',
  view: { az: 32, el: 14, dist: 1 },
  light: 'sunset',
  backdrop: { mode: 'color', color: '#102030' },
  size: 768,
  shadow: true,
};
const hero = normalizeScenePreset(base);
check('preset keeps valid values', hero.light === 'sunset' && hero.size === 768 && hero.shadow === true,
  JSON.stringify(hero));
check('preset normalizes colour', hero.backdrop.color === '#102030');

const clamped = normalizeScenePreset({
  ...base, view: { az: 999, el: -200, dist: 99 }, size: 999, light: 'nope', backdrop: { mode: 'color', color: 'red' },
});
check('azimuth clamped', clamped.view.az === 360, String(clamped.view.az));
check('elevation clamped', clamped.view.el === -89, String(clamped.view.el));
check('distance clamped', clamped.view.dist === 4, String(clamped.view.dist));
check('unknown size falls back', clamped.size === 512, String(clamped.size));
check('unknown light falls back', clamped.light === 'studio', clamped.light);
check('bad colour falls back', clamped.backdrop.color === '#20242c', clamped.backdrop.color);
check('bad mode becomes transparent', normalizeScenePreset({ ...base, backdrop: { mode: 'x' } }).backdrop.mode === 'transparent');
check('transparent preset needs no colour', normalizeScenePreset({ ...base, backdrop: { mode: 'transparent' } }).backdrop.mode === 'transparent');
check('old presets come back with PS1 mode off', JSON.stringify(hero.psx) === JSON.stringify({ enabled: false, snap: 1, affine: 1, fog: 0, res: 240, tex: 128 }),
  JSON.stringify(hero.psx));
const psx = normalizeScenePreset({ ...base, psx: { enabled: 1, snap: 0.4, affine: 7, fog: -2, res: 160 } }).psx;
check('PS1 settings keep valid values and clamp the rest',
  psx.enabled === true && psx.snap === 0.4 && psx.affine === 1 && psx.fog === 0 && psx.res === 160, JSON.stringify(psx));
check('PS1 texture size kept, unknown falls back to 128',
  normalizeScenePreset({ ...base, psx: { tex: 0 } }).psx.tex === 0 && normalizeScenePreset({ ...base, psx: { tex: 100 } }).psx.tex === 128);
check('unknown PS1 line count falls back to 240', normalizeScenePreset({ ...base, psx: { res: 333 } }).psx.res === 240);

let threw = null;
try { normalizeScenePreset({ ...base, name: '   ' }); } catch (error) { threw = error.message; }
check('empty name is refused', /nome/.test(threw || ''), String(threw));
threw = null;
try { normalizeScenePreset({ ...base, view: { az: 'x', el: 1, dist: 1 } }); } catch (error) { threw = error.message; }
check('invalid camera is refused', /Câmera/.test(threw || ''), String(threw));

const list = addScenePreset([], hero);
check('add one preset', list.length === 1 && list[0].name === 'Hero');
const replaced = addScenePreset(list, { ...hero, name: ' hero ', light: 'neon' });
check('same name replaces in place', replaced.length === 1 && replaced[0].light === 'neon', JSON.stringify(replaced));
check('remove by case-insensitive name', removeScenePreset(replaced, 'HERO').length === 0);
check('remove missing name is a no-op', removeScenePreset(replaced, 'nope').length === 1);

let full = [];
for (let i = 0; i < SCENE_PRESET_LIMIT; i++) full = addScenePreset(full, { ...hero, name: `P${i}` });
check('limit reached', full.length === SCENE_PRESET_LIMIT, String(full.length));
threw = null;
try { addScenePreset(full, { ...hero, name: 'overflow' }); } catch (error) { threw = error.message; }
check('limit refuses new names', /Limite/.test(threw || ''), String(threw));
check('replacing at the limit still works', addScenePreset(full, { ...hero, name: 'P0', light: 'flat' }).length === SCENE_PRESET_LIMIT);

const errorCode = (fn) => {
  try { fn(); } catch (error) { return error.code; }
  return null;
};
check('invalid preset has a stable code', errorCode(() => normalizeScenePreset(null)) === 'PIXELMILL_SCENE_INVALID');
check('empty name has a stable code', errorCode(() => normalizeScenePreset({ ...base, name: '  ' })) === 'PIXELMILL_SCENE_NAME');
check('bad camera has a stable code', errorCode(() => normalizeScenePreset({ ...base, view: { az: 'x' } })) === 'PIXELMILL_SCENE_CAMERA');
const limitError = (() => { try { addScenePreset(full, { ...hero, name: 'overflow' }); } catch (error) { return error; } })();
check('limit error carries the limit', limitError?.code === 'PIXELMILL_SCENE_LIMIT' && limitError?.limit === SCENE_PRESET_LIMIT, JSON.stringify(limitError?.limit));

const parsed = parseScenePresets(JSON.stringify([base, { name: '' }, { name: 'Bad', view: {} }, { ...base, name: 'hero' }]));
check('parse skips broken and duplicate entries', parsed.length === 1 && parsed[0].name === 'Hero', JSON.stringify(parsed));
check('parse handles corrupt JSON', parseScenePresets('{nope').length === 0);
check('parse handles a non-array', parseScenePresets('{}').length === 0);

const memory = new Map();
const storage = { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => memory.set(k, v) };
check('saves presets', saveScenePresets([hero], storage) === true);
check('storage key is stable', memory.has(SCENE_PRESET_KEY));
check('loads presets back', loadScenePresets(storage).length === 1 && loadScenePresets(storage)[0].name === 'Hero');
check('load tolerates unavailable storage', loadScenePresets(null).length === 0);
check('save tolerates unavailable storage', saveScenePresets([hero], null) === false);
check('load tolerates invalid JSON in storage', loadScenePresets({ getItem: () => '{bad' }).length === 0);

if (failures.length) {
  console.error(`scene-presets: ${failures.length} check(s) failed`);
  for (const line of failures) console.error('  ' + line);
  process.exit(1);
}
console.log('scene-presets: validation, replacement, limits and storage verified');
