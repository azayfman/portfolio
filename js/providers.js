import {marketDay, stockSession} from './market.js';
import {bucketBars, candle, validBar} from './bars.js';
// Where prices come from. A provider turns a symbol into one quote:
//   {price, prev, open, high, low, at}   at = when the market set the price, in ms
// To add a source, write another function like these and list it in PROVIDERS.
// A new host must also be added to connect-src in index.html.

// kind: network (try again soon) | limit (slow down) | key (missing or refused) | denied (plan restriction) | unknown (no such symbol)
export class QuoteError extends Error {
  constructor(kind, message = kind) { super(message); this.kind = kind; }
}

// Share each API quota across charts, search, news, earnings and background refreshes.
// Only retain the active key per service. Unauthenticated requests have separate limits.
const usage = new Map();
function reserve(url) {
  if (!url.startsWith('https://finnhub.io/') && !url.startsWith('https://api.twelvedata.com/')) return;
  const {hostname, searchParams} = new URL(url);
  const key = searchParams.get('token') ?? searchParams.get('apikey');
  if (!key) return;
  const now = Date.now(), prior = usage.get(hostname);
  const calls = prior?.key === key ? prior.calls.filter(t => now - t < 60_000) : [];
  if (calls.length >= (hostname === 'finnhub.io' ? 60 : 8)) throw new QuoteError('limit');
  calls.push(now);
  usage.set(hostname, {key, calls});
}

// Gives up after 10 seconds, or as soon as the caller's signal says to.
export async function getJSON(url, outer) {
  if (outer?.aborted) throw new QuoteError('network');
  reserve(url);
  const stop = new AbortController(), abort = () => stop.abort(), timer = setTimeout(abort, 10_000);
  outer?.addEventListener('abort', abort);
  try { return await request(url, stop.signal); }
  finally { clearTimeout(timer); outer?.removeEventListener('abort', abort); }
}

async function request(url, signal) {
  let res;
  try { res = await fetch(url, {signal, cache: 'no-store', credentials: 'omit'}); }
  catch { throw new QuoteError('network'); }
  if (res.status === 401) throw new QuoteError('key');
  if (res.status === 403) throw new QuoteError('denied');
  if (res.status === 404) throw new QuoteError('unknown');
  if (res.status === 429) throw new QuoteError('limit');
  if (!res.ok) throw new QuoteError('network');
  try { return await res.json(); } catch { throw new QuoteError('network'); }
}

const num = v => !['string', 'number'].includes(typeof v) || !String(v).trim() || !Number.isFinite(+v) ? null : +v;

const positive = value => num(value) > 0 ? +value : null;
function quote(price, prev, open, high, low, at) {
  const valid = validBar([at, price, open, high, low]);
  return {price, prev, open: valid ? open : null, high: valid ? high : null, low: valid ? low : null, at};
}

// US stocks and ETFs. Free key, 60 requests a minute. Its CORS rules only allow the key in the address.
async function finnhub(symbol, {key, signal}) {
  if (!key) throw new QuoteError('key');
  const q = await getJSON(`https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(symbol)}&token=${encodeURIComponent(key)}`, signal);
  if (!positive(q.c)) throw new QuoteError('unknown'); // Finnhub answers zeros for a symbol it does not have
  const at = positive(q.t) * 1000;
  if (!at || at > Date.now() + 60_000) throw new QuoteError('network');
  return quote(+q.c, positive(q.pc), positive(q.o), positive(q.h), positive(q.l), at);
}

// Crypto in US dollars. No key. There is no closing bell, so "prev" is the price 24 hours ago.
async function coinbase(symbol, {signal}) {
  const q = await getJSON(`https://api.exchange.coinbase.com/products/${encodeURIComponent(symbol)}-USD/stats`, signal);
  if (!positive(q.last)) throw new QuoteError('unknown');
  return quote(+q.last, positive(q.open), positive(q.open), positive(q.high), positive(q.low), Date.now());
}

export const PROVIDERS = {stock: finnhub, crypto: coinbase};
export const getQuote = (item, options) => PROVIDERS[item.type](item.symbol, options);

// ---- daily closing prices for charts: [[day, close], ...], oldest first ----
const DAY = 86_400_000;

