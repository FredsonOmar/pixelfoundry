// Folder mode: `--batch` must walk subfolders, keep the tree in the output, order
// frames naturally (view_9 before view_10) and skip everything that is not an image.
//
//   node tools/test-batch.mjs
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { decodePng, encodePng } from './png.mjs';

const root = path.resolve(import.meta.dirname, '..');
const work = path.join(root, 'test', 'out', 'batch');
fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(path.join(work, 'renders', 'turntable'), { recursive: true });
fs.mkdirSync(path.join(work, 'renders', 'clips'), { recursive: true });

const failures = [];
const check = (label, ok, detail = '') => {
  if (!ok) failures.push(`${label}${detail ? ` — ${detail}` : ''}`);
};

// one flat colour per frame, so the order is provable from the sheet pixels
function plate(name, rgb) {
  const data = new Uint8ClampedArray(8 * 8 * 4);
  for (let i = 0; i < 8 * 8; i++) {
    data[i * 4] = rgb[0];
    data[i * 4 + 1] = rgb[1];
    data[i * 4 + 2] = rgb[2];
    data[i * 4 + 3] = 255;
  }
  fs.writeFileSync(name, encodePng({ w: 8, h: 8, data }));
}

const colours = {
  'turntable/view_1.png': [220, 30, 30],
  'turntable/view_2.png': [30, 200, 30],
  'turntable/view_9.png': [30, 30, 220],
  'turntable/view_10.png': [220, 200, 30],
  'clips/frame.png': [30, 200, 200],
};
for (const [rel, rgb] of Object.entries(colours)) plate(path.join(work, 'renders', rel), rgb);
fs.writeFileSync(path.join(work, 'renders', 'notes.txt'), 'not an image');

function run(args) {
  return JSON.parse(execFileSync(process.execPath, [path.join(root, 'cli.mjs'), ...args], {
    cwd: root,
    encoding: 'utf8',
  }));
}

/* ---------------------------------------------------------- tree + order */

const out = path.join(work, 'sprites');
const report = run(['--batch', path.join(work, 'renders'), '--out-dir', out, '--palette', 'pico8', '--dither', 'none', '--size', '8', '--quiet', '--json']);

check('frame count', report.items.length === 5, String(report.items.length));
check('batch path reported', report.batch && report.batch.endsWith('renders'), String(report.batch));
for (const rel of Object.keys(colours)) {
  const target = path.join(out, rel);
  check(`output keeps the tree: ${rel}`, fs.existsSync(target), target);
}
check('non-image skipped', !fs.existsSync(path.join(out, 'notes.txt')));
function findTemps(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    return entry.isDirectory() ? findTemps(file) : entry.name.endsWith('.tmp') ? [file] : [];
  });
}
check('atomic batch output leaves no temporary files', findTemps(out).length === 0, findTemps(out).join(','));

const order = report.items.map((item) => item.name);
check('natural order inside a folder',
  order.indexOf('view_9.png') < order.indexOf('view_10.png'),
  order.join(' < '));

/* ------------------------------------------------------------- sheet order */

