// ZIP structure: CRC-32, store headers, central directory, safe unique names.
import { buildZip, crc32, zipEntryName, ZIP_MAX_ENTRY_BYTES } from '../js/zip.js';

const failures = [];
const check = (label, ok, detail = '') => { if (!ok) failures.push(`${label}${detail ? ` — ${detail}` : ''}`); };
const text = (bytes) => new TextDecoder().decode(bytes);
const u16 = (bytes, at) => bytes[at] | (bytes[at + 1] << 8);
const u32 = (bytes, at) => (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;

check('crc32 of hello', crc32(new TextEncoder().encode('hello')) === 0x3610a686,
  `0x${crc32(new TextEncoder().encode('hello')).toString(16)}`);
check('crc32 of empty bytes', crc32(new Uint8Array()) === 0);

const used = new Set();
check('zip name strips traversal', zipEntryName('../../evil.png', used) === 'evil.png', zipEntryName('../../evil.png', used));
check('zip name normalizes backslashes', zipEntryName('walk\\frame.png', used) === 'walk/frame.png');
check('zip name keeps second copy distinct', zipEntryName('walk/frame.png', used) === 'walk/frame_2.png');
check('zip name falls back for empty', zipEntryName('', new Set()) === 'file');

const date = new Date(2024, 4, 6, 7, 8, 10);
const archive = buildZip([
  { name: 'hello.txt', data: 'hello' },
  { name: 'folder/bytes.bin', data: new Uint8Array([0, 1, 2, 255]) },
], { date });
check('local header signature', u32(archive, 0) === 0x04034b50, `0x${u32(archive, 0).toString(16)}`);
check('method is store', u16(archive, 8) === 0);
check('utf-8 flag set', (u16(archive, 6) & 0x0800) !== 0);
check('dos time matches', u16(archive, 10) === ((7 << 11) | (8 << 5) | 5), String(u16(archive, 10)));
check('dos date matches', u16(archive, 12) === (((2024 - 1980) << 9) | ((4 + 1) << 5) | 6), String(u16(archive, 12)));
check('local crc matches', u32(archive, 14) === crc32(new TextEncoder().encode('hello')));
check('local sizes', u32(archive, 18) === 5 && u32(archive, 22) === 5);
check('local name length', u16(archive, 26) === 9);
const localName = text(archive.slice(30, 39));
check('local name', localName === 'hello.txt', localName);
check('local data', text(archive.slice(39, 44)) === 'hello');

const eocd = archive.length - 22;
check('eocd signature', u32(archive, eocd) === 0x06054b50);
check('entry count', u16(archive, eocd + 10) === 2, String(u16(archive, eocd + 10)));
const centralSize = u32(archive, eocd + 12);
const centralOffset = u32(archive, eocd + 16);
check('central offset before eocd', centralOffset > 0 && centralOffset < eocd);
check('central size fits', centralOffset + centralSize === eocd, JSON.stringify([centralOffset, centralSize, eocd]));
check('central signature', u32(archive, centralOffset) === 0x02014b50);

// walk local headers and extract stored payloads
const names = [];
let at = 0;
while (u32(archive, at) === 0x04034b50) {
  const size = u32(archive, at + 18);
  const nameLen = u16(archive, at + 26);
  const extraLen = u16(archive, at + 28);
  const name = text(archive.slice(at + 30, at + 30 + nameLen));
  const data = archive.slice(at + 30 + nameLen + extraLen, at + 30 + nameLen + extraLen + size);
  names.push(name);
  if (name === 'folder/bytes.bin') check('binary payload survives', data.length === 4 && data[3] === 255);
  at += 30 + nameLen + extraLen + size;
}
check('both local entries walked', names.join('|') === 'hello.txt|folder/bytes.bin', names.join('|'));
check('central directory starts where local ends', at === centralOffset, JSON.stringify([at, centralOffset]));

let failure = null;
try { buildZip([], { date }); } catch (error) { failure = error; }
check('empty archive is refused', /ao menos um/.test(failure?.message || ''), String(failure?.message));
check('empty archive code', failure?.code === 'PIXELMILL_ZIP_EMPTY', String(failure?.code));
failure = null;
try { buildZip([{ name: 'x', data: null }], { date }); } catch (error) { failure = error; }
check('missing payload is refused', /conteúdo/.test(failure?.message || ''), String(failure?.message));
check('missing payload code', failure?.code === 'PIXELMILL_ZIP_ENTRY_EMPTY', String(failure?.code));
failure = null;
try { buildZip([{ name: 'x', data: 42 }], { date }); } catch (error) { failure = error; }
check('invalid payload type is refused', failure?.code === 'PIXELMILL_ZIP_ENTRY_TYPE', String(failure?.code));
check('invalid payload names the entry', failure?.entryName === 'x', String(failure?.entryName));
failure = null;
try { buildZip([{ name: 'big.bin', data: new Uint8Array(ZIP_MAX_ENTRY_BYTES + 1) }], { date }); } catch (error) { failure = error; }
check('oversized entry is refused', failure?.code === 'PIXELMILL_ZIP_ENTRY_LIMIT', String(failure?.code));
check('oversized entry carries limit metadata',
  failure?.entryName === 'big.bin' && failure?.limit === ZIP_MAX_ENTRY_BYTES && failure?.limitMB === 32,
  JSON.stringify({ name: failure?.entryName, limit: failure?.limit, mb: failure?.limitMB }));

if (failures.length) {
  console.error(`zip: ${failures.length} check(s) failed`);
  for (const line of failures) console.error('  ' + line);
  process.exit(1);
}
console.log('zip: CRC-32, store headers, central directory and safe names verified');
