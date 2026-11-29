import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { decodePng, encodePng } from './png.mjs';

const project = path.resolve(import.meta.dirname, '..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'pixelmill-watch-sheet-'));
const input = path.join(temp, 'renders');
const output = path.join(temp, 'sprites');
const sheet = path.join(output, 'sheet.png');
const atlas = path.join(output, 'sheet.json');
fs.mkdirSync(path.join(input, 'walk'), { recursive: true });

function plate(rgb) {
  const data = new Uint8ClampedArray(8 * 8 * 4);
  for (let i = 0; i < 64; i++) {
    data.set([...rgb, 255], i * 4);
  }
  return encodePng({ w: 8, h: 8, data });
}

fs.writeFileSync(path.join(input, 'walk', 'frame2.png'), plate([220, 30, 30]));
fs.writeFileSync(path.join(input, 'walk', 'frame10.png'), plate([30, 200, 30]));

const child = spawn(process.execPath, [
  path.join(project, 'cli.mjs'), '--batch', input, '--out-dir', output,
  '--watch', '--watch-delay', '80', '--watch-stable', '60', '--sheet', '2', '--atlas', 'phaser',
  '--size', '8', '--palette', 'pico8', '--dither', 'none', '--json',
], { cwd: project, stdio: ['ignore', 'pipe', 'pipe'] });
let stdout = '';
let stderr = '';
const events = [];
child.stdout.setEncoding('utf8');
child.stderr.setEncoding('utf8');
child.stdout.on('data', (chunk) => {
  stdout += chunk;
  for (const line of stdout.split(/\r?\n/).slice(0, -1)) {
    try { events.push(JSON.parse(line)); } catch {}
  }
  stdout = stdout.split(/\r?\n/).at(-1) || '';
});
child.stderr.on('data', (chunk) => { stderr += chunk; });

async function waitFor(predicate, label, timeout = 10000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const found = events.find(predicate);
    if (found) return found;
    if (child.exitCode !== null) throw new Error(`CLI exited early (${child.exitCode}): ${stderr}`);
    await delay(40);
  }
  throw new Error(`timed out waiting for ${label}; events=${JSON.stringify(events)} stderr=${stderr}`);
}

try {
  const initial = await waitFor((e) => e.event === 'sheet-updated' && e.frames === 2, 'initial two-frame sheet');
  assert.deepEqual(initial.size, [16, 8]);
  assert.ok(fs.existsSync(sheet), 'sheet is written');
  assert.ok(fs.existsSync(atlas), 'atlas is written');
  const initialAtlas = JSON.parse(fs.readFileSync(atlas, 'utf8'));
  assert.equal(Object.keys(initialAtlas.frames).length, 2);
  assert.ok(initialAtlas.frames['walk/frame2'].frame.x < initialAtlas.frames['walk/frame10'].frame.x, 'atlas frame order is natural');
  assert.equal(decodePng(fs.readFileSync(sheet)).w, 16);

  const collisionInput = path.join(input, 'walk', 'frame2.jpg');
  fs.writeFileSync(collisionInput, fs.readFileSync(path.join(input, 'walk', 'frame2.png')));
  await waitFor((e) => e.event === 'sheet-error' && e.error.includes('filename collision'), 'clear collision error');
  assert.ok(fs.existsSync(path.join(output, 'walk', 'frame2.png')), 'a collision does not delete or overwrite the existing frame');
  fs.unlinkSync(collisionInput);
  const recoveredStart = events.length;
  await waitFor((e, i) => i >= recoveredStart && e.event === 'sheet-updated' && e.frames === 2, 'sheet recovery after removing colliding source');

  const outputPath = path.join(output, 'walk', 'frame10.png');
  const initialFrameBytes = fs.readFileSync(outputPath);
  const eventStart = events.length;
  fs.writeFileSync(path.join(input, 'walk', 'frame10.png'), plate([30, 30, 220]));
  await waitFor((e, i) => i >= eventStart && e.event === 'sheet-updated' && e.frames === 2, 'sheet update after a changed frame');
  assert.notDeepEqual(fs.readFileSync(outputPath), initialFrameBytes, 'changed source is re-converted');

  const deleteStart = events.length;
  fs.unlinkSync(path.join(input, 'walk', 'frame2.png'));
  await waitFor((e, i) => i >= deleteStart && e.event === 'sheet-updated' && e.frames === 1, 'one-frame sheet after deletion');
  assert.ok(!fs.existsSync(path.join(output, 'walk', 'frame2.png')), 'deleted frame output is removed');
  assert.equal(Object.keys(JSON.parse(fs.readFileSync(atlas, 'utf8')).frames).length, 1);

  const finalStart = events.length;
  fs.unlinkSync(path.join(input, 'walk', 'frame10.png'));
  await waitFor((e, i) => i >= finalStart && e.event === 'sheet-removed', 'sheet cleanup after the final deletion');
  assert.ok(!fs.existsSync(sheet), 'empty sheet is removed');
  assert.ok(!fs.existsSync(atlas), 'empty atlas is removed');
  assert.ok(!fs.existsSync(path.join(output, 'walk', 'frame10.png')), 'final frame output is removed');
  console.log('watch sheet: initial build, shared pipeline update, atlas order and deletion cleanup verified');
} finally {
  child.kill();
  await Promise.race([new Promise((resolve) => child.once('exit', resolve)), delay(1000)]);
  fs.rmSync(temp, { recursive: true, force: true });
}
