import fs from 'node:fs';
import path from 'node:path';

export function watchFileSignature(file) {
  try {
    const stat = fs.statSync(file);
    return stat.isFile() ? `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}` : null;
  } catch { return null; }
}

function isInside(parent, candidate) {
  const relative = path.relative(parent, candidate);
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

/**
 * Watch a directory tree without relying on fs.watch({ recursive: true }),
 * which is not supported consistently across Node platforms. New subfolders
 * are added to the watch set as soon as their parent emits an event.
 */
export function watchDirectory({ directory, exclude = [], extensions, onChange, onRemove = () => {}, onError = console.error, debounceMs = 400, stableIntervalMs = 200, stableTimeoutMs = 10000, stableConcurrency = 16, directorySyncMs = 50, initialSnapshot = null, processInitial = false, retryBaseMs = 1000, retryLimit = 5 }) {
  const root = path.resolve(directory);
  const excluded = exclude.map((item) => path.resolve(item));
  const extSet = new Set(extensions.map((ext) => String(ext).toLowerCase().replace(/^\./, '')));
  const watchers = new Map();
  const knownFiles = new Map();
  const pending = new Set();
  const removed = new Set();
  const delivered = new Map();
  const retryAttempts = new Map();
  const retryTimers = new Map();
  if (initialSnapshot) {
    for (const [file, stamp] of initialSnapshot) knownFiles.set(path.resolve(file), stamp);
  }
  const stabilityLimit = Math.max(1, Math.floor(Number(stableConcurrency) || 16));
  let timer = null;
  let directorySyncTimer = null;
  let queue = Promise.resolve();
  let stopped = false;
  let syncing = false;
  let initializing = true;

  const isExcluded = (file) => excluded.some((item) => isInside(item, file));

  function statFile(file) {
    try {
      const stat = fs.statSync(file);
      return stat.isFile() ? stat : null;
    } catch { return null; }
  }

  function signature(stat) {
    return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
  }

  async function waitUntilStable(file) {
    const started = Date.now();
    let previous = statFile(file);
    while (!stopped && previous && Date.now() - started < stableTimeoutMs) {
      await new Promise((resolve) => setTimeout(resolve, stableIntervalMs));
      if (stopped) return null;
      const current = statFile(file);
      if (!current) return null;
      if (signature(previous) === signature(current)) return current;
      previous = current;
    }
    if (!stopped && previous) onError(new Error(`file did not stabilize within ${stableTimeoutMs} ms: ${file}`));
    return null;
  }

  function scheduleRetry(file, stamp) {
    const attempts = retryAttempts.get(file) || 0;
    if (attempts >= retryLimit || stopped) return;
    retryAttempts.set(file, attempts + 1);
    const retryTimer = setTimeout(() => {
      retryTimers.delete(file);
      if (stopped) return;
      const current = statFile(file);
      if (!current || signature(current) !== stamp) {
        retryAttempts.delete(file);
        return;
      }
      pending.add(file);
      scheduleFlush();
    }, retryBaseMs * (2 ** attempts));
    retryTimers.set(file, retryTimer);
  }

  function flush() {
    const files = [...pending].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
    const deleted = [...removed].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
    pending.clear();
    removed.clear();
    if ((!files.length && !deleted.length) || stopped) return;
    queue = queue.then(async () => {
      for (const file of deleted) {
        if (!stopped && !statFile(file)) {
          await onRemove(file);
          delivered.delete(file);
          retryAttempts.delete(file);
          const retryTimer = retryTimers.get(file);
          if (retryTimer) clearTimeout(retryTimer);
          retryTimers.delete(file);
        }
      }
      const ready = [];
      for (let offset = 0; offset < files.length; offset += stabilityLimit) {
        const chunk = files.slice(offset, offset + stabilityLimit);
        const stable = await Promise.all(chunk.map(async (file) => ({ file, stat: await waitUntilStable(file) })));
        for (const { file, stat } of stable) {
          if (!stat) continue;
          const stamp = signature(stat);
          if (delivered.get(file) !== stamp) ready.push({ file, stamp });
        }
      }
      if (!stopped && ready.length) {
        const failed = new Set();
        try {
          const result = await onChange(ready.map(({ file }) => file));
          if (result instanceof Set) {
            for (const file of result) failed.add(path.resolve(file));
          }
        } catch (error) {
          onError(error);
          for (const { file } of ready) failed.add(file);
        }
        for (const { file, stamp } of ready) {
          const current = statFile(file);
          if (!current || signature(current) !== stamp) {
            enqueue(file);
            continue;
          }
          if (failed.has(file)) scheduleRetry(file, stamp);
          else {
            delivered.set(file, stamp);
            retryAttempts.delete(file);
          }
        }
      }
    }).catch(onError);
  }

  function scheduleFlush() {
    clearTimeout(timer);
    timer = setTimeout(flush, debounceMs);
  }

  function enqueue(file) {
    if (!isInside(root, file) || isExcluded(file) || !extSet.has(path.extname(file).slice(1).toLowerCase())) return;
    if (statFile(file)) {
      removed.delete(file);
      pending.add(file);
    } else {
      pending.delete(file);
      removed.add(file);
      retryAttempts.delete(file);
      const retryTimer = retryTimers.get(file);
      if (retryTimer) clearTimeout(retryTimer);
      retryTimers.delete(file);
    }
    scheduleFlush();
  }

  function scheduleDirectorySync() {
    if (stopped) return;
    clearTimeout(directorySyncTimer);
    directorySyncTimer = setTimeout(() => {
      directorySyncTimer = null;
      syncDirectories();
    }, directorySyncMs);
  }

  function syncDirectories() {
    if (stopped || syncing) return;
    syncing = true;
    const found = new Set();
    const currentFiles = new Map();
    const stack = [root];
    while (stack.length) {
      const dir = stack.pop();
      if (isExcluded(dir)) continue;
      found.add(dir);
      let entries;
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
      catch (error) { if (error.code !== 'ENOENT') onError(error); continue; }
      for (const entry of entries) {
        const child = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (!isExcluded(child)) stack.push(child);
        } else if (entry.isFile() && extSet.has(path.extname(entry.name).slice(1).toLowerCase())) {
          const stat = statFile(child);
          if (stat) currentFiles.set(child, signature(stat));
        }
      }
    }

    if (!initializing || initialSnapshot || processInitial) {
      for (const file of knownFiles.keys()) {
        if (!currentFiles.has(file)) enqueue(file);
      }
      for (const [file, stamp] of currentFiles) {
        if (knownFiles.get(file) !== stamp || (initializing && processInitial)) enqueue(file);
      }
    }
    knownFiles.clear();
    for (const [file, stamp] of currentFiles) knownFiles.set(file, stamp);

    for (const [dir, watcher] of watchers) {
      if (!found.has(dir)) {
        watcher.close();
        watchers.delete(dir);
      }
    }
    for (const dir of found) {
      if (watchers.has(dir)) continue;
      try {
        const watcher = fs.watch(dir, (_event, filename) => {
          // Refresh first so newly created subdirectories are watched before
          // their contents arrive. fs.watch may provide no filename on some OSes.
          scheduleDirectorySync();
          if (filename == null) return;
          enqueue(path.resolve(dir, filename.toString()));
        });
        watcher.on('error', onError);
        watchers.set(dir, watcher);
      } catch (error) {
        if (error.code !== 'ENOENT') onError(error);
      }
    }
    syncing = false;
  }

  syncDirectories();
  initializing = false;
  return () => {
    stopped = true;
    clearTimeout(timer);
    clearTimeout(directorySyncTimer);
    for (const retryTimer of retryTimers.values()) clearTimeout(retryTimer);
    retryTimers.clear();
    retryAttempts.clear();
    pending.clear();
    removed.clear();
    for (const watcher of watchers.values()) watcher.close();
    watchers.clear();
  };
}
