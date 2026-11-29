import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { watchDirectory, watchFileSignature } from './watch.mjs';
import { writeFileAtomicSync } from './atomic-file.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pixelmill-watch-'));
const output = path.join(root, 'pixelmill');
const batches = [];
const removals = [];
let stop;
try {
  fs.mkdirSync(path.join(root, 'source'), { recursive: true });
  fs.mkdirSync(output);
  stop = watchDirectory({
    directory: root,
    exclude: [output],
    extensions: ['png'],
    debounceMs: 60,
    stableIntervalMs: 80,
    stableTimeoutMs: 2000,
    onChange: (files) => batches.push(files.map((file) => path.relative(root, file).replaceAll('\\', '/'))),
    onRemove: (file) => removals.push(path.relative(root, file).replaceAll('\\', '/')),
  });

  fs.writeFileSync(path.join(root, 'source', 'frame10.png'), 'one');
  fs.writeFileSync(path.join(root, 'source', 'frame2.png'), 'first-half');
  await delay(100);
  assert.equal(batches.length, 0, 'a file is not processed while the writer is still updating it');
  fs.appendFileSync(path.join(root, 'source', 'frame2.png'), '-second-half');
  await delay(450);
  assert.equal(batches.length, 1, 'rapid file changes are debounced into one callback');
  assert.deepEqual(batches[0], ['source/frame2.png', 'source/frame10.png'], 'batch order is natural and stable');

  fs.mkdirSync(path.join(root, 'nested'), { recursive: true });
  await delay(60);
  fs.writeFileSync(path.join(root, 'nested', 'new.png'), 'three');
  fs.writeFileSync(path.join(output, 'generated.png'), 'ignored');
  await delay(450);
  assert.equal(batches.length, 2, 'new subdirectories are watched and output is ignored');
  assert.deepEqual(batches[1], ['nested/new.png']);

  fs.unlinkSync(path.join(root, 'nested', 'new.png'));
  await delay(160);
  assert.deepEqual(removals, ['nested/new.png'], 'source deletion is reported once');
  fs.writeFileSync(path.join(root, 'nested', 'new.png'), 'recreated');
  await delay(250);
  assert.deepEqual(batches[2], ['nested/new.png'], 'a deleted and recreated file is converted again');

  const vanished = path.join(root, 'vanished');
  fs.mkdirSync(vanished);
  fs.writeFileSync(path.join(vanished, 'frame.png'), 'temporary');
  for (let i = 0; i < 20 && batches.length < 4; i++) await delay(50);
  assert.deepEqual(batches[3], ['vanished/frame.png'], 'new folder contents are discovered');
  fs.rmSync(vanished, { recursive: true, force: true });
  for (let i = 0; i < 20 && removals.length < 2; i++) await delay(50);
  assert.deepEqual(removals[1], 'vanished/frame.png', 'removing a whole folder reports its contained images');

  const published = path.join(output, 'atomic.png');
  writeFileAtomicSync(published, Buffer.from('complete output'));
  assert.equal(fs.readFileSync(published, 'utf8'), 'complete output', 'atomic writer publishes full bytes');
  assert.deepEqual(fs.readdirSync(output).sort(), ['atomic.png', 'generated.png'], 'atomic writer leaves no temporary files');

  stop();
  stop = null;
  fs.writeFileSync(path.join(root, 'nested', 'after-stop.png'), 'four');
  await delay(250);
  assert.equal(batches.length, 4, 'stop closes all watchers');
  assert.deepEqual(removals, ['nested/new.png', 'vanished/frame.png'], 'stop closes removal handling too');

  const limitedRoot = path.join(root, 'limited');
  fs.mkdirSync(limitedRoot);
  const limitedBatches = [];
  const limitedStop = watchDirectory({
    directory: limitedRoot,
    extensions: ['png'],
    debounceMs: 40,
    stableIntervalMs: 100,
    stableTimeoutMs: 2000,
    stableConcurrency: 2,
    onChange: (files) => limitedBatches.push(...files.map((file) => path.basename(file))),
  });
  const started = Date.now();
  for (let i = 0; i < 8; i++) fs.writeFileSync(path.join(limitedRoot, `frame${i}.png`), 'frame');
  for (let i = 0; i < 40 && limitedBatches.length < 8; i++) await delay(50);
  const elapsed = Date.now() - started;
  assert.deepEqual(limitedBatches, Array.from({ length: 8 }, (_, i) => `frame${i}.png`), 'limited stability queue preserves all files in order');
  assert.ok(elapsed >= 250, `two stability workers process eight files in bounded waves (${elapsed} ms)`);
  limitedStop();

  const reconcileRoot = path.join(root, 'reconcile');
  fs.mkdirSync(reconcileRoot);
  const changedFile = path.join(reconcileRoot, 'changed.png');
  const removedFile = path.join(reconcileRoot, 'removed.png');
  fs.writeFileSync(changedFile, 'before conversion');
  fs.writeFileSync(removedFile, 'will disappear');
  const snapshot = new Map([[changedFile, watchFileSignature(changedFile)], [removedFile, watchFileSignature(removedFile)]]);
  fs.writeFileSync(changedFile, 'changed during initial batch conversion');
  fs.unlinkSync(removedFile);
  const reconcileBatches = [];
  const reconcileRemovals = [];
  const reconcileStop = watchDirectory({
    directory: reconcileRoot,
    extensions: ['png'],
    initialSnapshot: snapshot,
    debounceMs: 40,
    stableIntervalMs: 40,
    onChange: (files) => reconcileBatches.push(...files.map((file) => path.basename(file))),
    onRemove: (file) => reconcileRemovals.push(path.basename(file)),
  });
  for (let i = 0; i < 30 && (!reconcileBatches.length || !reconcileRemovals.length); i++) await delay(40);
  assert.deepEqual(reconcileBatches, ['changed.png'], 'snapshot reconciliation catches changes during initial processing');
  assert.deepEqual(reconcileRemovals, ['removed.png'], 'snapshot reconciliation catches deletions before watch registration');
  reconcileStop();

  const raceRoot = path.join(root, 'conversion-race');
  fs.mkdirSync(raceRoot);
  const raceFile = path.join(raceRoot, 'frame.png');
  const raceContents = [];
  let raceStop;
  raceStop = watchDirectory({
    directory: raceRoot,
    extensions: ['png'],
    debounceMs: 30,
    stableIntervalMs: 30,
    onChange: (files) => {
      raceContents.push(fs.readFileSync(files[0], 'utf8'));
      if (raceContents.length === 1) writeFileAtomicSync(raceFile, Buffer.from('replaced during conversion'));
    },
  });
  fs.writeFileSync(raceFile, 'first complete render');
  for (let i = 0; i < 40 && raceContents.length < 2; i++) await delay(30);
  assert.deepEqual(raceContents, ['first complete render', 'replaced during conversion'], 'replacement during callback is automatically requeued');
  raceStop();

  const retryRoot = path.join(root, 'retry');
  fs.mkdirSync(retryRoot);
  const retryFile = path.join(retryRoot, 'frame.png');
  let retryCalls = 0;
  const retryStop = watchDirectory({
    directory: retryRoot,
    extensions: ['png'],
    debounceMs: 20,
    stableIntervalMs: 20,
    retryBaseMs: 20,
    retryLimit: 2,
    onChange: () => ++retryCalls === 1 ? new Set([retryFile]) : new Set(),
  });
  fs.writeFileSync(retryFile, 'valid render');
  for (let i = 0; i < 40 && retryCalls < 2; i++) await delay(20);
  await delay(80);
  assert.equal(retryCalls, 2, 'failed conversions retry with the same signature and stop after success');
  retryStop();

  const limitRoot = path.join(root, 'retry-limit');
  fs.mkdirSync(limitRoot);
  const limitFile = path.join(limitRoot, 'bad.png');
  let limitCalls = 0;
  const limitStop = watchDirectory({
    directory: limitRoot,
    extensions: ['png'],
    debounceMs: 20,
    stableIntervalMs: 20,
    retryBaseMs: 10,
    retryLimit: 2,
    onChange: () => { limitCalls++; return new Set([limitFile]); },
  });
  fs.writeFileSync(limitFile, 'permanently invalid');
  for (let i = 0; i < 40 && limitCalls < 3; i++) await delay(20);
  await delay(80);
  assert.equal(limitCalls, 3, 'retry attempts are bounded');
  limitStop();

  console.log('watch: recursive folders, stable writes, debounce, bounded parallelism and retries, post-conversion reconciliation, initial reconciliation, file/folder deletions, atomic output, natural order, exclusion and stop verified');
} finally {
  stop?.();
  fs.rmSync(root, { recursive: true, force: true });
}