async function coinbaseHistory(symbol, {signal}) {
  const url = `https://api.exchange.coinbase.com/products/${encodeURIComponent(symbol)}-USD/candles?granularity=86400`;
  const rows = await getJSON(url, signal); // newest first, about 350 days
  if (!Array.isArray(rows) || !rows.length) throw new QuoteError('unknown');
  if (rows.length >= 300) { // a second, short request completes the year
    const end = rows.at(-1)[0] * 1000 - DAY, start = Date.now() - 366 * DAY;
    if (end > start) rows.push(...await getJSON(`${url}&start=${new Date(start).toISOString()}&end=${new Date(end).toISOString()}`, signal));
  }
  return tidy(rows.map(r => candle(r[0] * 1000, num(r[4]), num(r[3]), num(r[2]), num(r[1]), num(r[5]))));
}

// Finnhub charges for past prices, so stock charts use Twelve Data. Free key, 8 requests a minute and 800 a day.
// Limit dash aliases to known US share classes. Preferred issues can use
// punctuation to distinguish different securities.
const usTicker = symbol => /^(BRK|BF)-[AB]$/.test(symbol) ? symbol.replace('-', '.') : symbol;
function checkListing(meta, symbol) {
  if ((meta?.symbol && usTicker(meta.symbol)!==usTicker(symbol)) ||
      (meta?.currency && meta.currency!=='USD') ||
      (meta?.country && meta.country!=='United States')) throw new QuoteError('unknown');
}

async function twelveHistory(symbol, {chartKey, signal, long}) {
  if (!chartKey) throw new QuoteError('key');
  const r = await getJSON(`https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(usTicker(symbol))}&country=United%20States&interval=1day&outputsize=${long ? 5000 : 300}&apikey=${encodeURIComponent(chartKey)}`, signal);
  if (r.status === 'error') throw new QuoteError({401: 'key', 403: 'denied', 429: 'limit'}[r.code] ?? (r.code >= 500 ? 'network' : 'unknown'));
  checkListing(r.meta,symbol);
  if (!r.values?.length) throw new QuoteError('unknown');
  return tidy(r.values.map(v => candle(Date.parse(v.datetime.slice(0, 10)), num(v.close), num(v.open), num(v.high), num(v.low), num(v.volume))));
}

const tidy = points => [...new Map(points.filter(p => Number.isFinite(p[0]) && p[0] > 0 && p[0] <= Date.now() + 60_000 && p[1] > 0).map(p => [p[0], p])).values()].sort((a, b) => a[0] - b[0]);
export const getHistory = (item, options) => (item.type === 'crypto' ? coinbaseHistory : twelveHistory)(item.symbol, options);

// Every year a coin has traded, a page of 300 days at a time. Asked for only when someone opens a long chart.
export async function getLong(item, {signal} = {}) {
  const out = [];
  for (let end = Date.now() - 300 * DAY, empty = 0; end > Date.UTC(2014, 0, 1) && empty < 2; end -= 300 * DAY) {
    const rows = await getJSON(`https://api.exchange.coinbase.com/products/${encodeURIComponent(item.symbol)}-USD/candles?granularity=86400&start=${new Date(end - 299 * DAY).toISOString()}&end=${new Date(end).toISOString()}`, signal);
    if (Array.isArray(rows) && rows.length) { empty = 0; out.push(...rows.map(r => candle(r[0] * 1000, num(r[4]), num(r[3]), num(r[2]), num(r[1]), num(r[5])))); } else empty++;
  }
  return tidy(out);
}

