// Palette library. Colours are stored as hex strings and compiled on demand.
// Classic palettes are community standards (PICO-8, Game Boy, CGA, ...); a few
// large ones are close approximations rather than byte-exact re-releases.

const RAW = [
  { id: 'gray2', name: '1-bit grey', colors: ['000000', 'ffffff'] },
  { id: 'gray4', name: 'Grey 4', colors: ['000000', '555555', 'aaaaaa', 'ffffff'] },
  { id: 'gray8', name: 'Grey 8', colors: ['000000', '242424', '494949', '6d6d6d', '929292', 'b6b6b6', 'dbdbdb', 'ffffff'] },
  { id: 'gray16', name: 'Grey 16', colors: [
    '000000', '111111', '222222', '333333', '444444', '555555', '666666', '777777',
    '888888', '999999', 'aaaaaa', 'bbbbbb', 'cccccc', 'dddddd', 'eeeeee', 'ffffff'] },
  { id: 'amber', name: 'Amber CRT', colors: ['140a00', '4a2400', '945300', 'ff9d00'] },
  { id: 'phosphor', name: 'Green CRT', colors: ['001100', '004d00', '00a300', '33ff33'] },
  { id: 'gb-dmg', name: 'Game Boy DMG', colors: ['0f380f', '306230', '8bac0f', '9bbc0f'] },
  { id: 'gb-pocket', name: 'Game Boy Pocket', colors: ['000000', '555555', 'aaaaaa', 'ffffff'] },
  { id: 'gb-light', name: 'Game Boy Light', colors: ['001a1a', '004d4d', '269700', '7bd600'] },
  { id: 'cga', name: 'CGA 16', colors: [
    '000000', '0000aa', '00aa00', '00aaaa', 'aa0000', 'aa00aa', 'aa5500', 'aaaaaa',
    '555555', '5555ff', '55ff55', '55ffff', 'ff5555', 'ff55ff', 'ffff55', 'ffffff'] },
  { id: 'ega', name: 'EGA 16', colors: [
    '000000', '0000aa', '00aa00', '00aaaa', 'aa0000', 'aa00aa', 'aa5500', 'aaaaaa',
    '555555', '5555ff', '55ff55', '55ffff', 'ff5555', 'ff55ff', 'ffff55', 'ffffff'] },
  { id: 'pico8', name: 'PICO-8', colors: [
    '000000', '1d2b53', '7e2553', '008751', 'ab5236', '5f574f', 'c2c3c7', 'fff1e8',
    'ff004d', 'ffa300', 'ffec27', '00e436', '29adff', '83769c', 'ff77a8', 'ffccaa'] },
  { id: 'sweetie16', name: 'Sweetie 16', colors: [
    '1a1c2c', '5d275d', 'b13e53', 'ef7d57', 'ffcd75', 'a7f070', '38b764', '257179',
    '29366f', '3b5dc9', '41a6f6', '73eff7', 'f4f4f4', '94b0c2', '566c86', '333c57'] },
  { id: 'endesga32', name: 'Endesga 32', colors: [
    'be4a2f', 'd77643', 'ead4aa', 'e4a672', 'b86f50', '733e39', '3e2731', 'a22633',
    'e43b44', 'f77622', 'feae34', 'fee761', '63c74d', '3e8948', '265c42', '193c3e',
    '124e89', '0099db', '2ce8f5', 'ffffff', 'c0cbdc', '8b9bb4', '5a6988', '3a4466',
    '262b44', '181425', 'ff0044', '68386c', 'b55088', 'f6757e', 'fea300', 'f9c22b'] },
  { id: 'dawnbringer16', name: 'DawnBringer 16', colors: [
    '140c1c', '442434', '30346d', '4e4a4e', '854c30', '346524', 'd04648', '757161',
    '597dce', 'd27d2c', '8595a1', '6daa2c', 'd2aa99', '6dc2ca', 'dad45e', 'deeed6'] },
  { id: 'dawnbringer32', name: 'DawnBringer 32', colors: [
    '000000', '222034', '45283c', '663931', '8f563b', 'df7126', 'd9a066', 'eec39a',
    'fbf236', '99e550', '6abe30', '37946e', '4b692f', '524b24', '323c39', '3f3f74',
    '306082', '5b6ee1', '639bff', '5fcde4', 'cbdbfc', 'ffffff', '9badb7', '847e87',
    '696a6a', '595652', '76428a', 'ac3232', 'd95763', 'd77bba', '8f974a', '8a6f30'] },
  { id: 'vinik24', name: 'Vinik 24', colors: [
    '000000', '6f6776', '9a9a97', 'c5ccb8', '8b5580', 'c38890', 'a593a5', '666092',
    '9a4f50', 'c28d75', '7ca1c0', '416aa3', '8d6268', 'be955c', '68aca9', '387080',
    '6e6962', '93a167', '6eaa78', '557064', '9d9f7f', '7e9e64', '5d7e76', '725a5b'] },
  { id: 'apollo', name: 'Apollo', colors: [
    '172038', '253a5e', '3c5e8b', '4f8fba', '73bed3', 'a4dddb', '19332d', '25562e',
    '468232', '75a743', 'a8ca58', 'd0da91', '4d2b32', '7a4841', 'ad7757', 'c09473',
    'd7b594', 'e7d5b3', '341c27', '602c2c', '884b2b', 'be772b', 'de9e41', 'e8c170',
    '241527', '411d31', '752438', 'a53030', 'cf573c', 'da8639', 'f0c297', 'ffffff'] },
  { id: 'rust', name: 'Rust 6', colors: ['1a0d0d', '4a1d1d', '8c3a20', 'c86a2c', 'e6a65c', 'f3ddb0'] },
  { id: 'nymph8', name: 'Nymph 8', colors: ['ffffff', 'b9d6c9', '7fae9c', '5c8a80', '3a5f63', '2a3f4d', '1b2632', '0d1319'] },
  { id: 'blueprint', name: 'Blueprint', colors: ['0b1a3a', '1c3f80', '2f6ec4', '79b6ff', 'd8ecff'] },
  { id: 'sepia4', name: 'Sepia 4', colors: ['1c1208', '4a2f1a', '8a6039', 'd8b98a'] },
  { id: 'icecream8', name: 'Ice Cream 8', colors: ['2b1a2f', '52314f', '8a4d6b', 'c9797c', 'f0a58f', 'ffd5b5', 'fff3e0', '90c4d0'] },
  { id: 'toxic16', name: 'Toxic 16', colors: [
    '0e0e12', '1c2321', '2f3b30', '455b3c', '667f33', '94a03d', 'c9c46a', 'efe9a2',
    '7e2f4e', 'b04a5a', 'e07a5f', '2d5d63', '3f8a8a', '6fb3b0', 'a8d5c9', 'f7f0d3'] },
  { id: 'mono-ink', name: 'Ink 3', colors: ['111111', '5c5c5c', 'e8e8e8'] },
];

