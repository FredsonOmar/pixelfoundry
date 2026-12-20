// Sheet geometry + atlas metadata: a padded sheet must be a grid of full-opacity
// cells separated by fully transparent gaps, and the atlas must describe exactly
// the opaque pixels. Also checks the three atlas dialects parse and stay inside
// the sheet.
//
//   node tools/test-atlas.mjs
import fs from 'node:fs';
import assert from 'node:assert/strict';
import * as atlasApi from '../js/atlas.js';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { decodePng, encodePng } from './png.mjs';
import {
  alphaBounds, ATLAS_FORMATS, atlasProblems, buildAtlas, packFrames, sheetLayout, suggestSheetColumns,
} from '../js/atlas.js';

const root = path.resolve(import.meta.dirname, '..');
const out = path.join(root, 'test', 'out', 'atlas');
fs.mkdirSync(out, { recursive: true });
const failures = [];
const check = (label, ok, detail = '') => {
  if (!ok) failures.push(`${label}${detail ? ` — ${detail}` : ''}`);
};

/* ---------------------------------------------------------- pure layout --- */

for (const [count, cap, expected] of [[1, 8, 1], [2, 8, 2], [6, 8, 3], [16, 8, 4], [20, 8, 5], [100, 8, 8], [100, 3, 3]]) {
  check(`suggest columns for ${count} frames`, suggestSheetColumns(count, cap) === expected,
    String(suggestSheetColumns(count, cap)));
}

const frames = [{ w: 16, h: 12 }, { w: 10, h: 12 }, { w: 16, h: 8 }];
const tags = atlasApi.parseAnimationRanges?.('Idle: 1-2\n\n Corrida: 3-3', 3);
assert.deepEqual(tags, [
  {name:'Idle', from:0, to:1, direction:'forward'},
  {name:'Corrida', from:2, to:2, direction:'forward'},
]);
assert.deepEqual(atlasApi.parseAnimationRanges('  ', 3), []);
for (const text of ['x: 1-4','x: 0-2','x: 3-2','x: 1-2\nx: 3-3',': 1-2','oops']) {
  assert.throws(() => atlasApi.parseAnimationRanges(text, 3), {code:'INVALID_ANIMATION_RANGE'});
}
for (const format of ATLAS_FORMATS) {
  const opts = {frames, layout:sheetLayout(frames), format, tag:'walk'};
  assert.deepEqual(buildAtlas({...opts, tags}).meta.frameTags, tags);
  const legacy = buildAtlas({...opts, tags:[]}).meta;
  assert.equal(format === 'json' ? legacy.tag : legacy.frameTags[0].name, 'walk');
}
const timed = frames.map((f,i) => ({...f, duration: [60,250,null][i]}));
for (const format of ATLAS_FORMATS) {
  const atlas = buildAtlas({ frames: timed, layout: sheetLayout(timed), fps: 10, format });
  const durations = Object.values(atlas.frames).map(f => f.duration);
  check(`${format} preserves timing`, durations.join() === '60,250,100', JSON.stringify(durations));
}
const fast = buildAtlas({frames, layout: sheetLayout(frames), fps: 240});
check('CLI keeps 240 fps', fast.frames[0].duration === 4);
for (const pad of [0, 2]) {
  const layout = sheetLayout(frames, 2, pad);
  check(`size pad=${pad}`, layout.size.w === 2 * (16 + pad) && layout.size.h === 2 * (12 + pad),
    JSON.stringify(layout.size));
  const seen = [];
  for (let i = 0; i < frames.length; i++) {
    const o = layout.origin(i);
    const rect = { x: o.x, y: o.y, w: 16 + pad, h: 12 + pad };
    for (const other of seen) {
      const overlap = rect.x < other.x + other.w && other.x < rect.x + rect.w
        && rect.y < other.y + other.h && other.y < rect.y + rect.h;
      check(`no overlap pad=${pad}`, !overlap, JSON.stringify([rect, other]));
    }
    seen.push(rect);
    check(`cell inside sheet pad=${pad}`,
      rect.x + rect.w <= layout.size.w && rect.y + rect.h <= layout.size.h);
  }
}

