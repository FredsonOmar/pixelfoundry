// PixelFoundry — UI layer.

import { DITHER_METHODS, extractPalette } from './dither.js';
import { SCALE_METHODS } from './scale.js';
import { PALETTES, parsePaletteText } from './palettes.js';
import {
  makeSettings, convertFrame, PRESETS, commandLineText, paletteForFrames,
} from './pipeline.js';
import { rgbToHex } from './color.js';
import { STYLES } from './styles.js';
import { encodeGif, gifColourInfo } from './gif.js';
import {
  ATLAS_FORMATS, buildAtlas, packFrames, parseAnimationRanges, sheetLayout, suggestSheetColumns,
} from './atlas.js';
import { assertExportBitmap, assertGifExportFrames } from './export-limits.js';
import { advanceTimedPlayback } from './playback.js';
import {
  animationDurationMs, cleanFrameTitle, duplicateFrame, gifDelays, moveFrame,
  normalizeDuration, onionLayers, remapResults, removeFrame,
} from './frames.js';
import {
  assertProjectPixels, buildProjectDocument, MAX_PROJECT_BYTES, MAX_PROJECT_FILE_BYTES, MAX_PROJECT_FRAMES, MAX_PROJECT_PIXELS, parseProject,
} from './project.js';
import { createAutosaveStore } from './autosave.js';
import {
  addScenePreset, loadScenePresets, normalizeScenePreset, removeScenePreset, saveScenePresets,
} from './scene-presets.js';
import { planVariations, previewGroups, VARIATION_COUNTS, VARIATION_SCALES, variationFileName, variationManifest } from './variations.js';
import { buildZip } from './zip.js';
import {
  planVideoFrames, videoFrameSize, videoPixelBudget, VIDEO_DEFAULT_FRAMES, VIDEO_MAX_FRAMES,
} from './video-import.js';
import {
  applyTranslations, getLanguage, LANGUAGES, normalizeLanguage, onLanguageChange, setLanguage, t as tr,
} from './i18n.js';

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/* ------------------------------------------------------------------ state */

const state = {
  mode: 'image',        // 'image' | '3d'
  live3d: true,
  savedImageFrames: [],
  savedImageIndex: 0,
  frames: [],
  index: 0,
  settings: loadSettings(),
  results: new Map(),
  compare: false,
  split: 0.5,
  zoomMode: 'fit',
  zoom: 1,
  pan: { x: 0, y: 0 },
  playing: false,
  fps: 12,
  loop: true,
  stamp: 0,
  busy: false,
  dirty: false,
  revision: 0,
  onion: loadOnion(),
};

function loadOnion() {
  const fallback = { enabled: false, before: 1, after: 1, opacity: 0.35 };
  try {
    const saved = JSON.parse(localStorage.getItem('pixelmill.onion') || 'null');
    if (!saved || typeof saved !== 'object') return fallback;
    return {
      enabled: !!saved.enabled,
      before: clamp(Math.round(Number(saved.before) || 1), 0, 3),
      after: clamp(Math.round(Number(saved.after) || 1), 0, 3),
      opacity: clamp(Number(saved.opacity) || 0.35, 0.05, 0.9),
    };
  } catch { return fallback; }
}

function saveOnion() {
  try { localStorage.setItem('pixelmill.onion', JSON.stringify(state.onion)); } catch { /* private mode */ }
}

let sharedPaletteCache = { key: '', colors: null };
// the batch at output size, kept by the palette worker job (see sharedPaletteForFrames)
let paletteThumbCache = { key: '', thumbs: null };
// Index of the thumbnail currently being dragged by this page. External drags
// (files, text from another app) leave it null and must never reorder frames.
let frameDragIndex = null;
// Also tag the payload itself. `dragend` can be lost when the source thumb is
// replaced mid-drag, so a stale index alone is not proof of an internal drag.
const FRAME_DRAG_TYPE = 'application/x-pixelmill-frame';

const view = $('#view');
const vctx = view.getContext('2d');
const mini = $('#mini');
const mctx = mini.getContext('2d');
const checker = makeChecker();

/* --------------------------------------------------------------- helpers */

function getPath(obj, path) {
  return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
}
function setPath(obj, path, value) {
  const parts = path.split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    if (typeof cur[parts[i]] !== 'object' || cur[parts[i]] === null) cur[parts[i]] = {};
    cur = cur[parts[i]];
  }
  cur[parts[parts.length - 1]] = value;
}

function loadSettings() {
  try {
    const raw = localStorage.getItem('pixelmill.settings');
    if (raw) {
      const parsed = JSON.parse(raw);
      const merged = makeSettings(parsed);
      merged.filters = { ...merged.filters, ...(parsed.filters || {}) };
      merged.cleanup.outline = { ...merged.cleanup.outline, ...((parsed.cleanup || {}).outline || {}) };
      return merged;
    }
  } catch { /* ignore */ }
  return makeSettings({ palette: { mode: 'auto', count: 16 }, dither: { method: 'none' } });
}

let saveSettingsTimer = 0;
function saveSettings() {
  clearTimeout(saveSettingsTimer);
  saveSettingsTimer = setTimeout(() => {
    try { localStorage.setItem('pixelmill.settings', JSON.stringify(state.settings)); } catch { /* quota */ }
  }, 400);
}

function makeChecker() {
  const c = document.createElement('canvas');
  c.width = c.height = 16;
  const g = c.getContext('2d');
  g.fillStyle = '#25282d';
  g.fillRect(0, 0, 16, 16);
  g.fillStyle = '#1b1e22';
  g.fillRect(0, 0, 8, 8);
  g.fillRect(8, 8, 8, 8);
  return c;
}

function safeExportName(value) {
  const name = String(value || '')
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    .replace(/[. ]+$/g, '')
    .slice(0, 120);
  return name || 'pixelfoundry';
}

function localizedExportError(error) {
  const locale = getLanguage() === 'pt-BR' ? 'pt-BR' : 'en-US';
  const limit = Number(error?.limit);
  const formatted = Number.isFinite(limit) ? limit.toLocaleString(locale) : '';
  const megabytes = Number(error?.limitMB);
  const formattedMb = Number.isFinite(megabytes)
    ? megabytes.toLocaleString(locale, { maximumFractionDigits: 0 })
    : formatted;
  const entryName = error?.entryName || '';
  switch (error?.code) {
    case 'PIXELMILL_EXPORT_DIMENSIONS':
      return tr('The export has invalid dimensions.');
    case 'PIXELMILL_EXPORT_SIDE_LIMIT':
      return tr('The export exceeds the {limit} px side limit. Reduce the scale or grid.', { limit: formatted });
    case 'PIXELMILL_EXPORT_PIXEL_LIMIT':
      return tr('The export exceeds the {limit} pixel limit. Reduce the scale or grid.', { limit: formatted });
    case 'PIXELMILL_GIF_NO_FRAMES':
      return tr('There are no frames to export as a GIF.');
    case 'PIXELMILL_GIF_DIMENSION_LIMIT':
      return tr('The GIF exceeds the 65,535 px dimension limit.');
    case 'PIXELMILL_GIF_PIXEL_LIMIT':
      return tr('The GIF exceeds the {limit} pixel total. Reduce the scale or frame count.', { limit: formatted });
    case 'PIXELMILL_ATLAS_FRAME_WIDTH':
      return tr('The frame "{name}" is {width} px wide and does not fit the {limit} px sheet with {pad} px padding.', {
        name: entryName, width: Number(error.width) || 0, limit: formatted, pad: Number(error.pad) || 0,
      });
    case 'PIXELMILL_ZIP_EMPTY':
      return tr('The ZIP has no files.');
    case 'PIXELMILL_ZIP_ENTRY_EMPTY':
      return tr('A ZIP entry has no content.');
    case 'PIXELMILL_ZIP_ENTRY_TYPE':
      return tr('A ZIP entry must be text or bytes.');
    case 'PIXELMILL_ZIP_ENTRY_LIMIT':
      return tr('The ZIP entry "{name}" exceeds the {limit} MB limit.', { name: entryName, limit: formattedMb });
    case 'PIXELMILL_ZIP_TOTAL_LIMIT':
      return tr('The ZIP exceeds the {limit} MB total limit.', { limit: formattedMb });
    default:
      return error?.message || tr('Unknown error.');
  }
}

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

const BASE_TITLE = 'PixelFoundry — turn any image into clean pixel art';

/* ------------------------------------------------------------- projects */

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(reader.error || new Error(tr('Could not read the image.')));
    reader.readAsDataURL(blob);
  });
}

function localizedModelError(error) {
  switch (error?.code) {
    case 'PIXELMILL_MODEL_FORMAT':
      return tr('Unsupported model format: .{ext}', { ext: error.ext || '' });
    case 'PIXELMILL_MODEL_READ':
      return tr('The .{ext} model could not be read. It may be damaged or use an unsupported feature.', {
        ext: error.ext || '',
      });
    default:
      return error?.message || tr('Unknown error.');
  }
}

function localizedVideoError(error) {
  switch (error?.code) {
    case 'PIXELMILL_VIDEO_DURATION':
      return tr('The video has no usable duration.');
    case 'PIXELMILL_VIDEO_RANGE_SHORT':
      return tr('The selected range is too short for this FPS.');
    case 'PIXELMILL_VIDEO_RANGE_ORDER':
      return tr('The end must come after the start.');
    case 'PIXELMILL_VIDEO_SIZE':
      return tr('The video did not report a valid size.');
    default:
      return error?.message || tr('Adjust the range.');
  }
}

/**
 * The project fps cannot represent the requested rate when the frame cap
 * reduced the sample count. Playback must use the actual samples-per-second
 * so a 120-frame excerpt of a 60 s clip still lasts 60 s after import.
 */
function videoPlaybackFps(plan) {
  const effective = Number(plan?.effectiveFps);
  const fallback = Number(plan?.fps) || 12;
  return clamp(Math.round(Number.isFinite(effective) && effective > 0 ? effective : fallback), 1, 60);
}

function localizedVariationError(error) {
  switch (error?.code) {
    case 'PIXELMILL_VARIATIONS_STYLE':
      return tr('Choose at least one style.');
    case 'PIXELMILL_VARIATIONS_COUNT':
      return tr('Choose at least one colour count.');
    case 'PIXELMILL_VARIATIONS_SCALE':
      return tr('Choose at least one scale.');
    case 'PIXELMILL_VARIATIONS_LIMIT':
      return tr('The plan exceeds the {limit}-variation limit; reduce styles, colours or scales.', {
        limit: Number(error.limit) || 32,
      });
    default:
      return error?.message || tr('Choose at least one option.');
  }
}

function localizedProjectError(error) {
  const n = Number(error?.n) || 0;
  const count = Number(error?.count) || 0;
  const limit = Number(error?.limit) || 600;
  switch (error?.code) {
    case 'PIXELMILL_PROJECT_EMPTY':
      return tr('The project has no frames to save.');
    case 'PIXELMILL_PROJECT_FRAME_LIMIT':
      return tr('The project has {n} frames; the limit is {limit}.', { n: count, limit });
    case 'PIXELMILL_PROJECT_JSON':
      return tr('This project file is not valid JSON.');
    case 'PIXELMILL_PROJECT_INVALID':
      return tr('This is not a valid project file.');
    case 'PIXELMILL_PROJECT_FORMAT':
      return tr('This file is not a PixelFoundry project.');
    case 'PIXELMILL_PROJECT_VERSION':
      return tr('Invalid project version.');
    case 'PIXELMILL_PROJECT_NEWER':
      return tr('This project was created by a newer PixelFoundry (v{version}); this is v{current}.', {
        version: Number(error.version) || 0, current: Number(error.current) || 1,
      });
    case 'PIXELMILL_PROJECT_SETTINGS':
      return tr('The project has no valid settings.');
    case 'PIXELMILL_PROJECT_NO_FRAMES':
      return tr('The project has no frames.');
    case 'PIXELMILL_PROJECT_FRAME':
      return tr('Frame {n} is invalid.', { n });
    case 'PIXELMILL_PROJECT_IMAGE':
      return tr('Frame {n}: the image is missing or corrupt.', { n });
    case 'PIXELMILL_PROJECT_PIXELS':
      return tr('The project exceeds the {limit} pixel limit; reduce the number or size of frames.', {
        limit: (Number(error.limit) || MAX_PROJECT_PIXELS).toLocaleString(),
      });
    case 'PIXELMILL_PROJECT_TOO_LARGE':
      return tr('The project is too large to save or open safely.');
    case 'PIXELMILL_PROJECT_PNG':
      return tr('Frame {n}: the data is not a PNG.', { n });
    default:
      return error?.message || tr('Unknown error.');
  }
}

/* Crash recovery: a debounced IndexedDB journal of the current project. */
const AUTOSAVE_DELAY = 2500;
const autosaveStore = createAutosaveStore();
let autosaveTimer = 0;
let autosaveGeneration = 0;
let autosaveWarningShown = false;

async function projectDocumentFromState({ frames: sourceFrames = state.frames, index = state.index } = {}) {
  // Snapshot first: encoding yields, and the user may edit or replace frames meanwhile.
  // Project settings are the parked batch's own settings; a transparent 3D
  // backdrop only overrides conversion/export, it must not rewrite them.
  const snapshot = captureExportSnapshot({ withPalette: false, frames: sourceFrames, index, settings: state.settings });
  const source = snapshot.frames.map((frame) => ({ ...frame }));
  const fps = snapshot.fps;
  const loop = snapshot.loop;
  try {
    assertProjectPixels(snapshot.frames);
    const frames = [];
    for (const frame of source) {
      let canvas = frame.canvas;
      let temporary = false;
      if (!canvas) {
        canvas = canvasFromImageData(frame);
        temporary = true;
      }
      try {
        const blob = await canvasToBlob(canvas, 'image/png');
        frames.push({ name: frame.name, duration: frame.duration ?? null, png: await blobToBase64(blob) });
      } finally {
        if (temporary) { canvas.width = 0; canvas.height = 0; }
      }
    }
    return buildProjectDocument({
      settings: snapshot.settings,
      fps,
      loop,
      index: snapshot.index,
      frames,
    });
  } finally {
    releaseExportSnapshot(snapshot);
  }
}

function cancelAutosave() {
  autosaveGeneration++;
  clearTimeout(autosaveTimer);
  autosaveTimer = 0;
}

/** Drop the journal before a replacement; the old batch is no longer recoverable. */
function resetAutosaveJournal() {
  cancelAutosave();
  void autosaveStore.clear().catch(warnAutosaveUnavailable);
}

function scheduleAutosave() {
  autosaveGeneration++;
  clearTimeout(autosaveTimer);
  autosaveTimer = 0;
  // In 3D the journal follows the parked image batch, never the transient
  // live/frozen render. This keeps an unsaved batch recoverable while the
  // user is working with a model.
  const sourceFrames = state.mode === '3d' ? state.savedImageFrames : state.frames;
  if (!sourceFrames.length) return;
  autosaveTimer = setTimeout(() => {
    autosaveTimer = 0;
    const generation = autosaveGeneration;
    void writeAutosave(generation);
  }, AUTOSAVE_DELAY);
}

function warnAutosaveUnavailable(error) {
  console.warn('PixelFoundry autosave unavailable:', error);
  if (autosaveWarningShown) return;
  autosaveWarningShown = true;
  showAppNotice(tr('Autosave is unavailable; save the project manually.'), { kind: 'warning' });
}

async function writeAutosave(generation) {
  const sourceFrames = state.mode === '3d' ? state.savedImageFrames : state.frames;
  const sourceIndex = state.mode === '3d' ? state.savedImageIndex : state.index;
  if (generation !== autosaveGeneration || !state.dirty || !sourceFrames.length) return;
  let json;
  try {
    const doc = await projectDocumentFromState({ frames: sourceFrames, index: sourceIndex });
    json = JSON.stringify(doc);
  } catch (error) {
    // A project too large to open is not a usable recovery point either.
    if (error?.code === 'PIXELMILL_PROJECT_TOO_LARGE') {
      // A newer edit may have already produced a valid, smaller recovery
      // point while these PNGs were encoding. Only clear when this snapshot is
      // still the current one; otherwise the old clear could erase the newer
      // save when both operations reach the serial autosave queue.
      if (generation === autosaveGeneration && state.dirty) {
        await autosaveStore.clear().catch(() => {});
      }
      return;
    }
    console.warn('PixelFoundry autosave skipped:', error);
    return;
  }
  // A snapshot that cannot be opened again is not a recovery point. A manual
  // save may have completed while the PNGs were encoding.
  if (generation !== autosaveGeneration || !state.dirty) return;
  if (json.length > MAX_PROJECT_BYTES) {
    if (generation === autosaveGeneration && state.dirty) {
      await autosaveStore.clear().catch(() => {});
    }
    return;
  }
  try {
    await autosaveStore.save(json);
  } catch (error) {
    warnAutosaveUnavailable(error);
  }
}

function autosaveTime(savedAt) {
  const date = new Date(savedAt);
  try {
    return date.toLocaleString(getLanguage() === 'pt-BR' ? 'pt-BR' : 'en-US', {
      dateStyle: 'medium', timeStyle: 'short',
    });
  } catch {
    return date.toLocaleString();
  }
}

function showRecoveryModal(doc, record) {
  const when = autosaveTime(record.savedAt);
  const body = document.createElement('div');
  const note = document.createElement('p');
  note.className = 'note';
  note.textContent = tr('An unsaved project from {time} with {n} frame(s) was found.', {
    time: when, n: doc.frames.length,
  });
  body.append(note);
  let generation = 0;
  let busy = false;
  let discardBtn;
  let recoverBtn;
  const discard = async () => {
    if (busy) return;
    busy = true;
    if (discardBtn) discardBtn.disabled = true;
    if (recoverBtn) recoverBtn.disabled = true;
    await autosaveStore.clear().catch((error) => console.warn('PixelFoundry autosave clear failed:', error));
    if (generation === modalGeneration) closeModal();
  };
  const recover = async () => {
    if (busy) return;
    busy = true;
    if (discardBtn) discardBtn.disabled = true;
    if (recoverBtn) recoverBtn.disabled = true;
    note.dataset.i18n = 'Recovering…';
    note.textContent = tr('Recovering…');
    try {
      const decoded = await decodeProjectDocument(doc);
      if (generation !== modalGeneration) {
        // The dialog was closed while the PNG payloads decoded. Release the
        // canvases explicitly; otherwise a large recovery point stays alive
        // until the next GC pass.
        releaseUnusedFrames(decoded);
        return;
      }
      await applyProjectDocument(doc, decoded, { dirty: true });
      if (generation !== modalGeneration) return;
      closeModal();
      showAppNotice(tr('Recovered {n} frame(s) from {time}.', { n: decoded.length, time: when }), { kind: 'success' });
    } catch (error) {
      if (generation !== modalGeneration) return;
      closeModal();
      showAppNotice(tr('Invalid project: {message}', { message: localizedProjectError(error) }), { kind: 'error' });
    }
  };
  const footer = document.createElement('div');
  discardBtn = button(tr('Discard'), discard);
  recoverBtn = button(tr('Recover'), recover, 'btn primary');
  footer.append(discardBtn, recoverBtn);
  openModal(tr('Recover unsaved project?'), body, footer);
  generation = modalGeneration;
}

async function checkAutosave() {
  let record;
  try {
    record = await autosaveStore.load();
  } catch (error) {
    warnAutosaveUnavailable(error);
    return;
  }
  // A slow IndexedDB read must not drop the recovery dialog over work the user
  // has already started. Keep the journal for the next visit instead.
  if (!record || state.frames.length || state.dirty || activeImport
    || state.mode === '3d' || !$('#modal').hidden || modalGeneration > 0
    || sampleImageGeneration > 0 || videoLoadGeneration > 0
    || modelLoadGeneration > 0 || projectLoadGeneration > 0) return;
  let doc;
  try {
    doc = parseProject(record.json);
  } catch (error) {
    console.warn('PixelFoundry autosave is invalid:', error);
    void autosaveStore.clear().catch(() => {});
    return;
  }
  showRecoveryModal(doc, record);
}

async function saveProject() {
  const sourceFrames = state.mode === '3d' ? state.savedImageFrames : state.frames;
  const sourceIndex = state.mode === '3d' ? state.savedImageIndex : state.index;
  if (!sourceFrames.length) {
    showAppNotice(tr('Nothing to save: import an image first.'), { kind: 'warning' });
    return;
  }
  const revision = state.revision;
  try {
    const doc = await projectDocumentFromState({ frames: sourceFrames, index: sourceIndex });
    const json = JSON.stringify(doc);
    if (json.length > MAX_PROJECT_BYTES) {
      const error = new Error('The project is too large to save safely.');
      error.code = 'PIXELMILL_PROJECT_TOO_LARGE';
      throw error;
    }
    const base = safeExportName(doc.frames[0]?.name || 'pixelfoundry');
    download(new Blob([json], { type: 'application/json' }), `${base}.pixelfoundry.json`);
    if (state.revision !== revision) {
      showAppNotice(tr('Project saved, but newer changes are still unsaved.'), { kind: 'info' });
      return;
    }
    cancelAutosave();
    await autosaveStore.clear().catch((error) => console.warn('PixelFoundry autosave clear failed:', error));
    if (state.revision !== revision) {
      touchProject();
      showAppNotice(tr('Project saved, but newer changes are still unsaved.'), { kind: 'info' });
      return;
    }
    state.dirty = false;
    document.title = BASE_TITLE;
    showAppNotice(tr('Project saved with {n} frame(s).', { n: doc.frames.length }), { kind: 'success' });
  } catch (error) {
    showAppNotice(tr('Could not save the project: {message}', { message: localizedProjectError(error) }), { kind: 'error' });
  }
}

