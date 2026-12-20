// Sprite-sheet layout and atlas metadata, shared by the CLI and the web app so a
// sheet and its JSON always describe the same pixels.
//
//   import { sheetLayout, buildAtlas } from './js/atlas.js';
//   const layout = sheetLayout(frames, columns, padding);
//   const atlas = buildAtlas({ frames, layout, image: 'fox_sheet.png', format: 'phaser' });

import { normalizeDuration } from './frames.js';

export const ATLAS_FORMATS = ['json', 'phaser', 'texturepacker'];

// Human-facing ranges are one-based and inclusive. Atlas indices start at zero.
export function parseAnimationRanges(text, count) {
  const tags = [];
  const names = new Set();
  for (const [i, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    const match = /^([^:]{1,80}):\s*(\d+)\s*-\s*(\d+)$/.exec(line.trim());
    const name = match?.[1].trim();
    const from = Number(match?.[2]);
    const to = Number(match?.[3]);
    if (!name || names.has(name) || from < 1 || to < from || to > count) {
      throw atlasError('Invalid animation range', 'INVALID_ANIMATION_RANGE', { line: i + 1 });
    }
    names.add(name);
    tags.push({ name, from: from - 1, to: to - 1, direction: 'forward' });
  }
  return tags;
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function atlasError(message, code, extra) {
  const error = new Error(message);
  error.code = code;
  if (extra) Object.assign(error, extra);
  return error;
}

/** Suggest a compact, near-square grid without exceeding the requested cap. */
export function suggestSheetColumns(frameCount, maxColumns = 8) {
  const count = Math.max(1, Math.floor(Number(frameCount) || 1));
  const cap = clamp(Math.floor(Number(maxColumns) || 8), 1, 64);
  return Math.min(cap, Math.ceil(Math.sqrt(count)));
}

/**
 * Cell geometry for a grid. Every cell is the largest frame plus `padding`, so a
 * sheet never mixes sprite sizes and no frame touches its neighbour.
 */
export function sheetLayout(frames, columns = 8, padding = 0) {
  if (!frames || !frames.length) throw new Error('sheetLayout needs at least one frame');
  const cellW = Math.max(...frames.map((f) => f.w));
  const cellH = Math.max(...frames.map((f) => f.h));
  const pad = Math.max(0, Math.round(padding));
  const cols = clamp(Math.round(columns) || 1, 1, 64);
  const rows = Math.ceil(frames.length / cols);
  // a padded cell carries the gap on every side, so the sheet stays a clean grid
  const stepX = cellW + pad;
  const stepY = cellH + pad;
  return {
    cols,
    rows,
    pad,
    cell: { w: cellW, h: cellH },
    step: { x: stepX, y: stepY },
    size: { w: cols * stepX, h: rows * stepY },
    /** Top-left corner of frame `i` inside the sheet, in sheet pixels. */
    origin(index) {
      const col = index % cols;
      const row = Math.floor(index / cols);
      return { x: col * stepX, y: row * stepY };
    },
  };
}

/**
 * Opaque bounding box of a frame (any alpha >= threshold). Frames without pixel
 * data — metadata-only callers and the CLI tests — are kept whole.
 */
export function alphaBounds(frame, threshold = 1) {
  const w = Math.max(1, Math.floor(Number(frame?.w) || 0));
  const h = Math.max(1, Math.floor(Number(frame?.h) || 0));
  const data = frame?.data;
  if (!data || data.length < w * h * 4) return { x: 0, y: 0, w, h };
  const cut = clamp(Math.round(Number(threshold) || 1), 1, 255);
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < h; y++) {
    const row = y * w * 4;
    for (let x = 0; x < w; x++) {
      if (data[row + x * 4 + 3] >= cut) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  // a fully transparent sprite still needs a 1×1 slot; metadata keeps its size
  if (maxX < 0) return { x: 0, y: 0, w: 1, h: 1 };
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

/**
 * Shelf-pack trimmed frames into the smallest sheet that fits `maxWidth`.
 * Deterministic for a given frame list. Placements are in source pixels; the
 * atlas scales them, so metadata and the drawn sheet always agree.
 */
export function packFrames(frames, { padding = 0, maxWidth = 2048, threshold = 1 } = {}) {
  if (!frames || !frames.length) throw new Error('packFrames needs at least one frame');
  const pad = clamp(Math.round(Number(padding) || 0), 0, 64);
  const limit = clamp(Math.round(Number(maxWidth) || 2048), 64, 8192);
  const items = frames.map((frame, index) => ({
    index,
    frame,
    bounds: alphaBounds(frame, threshold),
  }));
  items.sort((a, b) => b.bounds.h - a.bounds.h || b.bounds.w - a.bounds.w || a.index - b.index);

  const placed = [];
  let x = pad;
  let y = pad;
  let rowH = 0;
  let width = 0;
  for (const item of items) {
    const { bounds } = item;
    if (bounds.w + pad * 2 > limit) {
      const name = item.frame.name || `frame ${item.index + 1}`;
      throw atlasError(`${name}: ${bounds.w} px de largura não cabem em ${limit} px com padding de ${pad} px.`, 'PIXELMILL_ATLAS_FRAME_WIDTH', { entryName: name, width: bounds.w, limit, pad });
    }
    if (x + bounds.w + pad > limit && x > pad) {
      x = pad;
      y += rowH + pad;
      rowH = 0;
    }
    const frameW = Math.max(1, Math.floor(Number(item.frame.w) || bounds.w));
    const frameH = Math.max(1, Math.floor(Number(item.frame.h) || bounds.h));
    placed.push({
      index: item.index,
      x,
      y,
      w: bounds.w,
      h: bounds.h,
      sourceX: bounds.x,
      sourceY: bounds.y,
      sourceW: frameW,
      sourceH: frameH,
      trimmed: bounds.w !== frameW || bounds.h !== frameH || bounds.x !== 0 || bounds.y !== 0,
    });
    x += bounds.w + pad;
    rowH = Math.max(rowH, bounds.h);
    width = Math.max(width, x);
  }
  placed.sort((a, b) => a.index - b.index);
  const size = { w: Math.max(1, Math.min(limit, width)), h: Math.max(1, y + rowH + pad) };
  return {
    compact: true,
    pad,
    cols: 0,
    rows: 0,
    cell: { w: 0, h: 0 },
    step: { x: 0, y: 0 },
    size,
    placed,
    origin(index) {
      const p = placed[index];
      return p ? { x: p.x, y: p.y } : { x: 0, y: 0 };
    },
  };
}

function cleanFrameName(value, index) {
  const fallback = `frame_${String(index).padStart(3, '0')}`;
  const raw = String(value || '').split(/[\\/]/).pop() || fallback;
  const withoutExtension = raw.replace(/\.[^.\s]+(?=\s+\[\d+\]$|$)/, '');
  const cleaned = withoutExtension
    .replace(/[<>:"|?*\u0000-\u001f]/g, '_')
    .replace(/[. ]+$/g, '')
    .slice(0, 120);
  return cleaned || fallback;
}

function placeFrames(frames, layout, scale, uniqueNames) {
  const names = new Set();
  return frames.map((f, index) => {
    const compact = layout.compact && Array.isArray(layout.placed);
    const slot = compact ? layout.placed.find((p) => p.index === index) || layout.placed[index] : null;
    let w;
    let h;
    let x;
    let y;
    let trimmed = false;
    let spriteSourceSize;
    let sourceSize;
    if (slot) {
      w = slot.w * scale;
      h = slot.h * scale;
      x = slot.x * scale;
      y = slot.y * scale;
      trimmed = !!slot.trimmed;
      spriteSourceSize = { x: slot.sourceX * scale, y: slot.sourceY * scale, w, h };
      sourceSize = { w: slot.sourceW * scale, h: slot.sourceH * scale };
    } else {
      const origin = layout.origin(index);
      w = f.w * scale;
      h = f.h * scale;
      x = origin.x * scale + Math.floor((layout.step.x * scale - w) / 2);
      y = origin.y * scale + Math.floor((layout.step.y * scale - h) / 2);
      spriteSourceSize = { x: 0, y: 0, w, h };
      sourceSize = { w, h };
    }
    let name = f.name || `frame_${String(index).padStart(3, '0')}`;
    if (uniqueNames) {
      const base = cleanFrameName(name, index);
      name = base;
      let suffix = 2;
      while (names.has(name)) {
        const tail = `_${suffix++}`;
        name = `${base.slice(0, 120 - tail.length)}${tail}`;
      }
      names.add(name);
    }
    return { name, index, x, y, w, h, trimmed, spriteSourceSize, sourceSize };
  });
}

/**
 * Metadata for the sheet: one entry per frame, in sheet pixels, in the dialect
 * the target engine expects (`json` plain, `phaser` hash, `texturepacker` array).
 */
export function buildAtlas({
  frames,
  layout,
  image = 'sheet.png',
  format = 'json',
  scale = 1,
  fps = 12,
  tag = null,
  tags = [],
  uniqueNames = false,
}) {
  const placed = placeFrames(frames, layout, scale, uniqueNames);
  const size = { w: layout.size.w * scale, h: layout.size.h * scale };
  const cell = { w: layout.cell.w * scale, h: layout.cell.h * scale };
  const ms = Math.round(1000 / clamp(Number(fps) || 12, 1, 240));
  const durations = frames.map(frame => normalizeDuration(frame.duration) ?? ms);
  const customTiming = durations.some(duration => duration !== ms);

  const entries = placed.map((p) => ({
    filename: p.name,
    frame: { x: p.x, y: p.y, w: p.w, h: p.h },
    rotated: false,
    trimmed: p.trimmed,
    spriteSourceSize: p.spriteSourceSize,
    sourceSize: p.sourceSize,
    pivot: { x: 0.5, y: 0.5 },
    duration: durations[p.index],
  }));
  const packed = !!layout.compact;
  const frameTags = tags.length ? tags : tag ? [{ name: tag, from: 0, to: placed.length - 1, direction: 'forward' }] : [];

  const baseMeta = {
    app: 'PixelFoundry',
    version: '1.0',
    image,
    format: 'RGBA8888',
    size,
    scale: String(scale),
    packed,
    cell: packed ? null : cell,
    columns: packed ? 0 : layout.cols,
    rows: packed ? 0 : layout.rows,
    padding: layout.pad,
    frames: placed.length,
    fps: clamp(Number(fps) || 12, 1, 240),
  };

  if (format === 'phaser' || format === 'phaser3') {
    return {
      frames: Object.fromEntries(entries.map((e) => [
        e.filename,
        {
          frame: e.frame,
          rotated: false,
          trimmed: e.trimmed,
          spriteSourceSize: e.spriteSourceSize,
          sourceSize: e.sourceSize,
          pivot: e.pivot,
          ...(customTiming ? { duration: e.duration } : {}),
        },
      ])),
      meta: { ...baseMeta, frameTags },
    };
  }

  if (format === 'texturepacker' || format === 'aseprite') {
    return {
      frames: entries,
      meta: {
        ...baseMeta,
        smartupdate: '',
        frameTags,
      },
    };
  }

  return {
    meta: {
      ...baseMeta,
      cellSize: cell,
      sheet: size,
      frameMs: ms,
      tag: tags.length ? null : tag,
      ...(tags.length ? { frameTags } : {}),
    },
    frames: placed.map((p) => ({
      name: p.name,
      index: p.index,
      frame: { x: p.x, y: p.y, w: p.w, h: p.h },
      rotated: false,
      trimmed: p.trimmed,
      spriteSourceSize: p.spriteSourceSize,
      sourceSize: p.sourceSize,
      pivot: { x: 0.5, y: 0.5 },
      duration: durations[p.index],
    })),
  };
}

/** Cheap sanity check used by the tests: every frame sits inside the sheet. */
export function atlasProblems(atlas) {
  const problems = [];
  const meta = atlas.meta || {};
  const sheet = meta.sheet || meta.size;
  if (!sheet) return ['no sheet size in meta'];
  const list = Array.isArray(atlas.frames)
    ? atlas.frames
    : Object.entries(atlas.frames || {}).map(([name, f]) => ({ name, ...f }));
  if (!list.length) problems.push('no frames');
  for (const entry of list) {
    const f = entry.frame || {};
    if (!(f.w > 0 && f.h > 0)) problems.push(`${entry.name || entry.filename}: empty frame`);
    if (f.x < 0 || f.y < 0 || f.x + f.w > sheet.w || f.y + f.h > sheet.h) {
      problems.push(`${entry.name || entry.filename}: frame outside the sheet`);
    }
  }
  return problems;
}
