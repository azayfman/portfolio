// What someone owns, worked out from their buys, sales and dividends.
// A trade is {k: 'buy' | 'sell' | 'dividend', d: day as midnight UTC, n: amount, p: price each}, or {k: 'dividend', d, n: dollars}.
// "open" marks an amount that was typed in with no date. It counts from the day it was entered.
const DAY = 86_400_000;
export const KINDS = {buy: 'Bought', sell: 'Sold', dividend: 'Dividend'};
export const today = (now = Date.now()) => { const d = new Date(now); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()); };

export function cleanTrades(list) {
  if (!Array.isArray(list)) return [];
  return list.filter(t => t && Object.hasOwn(KINDS, t.k) && Number.isFinite(t.d) && t.n > 0 && Number.isFinite(t.n))
    .map(t => ({k: t.k, d: Math.floor(t.d / DAY) * DAY, n: t.n, p: t.k !== 'dividend' && Number.isFinite(t.p) && t.p >= 0 && t.p !== null ? t.p : null, ...(t.open && {open: true})}))
    .sort((a, b) => a.d - b.d || (a.k === 'sell') - (b.k === 'sell'));
}

// How many of today's shares one share from that day has become.
export const splitSince = (day, splits = []) => splits.reduce((n, [d, ratio]) => d > day ? n * ratio : n, 1);

// Everything below is in today's shares. Cost is the average of what is still held, and is null when any buy has no price.
// Dividends are what the company paid on the shares held at the time, unless some were entered by hand.
export function settle(trades, facts) {
  const splits = facts?.splits ?? [], own = trades.some(t => t.k === 'dividend');
  let shares = 0, cost = 0, known = true, realized = 0, sold = 0, bought = 0, dividends = 0, short = false, next = 0;
  const paid = own ? [] : facts?.dividends ?? [];
  const collect = until => { for (; next < paid.length && paid[next][0] <= until; next++) dividends += shares * paid[next][1]; };
  for (const t of trades) {
    collect(t.d); // shares bought on the day itself come too late for that dividend
    if (t.k === 'dividend') { dividends += t.n; continue; }
    const ratio = splitSince(t.d, splits), n = t.n * ratio, p = t.p === null ? null : t.p / ratio;
    if (t.k === 'buy') {
      if (shares < 1e-9) { shares = cost = 0; known = true; } // starting again after selling everything
      shares += n;
      if (p === null) known = false; else { cost += n * p; bought += n * p; }
    } else {
      if (n > shares * (1 + 1e-9)) short = true;
      const out = Math.min(n, shares), each = shares ? cost / shares : 0;
      if (known && p !== null) { realized += out * (p - each); sold += out * p; }
      cost -= out * each;
      shares -= out;
      if (shares < 1e-9) shares = 0;
    }
  }
  collect(Infinity);
  return {shares: +shares.toPrecision(12) || null, cost: shares && known ? +(cost / shares).toPrecision(12) : null, realized, sold, bought, dividends, short, since: trades[0]?.d ?? null, splits: trades.length ? splits.filter(([d]) => d > trades[0].d) : []};
}

// A live price that suddenly sits at a neat fraction of the last close is usually a split the daily files don't have yet.
export function looksSplit(quote, points) {
  if (!quote || quote.closing || !points?.length) return null;
  const before = points.filter(p => p[0] < quote.at - DAY / 2).at(-1)?.[1], ratio = before / quote.price;
  if (!(ratio > 1.8 || ratio < 1 / 1.8)) return null;
  // The source's own "previous close" is adjusted, so a real fall shows up in the day's change and a split does not.
  if (quote.prev && Math.abs(quote.price / quote.prev - 1) > .25) return null;
  const n = Math.round(ratio > 1 ? ratio : 1 / ratio);
  return Math.abs((ratio > 1 ? ratio : 1 / ratio) / n - 1) < .12 ? (ratio > 1 ? `${n}-for-1` : `1-for-${n}`) : null;
}

// The same money, on the same days, in the market instead: what those buys would be worth now, less what the sales took out.
// Only for holdings whose every trade has a date and a price. Null when prices don't reach back that far.
export function sameMoney(lists, market) {
  if (!market?.length) return null;
  let units = 0, put = 0;
  for (const t of lists.flat().sort((a, b) => a.d - b.d)) {
    if (t.k === 'dividend') continue;
    if (t.open || t.p === null || t.d < market[0][0] - 5 * DAY) return null;
    const at = market.filter(p => p[0] <= t.d).at(-1)?.[1] ?? market[0][1], money = t.n * t.p * (t.k === 'buy' ? 1 : -1);
    units += money / at;
    put += money;
  }
  return units > 0 ? {gain: units * market.at(-1)[1] - put} : null;
}