async function decodeProjectDocument(doc) {
  const decoded = [];
  let pixels = 0;
  try {
    for (let i = 0; i < doc.frames.length; i++) {
      const item = doc.frames[i];
      const binary = atob(item.png);
      const bytes = new Uint8Array(binary.length);
      for (let k = 0; k < binary.length; k++) bytes[k] = binary.charCodeAt(k);
      const blob = new Blob([bytes], { type: 'image/png' });
      const frames = await decodeFile(new File([blob], `${item.name}.png`, { type: 'image/png' }), { maxPixels: MAX_IMPORT_PIXELS - pixels });
      const frame = frames[0];
      frame.name = item.name;
      frame.duration = item.duration;
      pixels += frame.w * frame.h;
      decoded.push(frame);
    }
  } catch (error) {
    releaseUnusedFrames(decoded);
    throw error;
  }
  return decoded;
}

async function applyProjectDocument(doc, decoded, { dirty = false } = {}) {
  const oldFrames = [...state.frames, ...state.savedImageFrames];
  if (liveShot) oldFrames.push(liveShot);
  cancelAutosave();
  cancelActiveImport();
  sampleImageGeneration++;
  modelLoadGeneration++;
  // A slow palette file must not repaint the settings of the newly opened project.
  paletteImportGeneration++;
  if (state.mode === '3d') await setMode3d(false);
  cancelActiveImport();
  state.settings = makeSettings(doc.settings);
  resetHistory();
  state.fps = doc.fps;
  $('#fps').value = String(doc.fps);
  state.loop = doc.loop;
  $('#loop').checked = doc.loop;
  syncControls();
  state.frames = decoded;
  state.index = doc.index;
  resetViewport();
  state.results.clear();
  state.savedImageFrames = decoded.slice();
  state.savedImageIndex = state.index;
  liveShot = null;
  pinPalette = null;
  sharedPaletteCache = { key: '', colors: null };
  afterFramesChanged();
  releaseUnusedFrames(oldFrames);
  if (dirty) {
    markDirty();
  } else {
    cancelAutosave();
    state.dirty = false;
    document.title = BASE_TITLE;
    await autosaveStore.clear().catch((error) => console.warn('PixelFoundry autosave clear failed:', error));
  }
}

let projectLoadGeneration = 0;

async function openProjectFile(file) {
  if (!file) return;
  const generation = ++projectLoadGeneration;
  cancelPendingVideoImport();
  if (file.size > MAX_PROJECT_FILE_BYTES) {
    const error = new Error('The project is too large to save or open safely.');
    error.code = 'PIXELMILL_PROJECT_TOO_LARGE';
    showAppNotice(tr('Invalid project: {message}', { message: localizedProjectError(error) }), { kind: 'error' });
    return;
  }
  let doc;
  try {
    doc = parseProject(await file.text());
  } catch (error) {
    if (generation !== projectLoadGeneration) return;
    showAppNotice(tr('Invalid project: {message}', { message: localizedProjectError(error) }), { kind: 'error' });
    return;
  }
  if (generation !== projectLoadGeneration) return;
  const revision = state.revision;
  const unsaved = unsavedBatchCount();
  if (state.dirty && unsaved && !window.confirm(tr('Opening a project replaces the current unsaved batch of {n} frame(s). Continue?', { n: unsaved }))) return;
  let decoded;
  try {
    decoded = await decodeProjectDocument(doc);
  } catch (error) {
    if (generation !== projectLoadGeneration) return;
    showAppNotice(tr('Invalid project: {message}', { message: localizedProjectError(error) }), { kind: 'error' });
    return;
  }
  // A newer project choice wins; never let an older decode land on top.
  if (generation !== projectLoadGeneration) {
    releaseUnusedFrames(decoded);
    return;
  }
  // The file is decoded after a delay: if the user edited during that time,
  // ask again rather than silently discarding those newer edits.
  if (state.revision !== revision && state.dirty && unsavedBatchCount()
    && !window.confirm(tr('Opening a project replaces the current unsaved batch of {n} frame(s). Continue?', { n: unsavedBatchCount() }))) {
    releaseUnusedFrames(decoded);
    return;
  }
  await applyProjectDocument(doc, decoded);
  showAppNotice(tr('Project opened: {n} frame(s), {fps} fps.', { n: decoded.length, fps: doc.fps }), { kind: 'success' });
}

function canvasFromImageData(img) {
  const c = document.createElement('canvas');
  c.width = img.w;
  c.height = img.h;
  c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(img.data), img.w, img.h), 0, 0);
  return c;
}

/* ----------------------------------------------------------- image input */

const MAX_IMAGE_PIXELS = 32_000_000;
const MAX_IMPORT_PIXELS = 64_000_000;
const MAX_GIF_FRAMES = 300;
const MAX_GIF_PIXELS = 48_000_000;

function checkImageSize(width, height, limit, label) {
  const pixels = width * height;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || !Number.isSafeInteger(pixels)) {
    throw new Error(tr('Invalid image dimensions.'));
  }
  if (pixels > limit) {
    const locale = getLanguage() === 'pt-BR' ? 'pt-BR' : 'en-US';
    throw new Error(tr('{w} × {h} exceeds the {limit} pixel limit per import.', { w: width, h: height, limit: limit.toLocaleString(locale) }));
  }
  return pixels;
}

async function decodeFile(file, { maxPixels = MAX_IMAGE_PIXELS } = {}) {
  const type = file.type || '';
  if (type === 'image/gif' && 'ImageDecoder' in window) {
    let decoder;
    try {
      const data = new Uint8Array(await file.arrayBuffer());
      decoder = new ImageDecoder({ data, type: 'image/gif' });
      await decoder.tracks.ready;
      const count = decoder.tracks.selectedTrack?.frameCount || 1;
      if (count > MAX_GIF_FRAMES) {
        const error = new Error(tr('GIF has {n} frames; the limit is {max}.', { n: count, max: MAX_GIF_FRAMES }));
        error.code = 'PIXELMILL_IMAGE_LIMIT';
        throw error;
      }
      const out = [];
      let totalPixels = 0;
      try {
        for (let i = 0; i < count; i++) {
          const { image } = await decoder.decode({ frameIndex: i });
          try {
            const framePixels = checkImageSize(image.displayWidth, image.displayHeight, MAX_IMAGE_PIXELS, file.name);
            totalPixels += framePixels;
            if (totalPixels > Math.min(MAX_GIF_PIXELS, maxPixels)) {
              const locale = getLanguage() === 'pt-BR' ? 'pt-BR' : 'en-US';
              const error = new Error(tr('Animation exceeds the {limit} pixel limit in the batch.', { limit: Math.min(MAX_GIF_PIXELS, maxPixels).toLocaleString(locale) }));
              error.code = 'PIXELMILL_IMAGE_LIMIT';
              throw error;
            }
            const c = document.createElement('canvas');
            c.width = image.displayWidth;
            c.height = image.displayHeight;
            c.getContext('2d').drawImage(image, 0, 0);
            out.push(frameFromCanvas(c, `${file.name} [${i + 1}]`));
          } finally {
            image.close();
          }
        }
      } catch (error) {
        for (const frame of out) { frame.canvas.width = 0; frame.canvas.height = 0; }
        if (error?.code === 'PIXELMILL_IMAGE_LIMIT') throw error;
        throw error;
      }
      if (out.length) return out;
    } catch (error) {
      if (error?.code === 'PIXELMILL_IMAGE_LIMIT') throw error;
      /* fall through to single frame */
    } finally {
      decoder?.close();
    }
  }
  const bmp = await createImageBitmap(file);
  try {
    checkImageSize(bmp.width, bmp.height, Math.min(MAX_IMAGE_PIXELS, maxPixels), file.name);
    const c = document.createElement('canvas');
    c.width = bmp.width;
    c.height = bmp.height;
    c.getContext('2d').drawImage(bmp, 0, 0);
    return [frameFromCanvas(c, file.name)];
  } finally {
    bmp.close?.();
  }
}

function frameFromCanvas(canvas, name) {
  const g = canvas.getContext('2d', { willReadFrequently: true });
  const d = g.getImageData(0, 0, canvas.width, canvas.height);
  // Own a private canvas: callers (video sampling, sheet cutting) reuse their
  // scratch canvas, and frames must survive that plus any later reset.
  const copy = document.createElement('canvas');
  copy.width = canvas.width;
  copy.height = canvas.height;
  copy.getContext('2d').putImageData(d, 0, 0);
  return {
    name,
    w: canvas.width,
    h: canvas.height,
    data: d.data,
    canvas: copy,
  };
}

function frameFromImageData(img, name) {
  const canvas = canvasFromImageData(img);
  return { name, w: img.w, h: img.h, data: img.data, canvas };
}

/** Path a file was dropped from: `webkitRelativePath` for folders, plain name otherwise. */
const filePath = (file) => file.webkitRelativePath || file.relPath || file.name;

let filePickerIntent = 'replace';
function openImagePicker(intent = 'replace') {
  filePickerIntent = intent;
  $('#file-input').click();
}

/** 'view_9.png' before 'view_10.png'; plain sort gets this wrong. */
const naturalCompare = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });

let noticeTimer = 0;
let activeImport = null;

/** Opening another project wins over an image import that is still decoding. */
function cancelActiveImport() {
  if (!activeImport) return;
  activeImport.cancelled = true;
  activeImport = null;
  clearTimeout(noticeTimer);
  $('#app-notice').replaceChildren();
  $('#app-notice').hidden = true;
}
const exportFrameLeases = new Map();
function releaseFrameStorage(frame) {
  if (frame.canvas) {
    frame.canvas.width = 0;
    frame.canvas.height = 0;
    frame.canvas = null;
  }
  frame.data = null;
}

function releaseUnusedFrames(frames) {
  const retained = new Set([...state.frames, ...state.savedImageFrames, ...exportFrameLeases.keys()]);
  if (liveShot) retained.add(liveShot);
  for (const frame of frames) {
    if (frame && !retained.has(frame)) releaseFrameStorage(frame);
  }
}

function discardDecodedFrames(frames) {
  for (const frame of frames) releaseFrameStorage(frame);
  frames.length = 0;
}

function showAppNotice(message, { kind = 'warning', details = [], progress = null, persistent = false, cancelAction = null, owner = null } = {}) {
  const notice = $('#app-notice');
  notice.replaceChildren();
  notice.dataset.kind = kind;
  // Errors interrupt; progress and success wait for a pause in speech.
  notice.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  notice.setAttribute('aria-live', kind === 'error' ? 'assertive' : 'polite');
  const summary = document.createElement('div');
  summary.className = 'notice-summary';
  summary.textContent = message;
  notice.append(summary);
  if (cancelAction) {
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'notice-cancel';
    cancel.textContent = tr('Cancel');
    cancel.setAttribute('aria-label', tr('Cancel import'));
    cancel.addEventListener('click', cancelAction, { once: true });
    notice.append(cancel);
  }
  if (progress) {
    const track = document.createElement('div');
    track.className = 'notice-progress';
    track.setAttribute('aria-hidden', 'true');
    const fill = document.createElement('span');
    fill.style.setProperty('--progress', `${Math.round(progress.value / Math.max(1, progress.total) * 100)}%`);
    track.append(fill);
    notice.append(track);
  }
  if (details.length) {
    const list = document.createElement('ul');
    for (const detail of details.slice(0, 5)) {
      const item = document.createElement('li');
      item.textContent = detail;
      list.append(item);
    }
    if (details.length > 5) {
      const item = document.createElement('li');
      item.textContent = tr('and {n} more file(s)', { n: details.length - 5 });
      list.append(item);
    }
    notice.append(list);
  }
  notice.hidden = false;
  clearTimeout(noticeTimer);
  if (!persistent) noticeTimer = setTimeout(() => {
    if (!owner || activeImport === owner) notice.hidden = true;
  }, kind === 'error' ? 10000 : 7000);
}

