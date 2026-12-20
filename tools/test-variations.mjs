// Variation planner: fixed-palette styles keep their colours, auto styles expand
// across counts, the scale axis multiplies, and the cap stops runaway batches.
import { planVariations, VARIATION_LIMIT, variationFileName, variationManifest } from '../js/variations.js';

const failures = [];
import assert from 'node:assert/strict';
import * as variations from '../js/variations.js';
const gallery = planVariations({styleIds:['nes'], counts:[8,16], scales:[1,4]});
const groups = variations.previewGroups?.(gallery);
assert.equal(groups?.length, 2);
assert.deepEqual(groups.map(g => [g.variant.count, ...g.scales]), [[8,1,4],[16,1,4]]);
assert.equal(gallery.length, 4);
const check = (label, ok, detail = '') => { if (!ok) failures.push(`${label}${detail ? ` — ${detail}` : ''}`); };

const auto = planVariations({ styleIds: ['nes', 'snes'], counts: [4, 8], scales: [1, 4] });
check('auto styles expand counts and scales', auto.length === 8, String(auto.length));
check('variant settings target style size', auto.every((variant) => variant.settings.targetPx === (variant.styleId === 'nes' ? 48 : 64)));
check('variant settings carry the chosen count', auto.every((variant) => [4, 8].includes(variant.settings.palette.count)));
check('labels are unique', new Set(auto.map((variant) => variant.label)).size === auto.length);
check('files are unique', new Set(auto.map(variationFileName)).size === auto.length);
check('file names encode style, count and scale', variationFileName(auto[0]) === 'nes_4c_1x.png', variationFileName(auto[0]));

const mixed = planVariations({ styleIds: ['pico', 'nes'], counts: [4, 8], scales: [2] });
check('fixed palette contributes one entry per scale', mixed.filter((variant) => variant.styleId === 'pico').length === 1,
  JSON.stringify(mixed.map((v) => v.id)));
const pico = mixed.find((variant) => variant.styleId === 'pico');
check('fixed palette stays fixed', pico.count === null && pico.settings.palette.mode === 'preset' && pico.settings.palette.id === 'pico8',
  JSON.stringify(pico.settings.palette));
check('auto style still expands beside a fixed one', mixed.filter((variant) => variant.styleId === 'nes').length === 2);

const deduped = planVariations({ styleIds: ['nes', 'nes'], counts: [4, 4, 8], scales: [1, 1] });
check('duplicate axes are deduped', deduped.length === 2, String(deduped.length));
check('unknown styles are ignored', planVariations({ styleIds: ['nope', 'nes'], counts: [8], scales: [1] }).length === 1);

for (const [label, args, code] of [
  ['no styles', { styleIds: [], counts: [8], scales: [1] }, 'PIXELMILL_VARIATIONS_STYLE'],
  ['no counts', { styleIds: ['nes'], counts: [], scales: [1] }, 'PIXELMILL_VARIATIONS_COUNT'],
  ['no scales', { styleIds: ['nes'], counts: [8], scales: [] }, 'PIXELMILL_VARIATIONS_SCALE'],
  ['unknown only', { styleIds: ['nope'], counts: [8], scales: [1] }, 'PIXELMILL_VARIATIONS_STYLE'],
]) {
  let error = null;
  try { planVariations(args); } catch (caught) { error = caught; }
  check(`${label} is refused`, Boolean(error), String(error?.message || ''));
  check(`${label} carries a stable code`, error?.code === code, String(error?.code));
}

let over = null;
try { planVariations({ styleIds: ['nes', 'snes', 'arcade', 'riso'], counts: [4, 8, 16, 32], scales: [1, 2, 4] }); } catch (error) { over = error; }
check('plan over the limit is refused', new RegExp(String(VARIATION_LIMIT)).test(over?.message || ''), String(over?.message));
check('over-limit error carries its limit', over?.code === 'PIXELMILL_VARIATIONS_LIMIT' && over?.limit === VARIATION_LIMIT, JSON.stringify(over && { code: over.code, limit: over.limit }));

const manifest = variationManifest(auto, { source: 'hero.png', fps: 12, created: new Date('2024-01-02T03:04:05Z') });
check('manifest format and count', manifest.format === 'pixelmill-variations' && manifest.count === auto.length);
check('manifest lists one file per variant', manifest.variants.length === auto.length && manifest.variants[0].file === variationFileName(auto[0]));
check('manifest records style settings', manifest.variants.every((entry) => entry.palette && entry.dither && entry.targetPx > 0));
check('manifest date is ISO', manifest.created === '2024-01-02T03:04:05.000Z', manifest.created);

if (failures.length) {
  console.error(`variations: ${failures.length} check(s) failed`);
  for (const line of failures) console.error('  ' + line);
  process.exit(1);
}
console.log('variations: style/count/scale planning, limits and manifest verified');
