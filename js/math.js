import {actionFacts} from './corporate.js';
import {reconcileCash} from './cash.js';
import {candle} from './bars.js';
import {pointIndex, pointStart} from './chart-tools.js';
import {marketDay} from './market.js';
import {tradeAmount, settle as settleTrades} from './trades.js';

// Sums and wording for numbers. No page access, so it can be tested on its own.
export const isHeld = i => i.shares > 0;

// The stock session starts with the prior close. Count purchases from their
// execution prices and include sales, even when a position was fully closed.
// Keep the public rolling quote intact. For account performance we need
// a calendar boundary so transactions can be included on their actual day.
export function portfolioQuotes(items, quotes, history) {
  const result = {...quotes};
  for (const {id,type} of items) {
    const q = quotes[id];
    if (type !== 'crypto' || !Number.isFinite(q?.at)) continue;
    const day = dayOf(type,q.at), h = history[id];
    // Yesterday's candle fetched while still forming is not a close.
    const prior = h?.fetchedAt >= day && h.points.findLast(row => row[0] === day - DAY);
    result[id] = {...q, prev: prior?.[1] ?? null, utc: true};
  }
  return result;
}

function session(item, quote, value) {
  const shares = item.shares || 0;
  const missing = {day: null, dayBase: 0};
  if ((item.type !== 'stock' && !quote.utc) || !item.trades?.length || !Number.isFinite(quote.at)) {
    return quote.prev ? {day: shares * (quote.price - quote.prev), dayBase: shares * quote.prev} : missing;
  }
  const date = dayOf(item.type,quote.at);
  let opening = shares, bought = 0, sold = 0;
  for (let i = item.trades.length - 1; i >= 0; i--) {
    const t = item.trades[i];
    if (t.d < date) break;
    if (t.open || t.k === 'dividend') continue;
    if (t.d > date || t.p == null || item.sum?.short) return missing;
    if (t.k === 'buy') { opening -= t.n; bought += tradeAmount(t); }
    else { opening += t.n; sold += tradeAmount(t); }
  }
  if (Math.abs(opening) < Math.max(1e-14, shares * 1e-11)) opening = 0;
  if (opening < 0 || (opening && !quote.prev)) return missing;
  const dayBase = (opening ? opening * quote.prev : 0) + bought;
  return {day: value + sold - dayBase, dayBase};
}

export function marketValue(item, quote) {
  if (!quote || (item.sum?.marketFrom != null && (!Number.isFinite(quote.at) || dayOf(item.type,quote.at)<item.sum.marketFrom))) return null;
  return item.shares * quote.price;
}

export function position(item, quote) {
  const value = marketValue(item, quote);
  if (value === null) return null;
  return {
    value, ...session(item, quote, value),
    gain: item.cost === null ? null : value - item.shares * item.cost,
    paid: item.cost === null ? null : item.shares * item.cost,
  };
}

// Holdings without a price or a cost are left out of the sums they would distort, and counted so the page can say so.
export function totals(items, quotes, cash = 0) {
  const t = {value: 0, day: 0, dayBase: 0, gain: 0, paid: 0, held: 0, sales: 0, missingSales: 0, noChange: 0, unpriced: 0, uncosted: 0, crypto: false, cash: cash || 0, realized: 0, dividends: 0};
  const dated = items.filter(i => i.type === 'stock' && (isHeld(i) || i.sum?.sales) && Number.isFinite(quotes[i.id]?.at));
  const latest = dated.length ? marketDay(Math.max(...dated.map(i => quotes[i.id].at))) : null;
  const coins = items.filter(i => i.type === 'crypto' && (isHeld(i) || i.sum?.sales) && quotes[i.id]?.utc);
  const lastCoinDay = coins.length ? dayOf('crypto', Math.max(...coins.map(i => quotes[i.id].at))) : null;
  for (const item of items) {
    const {sum} = item;
    t.realized += sum?.realized ?? 0;
    t.sales += sum?.sales ?? 0;
    t.missingSales += sum?.missingSales ?? 0;
    t.dividends += sum?.dividends ?? 0;
    const held = isHeld(item), quote = quotes[item.id];
    const sessionDay = item.type === 'crypto' ? lastCoinDay : latest;
    if (!held && !(sessionDay !== null && item.trades?.some(x => x.d >= sessionDay && x.k === 'sell'))) continue;
    if (held) t.held++;
    if (item.type === 'crypto') t.crypto = true;
    const p = position(item, quote);
    if (!p) { if (held) t.unpriced++; else t.noChange++; continue; }
    const stale = sessionDay !== null && (!Number.isFinite(quote.at) || dayOf(item.type, quote.at) !== sessionDay);
    if (!stale && p.day !== null) { t.day += p.day; t.dayBase += p.dayBase; } else t.noChange++;
    if (!held) continue;
    t.value += p.value;
    if (p.gain === null) t.uncosted++; else { t.gain += p.gain; t.paid += p.paid; }
  }
  t.totalGain = t.unpriced || t.uncosted || t.missingSales ? null : t.gain + t.realized + t.dividends;
  t.invested = t.value;
  t.value += t.cash;
  return t;
}