async function addFiles(fileList, { replace = false } = {}) {
  const files = Array.from(fileList || []).filter(
    (f) => f.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(f.name),
  );
  if (!files.length) return;
  cancelPendingVideoImport();
  modelLoadGeneration++;
  sampleImageGeneration++;
  // In 3D the parked batch owns the images, while state.frames may only hold
  // the transient live view. Ask before leaving 3D, so cancelling keeps the
  // user in the model panel with its captured views intact.
  const batchFrames = state.mode === '3d' ? state.savedImageFrames : state.frames;
  if (replace && batchFrames.length && state.dirty
    && !window.confirm(tr('Importing new images replaces the current unsaved batch of {n} frame(s). Continue?', { n: batchFrames.length }))) {
    return;
  }
  if (state.mode === '3d') await setMode3d(false);
  files.sort((a, b) => naturalCompare(filePath(a), filePath(b)));
  const baseFrames = replace ? 0 : state.frames.length;
  const basePixels = replace ? 0 : state.frames.reduce((sum, frame) => sum + frame.w * frame.h, 0);
  if (baseFrames >= MAX_PROJECT_FRAMES) {
    showAppNotice(tr('The project has {n} frames; the limit is {limit}.', { n: baseFrames, limit: MAX_PROJECT_FRAMES }), { kind: 'warning' });
    return;
  }
  if (basePixels >= MAX_PROJECT_PIXELS) {
    showAppNotice(tr('The current batch uses the {limit} pixel limit; remove frames before adding more.', { limit: MAX_PROJECT_PIXELS.toLocaleString() }), { kind: 'warning' });
    return;
  }
  if (files.length > MAX_PROJECT_FRAMES - baseFrames) {
    showAppNotice(tr('The import would exceed the {limit}-frame project limit; the current batch was kept.', { limit: MAX_PROJECT_FRAMES }), { kind: 'warning' });
    return;
  }
  const revision = state.revision;
  if (activeImport) activeImport.cancelled = true;
  const token = { cancelled: false };
  activeImport = token;
  const decoded = [];
  const failures = [];
  let decodedPixels = basePixels;
  let processed = 0;
  const showProgress = (message) => {
    if (activeImport !== token) return;
    showAppNotice(message, {
      kind: 'info', persistent: true, owner: token,
      progress: { value: processed, total: files.length },
      cancelAction: token.cancelled ? null : () => {
        if (activeImport !== token || token.cancelled) return;
        token.cancelled = true;
        showProgress(tr('Cancelling after the current file…'));
      },
    });
  };
  clearTimeout(noticeTimer);
  showProgress(tr('Importing {n} file(s)…', { n: files.length }));
  for (const f of files) {
    if (token.cancelled || activeImport !== token) break;
    const path = filePath(f);
    // a folder drop is a frame sequence: show where each frame came from
    const label = path === f.name ? f.name : path.split(/[\\/]/).slice(-2).join('/');
    try {
      const frames = await decodeFile(f, { maxPixels: MAX_PROJECT_PIXELS - decodedPixels });
      if (!token.cancelled && baseFrames + decoded.length + frames.length > MAX_PROJECT_FRAMES) {
        discardDecodedFrames(decoded);
        for (const frame of frames) releaseFrameStorage(frame);
        activeImport = null;
        showAppNotice(tr('The import would exceed the {limit}-frame project limit; the current batch was kept.', { limit: MAX_PROJECT_FRAMES }), { kind: 'warning' });
        return;
      }
      for (const frame of frames) {
        decoded.push({ ...frame, name: frame.name.includes('[') ? frame.name : label });
        decodedPixels += frame.w * frame.h;
      }
    } catch (error) {
      failures.push(`${path}: ${error?.message || tr('invalid format or unreadable file')}`);
    } finally {
      processed++;
      const current = path.split(/[\\/]/).pop();
      showProgress(token.cancelled
        ? tr('Cancelling after the current file…')
        : tr('Importing {n}/{m}: {name}', { n: processed, m: files.length, name: current }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
  if (activeImport !== token) {
    discardDecodedFrames(decoded);
    return;
  }
  activeImport = null;
  if (token.cancelled) {
    discardDecodedFrames(decoded);
    showAppNotice(tr('Import cancelled. The current batch was kept.'), { kind: 'warning' });
    return;
  }
  if (!decoded.length) {
    showAppNotice(tr('Could not open {n} file(s). The current batch was kept.', { n: files.length }), { kind: 'error', details: failures.length ? failures : [tr('Unsupported format or invalid image.')] });
    return;
  }
  // The batch may have changed while the files decoded. Do not replace newer
  // unsaved work without asking again, just like opening a project.
  if (replace && state.revision !== revision && state.dirty && unsavedBatchCount()
    && !window.confirm(tr('Importing new images replaces the current unsaved batch of {n} frame(s). Continue?', { n: state.frames.length }))) {
    discardDecodedFrames(decoded);
    activeImport = null;
    showAppNotice(tr('Import cancelled. The current batch was kept.'), { kind: 'warning' });
    return;
  }
  if (!replace) {
    // Edits during the decode may have filled the remaining budget; re-check
    // against the live batch before appending anything.
    const currentPixels = state.frames.reduce((sum, frame) => sum + frame.w * frame.h, 0);
    if (state.frames.length + decoded.length > MAX_PROJECT_FRAMES) {
      discardDecodedFrames(decoded);
      activeImport = null;
      showAppNotice(tr('The import would exceed the {limit}-frame project limit; the current batch was kept.', { limit: MAX_PROJECT_FRAMES }), { kind: 'warning' });
      return;
    }
    const importPixels = decoded.reduce((sum, frame) => sum + frame.w * frame.h, 0);
    if (currentPixels + importPixels > MAX_PROJECT_PIXELS) {
      discardDecodedFrames(decoded);
      activeImport = null;
      showAppNotice(tr('The import would exceed the {limit} pixel project limit; the current batch was kept.', { limit: MAX_PROJECT_PIXELS.toLocaleString() }), { kind: 'warning' });
      return;
    }
  }
  const oldFrames = [];
  const firstNew = replace && !token.cancelled ? 0 : state.frames.length;
  if (replace && !token.cancelled) {
    resetAutosaveJournal();
    oldFrames.push(...state.frames);
    if (state.mode === 'image') {
      oldFrames.push(...state.savedImageFrames);
      state.savedImageFrames = [];
      if (liveShot) oldFrames.push(liveShot);
      liveShot = null;
      pinPalette = null;
    }
    state.frames = [];
  }
  if (replace) resetViewport();
  state.frames.push(...decoded);
  state.index = Math.min(firstNew, state.frames.length - 1);
  afterFramesChanged();
  releaseUnusedFrames(oldFrames);
  if (token.cancelled) {
    const skipped = files.length - processed;
    let result = tr('Import cancelled: {n} file(s) loaded.', { n: decoded.length });
    if (skipped) result += ` ${tr('{n} file(s) not processed.', { n: skipped })}`;
    if (failures.length) result += ` ${tr('{n} ignored.', { n: failures.length })}`;
    showAppNotice(result, { kind: 'warning', details: failures });
  } else if (failures.length) showAppNotice(tr('{n} file(s) loaded; {m} ignored.', { n: decoded.length, m: failures.length }), { details: failures });
  else {
    clearTimeout(noticeTimer);
    $('#app-notice').replaceChildren();
    $('#app-notice').hidden = true;
  }
}

function seekVideo(video, time) {
  return new Promise((resolve, reject) => {
    let timer = null;
    const done = () => {
      clearTimeout(timer);
      video.removeEventListener('seeked', done);
      video.removeEventListener('error', failed);
      resolve();
    };
    const failed = () => {
      clearTimeout(timer);
      video.removeEventListener('seeked', done);
      video.removeEventListener('error', failed);
      reject(new Error(tr('The browser could not read that point of the video.')));
    };
    if (Math.abs(video.currentTime - time) < 1e-4 && video.readyState >= 2) {
      done();
      return;
    }
    timer = setTimeout(failed, 10000);
    video.addEventListener('seeked', done, { once: true });
    video.addEventListener('error', failed, { once: true });
    try {
      video.currentTime = time;
    } catch {
      failed();
    }
  });
}

function openVideoImport(file) {
  if (!file) return;
  cancelPendingVideoImport();
  const generation = videoLoadGeneration;
  cancelActiveImport();
  sampleImageGeneration++;
  modelLoadGeneration++;
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.preload = 'auto';
  video.muted = true;
  video.playsInline = true;
  video.src = url;
  video.style.cssText = 'position:fixed;left:-10000px;top:0;width:2px;height:2px;opacity:0;pointer-events:none';
  document.body.append(video);
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    URL.revokeObjectURL(url);
    video.removeAttribute('src');
    video.load();
    video.remove();
    if (modalCleanup === cleanup) modalCleanup = null;
    if (pendingVideoCleanup === cleanup) pendingVideoCleanup = null;
  };
  pendingVideoCleanup = cleanup;
  modalCleanup = cleanup;
  video.addEventListener('error', () => {
    if (generation !== videoLoadGeneration) {
      cleanup();
      return;
    }
    const message = video.error?.message || tr('video format not supported by the browser');
    cleanup();
    showAppNotice(tr('Could not open the video: {message}.', { message }), { kind: 'error' });
  }, { once: true });
  video.addEventListener('loadedmetadata', () => {
    if (generation !== videoLoadGeneration) {
      cleanup();
      return;
    }
    const duration = video.duration;
    if (!Number.isFinite(duration) || duration <= 0) {
      cleanup();
      showAppNotice(tr('The video did not report a usable duration.'), { kind: 'error' });
      return;
    }
    const body = document.createElement('div');
    body.innerHTML = `
      <div class="note" id="vid-file"></div>
      <div class="grid2">
        <label><span data-i18n="Start (s)">Start (s)</span><input id="vid-start" type="number" min="0" max="${duration}" step="0.05" value="0" /></label>
        <label><span data-i18n="End (s)">End (s)</span><input id="vid-end" type="number" min="0" max="${duration}" step="0.05" value="${duration}" /></label>
        <label><span data-i18n="FPS">FPS</span><input id="vid-fps" type="number" min="1" max="60" step="1" value="${clamp(state.fps || 12, 1, 60)}" /></label>
        <label><span data-i18n="Max frames">Max frames</span>
          <select id="vid-max">
            <option value="${VIDEO_DEFAULT_FRAMES}" selected>${VIDEO_DEFAULT_FRAMES} ${tr('frames')}</option>
            <option value="${VIDEO_MAX_FRAMES}">${VIDEO_MAX_FRAMES} ${tr('frames')}</option>
          </select>
        </label>
      </div>
      <div class="note" id="vid-note"></div>
    `;
    applyTranslations(body);
    body.querySelector('#vid-file').textContent = `${file.name} · ${duration.toFixed(2)} s · ${video.videoWidth} × ${video.videoHeight} px`;
    const note = body.querySelector('#vid-note');
    const generate = button('Import frames', () => null, 'btn primary');
    const readPlan = () => {
      const plan = planVideoFrames({
        duration,
        start: Number(body.querySelector('#vid-start').value),
        end: Number(body.querySelector('#vid-end').value),
        fps: Number(body.querySelector('#vid-fps').value),
        maxFrames: Number(body.querySelector('#vid-max').value),
      });
      const size = videoFrameSize(video.videoWidth, video.videoHeight);
      const budget = videoPixelBudget(size.w, size.h, plan.count);
      return { plan, size, budget };
    };
    const update = () => {
      try {
        const { plan, size, budget } = readPlan();
        // When the cap trims the sample count, show the playback rate the
        // import will actually use; otherwise the chosen FPS looks preserved
        // while the sequence would play back too fast.
        const capped = plan.count < plan.requested
          ? ` (${tr('of {n} requested', { n: plan.requested })}; ${videoPlaybackFps(plan)} fps)`
          : '';
        note.textContent = tr('{count} frame(s) · {w} × {h} px · {mp} MP total', {
          count: plan.count, w: size.w, h: size.h, mp: (budget.pixels / 1e6).toFixed(1),
        }) + capped + '.';
        generate.disabled = !budget.fits;
        if (!budget.fits) note.textContent += ` ${tr('Reduce the range, FPS or frame count.')}`;
      } catch (error) {
        note.textContent = localizedVideoError(error);
        generate.disabled = true;
      }
    };
    body.addEventListener('input', update);
    body.addEventListener('change', update);
    generate.addEventListener('click', () => {
      let selected;
      try { selected = readPlan(); } catch (error) {
        showAppNotice(localizedVideoError(error), { kind: 'warning' });
        return;
      }
      if (!selected.budget.fits) return;
      sampleVideoFrames(file.name, video, selected.plan, selected.size, cleanup);
    });
    pendingVideoCleanup = null;
    openingVideoModal = true;
    try {
      openModal('Import video', body, null);
    } finally {
      openingVideoModal = false;
    }
    const footer = $('#modal-footer');
    footer.append(button('Cancel', closeModal), generate);
    modalRefresh = update;
    update();
  }, { once: true });
}

async function sampleVideoFrames(fileName, video, plan, size, cleanup) {
  const unsaved = unsavedBatchCount();
  if (unsaved && !window.confirm(tr('Importing a video replaces the current batch of {n} frame(s). Continue?', { n: unsaved }))) {
    return;
  }
  // The frame cap may have reduced the sample count. Store the actual
  // playback rate, not the requested one, or the sequence runs fast.
  const playbackFps = videoPlaybackFps(plan);
  const progress = document.createElement('div');
  progress.innerHTML = `
    <div class="note" id="vid-status">${tr('Preparing…')}</div>
    <div class="variation-progress"><span id="vid-bar"></span></div>
  `;
  let cancelled = false;
  let settled = false;
  let committed = false;
  openModal('Importing video', progress, button('Cancel', () => {
    cancelled = true;
    closeModal();
  }));
  const generation = modalGeneration;
  // Escape, the close button, and a backdrop click must cancel sampling too.
  modalCleanup = () => {
    cancelled = true;
    cleanup();
    if (!settled) showAppNotice(tr('Video import cancelled; the current batch was kept.'), { kind: 'info' });
  };
  const status = progress.querySelector('#vid-status');
  const bar = progress.querySelector('#vid-bar');
  const canvas = document.createElement('canvas');
  canvas.width = size.w;
  canvas.height = size.h;
  const g = canvas.getContext('2d');
  const frames = [];
  try {
    for (let i = 0; i < plan.count; i++) {
      if (cancelled || generation !== modalGeneration) break;
      status.textContent = `${tr('Frame {n} / {total}', { n: i + 1, total: plan.count })} · ${plan.times[i].toFixed(2)} s`;
      bar.style.width = `${Math.round((i / plan.count) * 100)}%`;
      await seekVideo(video, plan.times[i]);
      if (cancelled || generation !== modalGeneration) break;
      g.drawImage(video, 0, 0, size.w, size.h);
      frames.push(frameFromCanvas(canvas, `${fileName} [${i + 1}]`));
      bar.style.width = `${Math.round(((i + 1) / plan.count) * 100)}%`;
    }
    if (cancelled || generation !== modalGeneration) return;
    cancelActiveImport();
    if (state.mode === '3d') await setMode3d(false);
    if (cancelled || generation !== modalGeneration) return;
    settled = true;
    const old = [...state.frames, ...state.savedImageFrames];
    if (liveShot) old.push(liveShot);
    closeModal();
    cleanup();
    state.live3d = false;
    resetAutosaveJournal();
    state.frames = frames;
    committed = true;
    state.index = 0;
    resetViewport();
    state.savedImageFrames = frames.slice();
    state.savedImageIndex = 0;
    liveShot = null;
    pinPalette = null;
    state.fps = playbackFps;
    $('#fps').value = String(playbackFps);
    afterFramesChanged();
    syncFrameTiming();
    releaseUnusedFrames(old);
    showAppNotice(tr('{n} frame(s) imported from {name} at {fps} fps.', { n: frames.length, name: fileName, fps: playbackFps }), { kind: 'info' });
  } catch (error) {
    const stale = cancelled || generation !== modalGeneration;
    settled = true;
    if (generation === modalGeneration) closeModal();
    cleanup();
    if (!stale) {
      console.error(error);
      showAppNotice(tr('Video import failed: {message}', { message: error?.message || tr('Could not sample frames.') }), { kind: 'error' });
    }
  } finally {
    if (!committed) discardDecodedFrames(frames);
    canvas.width = 0;
    canvas.height = 0;
  }
}

function afterFramesChanged() {
  markDirty();
  state.stamp++;
  state.results.clear();
  sharedPaletteCache = { key: '', colors: null };
  state.index = state.frames.length ? clamp(state.index, 0, state.frames.length - 1) : 0;
  if (state.mode === 'image') {
    state.savedImageFrames = state.frames.slice();
    state.savedImageIndex = state.index;
  }
  renderFilmstrip();
  updateFacts();
  updateEmptyState();
  processNow();
}

function updateFacts() {
  const f = state.frames[state.index];
  $('#fact-name').textContent = f ? f.name : '—';
  $('#fact-dims').textContent = f ? `${f.w} × ${f.h} px` : '—';
  $('#fact-frames').textContent = String(state.frames.length);
}

/* ------------------------------------------------------- processing core */

let processTimer = 0;
let processingId = 0;
let backgroundGeneration = 0;
let lastProcessAt = 0;

/* ------------------------------------------------------------- worker */

// Two lanes so an interactive edit never queues behind background work:
// - live: the frame on screen. A newer edit cancels the running job outright.
// - idle: thumbnails, export and batch frames. Never cancelled, only queued.
function makeLane() {
  return { worker: undefined, seq: 0, pending: new Map() };
}
const liveLane = makeLane();
const idleLane = makeLane();

function laneWorker(lane) {
  if (lane.worker !== undefined) return lane.worker;
  try {
    const worker = new Worker(new URL('./convert-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = (event) => {
      const job = lane.pending.get(event.data.id);
      if (!job) return;
      lane.pending.delete(event.data.id);
      if (event.data.ok) job.resolve(event.data.result);
      else job.reject(new Error(event.data.error));
    };
    worker.onerror = () => {
      lane.pending.forEach((job) => job.reject(new Error('worker failed')));
      lane.pending.clear();
      lane.worker = null;
      document.body.dataset.convert = 'main';
    };
    lane.worker = worker;
    document.body.dataset.convert = 'worker';
  } catch {
    lane.worker = null;
    document.body.dataset.convert = 'main';
  }
  return lane.worker;
}

/** Run one job on the lane's worker, or `fallback` on this thread without one. */
function postJob(lane, message, fallback) {
  const worker = laneWorker(lane);
  if (!worker) {
    try {
      return Promise.resolve(fallback());
    } catch (error) {
      return Promise.reject(error);
    }
  }
  const id = ++lane.seq;
  return new Promise((resolve, reject) => {
    lane.pending.set(id, { resolve, reject });
    worker.postMessage({ id, ...message });
  });
}

/** Convert one frame on the given lane. Always returns a promise. */
function convertOn(lane, frame, settings, shared) {
  return postJob(lane, { frame: { w: frame.w, h: frame.h, data: frame.data }, settings, shared },
    () => convertFrame(frame, settings, shared));
}

/**
 * Drop whatever the lane is computing: terminate and let the next call respawn.
 * An idle worker is kept, because a respawn reloads every module and rebuilds
 * the caches. `undefined` (not `null`, which means "no Worker support, use the
 * main thread") is what makes `laneWorker` spawn a fresh one.
 */
function cancelLane(lane) {
  if (!lane.worker || !lane.pending.size) return;
  lane.pending.forEach((job) => job.reject(new Error('cancelled')));
  lane.pending.clear();
  lane.worker.terminate();
  lane.worker = undefined;
}

function convertAsync(frame, settings, shared) {
  return convertOn(idleLane, frame, settings, shared);
}

function scheduleProcess(immediate = false) {
  backgroundGeneration++;
  // A conversion already running used the previous settings. Invalidate it now,
  // not only when the debounced timer eventually starts the replacement, or
  // its stale result can land back in `state.results` and be exported.
  processingId++;
  state.busy = false;
  clearTimeout(processTimer);
  const now = performance.now();
  if (immediate || now - lastProcessAt > 220) {
    processNow();
    return;
  }
  processTimer = setTimeout(processNow, 80);
}

/**
 * The batch's shared palette, as a promise. On a long batch it takes seconds,
 * so it runs on the live lane: the page stays responsive, and the next edit
 * cancels it together with the conversion that was waiting for it.
 */
function sharedPaletteForFrames() {
  if (!(state.settings.palette.mode === 'auto' && state.settings.sharedPalette)) return null;
  if (state.frames.length < 2) return null;
  const key = sharedPaletteKey(state.frames, state.settings);
  // Callers cancel the live lane first, so a build still running from an earlier
  // edit is dead by now even with the same key: only a finished one is reused.
  if (sharedPaletteCache.key !== key || !sharedPaletteCache.done) {
    const frames = state.frames;
    const settings = state.settings;
    // The full sources are copied into the worker on every post, which blocks
    // this thread (~200 MB for 120 HD frames). The worker hands back the frames
    // at output size once; later builds for the same frames and size send those.
    const thumbKey = `${state.stamp}|${state.frames.length}|${settings.targetPx}`;
    const thumbs = paletteThumbCache.key === thumbKey ? paletteThumbCache.thumbs : null;
    const entry = { key, colors: null, done: false };
    entry.colors = postJob(
      liveLane,
      {
        type: 'palette',
        frames: thumbs || frames.map((f) => ({ w: f.w, h: f.h, data: f.data })),
        settings,
        keepThumbs: !thumbs,
      },
      () => ({ colors: paletteForFrames(frames, settings) }),
    ).then((result) => {
      if (result.thumbs) paletteThumbCache = { key: thumbKey, thumbs: result.thumbs };
      return result.colors;
    });
    entry.colors.then((colors) => { entry.done = true; entry.value = colors; }, () => {});
    sharedPaletteCache = entry;
  }
  return sharedPaletteCache.colors;
}

/**
 * The finished shared palette for these frames and settings, if the preview
 * already built it; null otherwise. Export uses it so the file matches the
 * preview without rebuilding the palette on this thread.
 */
function finishedSharedPalette(frames, settings) {
  if (frames !== state.frames || !sharedPaletteCache.done) return null;
  return sharedPaletteCache.key === sharedPaletteKey(frames, settings) ? sharedPaletteCache.value.slice() : null;
}

/** What the shared palette depends on; the background key shapes which colours get sampled. */
function sharedPaletteKey(frames, settings) {
  const bg = settings.bg;
  const bgKey = bg.enabled ? `${bg.mode}:${bg.tolerance}:${bg.softness}:${bg.color}` : 'off';
  return `${state.stamp}|${settings.targetPx}|${settings.palette.count}|${frames.length}|${bgKey}`;
}

/**
 * Transparent 3D renders already carry alpha; running the image background
 * remover on them can chomp anti-aliased edges. Override it for 3D conversion
 * and export without rewriting the parked image batch's own project settings.
 */
function imageProcessingSettings() {
  if (state.mode !== '3d' || !scene3d || scene3d.background?.mode !== 'transparent') return state.settings;
  return { ...state.settings, bg: { ...state.settings.bg, enabled: false } };
}

async function processNow() {
  const id = ++processingId;
  const generation = ++backgroundGeneration;
  if (!state.frames.length) {
    state.results.clear();
    render();
    return;
  }
  const settings = imageProcessingSettings();
  const cur = state.frames[state.index];
  if (!cur) return;
  const t0 = performance.now();
  lastProcessAt = t0;
  state.busy = true;
  cancelLane(liveLane);             // this edit replaces whatever was running
  let shared;
  let result;
  try {
    // after the cancel: the palette build runs on the lane just cleared
    shared = state.mode === '3d' ? pinnedPalette() : await sharedPaletteForFrames();
    if (id !== processingId) return;
    result = await convertOn(liveLane, cur, settings, shared);
  } catch (err) {
    // a superseded job must not touch shared state: the newer job owns `busy`
    if (id !== processingId) return;
    state.busy = false;
    if (String(err && err.message) === 'cancelled') return;
    console.error(err);
    return;
  }
  // a newer edit (or a frame change) won the race: throw this result away
  if (id !== processingId) return;
  // Selecting a frame that already has a cached preview does not start a new
  // conversion, so `processingId` does not change. Never file the in-flight
  // result under the newly selected index.
  if (state.frames[state.index] !== cur) {
    state.busy = false;
    return;
  }
  state.results.set(state.index, result);
  state.busy = false;
  const elapsed = performance.now() - t0;
  render();
  renderThumb(state.index);
  updateStatus(elapsed);
  scheduleBackgroundFrames(shared, generation, settings);
}

function scheduleBackgroundFrames(shared, generation, settings = imageProcessingSettings()) {
  if (state.frames.length < 2) return;
  const pending = [];
  for (let i = 0; i < state.frames.length; i++) if (!state.results.has(i)) pending.push(i);
  if (!pending.length) return;
  const step = async () => {
    if (!state.frames.length) return;
    if (generation !== backgroundGeneration) return;
    const i = pending.shift();
    if (i === undefined) return;
    const frame = state.frames[i];
    if (!frame) return;
    if (!state.results.has(i)) {
      try {
        const result = await convertAsync(frame, settings, shared);
        if (generation !== backgroundGeneration || state.frames[i] !== frame) return;
        state.results.set(i, result);
        renderThumb(i);
      } catch (err) {
        if (generation === backgroundGeneration) console.error(err);
      }
    }
    if (pending.length) setTimeout(step, 12);
  };
  setTimeout(step, 40);
}


/* ------------------------------------------------------------------- 3D */

let Scene3D = null;          // loaded on first use, so image work starts instantly
let scene3d = null;
let liveShot = null;
let pinPalette = null;
let lastLiveAt = 0;

function onOrbitChange() {
  if (state.mode !== '3d' || !scene3d || !scene3d.model || !state.live3d) return;
  const now = performance.now();
  if (now - lastLiveAt < 70) return;
  lastLiveAt = now;
  refreshLive();
}

let scenePromise = null;
async function ensureScene() {
  if (scene3d) return scene3d;
  if (!scenePromise) {
    scenePromise = (async () => {
      if (!Scene3D) ({ Scene3D } = await import('./scene3d.js'));
      const s = new Scene3D(view);
      s.controls.enabled = state.mode === '3d';
      s.controls.addEventListener('change', onOrbitChange);
      s.controls.addEventListener('start', markScenePresetCustom);
      // the panel can be set before the scene exists (it loads on first use)
      s.setPsx(psxControls());
      scene3d = s;
      return s;
    })().catch((error) => {
      scenePromise = null;
      throw error;
    });
  }
  return scenePromise;
}

function renderSize() {
  const el = $('#render-size');
  const v = el ? Number(el.value) : 512;
  return clamp(v || 512, 128, 2048);
}

function applyShot(shot) {
  if (!liveShot) {
    liveShot = { name: 'render', w: shot.w, h: shot.h, data: shot.data, canvas: canvasFromImageData(shot) };
    return;
  }
  liveShot.w = shot.w;
  liveShot.h = shot.h;
  liveShot.data = shot.data;
  const c = liveShot.canvas;
  if (c.width !== shot.w || c.height !== shot.h) {
    c.width = shot.w;
    c.height = shot.h;
  }
  c.getContext('2d').putImageData(new ImageData(shot.data, shot.w, shot.h), 0, 0);
}

function refreshLive() {
  const s = scene3d;
  if (!s || !s.model) return;
  const size = renderSize();
  applyShot(s.capture(size, size));
  if (!state.live3d) {
    // A frozen live shot can still be exported. An explicit scene change (a
    // preset, shadow toggle or clip) must also refresh the one-shot preview,
    // so reconvert it once and drop the previous cached pixels first.
    if (state.frames.length === 1 && state.frames[0] === liveShot) {
      state.results.clear();
      scheduleProcess(true);
    }
    return;
  }
  const inStrip = state.frames.length === 1 && state.frames[0] === liveShot;
  state.results.clear();
  if (!inStrip) {
    const dropped = state.frames;
    state.frames = [liveShot];
    state.index = 0;
    state.stamp++;
    releaseUnusedFrames(dropped);
    renderFilmstrip();
  }
  updateFacts();
  updateEmptyState();
  render();
  scheduleProcess();
}

let scenePresets = [];
let pendingScenePreset = null;

function renderScenePresetOptions() {
  const sel = $('#scene-preset');
  if (!sel) return;
  const previous = sel.value;
  sel.replaceChildren();
  const custom = document.createElement('option');
  custom.value = '';
  custom.dataset.i18n = 'Custom';
  custom.textContent = tr('Custom');
  sel.append(custom);
  for (const preset of scenePresets) {
    const option = document.createElement('option');
    option.value = preset.name;
    option.textContent = preset.name;
    sel.append(option);
  }
  sel.value = scenePresets.some((p) => p.name === previous) ? previous : '';
  $('#btn-preset-delete').disabled = !sel.value;
}

function currentScenePreset(name) {
  if (!scene3d || !scene3d.model) return null;
  return normalizeScenePreset({
    name,
    view: scene3d.getView(),
    light: $('#light-preset').value,
    backdrop: { mode: $('#backdrop-mode').value, color: $('#backdrop-color').value },
    size: renderSize(),
    shadow: $('#shadow3d').checked,
    psx: psxControls(),
  });
}

/** The PS1 mode as the 3D panel shows it. */
function psxControls() {
  return {
    enabled: $('#psx3d').checked,
    res: Number($('#psx3d-res').value) || 240,
    tex: Number($('#psx3d-tex').value),
    snap: Number($('#psx3d-snap').value),
    affine: Number($('#psx3d-affine').value),
    fog: Number($('#psx3d-fog').value),
  };
}

function showPsxControls(psx) {
  $('#psx3d').checked = psx.enabled;
  $('#psx3d-res').value = String(psx.res);
  $('#psx3d-tex').value = String(psx.tex);
  $('#psx3d-snap').value = String(psx.snap);
  $('#psx3d-affine').value = String(psx.affine);
  $('#psx3d-fog').value = String(psx.fog);
  $('#psx3d-options').hidden = !psx.enabled;
}

function localizedScenePresetError(error) {
  switch (error?.code) {
    case 'PIXELMILL_SCENE_INVALID':
      return tr('Invalid scene preset.');
    case 'PIXELMILL_SCENE_NAME':
      return tr('The scene preset needs a name.');
    case 'PIXELMILL_SCENE_CAMERA':
      return tr('Invalid camera in the scene preset.');
    case 'PIXELMILL_SCENE_LIMIT':
      return tr('The scene preset limit is {limit}; delete one before saving another.', { limit: Number(error.limit) || 30 });
    default:
      return error?.message || tr('Could not save the preset.');
  }
}

function saveScenePreset() {
  if (!scene3d || !scene3d.model) {
    showAppNotice(tr('Open a 3D model before saving a preset.'), { kind: 'warning' });
    return;
  }
  const suggested = $('#scene-preset').value || 'My scene';
  const input = window.prompt(tr('Preset name'), suggested);
  if (input === null) return;
  let preset;
  try {
    preset = currentScenePreset(input);
  } catch (error) {
    showAppNotice(localizedScenePresetError(error), { kind: 'warning' });
    return;
  }
  if (!preset) return;
  try {
    scenePresets = addScenePreset(scenePresets, preset);
  } catch (error) {
    showAppNotice(localizedScenePresetError(error), { kind: 'warning' });
    return;
  }
  const stored = saveScenePresets(scenePresets);
  renderScenePresetOptions();
  $('#scene-preset').value = preset.name;
  $('#btn-preset-delete').disabled = false;
  showAppNotice(stored ? tr('Preset "{name}" saved.', { name: preset.name }) : tr('Preset saved for this session only; the browser did not allow storing it.'),
    { kind: stored ? 'info' : 'warning' });
}

function deleteScenePreset() {
  const name = $('#scene-preset').value;
  if (!name) return;
  if (!window.confirm(tr('Delete the preset "{name}"?', { name }))) return;
  scenePresets = removeScenePreset(scenePresets, name);
  const stored = saveScenePresets(scenePresets);
  renderScenePresetOptions();
  showAppNotice(stored
    ? tr('Preset "{name}" deleted.', { name })
    : tr('Preset deleted for this session only; the browser did not allow updating storage.'),
  { kind: stored ? 'info' : 'warning' });
}

function applyScenePreset(name) {
  const preset = scenePresets.find((p) => p.name === name);
  if (!preset) return;
  if (!scene3d || !scene3d.model) {
    pendingScenePreset = preset;
    return;
  }
  scene3d.setView(preset.view.az, preset.view.el, preset.view.dist);
  scene3d.setLighting(preset.light);
  scene3d.setBackdrop(preset.backdrop.mode, preset.backdrop.color);
  scene3d.setShadow(preset.shadow);
  // a preset brings the render back as saved; the pixel settings stay as they are
  scene3d.setPsx(preset.psx);
  showPsxControls(preset.psx);
  scene3d.setSize(preset.size, preset.size);
  $('#light-preset').value = preset.light;
  $('#backdrop-mode').value = preset.backdrop.mode;
  $('#backdrop-color').value = preset.backdrop.color;
  $('#render-size').value = String(preset.size);
  $('#shadow3d').checked = preset.shadow;
  $('#scene-preset').value = preset.name;
  $('#btn-preset-delete').disabled = false;
  pinPalette = null;
  refreshLive();
}

function markScenePresetCustom() {
  const sel = $('#scene-preset');
  if (!sel || !sel.value) return;
  sel.value = '';
  $('#btn-preset-delete').disabled = true;
}

function pinnedPalette() {
  const p = state.settings.palette;
  if (p.mode !== 'auto') return null;
  if (!pinPalette) {
    const src = state.frames[state.index];
    if (!src) return null;
    pinPalette = extractPalette(src, Math.max(2, p.count | 0));
  }
  return pinPalette;
}

let lastModelError = null;
let modelLoadGeneration = 0;

function refreshModelError() {
  if (!lastModelError) return;
  updateStatus();
}

async function loadModelFile(file) {
  cancelPendingVideoImport();
  cancelActiveImport();
  sampleImageGeneration++;
  const generation = ++modelLoadGeneration;
  lastModelError = null;
  $('#fact-model').textContent = tr('loading…');
  $('#fact-model').dataset.i18n = 'loading…';
  try {
    const s = await ensureScene();
    if (generation !== modelLoadGeneration) return;
    if (state.mode !== '3d') await setMode3d(true);
    if (generation !== modelLoadGeneration) return;
    const info = await s.loadFile(file, { isCancelled: () => generation !== modelLoadGeneration });
    if (!info || generation !== modelLoadGeneration) return;
    lastModelError = null;
    $('#fact-model').textContent = info.name;
    delete $('#fact-model').dataset.i18n;
    $('#fact-meshes').textContent = String(info.meshes);
    $('#fact-clip').textContent = info.clips.length ? String(info.clips.length) : tr('None');
    if (info.clips.length) delete $('#fact-clip').dataset.i18n;
    else $('#fact-clip').dataset.i18n = 'None';
    const sel = $('#clip-select');
    sel.innerHTML = '';
    info.clips.forEach((c, i) => {
      const o = document.createElement('option');
      o.value = String(i);
      o.textContent = c.name;
      sel.append(o);
    });
    $('#clip-row').hidden = info.clips.length === 0;
    s.setSize(renderSize(), renderSize());
    pinPalette = null;
    const previousLive = liveShot;
    liveShot = null;
    state.live3d = true;
    $('#live3d').checked = true;
    refreshLive();
    if (previousLive) releaseUnusedFrames([previousLive]);
    if (pendingScenePreset) {
      const preset = pendingScenePreset;
      pendingScenePreset = null;
      applyScenePreset(preset.name);
    }
    $('#empty').style.display = 'none';
  } catch (err) {
    if (generation !== modelLoadGeneration) return;
    console.error(err);
    lastModelError = err;
    $('#fact-model').textContent = tr('load failed');
    $('#fact-model').dataset.i18n = 'load failed';
    updateStatus();
    showAppNotice(tr('Could not load the model: {message}', { message: localizedModelError(err) }), { kind: 'error' });
  }
}

function useCapturedAlpha() {
  // Captured views are kept as pre-cut sprites when the scene is transparent.
  // This is a real project setting change now; loading a model alone is not.
  if (scene3d?.background?.mode === 'transparent' && state.settings.bg.enabled) {
    state.settings.bg.enabled = false;
    syncControls();
  }
}

function finishCapture(frames) {
  if (!frames.length) return;
  useCapturedAlpha();
  const old = [...state.frames, ...state.savedImageFrames];
  if (liveShot && !old.includes(liveShot)) old.push(liveShot);
  state.live3d = false;
  $('#live3d').checked = false;
  state.frames = frames;
  state.savedImageFrames = frames.slice();
  state.index = 0;
  state.savedImageIndex = 0;
  resetViewport();
  state.results.clear();
  state.stamp++;
  pinPalette = null;
  liveShot = null;
  releaseUnusedFrames(old);
  touchProject();
  renderFilmstrip();
  updateFacts();
  updateEmptyState();
  processNow();
}

function confirmCaptureReplacesBatch() {
  // In 3D, the parked image batch is what a capture replaces; the live
  // preview is transient and must not count as an unsaved frame.
  const count = state.mode === '3d' ? state.savedImageFrames.length : state.frames.length;
  if (!count || !state.dirty) return true;
  return window.confirm(tr('Capturing replaces the current unsaved batch of {n} frame(s). Continue?', { n: count }));
}

function captureTurnaround(count = 8) {
  const s = scene3d;
  if (!s || !s.model) return;
  if (!confirmCaptureReplacesBatch()) return;
  const prev = s.getView();
  const size = renderSize();
  const frames = [];
  for (let i = 0; i < count; i++) {
    s.setView(22 + (360 / count) * i, 14, prev.dist || 1);
    const shot = s.capture(size, size);
    frames.push({ name: `view ${i + 1}`, w: shot.w, h: shot.h, data: shot.data, canvas: canvasFromImageData(shot) });
  }
  s.setView(prev.az, prev.el, prev.dist || 1);
  finishCapture(frames);
}

function captureClip() {
  const s = scene3d;
  if (!s || !s.model || !s.clips.length) return;
  if (!confirmCaptureReplacesBatch()) return;
  const clip = Number($('#clip-select').value) || 0;
  const size = renderSize();
  const requested = clamp(Number($('#clip-count').value) || 8, 2, 64);
  const maxByPixels = Math.max(2, Math.floor(MAX_PROJECT_PIXELS / (size * size)));
  const count = Math.min(requested, maxByPixels);
  if (count < requested) {
    showAppNotice(tr('The clip would exceed the {limit} pixel limit; sampling {count} frame(s) instead.', {
      limit: MAX_PROJECT_PIXELS.toLocaleString(), count,
    }), { kind: 'warning' });
  }
  const dur = s.clipDuration(clip) || 1;
  s.setClip(clip);
  const frames = [];
  for (let i = 0; i < count; i++) {
    s.setTime((dur * i) / count);
    const shot = s.capture(size, size);
    frames.push({ name: `frame ${i + 1}`, w: shot.w, h: shot.h, data: shot.data, canvas: canvasFromImageData(shot) });
  }
  s.setTime(0);
  finishCapture(frames);
}

function sameShot(a, b) {
  if (!a || !b || a.w !== b.w || a.h !== b.h || !a.data || !b.data || a.data.length !== b.data.length) return false;
  for (let i = 0; i < a.data.length; i++) if (a.data[i] !== b.data[i]) return false;
  return true;
}

function addThisView() {
  const s = scene3d;
  if (!s || !s.model) return;
  // The live/frozen preview is separate from the parked image batch. The first
  // view replaces that batch, so confirm before losing unsaved work.
  const parked = state.savedImageFrames;
  if (parked.length && !state.frames.some((frame) => parked.includes(frame))
    && !confirmCaptureReplacesBatch()) return;
  const previousSaved = state.savedImageFrames;
  const previousLive = liveShot;
  // A frozen preview (`live3d` off) is still the transient shot in the frame
  // list. If the camera still shows that same view, promote it instead of
  // appending a duplicate; a new camera angle is captured as a second frame and
  // keeps the frozen one, which is how a strip can be assembled with live off.
  const frozenPreview = !state.live3d && state.frames.length === 1 && state.frames[0] === liveShot;
  const currentShot = frozenPreview ? s.capture(renderSize(), renderSize()) : null;
  const alreadyLive = state.frames.length === 1 && state.frames[0] === liveShot
    && (state.live3d || sameShot(currentShot, liveShot));
  if (alreadyLive) {
    state.live3d = false;
    $('#live3d').checked = false;
    state.savedImageFrames = state.frames.slice();
    state.savedImageIndex = state.index;
    liveShot = null;
    useCapturedAlpha();
    releaseUnusedFrames([...previousSaved, previousLive]);
    touchProject();
    state.stamp++;
    renderFilmstrip();
    updateFacts();
    updateEmptyState();
    // The live preview may still be converting when it is captured. A cached
    // result can stay; without one the new permanent frame would otherwise sit
    // unconverted until the user touched a setting or selected it again.
    if (state.results.has(state.index)) render();
    else processNow();
    return;
  }
  const shot = currentShot || s.capture(renderSize(), renderSize());
  const frame = {
    name: `view ${state.frames.length + 1}`,
    w: shot.w, h: shot.h, data: shot.data, canvas: canvasFromImageData(shot),
  };
  if (state.frames.length >= MAX_PROJECT_FRAMES) {
    releaseFrameStorage(frame);
    showAppNotice(tr('The project has {n} frames; the limit is {limit}.', {
      n: state.frames.length, limit: MAX_PROJECT_FRAMES,
    }), { kind: 'warning' });
    return;
  }
  const totalPixels = [...state.frames, frame].reduce((sum, f) => sum + f.w * f.h, 0);
  if (totalPixels > MAX_PROJECT_PIXELS) {
    releaseFrameStorage(frame);
    showAppNotice(tr('The current batch uses the {limit} pixel limit; remove frames before adding more.', {
      limit: MAX_PROJECT_PIXELS.toLocaleString(),
    }), { kind: 'warning' });
    return;
  }
  useCapturedAlpha();
  state.live3d = false;
  $('#live3d').checked = false;
  state.frames = [...state.frames, frame];
  state.savedImageFrames = state.frames.slice();
  state.index = state.frames.length - 1;
  state.savedImageIndex = state.index;
  state.results.clear();
  state.stamp++;
  liveShot = null;
  releaseUnusedFrames([...previousSaved, previousLive]);
  touchProject();
  renderFilmstrip();
  updateFacts();
  processNow();
}

let modeGeneration = 0;
async function setMode3d(on) {
  cancelPendingVideoImport();
  const mode = on ? '3d' : 'image';
  if (!on) modelLoadGeneration++;
  if (state.mode === mode) return;
  if (on) sampleImageGeneration++;
  const generation = ++modeGeneration;
  // An image batch still decoding must not land in a different mode.
  cancelActiveImport();
  if (on) cancelAutosave();
  $('#sidebar').scrollTop = 0;
  state.mode = mode;
  $('#btn-mode-image').setAttribute('aria-pressed', String(!on));
  $('#btn-mode-3d').setAttribute('aria-pressed', String(on));
  $('#panel-3d').hidden = !on;
  $('#panel-source').hidden = on;
  if (on) {
    state.savedImageFrames = state.frames.slice();
    state.savedImageIndex = state.index;
    try {
      const s = await ensureScene();
      if (generation !== modeGeneration || state.mode !== mode) return;
      s.controls.enabled = true;
      state.frames = [];
      state.results.clear();
      if (scene3d.model) {
        state.live3d = true;
        $('#live3d').checked = true;
        liveShot = null;
        pinPalette = null;
        refreshLive();
        if ($('#scene-preset').value) applyScenePreset($('#scene-preset').value);
      } else {
        state.live3d = false;
        $('#live3d').checked = false;
        renderFilmstrip();
        updateFacts();
        render();
      }
    } catch (error) {
      if (generation !== modeGeneration || state.mode !== mode) return;
      console.error(error);
      state.mode = 'image';
      state.frames = state.savedImageFrames.slice();
      state.index = clamp(state.savedImageIndex, 0, Math.max(0, state.frames.length - 1));
      state.results.clear();
      if (scene3d) scene3d.controls.enabled = false;
      state.live3d = false;
      $('#live3d').checked = false;
      const abandonedShot = liveShot;
      liveShot = null;
      if (abandonedShot) releaseUnusedFrames([abandonedShot]);
      $('#btn-mode-image').setAttribute('aria-pressed', 'true');
      $('#btn-mode-3d').setAttribute('aria-pressed', 'false');
      $('#panel-3d').hidden = true;
      $('#panel-source').hidden = false;
      renderFilmstrip();
      updateFacts();
      updateEmptyState();
      if (state.frames.length) processNow();
      render();
      if (state.dirty) scheduleAutosave();
      showAppNotice(tr('Could not open 3D: {message}', {
        message: error?.message || tr('Unknown error.'),
      }), { kind: 'error' });
      return;
    }
  } else {
    if (scene3d) scene3d.controls.enabled = false;
    state.live3d = false;
    $('#live3d').checked = false;
    state.frames = state.savedImageFrames.slice();
    state.index = clamp(state.savedImageIndex, 0, Math.max(0, state.frames.length - 1));
    state.results.clear();
    const abandonedShot = liveShot;
    liveShot = null;
    if (abandonedShot) releaseUnusedFrames([abandonedShot]);
    renderFilmstrip();
    updateFacts();
    if (state.frames.length) {
      processNow();
      if (state.dirty) scheduleAutosave();
    } else render();
  }
  updateEmptyState();
  render();
  if (on && state.dirty) scheduleAutosave();
}

function updateEmptyState() {
  const empty = $('#empty');
  const loaded = state.frames.length > 0;
  $('#app').classList.toggle('is-empty', !loaded);
  const modes = $('.seg');
  const host = loaded ? $('.stage-toolbar') : $('.drop-area');
  if (modes.parentNode !== host) host.prepend(modes);
  if (state.frames.length) {
    empty.style.display = 'none';
    return;
  }
  empty.style.display = 'flex';
  const [title, sub] = empty.querySelectorAll('p');
  const is3d = state.mode === '3d';
  const titleKey = is3d ? 'Drop a 3D model here' : 'Drop an image here';
  const subKey = is3d ? 'GLB · GLTF · OBJ · STL — or open the sample fox' : 'PNG · JPG · WEBP · GIF · or paste from the clipboard';
  const openKey = is3d ? 'Open model…' : 'Choose a file…';
  title.innerHTML = `<strong data-i18n="${titleKey}">${tr(titleKey)}</strong>`;
  sub.dataset.i18n = subKey;
  sub.textContent = tr(subKey);
  const sample = $('#btn-empty-sample');
  sample.dataset.i18n = is3d ? 'Try the fox' : 'Try sample';
  sample.textContent = tr(sample.dataset.i18n);
  empty.classList.toggle('model', is3d);
  const open = $('#btn-empty-open');
  open.dataset.i18n = openKey;
  open.textContent = tr(openKey);
}

async function loadSampleModel() {
  const generation = ++modelLoadGeneration;
  try {
    const res = await fetch('assets/fox.glb');
    if (generation !== modelLoadGeneration) return;
    if (!res.ok) throw new Error(tr('The sample model asset is missing (assets/fox.glb).'));
    const blob = await res.blob();
    if (generation !== modelLoadGeneration) return;
    await loadModelFile(new File([blob], 'Fox.glb', { type: 'model/gltf-binary' }));
  } catch (err) {
    if (generation !== modelLoadGeneration) return;
    console.error(err);
    $('#fact-model').textContent = tr('sample unavailable');
    showAppNotice(tr('Could not load the model: {message}', { message: localizedModelError(err) }), { kind: 'error' });
  }
}

/* ------------------------------------------------------------- rendering */

function activeResult() {
  return state.results.get(state.index) || null;
}

function resizeCanvas() {
  const rect = view.parentElement.getBoundingClientRect();
  if (rect.width < 2 || rect.height < 2) return; // hidden / not laid out yet
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.round(rect.width * dpr);
  const h = Math.round(rect.height * dpr);
  if (view.width === w && view.height === h && view.dataset.dpr) return;
  view.width = w;
  view.height = h;
  view.dataset.dpr = String(dpr);
}

function fitScale(result) {
  if (!result) return 1;
  const dpr = Number(view.dataset.dpr || 1);
  const vw = view.width / dpr, vh = view.height / dpr;
  const margin = Math.min(56, vw * 0.1, vh * 0.1);
  return Math.max(0, Math.min((vw - margin) / result.w, (vh - margin) / result.h));
}

function currentScale(result) {
  if (state.zoomMode === 'fit') return fitScale(result);
  return state.zoom;
}

function refreshZoomLabel(scale) {
  const result = activeResult();
  if (scale == null && result) scale = currentScale(result);
  const percent = scale == null ? '—' : `${Math.round(scale * 100)}%`;
  $('#zoom-label').textContent = state.zoomMode === 'fit' ? tr('Fit') : percent;
  if (result) $('#st-zoom').textContent = state.zoomMode === 'fit' ? `${tr('fit')} ${percent}` : percent;
}

let rafPending = false;
function render() {
  refreshZoomLabel();
  if (rafPending) return;
  rafPending = true;
  requestAnimationFrame(() => {
    rafPending = false;
    draw();
  });
}

function draw() {
  const dpr = Number(view.dataset.dpr || 1);
  vctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const vw = view.width / dpr, vh = view.height / dpr;
  vctx.clearRect(0, 0, vw, vh);
  const result = activeResult();
  const frame = state.frames[state.index];
  if (!result || !frame) {
    updateStatus(0);
    return;
  }
  const scale = currentScale(result);
  const dw = result.w * scale;
  const dh = result.h * scale;
  const x = (vw - dw) / 2 + state.pan.x;
  const y = (vh - dh) / 2 + state.pan.y;

  // backdrop
  vctx.save();
  vctx.beginPath();
  vctx.rect(x, y, dw, dh);
  vctx.clip();
  vctx.fillStyle = vctx.createPattern(checker, 'repeat');
  vctx.fillRect(x, y, dw, dh);
  vctx.restore();

  const splitX = x + dw * state.split;

  if (state.compare) {
    vctx.save();
    vctx.beginPath();
    vctx.rect(x, y, splitX - x, dh);
    vctx.clip();
    vctx.imageSmoothingEnabled = true;
    vctx.imageSmoothingQuality = 'high';
    vctx.drawImage(frame.canvas, x, y, dw, dh);
    vctx.restore();
  }

  vctx.save();
  vctx.beginPath();
  vctx.rect(state.compare ? splitX : x, y, state.compare ? x + dw - splitX : dw, dh);
  vctx.clip();
  vctx.imageSmoothingEnabled = scale >= 1 ? false : true;
  if (state.onion.enabled && !state.playing) {
    const layers = onionLayers(state.index, state.frames.length, state.onion.before, state.onion.after);
    for (let i = layers.length - 1; i >= 0; i--) {
      const layer = layers[i];
      const neighbour = state.results.get(layer.index);
      if (!neighbour) continue;
      vctx.globalAlpha = Math.max(0.05, state.onion.opacity / layer.distance);
      vctx.drawImage(resultCanvas(neighbour), x, y, dw, dh);
    }
    vctx.globalAlpha = 1;
  }
  const rc = resultCanvas(result);
  vctx.drawImage(rc, x, y, dw, dh);
  vctx.restore();

  if (state.compare) {
    vctx.strokeStyle = '#ffffffcc';
    vctx.lineWidth = 1;
    vctx.beginPath();
    vctx.moveTo(Math.round(splitX) + 0.5, y);
    vctx.lineTo(Math.round(splitX) + 0.5, y + dh);
    vctx.stroke();
    const hy = y + dh / 2;
    vctx.fillStyle = '#ffffffdd';
    vctx.beginPath();
    vctx.roundRect(splitX - 9, hy - 15, 18, 30, 4);
    vctx.fill();
    vctx.fillStyle = '#111';
    vctx.font = '11px ui-monospace, monospace';
    vctx.textAlign = 'center';
    vctx.textBaseline = 'middle';
    vctx.fillText('⇔', splitX, hy);
    // labels
    vctx.font = '10px ui-monospace, monospace';
    vctx.textAlign = 'left';
    const sourceLabel = tr('SOURCE');
    const resultLabel = tr('RESULT');
    const sourceW = Math.max(52, Math.ceil(vctx.measureText(sourceLabel).width) + 10);
    const resultW = Math.max(52, Math.ceil(vctx.measureText(resultLabel).width) + 10);
    if (dh >= 55 && splitX - x >= sourceW + 12 && x + dw - splitX >= resultW + 12) {
      vctx.fillStyle = '#000000aa';
      vctx.fillRect(x + 8, y + dh - 22, sourceW, 14);
      vctx.fillRect(x + dw - 8 - resultW, y + dh - 22, resultW, 14);
      vctx.fillStyle = '#ffffffdd';
      vctx.fillText(sourceLabel, x + 13, y + dh - 12);
      vctx.fillText(resultLabel, x + dw - 8 - resultW + 5, y + dh - 12);
    }
    vctx.textBaseline = 'alphabetic';
  }
  refreshZoomLabel(scale);
}

const resultCanvases = new WeakMap();
function resultCanvas(result) {
  let c = resultCanvases.get(result);
  if (!c) {
    c = canvasFromImageData(result);
    resultCanvases.set(result, c);
  }
  return c;
}

function renderMini() {
  const result = activeResult();
  if (!result || $('#preview11').hidden) { $('#preview11').classList.remove('on'); return; }
  const scale = Math.max(1, Math.min(3, Math.floor(168 / Math.max(result.w, result.h))));
  const box = $('#preview11');
  box.classList.add('on');
  box.querySelector('.preview11-head').textContent = tr('Preview {n}:1', { n: scale });
  mini.width = result.w * scale;
  mini.height = result.h * scale;
  mini.style.width = `${Math.min(168, mini.width)}px`;
  mini.style.height = `${Math.min(168, mini.height)}px`;
  mctx.imageSmoothingEnabled = false;
  mctx.clearRect(0, 0, mini.width, mini.height);
  mctx.drawImage(resultCanvas(result), 0, 0, mini.width, mini.height);
}

function updateStatus(ms) {
  const f = state.frames[state.index];
  const r = activeResult();
  $('.statusbar').classList.toggle('has-error', !f && state.mode === '3d' && !!lastModelError);
  $('#st-source').textContent = f
    ? `${f.w} × ${f.h} px`
    : (state.mode === '3d' && lastModelError
      ? tr('load failed: {message}', { message: localizedModelError(lastModelError) })
      : '—');
  $('#st-result').textContent = r ? `${r.w} × ${r.h} px` : '—';
  $('#st-colors').textContent = r ? tr('{n} colours', { n: r.colors }) : '—';
  const method = SCALE_METHODS.find((m) => m.id === state.settings.scaleMethod);
  $('#st-method').textContent = method ? method.name.split(' ')[0] : '—';
  $('#st-time').textContent = r ? `${Math.round(ms || r.timings.total)} ms` : '—';
  if (state.settings.palette.mode === 'auto') renderPaletteSwatches();
  renderMini();
}

/* ------------------------------------------------------------- filmstrip */

function renderFilmstrip() {
  const wrap = $('#frames');
  wrap.innerHTML = '';
  state.frames.forEach((f, i) => {
    const div = document.createElement('div');
    div.className = 'thumb' + (i === state.index ? ' active' : '');
    div.dataset.index = String(i);
    div.draggable = state.frames.length > 1;
    const ms = Number(f.duration) > 0 ? ` · ${Math.round(f.duration)} ms` : '';
    div.title = `${f.name}${ms} — ${tr('drag to reorder')}`;
    const c = document.createElement('canvas');
    c.width = 1; c.height = 1;
    div.append(c);
    const n = document.createElement('span');
    n.className = 'n';
    n.textContent = String(i + 1);
    div.append(n);
    if (Number(f.duration) > 0) {
      const t = document.createElement('span');
      t.className = 'ms';
      t.textContent = `${Math.round(f.duration)}`;
      t.title = tr('Frame duration in ms');
      div.append(t);
    }
    div.addEventListener('click', () => selectFrame(i));
    div.addEventListener('dragstart', (e) => {
      frameDragIndex = i;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData(FRAME_DRAG_TYPE, String(i));
      e.dataTransfer.setData('text/plain', String(i));
      div.classList.add('dragging');
    });
    div.addEventListener('dragend', () => {
      frameDragIndex = null;
      div.classList.remove('dragging');
    });
    div.addEventListener('dragover', (e) => {
      if (!state.frames.length) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      div.classList.add('drop-target');
    });
    div.addEventListener('dragleave', () => div.classList.remove('drop-target'));
    div.addEventListener('drop', (e) => {
      e.preventDefault();
      div.classList.remove('drop-target');
      // Only a thumbnail drag started by this page may reorder the batch.
      // The marker (not text/plain) identifies it; an external file payload has
      // no marker even if a previous dragend was lost and left a stale index.
      const marked = e.dataTransfer?.getData(FRAME_DRAG_TYPE) ?? '';
      const from = marked === '' ? NaN : Number(marked);
      const internal = frameDragIndex;
      frameDragIndex = null;
      if (!Number.isInteger(from) || from !== internal || from < 0 || from >= state.frames.length || from === i) return;
      const next = moveFrame(state.frames, from, i);
      commitFrames(next, i);
    });
    wrap.append(div);
  });
  $$('#frames .thumb').forEach((el, i) => renderThumb(i));
  $('#frame-counter').textContent = state.frames.length ? `${state.index + 1} / ${state.frames.length}` : '0 / 0';
  $('#playback').style.display = state.frames.length > 1 ? 'flex' : 'none';
  // A live/frozen render is a transient preview, not a captured frame: it
  // cannot be duplicated, and deleting frames stays an image-batch action.
  $('#btn-frame-dup').disabled = !state.frames.length || (!!liveShot && state.frames.includes(liveShot));
  $('#btn-frame-del').disabled = state.mode !== 'image' || state.frames.length < 2;
  $('#btn-frame-rename').disabled = !state.frames.length || (!!liveShot && state.frames.includes(liveShot));
  // Cutting is an image-batch operation; a live 3D preview is transient and the
  // parked batch is not the frame list currently shown.
  $('#btn-cut').disabled = state.mode !== 'image' || !state.frames.length;
  $('#btn-frame-left').disabled = !state.frames.length || state.index === 0;
  $('#btn-frame-right').disabled = !state.frames.length || state.index >= state.frames.length - 1;
  syncFrameTiming();
  const onionBtn = $('#btn-onion');
  if (onionBtn) {
    onionBtn.disabled = state.frames.length < 2;
    onionBtn.setAttribute('aria-pressed', String(state.onion.enabled));
    onionBtn.classList.toggle('on', state.onion.enabled);
  }
}

function renderThumb(i) {
  const el = $(`#frames .thumb[data-index="${i}"]`);
  const frame = state.frames[i];
  if (!el || !frame) return;
  const c = el.querySelector('canvas');
  const result = state.results.get(i);
  const src = result ? resultCanvas(result) : (frame.canvas || (frame.canvas = canvasFromImageData(frame)));
  const scale = Math.min(58 / src.width, 48 / src.height, 1) || 1;
  c.width = Math.max(1, Math.round(src.width * scale));
  c.height = Math.max(1, Math.round(src.height * scale));
  const g = c.getContext('2d');
  g.imageSmoothingEnabled = !result;
  g.clearRect(0, 0, c.width, c.height);
  g.drawImage(src, 0, 0, c.width, c.height);
}

function selectFrame(i) {
  if (i === state.index) return;
  state.index = i;
  updateFacts();
  syncFrameTiming();
  $$('#frames .thumb').forEach((el) => el.classList.toggle('active', Number(el.dataset.index) === i));
  $('#frame-counter').textContent = `${i + 1} / ${state.frames.length}`;
  state.pan = { x: 0, y: 0 };
  // Captured 3D views are the parked image batch; keep its selected frame in
  // sync so leaving 3D or saving the project restores the same view.
  syncParked3dBatch();
  // Selecting a frame is view state: journal it only when the project is
  // already dirty, otherwise a clean saved project would look recoverable.
  if (state.dirty) scheduleAutosave();
  if (!state.results.has(i)) processNow();
  else { render(); updateStatus(); }
}

/* ---------------------------------------------------------- frame editing */

function syncFrameTiming() {
  const duration = tr('One cycle: {ms} ms.', { ms: animationDurationMs(state.frames, state.fps) });
  $('#cycle-duration').textContent = duration;
  const el = $('#frame-ms');
  if (!el) return;
  const frame = state.frames[state.index];
  const own = frame && Number(frame.duration) > 0 ? String(Math.round(frame.duration)) : '';
  if (document.activeElement !== el) el.value = own;
  el.placeholder = String(Math.round(1000 / clamp(state.fps || 12, 1, 60)));
}

function markDirty() {
  state.dirty = true;
  state.revision++;
  document.title = 'PixelFoundry — turn any image into clean pixel art •';
  scheduleAutosave();
}

/** Project edits matter only once a batch exists; an empty setup just keeps its preferences. */
function touchProject() {
  if (state.frames.length) markDirty();
  else scheduleAutosave();
}

function unsavedBatchCount() {
  return Math.max(state.frames.length, state.savedImageFrames.length);
}

/**
 * Captured 3D views are the parked image batch. Keep frame-list metadata in
 * step with it so leaving 3D or saving does not revert names, durations or
 * order. A live/frozen preview is transient and must not overwrite the batch.
 */
function syncParked3dBatch() {
  if (state.mode !== '3d') return;
  if (liveShot && state.frames.includes(liveShot)) return;
  state.savedImageFrames = state.frames.slice();
  state.savedImageIndex = state.index;
}

/**
 * Replace the frame list while keeping every preview that still belongs to a
 * surviving frame. Reordering must never throw away an expensive conversion.
 */
function commitFrames(nextFrames, nextIndex) {
  const before = state.frames;
  const results = state.results;
  if (!nextFrames.length) return;
  state.frames = nextFrames;
  state.index = clamp(nextIndex, 0, nextFrames.length - 1);
  state.results = remapResults(results, before, nextFrames);
  sharedPaletteCache = { key: '', colors: null };
  state.stamp++;
  // Captured 3D views are the parked image batch. Keep that copy in step when
  // frames are reordered or duplicated, otherwise leaving 3D would undo it.
  if (state.mode === 'image') {
    state.savedImageFrames = state.frames.slice();
    state.savedImageIndex = state.index;
  } else {
    syncParked3dBatch();
  }
  markDirty();
  renderFilmstrip();
  updateFacts();
  updateEmptyState();
  render();
  processNow();
}

function moveCurrentFrame(delta) {
  if (state.frames.length < 2) return;
  const target = clamp(state.index + delta, 0, state.frames.length - 1);
  if (target === state.index) return;
  commitFrames(moveFrame(state.frames, state.index, target), target);
}

function duplicateCurrentFrame() {
  if (liveShot && state.frames.includes(liveShot)) return;
  const frame = state.frames[state.index];
  if (!frame) return;
  if (state.frames.length >= MAX_PROJECT_FRAMES) {
    showAppNotice(tr('The project has {n} frames; the limit is {limit}.', {
      n: state.frames.length, limit: MAX_PROJECT_FRAMES,
    }), { kind: 'warning' });
    return;
  }
  const totalPixels = state.frames.reduce((sum, f) => sum + f.w * f.h, 0);
  if (totalPixels + frame.w * frame.h > MAX_PROJECT_PIXELS) {
    showAppNotice(tr('Duplicating this frame would exceed the {limit} pixel project limit.', {
      limit: MAX_PROJECT_PIXELS.toLocaleString(),
    }), { kind: 'warning' });
    return;
  }
  const next = duplicateFrame(state.frames, state.index);
  if (next.length === state.frames.length) return;
  const copy = next[state.index + 1];
  if (copy && !copy.canvas) copy.canvas = canvasFromImageData(copy);
  commitFrames(next, state.index + 1);
}

function deleteCurrentFrame() {
  if (state.mode !== 'image') return;
  if (state.frames.length < 2) {
    showAppNotice(tr('Keep at least one frame in the batch.'), { kind: 'warning' });
    return;
  }
  const frame = state.frames[state.index];
  if (!window.confirm(tr('Delete the frame "{name}"?', { name: frame.name }))) return;
  const next = removeFrame(state.frames, state.index);
  commitFrames(next, Math.min(state.index, next.length - 1));
  releaseUnusedFrames([frame]);
}

function renameCurrentFrame() {
  if (liveShot && state.frames.includes(liveShot)) return;
  const frame = state.frames[state.index];
  if (!frame) return;
  const body = document.createElement('div');
  const label = document.createElement('label');
  label.className = 'field';
  label.innerHTML = `<span>${tr('Frame name')}</span>`;
  const input = document.createElement('input');
  input.type = 'text';
  input.value = frame.name;
  input.maxLength = 120;
  label.append(input);
  const hint = document.createElement('p');
  hint.className = 'muted';
  hint.textContent = tr('Used for atlas sprite names and sequence exports.');
  body.append(label, hint);
  const footer = document.createElement('div');
  const save = () => {
    frame.name = cleanFrameTitle(input.value, frame.name);
    syncParked3dBatch();
    markDirty();
    renderFilmstrip();
    updateFacts();
    closeModal();
  };
  footer.append(
    button('Cancel', closeModal),
    button('Rename', save, 'btn primary'),
  );
  openModal('Rename frame', body, footer);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } });
  input.focus();
  input.select();
}

function syncOnionControls() {
  const opts = $('#onion-opts');
  if (!opts) return;
  opts.hidden = !state.onion.enabled;
  $('#onion-before').value = String(state.onion.before);
  $('#onion-after').value = String(state.onion.after);
  $('#onion-opacity').value = String(Math.round(state.onion.opacity * 100));
}

function toggleOnion(force) {
  state.onion.enabled = force === undefined ? !state.onion.enabled : !!force;
  saveOnion();
  const btn = $('#btn-onion');
  if (btn) {
    btn.setAttribute('aria-pressed', String(state.onion.enabled));
    btn.classList.toggle('on', state.onion.enabled);
  }
  syncOnionControls();
  render();
}

/* -------------------------------------------------------------- controls */

const TRANSFORMS = {
  bgmode: {
    read: (s) => (s.bg.enabled ? s.bg.mode : 'off'),
    write: (s, v) => {
      s.bg.enabled = v !== 'off';
      if (v !== 'off') s.bg.mode = v;
    },
  },
};

function showValue(path) {
  if (path === 'bg.mode') return state.settings.bg.enabled ? state.settings.bg.mode : 'off';
  return getPath(state.settings, path);
}

function applyVisibility() {
  $$('[data-show]').forEach((el) => {
    const expr = el.dataset.show;
    const m = expr.match(/^([\w.]+)\s*(==|!=)\s*(.+)$/);
    if (!m) return;
    const [, path, op, raw] = m;
    const value = String(showValue(path));
    el.style.display = (op === '==' ? value === raw : value !== raw) ? '' : 'none';
  });
}

function syncControls() {
  $$('[data-setting]').forEach((el) => {
    const path = el.dataset.setting;
    const tr = TRANSFORMS[el.dataset.transform];
    const value = tr ? tr.read(state.settings) : getPath(state.settings, path);
    if (el.type === 'checkbox') el.checked = !!value;
    // Never rewrite a focused number input: the browser needs to keep an
    // intermediate "0." while the user types "0.5". Range inputs have no free
    // text, so they can always follow the state.
    else if (el.type === 'range') el.value = value ?? 0;
    else if (document.activeElement !== el) el.value = value ?? 0;
  });
  applyVisibility();
  renderPaletteSwatches();
}

function bindControls() {
  $$('[data-mirror]').forEach((el) => { el.dataset.setting = el.dataset.mirror; });
  $$('[data-setting]').forEach((el) => {
    const path = el.dataset.setting;
    const tr = TRANSFORMS[el.dataset.transform];
    el.addEventListener('input', () => {
      let v;
      if (el.type === 'checkbox') {
        // a checkbox that gates a numeric setting declares its "on" value in
        // data-on and must write that number back: storing `true` makes
        // `px >= 2` false and silently disables a pass
        v = el.dataset.on !== undefined
          ? (el.checked ? Number(el.dataset.on) : 0)
          : el.checked;
      } else if (el.type === 'range' || el.type === 'number') v = el.value === '' ? 0 : Number(el.value);
      else v = el.value;
      if (tr) tr.write(state.settings, v);
      else setPath(state.settings, path, v);
      syncControls();
      onSettingsChanged();
    });
    if (el.type === 'number') {
      // A typed number can be empty, non-finite or outside its declared range
      // while the field still has focus. Normalize it on commit (blur/Enter) so
      // the canvas never keeps processing an impossible value.
      el.addEventListener('change', () => {
        const min = el.min === '' ? -Infinity : Number(el.min);
        const max = el.max === '' ? Infinity : Number(el.max);
        const step = Number(el.step);
        let v = el.value === '' ? 0 : Number(el.value);
        if (!Number.isFinite(v)) v = 0;
        v = Math.min(max, Math.max(min, v));
        if (Number.isFinite(step) && step > 0) {
          const base = Number.isFinite(min) ? min : 0;
          v = base + Math.round((v - base) / step) * step;
          v = Number(v.toFixed(10));
        }
        el.value = String(v);
        const tr = TRANSFORMS[el.dataset.transform];
        if (tr) tr.write(state.settings, v);
        else setPath(state.settings, el.dataset.setting, v);
        syncControls();
        onSettingsChanged();
      });
    }
  });
}

let historyCoalesce = 0;
let history = [];
let historyIndex = -1;
let restoring = false;

function pushHistory() {
  if (restoring) return;
  const snap = JSON.stringify(state.settings);
  if (historyIndex >= 0 && history[historyIndex] === snap) return;
  history = history.slice(0, historyIndex + 1);
  history.push(snap);
  if (history.length > 80) history.shift();
  historyIndex = history.length - 1;
  updateUndoButtons();
}

function updateUndoButtons() {
  $('#btn-undo').disabled = historyIndex <= 0;
  $('#btn-redo').disabled = historyIndex >= history.length - 1;
}

function resetHistory() {
  clearTimeout(historyCoalesce);
  historyCoalesce = 0;
  history = [JSON.stringify(state.settings)];
  historyIndex = 0;
  updateUndoButtons();
}

function undo() {
  if (historyIndex <= 0) return;
  historyIndex--;
  restore();
}
function redo() {
  if (historyIndex >= history.length - 1) return;
  historyIndex++;
  restore();
}
function restore() {
  restoring = true;
  state.settings = makeSettings(JSON.parse(history[historyIndex]));
  // A pinned 3D palette belongs to the previous automatic palette count.
  pinPalette = null;
  state.results.clear();
  syncControls();
  scheduleProcess();
  saveSettings();
  touchProject();
  restoring = false;
  updateUndoButtons();
}

function onSettingsChanged() {
  if (state.mode === '3d') pinPalette = null;
  state.results.clear();
  clearTimeout(historyCoalesce);
  historyCoalesce = setTimeout(pushHistory, 350);
  saveSettings();
  touchProject();
  scheduleProcess();
}

function setSettings(next, { immediate = true } = {}) {
  state.settings = makeSettings(next);
  // Styles and presets can change the automatic palette; never reuse the old pin.
  pinPalette = null;
  state.results.clear();
  syncControls();
  scheduleProcess(immediate);
  saveSettings();
  touchProject();
  pushHistory();
}

/* -------------------------------------------------------------- palettes */

function currentPaletteColors() {
  const p = state.settings.palette;
  if (p.mode === 'preset') return (PALETTES.find((x) => x.id === p.id) || PALETTES[0]).colors;
  if (p.mode === 'custom') return p.colors || [];
  const r = activeResult();
  return r ? r.palette : [];
}

function renderPaletteSwatches() {
  const wrap = $('#palette-swatches');
  const colors = currentPaletteColors();
  wrap.innerHTML = '';
  const shown = colors.slice(0, 64);
  for (const hex of shown) {
    const d = document.createElement('div');
    d.className = 'sw';
    d.style.background = `#${hex}`;
    d.title = `#${hex}`;
    wrap.append(d);
  }
  if (!shown.length) {
    const d = document.createElement('div');
    d.className = 'sw empty';
    wrap.append(d);
  }
}

function fillSelects() {
  const dither = $('#dither-method');
  dither.innerHTML = '';
  for (const m of DITHER_METHODS) {
    const o = document.createElement('option');
    o.value = m.id;
    o.textContent = m.name;
    dither.append(o);
  }
  dither.dataset.setting = 'dither.method';

  const scaleSel = $('#scale-method');
  scaleSel.innerHTML = '';
  for (const m of SCALE_METHODS) {
    const o = document.createElement('option');
    o.value = m.id;
    o.textContent = m.name;
    scaleSel.append(o);
  }

  const preset = $('#palette-preset');
  preset.innerHTML = '';
  for (const p of PALETTES) {
    const o = document.createElement('option');
    o.value = p.id;
    o.textContent = `${p.name} (${p.count})`;
    preset.append(o);
  }
  preset.dataset.setting = 'palette.id';
}

/* --------------------------------------------------------------- filters */

const FILTER_ROWS = [
  { path: 'filters.outline', label: 'Expand outlines', max: 4, step: 1, def: 1 },
  { path: 'filters.median', label: 'Median', max: 4, step: 1, def: 1 },
  { path: 'filters.bilateral', label: 'Bilateral', max: 4, step: 1, def: 2 },
  { path: 'filters.kuwahara', label: 'Kuwahara', max: 4, step: 1, def: 2 },
  { path: 'filters.blur', label: 'Blur', max: 6, step: 1, def: 1 },
  { path: 'filters.sharpen', label: 'Sharpen', max: 1, step: 0.05, def: 0.5 },
  { path: 'filters.edges', label: 'Edge lines', max: 1, step: 0.05, def: 0.6 },
  { path: 'stylize.posterize', label: 'Shade bands', max: 8, step: 1, def: 4 },
  { path: 'stylize.hatch', label: 'Hatching', max: 1, step: 0.05, def: 0.7 },
  { path: 'stylize.hatchMode', label: 'Hatch direction', def: 'fixed',
    options: [{ value: 'fixed', label: 'Diagonal' }, { value: 'contour', label: 'Follow form' }] },
  { path: 'stylize.halftone', label: 'Dot screen', max: 8, step: 1, def: 4 },
  { path: 'stylize.scanlines', label: 'Scanlines', max: 1, step: 0.05, def: 0.35 },
  { path: 'stylize.inklines', label: 'Edge ink', max: 1, step: 0.02, def: 0.2 },
];

function buildFilterRows() {
  const wrap = $('#filter-rows');
  wrap.innerHTML = '';
  for (const f of FILTER_ROWS) {
    const row = document.createElement('div');
    row.className = 'filter-row';
    if (f.options) {
      // a plain choice (not on/off + amount): label + select, same data-setting hook
      const label = document.createElement('label');
      label.dataset.i18n = f.label;
      label.textContent = tr(f.label);
      label.style.flex = '1';
      const select = document.createElement('select');
      select.dataset.setting = f.path;
      for (const opt of f.options) {
        const o = document.createElement('option');
        o.value = opt.value;
        o.dataset.i18n = opt.label;
        o.textContent = tr(opt.label);
        select.append(o);
      }
      row.append(label, select);
      wrap.append(row);
      continue;
    }
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.dataset.setting = f.path;
    cb.dataset.on = String(f.def);
    const label = document.createElement('label');
    label.dataset.i18n = f.label;
    label.textContent = tr(f.label);
    const range = document.createElement('input');
    range.type = 'range';
    range.min = '0';
    range.max = String(f.max);
    range.step = String(f.step);
    range.dataset.setting = f.path;
    const num = document.createElement('input');
    num.type = 'number';
    num.min = '0';
    num.max = String(f.max);
    num.step = String(f.step);
    num.dataset.setting = f.path;
    row.append(cb, label, range, num);
    wrap.append(row);
  }
}

/* ------------------------------------------------------------- clipboard */

async function pasteFromClipboard() {
  try {
    const items = await navigator.clipboard.read();
    for (const item of items) {
      const type = item.types.find((t) => t.startsWith('image/'));
      if (type) {
        const blob = await item.getType(type);
        const file = new File([blob], `pasted.${type.split('/')[1]}`, { type });
        await addFiles([file], { replace: state.frames.length === 0 });
        return;
      }
    }
  } catch { /* Clipboard API denied: the normal Ctrl+V handler still works. */ }
}

/* -------------------------------------------------------------- samples */

let sampleImageGeneration = 0;

async function loadSample() {
  const generation = ++sampleImageGeneration;
  try {
    const res = await fetch('assets/sample.png');
    if (generation !== sampleImageGeneration) return;
    if (!res.ok) throw new Error(tr('The sample image asset is missing (assets/sample.png).'));
    const blob = await res.blob();
    if (generation !== sampleImageGeneration) return;
    const file = new File([blob], 'sample.png', { type: 'image/png' });
    await addFiles([file], { replace: true });
  } catch (err) {
    if (generation !== sampleImageGeneration) return;
    console.warn('sample image unavailable', err);
    showAppNotice(tr('Could not load the sample image: {message}', {
      message: err?.message || tr('Could not load the sample image.'),
    }), { kind: 'error' });
  }
}

/* ---------------------------------------------------------------- modals */

let modalReturnFocus = null;

let modalGeneration = 0;

function openModal(title, bodyEl, footerEl) {
  if (!openingVideoModal) cancelPendingVideoImport();
  modalGeneration++;
  modalRefresh = null;
  if ($('#modal').hidden) {
    modalReturnFocus = document.activeElement?.closest('.more')?.querySelector('summary')
      || (document.activeElement instanceof HTMLElement ? document.activeElement : null);
  }
  const titleEl = $('#modal-title');
  titleEl.dataset.i18n = title;
  titleEl.textContent = tr(title);
  const body = $('#modal-body');
  body.innerHTML = '';
  if (bodyEl) body.append(bodyEl);
  const footer = $('#modal-footer');
  footer.innerHTML = '';
  if (footerEl) footer.append(footerEl);
  $('#modal').hidden = false;
  // Land on the first real field, not on the page behind the dialog.
  const focusTarget = body.querySelector('input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled])')
    || footer.querySelector('button:not([disabled])')
    || $('#modal-close');
  focusTarget?.focus();
}
let modalCleanup = null;
let modalRefresh = null;
let videoLoadGeneration = 0;
let pendingVideoCleanup = null;
let openingVideoModal = false;
function cancelPendingVideoImport() {
  videoLoadGeneration++;
  const cleanup = pendingVideoCleanup;
  pendingVideoCleanup = null;
  if (cleanup) cleanup();
}
function closeModal() {
  modalGeneration++;
  $('#modal').hidden = true;
  modalRefresh = null;
  const cleanup = modalCleanup;
  modalCleanup = null;
  if (cleanup) cleanup();
  if (modalReturnFocus?.isConnected) modalReturnFocus.focus();
  modalReturnFocus = null;
}

function button(label, onClick, cls = 'btn') {
  const b = document.createElement('button');
  b.className = cls;
  b.dataset.i18n = label;
  b.textContent = tr(label);
  b.addEventListener('click', onClick);
  return b;
}

/* ---- presets ---- */

let customPresetCache = null;

function normalizeCustomPresets(value) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((preset) => preset && typeof preset === 'object'
      && typeof preset.name === 'string' && preset.name.trim()
      && preset.settings && typeof preset.settings === 'object' && !Array.isArray(preset.settings))
    .map((preset) => ({ name: preset.name.trim().slice(0, 80), settings: preset.settings }));
}

