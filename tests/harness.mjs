// Test harness: serves the game, runs a local PeerJS matchmaking server and
// opens "phones" (Chromium pages) with a fake camera that shows a person.
// Libraries the page normally loads from CDNs are served from node_modules,
// so the tests also run without internet (except the body-tracking model,
// which is fetched once from Google's storage and then cached in tests/.cache).

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { PeerServer } from 'peer';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NM = path.join(ROOT, 'node_modules');
const CACHE = path.join(ROOT, 'tests', '.cache');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.glb': 'model/gltf-binary', '.mp3': 'audio/mpeg', '.webp': 'image/webp', '.wasm': 'application/wasm' };

export async function startServers() {
  const web = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    let file = path.join(ROOT, decodeURIComponent(url.pathname));
    if (!file.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!fs.existsSync(file)) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((ok) => web.listen(0, '127.0.0.1', ok));
  const peerPort = 9000 + Math.floor(Math.random() * 800);
  const peer = await new Promise((ok) => { const s = PeerServer({ port: peerPort, host: '127.0.0.1', path: '/peer' }, () => ok(s)); });
  return {
    url: `http://127.0.0.1:${web.address().port}/`,
    peerPort,
    close() { web.close(); try { peer.close?.(); } catch { /* ignore */ } },
  };
}

let poseModel = null;
async function poseModelBytes(url) {
  if (poseModel) return poseModel;
  const f = path.join(CACHE, 'pose_landmarker_lite.task');
  if (!fs.existsSync(f)) {
    const r = await fetch(url);
    if (!r.ok) throw new Error('Could not download the pose model for the laser tag tests: ' + r.status);
    fs.mkdirSync(CACHE, { recursive: true });
    fs.writeFileSync(f, Buffer.from(await r.arrayBuffer()));
  }
  return (poseModel = fs.readFileSync(f));
}

const peerShim = () => fs.readFileSync(path.join(NM, 'peerjs/dist/peerjs.js'), 'utf8')
  + '\nexport const Peer = window.peerjs.Peer;\nexport default window.peerjs;\n';

/**
 * Routes CDN requests to local files. `expose` appends a line to src/main.js so tests can
 * reach a few internals (the page code itself is not changed for tests).
 */
async function routeAll(ctx, { expose } = {}) {
  await ctx.route('**/*', async (route) => {
    const u = route.request().url();
    const file = (p, type) => route.fulfill({ contentType: type || TYPES[path.extname(p)] || 'text/javascript', body: fs.readFileSync(p) });
    if (u.includes('cdn.jsdelivr.net/npm/three@')) {
      const rest = u.split(/three@[^/]+\//)[1];
      return file(path.join(NM, 'three', rest));
    }
    if (u.includes('tasks-vision@') && u.endsWith('vision_bundle.mjs')) return file(path.join(NM, '@mediapipe/tasks-vision/vision_bundle.mjs'));
    if (u.includes('tasks-vision@') && u.includes('/wasm/')) {
      const n = u.split('/wasm/')[1];
      return file(path.join(NM, '@mediapipe/tasks-vision/wasm', n), n.endsWith('.wasm') ? 'application/wasm' : 'text/javascript');
    }
    if (u.includes('cdn.jsdelivr.net/npm/peerjs@')) return route.fulfill({ contentType: 'text/javascript', body: peerShim() });
    if (u.includes('qrcode-generator@')) return file(path.join(NM, 'qrcode-generator/dist/qrcode.mjs'));
    if (u.includes('pose_landmarker')) return route.fulfill({ contentType: 'application/octet-stream', body: await poseModelBytes(u) });
    if (/fonts\.(googleapis|gstatic)\.com/.test(u)) return route.abort();
    if (expose && new URL(u).pathname.endsWith('/src/main.js')) {
      const src = fs.readFileSync(path.join(ROOT, 'src/main.js'), 'utf8');
      return route.fulfill({ contentType: 'text/javascript', body: src + '\n' + expose });
    }
    return route.continue();
  });
}

let browser = null;
export async function getBrowser() {
  if (!browser) {
    browser = await chromium.launch({
      executablePath: process.env.CHROME_PATH || undefined,
      args: ['--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
    });
  }
  return browser;
}
export async function closeBrowser() { if (browser) await browser.close(); browser = null; }

const PERSON = fs.readFileSync(path.join(ROOT, 'tests/fixtures/person.jpg')).toString('base64');

/**
 * Opens a phone. Options: viewport, camera (fake camera showing a person), expose,
 * storage (localStorage values to start with), serviceWorkers ('allow' | 'block').
 */
export async function newPhone(servers, name, opts = {}) {
  const b = await getBrowser();
  const ctx = await b.newContext({
    viewport: opts.viewport || { width: 844, height: 390 },
    hasTouch: !!opts.touch, isMobile: !!opts.touch,
    serviceWorkers: opts.serviceWorkers || 'block',
  });
  await ctx.addInitScript(({ peerPort, camera, person, storage }) => {
    window.CAMSHOOTER_PEER = { host: '127.0.0.1', port: peerPort, path: '/peer', secure: false };
    try { for (const [k, v] of Object.entries(storage || {})) if (localStorage.getItem(k) == null) localStorage.setItem(k, v); } catch { /* ignore */ }
    if (camera) {
      // A fake back camera: a canvas stream showing a photo of a person.
      const img = new Image();
      img.src = 'data:image/jpeg;base64,' + person;
      navigator.mediaDevices.getUserMedia = async () => {
        await img.decode();
        const c = document.createElement('canvas');
        c.width = 640; c.height = 480;
        const g = c.getContext('2d');
        const draw = () => { g.fillStyle = '#ddd'; g.fillRect(0, 0, 640, 480); g.drawImage(img, 80, 0, 480, 480); };
        draw(); setInterval(draw, 100);
        return c.captureStream(15);
      };
    }
  }, { peerPort: servers.peerPort, camera: opts.camera !== false, person: PERSON, storage: opts.storage });
  await routeAll(ctx, { expose: opts.expose });
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(`${name}: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (/Failed to load resource|ERR_FAILED|GL Driver|GPU stall|WebGL|OpenGL/.test(t)) return;
    page.errors.push(`${name} console: ${t.slice(0, 200)}`);
  });
  page.ctx = ctx;
  return page;
}

export const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
export async function waitFor(fn, timeout = 20000, step = 100) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > timeout) throw new Error('Timed out waiting');
    await sleep(step);
  }
}
