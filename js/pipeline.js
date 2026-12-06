// The conversion pipeline: source frame -> pixel-art frame.

import { compilePalette, quantize, quantizeBits, extractPalette, paletteFromSamples, samplePixels } from './dither.js';
import { downscale, snapToPixelGrid } from './scale.js';
import { applyFilters } from './filters.js';
import { quickKey, colorKey, addOutline, removeStrayPixels, hardAlpha, trimTransparent } from './bgremove.js';
import { hexToRgb } from './color.js';
import { paletteById } from './palettes.js';
import { posterize, saturate, hatch, halftone, inklines, scanlines, tonemap, dropShadow, STYLIZE_DEFAULTS } from './stylize.js';

const paletteCache = new Map();
function compiled(hexColors) {
  const key = hexColors.join(',');
  let pal = paletteCache.get(key);
  if (!pal) {
    pal = compilePalette(hexColors);
    if (paletteCache.size > 40) paletteCache.clear();
    paletteCache.set(key, pal);
  }
  return pal;
}

export const DEFAULTS = {
  targetPx: 128,
  workScale: 4,
  scaleMethod: 'kcentroid',
  keepThinLines: 0.35,
  filters: { outline: 0, median: 0, bilateral: 0, kuwahara: 0, blur: 0, sharpen: 0, edges: 0 },
  bg: { enabled: false, mode: 'quick', tolerance: 0.1, edge: 0, softness: 0.35, color: '#ffffff', hardAlpha: true },
  palette: { mode: 'auto', id: 'pico8', count: 16, colors: [] },
  dither: { method: 'none', strength: 1, serpentine: true, material: 0, space: 'srgb' },
  cleanup: { removeStray: 0, hardAlpha: true, trim: false, outline: { enabled: false, color: '#000000', mode: 'outside' } },
  stylize: { ...STYLIZE_DEFAULTS },
  sharedPalette: true,
};

export function makeSettings(overrides = {}) {
  return {
    ...DEFAULTS,
    ...overrides,
    filters: { ...DEFAULTS.filters, ...(overrides.filters || {}) },
    bg: { ...DEFAULTS.bg, ...(overrides.bg || {}) },
    palette: { ...DEFAULTS.palette, ...(overrides.palette || {}) },
    dither: { ...DEFAULTS.dither, ...(overrides.dither || {}) },
    cleanup: {
      ...DEFAULTS.cleanup,
      ...(overrides.cleanup || {}),
      outline: { ...DEFAULTS.cleanup.outline, ...((overrides.cleanup && overrides.cleanup.outline) || {}) },
    },
    stylize: {
      ...STYLIZE_DEFAULTS,
      ...(overrides.stylize || {}),
      shadow: { ...STYLIZE_DEFAULTS.shadow, ...((overrides.stylize && overrides.stylize.shadow) || {}) },
      // saved settings can carry booleans where a number belongs (older checkbox
      // writes); coerce so a pass is never half-on
      saturate: Number((overrides.stylize || {}).saturate ?? STYLIZE_DEFAULTS.saturate),
      posterize: Number((overrides.stylize || {}).posterize ?? 0) || 0,
      posterizeBias: Number((overrides.stylize || {}).posterizeBias ?? 0) || 0,
      hatch: Number((overrides.stylize || {}).hatch ?? 0) || 0,
      hatchPeriod: Number((overrides.stylize || {}).hatchPeriod ?? STYLIZE_DEFAULTS.hatchPeriod) || 3,
      halftone: Number((overrides.stylize || {}).halftone ?? 0) || 0,
      halftoneAngle: Number((overrides.stylize || {}).halftoneAngle ?? STYLIZE_DEFAULTS.halftoneAngle) || 45,
      halftoneBleach: Number((overrides.stylize || {}).halftoneBleach ?? STYLIZE_DEFAULTS.halftoneBleach),
      hatchMode: (overrides.stylize || {}).hatchMode === 'contour' ? 'contour' : 'fixed',
      inklines: Number((overrides.stylize || {}).inklines ?? 0) || 0,
      scanlines: Number((overrides.stylize || {}).scanlines ?? 0) || 0,
      scanlinePeriod: Number((overrides.stylize || {}).scanlinePeriod ?? 2) || 2,
    },
  };
}