function customPresets() {
  if (customPresetCache) return customPresetCache.slice();
  try {
    customPresetCache = normalizeCustomPresets(JSON.parse(localStorage.getItem('pixelmill.presets') || '[]'));
  } catch {
    customPresetCache = [];
  }
  return customPresetCache.slice();
}

/** Keep the preset in memory even when storage rejects it, so the editor still works. */
function saveCustomPresets(list) {
  customPresetCache = normalizeCustomPresets(list);
  try {
    localStorage.setItem('pixelmill.presets', JSON.stringify(customPresetCache));
    return true;
  } catch {
    return false;
  }
}

function fillStyleSelect() {
  const sel = $('#style-select');
  if (!sel) return;
  for (const style of STYLES) {
    const opt = document.createElement('option');
    opt.value = style.id;
    opt.textContent = style.name;
    opt.title = style.note;
    sel.append(opt);
  }
  sel.addEventListener('change', () => {
    const style = STYLES.find((s) => s.id === sel.value);
    if (!style) return;
    // a style is a whole look: start from defaults instead of stacking knobs
    setSettings(makeSettings(style.settings));
    sel.value = '';
  });
}

function openPresets() {
  const body = document.createElement('div');
  const builtins = document.createElement('div');
  builtins.className = 'preset-list';
  for (const p of PRESETS) {
    const card = document.createElement('button');
    card.className = 'preset-card';
    const name = document.createElement('strong');
    name.textContent = p.name;
    const detail = document.createElement('small');
    detail.textContent = describeSettings(p.settings);
    card.append(name, detail);
    card.addEventListener('click', () => {
      setSettings({ ...state.settings, ...p.settings });
      closeModal();
    });
    builtins.append(card);
  }
  body.append(builtins);

  const mine = customPresets();
  if (mine.length) {
    const h = document.createElement('h4');
    h.dataset.i18n = 'My presets';
    h.textContent = tr('My presets');
    h.style.margin = '4px 0 0';
    body.append(h);
    const list = document.createElement('div');
    list.className = 'preset-list';
    mine.forEach((p, i) => {
      const card = document.createElement('button');
      card.className = 'preset-card';
      const name = document.createElement('strong');
      name.textContent = p.name;
      const detail = document.createElement('small');
      detail.dataset.i18n = 'click to load · shift-click to delete';
      detail.textContent = tr('click to load · shift-click to delete');
      card.append(name, detail);
      card.addEventListener('click', (ev) => {
        if (ev.shiftKey) {
          if (!window.confirm(tr('Delete the preset "{name}"?', { name: p.name }))) return;
          const next = mine.slice();
          next.splice(i, 1);
          const stored = saveCustomPresets(next);
          openPresets();
          showAppNotice(stored
            ? tr('Preset "{name}" deleted.', { name: p.name })
            : tr('Preset deleted for this session only; the browser did not allow updating storage.'),
          { kind: stored ? 'info' : 'warning' });
          return;
        }
        setSettings({ ...state.settings, ...p.settings });
        closeModal();
      });
      list.append(card);
    });
    body.append(list);
  }

  const saveRow = document.createElement('div');
  saveRow.className = 'row';
  const input = document.createElement('input');
  input.dataset.i18nPlaceholder = 'Name for the current settings';
  input.placeholder = tr('Name for the current settings');
  input.style.cssText = 'flex:1;background:#0e1013;border:1px solid var(--line);border-radius:6px;padding:7px 9px;';
  const save = button('Save as preset', () => {
    const name = input.value.trim() || tr('Untitled preset');
    const list = customPresets();
    list.push({ name, settings: state.settings });
    const stored = saveCustomPresets(list);
    openPresets();
    showAppNotice(stored
      ? tr('Preset "{name}" saved.', { name })
      : tr('Preset saved for this session only; the browser did not allow storing it.'),
    { kind: stored ? 'info' : 'warning' });
  });
  saveRow.append(input, save);
  body.append(saveRow);

  openModal('Presets', body, button('Close', closeModal));
}

