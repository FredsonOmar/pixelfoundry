#!/usr/bin/env node
// Thin launcher: run Blender with the PixelFoundry add-on and return only the
// report line, so an agent or a build step gets clean JSON on stdout.
//
//   node addon/pixelfoundry.mjs --model fox.glb --views 8 --size 96 --json
//
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findBlender } from './find-blender.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const addon = path.join(here, 'pixelfoundry_addon.py');
const argv = process.argv.slice(2);

const blender = findBlender();
if (!blender) {
  if (argv.includes('--json')) {
    console.log(JSON.stringify({ ok: false, error: 'Blender not found; set BLENDER=/path/to/blender' }));
  } else {
    console.error('Blender not found; set BLENDER=/path/to/blender');
  }
  process.exit(4);
}

const args = ['-b', '-noaudio', '-P', addon, '--', ...argv];
const child = spawn(blender, args, { stdio: ['ignore', 'pipe', 'pipe'] });
let out = '';
let err = '';
child.stdout.on('data', (chunk) => { out += chunk.toString(); });
child.stderr.on('data', (chunk) => { err += chunk.toString(); });

child.on('close', (code) => {
  const line = out
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith('PIXELMILL_JSON:'))
    .pop();

  if (!line) {
    const detail = (err || out).split(/\r?\n/).filter(Boolean).slice(-6).join('\n');
    if (argv.includes('--json')) {
      console.log(JSON.stringify({ ok: false, error: `Blender produced no report (exit ${code})`, detail }));
    } else {
      console.error(`Blender produced no report (exit ${code})\n${detail}`);
    }
    process.exit(code || 1);
  }

  const json = line.slice('PIXELMILL_JSON:'.length);
  console.log(json);
  try {
    const payload = JSON.parse(json);
    process.exit(payload.ok ? 0 : 1);
  } catch {
    process.exit(code || 1);
  }
});
