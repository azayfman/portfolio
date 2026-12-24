// Everything the app remembers, kept on this device.
// Keys start with "pf:" because every GitHub Pages site under one account shares the same browser storage.
const STATE = 'pf:state', QUOTES = 'pf:quotes', HISTORY = 'pf:history', COINS = 'pf:coins', NEWS = 'pf:news';
export const VERSION = 2;

// What a new install follows. A rule picks it, not a forecast: three broad funds, the ten largest US companies, the largest
// company in each sector those miss, and the two largest coins. Sizes are from December 21, 2026.
const STARTERS = [
  ['stock', 'VTI', 'US stock market ETF'], ['stock', 'VXUS', 'International stocks ETF'], ['stock', 'BND', 'US bond market ETF'],
  ['stock', 'AAPL', 'Apple'], ['stock', 'GOOGL', 'Alphabet'], ['stock', 'NVDA', 'Nvidia'], ['stock', 'MSFT', 'Microsoft'], ['stock', 'AMZN', 'Amazon'],
  ['stock', 'SPCX', 'SpaceX'], ['stock', 'AVGO', 'Broadcom'], ['stock', 'META', 'Meta Platforms'], ['stock', 'TSLA', 'Tesla'], ['stock', 'BRK.B', 'Berkshire Hathaway'],
  ['stock', 'LLY', 'Eli Lilly'], ['stock', 'WMT', 'Walmart'], ['stock', 'XOM', 'ExxonMobil'], ['stock', 'NEE', 'NextEra Energy'], ['stock', 'WELL', 'Welltower'], ['stock', 'SCCO', 'Southern Copper'],
  ['crypto', 'BTC', 'Bitcoin'], ['crypto', 'ETH', 'Ethereum'],
];
const FIRST_STARTERS = 'stock:SPY stock:QQQ crypto:BTC crypto:ETH'; // the list that version 1 came with
export const idOf = (type, symbol) => `${type}:${symbol}`;

export function cleanSymbol(type, raw) {
  let s = String(raw ?? '').trim().toUpperCase().replace(/^\$/, '');
  if (type === 'crypto') s = s.replace(/-USD$/, '');
  return /^[A-Z0-9][A-Z0-9.-]{0,11}$/.test(s) ? s : null;
}

// Blank is allowed and means "not given". Returns undefined for text that is not a usable number.
// Half the world writes 1,5 for one and a half, and its keyboards have no dot. A comma before exactly three digits is
// a thousands mark, unless the device itself writes decimals with a comma.
const commaDecimals = (1.5).toLocaleString().includes(',');
export function cleanAmount(raw, comma = commaDecimals) {
  let s = String(raw ?? '').replace(/[$\s']/g, '');
  if (!s) return null;
  const dot = s.lastIndexOf('.'), mark = s.lastIndexOf(',');
  if (mark > dot && dot >= 0) s = s.replaceAll('.', '').replace(',', '.'); // 1.234,56
  else if (dot < 0 && s.split(',').length === 2 && (comma || !/^[1-9]\d{0,2},\d{3}$/.test(s))) s = s.replace(',', '.');
  else if (/^\d{1,3}(,\d{3})*(\.\d*)?$/.test(s)) s = s.replaceAll(',', '');
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

const makeItem = (type, symbol, name = null, shares = null, cost = null) => ({id: idOf(type, symbol), type, symbol, name, shares, cost});

function defaults() {
  return {v: VERSION, items: STARTERS.map(s => makeItem(...s)), key: '', chartKey: '', tab: 'watchlist', sort: 'added', range: '1Y', horizon: 2, newsKind: 'all', outlets: {}, hidden: false, syncedAt: null};
}

// Older saves are upgraded here when the shape changes: add a step per version.
function restore(raw) {
  const items = cleanItems(raw?.items);
  if (!items) return null;
  // Version 1's own list, never touched, is swapped for the new one. A list someone has changed is left alone.
  if (!(raw.v >= 2) && items.map(i => i.id).join(' ') === FIRST_STARTERS && !items.some(i => i.shares)) return {...defaults(), key: raw.key ?? '', chartKey: raw.chartKey ?? ''};
  return {...defaults(), ...raw, v: VERSION, items};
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
    missingStarters: () => STARTERS.filter(([type, symbol]) => !store.find(idOf(type, symbol))).length,
    addStarters() { store.set({items: [...store.state.items, ...STARTERS.map(s => makeItem(...s)).filter(i => !store.find(i.id))]}); },
    edit(id, patch) { store.set({items: store.state.items.map(i => i.id === id ? {...i, ...patch} : i)}); },
    // Removes an item and returns a function that puts it back where it was, saved prices included.
    takeOut(id) {
      const at = store.state.items.findIndex(i => i.id === id), item = store.state.items[at], quote = store.quotes[id], past = store.history[id];
      store.replace(store.state.items.filter(i => i.id !== id));
      return () => {
        if (store.find(id)) return;
        store.set({items: [...store.state.items.slice(0, at), item, ...store.state.items.slice(at)]});
        if (quote) store.saveQuote(id, quote);
        if (past) store.saveHistory(id, past.points, past.fetchedAt);
      };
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
