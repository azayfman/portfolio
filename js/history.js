// Load full ranges only for a chart being opened. Keep them separate from
// the small localStorage budget for holdings, notes and offline closes.
import {readBars} from './bars.js';
import {dailyURL} from './daily.js';
import {getJSON} from './providers.js';
const memory = new Map();
export function loadRanges(symbol, redraw) {
  let state = memory.get(symbol);
  if (state && (state.pending || Date.now() < state.check)) return state.points;
  if (!state) {
    state = {};
    memory.set(symbol, state);
    if (memory.size > 20) memory.delete(memory.keys().next().value);
  }
  state.pending = true;
  const url = dailyURL(location) + 's/' + encodeURIComponent(symbol) + '.bars.json';
  async function update() {
    try {
      if (!state.points && globalThis.caches) {
        try {
          const saved = await caches.match(url, {cacheName: 'pf-bars-v1'});
          if (saved) { state.points = readBars(await saved.json()); redraw(); }
        } catch {}
      }
      if (navigator.onLine === false) return;
      const raw = await getJSON(url), points = readBars(raw);
      if (state.points && points.at(-1)[0] < state.points.at(-1)[0]) return;
      state.points = points;
      state.check = Date.now() + 3_600_000;
      redraw();
      const cache = await caches.open('pf-bars-v1');
      await cache.put(url, new Response(JSON.stringify(raw)));
      const files = await cache.keys();
      // Bound the disk footprint too. This cache contains only detailed ranges.
      for (const file of files.slice(0, Math.max(0, files.length - 50))) await cache.delete(file);
    } catch {} // ordinary close charts still work with a missing or stale file
    finally {
      state.pending = false;
      state.check = Math.max(state.check || 0, Date.now() + 60_000);
    }
  }
  update();
  return state.points;
}
