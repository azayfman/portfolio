import {candle} from './bars.js';
// Where prices come from. A provider turns a symbol into one quote:
//   {price, prev, open, high, low, at}   at = when the market set the price, in ms
// To add a source, write another function like these and list it in PROVIDERS.
// A new host must also be added to connect-src in index.html.

// kind: network (try again soon) | limit (slow down) | key (missing or refused) | unknown (no such symbol)
export class QuoteError extends Error {
  constructor(kind, message = kind) { super(message); this.kind = kind; }
}

// Gives up after 10 seconds, or as soon as the caller's signal says to.
export async function getJSON(url, outer) {
  const stop = new AbortController(), abort = () => stop.abort(), timer = setTimeout(abort, 10_000);
  if (outer?.aborted) abort();
  outer?.addEventListener('abort', abort);
  try { return await request(url, stop.signal); }
  finally { clearTimeout(timer); outer?.removeEventListener('abort', abort); }
}

async function request(url, signal) {
  let res;
  try { res = await fetch(url, {signal, cache: 'no-store', credentials: 'omit'}); }
  catch { throw new QuoteError('network'); }
  if (res.status === 401) throw new QuoteError('key');
  if (res.status === 403 || res.status === 404) throw new QuoteError('unknown');
  if (res.status === 429) throw new QuoteError('limit');
  if (!res.ok) throw new QuoteError('network');
  try { return await res.json(); } catch { throw new QuoteError('network'); }
}

const num = v => v === null || v === undefined || v === '' || !Number.isFinite(+v) ? null : +v;

// US stocks and ETFs. Free key, 60 requests a minute. Its CORS rules only allow the key in the address.
async function finnhub(symbol, {key, signal}) {
  if (!key) throw new QuoteError('key');
  const q = await getJSON(`https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(symbol)}&token=${encodeURIComponent(key)}`, signal);
  if (!num(q.c)) throw new QuoteError('unknown'); // Finnhub answers zeros for a symbol it does not have
  return {price: num(q.c), prev: num(q.pc) || null, open: num(q.o), high: num(q.h), low: num(q.l), at: q.t ? q.t * 1000 : Date.now()};
}

// Crypto in US dollars. No key. There is no closing bell, so "prev" is the price 24 hours ago.
async function coinbase(symbol, {signal}) {
  const q = await getJSON(`https://api.exchange.coinbase.com/products/${encodeURIComponent(symbol)}-USD/stats`, signal);
  if (!num(q.last)) throw new QuoteError('unknown');
  return {price: num(q.last), prev: num(q.open) || null, open: num(q.open), high: num(q.high), low: num(q.low), at: Date.now()};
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
  return tidy(rows.map(r => candle(r[0] * 1000, num(r[4]), num(r[3]), num(r[2]), num(r[1]))));
}

// Finnhub charges for past prices, so stock charts use Twelve Data. Free key, 8 requests a minute and 800 a day.
async function twelveHistory(symbol, {chartKey, signal, long}) {
  if (!chartKey) throw new QuoteError('key');
  const r = await getJSON(`https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(symbol)}&interval=1day&outputsize=${long ? 5000 : 300}&apikey=${encodeURIComponent(chartKey)}`, signal);
  if (r.status === 'error') throw new QuoteError({401: 'key', 429: 'limit'}[r.code] ?? (r.code >= 500 ? 'network' : 'unknown'));
  if (!r.values?.length) throw new QuoteError('unknown');
  return tidy(r.values.map(v => candle(Date.parse(v.datetime.slice(0, 10)), num(v.close), num(v.open), num(v.high), num(v.low))));
}

const tidy = points => [...new Map(points.filter(p => p[0] && p[1]).map(p => [p[0], p])).values()].sort((a, b) => a[0] - b[0]);
export const getHistory = (item, options) => (item.type === 'crypto' ? coinbaseHistory : twelveHistory)(item.symbol, options);

// Every year a coin has traded, a page of 300 days at a time. Asked for only when someone opens a long chart.
export async function getLong(item, {signal} = {}) {
  const out = [];
  for (let end = Date.now() - 300 * DAY, empty = 0; end > Date.UTC(2014, 0, 1) && empty < 2; end -= 300 * DAY) {
    const rows = await getJSON(`https://api.exchange.coinbase.com/products/${encodeURIComponent(item.symbol)}-USD/candles?granularity=86400&start=${new Date(end - 299 * DAY).toISOString()}&end=${new Date(end).toISOString()}`, signal);
    if (Array.isArray(rows) && rows.length) { empty = 0; out.push(...rows.map(r => candle(r[0] * 1000, num(r[4]), num(r[3]), num(r[2]), num(r[1])))); } else empty++;
  }
  return tidy(out);
}

// Today in steps of 15 minutes: [[time, price], ...]. For stocks that is the latest trading day.
export async function getToday(item, {chartKey, signal} = {}) {
  if (item.type === 'crypto') {
    const rows = await getJSON(`https://api.exchange.coinbase.com/products/${encodeURIComponent(item.symbol)}-USD/candles?granularity=900`, signal);
    return tidy(rows.map(r => candle(r[0] * 1000, num(r[4]), num(r[3]), num(r[2]), num(r[1])))).filter(p => p[0] > Date.now() - DAY);
  }
  if (!chartKey) throw new QuoteError('key');
  const r = await getJSON(`https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(item.symbol)}&interval=15min&outputsize=26&timezone=UTC&apikey=${encodeURIComponent(chartKey)}`, signal);
  if (r.status === 'error') throw new QuoteError({401: 'key', 429: 'limit'}[r.code] ?? 'unknown');
  const points = tidy((r.values ?? []).map(v => candle(Date.parse(v.datetime.replace(' ', 'T') + 'Z'), num(v.close), num(v.open), num(v.high), num(v.low))));
  return points.filter(p => p[0] > (points.at(-1)?.[0] ?? 0) - DAY / 2);
}

// The next earnings report, as midnight UTC, or null when none is announced.
export async function nextReport(symbol, {key, signal}) {
  const day = ms => new Date(ms).toISOString().slice(0, 10);
  const r = await getJSON(`https://finnhub.io/api/v1/calendar/earnings?symbol=${encodeURIComponent(symbol)}&from=${day(Date.now())}&to=${day(Date.now() + 120 * DAY)}&token=${encodeURIComponent(key)}`, signal);
  const days = (r.earningsCalendar ?? []).filter(e => e.symbol === symbol).map(e => Date.parse(e.date)).filter(Boolean).sort((a, b) => a - b);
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
