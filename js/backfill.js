// Collects past prices in the background, so charts are already there when offline. It runs after each refresh.
// Stocks come from the free daily files first. With a Twelve Data key, the past year is then topped up to today.
import {MARKET} from './store.js';
import {join} from './daily.js';

const PER_MINUTE = 7; // Twelve Data allows 8 stock requests a minute
const LOOK_EVERY = 3 * 3_600_000, INDEX_EVERY = 7 * 86_400_000, AT_ONCE = 6;

export function createBackfill({store, getHistory, daily, onChange, now = Date.now}) {
  const skip = new Map(); // retry missing history later, even if the app stays open
  const attempted = new Map();
  const today = (ms, type) => type === 'crypto' ? Math.floor(ms / 86_400_000) : new Date(ms).toDateString();
  const fill = {problem: null, unreachable: false, run, stop, reset};
  let going = null, asked = []; // times of recent Twelve Data requests
  let looked = 0;

  function stop() { going?.abort(); going = null; store.flushPrices?.(); }
  function reset() { stop(); skip.clear(); fill.problem = null; }

  function wanted() {
    const {items} = store.state;
    // The market comes first, because every estimate and comparison needs it.
    return [...Object.values(MARKET).filter(m => items.some(i => i.type === m.type) && !store.find(m.id)), ...items];
  }

  async function dailyFiles(mine, force) {
    const stocks = wanted().filter(i => i.type === 'stock'), missing = stocks.some(i => !store.facts[i.id]);
    if (!daily || !stocks.length || !force && !missing && now() - looked < LOOK_EVERY) return;
    let revision;
    try { revision = await daily.latest(mine.signal); } catch { if (going === mine) fill.unreachable = true; return; }
    if (going === mine) fill.unreachable = false;
    if (going !== mine) return;
    const queue = stocks.filter(i => {
      const facts = store.facts[i.id];
      if (facts?.revision !== revision) return true;
      if (!facts.closeAt) return force || now() - looked >= LOOK_EVERY;
      return !store.history[i.id]?.points.length || (store.find(i.id) && !store.quotes[i.id]);
    });
    let failed = false;
    async function worker() {
      while (queue.length && going === mine) {
        const item = queue.shift();
        try {
          const got = await daily.stock(item.symbol, mine.signal, revision);
          if (going === mine) store.saveDaily(item.id, got, revision, now(), true);
        } catch (error) {
          if (going !== mine) return;
          if (error?.kind === 'unknown' && !store.facts[item.id]?.closeAt) store.saveDaily(item.id, null, revision, now(), true); // not one of the covered stocks
          else failed = true;
        }
        if (going === mine) onChange();
      }
    }
    await Promise.all(Array.from({length: AT_ONCE}, worker));
    if (going !== mine) return;
    store.flushPrices?.();
    fill.unreachable = failed;
    if (!failed) looked = now();
    else looked = 0;
    if (now() - (store.index?.fetchedAt ?? 0) > INDEX_EVERY) {
      try {
        const symbols = await daily.symbols(mine.signal, revision);
        if (going === mine) store.saveIndex(symbols, now());
      } catch {} // only search suggestions depend on it
    }
  }

  async function loadHistory(mine, type, force, chartKey) {
    // Daily files may already contain today's stock prices. Coinbase can
    // proceed independently while keeping both providers' queues serial.
    if (type === 'stock') {
      await dailyFiles(mine, force);
      if (going !== mine || !chartKey || fill.problem === 'key') return;
      asked = asked.filter(t => now() - t < 60_000);
    }
    const due = wanted().filter(i => i.type === type && (force || !(skip.get(i.id) > now())) &&
      today(store.history[i.id]?.fetchedAt ?? 0, type) !== today(now(), type))
      .sort((a, b) => (attempted.get(a.id) ?? 0) - (attempted.get(b.id) ?? 0));
    for (const item of type === 'stock' ? due.slice(0, PER_MINUTE - asked.length) : due) {
      if (going !== mine) return;
      attempted.set(item.id, now());
      if (item.type === 'stock') asked.push(now());
      const long = item.type === 'stock' && !store.history[item.id]?.long;
      try {
        const points = await getHistory(item, {chartKey, signal: mine.signal, long});
        if (going !== mine) return;
        const old = store.history[item.id]?.points ?? [];
        if (!points.length || points.at(-1)[0] < old.at(-1)?.[0]) continue;
        store.saveHistory(item.id, join(old, points), now(), item.type === 'stock' || undefined, true);
        if (item.type === 'stock') fill.problem = null;
      } catch (error) {
        if (going !== mine) return;
        const kind = error?.kind ?? 'network';
        if (kind === 'unknown') { skip.set(item.id, now() + LOOK_EVERY); continue; }
        if (item.type === 'stock') fill.problem = kind;
        if (item.type === 'stock' && (kind === 'key' || kind === 'limit')) break; // the next refresh picks this up
      }
      onChange();
    }
  }

  async function run(force = false) {
    if (going) return;
    const mine = going = new AbortController(), {chartKey} = store.state;
    await Promise.all(['crypto', 'stock'].map(type => loadHistory(mine, type, force, chartKey)));
    if (going !== mine) return;
    going = null;
    store.flushPrices?.();
    onChange();
  }
  return fill;
}
