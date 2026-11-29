// Builds a Blender extension zip (Blender 4.2+) so the add-on installs with
// "Install from Disk…" / `blender --command extension install-file`, instead of
// being dropped into the legacy add-ons folder by hand.
//
//   node tools/pack-extension.mjs            # -> dist/pixelfoundry-1.0.0.zip
//   node tools/pack-extension.mjs --install  # ...and install it into Blender
//
// The zip is written here, not by a dependency: a container of stored/deflated
// members is a few dozen lines, and the repo stays dependency-free.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { findBlender } from '../addon/find-blender.mjs';

const root = path.resolve(import.meta.dirname, '..');
const addonDir = path.join(root, 'addon');
const distDir = path.join(root, 'dist');

/* ------------------------------------------------------------------ crc32 */

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c;
  }
  return table;
})();

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

/* -------------------------------------------------------------------- zip */

/** Minimal ZIP writer: deflate members, UTF-8 names, no zip64, no encryption. */
function makeZip(files) {
  const chunks = [];
  const central = [];
  let offset = 0;
  // 1980-01-01 00:00, so the archive is reproducible
  const time = 0;
  const date = (1 << 5) | 1;

  for (const { name, data } of files) {
    const nameBuf = Buffer.from(name, 'utf8');
    const deflated = zlib.deflateRawSync(data, { level: 9 });
    const useDeflate = deflated.length < data.length;
    const body = useDeflate ? deflated : data;
    const crc = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);            // version needed
    local.writeUInt16LE(0x0800, 6);        // UTF-8 names
    local.writeUInt16LE(useDeflate ? 8 : 0, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);

    chunks.push(local, nameBuf, body);

    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);            // version made by
    entry.writeUInt16LE(20, 6);            // version needed
    entry.writeUInt16LE(0x0800, 8);
    entry.writeUInt16LE(useDeflate ? 8 : 0, 10);
    entry.writeUInt16LE(time, 12);
    entry.writeUInt16LE(date, 14);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(body.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(nameBuf.length, 28);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, nameBuf);

    offset += local.length + nameBuf.length + body.length;
  }

  const centralBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, centralBuf, end]);
}

/* --------------------------------------------------------------- manifest */

const manifestPath = path.join(addonDir, 'blender_manifest.toml');
if (!fs.existsSync(manifestPath)) {
  console.error(`missing ${manifestPath}`);
  process.exit(1);
}
const manifest = fs.readFileSync(manifestPath, 'utf8');
const version = /^version\s*=\s*"([^"]+)"/m.exec(manifest)?.[1];
const id = /^id\s*=\s*"([^"]+)"/m.exec(manifest)?.[1];
if (!version || !id) {
  console.error('blender_manifest.toml needs id and version');
  process.exit(1);
}

const addonSource = fs.readFileSync(path.join(addonDir, 'pixelfoundry_addon.py'));
const files = [
  { name: '__init__.py', data: addonSource },
  { name: 'blender_manifest.toml', data: Buffer.from(manifest, 'utf8') },
];
const readme = path.join(root, 'README.md');
if (fs.existsSync(readme)) files.push({ name: 'README.md', data: fs.readFileSync(readme) });

// The pixel engine travels with the add-on: cli.mjs plus the modules it imports
// (browser-only ones such as app.js/scene3d.js stay out). Then "Install from
// Disk" is the whole install, and the only external need is Node itself.
function engineClosure(entry) {
  const seen = new Map();
  const queue = [entry];
  while (queue.length) {
    const file = queue.shift();
    if (seen.has(file) || !fs.existsSync(file)) continue;
    const source = fs.readFileSync(file);
    seen.set(file, source);
    const text = source.toString('utf8');
    for (const match of text.matchAll(/(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g)) {
      queue.push(path.resolve(path.dirname(file), match[1]));
    }
  }
  return seen;
}

const engine = engineClosure(path.join(root, 'cli.mjs'));
for (const [file] of engine) {
  files.push({ name: path.relative(root, file).split(path.sep).join('/'), data: fs.readFileSync(file) });
}
if (!engine.size) console.warn('warning: cli.mjs not found, packing the add-on without the engine');

fs.mkdirSync(distDir, { recursive: true });
const zipPath = path.join(distDir, `${id}-${version}.zip`);
fs.writeFileSync(zipPath, makeZip(files));
const kb = (fs.statSync(zipPath).size / 1024).toFixed(1);
console.log(`packed ${files.length} files → ${path.relative(root, zipPath)} (${kb} KB)`);

if (process.argv.includes('--install')) {
  const blender = findBlender();
  if (!blender) {
    console.error('blender not found: set BLENDER=/path/to/blender');
    process.exit(4);
  }
  // validation first: the manifest schema is strict and only shows up here
  const valid = spawnSync(blender, ['--command', 'extension', 'validate', zipPath], { encoding: 'utf8' });
  const validOut = `${valid.stdout || ''}${valid.stderr || ''}`.trim();
  if (valid.status !== 0 || !/Success parsing/.test(validOut)) {
    console.error(validOut.split(/\r?\n/).filter(Boolean).slice(-6).join('\n'));
    process.exit(1);
  }
  console.log('manifest validates');

  // Blender ships only remote repos, so a local one is created on first use
  const repo = 'pixelfoundry_local';
  const repos = `${spawnSync(blender, ['--command', 'extension', 'repo-list'], { encoding: 'utf8' }).stdout || ''}`;
  if (!repos.includes(`${repo}:`)) {
    spawnSync(blender, ['--command', 'extension', 'repo-add', repo, '--name', 'PixelFoundry local'], { encoding: 'utf8' });
  }
  const install = spawnSync(blender, ['--command', 'extension', 'install-file', '-r', repo, '-e', zipPath], {
    encoding: 'utf8',
  });
  const detail = `${install.stdout || ''}${install.stderr || ''}`
    .split(/\r?\n/)
    .filter((line) => line && !/^Reloading/.test(line));
  if (install.status !== 0) {
    console.error(detail.slice(-6).join('\n'));
    process.exit(install.status || 1);
  }

  const list = spawnSync(blender, ['--command', 'extension', 'list'], { encoding: 'utf8' });
  const listed = `${list.stdout || ''}${list.stderr || ''}`.includes(id);
  console.log(listed ? `installed: ${id} is listed by Blender` : `installed into ${repo}, not listed yet`);
  process.exit(listed ? 0 : 1);
}
