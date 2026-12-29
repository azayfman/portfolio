import {pack, unpack, join, thin} from './daily.js';
import {cleanTrades, settle, today} from './trades.js';

// Everything the app remembers, kept on this device.
// Keys start with "pf:" because every GitHub Pages site under one account shares the same browser storage.
const STATE = 'pf:state', QUOTES = 'pf:quotes', HISTORY = 'pf:history', COINS = 'pf:coins', NEWS = 'pf:news', FACTS = 'pf:facts', INDEX = 'pf:index', LOG = 'pf:log', SEEN = 'pf:seen';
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
  if (!/^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(s)) return undefined;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

const makeItem = (type, symbol, name = null, more = {}) => work({id: idOf(type, symbol), type, symbol, name, trades: [], note: '', group: '', pinned: false, above: null, below: null, hit: null, ...more});
// shares, cost and sum always follow from the trades, so nothing else sets them.
function work(item, facts) {
  const {shares, cost, ...sum} = settle(item.trades, facts);
  return {...item, shares, cost, sum};
}
// An amount given without a date. Splits and dividends count from the day it was entered.
const openAmount = (shares, cost, day = today()) => shares ? [{k: 'buy', d: day, n: shares, p: cost ?? null, open: true}] : [];

const purchase = (shares, cost, day) => day != null && shares ? cleanTrades([{k: 'buy', d: day, n: shares, p: cost ?? null}]) : openAmount(shares, cost);

function defaults() {
  return {v: VERSION, items: STARTERS.map(s => makeItem(...s)), key: '', chartKey: '', tab: 'watchlist', sort: 'added', holdSort: 'value', split: 'company', group: '', range: '1Y', horizon: 2, oddsSort: 'added', newsKind: 'all', free: false, outlets: {}, saved: [], cash: null, theme: 'auto', hidden: false, syncedAt: null, backedUp: null, changed: 0};
}

// Older saves are upgraded here when the shape changes: add a step per version.
function restore(raw) {
  const items = cleanItems(raw?.items);
  if (!items) return null;
  // Version 1's own list, never touched, is swapped for the new one. A list someone has changed is left alone.
  if (!(raw.v >= 2) && items.map(i => i.id).join(' ') === FIRST_STARTERS && !items.some(i => i.shares)) return {...defaults(), key: raw.key ?? '', chartKey: raw.chartKey ?? ''};
  // Version 2 started with VTI, which has no free daily prices. SPY does. Again only for a list nobody has touched.
  if (raw.v === 2 && !items.some(i => i.shares) && items.map(i => i.id).join(' ') === defaults().items.map(i => i.id).join(' ').replace('SPY', 'VTI')) items[0] = defaults().items[0];
  // Keep both private modes truthy for older cached versions of the app.
  // A previously enabled on/off switch starts fully masked.
  const hidden = raw.hidden === 'dollars' ? 'dollars' : raw.hidden ? 'all' : false;
  return {...defaults(), ...raw, v: VERSION, items, hidden, sort: raw.sort === 'move' ? 'up' : raw.sort ?? 'added'}; // "move" was the only order by change once
}

const words = (v, most) => typeof v === 'string' ? v.slice(0, most) : '';
function cleanItems(list, day) {
  if (!Array.isArray(list)) return null;
  const items = new Map();
  for (const i of list) {
    const type = i?.type === 'crypto' ? 'crypto' : 'stock', symbol = cleanSymbol(type, i?.symbol);
    if (symbol) {
      const item = makeItem(type, symbol, words(i.name, 80) || null, {
        trades: Array.isArray(i.trades) ? cleanTrades(i.trades) : cleanTrades(openAmount(cleanAmount(i.shares), cleanAmount(i.cost), day)),
        note: words(i.note, 2000), group: words(i.group, 24), pinned: i.pinned === true, above: cleanAmount(i.above) || null, below: cleanAmount(i.below) || null,
        hit: i.hit?.at && i.hit?.price ? {side: i.hit.side === 'below' ? 'below' : 'above', target: +i.hit.target || null, price: +i.hit.price, at: +i.hit.at} : null});
      items.set(item.id, item);
    }
  }
  return [...items.values()];
}