// Reuse formatter instances while rows, animated balances and chart labels update.
const currency = digits => new Intl.NumberFormat('en-US', {style:'currency', currency:'USD',
  minimumFractionDigits:Math.min(2,digits), maximumFractionDigits:digits}).format;
const dollars = currency(0), cents = currency(2), smallPrice = currency(6);
const usd = (n, digits) => digits===6 ? smallPrice(n) : cents(n);
export const money = n => usd(n, 2);
export const price = n => usd(n, Math.abs(n) < 1 ? 6 : 2);
// For chart labels, where cents on a large number only take up room.
export const rough = n => Math.abs(n) >= 1000 ? dollars(n) : price(n);
// Company sizes: $4.97 trillion.
export const large = n => n >= 1e12 ? `$${(n / 1e12).toFixed(2)} trillion` : n >= 1e9 ? `$${(n / 1e9).toFixed(n >= 1e11 ? 0 : 1)} billion` : `$${Math.round(n / 1e6).toLocaleString('en-US')} million`;
const signed = (n, text) => (n > 0 ? '+' : n < 0 ? '\u2212' : '') + text;
// Decide the sign after rounding, so a hair below zero does not show as "-$0.00".
const settle = (n, digits) => +n.toFixed(digits) || 0;
// Round once, in the same currency formatter as the balance and fill.
// toFixed can round a half cent differently after conversion to binary.
export const change = (n, small = false) => {
  const text = usd(Math.abs(n), small ? 6 : 2);
  return text === '$0.00' ? text : signed(n, text);
};
export const percent = (part, base) => { if (!base) return ''; const r = settle(part / base * 100, 2); return signed(r, Math.abs(r).toFixed(2) + '%'); };
export const maskedMoney = '$••••', maskedPercent = '••••%';
export const gainText = (amount, base, hidden) => {
  if (hidden && hidden !== 'dollars') return maskedMoney;
  const rate = percent(amount, base);
  if (hidden) return rate || maskedMoney;
  return rate ? `${change(amount)} (${rate})` : change(amount);
};
export const tone = n => settle(n, 6) > 0 ? 'up' : settle(n, 6) < 0 ? 'down' : 'flat';

const timeLabel = new Intl.DateTimeFormat([], {hour:'numeric',minute:'2-digit'}).format;
const shortDate = new Intl.DateTimeFormat([], {month:'short',day:'numeric'}).format;
export function when(ms, now = Date.now()) {
  const d = new Date(ms), today = new Date(now).toDateString() === d.toDateString();
  if (!Number.isFinite(+d)) return d.toString();
  const time = timeLabel(d);
  return today ? time : `${shortDate(d)}, ${time}`;
}

// ---- series for charts ----
const DAY = 86_400_000;
export const dayOf = (type, ms) => !Number.isFinite(ms) ? null : type === 'crypto' ? Math.floor(ms / DAY) * DAY : marketDay(ms);

