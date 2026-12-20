// English / Brazilian Portuguese UI strings. Keys are the English source text,
// so markup can opt in with data-i18n="Open…" without inventing identifiers.
// Dynamic strings use t('…') and fall back to the key when untranslated.

export const LANGUAGES = [
  { id: 'en', label: 'English' },
  { id: 'pt-BR', label: 'Português (BR)' },
];

export const LANGUAGE_KEY = 'pixelmill.lang';

const MESSAGES = {
  'Conversion': { en: 'Conversion', pt: 'Conversão' },
  'Capture frames': { en: 'Capture frames', pt: 'Capturar quadros' },
  'Scene': { en: 'Scene', pt: 'Cena' },
  'Mini preview': { en: 'Mini preview', pt: 'Miniatura' },
  'Duration': { en: 'Duration', pt: 'Duração' },
  'Playback': { en: 'Playback', pt: 'Reprodução' },
  'Save project…': { en: 'Save project…', pt: 'Salvar projeto…' },
  'Open image…': { en: 'Open image…', pt: 'Abrir imagem…' },
  'File': { en: 'File', pt: 'Arquivo' },
  'Frames per second': { en: 'Frames per second', pt: 'Quadros por segundo' },
  'Try sample': { en: 'Try sample', pt: 'Usar exemplo' },
  'More tools': { en: 'More tools', pt: 'Mais ferramentas' },
  'Open…': { en: 'Open…', pt: 'Abrir…' },
  'Paste': { en: 'Paste', pt: 'Colar' },
  'Add frames…': { en: 'Add frames…', pt: 'Adicionar quadros…' },
  'Save…': { en: 'Save…', pt: 'Salvar…' },
  'Style…': { en: 'Style…', pt: 'Estilo…' },
  'Presets': { en: 'Presets', pt: 'Predefinições' },
  'Command line…': { en: 'Command line…', pt: 'Linha de comando…' },
  'Variations…': { en: 'Variations…', pt: 'Variações…' },
  'Export': { en: 'Export', pt: 'Exportar' },
  'Cancel': { en: 'Cancel', pt: 'Cancelar' },
  'Close': { en: 'Close', pt: 'Fechar' },
  'Done': { en: 'Done', pt: 'Concluir' },
  'Save': { en: 'Save', pt: 'Salvar' },
  'Delete': { en: 'Delete', pt: 'Apagar' },
  'Rename': { en: 'Rename', pt: 'Renomear' },
  'Duplicate': { en: 'Duplicate', pt: 'Duplicar' },
  'Fit': { en: 'Fit', pt: 'Ajustar' },
  'Image': { en: 'Image', pt: 'Imagem' },
  '3D': { en: '3D', pt: '3D' },
  'Compare': { en: 'Compare', pt: 'Comparar' },
  'Loop': { en: 'Loop', pt: 'Repetir' },
  'Onion': { en: 'Onion skin', pt: 'Sobrepor quadros' },
  'All': { en: 'All', pt: 'Todos' },
  'Add…': { en: 'Add…', pt: 'Adicionar…' },
  'Cut sprite sheet…': { en: 'Cut sprite sheet…', pt: 'Recortar sprite sheet…' },
  'Open model…': { en: 'Open model…', pt: 'Abrir modelo…' },
  'Try the fox': { en: 'Try the fox', pt: 'Experimentar a raposa' },
  'Try the sample image': { en: 'Try the sample image', pt: 'Experimentar a imagem de exemplo' },
  'Open folder…': { en: 'Open folder…', pt: 'Abrir pasta…' },
  'Open project…': { en: 'Open project…', pt: 'Abrir projeto…' },
  'Import video…': { en: 'Import video…', pt: 'Importar vídeo…' },
  'Save preset': { en: 'Save preset', pt: 'Salvar predefinição' },
  'Add this view': { en: 'Add this view', pt: 'Adicionar esta vista' },
  'Sample clip': { en: 'Sample clip', pt: 'Amostrar clipe' },
  'Recalibrate palette': { en: 'Recalibrate palette', pt: 'Recalibrar paleta' },
  'Choose a file…': { en: 'Choose a file…', pt: 'Escolher arquivo…' },
  'Drop an image here': { en: 'Drop an image here', pt: 'Solte uma imagem aqui' },
  'Drop a 3D model here': { en: 'Drop a 3D model here', pt: 'Solte um modelo 3D aqui' },
  'PNG · JPG · WEBP · GIF · or paste from the clipboard': {
    en: 'PNG · JPG · WEBP · GIF · or paste from the clipboard',
    pt: 'PNG · JPG · WEBP · GIF · ou cole da área de transferência',
  },
  'GLB · GLTF · OBJ · STL — or open the sample fox': {
    en: 'GLB · GLTF · OBJ · STL — or open the sample fox',
    pt: 'GLB · GLTF · OBJ · STL — ou abra a raposa de exemplo',
  },
  'Preview 1:1': { en: 'Preview 1:1', pt: 'Prévia 1:1' },
  'Background': { en: 'Background', pt: 'Fundo' },
  'Filters': { en: 'Filters', pt: 'Filtros' },
  'before the downscale': { en: 'before the downscale', pt: 'antes da redução' },
  'Scale': { en: 'Scale', pt: 'Escala' },
  'Palette': { en: 'Palette', pt: 'Paleta' },
  'Dither': { en: 'Dither', pt: 'Dither' },
  'Cleanup': { en: 'Cleanup', pt: 'Limpeza' },
  'Source': { en: 'Source', pt: 'Origem' },
  '3D model': { en: '3D model', pt: 'Modelo 3D' },
  'Model': { en: 'Model', pt: 'Modelo' },
  'Meshes': { en: 'Meshes', pt: 'Malhas' },
  'Clip': { en: 'Clip', pt: 'Clipe' },
  'Camera': { en: 'Camera', pt: 'Câmera' },
  'Light': { en: 'Light', pt: 'Luz' },
  'Backdrop': { en: 'Backdrop', pt: 'Fundo' },
  'Colour': { en: 'Colour', pt: 'Cor' },
  'Render size': { en: 'Render size', pt: 'Tamanho do render' },
  'Scene preset': { en: 'Scene preset', pt: 'Predefinição de cena' },
  'Animation': { en: 'Animation', pt: 'Animação' },
  'Frames': { en: 'Frames', pt: 'Quadros' },
  'Name': { en: 'Name', pt: 'Nome' },
  'Dimensions': { en: 'Dimensions', pt: 'Dimensões' },
  'Mode': { en: 'Mode', pt: 'Modo' },
  'Key colour': { en: 'Key colour', pt: 'Cor-chave' },
  'Tolerance': { en: 'Tolerance', pt: 'Tolerância' },
  'Edge': { en: 'Edge', pt: 'Borda' },
  'Feather': { en: 'Feather', pt: 'Suavidade' },
  'Keep background': { en: 'Keep background', pt: 'Manter fundo' },
  'Quick key (border colour)': { en: 'Quick key (border colour)', pt: 'Chave rápida (cor da borda)' },
  'Colour key': { en: 'Colour key', pt: 'Chave de cor' },
  'Size (px)': { en: 'Size (px)', pt: 'Tamanho (px)' },
  'Method': { en: 'Method', pt: 'Método' },
  'Work scale ×': { en: 'Work scale ×', pt: 'Escala de trabalho ×' },
  'Keep thin lines': { en: 'Keep thin lines', pt: 'Preservar linhas finas' },
  'Automatic (from image)': { en: 'Automatic (from image)', pt: 'Automática (da imagem)' },
  'Preset': { en: 'Preset', pt: 'Predefinição' },
  'Custom': { en: 'Custom', pt: 'Personalizada' },
  '15-bit colour': { en: '15-bit colour', pt: 'Cor de 15 bits' },
  '32 768 colours: each channel drops to 5 bits, as in the framebuffer of 32-bit consoles. Pair it with the Console 4×4 dither. Hue keep and the dither space do not apply.': {
    en: '32 768 colours: each channel drops to 5 bits, as in the framebuffer of 32-bit consoles. Pair it with the Console 4×4 dither. Hue keep and the dither space do not apply.',
    pt: '32.768 cores: cada canal cai para 5 bits, como no framebuffer dos consoles de 32 bits. Combine com o dither Console 4×4. Preservar matiz e o espaço do dither não se aplicam.',
  },
  'Colours': { en: 'Colours', pt: 'Cores' },
  'One palette for every frame': { en: 'One palette for every frame', pt: 'Uma paleta para todos os frames' },
  'Import .hex / .gpl / .png…': { en: 'Import .hex / .gpl / .png…', pt: 'Importar .hex / .gpl / .png…' },
  'Edit…': { en: 'Edit…', pt: 'Editar…' },
  'Strength': { en: 'Strength', pt: 'Intensidade' },
  'Space': { en: 'Space', pt: 'Espaço' },
  'Perceptual (sRGB)': { en: 'Perceptual (sRGB)', pt: 'Perceptual (sRGB)' },
  'Linear light': { en: 'Linear light', pt: 'Luz linear' },
  'Hue keep': { en: 'Hue keep', pt: 'Preservar matiz' },
  'Serpentine scan': { en: 'Serpentine scan', pt: 'Varredura serpente' },
  'Remove strays': { en: 'Remove strays', pt: 'Remover pixels soltos' },
  'Hard alpha (pixels or nothing)': { en: 'Hard alpha (pixels or nothing)', pt: 'Alfa rígido (pixel ou nada)' },
  'Outline': { en: 'Outline', pt: 'Contorno' },
  'Position': { en: 'Position', pt: 'Posição' },
  'Outside': { en: 'Outside', pt: 'Fora' },
  'Inside': { en: 'Inside', pt: 'Dentro' },
  'Trim empty borders': { en: 'Trim empty borders', pt: 'Aparar bordas vazias' },
  'Live preview while orbiting': { en: 'Live preview while orbiting', pt: 'Prévia ao vivo ao orbitar' },
  'Ground shadow': { en: 'Ground shadow', pt: 'Sombra no chão' },
  'Retro 32-bit': { en: 'Retro 32-bit', pt: 'Retrô 32 bits' },
  'Renders like a 32-bit console: low resolution, vertices that jump between pixels, textures that warp across polygons, light computed per vertex, small blocky textures, no smoothing. Turning it on also applies the Retro 32-bit style (Ctrl+Z undoes it).': {
    en: 'Renders like a 32-bit console: low resolution, vertices that jump between pixels, textures that warp across polygons, light computed per vertex, small blocky textures, no smoothing. Turning it on also applies the Retro 32-bit style (Ctrl+Z undoes it).',
    pt: 'Renderiza como um console de 32 bits: resolução baixa, vértices que pulam de pixel em pixel, texturas que entortam nos polígonos, luz calculada por vértice, texturas pequenas e quadriculadas, sem suavização. Ligar também aplica o estilo Retrô 32 bits (Ctrl+Z desfaz).',
  },
  'Fog': { en: 'Fog', pt: 'Neblina' },
  'Audio…': { en: 'Audio…', pt: 'Áudio…' },
  'Audio': { en: 'Audio', pt: 'Áudio' },
  "Pixelate a sound or a video's soundtrack, or put it through a weak radio": {
    en: "Pixelate a sound or a video's soundtrack, or put it through a weak radio",
    pt: 'Pixelizar um som ou o áudio de um vídeo, ou passá-lo por um rádio com sinal fraco',
  },
  'Bits': { en: 'Bits', pt: 'Bits' },
  'Sample rate': { en: 'Sample rate', pt: 'Taxa de amostragem' },
  'Original': { en: 'Original', pt: 'Original' },
  'Radio signal': { en: 'Radio signal', pt: 'Sinal do rádio' },
  'Dry / wet': { en: 'Dry / wet', pt: 'Original / efeito' },
  'AM radio band': { en: 'AM radio band', pt: 'Faixa de rádio AM' },
  'Signal 1 is clean; lower it for hiss, fading, dropouts and crackle. The same file and settings always give the same result.': {
    en: 'Signal 1 is clean; lower it for hiss, fading, dropouts and crackle. The same file and settings always give the same result.',
    pt: 'Sinal 1 é limpo; abaixe para ter chiado, oscilação, quedas e estalos. O mesmo arquivo com as mesmas configurações sempre dá o mesmo resultado.',
  },
  'Play original': { en: 'Play original', pt: 'Tocar original' },
  'Play result': { en: 'Play result', pt: 'Tocar resultado' },
  'Stop': { en: 'Stop', pt: 'Parar' },
  'Download WAV': { en: 'Download WAV', pt: 'Baixar WAV' },
  'Processing…': { en: 'Processing…', pt: 'Processando…' },
  'original rate': { en: 'original rate', pt: 'taxa original' },
  '{bits} bits · {rate} · signal {signal}%': { en: '{bits} bits · {rate} · signal {signal}%', pt: '{bits} bits · {rate} · sinal {signal}%' },
  '{name} saved.': { en: '{name} saved.', pt: '{name} salvo.' },
  'These frames use {n} colours; a GIF holds 256, so the export picks the 256 that fit best. Use PNG to keep every colour.': {
    en: 'These frames use {n} colours; a GIF holds 256, so the export picks the 256 that fit best. Use PNG to keep every colour.',
    pt: 'Estes frames usam {n} cores; um GIF comporta 256, então a exportação escolhe as 256 que melhor representam. Use PNG para manter todas as cores.',
  },
  'Could not process the audio: {message}': { en: 'Could not process the audio: {message}', pt: 'Não foi possível processar o áudio: {message}' },
  'This browser cannot decode audio.': { en: 'This browser cannot decode audio.', pt: 'Este navegador não consegue decodificar áudio.' },
  'Could not decode {name}: the browser does not support this audio format.': {
    en: 'Could not decode {name}: the browser does not support this audio format.',
    pt: 'Não foi possível decodificar {name}: o navegador não suporta este formato de áudio.',
  },
  '{name} is {s} s long; the audio tool takes up to {max} s.': {
    en: '{name} is {s} s long; the audio tool takes up to {max} s.',
    pt: '{name} tem {s} s; a ferramenta de áudio aceita até {max} s.',
  },
  'Clean': { en: 'Clean', pt: 'Limpo' },
  '8-bit console': { en: '8-bit console', pt: 'Console de 8 bits' },
  'Lo-fi crunch': { en: 'Lo-fi crunch', pt: 'Lo-fi granulado' },
  'AM radio': { en: 'AM radio', pt: 'Rádio AM' },
  'Weak signal': { en: 'Weak signal', pt: 'Sinal fraco' },
  'Almost lost': { en: 'Almost lost', pt: 'Quase sem sinal' },
  'Lines': { en: 'Lines', pt: 'Linhas' },
  'Vertex wobble': { en: 'Vertex wobble', pt: 'Tremor dos vértices' },
  'Texture warp': { en: 'Texture warp', pt: 'Distorção da textura' },
  'Texture size': { en: 'Texture size', pt: 'Tamanho da textura' },
  'Retro 32-bit style applied. Ctrl+Z undoes it.': {
    en: 'Retro 32-bit style applied. Ctrl+Z undoes it.',
    pt: 'Estilo Retrô 32 bits aplicado. Ctrl+Z desfaz.',
  },
  'Transparent': { en: 'Transparent', pt: 'Transparente' },
  'Solid colour': { en: 'Solid colour', pt: 'Cor sólida' },
  'Three-quarter': { en: 'Three-quarter', pt: 'Três quartos' },
  'Front': { en: 'Front', pt: 'Frente' },
  'Side': { en: 'Side', pt: 'Lado' },
  'Isometric': { en: 'Isometric', pt: 'Isométrica' },
  'Top': { en: 'Top', pt: 'Topo' },
  'Low angle': { en: 'Low angle', pt: 'Ângulo baixo' },
  'Studio': { en: 'Studio', pt: 'Estúdio' },
  'Sunset': { en: 'Sunset', pt: 'Pôr do sol' },
  'Neon': { en: 'Neon', pt: 'Neon' },
  'Soft': { en: 'Soft', pt: 'Suave' },
  'Flat': { en: 'Flat', pt: 'Plano' },
  'Custom view': { en: 'Custom view', pt: 'Vista personalizada' },
  'Open': { en: 'Open', pt: 'Abrir' },
  'Add': { en: 'Add', pt: 'Adicionar' },
  'Apply': { en: 'Apply', pt: 'Aplicar' },
  'Remove': { en: 'Remove', pt: 'Remover' },
  'Rename frame': { en: 'Rename frame', pt: 'Renomear frame' },
  'Export sheet': { en: 'Export sheet', pt: 'Exportar folha' },
  'Batch variations': { en: 'Batch variations', pt: 'Variações em lote' },
  'Import video': { en: 'Import video', pt: 'Importar vídeo' },
  'Generating variations': { en: 'Generating variations', pt: 'Gerando variações' },
  'Importing video': { en: 'Importing video', pt: 'Importando vídeo' },
  'Styles': { en: 'Styles', pt: 'Estilos' },
  'Auto palette': { en: 'Auto palette', pt: 'Paleta automática' },
  'Scales': { en: 'Scales', pt: 'Escalas' },
  'Generate ZIP': { en: 'Generate ZIP', pt: 'Gerar ZIP' },
  'Fixed palette': { en: 'Fixed palette', pt: 'Paleta fixa' },
  'Preview unavailable. You can still generate the ZIP.': {
    en: 'Preview unavailable. You can still generate the ZIP.', pt: 'Prévia indisponível. Você ainda pode gerar o ZIP.',
  },
  'Import frames': { en: 'Import frames', pt: 'Importar frames' },
  'Format': { en: 'Format', pt: 'Formato' },
  'Sheet columns': { en: 'Sheet columns', pt: 'Colunas da folha' },
  'Cell padding': { en: 'Cell padding', pt: 'Espaçamento da célula' },
  'Packing': { en: 'Packing', pt: 'Empacotamento' },
  'Max width': { en: 'Max width', pt: 'Largura máxima' },
  'Atlas JSON': { en: 'Atlas JSON', pt: 'JSON do atlas' },
  'File name': { en: 'File name', pt: 'Nome do arquivo' },
  '1× (native)': { en: '1× (native)', pt: '1× (nativo)' },
  'Uniform grid': { en: 'Uniform grid', pt: 'Grade uniforme' },
  'Compact (trim + pack)': { en: 'Compact (trim + pack)', pt: 'Compacto (aparar + empacotar)' },
  'PNG (current frame)': { en: 'PNG (current frame)', pt: 'PNG (frame atual)' },
  'Sprite sheet (all frames)': { en: 'Sprite sheet (all frames)', pt: 'Sprite sheet (todos os frames)' },
  'PNG sequence (all frames)': { en: 'PNG sequence (all frames)', pt: 'Sequência PNG (todos os frames)' },
  'Animated GIF (all frames)': { en: 'Animated GIF (all frames)', pt: 'GIF animado (todos os frames)' },
  'Plain JSON': { en: 'Plain JSON', pt: 'JSON simples' },
  'Phaser 3': { en: 'Phaser 3', pt: 'Phaser 3' },
  'TexturePacker / Aseprite': { en: 'TexturePacker / Aseprite', pt: 'TexturePacker / Aseprite' },
  'Native': { en: 'Native', pt: 'Nativo' },
  'Start (s)': { en: 'Start (s)', pt: 'Início (s)' },
  'End (s)': { en: 'End (s)', pt: 'Fim (s)' },
  'FPS': { en: 'FPS', pt: 'FPS' },
  'Max frames': { en: 'Max frames', pt: 'Máx. frames' },
  'Load an image first.': { en: 'Load an image first.', pt: 'Carregue uma imagem primeiro.' },
  'Output': { en: 'Output', pt: 'Saída' },
  'Language': { en: 'Language', pt: 'Idioma' },
  '{n} colours': { en: '{n} colours', pt: '{n} cores' },
  'Starting…': { en: 'Starting…', pt: 'Iniciando…' },
  'Preparing…': { en: 'Preparing…', pt: 'Preparando…' },
  'Frame {n} / {total} · {seconds} s': { en: 'Frame {n} / {total} · {seconds} s', pt: 'Frame {n} / {total} · {seconds} s' },
  'frames': { en: 'frames', pt: 'frames' },
  'None': { en: 'None', pt: 'Nenhum' },
  '{count} frame(s) · {w} × {h} px · {mp} MP total': {
    en: '{count} frame(s) · {w} × {h} px · {mp} MP total',
    pt: '{count} quadro(s) · {w} × {h} px · {mp} MP no total',
  },
  'of {n} requested': { en: 'of {n} requested', pt: 'de {n} pedidos' },
  'Reduce the range, FPS or frame count.': { en: 'Reduce the range, FPS or frame count.', pt: 'Reduza o trecho, o FPS ou os frames.' },
  'Adjust the range.': { en: 'Adjust the range.', pt: 'Ajuste o trecho.' },
  'Frame {n} / {total}': { en: 'Frame {n} / {total}', pt: 'Frame {n} / {total}' },
  'Expand outlines': { en: 'Expand outlines', pt: 'Expandir contornos' },
  'Median': { en: 'Median', pt: 'Mediana' },
  'Bilateral': { en: 'Bilateral', pt: 'Bilateral' },
  'Kuwahara': { en: 'Kuwahara', pt: 'Kuwahara' },
  'Blur': { en: 'Blur', pt: 'Desfoque' },
  'Sharpen': { en: 'Sharpen', pt: 'Nitidez' },
  'Edge lines': { en: 'Edge lines', pt: 'Linhas de contorno' },
  'Shade bands': { en: 'Shade bands', pt: 'Faixas de sombra' },
  'Hatching': { en: 'Hatching', pt: 'Hachura' },
  'Hatch direction': { en: 'Hatch direction', pt: 'Direção da hachura' },
  'Diagonal': { en: 'Diagonal', pt: 'Diagonal' },
  'Follow form': { en: 'Follow form', pt: 'Seguir forma' },
  'Dot screen': { en: 'Dot screen', pt: 'Tela de pontos' },
  'Scanlines': { en: 'Scanlines', pt: 'Linhas de varredura' },
  'Edge ink': { en: 'Edge ink', pt: 'Tinta de contorno' },
  '8 views → strip': { en: '8 views → strip', pt: '8 vistas → tira' },
  'Nothing to save: import an image first.': {
    en: 'Nothing to save: import an image first.', pt: 'Nada para salvar: importe uma imagem primeiro.',
  },
  'Project saved, but newer changes are still unsaved.': {
    en: 'Project saved, but newer changes are still unsaved.',
    pt: 'Projeto salvo, mas alterações mais recentes ainda não foram salvas.',
  },
  'Project saved with {n} frame(s).': { en: 'Project saved with {n} frame(s).', pt: 'Projeto salvo com {n} frame(s).' },
  'Project opened: {n} frame(s), {fps} fps.': { en: 'Project opened: {n} frame(s), {fps} fps.', pt: 'Projeto aberto: {n} frame(s), {fps} fps.' },
  'Recover unsaved project?': { en: 'Recover unsaved project?', pt: 'Recuperar projeto não salvo?' },
  'An unsaved project from {time} with {n} frame(s) was found.': {
    en: 'An unsaved project from {time} with {n} frame(s) was found.',
    pt: 'Um projeto não salvo de {time} com {n} frame(s) foi encontrado.',
  },
  'Recovering…': { en: 'Recovering…', pt: 'Recuperando…' },
  'Recovered {n} frame(s) from {time}.': {
    en: 'Recovered {n} frame(s) from {time}.', pt: '{n} frame(s) recuperado(s) de {time}.',
  },
  'Discard': { en: 'Discard', pt: 'Descartar' },
  'Autosave is unavailable; save the project manually.': {
    en: 'Autosave is unavailable; save the project manually.',
    pt: 'O salvamento automático não está disponível; salve o projeto manualmente.',
  },
  'Recover': { en: 'Recover', pt: 'Recuperar' },
  'Import cancelled. The current batch was kept.': {
    en: 'Import cancelled. The current batch was kept.', pt: 'Importação cancelada. O lote atual foi preservado.',
  },
  'Could not open {n} file(s). The current batch was kept.': {
    en: 'Could not open {n} file(s). The current batch was kept.',
    pt: 'Não foi possível abrir {n} arquivo(s). O lote atual foi preservado.',
  },
  '{n} file(s) loaded; {m} ignored.': { en: '{n} file(s) loaded; {m} ignored.', pt: '{n} arquivo(s) carregado(s); {m} ignorado(s).' },
  'Could not open the video: {message}.': { en: 'Could not open the video: {message}.', pt: 'Não foi possível abrir o vídeo: {message}.' },
  'The video did not report a usable duration.': {
    en: 'The video did not report a usable duration.', pt: 'O vídeo não informou uma duração utilizável.',
  },
  'Video import cancelled; the current batch was kept.': {
    en: 'Video import cancelled; the current batch was kept.', pt: 'Importação de vídeo cancelada; o lote atual foi preservado.',
  },
  '{n} frame(s) imported from {name} at {fps} fps.': {
    en: '{n} frame(s) imported from {name} at {fps} fps.', pt: '{n} frame(s) importados de {name} a {fps} fps.',
  },
  'Video import failed: {message}': { en: 'Video import failed: {message}', pt: 'Falha ao importar o vídeo: {message}' },
  'Importing a video replaces the current batch of {n} frame(s). Continue?': {
    en: 'Importing a video replaces the current batch of {n} frame(s). Continue?',
    pt: 'Importar um vídeo substitui o lote atual de {n} frame(s). Continuar?',
  },
  'Open a 3D model before saving a preset.': {
    en: 'Open a 3D model before saving a preset.', pt: 'Abra um modelo 3D antes de salvar um preset.',
  },
  'Cancel import': { en: 'Cancel import', pt: 'Cancelar importação' },
  'Cancelling after the current file…': {
    en: 'Cancelling after the current file…', pt: 'Cancelando após o arquivo atual…',
  },
  'Importing {n} file(s)…': { en: 'Importing {n} file(s)…', pt: 'Importando {n} arquivo(s)…' },
  'Importing {n}/{m}: {name}': { en: 'Importing {n}/{m}: {name}', pt: 'Importando {n}/{m}: {name}' },
  'Unsupported format or invalid image.': {
    en: 'Unsupported format or invalid image.', pt: 'Formato não suportado ou imagem inválida.',
  },
  'Import cancelled: {n} file(s) loaded.': {
    en: 'Import cancelled: {n} file(s) loaded.', pt: 'Importação cancelada: {n} arquivo(s) carregado(s).',
  },
  '{n} file(s) not processed.': { en: '{n} file(s) not processed.', pt: '{n} arquivo(s) não processado(s).' },
  '{n} ignored.': { en: '{n} ignored.', pt: '{n} ignorado(s).' },
  'invalid format or unreadable file': {
    en: 'invalid format or unreadable file', pt: 'formato inválido ou arquivo ilegível',
  },
  'Could not sample frames.': { en: 'Could not sample frames.', pt: 'Não foi possível amostrar os frames.' },
  'Could not read the image.': { en: 'Could not read the image.', pt: 'Não foi possível ler a imagem.' },
  'Could not save the project: {message}': {
    en: 'Could not save the project: {message}', pt: 'Não foi possível salvar o projeto: {message}',
  },
  'Invalid project: {message}': { en: 'Invalid project: {message}', pt: 'Projeto inválido: {message}' },
  'The project has no frames to save.': { en: 'The project has no frames to save.', pt: 'O projeto não tem frames para salvar.' },
  'The project exceeds the {limit} pixel limit; reduce the number or size of frames.': {
    en: 'The project exceeds the {limit} pixel limit; reduce the number or size of frames.',
    pt: 'O projeto excede o limite de {limit} pixels; reduza a quantidade ou o tamanho dos frames.',
  },
  'The import would exceed the {limit}-frame project limit; the current batch was kept.': {
    en: 'The import would exceed the {limit}-frame project limit; the current batch was kept.',
    pt: 'A importação excederia o limite de {limit} frames do projeto; o lote atual foi preservado.',
  },
  'The import would exceed the {limit} pixel project limit; the current batch was kept.': {
    en: 'The import would exceed the {limit} pixel project limit; the current batch was kept.',
    pt: 'A importação excederia o limite de {limit} pixels do projeto; o lote atual foi preservado.',
  },
  'The current batch uses the {limit} pixel limit; remove frames before adding more.': {
    en: 'The current batch uses the {limit} pixel limit; remove frames before adding more.',
    pt: 'O lote atual usa o limite de {limit} pixels; remova frames antes de adicionar mais.',
  },
  'Duplicating this frame would exceed the {limit} pixel project limit.': {
    en: 'Duplicating this frame would exceed the {limit} pixel project limit.',
    pt: 'Duplicar este frame excederia o limite de {limit} pixels do projeto.',
  },
  'The grid would create {n} frame(s); the project limit is {limit}.': {
    en: 'The grid would create {n} frame(s); the project limit is {limit}.',
    pt: 'O recorte criaria {n} frame(s); o limite do projeto é {limit}.',
  },
  'The clip would exceed the {limit} pixel limit; sampling {count} frame(s) instead.': {
    en: 'The clip would exceed the {limit} pixel limit; sampling {count} frame(s) instead.',
    pt: 'O clipe excederia o limite de {limit} pixels; serão amostrados {count} frame(s).',
  },
  'The project has {n} frames; the limit is {limit}.': {
    en: 'The project has {n} frames; the limit is {limit}.', pt: 'O projeto tem {n} frames; o limite é {limit}.',
  },
  'This project file is not valid JSON.': {
    en: 'This project file is not valid JSON.', pt: 'Este arquivo de projeto não é JSON válido.',
  },
  'This is not a valid project file.': { en: 'This is not a valid project file.', pt: 'Este não é um arquivo de projeto válido.' },
  'This file is not a PixelFoundry project.': {
    en: 'This file is not a PixelFoundry project.', pt: 'Este arquivo não é um projeto do PixelFoundry.',
  },
  'Invalid project version.': { en: 'Invalid project version.', pt: 'Versão de projeto inválida.' },
  'This project was created by a newer PixelFoundry (v{version}); this is v{current}.': {
    en: 'This project was created by a newer PixelFoundry (v{version}); this is v{current}.',
    pt: 'Este projeto foi criado por uma versão mais nova do PixelFoundry (v{version}); esta é a v{current}.',
  },
  'The project has no valid settings.': { en: 'The project has no valid settings.', pt: 'O projeto não tem ajustes válidos.' },
  'The project has no frames.': { en: 'The project has no frames.', pt: 'O projeto não tem frames.' },
  'Frame {n} is invalid.': { en: 'Frame {n} is invalid.', pt: 'O frame {n} é inválido.' },
  'Frame {n}: the image is missing or corrupt.': {
    en: 'Frame {n}: the image is missing or corrupt.', pt: 'Frame {n}: imagem ausente ou corrompida.',
  },
  'The project is too large to save or open safely.': {
    en: 'The project is too large to save or open safely.',
    pt: 'O projeto é grande demais para salvar ou abrir com segurança.',
  },
  'Frame {n}: the data is not a PNG.': { en: 'Frame {n}: the data is not a PNG.', pt: 'Frame {n}: os dados não são um PNG.' },
  'The video has no usable duration.': { en: 'The video has no usable duration.', pt: 'O vídeo não tem duração válida.' },
  'The selected range is too short for this FPS.': {
    en: 'The selected range is too short for this FPS.', pt: 'O trecho escolhido é curto demais para esse FPS.',
  },
  'The end must come after the start.': { en: 'The end must come after the start.', pt: 'O fim precisa ser depois do início.' },
  'The video did not report a valid size.': {
    en: 'The video did not report a valid size.', pt: 'O vídeo não informou um tamanho válido.',
  },
  'Choose at least one style.': { en: 'Choose at least one style.', pt: 'Escolha ao menos um estilo.' },
  'Choose at least one colour count.': {
    en: 'Choose at least one colour count.', pt: 'Escolha ao menos uma contagem de cores.',
  },
  'Choose at least one scale.': { en: 'Choose at least one scale.', pt: 'Escolha ao menos uma escala.' },
  'The plan exceeds the {limit}-variation limit; reduce styles, colours or scales.': {
    en: 'The plan exceeds the {limit}-variation limit; reduce styles, colours or scales.',
    pt: 'O plano passou do limite de {limit} variações; reduza estilos, cores ou escalas.',
  },
  'The frame "{name}" is {width} px wide and does not fit the {limit} px sheet with {pad} px padding.': {
    en: 'The frame "{name}" is {width} px wide and does not fit the {limit} px sheet with {pad} px padding.',
    pt: 'O frame "{name}" tem {width} px de largura e não cabe na folha de {limit} px com padding de {pad} px.',
  },
  'Unsupported model format: .{ext}': {
    en: 'Unsupported model format: .{ext}', pt: 'Formato de modelo não suportado: .{ext}',
  },
  'The sample model asset is missing (assets/fox.glb).': {
    en: 'The sample model asset is missing (assets/fox.glb).',
    pt: 'O modelo de exemplo está ausente (assets/fox.glb).',
  },
  'The .{ext} model could not be read. It may be damaged or use an unsupported feature.': {
    en: 'The .{ext} model could not be read. It may be damaged or use an unsupported feature.',
    pt: 'Não foi possível ler o modelo .{ext}. Ele pode estar danificado ou usar um recurso não suportado.',
  },
  'The sample image asset is missing (assets/sample.png).': {
    en: 'The sample image asset is missing (assets/sample.png).',
    pt: 'A imagem de exemplo está ausente (assets/sample.png).',
  },
  'Could not load the sample image: {message}': {
    en: 'Could not load the sample image: {message}',
    pt: 'Não foi possível carregar a imagem de exemplo: {message}',
  },
  'Could not load the sample image.': {
    en: 'Could not load the sample image.', pt: 'Não foi possível carregar a imagem de exemplo.',
  },
  'Unknown error.': { en: 'Unknown error.', pt: 'Erro desconhecido.' },
  'Invalid image dimensions.': { en: 'Invalid image dimensions.', pt: 'Dimensões de imagem inválidas.' },
  '{w} × {h} exceeds the {limit} pixel limit per import.': {
    en: '{w} × {h} exceeds the {limit} pixel limit per import.',
    pt: '{w} × {h} excede o limite de {limit} pixels por importação.',
  },
  'GIF has {n} frames; the limit is {max}.': {
    en: 'GIF has {n} frames; the limit is {max}.', pt: 'GIF com {n} frames; o limite é {max}.',
  },
  'Animation exceeds the {limit} pixel limit in the batch.': {
    en: 'Animation exceeds the {limit} pixel limit in the batch.',
    pt: 'Animação excede o limite de {limit} pixels no lote.',
  },
  'The browser could not read that point of the video.': {
    en: 'The browser could not read that point of the video.',
    pt: 'O navegador não conseguiu ler esse ponto do vídeo.',
  },
  'video format not supported by the browser': {
    en: 'video format not supported by the browser', pt: 'formato de vídeo não suportado pelo navegador',
  },
  'Could not generate the ZIP.': { en: 'Could not generate the ZIP.', pt: 'Não foi possível gerar o ZIP.' },
  'Export failed: {message}': { en: 'Export failed: {message}', pt: 'Falha na exportação: {message}' },
  'The export has invalid dimensions.': {
    en: 'The export has invalid dimensions.', pt: 'A exportação tem dimensões inválidas.',
  },
  'The export exceeds the {limit} px side limit. Reduce the scale or grid.': {
    en: 'The export exceeds the {limit} px side limit. Reduce the scale or grid.',
    pt: 'A exportação excede o limite de {limit} px por lado. Reduza a escala ou a grade.',
  },
  'The export exceeds the {limit} pixel limit. Reduce the scale or grid.': {
    en: 'The export exceeds the {limit} pixel limit. Reduce the scale or grid.',
    pt: 'A exportação excede o limite de {limit} pixels. Reduza a escala ou a grade.',
  },
  'There are no frames to export as a GIF.': {
    en: 'There are no frames to export as a GIF.', pt: 'Não há frames para exportar como GIF.',
  },
  'The GIF exceeds the 65,535 px dimension limit.': {
    en: 'The GIF exceeds the 65,535 px dimension limit.', pt: 'O GIF excede o limite de 65.535 px de dimensão.',
  },
  'The GIF exceeds the {limit} pixel total. Reduce the scale or frame count.': {
    en: 'The GIF exceeds the {limit} pixel total. Reduce the scale or frame count.',
    pt: 'O GIF excede o total de {limit} pixels. Reduza a escala ou o número de frames.',
  },
  'Could not generate the file.': { en: 'Could not generate the file.', pt: 'Não foi possível gerar o arquivo.' },
  'The ZIP has no files.': { en: 'The ZIP has no files.', pt: 'O ZIP não tem arquivos.' },
  'A ZIP entry has no content.': {
    en: 'A ZIP entry has no content.', pt: 'Uma entrada do ZIP não tem conteúdo.',
  },
  'A ZIP entry must be text or bytes.': {
    en: 'A ZIP entry must be text or bytes.', pt: 'Uma entrada do ZIP precisa ser texto ou bytes.',
  },
  'The ZIP entry "{name}" exceeds the {limit} MB limit.': {
    en: 'The ZIP entry "{name}" exceeds the {limit} MB limit.',
    pt: 'A entrada ZIP "{name}" excede o limite de {limit} MB.',
  },
  'The ZIP exceeds the {limit} MB total limit.': {
    en: 'The ZIP exceeds the {limit} MB total limit.',
    pt: 'O ZIP excede o limite total de {limit} MB.',
  },
  'Frame {n} no longer exists.': { en: 'Frame {n} no longer exists.', pt: 'O frame {n} não existe mais.' },
  'The browser could not encode {type}.': {
    en: 'The browser could not encode {type}.', pt: 'O navegador não conseguiu codificar {type}.',
  },
  'The grid is larger than the frame. Reduce columns or rows.': {
    en: 'The grid is larger than the frame. Reduce columns or rows.',
    pt: 'A grade é maior que o frame. Reduza colunas ou linhas.',
  },
  'Cut into {n} frame(s).': { en: 'Cut into {n} frame(s).', pt: 'Recortado em {n} frame(s).' },
  'Remove colour': { en: 'Remove colour', pt: 'Remover cor' },
  'Colour {n}': { en: 'Colour {n}', pt: 'Cor {n}' },
  'No colours found in {name}.': { en: 'No colours found in {name}.', pt: 'Nenhuma cor encontrada em {name}.' },
  '{n} colours imported from {name}.': {
    en: '{n} colours imported from {name}.', pt: '{n} cores importadas de {name}.',
  },
  'Could not import the palette: {message}': {
    en: 'Could not import the palette: {message}', pt: 'Não foi possível importar a paleta: {message}',
  },
  'Could not decode the palette image.': {
    en: 'Could not decode the palette image.', pt: 'Não foi possível decodificar a imagem da paleta.',
  },
  'and {n} more file(s)': { en: 'and {n} more file(s)', pt: 'e mais {n} arquivo(s)' },
  'Frame name': { en: 'Frame name', pt: 'Nome do frame' },
  'Used for atlas sprite names and sequence exports.': {
    en: 'Used for atlas sprite names and sequence exports.',
    pt: 'Usado nos nomes dos sprites do atlas e nas exportações de sequência.',
  },
  'drag to reorder': { en: 'drag to reorder', pt: 'arraste para reordenar' },
  'Frame duration in ms': { en: 'Frame duration in ms', pt: 'Duração do frame em ms' },
  'Preview {n}:1': { en: 'Preview {n}:1', pt: 'Prévia {n}:1' },
  'loading…': { en: 'loading…', pt: 'carregando…' },
  'load failed': { en: 'load failed', pt: 'falha ao carregar' },
  'load failed: {message}': { en: 'load failed: {message}', pt: 'falha ao carregar: {message}' },
  'sample unavailable': { en: 'sample unavailable', pt: 'amostra indisponível' },
  'Could not load the model: {message}': { en: 'Could not load the model: {message}', pt: 'Não foi possível carregar o modelo: {message}' },
  'Could not open 3D: {message}': { en: 'Could not open 3D: {message}', pt: 'Não foi possível abrir o 3D: {message}' },
  'Preset name': { en: 'Preset name', pt: 'Nome do preset' },
  'My presets': { en: 'My presets', pt: 'Minhas predefinições' },
  'click to load · shift-click to delete': {
    en: 'click to load · shift-click to delete', pt: 'clique para carregar · shift+clique para excluir',
  },
  'Name for the current settings': { en: 'Name for the current settings', pt: 'Nome para as configurações atuais' },
  'Save as preset': { en: 'Save as preset', pt: 'Salvar como predefinição' },
  'Untitled preset': { en: 'Untitled preset', pt: 'Predefinição sem nome' },
  'Choose at least one option.': { en: 'Choose at least one option.', pt: 'Escolha ao menos uma opção.' },
  'Could not save the preset.': { en: 'Could not save the preset.', pt: 'Não foi possível salvar o preset.' },
  'Importing new images replaces the current unsaved batch of {n} frame(s). Continue?': {
    en: 'Importing new images replaces the current unsaved batch of {n} frame(s). Continue?',
    pt: 'Importar novas imagens substitui o lote atual não salvo de {n} frame(s). Continuar?',
  },
  'Opening a project replaces the current unsaved batch of {n} frame(s). Continue?': {
    en: 'Opening a project replaces the current unsaved batch of {n} frame(s). Continue?',
    pt: 'Abrir um projeto substitui o lote atual não salvo de {n} frame(s). Continuar?',
  },
  'Capturing replaces the current unsaved batch of {n} frame(s). Continue?': {
    en: 'Capturing replaces the current unsaved batch of {n} frame(s). Continue?',
    pt: 'Capturar substitui o lote atual não salvo de {n} frame(s). Continuar?',
  },
  'Splits the selected frame into a grid of images. Leave both at 0 to guess from square-ish cells.': {
    en: 'Splits the selected frame into a grid of images. Leave both at 0 to guess from square-ish cells.',
    pt: 'Divide o frame selecionado em uma grade de imagens. Deixe ambos em 0 para estimar por células aproximadamente quadradas.',
  },
  'Columns': { en: 'Columns', pt: 'Colunas' },
  'Rows': { en: 'Rows', pt: 'Linhas' },
  'Cut sprite sheet': { en: 'Cut sprite sheet', pt: 'Recortar sprite sheet' },
  'Cut': { en: 'Cut', pt: 'Recortar' },
  'Add colour': { en: 'Add colour', pt: 'Adicionar cor' },
  'From the result': { en: 'From the result', pt: 'Do resultado' },
  'Edit palette': { en: 'Edit palette', pt: 'Editar paleta' },
  'After editing, the palette switches to Custom.': {
    en: 'After editing, the palette switches to Custom.', pt: 'Depois de editar, a paleta muda para Personalizada.',
  },
  'Command line': { en: 'Command line', pt: 'Linha de comando' },
  'Download settings.json': { en: 'Download settings.json', pt: 'Baixar settings.json' },
  'Copy': { en: 'Copy', pt: 'Copiar' },
  'fit': { en: 'fit', pt: 'ajustar' },
  'Open image (Ctrl+O)': { en: 'Open image (Ctrl+O)', pt: 'Abrir imagem (Ctrl+O)' },
  'Paste image (Ctrl+V)': { en: 'Paste image (Ctrl+V)', pt: 'Colar imagem (Ctrl+V)' },
  'Add frames to the batch': { en: 'Add frames to the batch', pt: 'Adicionar frames ao lote' },
  'Save project (Ctrl+S)': { en: 'Save project (Ctrl+S)', pt: 'Salvar projeto (Ctrl+S)' },
  'Undo (Ctrl+Z)': { en: 'Undo (Ctrl+Z)', pt: 'Desfazer (Ctrl+Z)' },
  'Redo (Ctrl+Shift+Z)': { en: 'Redo (Ctrl+Shift+Z)', pt: 'Refazer (Ctrl+Shift+Z)' },
  'Pixel-art style': { en: 'Pixel-art style', pt: 'Estilo de pixel art' },
  'Generate a ZIP with style × colour × scale variations': {
    en: 'Generate a ZIP with style × colour × scale variations',
    pt: 'Gerar um ZIP com variações de estilo × cor × escala',
  },
  'Language': { en: 'Language', pt: 'Idioma' },
  'Open a .pixelfoundry.json project': { en: 'Open a .pixelfoundry.json project', pt: 'Abrir um projeto .pixelfoundry.json' },
  'Sample frames from a video': { en: 'Sample frames from a video', pt: 'Amostrar frames de um vídeo' },
  'Zoom out': { en: 'Zoom out', pt: 'Diminuir zoom' },
  'Zoom in': { en: 'Zoom in', pt: 'Aumentar zoom' },
  'Move frame left': { en: 'Move frame left', pt: 'Mover frame para a esquerda' },
  'Move frame right': { en: 'Move frame right', pt: 'Mover frame para a direita' },
  'Duplicate the selected frame': { en: 'Duplicate the selected frame', pt: 'Duplicar o frame selecionado' },
  'Rename the selected frame': { en: 'Rename the selected frame', pt: 'Renomear o frame selecionado' },
  'Delete the selected frame (Shift+Delete)': {
    en: 'Delete the selected frame (Shift+Delete)', pt: 'Excluir o frame selecionado (Shift+Delete)',
  },
  'Duration of the selected frame in milliseconds; empty uses the fps above': {
    en: 'Duration of the selected frame in milliseconds; empty uses the fps above',
    pt: 'Duração do frame selecionado em milissegundos; vazio usa o fps acima',
  },
  'Apply this duration to every frame (empty restores the global fps)': {
    en: 'Apply this duration to every frame (empty restores the global fps)',
    pt: 'Aplicar esta duração a todos os frames (vazio restaura o fps global)',
  },
  'Onion skin (O)': { en: 'Onion skin (O)', pt: 'Sobreposição de frames (O)' },
  'Frames before': { en: 'Frames before', pt: 'Frames antes' },
  'Frames after': { en: 'Frames after', pt: 'Frames depois' },
  'Onion opacity': { en: 'Onion opacity', pt: 'Opacidade da sobreposição' },
  'Play animation': { en: 'Play animation', pt: 'Reproduzir animação' },
  'Pause playback': { en: 'Pause playback', pt: 'Pausar reprodução' },
  'Compare': { en: 'Compare', pt: 'Comparar' },
  'Add…': { en: 'Add…', pt: 'Adicionar…' },
  'SOURCE': { en: 'SOURCE', pt: 'ORIGEM' },
  'RESULT': { en: 'RESULT', pt: 'RESULTADO' },
  'Drag to orbit, scroll to zoom, right-drag to pan. The render is transparent unless you pick a backdrop, so sprites come out already cut.': {
    en: 'Drag to orbit, scroll to zoom, right-drag to pan. The render is transparent unless you pick a backdrop, so sprites come out already cut.',
    pt: 'Arraste para orbitar, use a roda para zoom e arraste com o botão direito para deslocar. A renderização é transparente a menos que você escolha um fundo, então os sprites já saem recortados.',
  },
  'Colour-key cutout: works on plain or near-uniform backdrops. No AI matte model is bundled — for photos with busy backgrounds, pre-cut the subject in another tool.': {
    en: 'Colour-key cutout: works on plain or near-uniform backdrops. No AI matte model is bundled — for photos with busy backgrounds, pre-cut the subject in another tool.',
    pt: 'Recorte por cor: funciona bem em fundos lisos ou quase uniformes. Nenhum modelo de matte por IA está incluído — para fotos com fundos complexos, recorte o sujeito em outra ferramenta.',
  },
  'Delete the preset "{name}"?': { en: 'Delete the preset "{name}"?', pt: 'Apagar o preset "{name}"?' },
  'Preset "{name}" saved.': { en: 'Preset "{name}" saved.', pt: 'Preset "{name}" salvo.' },
  'Preset saved for this session only; the browser did not allow storing it.': {
    en: 'Preset saved for this session only; the browser did not allow storing it.',
    pt: 'Preset salvo nesta sessão, mas o navegador não permitiu guardá-lo.',
  },
  'Preset "{name}" deleted.': { en: 'Preset "{name}" deleted.', pt: 'Preset "{name}" apagado.' },
  'Preset deleted for this session only; the browser did not allow updating storage.': {
    en: 'Preset deleted for this session only; the browser did not allow updating storage.',
    pt: 'Preset apagado apenas nesta sessão; o navegador não permitiu atualizar o armazenamento.',
  },
  'Invalid scene preset.': { en: 'Invalid scene preset.', pt: 'Preset de cena inválido.' },
  'The scene preset needs a name.': { en: 'The scene preset needs a name.', pt: 'A predefinição de cena precisa de um nome.' },
  'Invalid camera in the scene preset.': {
    en: 'Invalid camera in the scene preset.', pt: 'Câmera inválida na predefinição de cena.',
  },
  'The scene preset limit is {limit}; delete one before saving another.': {
    en: 'The scene preset limit is {limit}; delete one before saving another.',
    pt: 'O limite é de {limit} predefinições de cena; apague uma antes de salvar outra.',
  },
  'Keep at least one frame in the batch.': { en: 'Keep at least one frame in the batch.', pt: 'Mantenha pelo menos um frame no lote.' },
  'Delete the frame "{name}"?': { en: 'Delete the frame "{name}"?', pt: 'Excluir o frame "{name}"?' },
  'Load an image before generating variations.': {
    en: 'Load an image before generating variations.', pt: 'Carregue uma imagem antes de gerar variações.',
  },
  'Variations cancelled; no file was downloaded.': {
    en: 'Variations cancelled; no file was downloaded.', pt: 'Variações canceladas; nenhum arquivo foi baixado.',
  },
  '{n} variations exported to {file}.': { en: '{n} variations exported to {file}.', pt: '{n} variações exportadas em {file}.' },
  '{n} variation exported to {file}.': { en: '{n} variation exported to {file}.', pt: '{n} variação exportada em {file}.' },
  'Variations failed: {message}': { en: 'Variations failed: {message}', pt: 'Falha nas variações: {message}' },
  'Duration of {ms} ms applied to {n} frames.': {
    en: 'Duration of {ms} ms applied to {n} frames.', pt: 'Duração de {ms} ms aplicada a {n} frames.',
  },
  'All frames use the global fps again.': { en: 'All frames use the global fps again.', pt: 'Todos os frames voltaram a usar o fps global.' },
  '{n} PNG file(s) + variations.json, packed as ZIP.': {
    en: '{n} PNG file(s) + variations.json, packed as ZIP.',
    pt: '{n} arquivo(s) PNG + variations.json, empacotados em ZIP.',
  },
  '{n} use the style fixed palette.': {
    en: '{n} use the style fixed palette.', pt: '{n} usam a paleta fixa do estilo.',
  },
  'Output: {w} × {h} px ({scale}× of {baseW} × {baseH}) · {n} frame(s).': {
    en: 'Output: {w} × {h} px ({scale}× of {baseW} × {baseH}) · {n} frame(s).',
    pt: 'Saída: {w} × {h} px ({scale}× de {baseW} × {baseH}) · {n} frame(s).',
  },
  'Compact sheet, trimmed sprites, max {max}px wide, {pad}px gap.': {
    en: 'Compact sheet, trimmed sprites, max {max}px wide, {pad}px gap.',
    pt: 'Folha compacta, sprites recortados, no máximo {max} px de largura, {pad} px de espaço.',
  },
  'Grid {cols} × {rows}, sheet {w} × {h} px, {pad}px gap.': {
    en: 'Grid {cols} × {rows}, sheet {w} × {h} px, {pad}px gap.',
    pt: 'Grade {cols} × {rows}, folha {w} × {h} px, {pad} px de espaço.',
  },
  'Atlas: {format}.': { en: 'Atlas: {format}.', pt: 'Atlas: {format}.' },
  'Animations (optional)': { en: 'Animations (optional)', pt: 'Animações (opcional)' },
  'Animations: {n}.': { en: 'Animations: {n}.', pt: 'Animações: {n}.' },
  'One unique name per line. Frames start at 1. Only for this export.': {
    en: 'One unique name per line. Frames start at 1. Only for this export.', pt: 'Um nome diferente por linha. Os quadros começam em 1. Vale só para esta exportação.',
  },
  'Line {line}: use a unique name and a range from 1 to {n}.': {
    en: 'Line {line}: use a unique name and a range from 1 to {n}.', pt: 'Linha {line}: use um nome único e um intervalo entre 1 e {n}.',
  },
  'One cycle: {ms} ms.': { en: 'One cycle: {ms} ms.', pt: 'Um ciclo: {ms} ms.' },
};

