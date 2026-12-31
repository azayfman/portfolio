import {validObservation} from './research.js';
import {actionFacts, validActions, validConversions, convertItem} from './corporate.js';
import {validTransfer} from './currency.js';
import {validOpening, linkedCash} from './cash.js';
import {validLotReferences} from './lots.js';
import {validCheck} from './events.js';
import {validBar} from './bars.js';
import {pack, unpack, join, thin} from './daily.js';
import {cleanTrades, settle, today} from './trades.js';

// Everything the app remembers, kept on this device.
// Keys start with "pf:" because every GitHub Pages site under one account shares the same browser storage.
const STATE = 'pf:state', QUOTES = 'pf:quotes', HISTORY = 'pf:history', COINS = 'pf:coins', NEWS = 'pf:news', FACTS = 'pf:facts', INDEX = 'pf:index', LOG = 'pf:log', SEEN = 'pf:seen';
export const VERSION = 9;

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

const makeItem = (type, symbol, name = null, more = {}) => work({id: idOf(type, symbol), type, symbol, name, trades: [], note: '', group: '', pinned: false, above: null, below: null, trail: null, trailAt: null, targetAt: null, hit: null, ...more});
// shares, cost and sum always follow from the trades, so nothing else sets them.
function work(item, facts) {
  const adjusted = actionFacts(item,facts);
  const {shares, cost, ...sum} = settle(item.trades, adjusted);
  if (adjusted?.adjustedFrom != null) {
    sum.adjustedFrom = adjusted.adjustedFrom;
    sum.conflicting = adjusted.conflicting;
  }
  if (adjusted?.converted!=null) {
    sum.converted=adjusted.converted;
    sum.splits=sum.splits.filter(([d])=>!item.conversions.some(c=>c.d===d));
  }
  if (sum.converted!=null || sum.adjustedFrom!=null) sum.marketFrom=Math.max(sum.converted ?? -Infinity,sum.adjustedFrom ?? -Infinity);
  return {...item, shares, cost, sum};
}
// An amount given without a date. Splits and dividends count from the day it was entered.
const openAmount = (shares, cost, day = today()) => shares ? [{k: 'buy', d: day, n: shares, p: cost ?? null, open: true}] : [];

const purchase = (shares, cost, day, fee, fx) => shares ? cleanTrades([{k: 'buy', d: day ?? today(), n: shares, p: cost ?? null, open: day == null, fee, fx}]) : [];