export function grayscale(n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const v = Math.round((i / (n - 1)) * 255);
    out.push(((1 << 24) | (v << 16) | (v << 8) | v).toString(16).slice(1));
  }
  return out;
}

export const PALETTES = RAW.map((p) => ({
  id: p.id,
  name: p.name,
  colors: p.colors,
  count: p.colors.length,
}));

export function paletteById(id) {
  return PALETTES.find((p) => p.id === id) || PALETTES[0];
}

/** Parse .hex (one hex per line, ";" or "#" comments) and GIMP .gpl files. */
export function parsePaletteText(text) {
  const colors = [];
  for (const rawLine of String(text).split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line) continue;
    if (/^gimp palette/i.test(line) || /^name:/i.test(line) || /^columns:/i.test(line)) continue;
    const gpl = line.match(/^(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})\b/);
    if (gpl) {
      const [, r, g, b] = gpl.map(Number);
      colors.push(
        ((1 << 24) | ((r & 255) << 16) | ((g & 255) << 8) | (b & 255)).toString(16).slice(1),
      );
      continue;
    }
    line = line.replace(/^#/, '').split(/[\s;,]/)[0];
    if (/^[0-9a-f]{6}$/i.test(line)) colors.push(line.toLowerCase());
    else if (/^[0-9a-f]{3}$/i.test(line)) colors.push(line[0] + line[0] + line[1] + line[1] + line[2] + line[2]);
  }
  return colors;
}
