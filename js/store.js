// Everything the app remembers, kept on this device.
// Keys start with "pf:" because every GitHub Pages site under one account shares the same browser storage.
const STATE = 'pf:state', QUOTES = 'pf:quotes', HISTORY = 'pf:history', COINS = 'pf:coins', NEWS = 'pf:news';
export const VERSION = 1;

const STARTERS = [['stock', 'SPY', 'S&P 500 ETF'], ['stock', 'QQQ', 'Nasdaq-100 ETF'], ['crypto', 'BTC', 'Bitcoin'], ['crypto', 'ETH', 'Ethereum']];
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

const makeItem = (type, symbol, name = null, shares = null, cost = null) => ({id: idOf(type, symbol), type, symbol, name, shares, cost});

function defaults() {
  return {v: VERSION, items: STARTERS.map(s => makeItem(...s)), key: '', chartKey: '', tab: 'watchlist', sort: 'added', range: '3M', horizon: 1, newsKind: 'all', hidden: false, syncedAt: null};
}

// Older saves are upgraded here when the shape changes: add a step per version.
function restore(raw) {
  const items = cleanItems(raw?.items);
  return items && {...defaults(), ...raw, v: VERSION, items};
}

function cleanItems(list) {
  if (!Array.isArray(list)) return null;
  const items = new Map();
  for (const i of list) {
    const type = i?.type === 'crypto' ? 'crypto' : 'stock', symbol = cleanSymbol(type, i?.symbol);
    if (symbol) {
      const item = makeItem(type, symbol, typeof i.name === 'string' ? i.name.slice(0, 80) : null, cleanAmount(i.shares) ?? null, cleanAmount(i.cost) ?? null);
      items.set(item.id, item);
    }
  }
  return [...items.values()];
}

// Keys are left out of backups on purpose: a backup file is easy to pass around.
export const makeBackup = items => JSON.stringify({app: 'portfolio', v: VERSION, saved: new Date().toISOString(), items}, null, 2);
export function readBackup(text) {
  let raw;
  try { raw = JSON.parse(text); } catch { return null; }
  return raw?.app === 'portfolio' && raw.v <= VERSION ? cleanItems(raw.items) : null;
}

// The market each estimate is measured against. Its past prices are kept even when it is not on the list.
export const MARKET = {stock: makeItem('stock', 'SPY'), crypto: makeItem('crypto', 'BTC')};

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
    history: read(HISTORY) ?? {}, // id -> {points, fetchedAt}
    coins: read(COINS), // {list, fetchedAt}
    news: read(NEWS), // {items, own, fetchedAt}
    saveFailed: false,
    find: id => store.state.items.find(i => i.id === id),
    needsHistory: id => !!store.find(id) || store.state.items.some(i => MARKET[i.type].id === id),
    set(patch) { Object.assign(store.state, patch); write(STATE, store.state); },
    add(type, symbol, {name, shares, cost} = {}) {
      const item = makeItem(type, symbol, name, shares, cost);
      store.set({items: [...store.state.items, item]});
      return item;
    },
    edit(id, patch) { store.set({items: store.state.items.map(i => i.id === id ? {...i, ...patch} : i)}); },
    remove(id) {
      store.replace(store.state.items.filter(i => i.id !== id));
    },
    // Swaps the whole list and drops saved prices nothing uses any more.
    replace(items) {
      store.set({items});
      for (const id of Object.keys(store.quotes)) if (!store.find(id)) delete store.quotes[id];
      for (const id of Object.keys(store.history)) if (!store.needsHistory(id)) delete store.history[id];
      write(QUOTES, store.quotes);
      write(HISTORY, store.history);
    },
    saveQuote(id, quote) {
      if (!store.find(id)) return; // removed while its price was loading
      store.quotes[id] = quote;
      write(QUOTES, store.quotes);
    },
    saveHistory(id, points, fetchedAt) {
      if (!store.needsHistory(id)) return;
      store.history[id] = {points, fetchedAt};
      write(HISTORY, store.history);
    },
    saveNews(news) { store.news = news; write(NEWS, news); },
    saveCoins(list, fetchedAt) { store.coins = {list, fetchedAt}; write(COINS, store.coins); },
  };
  return store;
}