function defaults() {
  return {v: VERSION, items: STARTERS.map(s => makeItem(...s)), key: '', chartKey: '', tab: 'watchlist', sort: 'added', holdSort: 'value', split: 'company', treemap: false, group: '', range: '1Y', horizon: 2, oddsSort: 'added', newsKind: 'all', free: false, outlets: {}, saved: [], screens: [], goal: null, flows: [], cash: null, cashLedger: null, theme: 'auto', hidden: false, autoHide: false, archive: false, compact: false,
    landing:'', chartMode:'mix', chartFirst:false, holdingsFirst:false, hideIndexCard:false, hideBreakdown:false, hideBreadth:false, hideSpy:false,
    hideMovers:false, hideRumors:false, syncedAt: null, backedUp: null, changed: 0};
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
const cleanHit = h => h?.at && h?.price ? {side: h.side === 'below' ? 'below' : 'above', target: +h.target || null, price: +h.price, at: +h.at} : null;
const validInk=ink=>record(ink) && Object.keys(ink).every(k=>['intraday','daily'].includes(k) &&
  Array.isArray(ink[k]) && ink[k].length<=20 && ink[k].every(stroke=>Array.isArray(stroke) &&
    stroke.length>=2 && stroke.length<=800 && stroke.every(p=>Array.isArray(p) && p.length===2 &&
      p.every(Number.isFinite) && Math.abs(p[0])<=8.64e15 && p[1]>0 && p[1]<=1e15)));
function cleanItems(list, day) {
  if (!Array.isArray(list)) return null;
  const items = new Map();
  for (const i of list) {
    const type = i?.type === 'crypto' ? 'crypto' : 'stock', symbol = cleanSymbol(type, i?.symbol);
    if (symbol && ['targetBps','benchmarkBps'].every(k=>i[k]===undefined ||
        (Number.isInteger(i[k]) && i[k]>=0 && i[k]<=10000)) && validActions(i,today()) && validConversions(i,today())) {
      const item = makeItem(type, symbol, words(i.name, 80) || null, {
        ...(validInk(i.ink) && {ink:i.ink}),
        ...(Array.isArray(i.observations) && {observations:i.observations.filter(validObservation)}),
        ...(i.targetBps!==undefined && {targetBps:i.targetBps}),
        ...(i.benchmarkBps!==undefined && {benchmarkBps:i.benchmarkBps}),
        ...(i.conversions && {conversions:i.conversions.map(({d,from,ratio,priorSplits})=>({d,from,ratio,priorSplits}))}),
        ...(i.actions && {actions:i.actions.map(({kind,d,ratio})=>({kind,d,ratio}))}),
        trades: Array.isArray(i.trades) ? cleanTrades(i.trades) : cleanTrades(openAmount(cleanAmount(i.shares), cleanAmount(i.cost), day)),
        trail: Number.isFinite(i.trail) && i.trail > 0 && i.trail < 100 && cleanAmount(i.below) ? i.trail : null,
        trailAt: Number.isFinite(i.trailAt) ? i.trailAt : null,
        targetAt: Number.isFinite(i.targetAt) ? i.targetAt : null, note: words(i.note, Infinity), group: words(i.group, 24), pinned: i.pinned === true, above: cleanAmount(i.above) || null, below: cleanAmount(i.below) || null,
        hit: i.hit?.other && cleanHit(i.hit) ? {...cleanHit(i.hit), other: cleanHit(i.hit.other)} : cleanHit(i.hit)});
      items.set(item.id, item);
    }
  }
  return [...items.values()];
}

const record = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const story = n => typeof n?.t === 'string' && typeof n.s === 'string' && typeof n.u === 'string' &&
  /^https:\/\//i.test(n.u) && Number.isFinite(n.at) && (!n.tags || Array.isArray(n.tags)) && (n.check == null || validCheck(n.check));
const choices = {chartMode:['mix','account','gain','invested'], landing:['','portfolio','watchlist','screener','trade','news','outlook'], theme: ['auto','dark','light'], sort: ['added','up','down','name','move'],
  range: ['1D','1W','1M','3M','6M','YTD','1Y','5Y','All'], horizon: [0,1,2],
  holdSort: ['value','today','gain'], split: ['company','type','sector'], oddsSort: ['added','calm','risky']};

// Keys are left out of backups on purpose: a backup file is easy to pass around.
// Keep device privacy, authentication and vibration preferences local.
const CHOICES = ['chartMode','landing','compact','chartFirst','holdingsFirst','hideIndexCard','hideBreakdown','hideBreadth','hideSpy','hideMovers','hideRumors',
  'sort', 'holdSort', 'split', 'treemap', 'range', 'horizon', 'oddsSort', 'free', 'outlets', 'saved', 'cash', 'theme', 'goal', 'flows', 'cashLedger', 'screens'];
export const makeBackup = state => JSON.stringify({app: 'portfolio', v: VERSION, saved: new Date().toISOString(),
  items: state.items.map(({id, sum, hit, ...i}) => i), settings: Object.fromEntries(CHOICES.map(k => [k, state[k]]))}, null, 2);
export function readBackup(text) {
  let raw;
  try { raw = JSON.parse(text); } catch { return null; }
  if (raw?.app !== 'portfolio' || !Number.isInteger(raw.v) || raw.v < 1 || raw.v > VERSION ||
      !Array.isArray(raw.items) || (raw.settings !== undefined && !record(raw.settings))) return null;
  // Import all rows or none. Silently filtering a damaged trade changes the cost of later sales.
  for (const i of raw.items) {
    if (!record(i) || typeof i.symbol !== 'string' || !cleanSymbol(i.type, i.symbol) ||
        (i.ink!==undefined && !validInk(i.ink)) ||
        (i.observations!==undefined && (!Array.isArray(i.observations) || !i.observations.every(validObservation))) ||
        (i.type !== undefined && !['stock', 'crypto'].includes(i.type)) ||
        ['note','name','group'].some(k => i[k] != null && typeof i[k] !== 'string') ||
        (i.trail != null && (!Number.isFinite(i.trail) || i.trail <= 0 || i.trail >= 100 || !cleanAmount(i.below))) ||
        ['shares','cost','above','below'].some(k => cleanAmount(i[k]) === undefined)) return null;
    if (i.trades === undefined) continue;
    if (!Array.isArray(i.trades) || cleanTrades(i.trades).length !== i.trades.length) return null;
    for (const t of i.trades) {
      if (t.d > today() || (t.p != null && (!Number.isFinite(t.p) || t.p < 0 || !Number.isFinite(t.p * t.n))) ||
          (t.fee != null && (!Number.isFinite(t.fee) || t.fee < 0 || t.p == null || t.k === 'dividend' || (t.k === 'sell' && t.fee > t.n * t.p))) ||
          (t.open !== undefined && (typeof t.open !== 'boolean' || (t.open && t.k !== 'buy'))) ||
          (t.matchDate !== undefined && typeof t.matchDate !== 'boolean')) return null;
    }
  }
  const items = cleanItems(raw.items, today(Date.parse(raw.saved) || Date.now()));
  if (items.length !== raw.items.length || items.some(i => !validLotReferences(i.trades))) return null;
  const base = defaults(), settings = {};
  for (const k of CHOICES) {
    if (!raw.settings || !Object.hasOwn(raw.settings, k)) continue;
    const value = raw.settings[k];
    if (k === 'cashLedger') {
      if (value != null && !validOpening(value,today())) return null;
      settings[k] = value && {start:value.start, opening:value.opening};
    } else if (k === 'cash' || k === 'goal') {
      const cash = cleanAmount(value);
      if (cash === undefined) return null;
      settings[k] = cash;
    } else {
      if (value === null || typeof value !== typeof base[k] || Array.isArray(value) !== Array.isArray(base[k])) return null;
      if (choices[k] && !choices[k].includes(value)) return null;
      if (k === 'screens' && !value.every(s => typeof s?.name === 'string' && ['stocks','rumors','all'].includes(s.mode) &&
        Array.isArray(s.values) && s.values.every(v => typeof v === 'string'))) return null;
      if (k === 'flows' && !value.every(validTransfer)) return null;
      if (k === 'saved' && !value.every(story)) return null;
      if (k === 'outlets' && !Object.values(value).every(b => typeof b === 'boolean')) return null;
      settings[k] = value;
    }
  }
  if (settings.cashLedger) {
    const result = linkedCash({...base,...settings,items}, today());
    if (result.error) return null;
    settings.cash = result.cash;
  }
  return {items, settings};
}

// Keep the original object for an unchanged symbol. Open trade forms and
// undo actions use that identity to detect an intervening edit.
function itemRecord({shares, cost, sum, ...record}) {
  return JSON.stringify(record);
}
function preferences({items, tab, range, syncedAt, changed, ...settings}) {
  return JSON.stringify(settings);
}

// The market each estimate is measured against. Its past prices are kept even when it is not on the list.
export const MARKET = {stock: makeItem('stock', 'SPY'), crypto: makeItem('crypto', 'BTC')};

// Quarantine damaged optional fields instead of passing them into money,
// date and chart formatting. Very old quotes may have no timestamp.
function safeQuote(q) {
  if (!(q?.price > 0) || !Number.isFinite(q.price) ||
      (q.at != null && (!Number.isFinite(q.at) || q.at <= 0 || q.at > Date.now() + 60_000))) return null;
  const quote = {...q};
  if (quote.prev != null && !(Number.isFinite(quote.prev) && quote.prev > 0)) quote.prev = null;
  if (!validBar([q.at,q.price,q.open,q.high,q.low])) {
    for (const key of ['open','high','low']) if (key in quote) quote[key] = null;
  }
  if (q.fetchedAt != null && (!Number.isFinite(q.fetchedAt) || q.fetchedAt > Date.now()+60_000)) quote.fetchedAt = 0;
  return quote;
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
  const failed = new Set();
  function write(key, value, encoded = false) {
    let serialized;
    try {
      serialized = encoded ? value() : JSON.stringify(value);
      storage.setItem(key, serialized);
      failed.delete(key);
    }
    catch { failed.add(key); }
    store.saveFailed = failed.size > 0;
    return failed.has(key) ? null : serialized;
  }
  // Prices are kept packed, because the space on the device is shared and small.
  function readHistory() {
    const out = {}, now=Date.now();
    for (const [id, h] of Object.entries(read(HISTORY) ?? {})) {
      try {
        const points = h.points ?? unpack(h);
        if (points.length && points.every((p, i) => Array.isArray(p) && Number.isFinite(p[0]) && p[0] <= now && p[0] >= -8.64e15 &&
            Number.isFinite(p[1]) && p[1] > 0 && (!i || p[0] > points[i-1][0]))) out[id] = {points, fetchedAt:h.fetchedAt, long:h.long};
      } catch { /* Fetch only the damaged symbol again. */ }
    }
    return out;
  }
  // History entries are replaced in full on save. Encode each entry once
  // while retaining the original single-key, atomic offline file format.
  const encodedHistory = new WeakMap();
  function historyFile() {
    const rows = [];
    for (const [id,h] of Object.entries(store.history)) {
      let data = encodedHistory.get(h);
      if (!data) {
        data = JSON.stringify({...pack(h.points), fetchedAt:h.fetchedAt, long:h.long});
        encodedHistory.set(h,data);
      }
      rows.push(JSON.stringify(id)+':'+data);
    }
    return '{'+rows.join(',')+'}';
  }
  // Only background market caches may wait. Edits and fills always commit
  // directly. Flush the latest objects, never a snapshot from before a removal.
  const pending = new Set();
  let timer;
  function flushPrices() {
    clearTimeout(timer);
    timer=undefined;
    for (const key of pending) {
      if (key===HISTORY) write(key,historyFile,true);
      else write(key,key===QUOTES ? store.quotes : store.facts);
    }
    pending.clear();
  }
  function savePrices(key, batch) {
    pending.add(key);
    // Encrypted portfolios already combine their durable writes in the vault.
    if (!batch || (storage.verify && key!==HISTORY)) flushPrices();
    else timer ??= setTimeout(flushPrices,100);
  }
  // Rebuild only for a replacement list. A new stock index or user list
  // never inherits an old name, quote or holding.
  let currentItems, byId, currentIndex, names;
  function find(id) {
    const items=store.state.items;
    if (items!==currentItems) {
      byId=new Map(items.map(item=>[item.id,item]));
      currentItems=items;
    }
    return byId.get(id);
  }
  function indexedName(item) {
    if (item.type!=='stock'||!store.index) return;
    if (currentIndex!==store.index) {
      names=new Map();
      for (const [symbol,name] of store.index.symbols) if (!names.has(symbol)) names.set(symbol,name);
      currentIndex=store.index;
    }
    return names.get(item.symbol);
  }
  const source = () => { try { return storage.getItem(STATE) ?? null; } catch { return null; } };
  let last = source(), archivedDay;
  const raw = read(STATE);
  let state;
  try { state = restore(raw); } catch {}
  const damaged = last !== null && (!state || raw.v > VERSION ||
    (state.cashLedger != null && (!validOpening(state.cashLedger,today()) || !Array.isArray(state.flows) ||
      !state.flows.every(validTransfer) ||
      linkedCash(state,today()).cash !== state.cash)) || (state.items.length !== raw.items.length && raw.v >= 3) ||
    state.items.some(i => !validLotReferences(i.trades)) || raw.items.some((i, j) => i?.trades !== undefined && (!Array.isArray(i.trades) ||
      i.trades.length !== state.items[j]?.trades.length)));
  // Ignore incidental refresh timestamps and navigation in other tabs.
  function signature(text) {
    if (!text) return '';
    try {
      const {syncedAt, tab, range, items, ...saved} = JSON.parse(text);
      return JSON.stringify({...saved, items: items.map(({shares, cost, sum, ...i}) => i.trades ? i : {...i, shares, cost})});
    } catch { return text; }
  }
  state ??= defaults();
  if (damaged) state = defaults();
  state.flows = Array.isArray(state.flows) ? state.flows.filter(validTransfer) : [];
  state.saved = Array.isArray(state.saved) ? state.saved.filter(story) : [];
  const valid = (key, test) => Object.fromEntries(Object.entries(read(key) ?? {}).filter(([,v]) => test(v)));
  const pairs = a => Array.isArray(a) && a.every((p,i) => Array.isArray(p) && p.length >= 2 &&
    p.every(Number.isFinite) && p[1] > 0 && Math.abs(p[0]) < 8.64e15 && (!i || a[i-1][0] < p[0]));
  const news = read(NEWS), coins = read(COINS), index = read(INDEX), seen = read(SEEN);
  const store = {
    state, damaged, conflict: false,
    outdated() {
      const current = source();
      return last !== current && signature(last) !== signature(current);
    },
    // Called on a storage event, before accepting further edits here.
    // Only adopt independent watchlist/holding changes. Settings, imports
    // with different balances and an edit to the open symbol need review.
    acceptItems(editing = null) {
      if (store.damaged || store.conflict || failed.has(STATE)) return false;
      const current = source();
      try {
        const input = JSON.parse(current);
        if (input?.v !== VERSION || !Array.isArray(input.items)) return false;
        const next = restore(input);
        if (preferences(next) !== preferences(store.state) || next.items.length !== input.items.length ||
            !Number.isSafeInteger(next.changed) || next.changed < store.state.changed) return false;
        const prior = new Map(store.state.items.map(i => [i.id, i]));
        const items = next.items.map((i,j) => {
          if (!Array.isArray(input.items[j].trades) || i.trades.length !== input.items[j].trades.length) throw Error('Incomplete record');
          const old = prior.get(i.id);
          return old && itemRecord(old) === itemRecord(i) ? old : work(i, store.facts[i.id]);
        });
        if (editing && (!prior.has(editing) || !items.includes(prior.get(editing)))) return false;
        if (current !== source()) return false;
        Object.assign(store.state, {items, changed: next.changed});
        last = current;
        return true;
      } catch { return false; }
    },
    archives() {
      const snapshots = read('pf:archives');
      return Array.isArray(snapshots) ? snapshots.filter(s => typeof s === 'string') : [];
    },
    get recovery() { return read('pf:recovery'); },
    restoreBackup(found) {
      if (store.outdated() || !found) return false;
      const items = found.items.map(i => work(i, store.facts[i.id]));
      if (found.count && items.some(i=>i.sum.lotProblem)) return false;
      const changed = store.state.changed + 1;
      const next = {...store.state, screens: [], goal: null, flows: [], cash: null, cashLedger: null, ...found.settings, items, changed, backedUp: found.count ? store.state.backedUp : {at: Date.now(), changed}};
      // Stage recovery only after validation. On a quota failure during
      // the second write keep the previous undo point if it is still ours.
      const recoveryKey='pf:recovery';
      let previous, backup, staged=false;
      try {
        const serialized = JSON.stringify(next);
        backup = damaged && store.damaged ? last : makeBackup(store.state);
        previous = storage.getItem(recoveryKey);
        storage.setItem(recoveryKey, backup);
        staged=true;
        if (store.outdated() || storage.getItem(recoveryKey)!==backup) throw Error('Concurrent edit');
        storage.setItem(STATE, serialized);
        last = serialized;
      } catch {
        try {
          if (staged && storage.getItem(recoveryKey)===backup && !store.outdated()) {
            if (previous==null) storage.removeItem(recoveryKey);
            else storage.setItem(recoveryKey,previous);
          }
        } catch { /* The staged backup still describes the current portfolio. */ }
        return false;
      }
      store.state = next;
      store.damaged = false;
      failed.delete(STATE);
      store.saveFailed = failed.size > 0;
      return true;
    },
    quotes: Object.fromEntries(Object.entries(read(QUOTES) ?? {}).map(([id,q])=>[id,safeQuote(q)]).filter(([,q])=>q)),
    history: readHistory(), // id -> {points, fetchedAt}
    facts: valid(FACTS, f => record(f) && pairs(f.splits ?? []) && pairs(f.dividends ?? []) &&
      Array.isArray(f.reports ?? []) && (f.reports ?? []).every(d=>Number.isFinite(d) && Math.abs(d) < 8.64e15) &&
      [f.shares,f.earned,f.closeAt].every(n=>n==null || Number.isFinite(n)) &&
      [f.name,f.sector,f.industry,f.country,f.about].every(n=>n==null || typeof n==='string')), // id -> {name, sector, splits, dividends, ..., revision}, or only a revision when there are none
    index: Array.isArray(index?.symbols) && index.symbols.every(p => Array.isArray(p) && p.every(s => typeof s === 'string')) ? index : null, // {symbols: [[symbol, name], ...], fetchedAt}
    coins: Array.isArray(coins?.list) && coins.list.every(c => typeof c?.symbol === 'string' && typeof c.name === 'string') ? coins : null, // {list, fetchedAt}
    news: Array.isArray(news?.items) && news.items.every(story) && Object.values(news.own ?? {}).every(n => Array.isArray(n?.items) && n.items.every(story)) ? news : null, // {items, own, fetchedAt}
    log: Object.fromEntries(Object.entries(valid(LOG, Array.isArray)).map(([id, list]) => [id,
      list.filter(p => Array.isArray(p) && p.length >= 5 && p.slice(0, 5).every(Number.isFinite) &&
        p[1] >= 0 && p[1] <= 1 && p[2] >= 0 && p[2] <= 1 && p[3] <= p[4] &&
        (p[5] == null || [21,30].includes(p[5]))).sort((a,b) => a[0]-b[0]).slice(-104)])),
    seen: Array.isArray(seen) ? seen : [], // stories already opened
    saveFailed: false,
    find, flushPrices,
    needsHistory: id => !!store.find(id) || store.state.items.some(i => MARKET[i.type].id === id),
    set(patch) {
      store.editError = null;
      // An older tab must never save its entire stale copy over newer edits.
      if (store.damaged || store.outdated()) {
        store.conflict = !store.damaged;
        store.onBlocked?.();
        return false;
      }
      if (patch.items?.some(i => i.sum?.lotProblem && i.trades !== store.find(i.id)?.trades)) return false;
      const nextLedger = 'cashLedger' in patch ? patch.cashLedger : store.state.cashLedger;
      if (nextLedger && ('items' in patch || 'cashLedger' in patch || 'cash' in patch || 'flows' in patch)) {
        const result = linkedCash({...store.state, ...patch}, today());
        if (result.error) {
          store.editError = result.error;
          store.onSaveError?.(result.error);
          return false;
        }
        patch = {...patch, cash: result.cash};
      }
      if (patch.screens || patch.saved || patch.outlets) patch.changed ??= store.state.changed + 1;
      // Avoid re-parsing five full portfolios on every edit after today's copy.
      const archiveDay=patch.changed && store.state.archive ? new Date().toISOString().slice(0,10) : null;
      const copies=archiveDay && archiveDay!==archivedDay ? store.archives() : null;
      if (copies?.length) {
        try { if (JSON.parse(copies[0]).saved?.slice(0,10)===archiveDay) archivedDay=archiveDay; }
        catch {} // Replace a damaged first entry on the next successful edit.
      }
      const prior=copies && archivedDay!==archiveDay ? makeBackup(store.state) : null;
      // Do not show, or inadvertently save later, a failed purchase.
      // Masking must still take effect locally if storage is unavailable.
      const saved = write(STATE, {...store.state, ...patch});
      if (!saved) {
        if (patch.hidden) store.state.hidden = patch.hidden;
        store.onSaveError?.();
        return false;
      }
      Object.assign(store.state, patch);
      last = saved;
      if (patch.changed) store.onEditSaved?.();
      if (prior) {
        try {
          storage.setItem('pf:archives', JSON.stringify([prior, ...copies].slice(0, 5)));
          archivedDay=archiveDay;
          store.archiveFailed=false;
        } catch { store.archiveFailed=true; }
      }
      return true;
    },
    // The user's own list changed, which is what a backup is for.
    setItems(items) { return store.set({items, changed: store.state.changed + 1}); },
    add(type, symbol, {name, shares, cost, day, fee, fx} = {}) {
      if (shares && !purchase(shares,cost,day,fee,fx).length) return null;
      const existing = store.find(idOf(type, symbol));
      if (existing) {
        if (shares && !store.edit(existing.id, {trades: cleanTrades([...existing.trades, ...purchase(shares, cost, day, fee, fx)])})) return null;
        return store.find(existing.id);
      }
      const item = work(makeItem(type, symbol, name, {trades: purchase(shares, cost, day, fee, fx)}), store.facts[idOf(type, symbol)]);
      return store.setItems([...store.state.items, item]) ? item : null;
    },
    missingStarters: () => STARTERS.filter(([type, symbol]) => !store.find(idOf(type, symbol))).length,
    addStarters() { return store.setItems([...store.state.items, ...STARTERS.map(s => makeItem(...s)).filter(i => !store.find(i.id))]); },
    edit(id, patch) { return !!store.find(id) && store.setItems(store.state.items.map(i => i.id === id ? work({...i, ...patch}, store.facts[id]) : i)); },
    convert(item,to,d,ratio,undo=false) {
      if (store.find(item.id)!==item) return null;
      const next = convertItem(item,to,d,ratio,store.facts[item.id],today(),undo);
      if (!next || store.find(next.id)) return null;
      const ready=work(next,store.facts[next.id]);
      if (ready.sum.short || ready.sum.lotProblem || !Number.isFinite(ready.shares) ||
          (ready.cost!=null && !Number.isFinite(ready.cost))) return null;
      return store.setItems(store.state.items.map(i=>i===item ? ready : i)) ? ready : null;
    },
    // Moves an item to just before another, or to the end.
    move(id, before) {
      const item = store.find(id), rest = store.state.items.filter(i => i.id !== id), at = before ? rest.findIndex(i => i.id === before) : rest.length;
      store.setItems([...rest.slice(0, at), item, ...rest.slice(at)]);
    },
    // Removes an item and returns a function that puts it back where it was, saved prices included.
    takeOut(id) {
      const at = store.state.items.findIndex(i => i.id === id), item = store.state.items[at], quote = store.quotes[id], past = store.history[id], facts = store.facts[id];
      if (at < 0 || !store.replace(store.state.items.filter(i => i.id !== id))) return null;
      return () => {
        if (store.find(id)) return;
        if (!store.setItems([...store.state.items.slice(0, at), item, ...store.state.items.slice(at)])) return;
        if (quote) store.saveQuote(id, quote);
        if (facts) { store.facts[id] = facts; write(FACTS, store.facts); }
        if (past) store.saveHistory(id, past.points, past.fetchedAt, past.long);
      };
    },
    // Swaps the whole list and drops saved prices nothing uses any more.
    replace(items) {
      if (store.damaged || store.outdated()) return false;
      if (!store.setItems(items.map(i => work(i, store.facts[i.id])))) return false;
      for (const id of Object.keys(store.quotes)) if (!store.find(id)) delete store.quotes[id];
      for (const kept of [store.history, store.facts]) for (const id of Object.keys(kept)) if (!store.needsHistory(id)) delete kept[id];
      write(QUOTES, store.quotes);
      write(FACTS, store.facts);
      savePrices(HISTORY);
      return true;
    },
    saveQuote(id, quote, batch=false) {
      const old = store.quotes[id];
      quote = safeQuote(quote);
      if (!store.find(id) || !quote) return false;
      if (old?.at && (!Number.isFinite(quote.at) || quote.at < old.at || (quote.at === old.at && quote.closing && !old.closing))) return false;
      store.quotes[id] = quote;
      savePrices(QUOTES,batch);
      return true;
    },
    saveHistory(id, points, fetchedAt, long = store.history[id]?.long, batch=false) {
      if (!store.needsHistory(id)) return;
      store.history[id] = {points: thin(points), fetchedAt, long};
      savePrices(HISTORY,batch);
    },
    // One daily file. A live price that is newer than its close is kept.
    saveDaily(id, got, revision, now, batch=false) {
      if (!store.needsHistory(id)) return;
      // A missing file must not undo a split, even after restarting offline.
      if (got && store.facts[id]?.closeAt > got.quote.at) return;
      store.facts[id] = got ? {...got.facts, closeAt: got.quote.at, revision} : {...store.facts[id], revision};
      savePrices(FACTS,batch);
      if (!got) return;
      // New splits and dividends change what is held.
      store.state.items = store.state.items.map(i => i.id === id ? work(i, store.facts[id]) : i);
      const old = store.history[id], last = got.points.at(-1)[0];
      store.history[id] = {points: join(got.points, (old?.points ?? []).filter(p => p[0] > last)), fetchedAt: old?.fetchedAt ?? 0, long: true};
      savePrices(HISTORY,batch);
      store.saveQuote(id, {...got.quote, fetchedAt: now},batch);
    },
    saveIndex(symbols, fetchedAt) { if (Array.isArray(symbols) && symbols.length) { store.index = {symbols, fetchedAt}; write(INDEX, store.index); } },
    nameOf: item => item.name && item.name !== item.name.toUpperCase() ? item.name : store.facts[item.id]?.name ?? indexedName(item) ?? item.name,
    saveLog(log) { store.log = log; write(LOG, log); },
    markSeen(...urls) {
      const fresh = [...new Set(urls)].filter(url => !store.seen.includes(url));
      if (!fresh.length) return true;
      const next = [...store.seen, ...fresh].slice(-400);
      if (!write(SEEN, next)) return false;
      store.seen = next;
      return true;
    },
    // A target was reached. Not a change of the person's own, so it doesn't count toward a backup.
    mark(id, hit) { return store.set({items: store.state.items.map(i => i.id === id ? {...i, hit} : i)}); },
    saveNews(news) { store.news = news; write(NEWS, news); },
    saveCoins(list, fetchedAt) { store.coins = {list, fetchedAt}; write(COINS, store.coins); },
  };
  store.state.items = store.state.items.map(i => work(i, store.facts[i.id]));
  return store;
}