// Saved daily closes with the latest price as the final point. Null when there is nothing worth drawing.
export function series(item, history, quote) {
  let points = history?.points ?? [];
  if (item.sum?.marketFrom != null) points=points.slice(pointStart(points,item.sum.marketFrom));
  if (points.length && Number.isFinite(quote?.at)) {
    const today = dayOf(item.type, quote.at);
    if (today < points.at(-1)[0]) points = points.slice(0,pointIndex(points,today)+1);
    if (!points.length) return null;
    const last = points.at(-1);
    if (today >= last[0]) {
      // A rolling 24 h crypto quote is not a UTC candle.
      const point = item.type === 'stock' ? candle(today, quote.price, quote.open, quote.high, quote.low)
        : today === last[0] && last.length >= 5 ? candle(today, quote.price, last[2], Math.max(last[3], quote.price), Math.min(last[4], quote.price)) : [today, quote.price];
      if (today !== last[0] || last[1] !== quote.price || point.length > last.length) {
        points = points.slice(0,today===last[0] ? pointStart(points,today) : points.length);
        points.push(point);
      }
    }
  }
  return points.length > 1 ? points : null;
}

// What today's holdings would have been worth on each past day. A day with no trading uses the price before it.
// Something newer than the rest is counted at its first known price before then, and something with no past at
// today's price, so one new holding does not cut everything else short. "flat" lists those, for the page to say so.
export function holdingsSeries(items, history, quotes) {
  const all = items.filter(isHeld).map(i => ({symbol: i.symbol, shares: i.shares, points: series(i, history[i.id], quotes[i.id]), quote: quotes[i.id]}));
  const held = all.filter(h => h.points || h.quote).map(h => ({...h, points: h.points ?? [[0, h.quote.price]]}));
  const dated = held.filter(h => h.points.length > 1);
  if (!dated.length) return null;
  // The line starts where at least half of today's value has a price of its own.
  const worth = h => h.shares * h.points.at(-1)[1], half = held.reduce((sum, h) => sum + worth(h), 0) / 2, YEAR = 365 * DAY;
  let known = 0, from = Infinity;
  for (const h of [...dated].sort((a, b) => a.points[0][0] - b.points[0][0])) { from = h.points[0][0]; if ((known += worth(h)) >= half) break; }
  const dates = new Set();
  for (const {points} of dated) {
    for (let i=pointStart(points,from);i<points.length;i++) dates.add(points[i][0]);
  }
  const days = [...dates].sort((a,b)=>a-b), sums = days.map(day=>[day,0]);
  // Advance a single price cursor for each holding. Contributions still enter
  // every sum in portfolio order, including constant-price holdings.
  for (const {points,shares} of held) {
    let at = 0;
    for (const sample of sums) {
      while (at+1<points.length && points[at+1][0]<=sample[0]) at++;
      sample[1]+=shares*points[at][1];
    }
  }
  if (sums.length < 2) return null;
  sums.flat = held.filter(h => h.points.length < 2 || h.points[0][0] > Math.max(from, days.at(-1) - YEAR) + 10 * DAY).map(h => h.symbol);
  return sums;
}

// Cumulative dollar gain, independent of deposits. Trade balances and closes both use
// split-adjusted shares. Buys subtract cost, sales and dividends add cash received.
export function gainSeries(items, history, quotes, facts) {
  return tradeSeries(items, history, quotes, facts)?.gains ?? null;
}

// Build market value and profit in one pass. Missing costs prevent a
// profit chart but don't prevent valuing dated share counts.
export function tradeSeries(items, history, quotes, facts, extraDays = []) {
  return tradeHistory(items,history,quotes,facts,extraDays)?.series ?? null;
}