function describeSettings(s) {
  const bits = [];
  if (s.palette?.mode === 'auto') bits.push(`auto ${s.palette.count || 16} colours`);
  else if (s.palette?.mode === 'preset') bits.push(s.palette.id);
  else if (s.palette?.mode === 'rgb15') bits.push('15-bit');
  if (s.dither?.method && s.dither.method !== 'none') bits.push(s.dither.method);
  if (s.scaleMethod) bits.push(s.scaleMethod);
  if (s.targetPx) bits.push(`${s.targetPx}px`);
  return bits.join(' · ') || 'custom';
}

/* ---- export ---- */

function openVariations() {
  const source = activeResult();
  if (!source) {
    showAppNotice(tr('Load an image before generating variations.'), { kind: 'warning' });
    return;
  }
  const body = document.createElement('div');
  const styleBoxes = STYLES.map((style) => `<label title="${style.note}"><input type="checkbox" value="${style.id}" ${style.id === 'nes' ? 'checked' : ''}/> ${style.name}</label>`).join('');
  const countBoxes = VARIATION_COUNTS.map((count) => `<label><input type="checkbox" value="${count}" ${count === 8 || count === 16 ? 'checked' : ''}/> ${tr('{n} colours', { n: count })}</label>`).join('');
  const scaleBoxes = VARIATION_SCALES.map((scale) => `<label><input type="checkbox" value="${scale}" ${scale === 1 || scale === 4 ? 'checked' : ''}/> ${scale}×</label>`).join('');
  body.innerHTML = `
    <div class="variation-grid">
      <fieldset><legend data-i18n="Styles">Styles</legend><div class="variation-styles">${styleBoxes}</div></fieldset>
      <fieldset><legend data-i18n="Auto palette">Auto palette</legend>${countBoxes}</fieldset>
      <fieldset><legend data-i18n="Scales">Scales</legend>${scaleBoxes}</fieldset>
    </div>
    <div class="note" id="var-note" role="status"></div>
    <div id="var-gallery" class="var-gallery"></div>
  `;
  applyTranslations(body);
  const selected = (selector) => Array.from(body.querySelectorAll(`${selector} input:checked`)).map((input) => input.value);
  const note = body.querySelector('#var-note');
  const gallery = body.querySelector('#var-gallery');
  const sourceName = state.frames[state.index]?.name || 'pixelfoundry';
  const fps = state.fps || 12;
  const lane = makeLane();
  let generation = 0;
  let timer;
  const resetGallery = () => {
    generation++;
    clearTimeout(timer);
    cancelLane(lane);
    gallery.replaceChildren();
  };
  const renderGallery = async (groups, token) => {
    try {
      for (const { variant, scales } of groups) {
        const result = await convertOn(lane, source, variant.settings, null);
        if (token !== generation || !gallery.isConnected) return;
        const card = document.createElement('figure');
        const canvas = canvasFromImageData(result);
        const caption = document.createElement('figcaption');
        const title = document.createElement('strong');
        title.textContent = variant.styleName;
        const tone = variant.count ? tr('{n} colours', {n: variant.count}) : tr('Fixed palette');
        caption.append(title, `${tone} · ${scales.map(s => `${s}×`).join(' / ')}`);
        card.append(canvas, caption);
        gallery.append(card);
        if (!lane.worker) await new Promise(resolve => setTimeout(resolve, 0));
        if (token !== generation) return;
      }
    } catch {
      if (token === generation) note.textContent = tr('Preview unavailable. You can still generate the ZIP.');
    } finally {
      if (token === generation) gallery.removeAttribute('aria-busy');
    }
  };
  let plan = [];
  const update = () => {
    resetGallery();
    gallery.removeAttribute('aria-busy');
    plan = [];
    try {
      plan = planVariations({
        styleIds: selected('.variation-styles'),
        counts: selected('fieldset:nth-child(2)').map(Number),
        scales: selected('fieldset:nth-child(3)').map(Number),
      });
      const fixed = plan.filter((variant) => variant.count === null).length;
      note.textContent = tr('{n} PNG file(s) + variations.json, packed as ZIP.', { n: plan.length })
        + (fixed ? ` ${tr('{n} use the style fixed palette.', { n: fixed })}` : '');
      generate.disabled = false;
      const groups = previewGroups(plan);
      gallery.setAttribute('aria-busy', 'true');
      timer = setTimeout(renderGallery, 140, groups, generation);
    } catch (error) {
      note.textContent = localizedVariationError(error);
      generate.disabled = true;
    }
  };
  body.addEventListener('change', update);
  const generate = button('Generate ZIP', () => {
    if (!plan.length) return;
    const copy = plan.slice();
    closeModal();
    runVariationBatch(copy, source, sourceName, fps);
  }, 'btn primary');
  generate.disabled = true;
  openModal('Batch variations', body, null);
  modalCleanup = () => { resetGallery(); lane.worker?.terminate(); };
  const footer = $('#modal-footer');
  footer.append(button('Cancel', closeModal), generate);
  modalRefresh = update;
  update();
}

