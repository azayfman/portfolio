// Collects a year of daily prices for each symbol in the background, so charts are already there when offline.
// It runs after each refresh and does nothing once today's are saved.
const PER_MINUTE = 7; // Twelve Data allows 8 stock requests a minute

import {MARKET} from './store.js';

export function createBackfill({store, getHistory, onChange, now = Date.now}) {
  const skip = new Set(); // symbols with no history to give, until the app restarts
  const today = ms => new Date(ms).toDateString();
  const fill = {problem: null, run, stop, reset};
  let going = null, asked = []; // times of recent stock requests

  function stop() { going?.abort(); going = null; }
  function reset() { stop(); skip.clear(); fill.problem = null; }

  async function run() {
    if (going) return;
    const mine = going = new AbortController(), {chartKey} = store.state;
    const {items} = store.state;
    // The market comes first, because every estimate needs it.
    const markets = Object.values(MARKET).filter(m => items.some(i => i.type === m.type) && !store.find(m.id));
    const due = [...markets, ...items].filter(i => !skip.has(i.id) && today(store.history[i.id]?.fetchedAt ?? 0) !== today(now()));
    const coins = due.filter(i => i.type === 'crypto');
    asked = asked.filter(t => now() - t < 60_000);
    const stocks = chartKey && fill.problem !== 'key' ? due.filter(i => i.type === 'stock').slice(0, PER_MINUTE - asked.length) : [];
    for (const item of [...coins, ...stocks]) {
      if (item.type === 'stock') asked.push(now());
      try {
        const points = await getHistory(item, {chartKey, signal: mine.signal});
        if (going !== mine) return;
        store.saveHistory(item.id, points, now());
        if (item.type === 'stock') fill.problem = null;
      } catch (error) {
        if (going !== mine) return;
        const kind = error?.kind ?? 'network';
        if (kind === 'unknown') { skip.add(item.id); continue; }
        if (item.type === 'stock') fill.problem = kind;
        if (kind === 'key' || kind === 'limit' || kind === 'network') break; // the next refresh picks this up
      }
      onChange();
    }
    going = null;
    onChange();
  }
  return fill;
}
