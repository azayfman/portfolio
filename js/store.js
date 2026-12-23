// Everything the app remembers, kept on this device.
// Keys start with "pf:" because every GitHub Pages site under one account shares the same browser storage.
const STATE = 'pf:state', QUOTES = 'pf:quotes';
export const VERSION = 1;

const STARTERS = [['stock', 'SPY'], ['stock', 'QQQ'], ['crypto', 'BTC'], ['crypto', 'ETH']];
export const idOf = (type, symbol) => `${type}:${symbol}`;

export function cleanSymbol(type, raw) {
  let s = String(raw ?? '').trim().toUpperCase().replace(/^\$/, '');
  if (type === 'crypto') s = s.replace(/-USD$/, '');
  return /^[A-Z0-9][A-Z0-9.-]{0,11}$/.test(s) ? s : null;
}

// Blank is allowed and means "not given". Returns undefined for text that is not a usable number.
export function cleanAmount(raw) {
  const s = String(raw ?? '').replace(/[$,\s]/g, '');
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

const makeItem = (type, symbol, shares = null, cost = null) => ({id: idOf(type, symbol), type, symbol, shares, cost});

function defaults() {
  return {v: VERSION, items: STARTERS.map(([t, s]) => makeItem(t, s)), key: '', tab: 'watchlist', syncedAt: null};
}

// Older saves are upgraded here when the shape changes: add a step per version.
function restore(raw) {
  if (!raw || !Array.isArray(raw.items)) return null;
  const items = new Map();
  for (const i of raw.items) {
    const type = i?.type === 'crypto' ? 'crypto' : 'stock', symbol = cleanSymbol(type, i?.symbol);
    if (symbol) {
      const item = makeItem(type, symbol, cleanAmount(i.shares) ?? null, cleanAmount(i.cost) ?? null);
      items.set(item.id, item);
    }
  }
  return {...defaults(), ...raw, v: VERSION, items: [...items.values()]};
}

export function createStore(storage) {
  function read(key) {
    let text = null;
    try {
      text = storage.getItem(key);
      return text ? JSON.parse(text) : null;
    } catch {
      // Keep unreadable data aside instead of writing over it.
      try { if (text) storage.setItem(key + ':unreadable', text); } catch {}
      return null;
    }
  }
  function write(key, value) {
    try { storage.setItem(key, JSON.stringify(value)); store.saveFailed = false; }
    catch { store.saveFailed = true; }
  }
  const store = {
    state: restore(read(STATE)) ?? defaults(),
    quotes: read(QUOTES) ?? {},
    saveFailed: false,
    find: id => store.state.items.find(i => i.id === id),
    set(patch) { Object.assign(store.state, patch); write(STATE, store.state); },
    add(type, symbol, shares, cost) {
      const item = makeItem(type, symbol, shares, cost);
      store.set({items: [...store.state.items, item]});
      return item;
    },
    edit(id, patch) { store.set({items: store.state.items.map(i => i.id === id ? {...i, ...patch} : i)}); },
    remove(id) {
      store.set({items: store.state.items.filter(i => i.id !== id)});
      delete store.quotes[id];
      write(QUOTES, store.quotes);
    },
    saveQuote(id, quote) {
      if (!store.find(id)) return; // removed while its price was loading
      store.quotes[id] = quote;
      write(QUOTES, store.quotes);
    },
  };
  return store;
}