const isWindow = typeof window !== 'undefined';
const listeners = new Set();

export function normalizeLanguage(value) {
  const raw = String(value || '').toLowerCase();
  if (raw === 'pt' || raw === 'pt-br' || raw.startsWith('pt-')) return 'pt-BR';
  return 'en';
}

function storageOrDefault(storage) {
  if (storage) return storage;
  try { return isWindow ? window.localStorage : null; } catch { return null; }
}

export function loadLanguage(storage = null) {
  const box = storageOrDefault(storage);
  try {
    const saved = box?.getItem(LANGUAGE_KEY);
    if (saved) return normalizeLanguage(saved);
  } catch { /* ignore */ }
  const nav = isWindow ? window.navigator?.language : '';
  return normalizeLanguage(nav);
}

let activeLanguage = loadLanguage();

export function getLanguage() { return activeLanguage; }

export function t(key, vars = {}, lang = activeLanguage) {
  const entry = MESSAGES[key];
  const field = normalizeLanguage(lang) === 'pt-BR' ? 'pt' : 'en';
  const text = entry ? (entry[field] ?? entry.en) : key;
  return String(text).replace(/\{(\w+)\}/g, (match, name) => (
    Object.hasOwn(vars, name) ? String(vars[name]) : match
  ));
}

export function applyTranslations(root = isWindow ? document : null, lang = activeLanguage) {
  if (!root || typeof root.querySelectorAll !== 'function') return;
  for (const el of root.querySelectorAll('[data-i18n]')) {
    el.textContent = t(el.getAttribute('data-i18n'), {}, lang);
  }
  for (const el of root.querySelectorAll('[data-i18n-title]')) {
    el.setAttribute('title', t(el.getAttribute('data-i18n-title'), {}, lang));
  }
  for (const el of root.querySelectorAll('[data-i18n-placeholder]')) {
    el.setAttribute('placeholder', t(el.getAttribute('data-i18n-placeholder'), {}, lang));
  }
  for (const el of root.querySelectorAll('[data-i18n-aria-label]')) {
    el.setAttribute('aria-label', t(el.getAttribute('data-i18n-aria-label'), {}, lang));
  }
}

export function setLanguage(value, storage = null) {
  activeLanguage = normalizeLanguage(value);
  const box = storageOrDefault(storage);
  try { box?.setItem(LANGUAGE_KEY, activeLanguage); } catch { /* quota/private mode */ }
  if (isWindow) document.documentElement.lang = activeLanguage;
  applyTranslations();
  for (const listener of listeners) {
    try { listener(activeLanguage); } catch { /* one bad listener must not break the switch */ }
  }
  return activeLanguage;
}

export function onLanguageChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Test hook: every message with both languages and matching placeholders. */
export function translationInventory() {
  return Object.entries(MESSAGES).map(([key, value]) => ({
    key,
    en: value.en,
    pt: value.pt,
    placeholders: (text) => [...String(text).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(','),
  }));
}
