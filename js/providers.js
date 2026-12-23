// Where prices come from. A provider turns a symbol into one quote:
//   {price, prev, open, high, low, at}   at = when the market set the price, in ms
// To add a source, write another function like these and list it in PROVIDERS.
// A new host must also be added to connect-src in index.html.

// kind: network (try again soon) | limit (slow down) | key (missing or refused) | unknown (no such symbol)
export class QuoteError extends Error {
  constructor(kind, message = kind) { super(message); this.kind = kind; }
}

async function getJSON(url, signal) {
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
