// Keeps the app itself on the device so it opens with no connection. Prices are not handled here: see js/store.js.
// VERSION is a fingerprint of the files below. Run "node tools/stamp.mjs" after changing any of them,
// or installed copies will stay on the old version.
const VERSION = '4231da0646f7';
const FILES = [
  'index.html', 'manifest.webmanifest', 'css/app.css', 'fonts/dm-sans.woff2', 'fonts/manrope.woff2', 'js/pulse.js',
  'js/import.js', 'js/statement.js', 'js/accounts.js', 'js/reports.js', 'js/cash.js', 'js/insights.js', 'js/vault.js', 'js/snapshots.js', 'js/encrypted.js', 'js/lock.js', 'js/background.js', 'js/logos.js', 'js/app.js', 'js/theme.js', 'js/store.js', 'js/providers.js', 'js/sync.js', 'js/math.js',
  'js/chart-tools.js', 'js/chart.js', 'js/bars.js', 'js/history.js', 'js/backfill.js', 'js/outlook.js', 'js/outlook-model.js', 'js/holdout.js', 'js/news.js', 'js/attention.js', 'js/archive.js', 'js/events.js', 'js/journal.js', 'js/outcomes.js', 'js/rumor-replay.js', 'js/motion.js', 'js/updates.js', 'js/market.js', 'js/daily.js', 'js/core.js', 'js/dom.js', 'js/sheet.js', 'js/stock.js', 'js/research.js', 'js/research-panel.js', 'js/trades.js', 'js/lots.js', 'js/corporate.js', 'js/action-form.js', 'js/currency.js', 'js/lot-picker.js',
  'js/strategies.js','js/leaderboard.js','js/factors.js','js/factor-view.js','js/strategy-signal.js','js/strategy-view.js','js/signals.js','js/screen-results.js', 'js/screener.js', 'js/activity.js', 'js/portfolio.js', 'js/watchlist.js', 'js/forecast.js', 'js/stories.js', 'js/settings.js',
  'js/practice-market.js', 'js/practice-performance.js', 'js/practice-account.js', 'js/practice-chart.js', 'js/practice-engine.js', 'js/practice-feed.js', 'js/practice-replay.js', 'js/practice-library.js', 'js/practice-samples.js', 'js/practice-setup.js', 'js/practice-stats.js', 'js/practice-ticket.js', 'js/practice-view.js', 'js/practice.js',
  'css/practice-market.css', 'css/practice.css', 'css/practice-chart.css', 'css/practice-stats.css',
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
  // A rejected Promise.all does not cancel the rest of the fetches. Release
  // their connections before the next update attempt starts.
  const controller=new AbortController();
  try {
    await Promise.all(FILES.map(async file => {
      const response = await fetch(`${file}?v=${VERSION}`, {cache: 'reload',signal:controller.signal});
      if (!response.ok) throw new Error(`${file}: ${response.status}`);
      await cache.put(file, response);
      if (!controller.signal.aborted) await report();
    }));
  } catch(error) {
    controller.abort();
    throw error;
  }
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
  const {journal,made,journalCurrent,journalMade}=await response.json();
  if (journalCurrent===false) return;
  const through=Date.parse(journalMade ?? made);
  if (!Array.isArray(journal) || !(through>since) || through>Date.now()+60000 || through<Date.now()-86400000) return;
  const recent=t=>Number.isFinite(t) && t>since && t<=through;
  let leads=0, updates=0;
  for (const r of journal) {
    if (typeof r?.symbol!=='string' || !/^[A-Z]{1,5}(?:\.[A-Z])?$/.test(r.symbol) ||
        !Number.isFinite(r.seen) || r.seen<=0 || r.seen>through) continue;
    if (recent(r.update) && r.update>=r.seen) updates++;
    else if (recent(r.seen) && !r.done && r.update==null) leads++;
  }
  if (Number(await (await cache.match(url))?.text())!==since ||
      !(await self.registration.periodicSync.getTags()).includes(JOURNAL)) return;
  if (leads || updates) await self.registration.showNotification('Portfolio',{
    tag:JOURNAL,body:leads+' open rumor '+(leads===1?'entry':'entries')+' · '+updates+' possible follow-up'+(updates===1?'':'s')+' since the last check. '+
      (through<Date.now()-90*60000?'Feed delayed. ':'')+'Verify sources before acting.'});
  if (Number(await (await cache.match(url))?.text())===since)
    await cache.put(url,new Response(String(through)));
}
const checking=new Map();
function checkOnce(tag,run) {
  if (!checking.has(tag)) checking.set(tag,run().finally(()=>checking.delete(tag)));
  return checking.get(tag);
}
self.addEventListener('periodicsync',event=>{
  if (event.tag===JOURNAL) event.waitUntil(checkOnce(JOURNAL,checkJournal));
});
self.addEventListener('notificationclick',event=>{
  if (event.notification.tag!==JOURNAL) return;
  event.notification.close();
  event.waitUntil(self.clients.openWindow(self.registration.scope+'#screener-rumors'));
});

