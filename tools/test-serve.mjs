// The dev server: bad escapes answer 400 instead of crashing it, and nothing
// outside the project folder is served, sibling folders included.
//
//   node tools/test-serve.mjs
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');
const server = spawn(process.execPath, [path.join(root, 'scripts', 'serve.mjs')], {
  env: { ...process.env, PORT: '0', HOST: '127.0.0.1' },
  stdio: ['ignore', 'pipe', 'pipe'],
});

const port = await new Promise((resolve, reject) => {
  let out = '';
  const timer = setTimeout(() => reject(new Error('server did not start')), 5000);
  server.stdout.on('data', (chunk) => {
    out += chunk;
    const m = /:(\d+)/.exec(out);
    if (m) { clearTimeout(timer); resolve(Number(m[1])); }
  });
  server.on('exit', (code) => reject(new Error(`server exited (${code})`)));
});

// raw paths: http.request sends them as written, without resolving `..`
const get = (p) => new Promise((resolve, reject) => {
  http.get({ host: '127.0.0.1', port, path: p }, (res) => { res.resume(); resolve(res.statusCode); }).on('error', reject);
});

const failures = [];
const expect = async (p, status) => {
  const got = await get(p).catch((error) => `error ${error.code || error.message}`);
  if (got !== status) failures.push(`${p}: ${got}, expected ${status}`);
};

try {
  await expect('/', 200);
  await expect('/%E0%A4%A', 400);
  await expect('/', 200);                                          // still alive
  await expect(`/../${path.basename(root)}-sibling/secret.txt`, 403);
  await expect('/..%2f..%2fwindows%2fwin.ini', 403);
  await expect('/does-not-exist.png', 404);
} finally {
  server.kill();
}

if (failures.length) {
  console.error(`serve: ${failures.length} failure(s)`);
  for (const line of failures) console.error('  ' + line);
  process.exit(1);
}
console.log('serve: 400 on bad escapes, 403 outside the project, still serving');