async function runVariationBatch(plan, source, sourceName, fps) {
  if (!source || !plan.length) return;
  const body = document.createElement('div');
  body.innerHTML = `
    <div class="note" id="var-status">${tr('Starting…')}</div>
    <div class="variation-progress"><span id="var-bar"></span></div>
  `;
  let cancelled = false;
  openModal('Generating variations', body, button('Cancel', () => {
    cancelled = true;
    closeModal();
  }));
  // Escape, the close button and a backdrop click all run this cleanup too.
  modalCleanup = () => { cancelled = true; };
  const status = body.querySelector('#var-status');
  const bar = body.querySelector('#var-bar');
  const entries = [];
  try {
    for (let i = 0; i < plan.length; i++) {
      if (cancelled) break;
      const variant = plan[i];
      status.textContent = `${i + 1} / ${plan.length} · ${variant.label}`;
      bar.style.width = `${Math.round((i / plan.length) * 100)}%`;
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (cancelled) break;
      const result = convertFrame(source, variant.settings, null);
      const blob = await rasterize(result, variant.scale);
      entries.push({ name: variationFileName(variant), data: new Uint8Array(await blob.arrayBuffer()) });
      bar.style.width = `${Math.round(((i + 1) / plan.length) * 100)}%`;
    }
    if (cancelled) {
      showAppNotice(tr('Variations cancelled; no file was downloaded.'), { kind: 'info' });
      return;
    }
    entries.push({
      name: 'variations.json',
      data: JSON.stringify(variationManifest(plan, { source: sourceName, fps }), null, 2) + '\n',
    });
    const bytes = buildZip(entries);
    const base = safeExportName(sourceName.replace(/\.[^.]+$/, ''));
    closeModal();
    download(new Blob([bytes], { type: 'application/zip' }), `${base}_variations.zip`);
    showAppNotice(tr(plan.length === 1 ? '{n} variation exported to {file}.' : '{n} variations exported to {file}.', { n: plan.length, file: `${base}_variations.zip` }), { kind: 'info' });
  } catch (error) {
    console.error(error);
    closeModal();
    showAppNotice(tr('Variations failed: {message}', { message: localizedExportError(error) || tr('Could not generate the ZIP.') }), { kind: 'error' });
  }
}

function openExport() {
  const body = document.createElement('div');
  body.className = 'grid2';
  body.innerHTML = `
    <label><span data-i18n="Scale">Scale</span>
      <select id="exp-scale">
        <option value="1" data-i18n="1× (native)">1× (native)</option>
        <option value="2">2×</option>
        <option value="3">3×</option>
        <option value="4" selected>4×</option>
        <option value="6">6×</option>
        <option value="8">8×</option>
      </select>
    </label>
    <label><span data-i18n="Format">Format</span>
      <select id="exp-format">
        <option value="png" data-i18n="PNG (current frame)">PNG (current frame)</option>
        <option value="sheet" data-i18n="Sprite sheet (all frames)">Sprite sheet (all frames)</option>
        <option value="sequence" data-i18n="PNG sequence (all frames)">PNG sequence (all frames)</option>
        <option value="gif" data-i18n="Animated GIF (all frames)">Animated GIF (all frames)</option>
      </select>
    </label>
    <label><span data-i18n="Sheet columns">Sheet columns</span>
      <input id="exp-cols" type="number" min="1" max="32" value="8" />
    </label>
    <label><span data-i18n="Cell padding">Cell padding</span>
      <input id="exp-pad" type="number" min="0" max="16" value="0" />
    </label>
    <label><span data-i18n="Packing">Packing</span>
      <select id="exp-packing">
        <option value="grid" selected data-i18n="Uniform grid">Uniform grid</option>
        <option value="compact" data-i18n="Compact (trim + pack)">Compact (trim + pack)</option>
      </select>
    </label>
    <label><span data-i18n="Max width">Max width</span>
      <input id="exp-maxwidth" type="number" min="64" max="8192" step="64" value="2048" />
    </label>
    <label><span data-i18n="Atlas JSON">Atlas JSON</span>
      <select id="exp-atlas">
        <option value="none" selected data-i18n="None">None</option>
        <option value="json" data-i18n="Plain JSON">Plain JSON</option>
        <option value="phaser" data-i18n="Phaser 3">Phaser 3</option>
        <option value="texturepacker" data-i18n="TexturePacker / Aseprite">TexturePacker / Aseprite</option>
      </select>
    </label>
    <label><span data-i18n="File name">File name</span>
      <input id="exp-name" type="text" value="pixelfoundry" />
    </label>
    <label class="clip-field" hidden>
      <span data-i18n="Animations (optional)">Animations (optional)</span>
      <textarea class="code" rows="2" id="exp-clips" maxlength="56000" placeholder="Idle: 1-4&#10;Run: 5-8" aria-describedby="clip-help clip-error"></textarea>
      <span id="clip-help" data-i18n="One unique name per line. Frames start at 1. Only for this export."></span>
      <span id="clip-error" role="alert"></span>
    </label>
  `;
  applyTranslations(body);
  body.querySelector('#exp-cols').value = String(suggestSheetColumns(state.frames.length, 8));
  const note = document.createElement('div');
  note.className = 'note';
  body.append(note);
  const clips = body.querySelector('#exp-clips');
  const clipError = body.querySelector('#clip-error');
  let tags = [];
  function validateClips() {
    const enabled = body.querySelector('#exp-format').value === 'sheet' && body.querySelector('#exp-atlas').value !== 'none';
    clips.parentElement.hidden = !enabled;
    clips.disabled = !enabled;
    try {
      tags = parseAnimationRanges(enabled ? clips.value : '', state.frames.length);
      clipError.textContent = '';
    } catch (error) {
      clipError.textContent = tr('Line {line}: use a unique name and a range from 1 to {n}.', { line: error.line, n: state.frames.length });
    }
    clips.setAttribute('aria-invalid', String(!!clipError.textContent));
    return !clipError.textContent;
  }
  const updateNote = () => {
    exportButton.disabled = !validateClips();
    const r = activeResult();
    if (!r) { note.textContent = tr('Load an image first.'); return; }
    const s = Number(body.querySelector('#exp-scale').value) || 1;
    const format = body.querySelector('#exp-format').value;
    const atlas = body.querySelector('#exp-atlas').value;
    const pad = Number(body.querySelector('#exp-pad').value) || 0;
    const packing = body.querySelector('#exp-packing').value;
    const maxWidth = Number(body.querySelector('#exp-maxwidth').value) || 2048;
    const columns = Math.min(clamp(Number(body.querySelector('#exp-cols').value) || 8, 1, 64), Math.max(1, state.frames.length));
    const rows = Math.ceil(Math.max(1, state.frames.length) / columns);
    const parts = [tr('Output: {w} × {h} px ({scale}× of {baseW} × {baseH}) · {n} frame(s).', {
      w: r.w * s, h: r.h * s, scale: s, baseW: r.w, baseH: r.h, n: state.frames.length,
    })];
    if (format === 'sheet') {
      parts.push(packing === 'compact'
        ? tr('Compact sheet, trimmed sprites, max {max}px wide, {pad}px gap.', { max: maxWidth, pad: pad * s })
        : tr('Grid {cols} × {rows}, sheet {w} × {h} px, {pad}px gap.', {
          cols: columns, rows, w: (r.w + pad) * columns * s, h: (r.h + pad) * rows * s, pad: pad * s,
        }));
      if (atlas !== 'none') parts.push(tr('Atlas: {format}.', { format: atlas }));
      if (tags.length && !exportButton.disabled) parts.push(tr('Animations: {n}.', { n: tags.length }));
    }
    if (format === 'gif' || (format === 'sheet' && atlas !== 'none')) {
      parts.push(tr('One cycle: {ms} ms.', { ms: animationDurationMs(state.frames, state.fps, format === 'gif') }));
    }
    if (format === 'gif') {
      // the converted frames on hand tell whether one GIF palette holds them;
      // 15-bit colour (the PS1 style) usually does not
      const ready = state.frames.map((_, i) => state.results.get(i)).filter(Boolean);
      const info = ready.length ? gifColourInfo(ready) : null;
      if (info && info.reduced) {
        parts.push(tr('These frames use {n} colours; a GIF holds 256, so the export picks the 256 that fit best. Use PNG to keep every colour.', { n: info.colours }));
      }
    }
    note.textContent = parts.join(' ');
  };
  body.querySelector('#exp-scale').addEventListener('change', updateNote);
  const syncSheetFields = () => {
    const sheet = body.querySelector('#exp-format').value === 'sheet';
    const compact = body.querySelector('#exp-packing').value === 'compact';
    body.querySelector('#exp-atlas').disabled = !sheet;
    body.querySelector('#exp-pad').disabled = !sheet;
    body.querySelector('#exp-packing').disabled = !sheet;
    body.querySelector('#exp-cols').disabled = !sheet || compact;
    body.querySelector('#exp-maxwidth').disabled = !sheet || !compact;
    updateNote();
  };
  body.querySelector('#exp-format').addEventListener('change', syncSheetFields);
  body.querySelector('#exp-packing').addEventListener('change', syncSheetFields);
  body.querySelector('#exp-atlas').addEventListener('change', updateNote);
  body.querySelector('#exp-pad').addEventListener('input', updateNote);
  body.querySelector('#exp-cols').addEventListener('input', updateNote);
  body.querySelector('#exp-maxwidth').addEventListener('input', updateNote);
  clips.addEventListener('input', updateNote);
  const exportButton = button('Export', async () => {
      if (!validateClips()) { updateNote(); return; }
      const scale = Number($('#exp-scale').value);
      const format = $('#exp-format').value;
      const name = safeExportName($('#exp-name').value);
      const atlas = $('#exp-atlas').value;
      const pad = Number($('#exp-pad').value) || 0;
      const packing = $('#exp-packing').value;
      const maxWidth = Number($('#exp-maxwidth').value) || 2048;
      closeModal();
      try {
        await doExport({ scale, format, name, cols: Number($('#exp-cols').value) || 8, pad, atlas, packing, maxWidth, tags });
      } catch (error) {
        console.error(error);
        showAppNotice(tr('Export failed: {message}', { message: localizedExportError(error) || tr('Could not generate the file.') }), { kind: 'error' });
      }
    }, 'btn primary');
  syncSheetFields();
  openModal('Export', body, null);
  modalRefresh = updateNote;
  $('#modal-footer').append(button('Cancel', closeModal), exportButton);
}