export const intervals = {stock:[1,2,5,10,15,30],crypto:[5,10,15,30,60]};
// Stock candles use the most recent New York trading date. Crypto uses a rolling day.
export async function getToday(item, {chartKey, signal, minutes=15, extended=false} = {}) {
  if (!intervals[item.type]?.includes(minutes)) throw new QuoteError('unknown');
  const step=minutes===2?1:minutes===10?5:item.type==='crypto' && minutes===30?15:minutes;
  const resample=points=>step===minutes ? points : bucketBars(points,minutes,step);
  if (item.type === 'crypto') {
    const rows = await getJSON(`https://api.exchange.coinbase.com/products/${encodeURIComponent(item.symbol)}-USD/candles?granularity=${step*60}`, signal);
    return resample(tidy(rows.map(r => candle(r[0] * 1000, num(r[4]), num(r[3]), num(r[2]), num(r[1]), num(r[5])))).filter(p => p[0] > Date.now() - DAY));
  }
  if (!chartKey) throw new QuoteError('key');
  const r = await getJSON(`https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(usTicker(item.symbol))}&country=United%20States&interval=${step}min&outputsize=${Math.ceil((extended ? 960 : 390)/step)}${extended ? '&prepost=true' : ''}&timezone=UTC&apikey=${encodeURIComponent(chartKey)}`, signal);
  if (r.status === 'error') throw new QuoteError({401: 'key', 403: 'denied', 429: 'limit'}[r.code] ?? 'unknown');
  checkListing(r.meta,item.symbol);
  const points = tidy((r.values ?? []).map(v => candle(Date.parse(v.datetime.replace(' ', 'T') + 'Z'), num(v.close), num(v.open), num(v.high), num(v.low), num(v.volume))));
  const usable=points.filter(([at])=>{
    const period=stockSession(at);
    return period && (extended || period==='Regular');
  });
  if (!usable.length) throw new QuoteError('unknown');
  const session=marketDay(usable.at(-1)[0]);
  return resample(usable.filter(p=>marketDay(p[0])===session));
}

// The next earnings report, as midnight UTC, or null when none is announced.
export async function nextReport(symbol, {key, signal}) {
  const day = ms => new Date(ms).toISOString().slice(0, 10);
  const start=marketDay(Date.now()),end=start+120*DAY;
  const r = await getJSON(`https://finnhub.io/api/v1/calendar/earnings?symbol=${encodeURIComponent(symbol)}&from=${day(start)}&to=${day(end)}&token=${encodeURIComponent(key)}`, signal);
  const days = (r.earningsCalendar ?? []).filter(e => e?.symbol === symbol && typeof e.date==='string' && Date.parse(e.date)>=start && Date.parse(e.date)<=end && day(Date.parse(e.date))===e.date).map(e => Date.parse(e.date)).sort((a, b) => a - b);
  return days[0] ?? null;
}

// ---- search by name: [{symbol, name}] ----
export async function searchStocks(text, {key, signal}) {
  if (!key) throw new QuoteError('key');
  const r = await getJSON(`https://finnhub.io/api/v1/search?q=${encodeURIComponent(text)}&exchange=US&token=${encodeURIComponent(key)}`, signal);
  return (r.result ?? []).map(x => ({symbol: x.symbol, name: x.description}));
}

// The same without a key, from Twelve Data. Ordered with US listings first and one entry per symbol.
export async function searchOpen(text, {signal} = {}) {
  const r = await getJSON(`https://api.twelvedata.com/symbol_search?symbol=${encodeURIComponent(text)}&outputsize=30`, signal);
  const seen = new Set();
  return (r.data ?? []).filter(x => x.country === 'United States' && !seen.has(x.symbol) && seen.add(x.symbol)).map(x => ({symbol: x.symbol, name: x.instrument_name}));
}

// Every coin Coinbase prices in dollars. Small enough to keep on the device, so finding a coin works offline.
export async function listCoins(signal) {
  const [products, currencies] = await Promise.all(['products', 'currencies'].map(x => getJSON(`https://api.exchange.coinbase.com/${x}`, signal)));
  const names = new Map(currencies.map(c => [c.id, c.name]));
  return products.filter(p => p.quote_currency === 'USD' && p.status === 'online').map(p => ({symbol: p.base_currency, name: names.get(p.base_currency) ?? p.base_currency}));
}

export function matchCoins(coins, text) {
  const q = text.trim().toLowerCase();
  if (!q) return [];
  const rank = c => { const s = c.symbol.toLowerCase(), n = c.name.toLowerCase(); return s === q ? 0 : n === q ? 1 : s.startsWith(q) ? 2 : n.startsWith(q) ? 3 : n.includes(q) ? 4 : 9; };
  return coins.map(c => [rank(c), c]).filter(r => r[0] < 9).sort((a, b) => a[0] - b[0]).map(r => r[1]);
}

