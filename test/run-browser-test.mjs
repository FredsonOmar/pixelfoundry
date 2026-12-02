// Browser checks the Node tests cannot make: WebGL capture colour, the 3D
// sky, PS1 mode and the conversion worker. Starts the dev server and a
// headless Chromium (Chrome or Edge), drives the page over the DevTools
// protocol, and fails on any wrong value or console error.
//
//   npm run test:browser          (BROWSER=/path/to/chrome to choose one)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findBrowser } from './find-browser.mjs';

const root = path.resolve(import.meta.dirname, '..');
const browser = findBrowser();
if (!browser) {
  console.error('no Chromium browser found: set BROWSER=/path/to/chrome');
  process.exit(4);
}
if (typeof WebSocket !== 'function') {
  console.error('this test needs Node 22+ (global WebSocket)');
  process.exit(4);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const children = [];
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pixelfoundry-browser-'));
const cleanup = () => {
  for (const child of children) child.kill();
  try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* the browser may still hold it */ }
};
process.on('exit', cleanup);

async function startServer() {
  const server = spawn(process.execPath, [path.join(root, 'scripts', 'serve.mjs')], {
    env: { ...process.env, PORT: '0', HOST: '127.0.0.1' }, stdio: ['ignore', 'pipe', 'inherit'],
  });
  children.push(server);
  return new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => reject(new Error('server did not start')), 5000);
    server.stdout.on('data', (chunk) => {
      out += chunk;
      const m = /:(\d+)/.exec(out);
      if (m) { clearTimeout(timer); resolve(Number(m[1])); }
    });
  });
}

async function startBrowser() {
  const proc = spawn(browser, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1280,800', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  children.push(proc);
  // Chromium prints the DevTools endpoint on stderr
  const endpoint = await new Promise((resolve, reject) => {
    let err = '';
    const timer = setTimeout(() => reject(new Error('browser did not start')), 15000);
    proc.stderr.on('data', (chunk) => {
      err += chunk;
      const m = /DevTools listening on (ws:\/\/\S+)/.exec(err);
      if (m) { clearTimeout(timer); resolve(m[1]); }
    });
  });
  const port = new URL(endpoint).port;
  for (let i = 0; i < 50; i++) {
    try {
      const page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch { /* not yet */ }
    await sleep(100);
  }
  throw new Error('no page target');
}

async function connect(url) {
  const ws = new WebSocket(url);
  await new Promise((resolve, reject) => { ws.addEventListener('open', resolve); ws.addEventListener('error', reject); });
  let seq = 0;
  const waiting = new Map();
  const logs = [];
  ws.addEventListener('message', (event) => {
    const m = JSON.parse(event.data);
    if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); }
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      logs.push(m.params.args.map((a) => a.value ?? a.description).join(' '));
    }
    if (m.method === 'Runtime.exceptionThrown') logs.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  });
  const send = (method, params = {}) => new Promise((resolve) => { const id = ++seq; waiting.set(id, resolve); ws.send(JSON.stringify({ id, method, params })); });
  const evaluate = async (expression) => {
    const r = (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result;
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result?.value;
  };
  return { ws, send, evaluate, logs };
}

const failures = [];
const check = (ok, message) => { if (!ok) failures.push(message); };