// the sheet is laid out in the same order, so the first cell is view_1's colour
const sheet = path.join(work, 'sheet.png');
const sheetReport = run([
  '--batch', path.join(work, 'renders', 'turntable'), '--out-dir', path.join(work, 'sheet-out'),
  '--palette', 'pico8', '--dither', 'none', '--size', '8', '--sheet', '4', '--sheet-out', sheet,
  '--quiet', '--json',
]);
check('sheet built', sheetReport.sheetSize?.[0] === 32, JSON.stringify(sheetReport.sheetSize));
check('atomic sheet output leaves no temporary files', findTemps(path.join(work, 'sheet-out')).length === 0, findTemps(path.join(work, 'sheet-out')).join(','));
const img = decodePng(fs.readFileSync(sheet));
const cell = (index) => {
  const x = index * 8 + 4;
  const o = (4 * img.w + x) * 4;
  return [img.data[o], img.data[o + 1], img.data[o + 2]];
};
// the palette quantises, so compare against what one file produces on its own
const quantised = {};
for (const rel of ['view_1.png', 'view_2.png', 'view_9.png', 'view_10.png']) {
  const single = path.join(work, `single-${rel}`);
  run([path.join(work, 'renders', 'turntable', rel), single, '--palette', 'pico8', '--dither', 'none', '--size', '8', '--quiet', '--json']);
  const pixel = decodePng(fs.readFileSync(single));
  quantised[rel] = [pixel.data[0], pixel.data[1], pixel.data[2]];
}
const order4 = ['view_1.png', 'view_2.png', 'view_9.png', 'view_10.png'];
order4.forEach((rel, index) => {
  const got = cell(index);
  check(`cell ${index} is ${rel}`, got.join(',') === quantised[rel].join(','), `${got.join(',')} vs ${quantised[rel].join(',')}`);
});
check('sheet order follows natural sort',
  new Set(order4.map((rel) => quantised[rel].join(','))).size === 4, 'duplicate colours would hide a swap');

/* ------------------------------------------------------------- flat + ext */

const flat = path.join(work, 'flat');
const flatReport = run(['--batch', path.join(work, 'renders'), '--out-dir', flat, '--flat', '--palette', 'pico8', '--size', '8', '--quiet', '--json']);
check('--flat has no subfolders', fs.readdirSync(flat).every((name) => name.endsWith('.png')),
  fs.readdirSync(flat).join(','));
check('--flat keeps every frame', flatReport.items.length === 5, String(flatReport.items.length));

// Same-stem formats must not silently overwrite each other in PNG output.
const collisionInput = path.join(work, 'collisions');
const collisionOut = path.join(work, 'collision-out');
fs.mkdirSync(collisionInput, { recursive: true });
fs.writeFileSync(path.join(collisionInput, 'idle.png'), encodePng({ w: 1, h: 1, data: new Uint8ClampedArray([255, 0, 0, 255]) }));
fs.writeFileSync(path.join(collisionInput, 'idle.jpg'), encodePng({ w: 1, h: 1, data: new Uint8ClampedArray([0, 0, 255, 255]) }));
let collisionCode = null;
let collisionOutput = '';
try {
  execFileSync(process.execPath, [path.join(root, 'cli.mjs'), '--batch', collisionInput, '--out-dir', collisionOut, '--json'], {
    cwd: root, encoding: 'utf8', stdio: 'pipe',
  });
} catch (error) {
  collisionCode = error.status;
  collisionOutput = error.stdout || '';
}
let collisionReport = {};
try { collisionReport = JSON.parse(collisionOutput); } catch {}
check('same-stem formats fail rather than overwrite', collisionCode === 2 && collisionReport.error?.includes('filename collision'), JSON.stringify({ collisionCode, collisionReport }));
check('collision is detected before any output is written', !fs.existsSync(collisionOut), String(fs.existsSync(collisionOut)));

// --ext narrows the walk: asking for jpg in a folder of pngs is an error, not a silence
let extCode = null;
try {
  execFileSync(process.execPath, [path.join(root, 'cli.mjs'), '--batch', path.join(work, 'renders'),
    '--out-dir', path.join(work, 'ext'), '--ext', 'jpg', '--json'], { cwd: root, encoding: 'utf8', stdio: 'pipe' });
} catch (error) {
  extCode = error.status;
}
check('--ext with no matches exits 2', extCode === 2, String(extCode));

/* --------------------------------------------------------------- failures */

let code = null;
try {
  execFileSync(process.execPath, [path.join(root, 'cli.mjs'), '--batch', path.join(work, 'missing'), '--json'], { cwd: root, encoding: 'utf8', stdio: 'pipe' });
} catch (error) {
  code = error.status;
}
check('missing folder exits 2', code === 2, String(code));

if (failures.length) {
  console.error(`batch: ${failures.length} check(s) failed`);
  for (const line of failures) console.error('  ' + line);
  process.exit(1);
}
console.log('batch: folder walk, tree-preserving output, natural order and sheet order verified');
