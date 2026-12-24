// Keeps the app itself on the device so it opens with no connection. Prices are not handled here: see js/store.js.
// VERSION is a fingerprint of the files below. Run "node tools/stamp.mjs" after changing any of them,
// or installed copies will stay on the old version.
const VERSION = 'd86a8bfca0ad';
const FILES = [
  'index.html', 'manifest.webmanifest', 'css/app.css',
  'js/app.js', 'js/store.js', 'js/providers.js', 'js/sync.js', 'js/math.js',
  'js/chart.js', 'js/backfill.js', 'js/outlook.js', 'js/outlook-model.js', 'js/news.js', 'js/motion.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
];
// Other apps on this address have caches too, so only ever touch names with this prefix.
const PREFIX = 'pf-app-', CACHE = PREFIX + VERSION;

// All files must arrive or the install fails, and the version already on the device carries on.
self.addEventListener('install', event => event.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  await Promise.all(FILES.map(async file => {
    const response = await fetch(`${file}?v=${VERSION}`, {cache: 'reload'});
    if (!response.ok) throw new Error(`${file}: ${response.status}`);
    await cache.put(file, response);
  }));
  await self.skipWaiting(); // safe: an open page has already loaded every script it uses
})()));

self.addEventListener('activate', event => event.waitUntil((async () => {
  for (const name of await caches.keys()) if (name.startsWith(PREFIX) && name !== CACHE) await caches.delete(name);
  await self.clients.claim();
})()));

self.addEventListener('fetch', event => {
  const {request} = event, url = new URL(request.url);
  if (request.method !== 'GET' || !url.href.startsWith(self.registration.scope)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const saved = await cache.match(request.mode === 'navigate' ? 'index.html' : request, {ignoreSearch: true});
    return saved ?? fetch(request);
  })());
});