function captureExportSnapshot({ withPalette = true, frames: sourceFrames = state.frames, index = state.index, settings: sourceSettings = imageProcessingSettings(), fps = state.fps, loop = state.loop } = {}) {
  const settings = makeSettings(JSON.parse(JSON.stringify(sourceSettings)));
  const liveIndex = sourceFrames.indexOf(liveShot);
  const leasedFrames = [];
  // Freeze metadata too: frame names, durations and fps stay consistent even
  // if the user edits or renames the batch while a slow export runs.
  const frames = sourceFrames.map((frame) => {
    if (frame === liveShot) return { ...frame, data: new Uint8ClampedArray(frame.data), canvas: null };
    exportFrameLeases.set(frame, (exportFrameLeases.get(frame) || 0) + 1);
    leasedFrames.push(frame);
    return { ...frame };
  });
  try {
    let shared = null;
    const pinned = withPalette && state.mode === '3d' ? pinnedPalette() : null;
    if (pinned) {
      shared = pinned.slice();
    } else if (withPalette && settings.palette.mode === 'auto' && settings.sharedPalette && frames.length > 1) {
      // the preview's palette when it is current; otherwise build it here
      shared = finishedSharedPalette(sourceFrames, settings) || paletteForFrames(frames, settings);
    }
    const safeIndex = clamp(index, 0, Math.max(0, frames.length - 1));
    const results = new Map(state.results);
    // The live shot is a mutable preview: never reuse a cached result for it.
    if (liveIndex >= 0) results.delete(liveIndex);
    return {
      frames, settings, shared, results, index: safeIndex, leasedFrames,
      fps: clamp(Math.round(Number(fps) || 12), 1, 60),
      loop: Boolean(loop),
    };
  } catch (error) {
    for (const frame of leasedFrames) {
      const count = (exportFrameLeases.get(frame) || 1) - 1;
      if (count > 0) exportFrameLeases.set(frame, count);
      else exportFrameLeases.delete(frame);
    }
    releaseUnusedFrames(leasedFrames);
    throw error;
  }
}

function releaseExportSnapshot(snapshot) {
  for (const frame of snapshot.leasedFrames) {
    const count = (exportFrameLeases.get(frame) || 1) - 1;
    if (count > 0) exportFrameLeases.set(frame, count);
    else exportFrameLeases.delete(frame);
  }
  releaseUnusedFrames(snapshot.leasedFrames);
  snapshot.leasedFrames.length = 0;
}

async function exportFrameResult(snapshot, index) {
  if (snapshot.results.has(index)) return snapshot.results.get(index);
  const frame = snapshot.frames[index];
  if (!frame) throw new Error(tr('Frame {n} no longer exists.', { n: index + 1 }));
  const result = await convertAsync(frame, snapshot.settings, snapshot.shared);
  snapshot.results.set(index, result);
  return result;
}

async function doExport({ scale, format, name, cols, pad = 0, atlas = 'none', packing = 'grid', maxWidth = 2048, tags = [] }) {
  if (!state.frames.length) return;
  clearTimeout(noticeTimer);
  $('#app-notice').replaceChildren();
  $('#app-notice').hidden = true;
  scale = clamp(Math.round(Number(scale) || 1), 1, 8);
  pad = clamp(Math.round(Number(pad) || 0), 0, 16);
  let snapshot;
  try {
  snapshot = captureExportSnapshot();
  if (format === 'png') {
    const r = await exportFrameResult(snapshot, snapshot.index);
    const blob = await rasterize(r, scale);
    download(blob, `${name}_${r.w * scale}x${r.h * scale}.png`);
    return;
  }
  const frames = [];
  for (let i = 0; i < snapshot.frames.length; i++) frames.push(await exportFrameResult(snapshot, i));
  if (format === 'gif') {
    assertGifExportFrames(frames, scale);
    // GIF is indexed, so the scale is applied to the index plane: no canvas
    // round-trip, no interpolation, no palette drift between frames
    const delays = gifDelays(snapshot.frames, snapshot.fps);
    const blob = encodeGif(frames.map((f, i) => ({ ...f, delayMs: delays[i] })), {
      scale,
      delayMs: 1000 / snapshot.fps,
      // A one-shot animation must not carry the loop extension. The GIF encoder
      // omits it for a negative count; 0 means repeat forever.
      loop: snapshot.loop ? 0 : -1,
    });
    download(blob, `${name}_${frames.length}f.gif`);
    return;
  }
  if (format === 'sequence') {
    for (let i = 0; i < frames.length; i++) {
      const blob = await rasterize(frames[i], scale);
      download(blob, `${name}_${String(i + 1).padStart(3, '0')}.png`);
      await new Promise((r) => setTimeout(r, 120));
    }
    return;
  }
  const compact = packing === 'compact';
  const layout = compact
    ? packFrames(frames, { padding: pad, maxWidth })
    : sheetLayout(frames, Math.min(clamp(cols, 1, 64), frames.length), pad);
  const columns = compact ? 0 : layout.cols;
  const rows = compact ? 0 : layout.rows;
  const cw = compact ? 0 : layout.step.x * scale;
  const ch = compact ? 0 : layout.step.y * scale;
  const canvasWidth = layout.size.w * scale;
  const canvasHeight = layout.size.h * scale;
  assertExportBitmap(canvasWidth, canvasHeight, 'spritesheet');
  const canvas = document.createElement('canvas');
  canvas.width = canvasWidth;
  canvas.height = canvasHeight;
  const g = canvas.getContext('2d');
  g.imageSmoothingEnabled = false;
  if (compact) {
    frames.forEach((f, i) => {
      const slot = layout.placed[i];
      if (!slot) return;
      const src = canvasFromImageData(f);
      g.drawImage(
        src,
        slot.sourceX, slot.sourceY, slot.w, slot.h,
        slot.x * scale, slot.y * scale, slot.w * scale, slot.h * scale,
      );
      src.width = 0;
      src.height = 0;
    });
  } else {
    frames.forEach((f, i) => {
      const origin = layout.origin(i);
      const x = origin.x * scale;
      const y = origin.y * scale;
      const big = upscaleToCanvas(f, scale);
      g.drawImage(big, x + Math.floor((cw - big.width) / 2), y + Math.floor((ch - big.height) / 2));
      big.width = 0;
      big.height = 0;
    });
  }
  const blob = await canvasToBlob(canvas, 'image/png');
  const sheetName = compact
    ? `${name}_sheet_${canvasWidth}x${canvasHeight}.png`
    : `${name}_sheet_${columns}x${rows}.png`;
  download(blob, sheetName);

  if (atlas && atlas !== 'none' && ATLAS_FORMATS.includes(atlas)) {
    const json = buildAtlas({
      frames: frames.map((f, i) => ({ w: f.w, h: f.h, name: snapshot.frames[i].name, duration: snapshot.frames[i].duration })),
      layout,
      image: sheetName,
      format: atlas,
      scale,
      fps: snapshot.fps,
      tag: atlas === 'json' ? null : 'animation',
      tags,
      uniqueNames: true,
    });
    setTimeout(() => {
      download(new Blob([JSON.stringify(json, null, 1) + '\n'], { type: 'application/json' }), sheetName.replace(/\.png$/, '.json'));
    }, 150);
  }
  } finally {
    if (snapshot) releaseExportSnapshot(snapshot);
  }
}

function canvasToBlob(canvas, type) {
  return new Promise((resolve, reject) => canvas.toBlob((blob) => {
    if (blob) resolve(blob);
    else reject(new Error(tr('The browser could not encode {type}.', { type })));
  }, type));
}

function upscaleToCanvas(result, scale) {
  const width = result.w * scale;
  const height = result.h * scale;
  assertExportBitmap(width, height, 'imagem exportada');
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const g = c.getContext('2d');
  g.imageSmoothingEnabled = false;
  g.drawImage(resultCanvas(result), 0, 0, c.width, c.height);
  return c;
}

function rasterize(result, scale) {
  return canvasToBlob(upscaleToCanvas(result, scale), 'image/png');
}

/* ---- command line ---- */

function openCli() {
  const body = document.createElement('div');
  const text = document.createElement('textarea');
  text.className = 'code';
  text.value = commandLineText(state.settings);
  const note = document.createElement('div');
  note.className = 'note';
  note.innerHTML = 'The bundled Node CLI runs the exact same pipeline: <code>node cli.mjs in.png out.png --size 128 --dither fs …</code>.<br />Run <code>node cli.mjs --help</code> for every flag.';
  body.append(text, note);
  openModal('Command line', body, null);
  const footer = $('#modal-footer');
  footer.append(
    button('Download settings.json', () => {
      download(new Blob([JSON.stringify(state.settings, null, 2)], { type: 'application/json' }), 'pixelfoundry-settings.json');
    }),
    button('Copy', async () => {
      try { await navigator.clipboard.writeText(text.value); } catch { text.select(); }
    }),
    button('Close', closeModal),
  );
}

/* ---- palette editor ---- */

function openPaletteEditor() {
  const colors = (currentPaletteColors().length ? currentPaletteColors() : ['000000', 'ffffff']).slice();
  const body = document.createElement('div');
  const hint = document.createElement('div');
  hint.className = 'note';
  hint.dataset.i18n = 'After editing, the palette switches to Custom.';
  hint.textContent = tr('After editing, the palette switches to Custom.');
  const grid = document.createElement('div');
  grid.className = 'custom-palette';

  const redraw = () => {
    grid.innerHTML = '';
    colors.forEach((hex, i) => {
      const chip = document.createElement('div');
      chip.className = 'chip';
      chip.style.background = `#${hex}`;
      const input = document.createElement('input');
      input.type = 'color';
      input.value = `#${hex}`;
      input.setAttribute('aria-label', tr('Colour {n}', { n: i + 1 }));
      input.addEventListener('input', () => {
        colors[i] = input.value.slice(1).toLowerCase();
        chip.style.background = input.value;
        apply();
      });
      const del = document.createElement('button');
      del.textContent = '×';
      del.disabled = colors.length <= 1;
      del.title = tr('Remove colour');
      del.setAttribute('aria-label', tr('Remove colour'));
      del.addEventListener('click', () => {
        if (colors.length <= 1) return;
        colors.splice(i, 1);
        redraw();
        apply();
      });
      chip.append(input, del);
      grid.append(chip);
    });
  };
  const apply = () => {
    state.settings.palette = { ...state.settings.palette, mode: 'custom', colors: colors.slice() };
    syncControls();
    onSettingsChanged();
  };
  redraw();
  body.append(hint, grid);

  const row = document.createElement('div');
  row.className = 'row';
  row.append(
    button('Add colour', () => {
      colors.push('ff00ff');
      redraw();
      apply();
    }, 'btn small'),
    button('From the result', () => {
      const r = activeResult();
      if (!r) return;
      const ex = extractPalette(r, Math.min(32, Math.max(4, state.settings.palette.count)));
      colors.length = 0;
      colors.push(...ex);
      redraw();
      apply();
    }, 'btn small'),
  );
  body.append(row);
  openModal('Edit palette', body, button('Done', closeModal));
}

/* ---- import palette ---- */

let paletteImportGeneration = 0;

async function importPaletteFile(file) {
  if (!file) return;
  const generation = ++paletteImportGeneration;
  try {
    let colors = [];
    if (/\.png$/i.test(file.name)) {
      const bmp = await createImageBitmap(file).catch(() => {
        throw new Error(tr('Could not decode the palette image.'));
      });
      if (generation !== paletteImportGeneration) {
        bmp.close?.();
        return;
      }
      try {
        checkImageSize(bmp.width, bmp.height, MAX_IMPORT_PIXELS);
        const c = document.createElement('canvas');
        c.width = bmp.width; c.height = bmp.height;
        const g = c.getContext('2d');
        g.drawImage(bmp, 0, 0);
        const d = g.getImageData(0, 0, c.width, c.height);
        const set = new Map();
        for (let i = 0; i < d.data.length; i += 4) {
          if (d.data[i + 3] < 8) continue;
          const hex = rgbToHex(d.data[i], d.data[i + 1], d.data[i + 2]);
          set.set(hex, (set.get(hex) || 0) + 1);
        }
        colors = [...set.entries()].sort((a, b) => b[1] - a[1]).slice(0, 64).map(([h]) => h);
      } finally {
        bmp.close?.();
      }
    } else {
      const text = await file.text();
      if (generation !== paletteImportGeneration) return;
      colors = parsePaletteText(text).slice(0, 64);
    }
    if (generation !== paletteImportGeneration) return;
    if (!colors.length) {
      showAppNotice(tr('No colours found in {name}.', { name: file.name }), { kind: 'warning' });
      return;
    }
    state.settings.palette = { ...state.settings.palette, mode: 'custom', colors };
    syncControls();
    onSettingsChanged();
    showAppNotice(tr('{n} colours imported from {name}.', { n: colors.length, name: file.name }), { kind: 'success' });
  } catch (error) {
    if (generation !== paletteImportGeneration) return;
    console.error(error);
    showAppNotice(tr('Could not import the palette: {message}', { message: error?.message || tr('Unknown error.') }), { kind: 'error' });
  }
}

/* ---- sprite sheet cutting ---- */

function openCutSheet() {
  if (state.mode !== 'image' || !state.frames.length) return;
  const body = document.createElement('div');
  const maxCols = 32, maxRows = 32;
  body.innerHTML = `
    <p class="note" data-i18n="Splits the selected frame into a grid of images. Leave both at 0 to guess from square-ish cells.">Splits the selected frame into a grid of images. Leave both at 0 to guess from square-ish cells.</p>
    <div class="grid2">
      <label><span data-i18n="Columns">Columns</span> <input id="cut-cols" type="number" min="0" max="${maxCols}" value="0" /></label>
      <label><span data-i18n="Rows">Rows</span> <input id="cut-rows" type="number" min="0" max="${maxRows}" value="1" /></label>
    </div>
  `;
  applyTranslations(body);
  openModal('Cut sprite sheet', body, null);
  const footer = $('#modal-footer');
  footer.append(
    button('Cancel', closeModal),
    button('Cut', () => {
      const frame = state.frames[state.index];
      if (!frame) return;
      let cols = clamp(Math.floor(Number($('#cut-cols').value) || 1), 1, maxCols);
      let rows = clamp(Math.floor(Number($('#cut-rows').value) || 1), 1, maxRows);
      if (!Number($('#cut-cols').value) && !Number($('#cut-rows').value)) {
        cols = Math.max(1, Math.min(maxCols, Math.round(frame.w / frame.h)));
        rows = 1;
      }
      const cw = Math.floor(frame.w / cols);
      const ch = Math.floor(frame.h / rows);
      if (cw < 1 || ch < 1) {
        showAppNotice(tr('The grid is larger than the frame. Reduce columns or rows.'), { kind: 'warning' });
        return;
      }
      const resultCount = state.frames.length - 1 + cols * rows;
      if (resultCount > MAX_PROJECT_FRAMES) {
        showAppNotice(tr('The grid would create {n} frame(s); the project limit is {limit}.', {
          n: resultCount, limit: MAX_PROJECT_FRAMES,
        }), { kind: 'warning' });
        return;
      }
      const newFrames = [];
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const canvas = document.createElement('canvas');
          canvas.width = cw;
          canvas.height = ch;
          canvas.getContext('2d').drawImage(frame.canvas, c * cw, r * ch, cw, ch, 0, 0, cw, ch);
          newFrames.push(frameFromCanvas(canvas, `${frame.name} [${r * cols + c + 1}]`));
        }
      }
      state.frames.splice(state.index, 1, ...newFrames);
      closeModal();
      afterFramesChanged();
      releaseUnusedFrames([frame]);
      showAppNotice(tr('Cut into {n} frame(s).', { n: newFrames.length }), { kind: 'success' });
    }, 'btn primary'),
  );
}

/* --------------------------------------------------------------- keyboard */

function onKey(e) {
  if (!$('#modal').hidden) {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeModal();
    }
    return;
  }
  const tag = (e.target.tagName || '').toLowerCase();
  const typing = tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    // Inside a field, Ctrl+Z belongs to the field's own text history. Taking it
    // over here would silently undo project settings while the user edits a
    // number or a frame name.
    if (typing) return;
    e.preventDefault();
    if (e.shiftKey) redo(); else undo();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') {
    e.preventDefault();
    if (e.shiftKey) $('#project-input').click();
    else openImagePicker('replace');
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault();
    saveProject();
    return;
  }
  if (typing) return;
  if (e.key === ' ') {
    // Space is the native activation key for a focused button. Toggling the
    // compare view here instead would make every toolbar control unusable
    // from the keyboard.
    if (tag === 'button' || tag === 'summary' || tag === 'a') return;
    e.preventDefault();
    setCompare(!state.compare);
  } else if (e.key.toLowerCase() === 'e') {
    openExport();
  } else if (e.key.toLowerCase() === 'o') {
    toggleOnion();
  } else if (e.key === 'Delete' && e.shiftKey) {
    deleteCurrentFrame();
  } else if (e.key.toLowerCase() === 'f') {
    if (state.mode === '3d' && scene3d && scene3d.model) {
      scene3d.frameModel();
      refreshLive();
      return;
    }
    state.zoomMode = 'fit';
    state.pan = { x: 0, y: 0 };
    render();
  } else if (e.key === '+' || e.key === '=') {
    zoomBy(1.25);
  } else if (e.key === '-') {
    zoomBy(1 / 1.25);
  } else if (e.key === 'ArrowRight' && state.frames.length > 1) {
    selectFrame((state.index + 1) % state.frames.length);
  } else if (e.key === 'ArrowLeft' && state.frames.length > 1) {
    selectFrame((state.index - 1 + state.frames.length) % state.frames.length);
  }
}

/* ------------------------------------------------------------------ zoom */

function setCompare(on) {
  state.compare = on;
  $('#btn-compare').setAttribute('aria-pressed', String(on));
  render();
}

function resetViewport() {
  state.zoomMode = 'fit';
  state.pan = { x: 0, y: 0 };
}

function zoomBy(factor) {
  if (state.mode === '3d' && scene3d && scene3d.model) {
    scene3d.dolly(1 / factor);
    refreshLive();
    return;
  }
  const result = activeResult();
  if (!result) return;
  const base = currentScale(result);
  state.zoom = clamp(base * factor, 0.05, 24);
  state.zoomMode = 'zoom';
  render();
}