// Keys are left out of backups on purpose: a backup file is easy to pass around.
const CHOICES = ['sort', 'holdSort', 'split', 'range', 'horizon', 'oddsSort', 'free', 'outlets', 'saved', 'cash', 'theme'];
export const makeBackup = state => JSON.stringify({app: 'portfolio', v: VERSION, saved: new Date().toISOString(),
  items: state.items.map(({id, sum, hit, ...i}) => i), settings: Object.fromEntries(CHOICES.map(k => [k, state[k]]))}, null, 2);
export function readBackup(text) {
  let raw;
  try { raw = JSON.parse(text); } catch { return null; }
  const items = raw?.app === 'portfolio' && raw.v <= VERSION ? cleanItems(raw.items, today(Date.parse(raw.saved) || Date.now())) : null;
  if (!items) return null;
  const base = defaults(), settings = {};
  for (const k of CHOICES) {
    if (!raw.settings || !Object.hasOwn(raw.settings, k)) continue;
    const value = raw.settings[k];
    if (k === 'cash') {
      const cash = cleanAmount(value);
      if (cash !== undefined) settings.cash = cash;
    } else if (value !== null && typeof value === typeof base[k] && Array.isArray(value) === Array.isArray(base[k])) settings[k] = value;
  }
  return {items, settings};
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
  const failed = new Set();
  function write(key, value) {
    try { storage.setItem(key, JSON.stringify(value)); failed.delete(key); }
    catch { failed.add(key); }
    store.saveFailed = failed.size > 0;
  }
  // Prices are kept packed, because the space on the device is shared and small.
  function readHistory() {
    const out = {};
    for (const [id, h] of Object.entries(read(HISTORY) ?? {})) out[id] = h.points ? h : {points: unpack(h), fetchedAt: h.fetchedAt, long: h.long};
    return out;
  }
  const writeHistory = () => write(HISTORY, Object.fromEntries(Object.entries(store.history).map(([id, h]) => [id, {...pack(h.points), fetchedAt: h.fetchedAt, long: h.long}])));
  const store = {
    state: restore(read(STATE)) ?? defaults(),
    quotes: read(QUOTES) ?? {},
    history: readHistory(), // id -> {points, fetchedAt}
    facts: read(FACTS) ?? {}, // id -> {name, sector, splits, dividends, ..., revision}, or only a revision when there are none
    index: read(INDEX), // {symbols: [[symbol, name], ...], fetchedAt}
    coins: read(COINS), // {list, fetchedAt}
    news: read(NEWS), // {items, own, fetchedAt}
    log: read(LOG) ?? {}, // past estimates, see noteEstimate in outlook.js
    seen: read(SEEN) ?? [], // stories already opened
    saveFailed: false,
    find: id => store.state.items.find(i => i.id === id),
    needsHistory: id => !!store.find(id) || store.state.items.some(i => MARKET[i.type].id === id),
    set(patch) { Object.assign(store.state, patch); write(STATE, store.state); },
    // The user's own list changed, which is what a backup is for.
    setItems(items) { store.set({items, changed: store.state.changed + 1}); },
    add(type, symbol, {name, shares, cost, day} = {}) {
      const existing = store.find(idOf(type, symbol));
      if (existing) {
        if (shares) store.edit(existing.id, {trades: cleanTrades([...existing.trades, ...purchase(shares, cost, day)])});
        return store.find(existing.id);
      }
      const item = work(makeItem(type, symbol, name, {trades: purchase(shares, cost, day)}), store.facts[idOf(type, symbol)]);
      store.setItems([...store.state.items, item]);
      return item;
    },
    missingStarters: () => STARTERS.filter(([type, symbol]) => !store.find(idOf(type, symbol))).length,
    addStarters() { store.setItems([...store.state.items, ...STARTERS.map(s => makeItem(...s)).filter(i => !store.find(i.id))]); },
    edit(id, patch) { store.setItems(store.state.items.map(i => i.id === id ? work({...i, ...patch}, store.facts[id]) : i)); },
    // Moves an item to just before another, or to the end.
    move(id, before) {
      const item = store.find(id), rest = store.state.items.filter(i => i.id !== id), at = before ? rest.findIndex(i => i.id === before) : rest.length;
      store.setItems([...rest.slice(0, at), item, ...rest.slice(at)]);
    },
    // Removes an item and returns a function that puts it back where it was, saved prices included.
    takeOut(id) {
      const at = store.state.items.findIndex(i => i.id === id), item = store.state.items[at], quote = store.quotes[id], past = store.history[id], facts = store.facts[id];
      store.replace(store.state.items.filter(i => i.id !== id));
      return () => {
        if (store.find(id)) return;
        store.setItems([...store.state.items.slice(0, at), item, ...store.state.items.slice(at)]);
        if (quote) store.saveQuote(id, quote);
        if (facts) { store.facts[id] = facts; write(FACTS, store.facts); }
        if (past) store.saveHistory(id, past.points, past.fetchedAt, past.long);
      };
    },
    // Swaps the whole list and drops saved prices nothing uses any more.
    replace(items) {
      store.setItems(items.map(i => work(i, store.facts[i.id])));
      for (const id of Object.keys(store.quotes)) if (!store.find(id)) delete store.quotes[id];
      for (const kept of [store.history, store.facts]) for (const id of Object.keys(kept)) if (!store.needsHistory(id)) delete kept[id];
      write(QUOTES, store.quotes);
      write(FACTS, store.facts);
      writeHistory();
    },
    saveQuote(id, quote) {
      const old = store.quotes[id];
      if (!store.find(id) || !(quote.price > 0) || !Number.isFinite(quote.price)) return false;
      if (old?.at && (!Number.isFinite(quote.at) || quote.at < old.at || (quote.at === old.at && quote.closing && !old.closing))) return false;
      store.quotes[id] = quote;
      write(QUOTES, store.quotes);
      return true;
    },
    saveHistory(id, points, fetchedAt, long = store.history[id]?.long) {
      if (!store.needsHistory(id)) return;
      store.history[id] = {points: thin(points), fetchedAt, long};
      writeHistory();
    },
    // One daily file. A live price that is newer than its close is kept.
    saveDaily(id, got, revision, now) {
      if (!store.needsHistory(id)) return;
      // A missing file must not undo a split, even after restarting offline.
      if (got && store.facts[id]?.closeAt > got.quote.at) return;
      store.facts[id] = got ? {...got.facts, closeAt: got.quote.at, revision} : {...store.facts[id], revision};
      write(FACTS, store.facts);
      if (!got) return;
      // New splits and dividends change what is held.
      store.set({items: store.state.items.map(i => i.id === id ? work(i, store.facts[id]) : i)});
      const old = store.history[id], last = got.points.at(-1)[0];
      store.history[id] = {points: join(got.points, (old?.points ?? []).filter(p => p[0] > last)), fetchedAt: old?.fetchedAt ?? 0, long: true};
      writeHistory();
      store.saveQuote(id, {...got.quote, fetchedAt: now});
    },
    saveIndex(symbols, fetchedAt) { if (Array.isArray(symbols) && symbols.length) { store.index = {symbols, fetchedAt}; write(INDEX, store.index); } },
    nameOf: item => item.name && item.name !== item.name.toUpperCase() ? item.name : store.facts[item.id]?.name ?? store.index?.symbols.find(([s]) => item.type === 'stock' && s === item.symbol)?.[1] ?? item.name,
    saveLog(log) { store.log = log; write(LOG, log); },
    markSeen(url) { if (!store.seen.includes(url)) { store.seen = [...store.seen, url].slice(-400); write(SEEN, store.seen); } },
    // A target was reached. Not a change of the person's own, so it doesn't count toward a backup.
    mark(id, hit) { store.set({items: store.state.items.map(i => i.id === id ? {...i, hit} : i)}); },
    saveNews(news) { store.news = news; write(NEWS, news); },
    saveCoins(list, fetchedAt) { store.coins = {list, fetchedAt}; write(COINS, store.coins); },
  };
  store.state.items = store.state.items.map(i => work(i, store.facts[i.id]));
  return store;
}
