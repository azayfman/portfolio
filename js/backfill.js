// Collects past prices in the background, so charts are already there when offline. It runs after each refresh.
// Stocks come from the free daily files first. With a Twelve Data key, the past year is then topped up to today.
import {MARKET} from './store.js';
import {join} from './daily.js';

const PER_MINUTE = 7; // Twelve Data allows 8 stock requests a minute
const LOOK_EVERY = 3 * 3_600_000, INDEX_EVERY = 7 * 86_400_000, AT_ONCE = 6;

export function createBackfill({store, getHistory, daily, onChange, now = Date.now}) {
  const skip = new Set(); // symbols with no history to give, until the app restarts
  const today = ms => new Date(ms).toDateString();
  const fill = {problem: null, unreachable: false, run, stop, reset};
  let going = null, asked = []; // times of recent Twelve Data requests
  let looked = 0;

  function stop() { going?.abort(); going = null; }
  function reset() { stop(); skip.clear(); fill.problem = null; }

  function wanted() {
    const {items} = store.state;
    // The market comes first, because every estimate and comparison needs it.
    return [...Object.values(MARKET).filter(m => items.some(i => i.type === m.type) && !store.find(m.id)), ...items];
  }

  async function dailyFiles(mine) {
    const stocks = wanted().filter(i => i.type === 'stock'), missing = stocks.some(i => !store.facts[i.id]);
    if (!daily || !stocks.length || !missing && now() - looked < LOOK_EVERY) return;
    let revision;
    try { revision = await daily.latest(mine.signal); fill.unreachable = false; } catch { fill.unreachable = true; return; }
    const queue = stocks.filter(i => store.facts[i.id]?.revision !== revision);
    let failed = false;
    async function worker() {
      while (queue.length && going === mine) {
        const item = queue.shift();
        try {
          const got = await daily.stock(item.symbol, mine.signal);
          if (going === mine) store.saveDaily(item.id, got, revision, now());
        } catch (error) {
          if (going !== mine) return;
          if (error?.kind === 'unknown') store.saveDaily(item.id, null, revision, now()); // not one of the covered stocks
          else failed = true;
        }
        if (going === mine) onChange();
      }
    }
    await Promise.all(Array.from({length: AT_ONCE}, worker));
    if (going !== mine) return;
    if (!failed) looked = now();
    if (now() - (store.index?.fetchedAt ?? 0) > INDEX_EVERY) {
      try { store.saveIndex(await daily.symbols(mine.signal), now()); } catch {} // only search suggestions depend on it
    }
  }

  async function run() {
    if (going) return;
    const mine = going = new AbortController(), {chartKey} = store.state;
    await dailyFiles(mine);
    if (going !== mine) return;
    const due = wanted().filter(i => !skip.has(i.id) && today(store.history[i.id]?.fetchedAt ?? 0) !== today(now()));
    const coins = due.filter(i => i.type === 'crypto');
    asked = asked.filter(t => now() - t < 60_000);
    const stocks = chartKey && fill.problem !== 'key' ? due.filter(i => i.type === 'stock').slice(0, PER_MINUTE - asked.length) : [];
    for (const item of [...coins, ...stocks]) {
      if (item.type === 'stock') asked.push(now());
      const long = item.type === 'stock' && !store.history[item.id]?.long;
      try {
        const points = await getHistory(item, {chartKey, signal: mine.signal, long});
        if (going !== mine) return;
        store.saveHistory(item.id, join(store.history[item.id]?.points ?? [], points), now(), item.type === 'stock' || undefined);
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
