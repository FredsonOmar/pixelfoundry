import assert from 'node:assert/strict';
import {
  assertProjectPixels, buildProjectDocument, MAX_PROJECT_BYTES, MAX_PROJECT_FRAMES, MAX_PROJECT_PIXELS,
  parseProject, PROJECT_FORMAT, PROJECT_VERSION, projectPixels,
} from '../js/project.js';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const settings = { targetPx: 64, palette: { mode: 'auto', count: 16 } };
const base = { settings, fps: 24, loop: false, index: 1, frames: [
  { name: ' walk 01 ', duration: null, png: PNG },
  { name: '', duration: 250, png: PNG },
] };

const doc = buildProjectDocument(base);
assert.equal(doc.format, PROJECT_FORMAT);
assert.equal(doc.version, PROJECT_VERSION);
assert.equal(doc.frames[0].name, 'walk 01');
assert.equal(doc.frames[1].name, 'frame');
assert.equal(doc.frames[1].duration, 250);
assert.equal(doc.index, 1);
assert.equal(doc.loop, false);
assert.equal(doc.fps, 24);

// Projects saved before the rename keep opening after the format marker changed.
const legacy = parseProject(JSON.stringify({ ...doc, format: 'pixelmill-project' }));
assert.equal(legacy.frames.length, 2);
assert.equal(legacy.frames[1].duration, 250);

const parsed = parseProject(JSON.stringify(doc));
assert.equal(parsed.frames.length, 2);
assert.equal(parsed.frames[0].name, 'walk 01');
assert.equal(parsed.frames[1].duration, 250);
assert.equal(parsed.fps, 24);
assert.equal(parsed.index, 1);
assert.equal(parsed.loop, false);
assert.deepEqual(parsed.settings.palette, { mode: 'auto', count: 16 });

// index and fps are clamped instead of trusted
const clamped = parseProject(JSON.stringify({ ...doc, index: 99, fps: 999 }));
assert.equal(clamped.index, 1);
assert.equal(clamped.fps, 60);

const rejects = [
  ['not json', 'JSON'],
  [JSON.stringify({ ...doc, format: 'other' }), 'não é um projeto'],
  [JSON.stringify({ ...doc, version: 99 }), 'versão mais nova'],
  [JSON.stringify({ ...doc, frames: [] }), 'sem frames'],
  [JSON.stringify({ ...doc, settings: null }), 'ajustes'],
  [JSON.stringify({ ...doc, frames: [{ name: 'x', png: 'not-base64!' }] }), 'corrompida'],
  [JSON.stringify({ ...doc, frames: [{ name: 'x', png: Buffer.from('nope').toString('base64') }] }), 'não são um PNG'],
];
for (const [text, message] of rejects) {
  assert.throws(() => parseProject(text), (error) => {
    assert.ok(error.message.includes(message), `${error.message} should mention ${message}`);
    return true;
  });
}

assert.throws(() => buildProjectDocument({ frames: [] }), /vazio/);
assert.throws(() => buildProjectDocument({ frames: new Array(MAX_PROJECT_FRAMES + 1).fill({ png: PNG }) }), /limite/);

// Validation failures carry stable codes so the UI can localize them.
const capture = (fn) => {
  try { fn(); } catch (error) { return error; }
  throw new Error('expected a project validation error');
};
assert.equal(capture(() => buildProjectDocument({ frames: [] })).code, 'PIXELMILL_PROJECT_EMPTY');
const tooMany = capture(() => buildProjectDocument({ frames: new Array(MAX_PROJECT_FRAMES + 1).fill({ png: PNG }) }));
assert.equal(tooMany.code, 'PIXELMILL_PROJECT_FRAME_LIMIT');
assert.equal(tooMany.count, MAX_PROJECT_FRAMES + 1);
assert.equal(tooMany.limit, MAX_PROJECT_FRAMES);
const tooLarge = capture(() => buildProjectDocument({
  frames: [{ png: 'A'.repeat(MAX_PROJECT_BYTES + 1) }],
}));
assert.equal(tooLarge.code, 'PIXELMILL_PROJECT_TOO_LARGE');
assert.equal(capture(() => parseProject('not json')).code, 'PIXELMILL_PROJECT_JSON');
assert.equal(capture(() => parseProject('null')).code, 'PIXELMILL_PROJECT_INVALID');
assert.equal(capture(() => parseProject(JSON.stringify({ ...doc, format: 'other' }))).code, 'PIXELMILL_PROJECT_FORMAT');
assert.equal(capture(() => parseProject(JSON.stringify({ ...doc, version: 0 }))).code, 'PIXELMILL_PROJECT_VERSION');
const newer = capture(() => parseProject(JSON.stringify({ ...doc, version: 99 })));
assert.equal(newer.code, 'PIXELMILL_PROJECT_NEWER');
assert.equal(newer.version, 99);
assert.equal(newer.current, PROJECT_VERSION);
assert.equal(capture(() => parseProject(JSON.stringify({ ...doc, settings: null }))).code, 'PIXELMILL_PROJECT_SETTINGS');
assert.equal(capture(() => parseProject(JSON.stringify({ ...doc, frames: [] }))).code, 'PIXELMILL_PROJECT_NO_FRAMES');
assert.equal(capture(() => parseProject(JSON.stringify({ ...doc, frames: [null] }))).code, 'PIXELMILL_PROJECT_FRAME');
const badImage = capture(() => parseProject(JSON.stringify({ ...doc, frames: [{ name: 'x', png: 'not-base64!' }] })));
assert.equal(badImage.code, 'PIXELMILL_PROJECT_IMAGE');
assert.equal(badImage.n, 1);
assert.equal(capture(() => parseProject(JSON.stringify({ ...doc, frames: [{ name: 'x', png: Buffer.from('nope').toString('base64') }] }))).code, 'PIXELMILL_PROJECT_PNG');

// A tiny PNG header can advertise a huge bitmap. Reject it from the header,
// before the browser is asked to decode and allocate it.
const hugePng = Buffer.from(PNG, 'base64');
hugePng.writeUInt32BE(10_000, 16);
hugePng.writeUInt32BE(10_000, 20);
const huge = capture(() => parseProject(JSON.stringify({
  ...doc,
  frames: [{ name: 'bomb', png: hugePng.toString('base64') }],
})));
assert.equal(huge.code, 'PIXELMILL_PROJECT_PIXELS');
assert.equal(huge.limit, MAX_PROJECT_PIXELS);

// The decoded-canvas budget is checked before a batch is encoded or reopened.
assert.equal(projectPixels([{ w: 4, h: 5 }, { w: 2, h: 3 }]), 26);
assert.equal(assertProjectPixels([{ w: 8000, h: 8000 }]), MAX_PROJECT_PIXELS);
const tooManyPixels = capture(() => assertProjectPixels([{ w: 8000, h: 8000 }, { w: 8000, h: 8000 }]));
assert.equal(tooManyPixels.code, 'PIXELMILL_PROJECT_PIXELS');
assert.equal(tooManyPixels.pixels, MAX_PROJECT_PIXELS * 2);
assert.equal(tooManyPixels.limit, MAX_PROJECT_PIXELS);

console.log('project: build/parse round-trip, clamping, PNG signature/header budget, error codes and rejection paths verified');