// Headlines about one company from the past week.
export async function companyNews(symbol, {key, signal}) {
  const day = ms => new Date(ms).toISOString().slice(0, 10);
  const list = await getJSON(`https://finnhub.io/api/v1/company-news?symbol=${encodeURIComponent(symbol)}&from=${day(Date.now() - 7 * DAY)}&to=${day(Date.now())}&token=${encodeURIComponent(key)}`, signal);
  return list.slice(0, 15).map(n => ({t: n.headline, u: n.url, s: n.source, k: 'news', at: n.datetime * 1000, tags: [symbol]}));
}

// Manual requests and optional rate-limited fallback share the chart quota.
export async function alternateQuote(symbol, chartKey, signal) {
  if (!chartKey) throw new QuoteError('key');
  const params=new URLSearchParams({symbol:usTicker(symbol),country:'United States',apikey:chartKey});
  const r=await getJSON('https://api.twelvedata.com/quote?'+params,signal);
  if (r?.status==='error') throw new QuoteError({401:'key',403:'denied',429:'limit'}[r.code] ?? 'unknown');
  checkListing(r,symbol);
  const at=positive(r?.timestamp)*1000;
  if (!positive(r?.close) || usTicker(r.symbol)!==usTicker(symbol) || r.currency!=='USD' || !at || at>Date.now()+60000) throw new QuoteError('unknown');
  return {...quote(+r.close,positive(r.previous_close),positive(r.open),positive(r.high),positive(r.low),at),
    provider:'Twelve Data',fetchedAt:Date.now()};
}

// Independent calls because recommendation and target entitlements may differ.
export async function analystData(symbol,key,kind) {
  if (!key) throw new QuoteError('key');
  const path=['ratings','ratingHistory'].includes(kind)?'recommendation':'price-target';
  const query=new URLSearchParams({symbol,token:key});
  const result=await getJSON('https://finnhub.io/api/v1/stock/'+path+'?'+query);
  const dated=s=>typeof s==='string' && /^\d{4}-\d{2}-\d{2}$/.test(s) &&
    Date.parse(s)<=Date.now() && new Date(s).toISOString().slice(0,10)===s;
  if (['ratings','ratingHistory'].includes(kind) && Array.isArray(result)) {
    const counts=['strongBuy','buy','hold','sell','strongSell'];
    const valid=result.filter(r=>r?.symbol===symbol && dated(r.period) &&
      counts.every(k=>Number.isSafeInteger(r[k]) && r[k]>=0) && counts.some(k=>r[k]>0));
    if (valid.length) {
      valid.sort((a,b)=>b.period.localeCompare(a.period));
      if (kind==='ratings') return valid[0];
      const seen=new Set();
      return valid.filter(r=>!seen.has(r.period) && seen.add(r.period)).slice(0,6);
    }
  }
  if (kind==='targets' && result?.symbol===symbol && dated(String(result.lastUpdated).slice(0,10))) {
    const {targetLow:lo,targetMedian:mid,targetMean:mean,targetHigh:hi}=result;
    if ([lo,mid,mean,hi].every(n=>Number.isFinite(n) && n>0) &&
        lo<=mid && mid<=hi && lo<=mean && mean<=hi) return result;
  }
  throw new QuoteError('unknown');
}

// Show reported P/S transactions individually. Form 4 awards, withholding,
// gifts and exercises must not be mistaken for discretionary buys or sales.
export async function insiderTrades(symbol,key) {
  if (!key) throw new QuoteError('key');
  const query=new URLSearchParams({symbol,token:key});
  const result=await getJSON('https://finnhub.io/api/v1/stock/insider-transactions?'+query);
  if (result?.symbol!==symbol || !Array.isArray(result.data)) throw new QuoteError('unknown');
  const dated=s=>typeof s==='string' && /^\d{4}-\d\d-\d\d$/.test(s) &&
    Date.parse(s)<=Date.now() && new Date(s).toISOString().slice(0,10)===s;
  return result.data.filter(r=>r?.symbol===symbol && typeof r.name==='string' && r.name.trim() &&
    dated(r.transactionDate) && dated(r.filingDate) && r.filingDate>=r.transactionDate &&
    Number.isFinite(r.change) && Number.isFinite(r.transactionPrice) && r.transactionPrice>0 &&
    ((r.transactionCode==='P' && r.change>0) || (r.transactionCode==='S' && r.change<0)))
    .sort((a,b)=>b.transactionDate.localeCompare(a.transactionDate)).slice(0,20);
}
