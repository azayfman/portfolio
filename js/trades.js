import {actionFacts, symbolOn} from './corporate.js';
import {validFX} from './currency.js';
import {compareLots, splitSince, splitRatio, tradeAmount, validNet, validLotFields} from './lots.js';
export {splitSince, splitRatio, tradeAmount} from './lots.js';
// What someone owns, worked out from their buys, sales and dividends.
// A trade is {k: 'buy' | 'sell' | 'dividend', d: day as midnight UTC, n: amount, p: price each}, or {k: 'dividend', d, n: dollars}.
// "open" marks an amount that was typed in with no date. It counts from the day it was entered.
const DAY = 86_400_000;
export const KINDS = {buy: 'Bought', sell: 'Sold', dividend: 'Dividend'};
export const today = (now = Date.now()) => { const d = new Date(now); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()); };

export function cleanTrades(list) {
  if (!Array.isArray(list)) return [];
  return list.filter(t => t && validFX(t) && (t.drip === undefined || (t.drip === true && t.k === 'buy' && t.p > 0 && !t.open)) && validNet(t) && validLotFields(t) && Object.hasOwn(KINDS, t.k) && Number.isFinite(t.d) && Math.abs(t.d) <= 8.64e15 && t.n > 0 && Number.isFinite(t.n))
    .map(t => ({k: t.k, d: Math.floor(t.d / DAY) * DAY, n: t.n, p: t.k !== 'dividend' && Number.isFinite(t.p) && t.p >= 0 && t.p !== null ? t.p : null, ...(t.open && {open: true}),
      ...(t.fx && {fx:{code:t.fx.code,rate:t.fx.rate,value:t.fx.value,fee:t.fx.fee}}), ...(t.drip && {drip:true}), ...(t.net && {net:t.net}), ...(t.lotId && {lotId:t.lotId}), ...(t.lots && {lots:t.lots.map(({id,n}) => ({id,n}))}),
      ...(t.k !== 'dividend' && Number.isFinite(t.p) && t.p >= 0 && t.fee > 0 && Number.isFinite(t.fee) &&
        (t.k === 'buy' || t.fee <= t.n * t.p) && {fee: t.fee}),
      ...(t.k === 'dividend' && t.matchDate === true && {matchDate: true})}))
    // Same-day fills stay in entered order. A sale followed by a repurchase resets basis.
    .sort((a, b) => a.d - b.d);
}

export const splitLabel = ratio => ratio >= 1 ? `${+ratio.toFixed(4)}-for-1` : `1-for-${+(1 / splitRatio(ratio)).toFixed(4)}`;

// Count actual cash paid once, in the original units on each trade.
// Selling shares or splitting them never changes a past purchase.
export function spending(items) {
  let gross = 0, proceeds = 0, basis = 0, buys = 0, missing = 0, incomplete = false, unknownBasis = false;
  for (const item of items) {
    if (item.shares && item.cost == null) unknownBasis = true;
    else if (item.shares) basis += item.shares * item.cost;
    if (item.sum?.short) incomplete = true;
    for (const trade of item.trades) {
      const {k, p} = trade;
      if (k === 'buy') {
        buys++;
        if (p == null) missing++;
        else gross += tradeAmount(trade);
      } else if (k === 'sell') {
        if (p == null) incomplete = true;
        else proceeds += tradeAmount(trade);
      }
    }
  }
  return {buys, missing, gross, net: incomplete || missing ? null : gross - proceeds,
    basis: unknownBasis ? null : basis};
}

