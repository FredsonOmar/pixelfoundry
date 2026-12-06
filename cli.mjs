#!/usr/bin/env node
// PixelFoundry CLI — the same pipeline as the app, for scripts and build steps.
//
//   node cli.mjs in.png out.png --size 128 --palette auto --colors 16 --dither fs
//   node cli.mjs frames/*.png --out-dir out --sheet 8 --json
//   node cli.mjs frames/*.png --out-dir out --settings pixelfoundry-settings.json
//
import fs from 'node:fs';
import path from 'node:path';
import { encodePng } from './tools/png.mjs';
import { decodeImage, imageFormat, DECODED_FORMATS } from './tools/image.mjs';
import { PRESETS, convertFrame, makeSettings, paletteForFrames } from './js/pipeline.js';
import { ATLAS_FORMATS, buildAtlas, packFrames, sheetLayout } from './js/atlas.js';
import { STYLES, styleById } from './js/styles.js';
import { upscaleNearest } from './js/scale.js';
import { PALETTES, parsePaletteText } from './js/palettes.js';
import { watchDirectory, watchFileSignature } from './tools/watch.mjs';
import { writeFileAtomicSync } from './tools/atomic-file.mjs';
import {
  AUDIO_PRESETS, audioPresetById, decodeWav, encodeWav, normalizeAudioSettings, processAudio,
} from './js/audio.js';

const USAGE = `PixelFoundry CLI

Usage:
  node cli.mjs <input...> <output.png>      convert one image
  node cli.mjs <input...> --out-dir <dir>   convert several images
  node cli.mjs --settings file.json ...     load settings written by the app

Options:
  --size <px>          target long edge in pixels (default 128)
  --scale <method>     nearest | box | kcentroid | contrast | pixelart
  --palette <name>     auto | rgb15 | <preset id>   (see --list-palettes)
                       rgb15 = 15-bit direct colour, as 32-bit consoles drew
  --colors <n>         palette size for --palette auto (default 16)
  --palette-file <f>   .hex / .gpl palette
  --dither <method>    none | bayer2 | bayer4 | bayer8 | bluenoise | noise | psx | fs |
                       fs_lite | atkinson | jarvis | stucki | burkes | sierra3 | sierra_lite
  --strength <0..1>    dither strength (default 1)
  --dither-space <s>   srgb | linear
  --hue-keep <0..1>    prefer hue over luminance when matching (material detection)
  --keep-thin <0..1>   preserve thin lines before the downscale
  --work-scale <n>     supersample factor for filters (default 4)
  --bg-key <mode>      quick | color | off
  --bg-color <hex>     colour for --bg-key color
  --bg-tolerance <n>   key tolerance (default 0.1)
  --bg-edge <n>        shrink (+) or grow (-) the cutout by n pixels
  --bg-softness <0..1> feather of the cut edge (default 0.35)
  --no-serpentine      scan every row left to right in error diffusion
  --expand-outline <n> grow the opaque area by n pixels before the downscale
  --outline <hex>      draw a 1px outline in this colour
  --outline-inside     put the outline inside the silhouette
  --no-outline
  --outline-color <hex>
  --clean-strays <n>   remove stray pixel passes (default 0)
  --no-hard-alpha      keep soft alpha
  --trim               trim transparent borders
  --upscale <n>        export at n× (nearest neighbour)
  --style <id>         apply a pixel-art style (see --list-styles)
  --preset <id>        apply an app preset before other flags (see --list-presets)
  --settings <file>    JSON settings (as produced by the app)
  --median <n>         median filter radius before the downscale (0-4)
  --kuwahara <n>       kuwahara filter radius before the downscale (0-4)
  --bilateral <n>      bilateral filter radius (0-4)
  --blur <n>           blur radius (0-6)
  --sharpen <f>        sharpen amount (0-1)
  --edges <f>          edge-line amount (0-1)

  style passes (what the named styles are made of):
  --saturate <f>       chroma multiplier (1 = unchanged, 0 = greyscale)
  --posterize <n>      flatten shading into n bands (2-8)
  --posterize-bias <f> shift the band thresholds (+ = brighter)
  --hatch <f>          diagonal hatching strength (0-1)
  --hatch-period <n>   hatching spacing in px (2-6)
  --halftone <n>       rotated dot screen cell size in px (0 = off)
  --halftone-angle <a> dot screen angle in degrees
  --hatch-contour      engrave along the form instead of a fixed diagonal
  --halftone-bleach <f> how much the field between dots lightens (0-1)
  --inklines <f>       keep only Sobel edges above this threshold (0 = off)
  --scanlines <f>      CRT scanline strength (0-1)
  --tonemap <hex,...>  map luminance onto 2-4 inks, e.g. 1b1b3a,ff4f6e
  --drop-shadow <dx>X<dy>  offset a silhouette behind the sprite, e.g. 2x2
  --drop-shadow-strength <f>  shadow opacity (0-1)
  --drop-shadow-color <hex>   shadow ink
  --batch <dir>        convert every image under a folder (recursive, naturally sorted)
  --ext <list>         extensions for --batch (default: png,jpg,jpeg,bmp — what the CLI decodes)
  --flat               with --batch, write every output into one folder by base name
  --watch              with --batch, re-convert images when they change (Ctrl+C to stop)
  --watch-delay <ms>   debounce filesystem events (default 400)
  --watch-stable <ms>  wait for file size/time to settle (default 200)
  --watch-jobs <n>     parallel stability checks (default 16, max 128)
  --out <file>         output PNG (same as the positional form)
  --sweep <k=v1,v2>    pixel variations of one frame (repeatable, cross product;
                       several axes in one flag: "size=32,64;dither=none,fs")
                       keys: style, size, palette, colors, dither, strength,
                             scale, median, kuwahara, outline, hue-keep,
                             posterize, hatch, halftone, scanlines, saturate,
                             inklines
  --variant-frame <n>  1-based frame used for the sweep (default 1)
  --variants-out <dir> where variant PNGs go (default <out-dir>/variants)
  --variant-cols <n>   contact sheet columns (default: first sweep size)
  --variant-sheet <f>  contact sheet path (default <out-dir>/variants.png)
  --variant-native     keep variants at their native size in the sheet
                       (default: scale each one up to fill its cell)
  --sheet <cols>       write frames into a sprite sheet; with --watch, keep it updated
  --sheet-out <file>   sheet path (default: <out-dir>/sheet.png)
  --pad <px>           transparent gap between sheet cells (default 0)
  --pack-compact       trim transparent edges and shelf-pack instead of a grid
  --max-width <px>     width limit for --pack-compact (default 2048)
  --atlas <format>     write sheet metadata: json | phaser | texturepacker (watch needs --sheet)
  --atlas-out <file>   atlas path (default: next to the sheet, same name .json)
  --atlas-tag <name>   animation tag stored in the atlas (Phaser/Aseprite meta)
  --fps <n>            frame rate recorded in the atlas and used by --sheet
  --json               one machine-readable line instead of per-file logs
  --quiet              no per-file logs
  --list-palettes      print palette ids
  --list-presets       print preset ids
  --list-styles        print style ids
  --help               this text

Audio (pixelated / weak-radio sound, PCM WAV in and out):
  node cli.mjs --audio <in.wav> <out.wav> [options]
  --audio-preset <id>  clean | 8bit | lofi | am | weak | lost (see --list-audio-presets)
  --audio-bits <n>     bits per sample, 1-16 (16 = untouched)
  --audio-rate <hz>    sample-and-hold rate, e.g. 8000 (0 = source rate)
  --audio-signal <f>   radio signal, 1 = clean … 0 = almost lost
  --no-audio-band      skip the AM/telephone band filter
  --audio-mix <f>      dry/wet, 0-1 (default 1)
  --audio-seed <n>     noise seed; the same seed gives the same file

Exit codes: 0 ok · 2 bad arguments · 3 unknown palette · 4 i/o error
`;

