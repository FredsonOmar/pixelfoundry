// The app prints a command line under "Command line…". If that command does not
// reproduce the preview, it is worse than no button at all — so this test renders
// every style twice: once through the pipeline in-process (what the canvas shows)
// and once through the CLI using the *printed* arguments, then compares pixels.
//
//   node tools/test-cli-parity.mjs
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { decodePng, encodePng } from './png.mjs';
import { commandLineText, convertFrame, makeSettings, PRESETS } from '../js/pipeline.js';
import { STYLES } from '../js/styles.js';

const root = path.resolve(import.meta.dirname, '..');
const fixture = path.join(root, 'test', 'fixtures', 'portrait.png');
const tmp = path.join(root, 'test', 'out', 'parity');
fs.mkdirSync(tmp, { recursive: true });

const source = decodePng(fs.readFileSync(fixture));

/** Split the printed command into argv, honouring 'single' and "double" quotes. */
function argv(text) {
  const out = [];
  let word = '';
  let quote = null;
  for (const ch of text.trim()) {
    if (quote) {
      if (ch === quote) quote = null;
      else word += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (word) out.push(word);
      word = '';
    } else {
      word += ch;
    }
  }
  if (word) out.push(word);
  return out;
}

function same(a, b) {
  if (a.w !== b.w || a.h !== b.h) return { same: false, why: `size ${a.w}x${a.h} vs ${b.w}x${b.h}` };
  let diff = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    if (Math.abs(a.data[i] - b.data[i]) > 2 ||
        Math.abs(a.data[i + 1] - b.data[i + 1]) > 2 ||
        Math.abs(a.data[i + 2] - b.data[i + 2]) > 2 ||
        Math.abs(a.data[i + 3] - b.data[i + 3]) > 2) diff++;
  }
  return { same: diff === 0, why: `${diff} px differ`, diff };
}

// Styles, the toolbar presets, and settings no preset reaches: each flag the
// printed command can carry must survive the trip.
const cases = [
  ...STYLES.map((style) => ({ id: style.id, settings: style.settings })),
  ...PRESETS.map((preset) => ({ id: `preset-${preset.id}`, settings: preset.settings })),
  { id: 'quick-key-tuned', settings: { bg: { enabled: true, mode: 'quick', tolerance: 0.2, edge: 1, softness: 0.6 } } },
  { id: 'soft-alpha', settings: { bg: { enabled: true, mode: 'quick' }, cleanup: { hardAlpha: false } } },
  { id: 'fs-no-serpentine', settings: { dither: { method: 'fs', serpentine: false } } },
  { id: 'expand-outline', settings: { bg: { enabled: true, mode: 'quick' }, filters: { outline: 2 } } },
  { id: 'contrast-scale', settings: { scaleMethod: 'contrast', palette: { mode: 'auto', count: 12 } } },
];

const failures = [];
for (const { id, settings: overrides } of cases) {
  const settings = makeSettings(overrides);
  const style = { id };
  // A single frame gets no shared palette: that is what both the app and the CLI
  // do, so the printed command has exactly the same inputs as the preview.
  const preview = convertFrame(source, settings, null);

  const inPath = path.join(tmp, 'in.png');
  const outPath = path.join(tmp, `${style.id}.png`);
  fs.writeFileSync(inPath, encodePng(source));

  const printed = commandLineText(settings, inPath, outPath);
  const args = argv(printed).slice(2);            // drop "node cli.mjs"
  let cli;
  try {
    execFileSync(process.execPath, [path.join(root, 'cli.mjs'), ...args], { cwd: root, stdio: 'pipe' });
    cli = decodePng(fs.readFileSync(outPath));
  } catch (error) {
    failures.push(`${style.id}: cli failed (${String(error.stderr || error.message).trim().split('\n').pop()})`);
    continue;
  }

  const verdict = same(preview, cli);
  if (!verdict.same) {
    failures.push(`${style.id}: ${verdict.why}`);
    // keep the two frames side by side for eyeballing
    const sheet = { w: preview.w * 2 + 4, h: preview.h, data: new Uint8ClampedArray((preview.w * 2 + 4) * preview.h * 4) };
    for (let y = 0; y < preview.h; y++) {
      for (let x = 0; x < preview.w; x++) {
        for (const [img, ox] of [[preview, 0], [cli, preview.w + 4]]) {
          const s = (y * preview.w + x) * 4;
          const d = (y * sheet.w + x + ox) * 4;
          for (let c = 0; c < 4; c++) sheet.data[d + c] = img.data[s + c];
        }
      }
    }
    fs.writeFileSync(path.join(tmp, `${style.id}-diff.png`), encodePng(sheet));
  }
}

if (failures.length) {
  console.error(`cli parity: ${failures.length}/${cases.length} cases disagree with the printed command`);
  for (const line of failures) console.error('  ' + line);
  process.exit(1);
}
console.log(`cli parity: all ${cases.length} cases (${STYLES.length} styles, ${PRESETS.length} presets) round-trip through the printed command`);
