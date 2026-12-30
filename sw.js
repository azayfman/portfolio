// Keeps the app itself on the device so it opens with no connection. Prices are not handled here: see js/store.js.
// VERSION is a fingerprint of the files below. Run "node tools/stamp.mjs" after changing any of them,
// or installed copies will stay on the old version.
const VERSION = '09365c7e6e31';
const FILES = [
  'index.html', 'manifest.webmanifest', 'css/app.css', 'fonts/dm-sans.woff2', 'js/pulse.js',
  'js/import.js', 'js/statement.js', 'js/accounts.js', 'js/reports.js', 'js/cash.js', 'js/insights.js', 'js/vault.js', 'js/lock.js', 'js/background.js', 'js/logos.js', 'js/app.js', 'js/theme.js', 'js/store.js', 'js/providers.js', 'js/sync.js', 'js/math.js',
  'js/chart-tools.js', 'js/chart.js', 'js/bars.js', 'js/history.js', 'js/backfill.js', 'js/outlook.js', 'js/outlook-model.js', 'js/holdout.js', 'js/news.js', 'js/attention.js', 'js/archive.js', 'js/events.js', 'js/journal.js', 'js/outcomes.js', 'js/rumor-replay.js', 'js/motion.js', 'js/updates.js', 'js/market.js', 'js/daily.js', 'js/core.js', 'js/sheet.js', 'js/stock.js', 'js/trades.js', 'js/lots.js', 'js/corporate.js', 'js/action-form.js', 'js/currency.js', 'js/lot-picker.js',
  'js/signals.js','js/screen-results.js', 'js/screener.js', 'js/activity.js', 'js/portfolio.js', 'js/watchlist.js', 'js/forecast.js', 'js/stories.js', 'js/settings.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
];
// Other apps on this address have caches too, so only ever touch names with this prefix.
const PREFIX = 'pf-app-', CACHE = PREFIX + VERSION;

// All files must arrive or the install fails, and the version already on the device carries on.
self.addEventListener('install', event => event.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  let done = 0;
  // Tells open copies of this app how far along the download is. Other apps on this address are left out.
  const report = async () => {
    const loaded = ++done / FILES.length;
    for (const page of await self.clients.matchAll({includeUncontrolled: true})) if (page.url.startsWith(self.registration.scope)) page.postMessage({loaded});
  };
  await Promise.all(FILES.map(async file => {
    const response = await fetch(`${file}?v=${VERSION}`, {cache: 'reload'});
    if (!response.ok) throw new Error(`${file}: ${response.status}`);
    await cache.put(file, response);
    await report();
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

// Only public journal metadata and a local watermark. Periodic sync is
// optional and browser-scheduled, including when the installed app is closed.
const JOURNAL='pf-public-journal';
async function checkJournal() {
  if (Notification.permission!=='granted') return;
  const cache=await caches.open('pf-journal-notices');
  const url=new URL('journal-notice',self.registration.scope).href;
  const since=Number(await (await cache.match(url))?.text());
  if (!(since>0)) return;
  const scope=new URL(self.registration.scope);
  if (scope.hostname!=='azayfman.github.io' || scope.pathname!=='/portfolio/') return;
  const response=await fetch('https://raw.githubusercontent.com/azayfman/portfolio/news-data/latest.json',
    {credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer'});
  if (!response.ok) return;
  const {journal,made}=await response.json(), through=Date.parse(made);
  if (!Array.isArray(journal) || !(through>since) || through>Date.now()+60000 || through<Date.now()-86400000) return;
  const recent=t=>Number.isFinite(t) && t>since && t<=through;
  const reports=journal.some(r=>typeof r?.symbol==='string' && (recent(r.seen) || recent(r.update)));
  if (Number(await (await cache.match(url))?.text())!==since ||
      !(await self.registration.periodicSync.getTags()).includes(JOURNAL)) return;
  if (reports) await self.registration.showNotification('Portfolio',{
    tag:JOURNAL,body:'The public rumor journal has a new report or follow-up. Check the source before relying on it.'});
  await cache.put(url,new Response(String(through)));
}
self.addEventListener('periodicsync',event=>{
  if (event.tag===JOURNAL) event.waitUntil(checkJournal());
});
self.addEventListener('notificationclick',event=>{
  if (event.notification.tag!==JOURNAL) return;
  event.notification.close();
  event.waitUntil(self.clients.openWindow(self.registration.scope+'#screener-rumors'));
});
