// Minimal ZIP writer (store method, no compression) for batch downloads.
// No dependencies: local file headers + central directory + EOCD, CRC-32.

export const ZIP_MAX_BYTES = 128 * 1024 * 1024;
export const ZIP_MAX_ENTRY_BYTES = 32 * 1024 * 1024;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function u16(value) {
  const bytes = new Uint8Array(2);
  new DataView(bytes.buffer).setUint16(0, value & 0xffff, true);
  return bytes;
}

function u32(value) {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, value >>> 0, true);
  return bytes;
}

function dosStamp(date) {
  const d = date instanceof Date && Number.isFinite(date.getTime()) ? date : new Date();
  const year = Math.min(2107, Math.max(1980, d.getFullYear()));
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

/** Strip absolute paths and traversal, then keep the entry unique. */
export function zipEntryName(raw, used = new Set()) {
  let name = String(raw || '').replace(/\\/g, '/').replace(/^\/+/, '');
  name = name.split('/').filter((part) => part && part !== '.' && part !== '..').join('/');
  if (!name) name = 'file';
  name = name.slice(-180);
  let candidate = name;
  let suffix = 2;
  while (used.has(candidate)) {
    const dot = name.lastIndexOf('.');
    const base = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : '';
    candidate = `${base}_${suffix++}${ext}`;
  }
  used.add(candidate);
  return candidate;
}

function zipError(message, code, extra = {}) {
  const error = new Error(message);
  error.code = code;
  Object.assign(error, extra);
  return error;
}

function toBytes(data, name) {
  if (typeof data === 'string') return new TextEncoder().encode(data);
  if (data instanceof Uint8Array) return data;
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  throw zipError(`${name}: entrada ZIP precisa ser texto ou bytes.`, 'PIXELMILL_ZIP_ENTRY_TYPE', { entryName: name });
}

/**
 * Build an uncompressed ZIP. `entries` is `{ name, data }` where data is a
 * string or bytes. Returns the archive as a Uint8Array.
 */
export function buildZip(entries, { date = new Date() } = {}) {
  if (!Array.isArray(entries) || !entries.length) {
    throw zipError('O ZIP precisa de ao menos um arquivo.', 'PIXELMILL_ZIP_EMPTY');
  }
  const stamp = dosStamp(date);
  const used = new Set();
  const local = [];
  const directory = [];
  let offset = 0;
  let total = 0;
  for (const entry of entries) {
    if (!entry || entry.data == null) {
      throw zipError('Entrada ZIP sem conteúdo.', 'PIXELMILL_ZIP_ENTRY_EMPTY');
    }
    const name = zipEntryName(entry.name, used);
    const bytes = toBytes(entry.data, name);
    if (bytes.length > ZIP_MAX_ENTRY_BYTES) {
      throw zipError(`${name}: arquivo grande demais para o ZIP.`, 'PIXELMILL_ZIP_ENTRY_LIMIT', {
        entryName: name, limit: ZIP_MAX_ENTRY_BYTES, limitMB: ZIP_MAX_ENTRY_BYTES / 1048576,
      });
    }
    total += bytes.length;
    if (total > ZIP_MAX_BYTES) {
      throw zipError('O ZIP passou do limite de 128 MB.', 'PIXELMILL_ZIP_TOTAL_LIMIT', {
        limit: ZIP_MAX_BYTES, limitMB: ZIP_MAX_BYTES / 1048576,
      });
    }
    const nameBytes = new TextEncoder().encode(name);
    const crc = crc32(bytes);
    const header = [
      u32(0x04034b50), u16(20), u16(0x0800), u16(0), u16(stamp.time), u16(stamp.date),
      u32(crc), u32(bytes.length), u32(bytes.length), u16(nameBytes.length), u16(0),
    ];
    for (const chunk of header) local.push(chunk);
    local.push(nameBytes, bytes);
    directory.push({
      nameBytes, crc, size: bytes.length, offset,
    });
    offset += header.reduce((sum, chunk) => sum + chunk.length, 0) + nameBytes.length + bytes.length;
  }
  const centralStart = offset;
  const centralChunks = [];
  let centralSize = 0;
  for (const entry of directory) {
    const header = [
      u32(0x02014b50), u16(20), u16(20), u16(0x0800), u16(0), u16(stamp.time), u16(stamp.date),
      u32(entry.crc), u32(entry.size), u32(entry.size), u16(entry.nameBytes.length),
      u16(0), u16(0), u16(0), u16(0), u32(0), u32(entry.offset),
    ];
    for (const chunk of header) centralChunks.push(chunk);
    centralChunks.push(entry.nameBytes);
    centralSize += header.reduce((sum, chunk) => sum + chunk.length, 0) + entry.nameBytes.length;
  }
  const end = [
    u32(0x06054b50), u16(0), u16(0), u16(directory.length), u16(directory.length),
    u32(centralSize), u32(centralStart), u16(0),
  ];
  const chunks = [...local, ...centralChunks, ...end];
  const bytes = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  return bytes;
}