export function targetSize(w, h, targetPx) {
  const long = Math.max(w, h);
  const k = Math.min(1, targetPx / long);
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

export function resolvePalette(settings, frame, sharedColors) {
  const p = settings.palette;
  if (p.mode === 'custom') {
    const colors = (p.colors || []).filter(Boolean);
    return colors.length ? colors.slice(0, 128) : ['000000', 'ffffff'];
  }
  if (p.mode === 'auto') {
    if (sharedColors && sharedColors.length) return sharedColors;
    return extractPalette(frame, Math.max(2, p.count | 0));
  }
  return paletteById(p.id).colors;
}

/**
 * Convert one frame.
 * @param {{w:number,h:number,data:Uint8ClampedArray}} frame
 * @param {object} settings
 * @param {string[]=} sharedColors palette shared across frames
 */
export function convertFrame(frame, settings, sharedColors) {
  const t0 = now();
  // Pixel Art Fixer reads the grid off the original: the box pass to the work
  // size would blur it at any non-integer ratio. Once snapped, every pixel is
  // one cell, so the rest of the pipeline works at that native resolution and
  // the output is never stretched past it (that would double uneven columns).
  const grid = settings.scaleMethod === 'pixelart' ? snapToPixelGrid(frame) : null;
  const snapped = grid && grid.found ? grid.img : null;
  const source = snapped || frame;
  const { w, h } = targetSize(source.w, source.h, settings.targetPx);
  const work = snapped
    ? { w: snapped.w, h: snapped.h }
    : {
      w: Math.max(w, Math.round(w * settings.workScale)),
      h: Math.max(h, Math.round(h * settings.workScale)),
    };
  const finalMethod = grid ? (snapped ? 'nearest' : 'kcentroid') : settings.scaleMethod;
  let cur = downscale(source, work.w, work.h, 'box');
  const tScale1 = now();

  if (settings.bg.enabled) {
    cur = settings.bg.mode === 'color'
      ? colorKey(cur, hexToRgb(settings.bg.color), { tolerance: settings.bg.tolerance, edge: settings.bg.edge, softness: settings.bg.softness, hardAlpha: false })
      : quickKey(cur, { tolerance: settings.bg.tolerance, edge: settings.bg.edge, softness: settings.bg.softness, hardAlpha: false });
  }
  const tBg = now();

  const chain = [];
  const f = settings.filters;
  if (f.outline > 0) chain.push({ type: 'outline', px: f.outline });
  if (f.median > 0) chain.push({ type: 'median', radius: f.median });
  if (f.bilateral > 0) chain.push({ type: 'bilateral', radius: f.bilateral, sigma: 40 });
  if (f.kuwahara > 0) chain.push({ type: 'kuwahara', radius: f.kuwahara });
  if (f.blur > 0) chain.push({ type: 'blur', radius: f.blur });
  if (f.sharpen > 0) chain.push({ type: 'sharpen', radius: 1, amount: f.sharpen });
  if (f.edges > 0) chain.push({ type: 'edges', amount: f.edges });
  // on a snapped grid every line is already one pixel wide; sharpening at that
  // size only invents colours between neighbouring cells
  if (settings.keepThinLines > 0 && !snapped) chain.push({ type: 'sharpen', radius: 1, amount: settings.keepThinLines * 1.5 });
  cur = applyFilters(cur, chain);
  const tFilter = now();

  cur = downscale(cur, w, h, finalMethod);
  const tScale2 = now();

  const st = settings.stylize;
  if (st.saturate !== 1) cur = saturate(cur, st.saturate);
  if (st.posterize >= 2) cur = posterize(cur, st.posterize, st.posterizeBias || 0);
  if (st.hatch > 0) cur = hatch(cur, st.hatch, st.hatchPeriod || 3, st.hatchMode || 'fixed');
  if (st.halftone > 1) cur = halftone(cur, st.halftone, st.halftoneAngle || 45, st.halftoneBleach ?? 0.5);
  if (st.inklines > 0) cur = inklines(cur, st.inklines);
  const tStyle = now();

  // 15-bit direct colour (the PS1 framebuffer) has no palette to search: the
  // channels drop to 5 bits. Hue keep and the dither space do not apply.
  const direct = settings.palette.mode === 'rgb15';
  const hexColors = direct ? [] : resolvePalette(settings, cur, sharedColors);
  const quant = direct
    ? quantizeBits(cur, 5, {
      method: settings.dither.method,
      strength: settings.dither.strength,
      serpentine: settings.dither.serpentine,
    })
    : quantize(cur, compiled(hexColors), {
      method: settings.dither.method,
      strength: settings.dither.strength,
      serpentine: settings.dither.serpentine,
      material: settings.dither.material,
      space: settings.dither.space,
    });
  const tQuant = now();

  let result = { w, h, data: quant.data };
  if (st.tonemap) result = tonemap(result, st.tonemap);
  if (settings.cleanup.hardAlpha) result = hardAlpha(result, 128);
  if (settings.cleanup.removeStray > 0) result = removeStrayPixels(result, settings.cleanup.removeStray);
  if (settings.cleanup.outline.enabled) {
    result = addOutline(result, hexToRgb(settings.cleanup.outline.color), settings.cleanup.outline.mode);
  }
  if (st.scanlines > 0) result = scanlines(result, st.scanlines, st.scanlinePeriod || 2);
  if (st.shadow && (st.shadow.dx || st.shadow.dy)) {
    result = dropShadow(result, st.shadow.dx, st.shadow.dy, hexToRgb(st.shadow.color || '#000000'), st.shadow.strength ?? 0.45);
  }
  if (settings.cleanup.trim) result = trimTransparent(result).img;
  const tClean = now();

  return {
    ...result,
    // count what actually came out: tonemap and the outline can change it
    colors: uniqueColors(result),
    palette: hexColors,
    timings: {
      work: tScale1 - t0,
      bg: tBg - tScale1,
      filters: tFilter - tBg,
      downscale: tScale2 - tFilter,
      stylize: tStyle - tScale2,
      quantize: tQuant - tStyle,
      cleanup: tClean - tQuant,
      total: tClean - t0,
    },
  };
}

/**
 * The frames as `paletteForFrames` samples them: box-downscaled to the output
 * size. Feeding these back in gives the same palette as the full sources (at
 * that size the downscale is a copy), so a caller can keep them and skip
 * resending hundreds of megabytes when only the colour count changes.
 */
export function paletteThumbnails(frames, settings) {
  return frames.map((f) => {
    const { w, h } = targetSize(f.w, f.h, settings.targetPx);
    return downscale(f, w, h, 'box');
  });
}

/**
 * Palette shared by every frame of an animation (avoids flicker). The
 * background key runs first, as it does in `convertFrame`, so a keyed-out
 * backdrop does not spend palette slots on colours no frame will show.
 */
export function paletteForFrames(frames, settings) {
  if (settings.palette.mode !== 'auto') return null;
  const count = Math.max(2, settings.palette.count | 0);
  const bg = settings.bg;
  const samples = [];
  for (const f of frames) {
    const { w, h } = targetSize(f.w, f.h, settings.targetPx);
    let small = downscale(f, w, h, 'box');
    if (bg.enabled) {
      // `edge` counts work-resolution pixels; at the target size it would eat
      // whole sprite pixels, so the sampling cut ignores it
      const opts = { tolerance: bg.tolerance, edge: 0, softness: bg.softness, hardAlpha: false };
      small = bg.mode === 'color' ? colorKey(small, hexToRgb(bg.color), opts) : quickKey(small, opts);
    }
    for (const s of samplePixels(small, Math.ceil(24000 / frames.length))) samples.push(s);
  }
  return paletteFromSamples(samples, count, { iterations: 3 });
}

function uniqueColors(img) {
  const seen = new Set();
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    seen.add((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]);
  }
  return seen.size;
}

