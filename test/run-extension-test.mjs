// Smoke test for the packaged Blender extension: pack, install, enable, render.
//
//   npm run test:extension
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { findBlender } from '../addon/find-blender.mjs';

const root = path.resolve(import.meta.dirname, '..');
const blender = findBlender();
if (!blender) {
  console.error('blender not found: set BLENDER=/path/to/blender');
  process.exit(4);
}

const pack = spawnSync(process.execPath, [path.join(root, 'tools', 'pack-extension.mjs'), '--install'], {
  cwd: root,
  encoding: 'utf8',
});
const packOut = `${pack.stdout || ''}${pack.stderr || ''}`.split(/\r?\n/).filter(Boolean);
console.log(packOut.slice(-2).join('\n'));
if (pack.status !== 0) process.exit(pack.status || 1);

const run = spawnSync(blender, ['-b', '-noaudio', '-P', path.join(root, 'test', 'extension-path.py')], {
  cwd: root,
  encoding: 'utf8',
});
const lines = `${run.stdout || ''}${run.stderr || ''}`.split(/\r?\n/);
for (const line of lines) {
  if (/^(PASS|FAIL|extension path|Traceback|.*Error:)/.test(line.trim())) console.log(line.trim());
}
process.exit(lines.some((line) => line.startsWith('FAIL')) || run.status !== 0 ? 1 : 0);