try {
  const port = await startServer();
  const page = await connect(await startBrowser());
  await page.send('Runtime.enable');
  await page.send('Page.enable');
  await page.send('Page.navigate', { url: `http://127.0.0.1:${port}/` });
  for (let i = 0; i < 50 && !(await page.evaluate(`document.readyState === 'complete'`).catch(() => false)); i++) await sleep(100);

  // 1. A capture shows colours as written: the backdrop and an unlit sRGB
  //    texture come back as the same bytes (they used to read back linear).
  const colour = await page.evaluate(`(async () => {
    const THREE = await import('three');
    const { Scene3D } = await import('./js/scene3d.js');
    const host = document.createElement('div'); document.body.append(host);
    const s = new Scene3D(host);
    const tex = new THREE.DataTexture(new Uint8Array([200, 100, 50, 255]), 1, 1, THREE.RGBAFormat);
    tex.colorSpace = THREE.SRGBColorSpace; tex.needsUpdate = true;
    // an unlit material as a glTF KHR_materials_unlit model brings it
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: tex }));
    const g = new THREE.Group(); g.add(quad); s.scene.add(g); s.model = g; s.baseDistance = 3; s.setView(0, 0, 1);
    s.setBackdrop('color', '#808080');
    const img = s.capture(128, 128);
    const at = (x, y) => Array.from(img.data.slice((y * 128 + x) * 4, (y * 128 + x) * 4 + 3));
    // the same quad drawn straight to the canvas by three.js: what it should look like
    s.renderer.setRenderTarget(null);
    s.renderer.setSize(128, 128, false);
    s.renderer.render(s.scene, s.camera);
    const gl = s.renderer.getContext();
    const ref = new Uint8Array(4);
    gl.readPixels(64, 64, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, ref);
    return { backdrop: at(2, 2), quad: at(64, 64), onScreen: Array.from(ref.slice(0, 3)) };
  })()`);
  check(colour.backdrop.every((v) => v === 128), `capture: #808080 backdrop read back as ${colour.backdrop}`);
  // the texel comes back as three.js shows it on screen (tone mapped like the rest)
  check(colour.quad.every((v, c) => Math.abs(v - colour.onScreen[c]) <= 2),
    `capture: a texel read back as ${colour.quad}, three.js shows ${colour.onScreen}`);

  // 2. The sky lights from above: an up-facing white plane is brighter than a
  //    down-facing one in the studio preset (it was the other way round).
  const sky = await page.evaluate(`(async () => {
    const THREE = await import('three');
    const { Scene3D } = await import('./js/scene3d.js');
    const host = document.createElement('div'); document.body.append(host);
    const s = new Scene3D(host);
    s.setLighting('studio');
    for (const l of s.lightRig) l.intensity = 0;
    const mat = () => new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 });
    const up = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.6), mat()); up.rotation.x = -Math.PI / 2; up.position.x = -0.5;
    const down = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.6), mat()); down.rotation.x = Math.PI / 2; down.position.x = 0.5;
    const g = new THREE.Group(); g.add(up, down); s.scene.add(g); s.model = g; s.baseDistance = 3;
    s.setBackdrop('color', '#000000');
    const lum = (img, x, y) => { const o = (y * img.w + x) * 4; return img.data[o] + img.data[o + 1] + img.data[o + 2]; };
    s.setView(0, 60, 1); const above = s.capture(200, 200);
    s.setView(0, -60, 1); const below = s.capture(200, 200);
    return { up: lum(above, 70, 100), down: lum(below, 130, 100) };
  })()`);
  check(sky.up > sky.down * 1.1, `sky: up-facing plane ${sky.up} not brighter than down-facing ${sky.down}`);

  // 3. PS1 mode on the fox: renders at 240 lines, keeps the brightness close
  //    to the normal render, wobbles when the camera moves, and turning it
  //    off restores the normal render exactly.
  const psx = await page.evaluate(`(async () => {
    const { Scene3D } = await import('./js/scene3d.js');
    const host = document.createElement('div'); document.body.append(host);
    const s = new Scene3D(host);
    const buf = await (await fetch('./assets/fox.glb')).arrayBuffer();
    await s.loadFile(new File([buf], 'fox.glb'));
    s.setBackdrop('color', '#000000');
    s.setView(32, 14, 1);
    const mean = (img) => { let t = 0, n = 0; for (let i = 0; i < img.data.length; i += 4) { const l = img.data[i] + img.data[i + 1] + img.data[i + 2]; if (l) { t += l / 3; n++; } } return n ? t / n : 0; };
    const diff = (a, b) => { let n = 0; for (let i = 0; i < a.data.length; i++) if (a.data[i] !== b.data[i]) n++; return n; };
    const off = s.capture(512, 512);
    s.setPsx({ enabled: true, fog: 0, snap: 0, affine: 0 });
    const plain = s.capture(512, 512);
    s.setPsx({ snap: 1 });
    const snapped = s.capture(512, 512);
    s.setPsx({ snap: 0, affine: 1 });
    const warped = s.capture(512, 512);
    s.setPsx({ snap: 1, affine: 1 });
    const on = s.capture(512, 512);
    s.setPsx({ enabled: false });
    const back = s.capture(512, 512);
    return {
      h: on.h, ratio: mean(on) / mean(off),
      snap: diff(plain, snapped), affine: diff(plain, warped), restored: diff(off, back),
    };
  })()`);
  check(psx.h === 240, `ps1: rendered ${psx.h} lines, expected 240`);
  check(psx.ratio > 0.8 && psx.ratio < 1.25, `ps1: brightness ${psx.ratio.toFixed(2)}x the normal render`);
  // each effect, alone, must change the picture at the same camera angle
  check(psx.snap > 200, `ps1: vertex snap changed only ${psx.snap} bytes`);
  check(psx.affine > 0, 'ps1: affine texture mapping changed nothing');
  check(psx.restored === 0, `ps1: turning the mode off left ${psx.restored} bytes different`);

  // 4. The app converts in its worker and keeps it between edits.
  const app = await page.evaluate(`(async () => {
    const W = window.Worker; let made = 0, ended = 0;
    window.Worker = class extends W { constructor(...a) { super(...a); made++; } terminate() { ended++; return super.terminate(); } };
    document.querySelector('#btn-sample').click();
    await new Promise((r) => setTimeout(r, 2500));
    const s = document.querySelector('input[data-setting="palette.count"]');
    for (let i = 0; i < 6; i++) {
      s.value = String(8 + i); s.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((r) => setTimeout(r, 400));
    }
    window.Worker = W;
    return { made, ended, mode: document.body.dataset.convert };
  })()`);
  check(app.mode === 'worker', `app: converting on "${app.mode}", expected the worker`);
  check(app.made === 1 && app.ended === 0, `app: ${app.made} worker(s) made, ${app.ended} terminated over 6 spaced edits`);

  check(page.logs.length === 0, `console errors: ${page.logs.join(' | ')}`);
  page.ws.close();
} catch (error) {
  failures.push(`browser test crashed: ${error.message}`);
}

if (failures.length) {
  console.error(`browser: ${failures.length} failure(s)`);
  for (const line of failures) console.error('  ' + line);
  process.exit(1);
}
console.log(`browser: capture colour, sky direction, PS1 mode and the conversion worker verified (${path.basename(browser)})`);
process.exit(0);
