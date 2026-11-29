export const MAX_EXPORT_PIXELS = 16_000_000;
export const MAX_EXPORT_DIMENSION = 16_384;
export const MAX_GIF_EXPORT_PIXELS = 4_000_000;

function limitError(message, code, limit) {
  const error = new Error(message);
  error.code = code;
  if (limit != null) error.limit = limit;
  return error;
}

export function assertExportBitmap(width, height, label = 'imagem exportada') {
  const pixels = width * height;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || !Number.isSafeInteger(pixels)) {
    throw limitError(`Dimensões inválidas para ${label}.`, 'PIXELMILL_EXPORT_DIMENSIONS');
  }
  if (width > MAX_EXPORT_DIMENSION || height > MAX_EXPORT_DIMENSION) {
    throw limitError(
      `${label} excede o limite de ${MAX_EXPORT_DIMENSION.toLocaleString('pt-BR')} px por lado.`,
      'PIXELMILL_EXPORT_SIDE_LIMIT', MAX_EXPORT_DIMENSION,
    );
  }
  if (pixels > MAX_EXPORT_PIXELS) {
    throw limitError(
      `${label} excede o limite de ${MAX_EXPORT_PIXELS.toLocaleString('pt-BR')} pixels por imagem. Reduza a escala ou o tamanho da grade.`,
      'PIXELMILL_EXPORT_PIXEL_LIMIT', MAX_EXPORT_PIXELS,
    );
  }
}

export function assertGifExportFrames(frames, scale) {
  if (!frames?.length) throw limitError('Não há frames para exportar como GIF.', 'PIXELMILL_GIF_NO_FRAMES');
  let totalPixels = 0;
  for (const frame of frames) {
    const width = frame.w * scale;
    const height = frame.h * scale;
    assertExportBitmap(width, height, 'Frame do GIF');
    if (width > 65535 || height > 65535) {
      throw limitError('As dimensões excedem o limite de 65.535 px do formato GIF.', 'PIXELMILL_GIF_DIMENSION_LIMIT', 65535);
    }
    totalPixels += width * height;
    if (totalPixels > MAX_GIF_EXPORT_PIXELS) {
      throw limitError(
        `GIF excede o limite de ${MAX_GIF_EXPORT_PIXELS.toLocaleString('pt-BR')} pixels no total. Reduza a escala ou o número de frames.`,
        'PIXELMILL_GIF_PIXEL_LIMIT', MAX_GIF_EXPORT_PIXELS,
      );
    }
  }
}