function parseArgs(argv) {
  const opts = { inputs: [], out: null, outDir: null, upscale: 1, settings: null, overrides: {} };
  const num = (v) => Number(v);
  const style = (key, value) => { opts.overrides.stylize = { ...(opts.overrides.stylize || {}), [key]: value }; };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v === undefined) { console.error(`missing value for ${a}`); process.exit(2); }
      return v;
    };
    switch (a) {
      case '--help': case '-h': opts.help = true; break;
      case '--list-palettes': opts.listPalettes = true; break;
      case '--list-presets': opts.listPresets = true; break;
      case '--list-styles': opts.listStyles = true; break;
      case '--style': opts.style = next(); break;
      case '--size': opts.overrides.targetPx = num(next()); break;
      case '--scale': opts.overrides.scaleMethod = normalizeScale(next()); break;
      case '--palette': {
        const v = next();
        opts.overrides.palette = v === 'auto' || v === 'rgb15' ? { mode: v } : { mode: 'preset', id: v };
        break;
      }
      case '--colors': opts.overrides.palette = { ...(opts.overrides.palette || {}), count: num(next()) }; break;
      case '--palette-file': opts.paletteFile = next(); break;
      case '--palette-colors':
        opts.overrides.palette = {
          mode: 'custom',
          colors: String(next()).split(',').map((v) => v.trim().replace(/^#/, '')).filter(Boolean),
        };
        break;
      case '--drop-shadow': {
        const [dx, dy] = String(next()).toLowerCase().split('x').map((v) => Number(v) || 0);
        const cur = opts.overrides.stylize?.shadow || {};
        style('shadow', { ...cur, dx, dy });
        break;
      }
      case '--drop-shadow-strength': {
        const cur = opts.overrides.stylize?.shadow || {};
        style('shadow', { ...cur, strength: num(next()) });
        break;
      }
      case '--drop-shadow-color': {
        const cur = opts.overrides.stylize?.shadow || {};
        style('shadow', { ...cur, color: '#' + next().replace(/^#/, '') });
        break;
      }
      case '--dither': opts.overrides.dither = { ...(opts.overrides.dither || {}), method: next() }; break;
      case '--strength': opts.overrides.dither = { ...(opts.overrides.dither || {}), strength: num(next()) }; break;
      case '--dither-space': opts.overrides.dither = { ...(opts.overrides.dither || {}), space: next() }; break;
      case '--hue-keep': opts.overrides.dither = { ...(opts.overrides.dither || {}), material: num(next()) }; break;
      case '--keep-thin': opts.overrides.keepThinLines = num(next()); break;
      case '--work-scale': opts.overrides.workScale = num(next()); break;
      case '--bg-key': {
        const v = next();
        opts.overrides.bg = { ...(opts.overrides.bg || {}), enabled: v !== 'off', mode: v === 'color' ? 'color' : 'quick' };
        break;
      }
      case '--bg-color': opts.overrides.bg = { ...(opts.overrides.bg || {}), color: '#' + next().replace(/^#/, '') }; break;
      case '--bg-tolerance': opts.overrides.bg = { ...(opts.overrides.bg || {}), tolerance: num(next()) }; break;
      case '--bg-edge': opts.overrides.bg = { ...(opts.overrides.bg || {}), edge: num(next()) }; break;
      case '--bg-softness': opts.overrides.bg = { ...(opts.overrides.bg || {}), softness: num(next()) }; break;
      case '--no-serpentine': opts.overrides.dither = { ...(opts.overrides.dither || {}), serpentine: false }; break;
      case '--expand-outline': opts.overrides.filters = { ...(opts.overrides.filters || {}), outline: num(next()) }; break;
      case '--outline': opts.overrides.cleanup = { ...(opts.overrides.cleanup || {}), outline: { ...((opts.overrides.cleanup || {}).outline || {}), enabled: true, color: '#' + next().replace(/^#/, '') } }; break;
      case '--outline-color': opts.overrides.cleanup = { ...(opts.overrides.cleanup || {}), outline: { ...((opts.overrides.cleanup || {}).outline || {}), enabled: true, color: '#' + next().replace(/^#/, '') } }; break;
      case '--outline-inside': opts.overrides.cleanup = { ...(opts.overrides.cleanup || {}), outline: { ...((opts.overrides.cleanup || {}).outline || {}), enabled: true, mode: 'inside' } }; break;
      case '--no-outline': opts.overrides.cleanup = { ...(opts.overrides.cleanup || {}), outline: { ...((opts.overrides.cleanup || {}).outline || {}), enabled: false } }; break;
      case '--clean-strays': opts.overrides.cleanup = { ...(opts.overrides.cleanup || {}), removeStray: num(next()) }; break;
      case '--no-hard-alpha': opts.overrides.cleanup = { ...(opts.overrides.cleanup || {}), hardAlpha: false }; break;
      case '--trim': opts.overrides.cleanup = { ...(opts.overrides.cleanup || {}), trim: true }; break;
      case '--upscale': opts.upscale = Math.max(1, Math.round(num(next()))); break;
      case '--settings': opts.settings = next(); break;
      case '--out': opts.out = next(); break;
      case '--out-dir': opts.outDir = next(); break;
      case '--sheet': opts.sheet = Math.max(1, Math.round(num(next()))); break;
      case '--sweep': {
        // one flag may carry several axes, "size=32,64;dither=none,fs" — the
        // same syntax the Blender panel field uses
        const specs = next().split(';').map((v) => v.trim()).filter(Boolean);
        opts.sweeps = [...(opts.sweeps || []), ...specs];
        break;
      }
      case '--variant-frame': opts.variantFrame = Math.max(1, Math.round(num(next()))); break;
      case '--variants-out': opts.variantsOut = next(); break;
      case '--variant-cols': opts.variantCols = Math.max(1, Math.round(num(next()))); break;
      case '--variant-sheet': opts.variantSheet = next(); break;
      case '--variant-native': opts.variantNative = true; break;
      case '--sheet-out': opts.sheetOut = next(); break;
      case '--pad': opts.pad = Math.max(0, Math.round(num(next()))); break;
      case '--pack-compact': opts.packCompact = true; break;
      case '--max-width': opts.maxWidth = Math.max(64, Math.round(num(next()))); break;
      case '--atlas': opts.atlas = next(); break;
      case '--atlas-out': opts.atlasOut = next(); break;
      case '--atlas-tag': opts.atlasTag = next(); break;
      case '--fps': opts.atlasFps = num(next()); break;
      case '--preset': opts.preset = next(); break;
      case '--median': opts.overrides.filters = { ...(opts.overrides.filters || {}), median: num(next()) }; break;
      case '--kuwahara': opts.overrides.filters = { ...(opts.overrides.filters || {}), kuwahara: num(next()) }; break;
      case '--bilateral': opts.overrides.filters = { ...(opts.overrides.filters || {}), bilateral: num(next()) }; break;
      case '--blur': opts.overrides.filters = { ...(opts.overrides.filters || {}), blur: num(next()) }; break;
      case '--sharpen': opts.overrides.filters = { ...(opts.overrides.filters || {}), sharpen: num(next()) }; break;
      case '--edges': opts.overrides.filters = { ...(opts.overrides.filters || {}), edges: num(next()) }; break;
      case '--saturate': style('saturate', num(next())); break;
      case '--posterize': style('posterize', Math.round(num(next()))); break;
      case '--posterize-bias': style('posterizeBias', num(next())); break;
      case '--hatch': style('hatch', num(next())); break;
      case '--hatch-period': style('hatchPeriod', Math.round(num(next()))); break;
      case '--halftone': style('halftone', Math.round(num(next()))); break;
      case '--halftone-angle': style('halftoneAngle', num(next())); break;
      case '--hatch-contour': style('hatchMode', 'contour'); break;
      case '--halftone-bleach': style('halftoneBleach', num(next())); break;
      case '--inklines': style('inklines', num(next())); break;
      case '--scanlines': style('scanlines', num(next())); break;
      case '--tonemap': style('tonemap', String(next()).split(',').map((v) => '#' + v.replace(/^#/, '').trim()).filter((v) => v.length > 1)); break;
      case '--batch': opts.batch = next(); break;
      case '--ext': opts.exts = String(next()).split(',').map((v) => v.trim().toLowerCase().replace(/^\./, '')).filter(Boolean); break;
      case '--flat': opts.flat = true; break;
      case '--watch': opts.watch = true; break;
      case '--watch-delay': {
        const delay = num(next());
        if (!Number.isFinite(delay)) fail('--watch-delay must be a number of milliseconds', 2, opts);
        opts.watchDelay = Math.max(50, Math.round(delay));
        break;
      }
      case '--watch-stable': {
        const delay = num(next());
        if (!Number.isFinite(delay)) fail('--watch-stable must be a number of milliseconds', 2, opts);
        opts.watchStable = Math.max(50, Math.round(delay));
        break;
      }
      case '--watch-jobs': {
        const jobs = num(next());
        if (!Number.isInteger(jobs) || jobs < 1 || jobs > 128) fail('--watch-jobs must be an integer from 1 to 128', 2, opts);
        opts.watchJobs = jobs;
        break;
      }
      case '--json': opts.json = true; break;
      case '--quiet': opts.quiet = true; break;
      case '--audio': opts.audio = true; break;
      case '--audio-preset': opts.audioPreset = next(); break;
      case '--audio-bits': opts.audioSettings = { ...(opts.audioSettings || {}), bits: num(next()) }; break;
      case '--audio-rate': opts.audioSettings = { ...(opts.audioSettings || {}), rate: num(next()) }; break;
      case '--audio-signal': opts.audioSettings = { ...(opts.audioSettings || {}), signal: num(next()) }; break;
      case '--audio-seed': opts.audioSettings = { ...(opts.audioSettings || {}), seed: num(next()) }; break;
      case '--audio-mix': opts.audioSettings = { ...(opts.audioSettings || {}), mix: num(next()) }; break;
      case '--no-audio-band': opts.audioSettings = { ...(opts.audioSettings || {}), band: false }; break;
      case '--list-audio-presets': opts.listAudioPresets = true; break;
      default:
        if (a.startsWith('--')) { console.error(`unknown option ${a}`); process.exit(2); }
        opts.inputs.push(a);
    }
  }
  if (!opts.out && opts.inputs.length > 1 && !opts.outDir) {
    // last positional that looks like an output .png becomes the output
    const last = opts.inputs[opts.inputs.length - 1];
    if (/\.png$/i.test(last) && opts.inputs.length === 2) opts.out = opts.inputs.pop();
  }
  return opts;
}

/** True when candidate is the excluded path or one of its descendants. */
function isRelativeInside(parent, candidate) {
  const relative = path.relative(parent, candidate);
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

/** 'render_9.png' before 'render_10.png' — plain sort gets this wrong. */
function naturalCompare(a, b) {
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
}

function findOutputOwners(root, relative, extensions) {
  const directory = path.dirname(path.join(root, relative));
  const wantedStem = path.basename(relative, path.extname(relative));
  const canonicalStem = process.platform === 'win32' ? wantedStem.toLowerCase() : wantedStem;
  let entries;
  try { entries = fs.readdirSync(directory, { withFileTypes: true }); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  return entries
    .filter((entry) => entry.isFile() && extensions.includes(path.extname(entry.name).slice(1).toLowerCase()))
    .filter((entry) => {
      const stem = path.basename(entry.name, path.extname(entry.name));
      return (process.platform === 'win32' ? stem.toLowerCase() : stem) === canonicalStem;
    })
    .map((entry) => path.join(path.dirname(relative), entry.name))
    .sort(naturalCompare);
}

function outputCollisions(sources, outputDir, flat = false) {
  const owners = new Map();
  const collisions = [];
  for (const { rel } of sources) {
    const outputRel = flat
      ? path.basename(rel, path.extname(rel))
      : rel.slice(0, rel.length - path.extname(rel).length);
    const target = path.resolve(outputDir, outputRel + '.png');
    const key = process.platform === 'win32' ? target.toLowerCase() : target;
    const previous = owners.get(key);
    if (previous) collisions.push({ target, first: previous, second: rel });
    else owners.set(key, rel);
  }
  return collisions;
}

/** Every image under `dir`, relative paths kept so subfolders do not collide. */
function walkImages(dir, exts) {
  const found = [];
  const stack = [''];
  while (stack.length) {
    const rel = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(path.join(dir, rel), { withFileTypes: true });
    } catch (error) {
      fail(`cannot read ${path.join(dir, rel)}: ${error.code || error.message}`, 4, {});
    }
    for (const entry of entries) {
      const next = rel ? path.join(rel, entry.name) : entry.name;
      if (entry.isDirectory()) stack.push(next);
      else if (exts.includes(path.extname(entry.name).slice(1).toLowerCase())) found.push(next);
    }
  }
  return found.sort(naturalCompare);
}

function normalizeScale(v) {
  const map = { kcentroid: 'kcentroid', 'k-centroid': 'kcentroid', nearest: 'nearest', box: 'box', contrast: 'contrast', pixelart: 'pixelart', 'pixel-art': 'pixelart' };
  return map[v] || v;
}

function deepMerge(base, extra) {
  const out = { ...base };
  for (const [k, v] of Object.entries(extra || {})) {
    if (v && typeof v === 'object' && !Array.isArray(v)) out[k] = deepMerge(base[k] || {}, v);
    else out[k] = v;
  }
  return out;
}

function fail(message, code, opts) {
  if (opts && opts.json) console.log(JSON.stringify({ ok: false, error: message, code }));
  else console.error(message);
  process.exit(code);
}

/** --audio in.wav out.wav: the same audio chain as the app's audio tool. */
function runAudio(opts) {
  const [input, output] = opts.inputs;
  if (!input || !output) fail('usage: node cli.mjs --audio <in.wav> <out.wav> [--audio-preset id] [--audio-bits n] …', 2, opts);
  let preset = {};
  if (opts.audioPreset) {
    const found = audioPresetById(opts.audioPreset);
    if (!found) fail(`unknown audio preset "${opts.audioPreset}"; try: ${AUDIO_PRESETS.map((p) => p.id).join(', ')}`, 2, opts);
    preset = found.settings;
  }
  const settings = normalizeAudioSettings({ ...preset, ...(opts.audioSettings || {}) });
  let source;
  try {
    source = decodeWav(fs.readFileSync(input));
  } catch (error) {
    // the CLI reads WAV only; MP3, AAC or video soundtracks need the app
    fail(`${input}: ${error.message}${error.code === 'PIXELMILL_AUDIO_FORMAT' || error.code === 'PIXELMILL_AUDIO_CODEC' ? ' (the CLI reads PCM WAV; open other formats in the app)' : ''}`, 4, opts);
  }
  const t0 = Date.now();
  const channels = processAudio(source.channels, source.sampleRate, settings);
  try {
    writeFileAtomicSync(output, encodeWav(channels, source.sampleRate));
  } catch (error) {
    fail(`could not write ${output}: ${error.message}`, 4, opts);
  }
  const seconds = (channels[0]?.length || 0) / source.sampleRate;
  const report = {
    ok: true, input, output, sampleRate: source.sampleRate, channels: channels.length,
    seconds: Math.round(seconds * 1000) / 1000, ms: Date.now() - t0, settings,
  };
  if (opts.json) console.log(JSON.stringify(report));
  else if (!opts.quiet) console.log(`${input} -> ${output}  ${report.seconds}s ${report.channels}ch ${report.sampleRate} Hz  ${report.ms} ms`);
}

// Tile converted frames into one sheet: either the uniform grid (every sprite
// keeps a stable origin) or the compact shelf packer, which trims first.
function sheetLayoutFor(frames, opts) {
  if (opts.packCompact) return packFrames(frames, { padding: opts.pad || 0, maxWidth: opts.maxWidth || 2048 });
  return sheetLayout(frames, opts.sheet, opts.pad || 0);
}

function makeSheet(frames, layout) {
  const { w, h } = layout.size;
  const data = new Uint8ClampedArray(w * h * 4);
  frames.forEach((f, i) => {
    if (layout.compact) {
      const slot = layout.placed.find((p) => p.index === i);
      if (!slot) return;
      for (let y = 0; y < slot.h; y++) {
        const src = ((slot.sourceY + y) * f.w + slot.sourceX) * 4;
        data.set(f.data.subarray(src, src + slot.w * 4), ((slot.y + y) * w + slot.x) * 4);
      }
      return;
    }
    const origin = layout.origin(i);
    const ox = origin.x + Math.floor((layout.step.x - f.w) / 2);
    const oy = origin.y + Math.floor((layout.step.y - f.h) / 2);
    for (let y = 0; y < f.h; y++) {
      const src = y * f.w * 4;
      data.set(f.data.subarray(src, src + f.w * 4), ((oy + y) * w + ox) * 4);
    }
  });
  return { w, h, data };
}

/** Where the atlas for a sheet lives when the caller did not name a file. */
function atlasPath(sheetFile) {
  return path.join(path.dirname(sheetFile), `${path.basename(sheetFile).replace(/\.png$/i, '')}.json`);
}

const SWEEP_NUMERIC = new Set([
  'size', 'colors', 'strength', 'hue-keep', 'median', 'kuwahara',
  'posterize', 'hatch', 'halftone', 'scanlines', 'saturate', 'inklines',
]);

const SWEEP_KEYS = {
  style: (v) => {
    const style = styleById(v);
    if (!style) fail(`unknown style "${v}"; try: ${STYLES.map((s) => s.id).join(', ')}`, 2, { json: true });
    return style.settings;
  },
  size: (v) => ({ targetPx: Number(v) }),
  palette: (v) => ({ palette: parsePaletteValue(v) }),
  colors: (v) => ({ palette: { count: Number(v) } }),
  dither: (v) => ({ dither: { method: v } }),
  strength: (v) => ({ dither: { strength: Number(v) } }),
  'hue-keep': (v) => ({ dither: { material: Number(v) } }),
  scale: (v) => ({ scaleMethod: normalizeScale(v) }),
  median: (v) => ({ filters: { median: Number(v) } }),
  posterize: (v) => ({ stylize: { posterize: Number(v) } }),
  hatch: (v) => ({ stylize: { hatch: Number(v) } }),
  halftone: (v) => ({ stylize: { halftone: Number(v) } }),
  scanlines: (v) => ({ stylize: { scanlines: Number(v) } }),
  saturate: (v) => ({ stylize: { saturate: Number(v) } }),
  inklines: (v) => ({ stylize: { inklines: Number(v) } }),
  kuwahara: (v) => ({ filters: { kuwahara: Number(v) } }),
  outline: (v) => ({
    cleanup: { outline: { enabled: v !== 'off', ...(v !== 'on' && v !== 'off' ? { color: '#' + v.replace(/^#/, '') } : {}) } },
  }),
};

function parsePaletteValue(value) {
  if (value === 'auto' || value === 'rgb15') return { mode: value };
  const shorthand = /^auto(\d+)$/i.exec(value);
  if (shorthand) return { mode: 'auto', count: Number(shorthand[1]) };
  const preset = PALETTES.find((p) => p.id === value);
  if (!preset) {
    const near = PALETTES.map((p) => p.id).filter((id) => id.startsWith(value.slice(0, 3)));
    fail(`unknown palette "${value}"${near.length ? `; try: ${near.slice(0, 5).join(', ')}` : ''}`, 3, { json: true });
  }
  return { mode: 'preset', id: preset.id };
}

function parseSweeps(specs, opts) {
  const axes = [];
  for (const spec of specs) {
    const [key, raw] = spec.split('=');
    if (!key || raw === undefined) fail(`bad sweep "${spec}" (expected key=value,value)`, 2, opts);
    const build = SWEEP_KEYS[key.trim()];
    if (!build) fail(`unknown sweep key "${key}"; try: ${Object.keys(SWEEP_KEYS).join(', ')}`, 2, opts);
    const values = raw.split(',').map((v) => v.trim()).filter(Boolean);
    if (!values.length) fail(`empty sweep for ${key}`, 2, opts);
    if (SWEEP_NUMERIC.has(key.trim())) {
      const bad = values.find((v) => !Number.isFinite(Number(v)));
      if (bad !== undefined) fail(`${key} wants a number, got "${bad}"`, 2, opts);
    }
    axes.push({ key: key.trim(), values, build });
  }
  return axes;
}

function sweepCombos(axes, opts, limit = 64) {
  let combos = [{}];
  for (const axis of axes) {
    const next = [];
    for (const combo of combos) {
      for (const value of axis.values) {
        next.push({ ...combo, [axis.key]: value });
      }
    }
    combos = next;
    if (combos.length > limit) {
      fail(`sweep expands to ${combos.length} variants (limit ${limit}); narrow it down`, 2, opts);
    }
  }
  return combos.map((combo) => {
    let overrides = {};
    let label = [];
    let hasStyle = false;
    for (const axis of axes) {
      if (axis.key === 'style') hasStyle = true;
      const value = combo[axis.key];
      overrides = deepMerge(overrides, axis.build(value));
      label.push(`${axis.key}${value}`);
    }
    return { combo, overrides, hasStyle, label: label.join('_').replace(/[^a-z0-9_.-]+/gi, '-').toLowerCase() };
  });
}

function slug(value) {
  return String(value).toLowerCase().replace(/[^a-z0-9.-]+/g, '-');
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) { console.log(USAGE); return; }
  if (opts.listPalettes) {
    for (const p of PALETTES) console.log(`${p.id.padEnd(16)} ${String(p.count).padStart(3)}  ${p.name}`);
    return;
  }
  if (opts.listPresets) {
    for (const preset of PRESETS) console.log(`${preset.id.padEnd(16)} ${preset.name}`);
    return;
  }
  if (opts.listStyles) {
    for (const style of STYLES) console.log(`${style.id.padEnd(12)} ${style.name.padEnd(18)} ${style.note}`);
    return;
  }
  if (opts.listAudioPresets) {
    for (const preset of AUDIO_PRESETS) console.log(`${preset.id.padEnd(8)} ${preset.name}`);
    return;
  }
  if (opts.audio) { runAudio(opts); return; }
  if (opts.batch) {
    const dir = path.resolve(opts.batch);
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
      fail(`--batch needs a folder, got "${opts.batch}"`, 2, opts);
    }
    const exts = opts.exts || DECODED_FORMATS.slice();
    const outputDir = path.resolve(opts.outDir || path.join(dir, 'pixelfoundry'));
    const outputRelative = path.relative(dir, outputDir);
    const outputInsideInput = outputRelative !== '' && !outputRelative.startsWith(`..${path.sep}`) && outputRelative !== '..' && !path.isAbsolute(outputRelative);
    const found = walkImages(dir, exts).filter((rel) => !outputInsideInput || !isRelativeInside(outputRelative, rel));
    if (!found.length && !opts.watch) fail(`no ${exts.join('/')} images under ${opts.batch}`, 2, opts);
    // batch inputs carry their relative path so outputs keep the tree
    opts.batchFiles = found.map((rel) => ({ file: path.join(dir, rel), rel }));
    opts.outDir = opts.outDir || path.join(dir, 'pixelfoundry');
  }
  if (opts.watch && !opts.batch) fail('--watch requires --batch <dir>', 2, opts);
  if (opts.watch && opts.flat) fail('--flat is not supported with --watch because different source files can collide in one output folder', 2, opts);
  if (opts.watch && opts.atlas && !opts.sheet) fail('--atlas with --watch requires --sheet', 2, opts);
  if (opts.watch && (opts.out || opts.sweeps?.length)) fail('--watch cannot be combined with --out or --sweep', 2, opts);
  if (!opts.inputs.length && !opts.batchFiles) fail(USAGE, 2, opts);
  if (opts.watch && path.resolve(opts.outDir) === path.resolve(opts.batch)) fail('watch output directory must not be the input directory', 2, opts);
  if (opts.batchFiles && !opts.watch) {
    const collisions = outputCollisions(opts.batchFiles, path.resolve(opts.outDir), opts.flat);
    if (collisions.length) {
      const detail = collisions.map(({ target, first, second }) => `${first} and ${second} both map to ${target}`).join('; ');
      fail(`batch output filename collision: ${detail}; rename a source or choose a different output layout`, 2, opts);
    }
  }
  const log = (line) => { if (!opts.json && !opts.quiet) console.log(line); };
  const started = Date.now();

  let settings = makeSettings();
  if (opts.preset) {
    const preset = PRESETS.find((p) => p.id === opts.preset || p.name.toLowerCase() === String(opts.preset).toLowerCase());
    if (!preset) {
      const ids = PRESETS.map((p) => p.id).join(', ');
      fail(`unknown preset "${opts.preset}"; try: ${ids}`, 2, opts);
    }
    settings = makeSettings(deepMerge(settings, preset.settings));
  }
  if (opts.style) {
    const style = styleById(opts.style) || STYLES.find((s) => s.name.toLowerCase() === String(opts.style).toLowerCase());
    if (!style) {
      fail(`unknown style "${opts.style}"; try: ${STYLES.map((s) => s.id).join(', ')}`, 2, opts);
    }
    settings = makeSettings(deepMerge(settings, style.settings));
  }
  if (opts.settings) {
    try {
      settings = makeSettings(JSON.parse(fs.readFileSync(opts.settings, 'utf8')));
    } catch (err) {
      fail(`cannot read settings: ${err.message}`, 4, opts);
    }
  }
  if (opts.paletteFile) {
    let text = '';
    try { text = fs.readFileSync(opts.paletteFile, 'utf8'); } catch (err) { fail(`cannot read palette: ${err.message}`, 4, opts); }
    const colors = parsePaletteText(text);
    if (!colors.length) fail('no colours found in palette file', 3, opts);
    opts.overrides.palette = { mode: 'custom', colors };
  }
  if (opts.atlas && opts.atlas !== 'none') {
    const format = String(opts.atlas).toLowerCase();
    if (!ATLAS_FORMATS.includes(format)) {
      fail(`unknown atlas format "${opts.atlas}"; try: ${ATLAS_FORMATS.join(', ')}`, 2, opts);
    }
    opts.atlas = format;
    if (!opts.sheet) fail('--atlas needs --sheet <cols>: an atlas describes a sprite sheet', 2, opts);
  }
  if (opts.overrides.palette && opts.overrides.palette.mode === 'preset') {
    const id = opts.overrides.palette.id;
    if (!PALETTES.some((p) => p.id === id)) {
      const near = PALETTES.map((p) => p.id).filter((x) => x.startsWith(id.slice(0, 3)) || id.startsWith(x.slice(0, 3)));
      fail(`unknown palette "${id}"${near.length ? `; try: ${near.slice(0, 6).join(', ')}` : '; see --list-palettes'}`, 3, opts);
    }
  }
  settings = makeSettings(deepMerge(settings, opts.overrides));
  if (process.env.PM_DEBUG_SETTINGS) console.error('SETTINGS ' + JSON.stringify(settings));

  let frames;
  const initialWatchSnapshot = new Map();
  try {
    const sources = opts.watch
      ? []
      : opts.batchFiles
        ? opts.batchFiles
        : opts.inputs.map((file) => ({ file, rel: path.basename(file) }));
    frames = sources
      .map(({ file, rel }) => {
        const observedSignature = opts.watch ? watchFileSignature(file) : null;
        const buffer = fs.readFileSync(file);
        if (observedSignature) initialWatchSnapshot.set(path.resolve(file), observedSignature);
        const decoded = decodeImage(buffer, path.basename(file));
        return { name: path.basename(file), rel, format: imageFormat(buffer), ...decoded };
      })
      .sort((a, b) => naturalCompare(opts.batchFiles ? a.rel : a.name, opts.batchFiles ? b.rel : b.name));
  } catch (err) {
    fail(err.message.startsWith('cannot read') ? err.message : `cannot read input: ${err.message}`, 4, opts);
  }
  const shared = frames.length > 1 && !opts.watch ? paletteForFrames(frames, settings) : null;

  try {
    if (opts.outDir) fs.mkdirSync(opts.outDir, { recursive: true });
  } catch (err) {
    fail(`cannot create output dir: ${err.message}`, 4, opts);
  }

  const report = [];
  const results = frames.map((f) => {
    const t = Date.now();
    const res = convertFrame(f, settings, shared);
    const ms = Date.now() - t;
    log(`${f.name}: ${f.w}×${f.h} → ${res.w}×${res.h}, ${res.colors} colours, ${ms} ms`);
    const out = opts.upscale > 1 ? upscaleNearest(res, opts.upscale) : res;
    let written = null;
    if (opts.outDir) {
      const relOut = opts.batchFiles && !opts.flat
        ? f.rel.slice(0, f.rel.length - path.extname(f.rel).length)
        : path.basename(f.name, path.extname(f.name));
      written = path.join(opts.outDir, relOut + '.png');
      fs.mkdirSync(path.dirname(written), { recursive: true });
      writeFileAtomicSync(written, encodePng(out));
    }
    report.push({ name: f.name, w: res.w, h: res.h, colors: res.colors, ms, file: written });
    return out;
  });

  let outFile = null;
  if (opts.out) {
    outFile = path.resolve(opts.out);
    writeFileAtomicSync(opts.out, encodePng(results[0]));
    log(`wrote ${opts.out}`);
  } else if (!opts.outDir && results.length === 1 && !(opts.sweeps && opts.sweeps.length)) {
    outFile = path.resolve('out.png');
    writeFileAtomicSync('out.png', encodePng(results[0]));
    log('wrote out.png');
  }

  let sheetFile = null;
  let sheetSize = null;
  let atlasFile = null;
  if (opts.sheet && !opts.watch) {
    const layout = sheetLayoutFor(results, opts);
    const sheet = makeSheet(results, layout);
    sheetFile = path.resolve(opts.sheetOut || path.join(opts.outDir || '.', 'sheet.png'));
    fs.mkdirSync(path.dirname(sheetFile), { recursive: true });
    writeFileAtomicSync(sheetFile, encodePng(sheet));
    sheetSize = [sheet.w, sheet.h];
    const how = opts.packCompact ? `compact, max ${opts.maxWidth || 2048}px` : `${opts.sheet} cols`;
    log(`sheet ${sheet.w}×${sheet.h} (${results.length} frames, ${how}, ${opts.pad || 0}px pad) → ${sheetFile}`);

    if (opts.atlas && opts.atlas !== 'none') {
      const format = opts.atlas;
      const atlas = buildAtlas({
        frames: results.map((r, i) => ({ w: r.w, h: r.h, name: `frame_${String(i).padStart(3, '0')}` })),
        layout,
        image: path.basename(sheetFile),
        format,
        fps: opts.atlasFps || 12,
        tag: opts.atlasTag || null,
      });
      atlasFile = path.resolve(opts.atlasOut || atlasPath(sheetFile));
      fs.mkdirSync(path.dirname(atlasFile), { recursive: true });
      writeFileAtomicSync(atlasFile, JSON.stringify(atlas, null, 1) + '\n');
      log(`atlas ${format} → ${atlasFile}`);
    }
  }

  let variantSheet = null;
  let variantDir = null;
  const variants = [];
  if (opts.sweeps && opts.sweeps.length) {
    const axes = parseSweeps(opts.sweeps, opts);
    const combos = sweepCombos(axes, opts);
    const frameIndex = Math.min(Math.max(1, opts.variantFrame || 1), frames.length) - 1;
    const source = frames[frameIndex];
    variantDir = path.resolve(opts.variantsOut || path.join(opts.outDir || '.', 'variants'));
    fs.mkdirSync(variantDir, { recursive: true });
    const images = [];
    combos.forEach((entry, index) => {
      // a swept style replaces the base look instead of merging into it, so a
      // style cannot inherit a stray tonemap or palette from whatever was set
      const variantSettings = makeSettings(deepMerge(entry.hasStyle ? makeSettings({}) : settings, entry.overrides));
      const started = Date.now();
      const res = convertFrame(source, variantSettings, null);
      const file = path.join(variantDir, `v${String(index).padStart(2, '0')}_${entry.label}.png`);
      writeFileAtomicSync(file, encodePng(res));
      images.push(res);
      // label carries the parameters, so keep each entry small: this line is what
      // an agent reads, and a 40-variant sweep should not cost 2k of context
      variants.push({ index, label: entry.label, size: [res.w, res.h], colors: res.colors, file });
      log(`variant ${index + 1}/${combos.length}  ${entry.label.padEnd(28)} ${res.w}×${res.h}  ${res.colors} colours`);
    });
    // one row per value of the first axis, one column per value of the last:
    // a sweep of sizes x dithers reads as a grid of sizes down the side
    const cols = Math.max(1, Math.min(opts.variantCols || axes[axes.length - 1].values.length, images.length));
    // One whole zoom factor for the whole sheet: sizes stay proportional (a 32 px
    // variant is a third the width of a 96 px one) but everything is big enough to
    // judge, and every cell ends up the same box.
    let cells = images;
    if (!opts.variantNative) {
      const wide = Math.max(...images.map((im) => im.w));
      const tall = Math.max(...images.map((im) => im.h));
      const narrow = Math.min(...images.map((im) => im.w));
      const short = Math.min(...images.map((im) => im.h));
      const zoom = Math.max(1, Math.min(6, Math.floor(Math.min(wide / narrow, tall / short))));
      if (zoom > 1) cells = images.map((im) => upscaleNearest(im, zoom));
    }
    const sheet = makeSheet(cells, sheetLayout(cells, cols));
    variantSheet = path.resolve(opts.variantSheet || path.join(opts.outDir || variantDir, 'variants.png'));
    writeFileAtomicSync(variantSheet, encodePng(sheet));
    log(`variation sheet ${sheet.w}×${sheet.h} (${images.length} cells, ${cols} cols) → ${variantSheet}`);
  }

  if (opts.json && !opts.watch) {
    console.log(JSON.stringify({
      ok: true,
      frames: report.length,
      size: results[0] ? [results[0].w, results[0].h] : null,
      colors: report[0] ? report[0].colors : 0,
      sheet: sheetFile,
      sheetSize,
      atlas: atlasFile,
      atlasFormat: atlasFile ? String(opts.atlas).toLowerCase() : null,
      out: outFile,
      dir: opts.outDir ? path.resolve(opts.outDir) : null,
      ms: Date.now() - started,
      batch: opts.batch || null,
      items: report,
      variants,
      variantCount: variants.length,
      variantsDir: variantDir,
      variantSheet,
    }));
  }

  if (opts.watch) {
    const root = path.resolve(opts.batch);
    const outputDir = path.resolve(opts.outDir);
    const exclusions = outputDir !== root && outputDir.startsWith(root + path.sep) ? [outputDir] : [];
    const watchedArtifacts = [
      ...(opts.sheet ? [path.resolve(opts.sheetOut || path.join(outputDir, 'sheet.png'))] : []),
      ...(opts.atlas && opts.atlas !== 'none' ? [path.resolve(opts.atlasOut || atlasPath(path.resolve(opts.sheetOut || path.join(outputDir, 'sheet.png'))))] : []),
    ];
    let sheetRebuildTimer = null;
    const scheduleSheetRebuild = () => {
      clearTimeout(sheetRebuildTimer);
      sheetRebuildTimer = setTimeout(() => {
        try { rebuildWatchedSheet(); }
        catch (error) {
          if (opts.json) console.log(JSON.stringify({ ok: false, event: 'sheet-error', error: error.message }));
          else if (!opts.quiet) console.error(`sheet update failed: ${error.message}`);
        }
      }, opts.watchDelay || 400);
    };
    const convertWatchedFile = (file) => {
      const relative = path.relative(root, file);
      const owners = findOutputOwners(root, relative, opts.exts || DECODED_FORMATS);
      if (owners.length > 1) {
        const outputRel = relative.slice(0, relative.length - path.extname(relative).length);
        const target = path.join(outputDir, outputRel + '.png');
        const error = `batch output filename collision: ${owners.join(' and ')} both map to ${target}`;
        if (opts.json) console.log(JSON.stringify({ ok: false, event: 'collision-error', files: owners, output: target, error }));
        else if (!opts.quiet) console.error(error);
        return null;
      }
      const buffer = fs.readFileSync(file);
      const decoded = decodeImage(buffer, path.basename(file));
      const frame = { name: path.basename(file), w: decoded.w, h: decoded.h, data: decoded.data };
      const sharedPalette = paletteForFrames([frame], settings);
      const result = convertFrame(frame, settings, sharedPalette);
      const scaled = opts.upscale > 1 ? upscaleNearest(result, opts.upscale) : result;
      const relativeOutput = relative.slice(0, relative.length - path.extname(relative).length);
      const target = path.join(outputDir, relativeOutput + '.png');
      fs.mkdirSync(path.dirname(target), { recursive: true });
      writeFileAtomicSync(target, encodePng(scaled));
      if (opts.json) console.log(JSON.stringify({ ok: true, event: 'converted', input: file, output: target, size: [result.w, result.h], colors: result.colors }));
      else if (!opts.quiet) console.log(`${relative} → ${path.relative(outputDir, target)} (${result.w}×${result.h})`);
      return target;
    };
    const rebuildWatchedSheet = () => {
      clearTimeout(sheetRebuildTimer);
      sheetRebuildTimer = null;
      const exts = opts.exts || DECODED_FORMATS;
      const inputFiles = walkImages(root, exts).filter((rel) => {
        const source = path.resolve(root, rel);
        return !exclusions.some((exclude) => isRelativeInside(path.relative(root, exclude), rel)) && !watchedArtifacts.includes(source);
      });
      const collisions = outputCollisions(inputFiles.map((rel) => ({ rel })), outputDir, false);
      if (collisions.length) {
        const detail = collisions.map(({ target, first, second }) => `${first} and ${second} both map to ${target}`).join('; ');
        throw new Error(`batch output filename collision: ${detail}`);
      }
      if (!inputFiles.length) {
        const sheetFile = path.resolve(opts.sheetOut || path.join(outputDir, 'sheet.png'));
        const metadataFile = path.resolve(opts.atlasOut || atlasPath(sheetFile));
        for (const file of [sheetFile, ...(opts.atlas && opts.atlas !== 'none' ? [metadataFile] : [])]) {
          try { fs.unlinkSync(file); } catch (error) { if (error.code !== 'ENOENT') throw error; }
        }
        if (opts.json) console.log(JSON.stringify({ ok: true, event: 'sheet-removed', frames: 0, sheet: sheetFile }));
        return;
      }
      const inputFrames = inputFiles.map((rel) => {
        const file = path.join(root, rel);
        const buffer = fs.readFileSync(file);
        return { file, rel, name: path.basename(file), ...decodeImage(buffer, path.basename(file)) };
      });
      const sharedPalette = inputFrames.length > 1 ? paletteForFrames(inputFrames, settings) : null;
      const outputFrames = inputFrames.map((frame) => {
        const result = convertFrame(frame, settings, sharedPalette);
        const output = opts.upscale > 1 ? upscaleNearest(result, opts.upscale) : result;
        const relativeOutput = frame.rel.slice(0, frame.rel.length - path.extname(frame.rel).length);
        const target = path.join(outputDir, relativeOutput + '.png');
        if (watchedArtifacts.some((artifact) => path.resolve(target) === artifact)) throw new Error(`frame output collides with generated sheet or atlas: ${target}`);
        writeFileAtomicSync(target, encodePng(output));
        return output;
      });
      const layout = sheetLayoutFor(outputFrames, opts);
      const sheet = makeSheet(outputFrames, layout);
      const sheetFile = path.resolve(opts.sheetOut || path.join(outputDir, 'sheet.png'));
      writeFileAtomicSync(sheetFile, encodePng(sheet));
      let metadataFile = null;
      if (opts.atlas && opts.atlas !== 'none') {
        const metadata = buildAtlas({
          frames: outputFrames.map((frame, i) => ({
            w: frame.w,
            h: frame.h,
            name: inputFrames[i].rel.slice(0, inputFrames[i].rel.length - path.extname(inputFrames[i].rel).length).replaceAll('\\', '/'),
          })),
          layout,
          image: path.basename(sheetFile),
          format: opts.atlas,
          fps: opts.atlasFps || 12,
          tag: opts.atlasTag || null,
        });
        metadataFile = path.resolve(opts.atlasOut || atlasPath(sheetFile));
        writeFileAtomicSync(metadataFile, JSON.stringify(metadata, null, 1) + '\n');
      }
      if (opts.json) console.log(JSON.stringify({ ok: true, event: 'sheet-updated', frames: outputFrames.length, size: [sheet.w, sheet.h], sheet: sheetFile, atlas: metadataFile }));
      else if (!opts.quiet) console.log(`sheet updated (${outputFrames.length} frames, ${sheet.w}×${sheet.h}) → ${sheetFile}`);
    };
    const stop = watchDirectory({
      directory: root,
      extensions: opts.exts || DECODED_FORMATS,
      exclude: [...exclusions, ...watchedArtifacts],
      debounceMs: opts.watchDelay || 400,
      stableIntervalMs: opts.watchStable || 200,
      stableConcurrency: opts.watchJobs || 16,
      initialSnapshot: initialWatchSnapshot,
      processInitial: true,
      onRemove: (file) => {
        const relative = path.relative(root, file);
        const remaining = findOutputOwners(root, relative, opts.exts || DECODED_FORMATS);
        const relativeOutput = opts.flat
          ? path.basename(relative, path.extname(relative))
          : relative.slice(0, relative.length - path.extname(relative).length);
        const target = path.join(outputDir, relativeOutput + '.png');
        const stillOwned = remaining.length > 0;
        let removedOutput = false;
        try { if (!stillOwned) { fs.unlinkSync(target); removedOutput = true; } }
        catch (error) { if (error.code !== 'ENOENT') throw error; }
        if (removedOutput) {
          if (opts.json) console.log(JSON.stringify({ ok: true, event: 'removed', input: file, output: target }));
          else if (!opts.quiet) console.log(`${path.relative(root, file)} removed → ${path.relative(outputDir, target)} removed`);
        }
        if (opts.sheet) {
          scheduleSheetRebuild();
        } else if (stillOwned) {
          if (remaining.length === 1) {
            const owner = path.join(root, remaining[0]);
            try { convertWatchedFile(owner); }
            catch (error) {
              if (opts.json) console.log(JSON.stringify({ ok: false, event: 'conversion-error', input: owner, error: error.message }));
              else if (!opts.quiet) console.error(`${remaining[0]}: ${error.message}`);
            }
          }
        }
      },
      onError: (error) => {
        if (opts.json) console.log(JSON.stringify({ ok: false, event: 'watch-error', error: error.message }));
        else if (!opts.quiet) console.error(`watch error: ${error.message}`);
      },
      onChange: (files) => {
        if (opts.sheet) {
          try {
            rebuildWatchedSheet();
            return new Set();
          } catch (error) {
            if (opts.json) console.log(JSON.stringify({ ok: false, event: 'sheet-error', error: error.message }));
            else if (!opts.quiet) console.error(`sheet update failed: ${error.message}`);
            return new Set(files.map((file) => path.resolve(file)));
          }
        }
        const failed = new Set();
        for (const file of files) {
          try {
            convertWatchedFile(file);
          } catch (error) {
            if (['EBUSY', 'EAGAIN', 'EACCES', 'EPERM', 'EIO', 'EMFILE', 'ENFILE', 'ENOSPC', 'ETXTBSY'].includes(error.code)) {
              failed.add(path.resolve(file));
            }
            if (opts.json) console.log(JSON.stringify({ ok: false, event: 'conversion-error', input: file, error: error.message }));
            else if (!opts.quiet) console.error(`${path.relative(root, file)}: ${error.message}`);
          }
        }
        return failed;
      },
    });
    if (opts.json) console.log(JSON.stringify({ ok: true, event: 'watching', dir: root, outDir: outputDir }));
    else if (!opts.quiet) console.log(`watching ${root} (Ctrl+C to stop)`);
    process.once('SIGINT', () => { clearTimeout(sheetRebuildTimer); stop(); process.exit(0); });
    process.once('SIGTERM', () => { clearTimeout(sheetRebuildTimer); stop(); process.exit(0); });
  }
}

main();
