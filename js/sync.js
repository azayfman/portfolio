// Keeps prices current: at launch, the moment a connection returns, on reopening the app, and every minute while it is open.
// Saved prices are only ever replaced by newer ones. A failed refresh leaves them as they were.
const EVERY = 60_000, TIMEOUT = 10_000, AT_ONCE = 6;
const PER_PASS = 50; // Finnhub allows 60 a minute. A longer list takes turns, oldest price first.
const RETRY = [1_000, 2_000, 4_000, 8_000, 15_000, 30_000, 60_000];

// status: updating | live | offline | unreachable
export function createSync({store, getQuote, isOnline, isVisible, onChange, now = Date.now}) {
  const sync = {status: isOnline() ? 'updating' : 'offline', problems: {}, refresh, wake, offline};
  let run = null, timer = null, failures = 0;

  function later(ms) {
    clearTimeout(timer);
    timer = setTimeout(() => { if (isVisible()) refresh(); }, ms);
  }
  function stop() {
    clearTimeout(timer);
    run?.abort();
    run = null;
  }
  function offline() {
    stop();
    sync.status = 'offline';
    onChange();
  }
  // A request left over from before the connection dropped can hang, so start again instead of waiting for it.
  function wake() { failures = 0; return refresh(); }

  async function refresh() {
    if (!isOnline()) return offline();
    stop();
    const mine = run = new AbortController();
    const key = store.state.key;
    const age = i => store.quotes[i.id]?.fetchedAt ?? 0;
    const queue = store.state.items.filter(i => i.type !== 'stock' || key).sort((a, b) => age(a) - age(b)).slice(0, PER_PASS);
    for (const i of store.state.items) if (i.type === 'stock' && !key) sync.problems[i.id] = 'key';
    let reached = queue.length === 0, saved = false, failed = false, limited = false;
    sync.status = 'updating';
    onChange();

    async function worker() {
      while (queue.length && run === mine) {
        const item = queue.shift();
        if (limited && item.type === 'stock') continue;
        const signal = AbortSignal.any ? AbortSignal.any([mine.signal, AbortSignal.timeout(TIMEOUT)]) : timed(mine.signal);
        try {
          const quote = await getQuote(item, {key, signal});
          if (run !== mine) return;
          reached = saved = true;
          delete sync.problems[item.id];
          store.saveQuote(item.id, {...quote, fetchedAt: now()});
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
    if (saved) store.set({syncedAt: now()});
    sync.status = reached ? 'live' : 'unreachable';
    // Anything that failed on the network is retried soon, then less and less often.
    if (failed) later(RETRY[Math.min(failures++, RETRY.length - 1)]);
    else { failures = 0; later(EVERY); }
    onChange();
  }
  return sync;
}

function timed(outer) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), TIMEOUT);
  outer.addEventListener('abort', () => { clearTimeout(t); c.abort(); }, {once: true});
  return c.signal;
}
