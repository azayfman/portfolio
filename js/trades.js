// What someone owns, worked out from their buys, sales and dividends.
// A trade is {k: 'buy' | 'sell' | 'dividend', d: day as midnight UTC, n: amount, p: price each}, or {k: 'dividend', d, n: dollars}.
// "open" marks an amount that was typed in with no date. It counts from the day it was entered.
const DAY = 86_400_000;
export const KINDS = {buy: 'Bought', sell: 'Sold', dividend: 'Dividend'};
export const today = (now = Date.now()) => { const d = new Date(now); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()); };

export function cleanTrades(list) {
  if (!Array.isArray(list)) return [];
  return list.filter(t => t && Object.hasOwn(KINDS, t.k) && Number.isFinite(t.d) && Math.abs(t.d) <= 8.64e15 && t.n > 0 && Number.isFinite(t.n))
    .map(t => ({k: t.k, d: Math.floor(t.d / DAY) * DAY, n: t.n, p: t.k !== 'dividend' && Number.isFinite(t.p) && t.p >= 0 && t.p !== null ? t.p : null, ...(t.open && {open: true})}))
    .sort((a, b) => a.d - b.d || (a.k === 'sell') - (b.k === 'sell'));
}

// How many of today's shares one share from that day has become.
export const splitSince = (day, splits = []) => splits.reduce((n, [d, ratio]) => d > day ? n * ratio : n, 1);

export const splitLabel = ratio => ratio >= 1 ? `${+ratio.toFixed(4)}-for-1` : `1-for-${+(1 / ratio).toFixed(4)}`;

// Count actual cash paid once, in the original units on each trade.
// Selling shares or splitting them never changes a past purchase.
export function spending(items) {
  let gross = 0, proceeds = 0, basis = 0, buys = 0, missing = 0, incomplete = false, unknownBasis = false;
  for (const item of items) {
    if (item.shares && item.cost == null) unknownBasis = true;
    else if (item.shares) basis += item.shares * item.cost;
    if (item.sum?.short) incomplete = true;
    for (const {k, n, p} of item.trades) {
      if (k === 'buy') {
        buys++;
        if (p == null) missing++;
        else gross += n * p;
      } else if (k === 'sell') {
        if (p == null) incomplete = true;
        else proceeds += n * p;
      }
    }
  }
  return {buys, missing, gross, net: incomplete || missing ? null : gross - proceeds,
    basis: unknownBasis ? null : basis};
}

// Everything below is in today's shares. Cost is the average of what is still held, and is null when any buy has no price.
// Dividends are what the company paid on the shares held at the time, unless some were entered by hand.
export function settle(trades, facts, record) {
  const splits = facts?.splits ?? [], own = trades.some(t => t.k === 'dividend');
  let missingSales = 0, sales = 0, shares = 0, cost = 0, known = true, realized = 0, sold = 0, bought = 0, dividends = 0, short = false, next = 0;
  let splitIndex = 0;
  const applied = [];
  const paid = own ? [] : facts?.dividends ?? [];
  // The activity view can collect individual rows without saving a second copy of every trade.
  const collect = until => {
    // Trades on a split date are already in post-split shares. A split
    // between selling out and reopening a position changes no shares.
    for (; splitIndex < splits.length && splits[splitIndex][0] <= until; splitIndex++) {
      if (shares) applied.push(splits[splitIndex]);
    }
    for (; next < paid.length && paid[next][0] <= until; next++) {
      if (!shares) continue;
      const [d, perShare] = paid[next], n = shares * perShare;
      dividends += n;
      record?.({k: 'dividend', d, n, automatic: true, amount: n});
    }
  };
  for (const t of trades) {
    collect(t.d); // shares bought on the day itself come too late for that dividend
    if (t.k === 'dividend') { dividends += t.n; record?.({...t, amount: t.n}); continue; }
    const amount = t.p === null ? null : t.n * t.p;
    const ratio = splitSince(t.d, splits), n = t.n * ratio, p = t.p === null ? null : t.p / ratio;
    if (t.k === 'buy') {
      if (!shares) { cost = 0; known = true; } // starting again after selling everything
      shares += n;
      record?.({...t, amount, shares});
      if (p === null) known = false; else { cost += n * p; bought += n * p; }
    } else {
      if (n > shares * (1 + 1e-9)) short = true;
      const out = Math.min(n, shares), each = shares ? cost / shares : 0;
      const profit = known && p !== null && !short ? out * (p - each) : null;
      sales++;
      if (profit !== null) realized += profit; else missingSales++;
      if (p !== null) sold += out * p;
      cost -= out * each;
      shares -= out;
      if (shares <= out * Number.EPSILON * 8) shares = 0;
      record?.({...t, amount, profit, shares});
    }
  }
  collect(Infinity);
  return {shares: +shares.toPrecision(12) || null, cost: shares && known ? +(cost / shares).toPrecision(12) : null, realized, sales, missingSales, sold, bought, dividends, short, since: trades[0]?.d ?? null, splits: applied};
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
    if (t.open || t.p === null || t.d > market.at(-1)[0] || t.d < market[0][0] - 5 * DAY) return null;
    const at = market.filter(p => p[0] <= t.d).at(-1)?.[1] ?? market[0][1], money = t.n * t.p * (t.k === 'buy' ? 1 : -1);
    units += money / at;
    if (units < -1e-9) return null; // the hypothetical account cannot fund this sale
    put += money;
  }
  return units > 0 ? {gain: units * market.at(-1)[1] - put} : null;
}

// Calculate the full history before filtering, so a sale still knows the cost of last year's buys.
export function activity(items, facts) {
  const rows = [];
  for (const {id, symbol, type, trades} of items) {
    if (!trades.length) continue;
    const sum = settle(trades, facts[id], t => rows.push({id, symbol, type, ...t}));
    for (const [d, ratio] of sum.splits) rows.push({id, symbol, type, d, k: 'split', ratio});
  }
  return rows.sort((a, b) => b.d - a.d);
}

export function activityTotals(rows) {
  const sums = {};
  const add = (key, n) => { sums[key] = sums[key] === null || n === null ? null : (sums[key] ?? 0) + n; };
  for (const t of rows) {
    if (t.k === 'split') continue;
    add(t.k, t.amount);
    if (t.k === 'sell') add('profit', t.profit);
  }
  return sums;
}

// Only validated symbols, dates, fixed labels and numbers. No notes, account settings or credentials.
export function activityCSV(rows) {
  const header = 'Date,Symbol,Asset,Activity,Quantity,Unit price USD,Amount USD,Realized gain USD,Source';
  const dollars = n => n == null ? '' : n.toFixed(2);
  return [header, ...rows.map(t => [
    t.open ? '' : new Date(t.d).toISOString().slice(0, 10), t.symbol, t.type, t.k === 'split' ? splitLabel(t.ratio) + ' split' : t.open ? 'Opening balance' : KINDS[t.k],
    t.k === 'dividend' ? '' : t.n, t.p, dollars(t.amount), dollars(t.profit), t.k === 'split' ? 'Market data' : t.automatic ? 'Estimated' : 'Entered',
  ].join(','))].join('\r\n') + '\r\n';
}