// Everything below is in today's shares. Cost is the average of what is still held, and is null when any buy has no price.
// Dividends are what the company paid on the shares held at the time, unless some were entered by hand.
export function settle(trades, facts, record) {
  const splits = facts?.splits ?? [], manual = trades.filter(t => t.k === 'dividend');
  const usesLots = trades.some(t => t.lots);
  const elected = usesLots ? compareLots(trades, splits, 'recorded') : null;
  const own = manual.some(t => !t.matchDate), replaced = new Set(manual.map(t => t.d));
  let missingSales = 0, sales = 0, shares = 0, cost = 0, known = true, realized = 0, sold = 0, bought = 0, dividends = 0, short = false, next = 0;
  let splitIndex = 0;
  const applied = [];
  const paid = own ? [] : (facts?.dividends ?? []).filter(([d]) => !replaced.has(d));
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
    const amount = tradeAmount(t);
    const ratio = splitSince(t.d, splits), n = t.n * ratio, p = amount === null ? null : amount / n;
    if (t.k === 'buy') {
      if (!shares) { cost = 0; known = true; } // starting again after selling everything
      shares += n;
      record?.({...t, amount, shares});
      if (p === null) known = false; else { cost += amount; bought += amount; }
    } else {
      if (n > shares * (1 + 1e-9)) short = true;
      const out = Math.min(n, shares), each = shares ? cost / shares : 0;
      const profit = usesLots ? elected?.bySale.get(t) ?? null
        : known && p !== null && !short ? out * (p - each) : null;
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
  if (usesLots) {
    known = !!elected;
    if (elected) cost = elected.basis;
  }
  return {shares: +shares.toPrecision(12) || null, cost: shares && known ? +(cost / shares).toPrecision(12) : null, realized, sales, missingSales, sold, bought, dividends, short, since: trades[0]?.d ?? null, splits: applied, ...(usesLots && {usesLots:true,lotProblem:!elected})};
}

// A live price that suddenly sits at a neat fraction of the last close is usually a split the daily files don't have yet.
export function looksSplit(quote, points) {
  if (!quote || quote.closing || !points?.length) return null;
  const before = points.findLast(p => p[0] < quote.at - DAY / 2)?.[1], ratio = before / quote.price;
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
  let units = 0, put = 0, index = 0;
  for (const t of lists.flat().sort((a, b) => a.d - b.d)) {
    if (t.k === 'dividend') continue;
    if (t.open || t.p === null || t.d > market.at(-1)[0] || t.d < market[0][0]) return null;
    // Both dates advance in order. Reuse the prior close for same-day fills.
    while (index+1<market.length && market[index+1][0]<=t.d) index++;
    const prior = market[index];
    if (!prior || t.d - prior[0] > 5 * DAY) return null;
    const at = prior[1], money = tradeAmount(t) * (t.k === 'buy' ? 1 : -1);
    units += money / at;
    if (units < -1e-9) return null; // the hypothetical account cannot fund this sale
    put += money;
  }
  return units > 0 ? {gain: units * market.at(-1)[1] - put} : null;
}

// Calculate the full history before filtering, so a sale still knows the cost of last year's buys.
export function activity(items, facts) {
  const rows = [];
  for (const item of items) {
    const {id,symbol,type,trades}=item;
    if (!trades.length) continue;
    const sum = settle(trades, actionFacts(item,facts[id]), t => rows.push({id, symbol:symbolOn(item,t.d), type, ...t}));
    for (const [d, ratio] of sum.splits) {
      const conversion=item.conversions?.find(c=>c.d===d);
      if (conversion) rows.push({id,symbol:symbolOn(item,d),type,d,k:'conversion',ratio,from:conversion.from});
      else rows.push({id, symbol:symbolOn(item,d), type, d, k:'split', ratio,...(item.actions?.some(a=>a.d===d) && {manual:true})});
    }
  }
  return rows.sort((a, b) => b.d - a.d);
}

export function activityTotals(rows) {
  const sums = {};
  const add = (key, n) => { sums[key] = sums[key] === null || n === null ? null : (sums[key] ?? 0) + n; };
  for (const t of rows) {
    if (t.k === 'split' || t.k === 'conversion') continue;
    add(t.k, t.amount);
    if (t.k === 'sell') add('profit', t.profit);
  }
  return sums;
}

// Only validated symbols, dates, fixed labels and numbers. No notes, account settings or credentials.
export const detailsHeader = ',Currency,USD per unit,Original price or dividend,Original fee,Purchase ID,Sale allocations';
export function activityCSV(rows) {
  const details = rows.some(t => t.fx || t.lots || t.lotId);
  const fees = details || rows.some(t => t.fee);
  const header = 'Date,Symbol,Asset,Activity,Quantity,Unit price USD,Amount USD,Realized gain USD,Source' + (fees ? ',Fee USD' : '') + (details ? detailsHeader : '');
  const dollars = n => n == null ? '' : n.toFixed(2);
  return [header, ...rows.map(t => [
    t.open ? '' : new Date(t.d).toISOString().slice(0, 10), t.symbol, t.type, t.k === 'conversion' ? t.from + ' to ' + t.symbol + ' x ' + t.ratio : t.k === 'split' ? splitLabel(t.ratio) + ' split' : t.open ? 'Opening balance' : t.drip ? 'Reinvested' : KINDS[t.k],
    t.k === 'dividend' ? '' : t.n, t.p, t.k === 'dividend' && !t.automatic ? t.n : t.net ?? dollars(t.amount), dollars(t.profit), t.k === 'conversion' ? 'Conversion' : t.k === 'split' ? t.manual ? 'Statement split' : 'Market data' : t.automatic ? 'Estimated' : t.net ? 'Broker fill' : t.matchDate ? 'Entered (ex-date)' : 'Entered', ...(fees ? [t.fee ?? ''] : []),
    ...(details ? [t.fx?.code,t.fx?.rate,t.fx?.value,t.fx?.fee,t.lotId ? 'lot_'+t.lotId : '',
      t.lots?.map(a=>'lot_'+a.id+'='+a.n).join('|')] : []),
  ].join(','))].join('\r\n') + '\r\n';
}

// Record both legs with one save. Broker-reported units avoid rounding a
// fractional fill to the nearest cent before deriving the cost basis.
export function reinvestment(dividend, units, date) {
  if (dividend.k !== 'dividend' || !(units > 0) || !Number.isFinite(units) ||
      !Number.isFinite(date) || date < dividend.d || date > today()) return null;
  const price = dividend.n / units;
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(price * units)) return null;
  return {k:'buy', d:date, n:units, p:price, drip:true};
}

// Match one payment to at most one estimate. Avoid assigning recurring
// identical amounts when either side has more than one possible match.
export function dividendReview(item,facts) {
  const payments=item.trades.filter(t=>t.k==='dividend');
  if (!payments.length || item.trades.some(t=>t.open)) return [];
  const estimates=[];
  const result=settle(item.trades.filter(t=>t.k!=='dividend'),facts,t=>{
    if (t.automatic) estimates.push(t);
  });
  if (result.short || !estimates.length) return [];
  const candidates=payments.map(t=>estimates.filter(e=>t.matchDate ? t.d===e.d :
    t.d>=e.d && t.d-e.d<=60*DAY && Math.abs(t.n-e.n)<.005001));
  const count=new Map();
  for (const group of candidates) for (const e of group) count.set(e,1+(count.get(e)??0));
  return payments.map((t,i)=>{
    const matches=candidates[i], e=matches[0];
    const ambiguous=matches.length>1 || count.get(e)>1;
    return {date:t.d,amount:t.n,ambiguous,estimate:ambiguous?null:e??null};
  });
}