function setZoom(value) {
  state.zoom = value;
  state.zoomMode = 'zoom';
  state.pan = { x: 0, y: 0 };
  render();
}

/* --------------------------------------------------------------- pointer */

function setupPointer() {
  let dragging = null;
  const rect = () => view.getBoundingClientRect();

  view.addEventListener('pointerdown', (e) => {
    const result = activeResult();
    if (!result) return;
    const { x } = layout();
    const splitX = x + result.w * currentScale(result) * state.split;
    const nearSplit = state.compare && Math.abs(e.clientX - rect().left - splitX) < 10;
    if (state.mode === '3d') {
      // OrbitControls owns the gesture unless the divider is grabbed.
      if (!nearSplit) return;
      if (scene3d) scene3d.controls.enabled = false;
    }
    dragging = {
      mode: nearSplit ? 'split' : 'pan',
      startX: e.clientX,
      startY: e.clientY,
      panX: state.pan.x,
      panY: state.pan.y,
    };
    view.setPointerCapture(e.pointerId);
    view.classList.add('dragging');
  });

  view.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const result = activeResult();
    if (!result) return;
    if (dragging.mode === 'pan') {
      state.pan = {
        x: dragging.panX + (e.clientX - dragging.startX),
        y: dragging.panY + (e.clientY - dragging.startY),
      };
      render();
    } else {
      const { x } = layout();
      const dw = result.w * currentScale(result);
      state.split = clamp((e.clientX - rect().left - x) / dw, 0.02, 0.98);
      render();
    }
  });

  const end = () => {
    dragging = null;
    view.classList.remove('dragging');
    if (state.mode === '3d' && scene3d) scene3d.controls.enabled = true;
  };
  view.addEventListener('pointerup', end);
  view.addEventListener('pointercancel', end);

  view.addEventListener('wheel', (e) => {
    if (state.mode === '3d') return; // OrbitControls zooms the camera itself
    const result = activeResult();
    if (!result) return;
    e.preventDefault();
    const factor = Math.exp(-e.deltaY * 0.0015);
    const base = currentScale(result);
    const next = clamp(base * factor, 0.05, 24);
    if (state.zoomMode === 'fit') {
      state.pan = { x: 0, y: 0 };
      state.zoom = next;
      state.zoomMode = 'zoom';
    } else {
      state.zoom = next;
    }
    render();
  }, { passive: false });

  view.addEventListener('dblclick', () => {
    if (state.mode === '3d' && scene3d && scene3d.model) {
      scene3d.frameModel();
      refreshLive();
      return;
    }
    state.zoomMode = 'fit';
    state.pan = { x: 0, y: 0 };
    render();
  });
}

function layout() {
  const result = activeResult();
  const dpr = Number(view.dataset.dpr || 1);
  const vw = view.width / dpr, vh = view.height / dpr;
  if (!result) return { x: 0, y: 0, w: vw, h: vh };
  const scale = currentScale(result);
  const dw = result.w * scale, dh = result.h * scale;
  return { x: (vw - dw) / 2 + state.pan.x, y: (vh - dh) / 2 + state.pan.y, w: dw, h: dh };
}

/* ------------------------------------------------------------------ init */

function setupDragDrop() {
  const stage = $('.stage');
  // A removed thumb can swallow `dragend`; clear the internal-drag marker on
  // every drop too, so a later external file drop can never inherit it.
  document.addEventListener('dragend', () => {
    frameDragIndex = null;
    stage.classList.remove('dragover');
  });
  document.addEventListener('drop', () => {
    frameDragIndex = null;
    stage.classList.remove('dragover');
  });
  ['dragenter', 'dragover'].forEach((t) => {
    stage.addEventListener(t, (e) => {
      e.preventDefault();
      stage.classList.add('dragover');
    });
  });
  ['dragleave', 'drop'].forEach((t) => {
    stage.addEventListener(t, (e) => {
      e.preventDefault();
      // Ignore moves between children of the stage; only a leave to an outside
      // element (or a canceled drag) should clear the drop highlight.
      if (t === 'dragleave' && e.relatedTarget instanceof Node && stage.contains(e.relatedTarget)) return;
      stage.classList.remove('dragover');
    });
  });
  stage.addEventListener('drop', async (e) => {
    if (!$('#modal').hidden) return;
    const dt = e.dataTransfer;
    if (!dt) return;
    const entries = Array.from(dt.items || [])
      .map((item) => (item.kind === 'file' ? item.webkitGetAsEntry?.() : null))
      .filter(Boolean);
    const model = Array.from(dt.files || []).find((f) => /\.(glb|gltf|obj|stl)$/i.test(f.name));
    if (model) { await loadModelFile(model); return; }
    const project = Array.from(dt.files || []).find((f) => /\.(?:pixelfoundry|pixelmill)\.json$/i.test(f.name));
    if (project) { await openProjectFile(project); return; }

    // a dropped folder arrives as one entry, not as its files: walk it
    let files = Array.from(dt.files || []);
    if (entries.some((entry) => entry.isDirectory)) {
      const walked = [];
      for (const entry of entries) await walkEntry(entry, '', walked);
      if (walked.length) files = walked;
    }
    if (!files.length) return;
    // The drop replaces only an empty batch. Compute that against the parked
    // 3D batch, and let addFiles leave 3D after filtering, so an unsupported
    // file does not change modes for nothing.
    const batchCount = state.mode === '3d' ? state.savedImageFrames.length : state.frames.length;
    await addFiles(files, { replace: !batchCount });
  });
  document.addEventListener('paste', (e) => {
    if (!$('#modal').hidden) return;
    const files = Array.from(e.clipboardData?.items || [])
      .filter((i) => i.type.startsWith('image/'))
      .map((i) => i.getAsFile())
      .filter(Boolean);
    if (files.length) addFiles(files, { replace: !state.frames.length });
  });
}

/** Recursively collect image files under a dropped directory entry. */
async function walkEntry(entry, prefix, out, depth = 0) {
  if (!entry || depth > 8) return;
  const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
  if (entry.isFile) {
    if (!/\.(png|jpe?g|webp|gif|bmp)$/i.test(entry.name)) return;
    const file = await new Promise((resolve, reject) => entry.file(resolve, reject));
    file.relPath = rel;
    out.push(file);
    return;
  }
  if (!entry.isDirectory) return;
  const reader = entry.createReader();
  // readEntries() reports in batches of ~100: keep asking until it returns none
  for (;;) {
    const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
    if (!batch.length) break;
    for (const child of batch) await walkEntry(child, rel, out, depth + 1);
  }
}

function setupPlayback() {
  const playButton = $('#btn-play');
  let rafId = 0;
  let lastTick = 0;
  let elapsed = 0;
  const syncButton = () => {
    playButton.textContent = state.playing ? '❚❚' : '▶';
    playButton.setAttribute('aria-pressed', String(state.playing));
    playButton.setAttribute('aria-label', state.playing ? tr('Pause playback') : tr('Play animation'));
  };
  const stop = () => {
    state.playing = false;
    elapsed = 0;
    lastTick = 0;
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
    syncButton();
  };
  const tick = (time) => {
    rafId = 0;
    if (!state.playing || document.hidden) return;
    if (state.frames.length < 2) { stop(); return; }
    if (!lastTick) lastTick = time;
    elapsed += Math.min(250, Math.max(0, time - lastTick));
    lastTick = time;
    const next = advanceTimedPlayback(state.frames, state.index, elapsed, state.fps, state.loop);
    elapsed = next.elapsed;
    if (next.index !== state.index) selectFrame(next.index);
    if (next.finished) { stop(); return; }
    rafId = requestAnimationFrame(tick);
  };
  const start = () => {
    if (state.playing || document.hidden || state.frames.length < 2) return;
    state.playing = true;
    lastTick = 0;
    elapsed = 0;
    syncButton();
    rafId = requestAnimationFrame(tick);
  };
  playButton.addEventListener('click', () => state.playing ? stop() : start());
  onLanguageChange(() => syncButton());
  $('#fps').addEventListener('input', (e) => {
    state.fps = clamp(Number(e.target.value) || 12, 1, 60);
    syncFrameTiming();
    touchProject();
  });
  $('#loop').addEventListener('change', (e) => {
    state.loop = e.target.checked;
    touchProject();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (state.playing) { state.playing = false; syncButton(); }
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
      lastTick = 0;
      elapsed = 0;
    }
  });
  syncButton();
}

function setupButtons() {
  $('#btn-open').addEventListener('click', () => openImagePicker('replace'));
  $('#btn-empty-open').addEventListener('click', () => {
    if (state.mode === '3d') $('#model-input').click();
    else openImagePicker('replace');
  });
  $('#btn-folder').addEventListener('click', () => $('#folder-input').click());
  $('#btn-paste').addEventListener('click', pasteFromClipboard);
  $('#btn-add').addEventListener('click', () => openImagePicker('add'));
  $('#btn-sample').addEventListener('click', loadSample);
  $('#btn-empty-sample').addEventListener('click', () => state.mode === '3d' ? loadSampleModel() : loadSample());
  // A disclosure can contain fields. Keep it open while editing or zooming.
  document.addEventListener('click', (event) => {
    for (const menu of $$('.more[open]')) {
      if (!menu.contains(event.target)) {
        menu.open = false;
      } else if (event.target.closest('button') &&
          !menu.matches('.playback-menu') && !event.target.closest('.reorder, .zoom-steps')) {
        if (menu.contains(document.activeElement)) menu.querySelector('summary').focus();
        menu.open = false;
      }
    }
  });
  document.addEventListener('focusin', (event) => {
    for (const menu of $$('.more[open]')) {
      if (!menu.contains(event.target)) menu.open = false;
    }
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    const menu = $('.more[open]');
    if (menu) {
      menu.open = false;
      menu.querySelector('summary').focus();
    }
  });
  $('#btn-save-project').addEventListener('click', saveProject);
  $('#btn-open-project').addEventListener('click', () => $('#project-input').click());
  $('#btn-video').addEventListener('click', () => $('#video-input').click());
  $('#btn-audio').addEventListener('click', () => $('#audio-input').click());
  $('#audio-input').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    // loaded on first use, like the 3D scene: the image workflow never pays for it
    const { openAudioTool } = await import('./audio-tool.js');
    await openAudioTool(file, {
      openModal, closeModal, button, download, tr, applyTranslations,
      notice: (message, kind) => showAppNotice(message, { kind }),
      setCleanup: (fn) => { modalCleanup = fn; },
      storage: globalThis.localStorage,
    });
  });
  $('#video-input').addEventListener('change', (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (file) openVideoImport(file);
  });
  $('#project-input').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    await openProjectFile(file);
  });
  $('#btn-undo').addEventListener('click', undo);
  $('#btn-redo').addEventListener('click', redo);
  $('#btn-presets').addEventListener('click', openPresets);
  $('#btn-cli').addEventListener('click', openCli);
  $('#btn-export').addEventListener('click', openExport);
  $('#btn-variations').addEventListener('click', openVariations);
  $('#btn-cut').addEventListener('click', openCutSheet);
  $('#btn-frame-left').addEventListener('click', () => moveCurrentFrame(-1));
  $('#btn-frame-right').addEventListener('click', () => moveCurrentFrame(1));
  $('#btn-frame-dup').addEventListener('click', duplicateCurrentFrame);
  $('#btn-frame-del').addEventListener('click', deleteCurrentFrame);
  $('#btn-frame-rename').addEventListener('click', renameCurrentFrame);
  $('#btn-onion').addEventListener('click', () => toggleOnion());
  $('#onion-before').addEventListener('input', (e) => {
    state.onion.before = clamp(Number(e.target.value) || 0, 0, 3);
    saveOnion();
    render();
  });
  $('#onion-after').addEventListener('input', (e) => {
    state.onion.after = clamp(Number(e.target.value) || 0, 0, 3);
    saveOnion();
    render();
  });
  $('#onion-opacity').addEventListener('input', (e) => {
    state.onion.opacity = clamp(Number(e.target.value) / 100, 0.05, 0.9);
    saveOnion();
    render();
  });
  $('#frame-ms').addEventListener('change', (e) => {
    const frame = state.frames[state.index];
    if (!frame) return;
    frame.duration = normalizeDuration(e.target.value);
    syncParked3dBatch();
    markDirty();
    renderFilmstrip();
    render();
  });
  $('#frame-ms-all').addEventListener('click', () => {
    const frame = state.frames[state.index];
    if (!frame) return;
    const value = normalizeDuration($('#frame-ms').value);
    for (const f of state.frames) f.duration = value;
    syncParked3dBatch();
    markDirty();
    renderFilmstrip();
    render();
    showAppNotice(value ? tr('Duration of {ms} ms applied to {n} frames.', { ms: value, n: state.frames.length }) : tr('All frames use the global fps again.'), { kind: 'info' });
  });
  $('#show-mini').addEventListener('change', (event) => {
    $('#preview11').hidden = !event.target.checked;
    renderMini();
  });
  $('#btn-compare').addEventListener('click', () => setCompare(!state.compare));
  $('#btn-zoom-in').addEventListener('click', () => zoomBy(1.25));
  $('#btn-zoom-out').addEventListener('click', () => zoomBy(1 / 1.25));
  $('#btn-fit').addEventListener('click', () => {
    if (state.mode === '3d' && scene3d && scene3d.model) {
      scene3d.frameModel();
      refreshLive();
      return;
    }
    state.zoomMode = 'fit';
    state.pan = { x: 0, y: 0 };
    render();
  });
  $('#btn-100').addEventListener('click', () => setZoom(1));
  $('#modal-close').addEventListener('click', closeModal);
  $('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });
  $('#modal').addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const focusable = Array.from($('#modal').querySelectorAll(
      'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    )).filter((el) => !el.hidden && el.getClientRects().length > 0);
    if (!focusable.length) {
      e.preventDefault();
      $('#modal-close').focus();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!focusable.includes(document.activeElement)) {
      e.preventDefault();
      first.focus();
    } else if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  });
  $('#palette-mode').addEventListener('change', () => {
    if (state.settings.palette.mode === 'custom' && !(state.settings.palette.colors || []).length) {
      const r = activeResult();
      if (r) state.settings.palette.colors = r.palette.slice();
    }
  });
  $('#btn-pal-import').addEventListener('click', () => $('#pal-input').click());
  $('#btn-pal-add').addEventListener('click', openPaletteEditor);

  $('#file-input').addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []);
    const replace = filePickerIntent !== 'add';
    filePickerIntent = 'replace';
    e.target.value = '';
    await addFiles(files, { replace });
  });
  $('#file-input').addEventListener('cancel', () => { filePickerIntent = 'replace'; });
  $('#folder-input').addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    await addFiles(files, { replace: true });
  });
  $('#pal-input').addEventListener('change', async (e) => {
    await importPaletteFile(e.target.files[0]);
    e.target.value = '';
  });

  // ---- 3D source
  $('#btn-mode-image').addEventListener('click', () => setMode3d(false));
  $('#btn-mode-3d').addEventListener('click', () => setMode3d(true));
  $('#btn-model-open').addEventListener('click', () => $('#model-input').click());
  $('#btn-model-sample').addEventListener('click', loadSampleModel);
  $('#model-input').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (file) await loadModelFile(file);
  });
  $('#view-preset').addEventListener('change', (e) => {
    if (!scene3d || !scene3d.model) return;
    markScenePresetCustom();
    scene3d.setViewPreset(e.target.value);
    refreshLive();
  });
  $('#light-preset').addEventListener('change', (e) => {
    if (!scene3d) return;
    markScenePresetCustom();
    scene3d.setLighting(e.target.value);
    pinPalette = null;
    refreshLive();
  });
  $('#backdrop-mode').addEventListener('change', (e) => {
    if (!scene3d) return;
    markScenePresetCustom();
    scene3d.setBackdrop(e.target.value, $('#backdrop-color').value);
    pinPalette = null;
    refreshLive();
  });
  $('#backdrop-color').addEventListener('input', (e) => {
    if (!scene3d) return;
    markScenePresetCustom();
    scene3d.setBackdrop('color', e.target.value);
    $('#backdrop-mode').value = 'color';
    pinPalette = null;
    refreshLive();
  });
  $('#render-size').addEventListener('change', () => {
    if (!scene3d) return;
    markScenePresetCustom();
    scene3d.setSize(renderSize(), renderSize());
    refreshLive();
  });
  $('#scene-preset').addEventListener('change', (e) => {
    if (e.target.value) applyScenePreset(e.target.value);
    else $('#btn-preset-delete').disabled = true;
  });
  $('#btn-preset-save').addEventListener('click', saveScenePreset);
  $('#btn-preset-delete').addEventListener('click', deleteScenePreset);
  $('#live3d').addEventListener('change', (e) => {
    state.live3d = e.target.checked;
    if (state.live3d && scene3d && scene3d.model) {
      const abandonedShot = liveShot;
      state.frames = [];
      liveShot = null;
      if (abandonedShot) releaseUnusedFrames([abandonedShot]);
      refreshLive();
    }
  });
  $('#shadow3d').addEventListener('change', (e) => {
    if (!scene3d) return;
    markScenePresetCustom();
    scene3d.setShadow(e.target.checked);
    // A shadow adds new shades to the render; the pinned palette was sampled
    // without them and would otherwise keep the whole preview on old colours.
    pinPalette = null;
    refreshLive();
  });
  $('#psx3d').addEventListener('change', (e) => {
    $('#psx3d-options').hidden = !e.target.checked;
    if (!scene3d) return;
    markScenePresetCustom();
    scene3d.setPsx({ enabled: e.target.checked });
    // the render alone wobbles; the 15-bit colour and the console's dither
    // come from the pixel pipeline, so turning the mode on brings both
    if (e.target.checked) {
      const style = STYLES.find((s) => s.id === 'ps1');
      if (style) {
        setSettings(makeSettings(style.settings));
        showAppNotice(tr('Retro 32-bit style applied. Ctrl+Z undoes it.'), { kind: 'info' });
      }
    }
    pinPalette = null;
    refreshLive();
  });
  $('#psx3d-res').addEventListener('change', (e) => {
    if (!scene3d) return;
    markScenePresetCustom();
    scene3d.setPsx({ res: Number(e.target.value) });
    refreshLive();
  });
  $('#psx3d-tex').addEventListener('change', (e) => {
    if (!scene3d) return;
    markScenePresetCustom();
    scene3d.setPsx({ tex: Number(e.target.value) });
    refreshLive();
  });
  for (const [id, key] of [['#psx3d-snap', 'snap'], ['#psx3d-affine', 'affine'], ['#psx3d-fog', 'fog']]) {
    $(id).addEventListener('input', (e) => {
      if (!scene3d) return;
      markScenePresetCustom();
      scene3d.setPsx({ [key]: Number(e.target.value) });
      refreshLive();
    });
  }
  $('#btn-turnaround').addEventListener('click', () => captureTurnaround(8));
  $('#btn-addview').addEventListener('click', addThisView);
  $('#btn-clip-capture').addEventListener('click', captureClip);
  $('#clip-select').addEventListener('change', (e) => {
    if (!scene3d) return;
    scene3d.setClip(Number(e.target.value) || 0);
    // A frozen one-shot preview must follow an explicit clip change just like a
    // light, preset or size change; otherwise Add this view captures a pose the
    // preview never showed.
    refreshLive();
  });
  $('#btn-recalibrate').addEventListener('click', () => {
    pinPalette = null;
    // Every cached frame used the old pin. Keep only the newly sampled
    // palette; processNow repaints the current frame and the background lane
    // repaints the rest, so thumbnails and exports cannot mix palettes.
    state.results.clear();
    processNow();
  });
}

function setupResize() {
  // Resizing clears the canvas. Paint before the browser presents the new
  // layout, including when the second frame makes the timeline appear.
  const ro = new ResizeObserver(() => {
    resizeCanvas();
    refreshZoomLabel();
    draw();
  });
  ro.observe(view.parentElement);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    resizeCanvas();
    if (state.mode === '3d' && scene3d && scene3d.model && state.live3d) refreshLive();
    else render();
  });
  window.addEventListener('resize', () => {
    resizeCanvas();
    render();
  });
}

function setupLanguage() {
  const select = $('#lang-select');
  for (const language of LANGUAGES) {
    const option = document.createElement('option');
    option.value = language.id;
    option.textContent = language.label;
    option.setAttribute('aria-label', language.label);
    select.append(option);
  }
  select.value = normalizeLanguage(getLanguage());
  select.addEventListener('change', () => setLanguage(select.value));
  applyTranslations();
  onLanguageChange(() => {
    select.value = getLanguage();
    updateEmptyState();
    updateFacts();
    updateStatus();
    refreshZoomLabel();
    refreshModelError();
    renderFilmstrip();
    modalRefresh?.();
  });
  document.documentElement.lang = getLanguage();
}

function init() {
  setupLanguage();
  fillSelects();
  fillStyleSelect();
  buildFilterRows();
  bindControls();
  syncControls();
  setupButtons();
  setupPointer();
  setupDragDrop();
  setupPlayback();
  setupResize();
  document.addEventListener('keydown', onKey);
  window.addEventListener('beforeunload', (e) => {
    if (!state.dirty || !unsavedBatchCount()) return;
    e.preventDefault();
    e.returnValue = '';
  });
  resizeCanvas();
  updateEmptyState();
  syncOnionControls();
  scenePresets = loadScenePresets();
  renderScenePresetOptions();
  pushHistory();
  updateUndoButtons();
  updateStatus(0);
  void checkAutosave();
}

init();
