/* ============================================================
 * Service Worker — "hoard-everything" runtime cache
 * Philosophy borrowed from open-source archivers:
 *   - hoardy-web  (https://github.com/Own-Data-Privateer/hoardy-web)
 *     -> save a copy of EVERY page/asset the user visits, locally.
 *   - webdown     (https://github.com/webdown/webdown)
 *     -> portable offline snapshot of pages as static assets.
 *   - ArchiveBox  (https://github.com/ArchiveBox/ArchiveBox)
 *     -> "archive everything, forever"; here implemented as a
 *        browser-local archive (Cache Storage API) instead of a
 *        server-side archive, since this site is fully static.
 * No server required. Everything the user opens gets stored in
 * THEIR browser — the site (and every visited link) keeps
 * working offline afterwards.
 * ========================================================== */

const VERSION  = 'v1.1.0';
const SHELL    = 'app-shell-' + VERSION;   // pre-cached site files
const HOARD    = 'hoard-' + VERSION;       // user-visited pages/assets (CacheFirst, archive-style)

/* Files that make up the app shell (must exist in the deployed folder) */
const PRECACHE = [
  './',
  './index.html',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
  './offline.html',
  './icons/icon-maskable-192.png',
  './icons/icon-maskable-512.png',
  './icons/favicon-64.png',
  './AkbarPutra37_Favicon.png',
  './back_to_top_button1.png'
];

/* ---------- install: pre-cache the app shell ---------- */
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL).then((cache) =>
      // addAll fails the install if ANY file is missing, so cache individually
      Promise.allSettled(PRECACHE.map((url) => cache.add(url)))
    ).then(() => self.skipWaiting())
  );
});

/* ---------- activate: drop old hoards ---------- */
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => ![SHELL, HOARD].includes(k)).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

/* ---------- fetch: hoard everything the user visits ---------- */
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;               // archivers store GETs only
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) {
    // Cross-origin (the external study links): archive them CacheFirst so
    // previously visited resources stay available offline. "no-cors" opaque
    // responses are storable, just not readable — same trade-off hoardy-web makes.
    if (request.destination === 'document' || request.destination === '') {
      event.respondWith(hoardFirst(request));
    }
    return;
  }

  // Same-origin navigations: try network, fall back to cached app shell (offline).
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((res) => { stash(HOARD, request, res.clone()); return res; })
        .catch(() => caches.match(request, { ignoreSearch: true })
          .then((r) => r || caches.match('./index.html'))
          .then((r) => r || caches.match('./offline.html')))
    );
    return;
  }

  // Same-origin assets: hoard-first, network fallback.
  event.respondWith(hoardFirst(request));
});

/* CacheFirst strategy — the core "save everything in the user's browser" behaviour */
async function hoardFirst(request) {
  const cached = await caches.match(request, { ignoreSearch: true });
  if (cached) return cached;
  try {
    const res = await fetch(request);
    if (res && (res.ok || res.type === 'opaque')) await stash(HOARD, request, res.clone());
    return res;
  } catch (err) {
    return cached || Response.error();
  }
}

async function stash(cacheName, request, response) {
  const cache = await caches.open(cacheName);
  await cache.put(request, response);
  await trim(cacheName, 500);   // safety cap, ArchiveBox-style "keep everything" within reason
}

/* FIFO eviction once the hoard grows past the cap */
async function trim(cacheName, maxItems) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  if (keys.length <= maxItems) return;
  for (let i = 0; i < keys.length - maxItems; i++) await cache.delete(keys[i]);
}

/* ---------- message API: manual "Hoard this page" / cache status ---------- */
self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
  if (event.data && event.data.type === 'CACHE_URLS') {
    event.waitUntil(
      caches.open(HOARD).then((c) => Promise.allSettled(event.data.urls.map((u) => c.add(u))))
    );
  }
});
