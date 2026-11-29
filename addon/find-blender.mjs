// Where is Blender? One answer for the launcher, the tests and anything else that
// needs to spawn it: $BLENDER first, then PATH, then the default install layout.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export function findBlender() {
  if (process.env.BLENDER) return process.env.BLENDER;
  const names = process.platform === 'win32' ? ['blender.exe', 'blender'] : ['blender'];
  for (const name of names) {
    const probe = spawnSync(process.platform === 'win32' ? 'where' : 'which', [name], { encoding: 'utf8' });
    if (probe.status === 0) {
      const first = probe.stdout.split(/\r?\n/).find(Boolean);
      if (first) return first.trim();
    }
  }
  // default install layout, newest version first
  const root = process.platform === 'win32' ? 'C:\\Program Files\\Blender Foundation' : '/usr/share/blender';
  if (fs.existsSync(root)) {
    const dirs = fs
      .readdirSync(root)
      .filter((name) => name.toLowerCase().startsWith('blender'))
      .sort()
      .reverse();
    for (const dir of dirs) {
      const exe = path.join(root, dir, process.platform === 'win32' ? 'blender.exe' : 'blender');
      if (fs.existsSync(exe)) return exe;
    }
  }
  return null;
}
