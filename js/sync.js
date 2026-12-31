// Keeps prices current: at launch, the moment a connection returns, on reopening the app, and every minute while it is open.
// Stock prices rest while the market is closed, once its last price is in.
// Saved prices are only ever replaced by newer ones. A failed refresh leaves them as they were.
import {quoteHealth, closeOf, isOpen, lastClosed} from './market.js';

const EVERY = 60_000, AT_ONCE = 6;
const PER_PASS = 50; // Finnhub allows 60 a minute. A longer list takes turns, least recently attempted first.
const RETRY = [1_000, 2_000, 4_000, 8_000, 15_000, 30_000, 60_000];

// status: updating | live | partial | offline | unreachable
export function createSync({store, getQuote, alternateQuote, isOnline, isVisible, onChange, onLive = () => {}, now = Date.now}) {
  const sync = {status: isOnline() ? 'updating' : 'offline', problems: {}, progress: null, refresh, wake, offline};
  let run = null, timer = null, failures = 0, attempt = 0, regularAt = 0;
  const order = new Map(), fallbackOrder = new Map();
  let nextBackup = 0;

  function later(ms, retry) {
    clearTimeout(timer);
    timer = setTimeout(() => { if (isVisible()) refresh(false, retry && now() < regularAt); }, ms);
  }
  function stop() {
    clearTimeout(timer);
    run?.abort();
    if (run) store.flushPrices?.();
    run = null;
    sync.progress = null;
  }
  function offline() {
    stop();
    sync.status = 'offline';
    onChange();
  }
  // A request left over from before the connection dropped can hang, so start again instead of waiting for it.
  function wake() { failures = 0; return refresh(true); }

  // progress runs from 0 to 1 when someone is waiting for prices. The routine refresh each minute leaves it null.
  async function refresh(awaited = false, retry = false) {
    if (!isOnline()) return offline();
    stop();
    const mine = run = new AbortController();
    const key = store.state.key;
    const current = new Set(store.state.items.map(i => i.id));
    for (const id of order.keys()) if (!current.has(id)) order.delete(id);
    for (const id in sync.problems) if (!current.has(id)) delete sync.problems[id];
    const shut = !awaited && !isOpen(now()), closed = shut && closeOf(lastClosed(now()));
    function due(item) {
      if (item.type === 'stock' && !key) { sync.problems[item.id] = 'key'; return false; }
      if (retry) return sync.problems[item.id] === 'network';
      const q = store.quotes[item.id];
      // Don't rest on a quote from an earlier session just because it arrived after hours.
      return item.type !== 'stock' || !shut || !q || q.closing || sync.problems[item.id] ||
        !(q.at >= closed - 60_000 && q.fetchedAt >= closed + 20 * 60_000);
    }
    const queue = store.state.items.filter(due).sort((a, b) =>
      (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0) ||
      (store.quotes[a.id]?.fetchedAt ?? 0) - (store.quotes[b.id]?.fetchedAt ?? 0)).slice(0, PER_PASS);
    const total = queue.length;
    let done = 0;
    if (awaited && total) sync.progress = 0;
    let saved = false, failed = false;
    const limited = new Set(), backup = [];
    sync.status = 'updating';
    onChange();

    async function worker() {
      while (queue.length && run === mine) {
        const item = queue.shift();
        if (sync.progress !== null) sync.progress = done++ / total;
        if (limited.has(item.type)) { sync.problems[item.id] = 'limit'; continue; }
        order.set(item.id, ++attempt);
        try {
          const quote = await getQuote(item, {key, signal: mine.signal});
          if (run !== mine) return;
          delete sync.problems[item.id];
          if (store.saveQuote(item.id, {...quote, fetchedAt: now()}, true)) saved = true;
          else if (store.quotes[item.id]?.at > quote.at) sync.problems[item.id] = 'stale';
          if (item.type==='stock' && ['Older session','Delayed'].includes(quoteHealth('stock',quote,now())))
            sync.problems[item.id] = 'stale';
        } catch (error) {
          if (run !== mine) return;
          const kind = error?.kind ?? 'network';
          if (kind === 'network') failed = true;
          if (kind === 'limit') limited.add(item.type);
          sync.problems[item.id] = kind;
        }
        if (item.type==='stock' && sync.problems[item.id]) backup.push(item);
        onChange();
      }
    }
    await Promise.all(Array.from({length: AT_ONCE}, worker));
    if (run !== mine) return;
    store.flushPrices?.();
    // Reserve the slot before awaiting. Even a failed request consumes quota.
    const enabled = () => store.state.backupQuotes === true && key && key===store.state.key;
    const chartKey = store.state.chartKey;
    if (alternateQuote && enabled() && chartKey && backup.length && now()>=nextBackup) {
      const item = backup.sort((a,b)=>(fallbackOrder.get(a.id)??0)-(fallbackOrder.get(b.id)??0))[0];
      nextBackup = now()+EVERY;
      fallbackOrder.set(item.id,++attempt);
      try {
        const q = await alternateQuote(item.symbol,chartKey,mine.signal);
        if (run!==mine) return;
        if (enabled() && chartKey===store.state.chartKey && q.at>(store.quotes[item.id]?.at??0) &&
            store.saveQuote(item.id,q)) {
          saved=true;
          if (quoteHealth('stock',q,now())==='Recent') delete sync.problems[item.id];
          else sync.problems[item.id]='stale';
        }
      } catch { /* Keep the primary failure and the last good price. */ }
      if (run!==mine) return;
    }
    run = null;
    sync.progress = null;
    if (saved) store.set({syncedAt: now()});
    const partial = store.state.items.some(i => (key || i.type !== 'stock') && sync.problems[i.id]);
    sync.status = failed && !saved && !retry ? 'unreachable' : partial ? 'partial' : 'live';
    // A failed symbol should not burn the whole allowance by re-fetching successful ones.
    if (!retry) regularAt = now() + EVERY;
    const wait = Math.max(0, regularAt - now());
    if (failed) later(Math.min(wait, RETRY[Math.min(failures++, RETRY.length - 1)]), true);
    else { failures = 0; later(wait); }
    onChange();
    if (!retry) onLive();
  }
  return sync;
}