for (const format of ATLAS_FORMATS) {
  const layout = sheetLayout(frames, 2, 2);
  const atlas = buildAtlas({ frames, layout, image: 'x.png', format, scale: 1, fps: 12, tag: 'walk' });
  check(`atlas ${format} parses`, typeof atlas === 'object' && atlas !== null);
  check(`atlas ${format} mentions the image`, JSON.stringify(atlas.meta).includes('x.png'));
  check(`atlas ${format} has no geometry problems`, atlasProblems(atlas).length === 0,
    atlasProblems(atlas).join('; '));
}

// scale 3: every rect triples, and the sheet triples with it
{
  const layout = sheetLayout(frames, 2, 2);
  const atlas = buildAtlas({ frames, layout, image: 'x.png', format: 'texturepacker', scale: 3 });
  const f0 = atlas.frames[0].frame;
  check('scaled atlas rect', f0.w === frames[0].w * 3 && atlas.meta.size.w === layout.size.w * 3,
    JSON.stringify([f0, atlas.meta.size]));
}

// Source paths/extensions are removed, unsafe characters are normalized, and
// duplicate basenames remain distinct even in hash-based atlas formats.
{
  const namedFrames = [
    { w: 8, h: 8, name: 'sprites/walk_01.png' },
    { w: 8, h: 8, name: 'walk_01.jpg' },
    { w: 8, h: 8, name: 'folder/bad:<name>.png' },
  ];
  const layout = sheetLayout(namedFrames, 3, 0);
  const expected = ['walk_01', 'walk_01_2', 'bad__name_'];
  for (const format of ATLAS_FORMATS) {
    const atlas = buildAtlas({ frames: namedFrames, layout, format, uniqueNames: true });
    const actual = format === 'phaser'
      ? Object.keys(atlas.frames)
      : atlas.frames.map((entry) => format === 'texturepacker' ? entry.filename : entry.name);
    check(`atlas ${format} preserves unique safe source names`,
      actual.length === expected.length && actual.every((name, i) => name === expected[i]),
      JSON.stringify(actual));
  }
  const cliAtlas = buildAtlas({ frames: namedFrames, layout, format: 'phaser' });
  check('atlas default preserves caller-provided relative names',
    Object.keys(cliAtlas.frames).join('|') === namedFrames.map((frame) => frame.name).join('|'),
    JSON.stringify(Object.keys(cliAtlas.frames)));
}

/* ------------------------------------------------------ compact packing --- */

// A frame with transparent margins: the opaque 4×3 block starts at (2, 3).
const padded = (w, h, box) => {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = box.y; y < box.y + box.h; y++) {
    for (let x = box.x; x < box.x + box.w; x++) data[(y * w + x) * 4 + 3] = 255;
  }
  return { w, h, name: `padded_${w}x${h}`, data };
};

const b1 = padded(16, 16, { x: 2, y: 3, w: 4, h: 3 });
const b2 = padded(12, 20, { x: 1, y: 6, w: 8, h: 7 });
check('trim box exact', JSON.stringify(alphaBounds(b1)) === JSON.stringify({ x: 2, y: 3, w: 4, h: 3 }),
  JSON.stringify(alphaBounds(b1)));
check('trim box for a second sprite', JSON.stringify(alphaBounds(b2)) === JSON.stringify({ x: 1, y: 6, w: 8, h: 7 }),
  JSON.stringify(alphaBounds(b2)));
check('metadata-only frame stays whole', JSON.stringify(alphaBounds({ w: 9, h: 5 })) === JSON.stringify({ x: 0, y: 0, w: 9, h: 5 }));
const empty = { w: 8, h: 8, data: new Uint8ClampedArray(8 * 8 * 4) };
check('fully transparent frame gets a 1×1 slot', JSON.stringify(alphaBounds(empty)) === JSON.stringify({ x: 0, y: 0, w: 1, h: 1 }));