// Portfolio and automatic cash can share one settlement and price pass.
// Cash-only dates and the stricter five-day coverage rule must never affect
// the independent invested-value or gain lines.
function tradeHistory(items, history, quotes, facts, extraDays, includeCash=false) {
  let priced = true;
  const days = new Set(), positions = [];
  for (const item of items) {
    const {trades, id} = item;
    if (!trades.length) continue;
    if (trades.some(t => t.open)) return null;
    if (trades.some(t => t.k !== 'dividend' && t.p == null)) priced = false;
    const adjusted=actionFacts(item,facts[id]);
    const events = [], sum = settleTrades(trades, adjusted, t => events.push(t));
    const q = quotes[id], latest = q && dayOf(item.type, q.at);
    if (sum.short || (sum.shares && (latest == null || latest < events.at(-1).d))) return null;
    const end = sum.shares ? latest : events.at(-1).d;
    const marketFrom=Math.max(adjusted?.adjustedFrom ?? -Infinity, adjusted?.converted ?? -Infinity);
    if (sum.shares && latest < marketFrom) return null;
    const saved = history[id]?.points ?? [];
    const first = pointStart(saved,marketFrom), last = pointIndex(saved,end);
    const points = saved.slice(first,last+1);
    if (sum.shares) points.push([latest,q.price]);
    for (let i=pointStart(points,trades[0].d);i<points.length;i++) days.add(points[i][0]);
    for (const t of events) {
      days.add(t.d);
      if (t.k === 'buy') days.add(t.d - DAY); // keep the line flat while out of the market
    }
    positions.push({events, points, trade: 0, point: 0, shares: 0, cash: 0});
  }
  let start = Infinity;
  for (const pos of positions) start=Math.min(start,pos.events[0].d);
  const cashDays = includeCash ? new Set(days) : days;
  for (const day of extraDays) {
    if (!includeCash) start=Math.min(start,day);
    cashDays.add(day);
  }
  const gains = [], invested = [], strict = [];
  for (const day of [...cashDays].sort((a, b) => a - b)) {
    const regular = day>=start && days.has(day);
    if (!regular && !includeCash) continue;
    let gain = 0, value = 0, stale=false;
    for (const pos of positions) {
      const {events, points} = pos;
      while (pos.trade < events.length && events[pos.trade].d <= day) {
        const t = events[pos.trade++];
        pos.cash += t.k === 'buy' ? -t.amount : t.amount;
        if (t.k !== 'dividend') pos.shares = t.shares;
      }
      while (pos.point < points.length && points[pos.point][0] <= day) pos.point++;
      // Carry closes through weekends, but never backfill a missing price from the future.
      if (pos.shares && !pos.point) value = NaN;
      else if (pos.shares) {
        const [at, price] = points[pos.point - 1];
        if (day - at > 5 * DAY) {
          stale=true;
          if ((!includeCash && extraDays.length) || events[pos.trade-1]?.d===day) value=NaN;
        }
        value += pos.shares * price;
      }
      gain += pos.cash;
    }
    if (includeCash) {
      if (stale || !Number.isFinite(value)) strict.length=0;
      else strict.push([day,value]);
    }
    if (!regular) continue;
    if (Number.isFinite(value)) {
      invested.push([day, value]);
      if (priced) gains.push([day, value + gain]);
    } else invested.length = gains.length = 0; // don't draw across a gap
  }
  const series = invested.length >= 2 ? {invested, gains: priced ? gains : null} : null;
  return {series, strict};
}

// Cash after actual fills and transfers, paired with shares held on the
// same date. Include transfer-only and cash-only dates. Never impute prices
// before the first quote, or across a long gap in a held position.
export function accountSeries(state, history, quotes, facts, end) {
  return state.cashLedger ? portfolioHistory(state, history, quotes, facts, end).account : null;
}

export function portfolioHistory(state, history, quotes, facts, end) {
  const {start, opening} = state.cashLedger ?? {};
  const cash = start<end ? reconcileCash(state, start, opening, end) : null;
  if (cash?.balance == null) return {series:tradeSeries(state.items, history, quotes, facts),account:null};
  const days = [start,end,...cash.history.map(row => row.d)];
  const data = tradeHistory(state.items, history, quotes, facts, days, true);
  if (!data) return {series:null,account:null};
  return {series:data.series,account:withCash(data.strict,cash.history,start,opening,end)};
}

function withCash(invested, history, start, opening, end) {
  let balance = opening, at = 0;
  const points = [];
  for (const [d,value] of invested) {
    if (d < start || d > end) continue;
    while (at < history.length && history[at].d <= d) balance = history[at++].balance;
    if (balance == null) return null;
    points.push([d,value+balance]);
  }
  return points.length >= 2 ? points : null;
}