function now() {
  if (typeof performance !== 'undefined') return performance.now();
  return Number(process.hrtime.bigint() / 1000n) / 1000;
}

/* ---------------------------------------------------------------- presets */

export const PRESETS = [
  {
    id: 'clean-sprite',
    name: 'Clean Sprite',
    settings: {
      targetPx: 64, scaleMethod: 'kcentroid', keepThinLines: 0.4,
      palette: { mode: 'auto', count: 12 },
      dither: { method: 'none' },
      cleanup: { removeStray: 1, hardAlpha: true, outline: { enabled: true, color: '#000000', mode: 'outside' } },
      bg: { enabled: true, mode: 'quick', tolerance: 0.12, edge: 0 },
    },
  },
  {
    id: 'render-3d',
    name: '3D Render',
    settings: {
      targetPx: 96, scaleMethod: 'kcentroid', keepThinLines: 0.25,
      palette: { mode: 'auto', count: 24 },
      dither: { method: 'none' },
      cleanup: { removeStray: 1, hardAlpha: true, outline: { enabled: true, color: '#101010', mode: 'outside' } },
      bg: { enabled: true, mode: 'quick', tolerance: 0.08 },
    },
  },
  {
    id: 'isometric-retro',
    name: 'Isometric Retro',
    settings: {
      targetPx: 128, scaleMethod: 'kcentroid',
      palette: { mode: 'auto', count: 32 },
      dither: { method: 'bayer2', strength: 0.5 },
      cleanup: { removeStray: 1, outline: { enabled: true, color: '#000000', mode: 'outside' } },
    },
  },
  {
    id: 'repair-ai',
    name: 'Repair AI pixel art',
    settings: {
      targetPx: 128, scaleMethod: 'pixelart', keepThinLines: 0,
      palette: { mode: 'auto', count: 24 },
      dither: { method: 'none' },
      cleanup: { removeStray: 0, hardAlpha: true, outline: { enabled: false } },
    },
  },
  {
    id: 'painted',
    name: 'Painted look',
    settings: {
      targetPx: 160, scaleMethod: 'kcentroid', keepThinLines: 0,
      filters: { kuwahara: 2, median: 1 },
      palette: { mode: 'auto', count: 32 },
      dither: { method: 'none', material: 0.4 },
      cleanup: { removeStray: 0, outline: { enabled: false } },
    },
  },
  {
    id: 'gameboy',
    name: 'Game Boy',
    settings: {
      targetPx: 128, scaleMethod: 'kcentroid', keepThinLines: 0.2,
      palette: { mode: 'preset', id: 'gb-dmg' },
      dither: { method: 'bayer4', strength: 0.8 },
      cleanup: { removeStray: 0, outline: { enabled: false } },
    },
  },
  {
    id: 'v1-look',
    name: 'Dither-heavy (v1 look)',
    settings: {
      targetPx: 128, scaleMethod: 'kcentroid', keepThinLines: 0,
      palette: { mode: 'auto', count: 24 },
      dither: { method: 'fs', strength: 1 },
      cleanup: { removeStray: 0, outline: { enabled: false } },
    },
  },
];

