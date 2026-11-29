// Crash-recovery autosave for the browser app. The project JSON is kept in
// IndexedDB, which (unlike localStorage) can hold a full frame batch. The app
// treats this as a journal: save after edits, clear after a manual save/open.

export const AUTOSAVE_VERSION = 1;

const DEFAULT_DB = 'pixelmill-autosave';
const DEFAULT_STORE = 'autosave';
const KEY = 'latest';

function transactionDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Autosave transaction failed.'));
    tx.onabort = () => reject(tx.error || new Error('Autosave transaction was aborted.'));
  });
}

function requestDone(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Autosave request failed.'));
  });
}

/** Keep only well-formed records; a damaged/old entry must never block startup. */
export function normalizeAutosaveRecord(record) {
  if (!record || typeof record !== 'object') return null;
  if (record.version !== AUTOSAVE_VERSION) return null;
  if (!Number.isFinite(record.savedAt) || record.savedAt <= 0) return null;
  if (typeof record.json !== 'string' || record.json.length < 2) return null;
  return { version: AUTOSAVE_VERSION, savedAt: record.savedAt, json: record.json };
}

export function createAutosaveStore({
  factory = globalThis.indexedDB,
  dbName = DEFAULT_DB,
  storeName = DEFAULT_STORE,
  version = 1,
} = {}) {
  let opening = null;
  let queue = Promise.resolve();

  // Keep transactions in call order: a manual save/open must clear the journal
  // after any snapshot that was already being written.
  function serial(task) {
    const result = queue.then(task, task);
    queue = result.catch(() => {});
    return result;
  }

  function open() {
    if (!factory) return Promise.reject(new Error('IndexedDB is not available.'));
    if (!opening) {
      opening = new Promise((resolve, reject) => {
        let request;
        try { request = factory.open(dbName, version); } catch (error) { reject(error); return; }
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(storeName)) db.createObjectStore(storeName);
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error('Could not open the autosave database.'));
        request.onblocked = () => reject(new Error('The autosave database is blocked by another tab.'));
      }).catch((error) => {
        opening = null;
        throw error;
      });
    }
    return opening;
  }

  function save(json, savedAt = Date.now()) {
    return serial(async () => {
      const record = { version: AUTOSAVE_VERSION, savedAt, json: String(json) };
      const db = await open();
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(record, KEY);
      await transactionDone(tx);
      return record;
    });
  }

  function load() {
    return serial(async () => {
      const db = await open();
      const tx = db.transaction(storeName, 'readonly');
      const result = await requestDone(tx.objectStore(storeName).get(KEY));
      await transactionDone(tx);
      return normalizeAutosaveRecord(result);
    });
  }

  function clear() {
    return serial(async () => {
      const db = await open();
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).delete(KEY);
      await transactionDone(tx);
    });
  }

  return { save, load, clear };
}