// Today's change as a share of the price before. Null when it isn't known, which sorts last either way.
export const moved = q => q?.prev ? q.price / q.prev - 1 : null;
// Compute session-adjusted scores once, rather than for each sort comparison.
const by = (items, score, down) => items.map(item=>({item,score:score(item)}))
  .sort(({score:x},{score:y})=>x===null ? (y===null ? 0 : 1) : y===null ? -1 : down ? y-x : x-y)
  .map(row=>row.item);
export function sorted(items, quotes, how) {
  const move = i => moved(quotes[i.id]);
  if (how === 'up') return by(items, move, true);
  if (how === 'down') return by(items, move, false);
  if (how === 'name') return [...items].sort((a, b) => a.symbol.localeCompare(b.symbol));
  return items;
}
export function dayReturn(p) {
  return p?.dayBase && p.day !== null ? p.day / p.dayBase : null;
}
export const sortHeld = (items, quotes, how) => by(items, i => {
  const p = position(i, quotes[i.id]);
  return !p ? null : how === 'today' ? dayReturn(p) : how === 'gain' ? (p.paid ? p.gain / p.paid : null) : p.value;
}, true);

// Slices of what is owned: [{name, value, share}], largest first.
export function slices(items, quotes, nameOf, cash = 0) {
  const sums = new Map();
  for (const i of items) {
    if (!isHeld(i)) continue;
    const value=marketValue(i,quotes[i.id]);
    if (value===null) continue;
    const name=nameOf(i);
    sums.set(name,(sums.get(name) ?? 0)+value);
  }
  if (cash > 0) sums.set('Cash', (sums.get('Cash') ?? 0) + cash);
  const total = [...sums.values()].reduce((a, b) => a + b, 0);
  return total ? [...sums].map(([name, value]) => ({name, value, share: value / total})).sort((a, b) => b.value - a.value) : [];
}

// How bumpy a mix has been over the past year, looking back only. Days are the market's own, so weekends of coins don't count.
export function bumps(worth, market) {
  if (!worth || !market) return null;
  const from = market.at(-1)[0] - 366 * DAY, on = new Map(worth), days = market.filter(p => p[0] >= from && on.has(p[0]));
  if (days.length < 126) return null;
  const mine = days.map(p => on.get(p[0])), theirs = days.map(p => p[1]);
  const spread = list => { const m = list.slice(1).map((v, i) => Math.log(v / list[i])), a = m.reduce((x, y) => x + y, 0) / m.length; return Math.sqrt(m.reduce((x, y) => x + (y - a) ** 2, 0) / m.length); };
  let worst = 0;
  for (let i = 21; i < mine.length; i++) worst = Math.min(worst, mine[i] / mine[i - 21] - 1);
  return {month: spread(mine) * Math.sqrt(21), ratio: spread(mine) / spread(theirs), worst};
}

// Another line put on this one's scale: it starts at the same height, so the two show which did better.
export function alongside(points, other) {
  const start = points[0][0], from = other.findLast(p => p[0] <= start);
  if (!from || start - from[0] > 5 * DAY) return null; // it doesn't reach back that far
  const run = [[start, from[1]], ...other.filter(p => p[0] > start && p[0] <= points.at(-1)[0])];
  return run.length > 1 ? run.map(([t, v]) => [t, v * points[0][1] / from[1]]) : null;
}

// Split the longer edge near half the weight. Each rectangle covers its share of the map.
export function allocationMap(rows) {
  const sum = items => items.reduce((n, item) => n + item.share, 0);
  function partition(items, x, y, w, h) {
    if (items.length < 2) return items.map(row => ({...row, x, y, w, h}));
    const total = sum(items);
    let i = 1, weight = items[0].share;
    while (i < items.length - 1 && weight + items[i].share / 2 < total / 2) weight += items[i++].share;
    const fraction = weight / total, left = items.slice(0, i), right = items.slice(i);
    return w >= h
      ? partition(left, x, y, w*fraction, h).concat(partition(right, x+w*fraction, y, w*(1-fraction), h))
      : partition(left, x, y, w, h*fraction).concat(partition(right, x, y+h*fraction, w, h*(1-fraction)));
  }
  return partition(rows.filter(r => Number.isFinite(r.share) && r.share > 0), 0, 0, 100, 100);
}
