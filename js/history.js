// Load full ranges only for a chart being opened. Keep them separate from
// the small localStorage budget for holdings, notes and offline closes.
import {readBars} from './bars.js';
import {marketDay} from './market.js';
import {dailyURL, join} from './daily.js';
import {getJSON} from './providers.js';
const memory = new Map();
export function loadRanges(symbol, redraw) {
  let state = memory.get(symbol);
  if (state?.pending) { state.redraw = redraw; return state.points; }
  if (state && Date.now() < state.check) return state.points;
  if (!state) {
    state = {};
    memory.set(symbol, state);
    if (memory.size > 20) memory.delete(memory.keys().next().value);
  }
  state.pending = true;
  state.redraw = redraw;
  const url = dailyURL(location) + 's/' + encodeURIComponent(symbol) + '.bars.json';
  async function update() {
    try {
      if (!state.points && globalThis.caches) {
        try {
          const saved = await caches.match(url, {cacheName: 'pf-bars-v1'});
          if (saved) { state.points = readBars(await saved.json()); state.redraw?.(); }
        } catch {}
      }
      if (navigator.onLine === false) return;
      const raw = await getJSON(url), points = readBars(raw);
      if (state.points && points.at(-1)[0] < state.points.at(-1)[0]) return;
      state.points = points;
      state.check = Date.now() + 3_600_000;
      state.redraw?.();
      const cache = await caches.open('pf-bars-v1');
      await cache.put(url, new Response(JSON.stringify(raw)));
      const files = await cache.keys();
      // Bound the disk footprint too. This cache contains only detailed ranges.
      for (const file of files.slice(0, Math.max(0, files.length - 50))) await cache.delete(file);
    } catch {} // ordinary close charts still work with a missing or stale file
    finally {
      state.pending = false;
      state.redraw = null;
      state.check = Math.max(state.check || 0, Date.now() + 60_000);
    }
  }
  update();
  return state.points;
}

// Accept partial intraday refreshes within one New York trading date or
// rolling crypto day. A stale/empty response must not erase a usable chart.
export function updateIntraday(type, saved, incoming, now = Date.now()) {
  const last = incoming?.at(-1)?.[0];
  if (!Number.isFinite(last) || last > now + 60000 || last < (saved?.at(-1)?.[0] ?? 0) ||
      incoming.some(([t,p],i) => !(p > 0) || !Number.isFinite(p) || !Number.isFinite(t) || t <= 0 ||
        (i && t <= incoming[i-1][0]))) throw Error('Invalid intraday prices');
  const points = join(saved ?? [],incoming);
  if (type === 'crypto') return points.filter(([t]) => t > now - 86400000);
  const day = marketDay(last);
  return points.filter(([t]) => marketDay(t) === day);
}

// Do not evict an in-flight request and lose its redraw callback.
export function trimIntraday(cache,active,limit=32) {
  for (const [key,value] of cache) {
    if (cache.size<=limit) break;
    if (key!==active && !value.loading) cache.delete(key);
  }
}
