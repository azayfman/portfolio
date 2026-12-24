import {pack, unpack, join} from './daily.js';

// Everything the app remembers, kept on this device.
// Keys start with "pf:" because every GitHub Pages site under one account shares the same browser storage.
const STATE = 'pf:state', QUOTES = 'pf:quotes', HISTORY = 'pf:history', COINS = 'pf:coins', NEWS = 'pf:news', FACTS = 'pf:facts', INDEX = 'pf:index';
export const VERSION = 3;

// What a new install follows. A rule picks it, not a forecast: three broad funds, the ten largest US companies, the largest
// company in each sector those miss, and the two largest coins. Sizes are from December 21, 2026.
const STARTERS = [
  ['stock', 'SPY', 'S&P 500 ETF'], ['stock', 'VXUS', 'International stocks ETF'], ['stock', 'BND', 'US bond market ETF'],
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
  // Version 2 started with VTI, which has no free daily prices. SPY does. Again only for a list nobody has touched.
  if (raw.v === 2 && !items.some(i => i.shares) && items.map(i => i.id).join(' ') === defaults().items.map(i => i.id).join(' ').replace('SPY', 'VTI')) items[0] = defaults().items[0];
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
  // Prices are kept packed, because the space on the device is shared and small.
  function readHistory() {
    const out = {};
    for (const [id, h] of Object.entries(read(HISTORY) ?? {})) out[id] = h.points ? h : {points: unpack(h), fetchedAt: h.fetchedAt};
    return out;
  }
  const writeHistory = () => write(HISTORY, Object.fromEntries(Object.entries(store.history).map(([id, h]) => [id, {...pack(h.points), fetchedAt: h.fetchedAt}])));
  const store = {
    state: restore(read(STATE)) ?? defaults(),
    quotes: read(QUOTES) ?? {},
    history: readHistory(), // id -> {points, fetchedAt}
    facts: read(FACTS) ?? {}, // id -> {name, sector, splits, dividends, ..., revision}, or only a revision when there are none
    index: read(INDEX), // {symbols: [[symbol, name], ...], fetchedAt}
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
      const at = store.state.items.findIndex(i => i.id === id), item = store.state.items[at], quote = store.quotes[id], past = store.history[id], facts = store.facts[id];
      store.replace(store.state.items.filter(i => i.id !== id));
      return () => {
        if (store.find(id)) return;
        store.set({items: [...store.state.items.slice(0, at), item, ...store.state.items.slice(at)]});
        if (quote) store.saveQuote(id, quote);
        if (facts) store.facts[id] = facts;
        if (past) store.saveHistory(id, past.points, past.fetchedAt);
      };
    },
    // Swaps the whole list and drops saved prices nothing uses any more.
    replace(items) {
      store.set({items});
      for (const id of Object.keys(store.quotes)) if (!store.find(id)) delete store.quotes[id];
      for (const kept of [store.history, store.facts]) for (const id of Object.keys(kept)) if (!store.needsHistory(id)) delete kept[id];
      write(QUOTES, store.quotes);
      write(FACTS, store.facts);
      writeHistory();
    },
    saveQuote(id, quote) {
      if (!store.find(id)) return; // removed while its price was loading
      store.quotes[id] = quote;
      write(QUOTES, store.quotes);
    },
    saveHistory(id, points, fetchedAt) {
      if (!store.needsHistory(id)) return;
      store.history[id] = {points, fetchedAt};
      writeHistory();
    },
    // One daily file. A live price that is newer than its close is kept.
    saveDaily(id, got, revision, now) {
      if (!store.needsHistory(id)) return;
      store.facts[id] = {...got?.facts, revision};
      write(FACTS, store.facts);
      if (!got) return;
      const old = store.history[id], last = got.points.at(-1)[0];
      store.history[id] = {points: join(got.points, (old?.points ?? []).filter(p => p[0] > last)), fetchedAt: old?.fetchedAt ?? 0};
      writeHistory();
      if (!((store.quotes[id]?.at ?? 0) >= got.quote.at) || store.quotes[id].closing) store.saveQuote(id, {...got.quote, fetchedAt: now});
    },
    saveIndex(symbols, fetchedAt) { if (Array.isArray(symbols) && symbols.length) { store.index = {symbols, fetchedAt}; write(INDEX, store.index); } },
    nameOf: item => item.name && item.name !== item.name.toUpperCase() ? item.name : store.facts[item.id]?.name ?? store.index?.symbols.find(([s]) => item.type === 'stock' && s === item.symbol)?.[1] ?? item.name,
    saveNews(news) { store.news = news; write(NEWS, news); },
    saveCoins(list, fetchedAt) { store.coins = {list, fetchedAt}; write(COINS, store.coins); },
  };
  return store;
}