const compactFrames = [b1, b2, padded(6, 6, { x: 0, y: 0, w: 6, h: 6 })];
const packedLayout = packFrames(compactFrames, { padding: 2, maxWidth: 256 });
check('compact sheet within max width', packedLayout.size.w <= 256, String(packedLayout.size.w));
check('compact placement count', packedLayout.placed.length === compactFrames.length);
for (const placement of packedLayout.placed) {
  check('compact rect inside sheet', placement.x + placement.w <= packedLayout.size.w && placement.y + placement.h <= packedLayout.size.h,
    JSON.stringify([placement, packedLayout.size]));
  check('compact rect matches trim', placement.w === alphaBounds(compactFrames[placement.index]).w
    && placement.h === alphaBounds(compactFrames[placement.index]).h, JSON.stringify(placement));
}
const occupied = packedLayout.placed.map((p) => ({ x: p.x, y: p.y, w: p.w, h: p.h }));
for (let i = 0; i < occupied.length; i++) {
  for (let j = i + 1; j < occupied.length; j++) {
    const a = occupied[i];
    const b = occupied[j];
    const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    check('compact placements never overlap', !overlap, JSON.stringify([a, b]));
  }
}
check('compact packing is deterministic', JSON.stringify(packFrames(compactFrames, { padding: 2, maxWidth: 256 }).placed)
  === JSON.stringify(packedLayout.placed));
check('compact packing respects maxWidth', packFrames(compactFrames, { padding: 2, maxWidth: 64 }).size.w <= 64);
let oversize = null;
try { packFrames([padded(80, 8, { x: 0, y: 0, w: 80, h: 8 })], { padding: 2, maxWidth: 64 }); } catch (error) { oversize = error; }
check('oversize compact frame is refused', /não cabem/.test(oversize?.message || ''), String(oversize?.message));
check('oversize compact frame carries its geometry',
  oversize?.code === 'PIXELMILL_ATLAS_FRAME_WIDTH' && oversize?.entryName === 'padded_80x8'
    && oversize?.width === 80 && oversize?.limit === 64 && oversize?.pad === 2,
  JSON.stringify(oversize && { code: oversize.code, entryName: oversize.entryName, width: oversize.width, limit: oversize.limit, pad: oversize.pad }));

for (const format of ATLAS_FORMATS) {
  const atlas = buildAtlas({ frames: compactFrames, layout: packedLayout, format, scale: 2, uniqueNames: true });
  check(`compact atlas ${format} geometry`, atlasProblems(atlas).length === 0, atlasProblems(atlas).join('; '));
  const entries = format === 'phaser'
    ? Object.values(atlas.frames)
    : atlas.frames;
  const first = format === 'phaser'
    ? atlas.frames[b1.name]
    : entries.find((entry) => (entry.filename || entry.name) === b1.name);
  const frame = first.frame;
  check(`compact atlas ${format} scales rect`, frame.w === 8 && frame.h === 6, JSON.stringify(frame));
  check(`compact atlas ${format} source size`, first.sourceSize.w === 32 && first.sourceSize.h === 32, JSON.stringify(first.sourceSize));
  check(`compact atlas ${format} offset`, first.spriteSourceSize.x === 4 && first.spriteSourceSize.y === 6 && first.trimmed === true,
    JSON.stringify(first.spriteSourceSize));
  check(`compact atlas ${format} flags packed`, atlas.meta.packed === true && atlas.meta.padding === 2);
}

/* ------------------------------------------------- CLI end to end with pad --- */

// four 4×4 opaque white frames: the sheet must be a clean grid of 4×4 blocks
const tile = { w: 4, h: 4, data: new Uint8ClampedArray(4 * 4 * 4).fill(255) };
const tilePath = path.join(out, 'tile.png');
fs.writeFileSync(tilePath, encodePng(tile));

const pad = 2;
const cols = 2;
const sheetPath = path.join(out, 'sheet.png');
const report = JSON.parse(execFileSync(process.execPath, [
  path.join(root, 'cli.mjs'),
  tilePath, tilePath, tilePath, tilePath,
  '--size', '4', '--palette', 'mono-ink', '--dither', 'none', '--scale', 'box',
  '--out-dir', path.join(out, 'frames'),
  '--sheet', String(cols), '--sheet-out', sheetPath,
  '--pad', String(pad), '--atlas', 'phaser', '--atlas-tag', 'test', '--fps', '15',
  '--quiet', '--json',
], { cwd: root, encoding: 'utf8' }));

