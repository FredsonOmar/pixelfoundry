// Batch variation planning: the cartesian product the UI previews before it
// spends a minute converting. Conversion itself stays in the app.
import { STYLES, styleById } from './styles.js';
import { makeSettings } from './pipeline.js';

export const VARIATION_COUNTS = [4, 8, 16, 32];
export const VARIATION_SCALES = [1, 2, 4, 8];
export const VARIATION_LIMIT = 32;

const uniqueNumbers = (values, allowed) => [...new Set((values || []).map(Number).filter((v) => allowed.includes(v)))]
  .sort((a, b) => a - b);

function planError(message, code, extra) {
  const error = new Error(message);
  error.code = code;
  if (extra) Object.assign(error, extra);
  return error;
}

/**
 * Plan one PNG per style × palette count × scale. Styles with a fixed palette
 * (PICO-8, Game Boy, ink…) keep their own colours, so they contribute one entry
 * per scale instead of pretending a count changes them.
 */
export function planVariations({ styleIds = [], counts = [], scales = [], limit = VARIATION_LIMIT } = {}) {
  const known = new Set(STYLES.map((style) => style.id));
  const ids = [...new Set((styleIds || []).filter((id) => known.has(id)))];
  if (!ids.length) throw planError('Escolha ao menos um estilo.', 'PIXELMILL_VARIATIONS_STYLE');
  const countList = uniqueNumbers(counts, VARIATION_COUNTS);
  if (!countList.length) throw planError('Escolha ao menos uma contagem de cores.', 'PIXELMILL_VARIATIONS_COUNT');
  const scaleList = uniqueNumbers(scales, VARIATION_SCALES);
  if (!scaleList.length) throw planError('Escolha ao menos uma escala.', 'PIXELMILL_VARIATIONS_SCALE');

  const variants = [];
  for (const id of ids) {
    const style = styleById(id);
    if (!style) continue;
    const auto = style.settings?.palette?.mode === 'auto';
    const paletteCounts = auto ? countList : [null];
    for (const count of paletteCounts) {
      const settings = makeSettings({
        ...style.settings,
        palette: auto ? { ...style.settings.palette, mode: 'auto', count } : style.settings.palette,
      });
      for (const scale of scaleList) {
        if (variants.length >= limit) {
          throw planError(`O plano passou do limite de ${limit} variações; reduza estilos, cores ou escalas.`, 'PIXELMILL_VARIATIONS_LIMIT', { limit });
        }
        const tone = auto ? `${count} cores` : 'paleta fixa';
        variants.push({
          id: `${id}-${count ?? 'native'}-${scale}`,
          styleId: id,
          styleName: style.name,
          count: auto ? count : null,
          scale,
          label: `${style.name} · ${tone} · ${scale}×`,
          settings,
        });
      }
    }
  }
  return variants;
}

// Scale only changes rasterization, so a single thumbnail covers all sizes.
export function previewGroups(plan) {
  const groups = new Map();
  for (const variant of plan) {
    const id = `${variant.styleId}:${variant.count}`;
    if (!groups.has(id)) groups.set(id, { variant, scales: [] });
    groups.get(id).scales.push(variant.scale);
  }
  return [...groups.values()];
}

export function variationFileName(variant) {
  const tone = variant.count ? `${variant.count}c` : 'native';
  return `${variant.styleId}_${tone}_${variant.scale}x.png`;
}

export function variationManifest(variants, { source = '', fps = 12, created = new Date() } = {}) {
  return {
    app: 'PixelFoundry',
    format: 'pixelmill-variations',
    version: 1,
    created: created instanceof Date ? created.toISOString() : String(created),
    source,
    fps,
    count: variants.length,
    variants: variants.map((variant) => ({
      file: variationFileName(variant),
      style: variant.styleId,
      styleName: variant.styleName,
      colors: variant.count,
      scale: variant.scale,
      targetPx: variant.settings.targetPx,
      dither: variant.settings.dither.method,
      palette: variant.settings.palette.mode,
    })),
  };
}
