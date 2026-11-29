import assert from 'node:assert/strict';
import { AUTOSAVE_VERSION, createAutosaveStore, normalizeAutosaveRecord } from '../js/autosave.js';

// Minimal IndexedDB-shaped fake: only the calls the store uses, with async
// events in the same order the browser delivers them (request, then commit).
function fakeIndexedDB() {
  const data = new Map();
  const objectStore = {
    put(value, key) { data.set(String(key), structuredClone(value)); },
    delete(key) { data.delete(String(key)); },
    get(key) {
      const request = { result: data.get(String(key)) };
      setTimeout(() => request.onsuccess?.(), 0);
      return request;
    },
  };
  const db = {
    objectStoreNames: { contains: () => true },
    createObjectStore() { throw new Error('the store already exists'); },
    transaction() {
      const tx = { objectStore: () => objectStore };
      setTimeout(() => tx.oncomplete?.(), 4);
      return tx;
    },
  };
  const factory = {
    open() {
      const request = { result: db };
      setTimeout(() => request.onsuccess?.(), 0);
      return request;
    },
  };
  return { factory, data };
}

assert.equal(normalizeAutosaveRecord(null), null);
assert.equal(normalizeAutosaveRecord({ version: 99, savedAt: 1, json: '{}' }), null);
assert.equal(normalizeAutosaveRecord({ version: AUTOSAVE_VERSION, savedAt: 0, json: '{}' }), null);
assert.equal(normalizeAutosaveRecord({ version: AUTOSAVE_VERSION, savedAt: 1, json: '' }), null);
assert.deepEqual(normalizeAutosaveRecord({ version: AUTOSAVE_VERSION, savedAt: 7, json: '{"a":1}' }), {
  version: AUTOSAVE_VERSION, savedAt: 7, json: '{"a":1}',
});

const { factory, data } = fakeIndexedDB();
const store = createAutosaveStore({ factory, dbName: 'test', storeName: 'journal' });
assert.equal(await store.load(), null);

const json = JSON.stringify({ format: 'pixelmill-project', version: 1, frames: [] });
const saved = await store.save(json, 123456);
assert.deepEqual(saved, { version: AUTOSAVE_VERSION, savedAt: 123456, json });
assert.deepEqual(await store.load(), saved);

// The record is keyed, so a second save replaces the previous journal.
await store.save('{"version":2}', 222);
assert.equal((await store.load()).json, '{"version":2}');

// Calls queued together still run in order: the later clear wins.
await Promise.all([store.save('{"queued":1}', 300), store.clear()]);
assert.equal(await store.load(), null);

// A damaged or future record is ignored instead of reaching the parser.
data.set('latest', { version: 99, savedAt: 1, json: '{}' });
assert.equal(await store.load(), null);

// A blocked/failed IndexedDB rejects instead of hanging the caller; the app
// turns this into a one-time "save manually" warning.
const blocked = createAutosaveStore({ factory: { open() { throw new Error('storage blocked'); } } });
await assert.rejects(() => blocked.load(), /storage blocked/);
await assert.rejects(() => blocked.save('{}', 1), /storage blocked/);

console.log('autosave: save/load/clear, keyed replacement and record normalization verified');