import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { encodePng } from './png.mjs';

const project = path.resolve(import.meta.dirname, '..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pixelmill-watch-collision-'));
const input = path.join(temp, 'renders');
const output = path.join(temp, 'sprites');
const sourcePng = path.join(input, 'idle.png');
const sourceJpg = path.join(input, 'idle.jpg');
const outputPng = path.join(output, 'idle.png');
fs.mkdirSync(input, { recursive: true });

function plate(rgb) {
  const data = new Uint8ClampedArray(8 * 8 * 4);
  for (let i = 0; i < 64; i++) data.set([...rgb, 255], i * 4);
  return encodePng({ w: 8, h: 8, data });
}
const completeSource = plate([220, 30, 30]);
fs.writeFileSync(sourcePng, completeSource.subarray(0, completeSource.length - 8));
fs.writeFileSync(path.join(input, 'unrelated.png'), plate([90, 80, 70]));

const child = spawn(process.execPath, [
  path.join(project, 'cli.mjs'), '--batch', input, '--out-dir', output,
  '--watch', '--watch-delay', '60', '--watch-stable', '200', '--size', '8',
  '--palette', 'pico8', '--dither', 'none', '--json',
], { cwd: project, stdio: ['ignore', 'pipe', 'pipe'] });
let stdout = '';
let stderr = '';
const events = [];
child.stdout.setEncoding('utf8');
child.stderr.setEncoding('utf8');
child.stdout.on('data', (chunk) => {
  stdout += chunk;
  const lines = stdout.split(/\r?\n/);
  stdout = lines.pop() || '';
  for (const line of lines) {
    try { events.push(JSON.parse(line)); } catch {}
  }
});
child.stderr.on('data', (chunk) => { stderr += chunk; });

async function waitFor(predicate, label, timeout = 8000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const event = events.find(predicate);
    if (event) return event;
    if (child.exitCode !== null) throw new Error(`CLI exited early (${child.exitCode}): ${stderr}`);
    await delay(30);
  }
  throw new Error(`timed out waiting for ${label}; events=${JSON.stringify(events)} stderr=${stderr}`);
}

try {
  await waitFor((event) => event.event === 'watching', 'watch startup');
  await delay(80);
  assert.equal(events.some((event) => event.event === 'conversion-error'), false, 'partial initial render is not decoded prematurely');
  fs.writeFileSync(sourcePng, completeSource);
  await waitFor((event) => event.event === 'converted', 'initial stable conversion');
  assert.ok(fs.existsSync(outputPng), 'initial stable conversion exists');
  const beforeCollision = fs.readFileSync(outputPng);

  fs.writeFileSync(sourceJpg, plate([30, 200, 30]));
  const collision = await waitFor((event) => event.event === 'collision-error', 'collision report');
  assert.deepEqual(fs.readFileSync(outputPng), beforeCollision, 'collision leaves the existing output untouched');
  assert.deepEqual(collision.files.map((file) => path.basename(file)).sort(), ['idle.jpg', 'idle.png'], 'collision report is scoped to matching basenames');

  const changedAt = events.length;
  fs.writeFileSync(sourcePng, plate([30, 30, 220]));
  await waitFor((event, index) => index >= changedAt && event.event === 'collision-error', 'collision remains guarded during source edits');
  assert.deepEqual(fs.readFileSync(outputPng), beforeCollision, 'conflicting sources are not allowed to overwrite output');

  const removeAt = events.length;
  fs.unlinkSync(sourceJpg);
  await waitFor((event, index) => index >= removeAt && event.event === 'converted', 'remaining source is rebuilt after conflict removal');
  assert.ok(fs.existsSync(outputPng), 'removing one conflicting input does not delete the surviving output');
  assert.notDeepEqual(fs.readFileSync(outputPng), beforeCollision, 'surviving source changes are published after conflict resolution');
  console.log('watch collision: conflicting outputs are protected and surviving source is rebuilt after resolution');
} finally {
  child.kill();
  await Promise.race([new Promise((resolve) => child.once('exit', resolve)), delay(1000)]);
  fs.rmSync(temp, { recursive: true, force: true });
}
