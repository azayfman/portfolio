// Keeps prices current: at launch, the moment a connection returns, on reopening the app, and every minute while it is open.
// Stock prices rest while the market is closed, once its last price is in.
// Saved prices are only ever replaced by newer ones. A failed refresh leaves them as they were.
import {closeOf, isOpen, lastClosed} from './market.js';

const EVERY = 60_000, AT_ONCE = 6;
const PER_PASS = 50; // Finnhub allows 60 a minute. A longer list takes turns, oldest price first.
const RETRY = [1_000, 2_000, 4_000, 8_000, 15_000, 30_000, 60_000];

// status: updating | live | offline | unreachable
export function createSync({store, getQuote, isOnline, isVisible, onChange, onLive = () => {}, now = Date.now}) {
  const sync = {status: isOnline() ? 'updating' : 'offline', problems: {}, progress: null, refresh, wake, offline};
  let run = null, timer = null, failures = 0;

  function later(ms) {
    clearTimeout(timer);
    timer = setTimeout(() => { if (isVisible()) refresh(); }, ms);
  }
  function stop() {
    clearTimeout(timer);
    run?.abort();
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
  async function refresh(awaited = false) {
    if (!isOnline()) return offline();
    stop();
    const mine = run = new AbortController();
    const key = store.state.key;
    const age = i => store.quotes[i.id]?.fetchedAt ?? 0;
    const shut = !awaited && !isOpen(now()), settled = shut && closeOf(lastClosed(now())) + 20 * 60_000;
    const rests = i => store.quotes[i.id] && !store.quotes[i.id].closing && age(i) > settled && !sync.problems[i.id];
    const queue = store.state.items.filter(i => i.type !== 'stock' || key && !(shut && rests(i))).sort((a, b) => age(a) - age(b)).slice(0, PER_PASS);
    for (const i of store.state.items) if (i.type === 'stock' && !key) sync.problems[i.id] = 'key';
    const total = queue.length;
    let done = 0;
    if (awaited && total) sync.progress = 0;
    let reached = queue.length === 0, saved = false, failed = false, limited = false;
    sync.status = 'updating';
    onChange();

    async function worker() {
      while (queue.length && run === mine) {
        const item = queue.shift();
        if (sync.progress !== null) sync.progress = done++ / total;
        if (limited && item.type === 'stock') continue;
        try {
          const quote = await getQuote(item, {key, signal: mine.signal});
          if (run !== mine) return;
          reached = true;
          delete sync.problems[item.id];
          if (store.saveQuote(item.id, {...quote, fetchedAt: now()})) saved = true;
        } catch (error) {
          if (run !== mine) return;
          const kind = error?.kind ?? 'network';
          if (kind === 'network') failed = true; else reached = true;
          if (kind === 'limit') limited = true;
          sync.problems[item.id] = kind;
        }
        onChange();
      }
    }
    await Promise.all(Array.from({length: AT_ONCE}, worker));
    if (run !== mine) return;
    run = null;
    sync.progress = null;
    if (saved) store.set({syncedAt: now()});
    sync.status = reached ? 'live' : 'unreachable';
    // Anything that failed on the network is retried soon, then less and less often.
    if (failed) later(RETRY[Math.min(failures++, RETRY.length - 1)]);
    else { failures = 0; later(EVERY); }
    onChange();
    if (reached) onLive();
  }
  return sync;
}
