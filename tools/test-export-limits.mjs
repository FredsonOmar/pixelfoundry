import assert from 'node:assert/strict';
import {
  MAX_EXPORT_DIMENSION,
  MAX_EXPORT_PIXELS,
  MAX_GIF_EXPORT_PIXELS,
  assertExportBitmap,
  assertGifExportFrames,
} from '../js/export-limits.js';

assert.doesNotThrow(() => assertExportBitmap(4000, 4000, 'sheet'));
assert.throws(() => assertExportBitmap(4001, 4000, 'sheet'), /16\.000\.000 pixels/);
assert.throws(() => assertExportBitmap(MAX_EXPORT_DIMENSION + 1, 1), /16\.384 px por lado/);
assert.throws(() => assertExportBitmap(0, 1), /Dimensões inválidas/);
assert.throws(() => assertExportBitmap(Number.MAX_SAFE_INTEGER, 2), /Dimensões inválidas/);

assert.doesNotThrow(() => assertGifExportFrames([{ w: 100, h: 100 }, { w: 100, h: 100 }], 2));
assert.throws(() => assertGifExportFrames([{ w: 100, h: 100 }], 655), /16\.384 px por lado/);
assert.throws(() => assertGifExportFrames([{ w: 2001, h: 1000 }, { w: 2001, h: 1000 }], 1), /GIF excede o limite de 4\.000\.000 pixels/);
assert.throws(() => assertGifExportFrames([], 1), /Não há frames/);

const errorOf = (fn) => {
  try { fn(); } catch (error) { return error; }
  throw new Error('expected an export-limit error');
};
assert.equal(errorOf(() => assertExportBitmap(0, 1)).code, 'PIXELMILL_EXPORT_DIMENSIONS');
assert.equal(errorOf(() => assertExportBitmap(MAX_EXPORT_DIMENSION + 1, 1)).code, 'PIXELMILL_EXPORT_SIDE_LIMIT');
assert.equal(errorOf(() => assertExportBitmap(4001, 4000)).code, 'PIXELMILL_EXPORT_PIXEL_LIMIT');
assert.equal(errorOf(() => assertExportBitmap(4001, 4000)).limit, MAX_EXPORT_PIXELS);
assert.equal(errorOf(() => assertGifExportFrames([], 1)).code, 'PIXELMILL_GIF_NO_FRAMES');
assert.equal(errorOf(() => assertGifExportFrames([{ w: 2001, h: 1000 }, { w: 2001, h: 1000 }], 1)).code, 'PIXELMILL_GIF_PIXEL_LIMIT');

console.log(`export limits: ${MAX_EXPORT_PIXELS.toLocaleString('pt-BR')} px/image, ${MAX_EXPORT_DIMENSION.toLocaleString('pt-BR')} px/side, ${MAX_GIF_EXPORT_PIXELS.toLocaleString('pt-BR')} px/GIF verified`);
