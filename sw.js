// Service worker: makes repeat visits load fast and lets the game open with a weak connection.
// - The page and its code: network first (so updates show up straight away), cached copy as a fallback.
// - Guns, sounds, icons and pinned CDN libraries / the body-tracking model: cache first (they never change at a given URL).
// Matchmaking (PeerJS) is never cached.
// Bump VERSION whenever a gun model, sound or icon is replaced under the same file name.
const VERSION = 'v1';
const PAGES = `pages-${VERSION}`;
const STATIC = `static-${VERSION}`;
const CDN = /^https:\/\/(cdn\.jsdelivr\.net|storage\.googleapis\.com)\//;
const STATIC_EXT = /\.(glb|mp3|png|webp|jpg|svg|woff2?|task|wasm)$/;

self.addEventListener('install', (e) => { self.skipWaiting(); });
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (![PAGES, STATIC].includes(k)) await caches.delete(k);
    await self.clients.claim();
  })());
});

async function networkFirst(req) {
  const cache = await caches.open(PAGES);
  try {
    const res = await fetch(req);
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(req, { ignoreSearch: req.mode === 'navigate' });
    if (hit) return hit;
    throw err;
  }
}
async function cacheFirst(req) {
  const cache = await caches.open(STATIC);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok || res.type === 'opaque') cache.put(req, res.clone());
  return res;
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === location.origin) {
    if (STATIC_EXT.test(url.pathname)) e.respondWith(cacheFirst(req));
    else e.respondWith(networkFirst(req));
  } else if (CDN.test(req.url)) {
    e.respondWith(cacheFirst(req));
  }
});
