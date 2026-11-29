// Runs test/addon-gui-path.py inside Blender, wherever Blender is.
//
//   npm run test:addon
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { findBlender } from '../addon/find-blender.mjs';

const root = path.resolve(import.meta.dirname, '..');
const blender = findBlender();
if (!blender) {
  console.error('blender not found: set BLENDER=/path/to/blender or put it on PATH');
  process.exit(4);
}

const run = spawnSync(blender, ['-b', '-noaudio', '-P', path.join(root, 'test', 'addon-gui-path.py')], {
  cwd: root,
  encoding: 'utf8',
});

const lines = `${run.stdout || ''}${run.stderr || ''}`.split(/\r?\n/);
for (const line of lines) {
  if (/^(PASS|FAIL|addon gui path|Traceback|.*Error:)/.test(line.trim())) console.log(line.trim());
}
const failed = lines.some((line) => line.startsWith('FAIL')) || run.status !== 0;
process.exit(failed ? 1 : 0);