check('cli reports the atlas', Boolean(report.atlas) && report.atlasFormat === 'phaser', JSON.stringify(report));
const sheet = decodePng(fs.readFileSync(sheetPath));
const step = tile.w + pad;
check('padded sheet size', report.sheetSize[0] === cols * step && report.sheetSize[1] === 2 * step,
  JSON.stringify(report.sheetSize));

const alphaAt = (img, x, y) => img.data[(y * img.w + x) * 4 + 3];
for (let row = 0; row < 2; row++) {
  for (let col = 0; col < cols; col++) {
    // the sprite block is opaque...
    const x = col * step + Math.floor((step - tile.w) / 2);
    const y = row * step + Math.floor((step - tile.h) / 2);
    check(`cell opaque ${col},${row}`, alphaAt(sheet, x, y) === 255 && alphaAt(sheet, x + 3, y + 3) === 255);
    // ...and the gap right of it is not
    if (col + 1 < cols) check(`gap transparent ${col},${row}`, alphaAt(sheet, x + tile.w, y) === 0);
  }
}

const atlas = JSON.parse(fs.readFileSync(report.atlas, 'utf8'));
const rects = Object.values(atlas.frames).map((f) => f.frame);
check('atlas rect count', rects.length === 4, String(rects.length));
check('atlas rects are the opaque blocks', rects.every((r) => r.w === 4 && r.h === 4 && r.x % step === 1 && r.y % step === 1),
  JSON.stringify(rects));
check('atlas tag', atlas.meta.frameTags[0]?.name === 'test', JSON.stringify(atlas.meta.frameTags));
check('atlas fps', atlas.meta.fps === 15, String(atlas.meta.fps));

/* ------------------------------------------------ CLI compact sheet end to end --- */

{
  const compactPath = path.join(out, 'compact.png');
  const compactReport = JSON.parse(execFileSync(process.execPath, [
    path.join(root, 'cli.mjs'),
    tilePath, tilePath, tilePath, tilePath,
    '--size', '4', '--upscale', '6', '--palette', 'mono-ink', '--dither', 'none', '--scale', 'box',
    '--out-dir', path.join(out, 'frames-compact'),
    '--sheet', '2', '--sheet-out', compactPath,
    '--pack-compact', '--max-width', '64',
    '--pad', String(pad), '--atlas', 'texturepacker', '--fps', '12',
    '--quiet', '--json',
  ], { cwd: root, encoding: 'utf8' }));
  check('cli compact sheet size', compactReport.sheetSize[0] === 54 && compactReport.sheetSize[1] === 54,
    JSON.stringify(compactReport.sheetSize));
  const compactSheet = decodePng(fs.readFileSync(compactPath));
  for (const [x, y] of [[2, 2], [28, 2], [2, 28], [28, 28]]) {
    check(`cli compact block at ${x},${y}`, alphaAt(compactSheet, x, y) === 255 && alphaAt(compactSheet, x + 23, y + 23) === 255);
    check(`cli compact gap before ${x},${y}`, alphaAt(compactSheet, x - 1, y) === 0);
  }
  const compactAtlas = JSON.parse(fs.readFileSync(compactReport.atlas, 'utf8'));
  check('cli compact atlas packed flag', compactAtlas.meta.packed === true, JSON.stringify(compactAtlas.meta.packed));
  const compactRects = compactAtlas.frames.map((entry) => entry.frame);
  check('cli compact atlas rects', JSON.stringify(compactRects) === JSON.stringify([
    { x: 2, y: 2, w: 24, h: 24 }, { x: 28, y: 2, w: 24, h: 24 },
    { x: 2, y: 28, w: 24, h: 24 }, { x: 28, y: 28, w: 24, h: 24 },
  ]), JSON.stringify(compactRects));
  check('cli compact atlas keeps source size', compactAtlas.frames.every((entry) => entry.sourceSize.w === 24
    && entry.spriteSourceSize.w === 24 && entry.trimmed === false), JSON.stringify(compactAtlas.frames[0]));
}

if (failures.length) {
  console.error(`atlas: ${failures.length} check(s) failed`);
  for (const line of failures) console.error('  ' + line);
  process.exit(1);
}
console.log('atlas: padded sheets and all three atlas formats verified');