const CLOSE=/^pf-close-(main|[0-9a-f-]{36})$/;
async function checkClose(tag) {
  if (Notification.permission!=='granted' || self.registration.scope!=='https://azayfman.github.io/portfolio/') return;
  const cache=await caches.open('pf-close-notices'), url=new URL(tag,self.registration.scope).href;
  const text=await (await cache.match(url))?.text();
  if (!text) return;
  const entry=JSON.parse(text), {symbol,side,price,since}=entry;
  if (entry.finished || !/^[A-Z0-9][A-Z0-9.-]{0,11}$/.test(symbol) || !['above','below'].includes(side) ||
      !Number.isFinite(price) || !(price>0) || !Number.isSafeInteger(since) || since<=0) return;
  const response=await fetch('https://raw.githubusercontent.com/azayfman/portfolio/market-data/s/'+symbol+'.json',
    {cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer'});
  if (!response.ok) return;
  const {p,d,x=[]}=await response.json();
  if (!Array.isArray(p) || !Array.isArray(d) || !Array.isArray(x) || !d.length ||
      d.length!==p.length || !d.every((v,i)=>Number.isSafeInteger(v) && (i?v>0:v>=-100000))) return;
  let day=d.reduce((a,b)=>a+b,0)*86400000, close=p.at(-1);
  // Allow for a full trading day even at the winter US closing time.
  if (day<=since || day+21*3600000>Date.now() || day<Date.now()-7*86400000 || !Number.isFinite(close) || close<=0) return;
  if (!x.every((row,i)=>Array.isArray(row) && Number.isSafeInteger(row[0]) &&
      row[0]*86400000<=day && (!i || x[i-1][0]<row[0]) && Number.isFinite(row[1]) && row[1]>0)) return;
  const split=x.some(row=>row[0]*86400000>since);
  // A browser can sleep through several closes. Find the first crossing,
  // keeping the split guard ahead of every comparison on adjusted prices.
  if (!split) {
    let session=0, hit=false;
    for (let i=0;i<d.length;i++) {
      session+=d[i]*86400000;
      if (session<=since || session<Date.now()-7*86400000) continue;
      if (!Number.isFinite(p[i]) || p[i]<=0) return;
      if (side==='above'?p[i]>=price:p[i]<=price) {
        day=session;
        close=p[i];
        hit=true;
        break;
      }
    }
    if (!hit) return;
  }
  if (await (await cache.match(url))?.text()!==text || !(await self.registration.periodicSync.getTags()).includes(tag)) return;
  await self.registration.showNotification('Portfolio',{tag,body:split?
    'A reported split stopped a closing alert. Review the new price basis.':
    'A published close reached your alert. Open the watchlist to verify the latest price.'});
  if (await (await cache.match(url))?.text()===text)
    await cache.put(url,new Response(JSON.stringify({...entry,finished:true,day,close,split})));
}
self.addEventListener('periodicsync',event=>{
  if (CLOSE.test(event.tag)) event.waitUntil(checkOnce(event.tag,()=>checkClose(event.tag)));
});
self.addEventListener('notificationclick',event=>{
  const tag=event.notification.tag;
  if (!CLOSE.test(tag)) return;
  event.notification.close();
  const id=tag.slice('pf-close-'.length);
  event.waitUntil(self.clients.openWindow(self.registration.scope+(id==='main'?'':'?portfolio='+id)));
});