export function presetById(id) {
  return PRESETS.find((p) => p.id === id) || null;
}

const BARE = Symbol('bare flag');

export function commandLineText(settings, input = 'in.png', output = 'out.png') {
  const st = settings.stylize || {};
  const rows = [
    ['size', settings.targetPx],
    ['scale', settings.scaleMethod],
    ['work-scale', settings.workScale !== 4 ? settings.workScale : null],
    ['palette', settings.palette.mode === 'preset' ? settings.palette.id : settings.palette.mode],
    ['palette-colors', settings.palette.mode === 'custom' ? (settings.palette.colors || []).join(',') : null],
    ['colors', settings.palette.mode === 'auto' ? settings.palette.count : null],
    ['dither', settings.dither.method],
    ['strength', settings.dither.strength !== 1 ? settings.dither.strength : null],
    // direct colour ignores both, so printing them would only add noise
    ['dither-space', settings.palette.mode !== 'rgb15' && settings.dither.space !== 'srgb' ? settings.dither.space : null],
    ['hue-keep', settings.palette.mode !== 'rgb15' && settings.dither.material ? settings.dither.material : null],
    // 0 is a real value here (Style "etch" disables it), so compare to the default
    ['keep-thin', settings.keepThinLines !== DEFAULTS.keepThinLines ? settings.keepThinLines : null],
    ['median', settings.filters.median || null],
    ['kuwahara', settings.filters.kuwahara || null],
    ['bilateral', settings.filters.bilateral || null],
    ['blur', settings.filters.blur || null],
    ['sharpen', settings.filters.sharpen || null],
    ['edges', settings.filters.edges || null],
    ['expand-outline', settings.filters.outline || null],
    ['no-serpentine', settings.dither.serpentine === false ? BARE : null],
    ['bg-key', settings.bg.enabled ? settings.bg.mode : null],
    // the quick key uses the tolerance, edge and softness too, not just `color`
    ['bg-tolerance', settings.bg.enabled && (settings.bg.mode === 'color' || settings.bg.tolerance !== DEFAULTS.bg.tolerance)
      ? settings.bg.tolerance
      : null],
    ['bg-edge', settings.bg.enabled && settings.bg.edge ? settings.bg.edge : null],
    ['bg-softness', settings.bg.enabled && settings.bg.softness !== DEFAULTS.bg.softness ? settings.bg.softness : null],
    ['bg-color', settings.bg.enabled && settings.bg.mode === 'color' ? settings.bg.color : null],
    ['clean-strays', settings.cleanup.removeStray || null],
    ['no-hard-alpha', settings.cleanup.hardAlpha === false ? BARE : null],
    ['outline', settings.cleanup.outline.enabled ? settings.cleanup.outline.color : null],
    ['outline-inside', settings.cleanup.outline.enabled && settings.cleanup.outline.mode === 'inside' ? BARE : null],
    ['trim', settings.cleanup.trim ? BARE : null],
    ['saturate', st.saturate !== 1 && st.saturate != null ? st.saturate : null],
    ['posterize', st.posterize >= 2 ? st.posterize : null],
    ['posterize-bias', st.posterizeBias ? st.posterizeBias : null],
    ['hatch', st.hatch > 0 ? st.hatch : null],
    ['hatch-period', st.hatch > 0 && st.hatchPeriod !== 3 ? st.hatchPeriod : null],
    ['hatch-contour', st.hatch > 0 && st.hatchMode === 'contour' ? BARE : null],
    ['halftone', st.halftone > 0 ? st.halftone : null],
    ['halftone-angle', st.halftone > 0 && st.halftoneAngle !== 45 ? st.halftoneAngle : null],
    ['halftone-bleach', st.halftone > 0 && st.halftoneBleach !== 0.5 ? st.halftoneBleach : null],
    ['inklines', st.inklines > 0 ? st.inklines : null],
    ['scanlines', st.scanlines > 0 ? st.scanlines : null],
    ['tonemap', st.tonemap ? st.tonemap.map((hex) => String(hex).replace(/^#/, '')).join(',') : null],
    ['drop-shadow', st.shadow && (st.shadow.dx || st.shadow.dy)
      ? `${st.shadow.dx}x${st.shadow.dy}`
      : null],
    ['drop-shadow-strength', st.shadow && (st.shadow.dx || st.shadow.dy) && st.shadow.strength !== 0.45
      ? st.shadow.strength
      : null],
    ['drop-shadow-color', st.shadow && (st.shadow.dx || st.shadow.dy) && String(st.shadow.color).toLowerCase() !== '#000000'
      ? String(st.shadow.color).replace(/^#/, '')
      : null],
  ];
  const flags = rows
    .filter(([, v]) => v !== null && v !== undefined && v !== '' && v !== false)
    .map(([k, v]) => (v === BARE ? `--${k}` : `--${k} ${String(v).replace(/\s+/g, '-')}`))
    .join(' ');
  return `node cli.mjs ${input} ${output} ${flags}`;
}
