import {splitSince, tradeAmount} from './trades.js';
// Performance of dated investments, excluding the separately entered cash balance.
// Treat purchases as opening flows and sales and distributions as closing flows.
const DAY = 86400000;
export function returns(gains, rows) {
  if (!gains?.length || rows.some(t => t.open || (t.k !== 'split' && t.amount == null))) return [];
  const flows = new Map();
  for (const t of rows) {
    if (t.k === 'split') continue;
    const f = flows.get(t.d) ?? {paid: 0, received: 0};
    if (t.k === 'buy') f.paid += t.amount;
    else f.received += t.amount;
    flows.set(t.d, f);
  }
  if ([...flows.keys()].some(d => d < gains[0][0] || d > gains.at(-1)[0])) return [];
  const result = [];
  let prior = 0, basis = 0, index = 1;
  for (const [date, gain] of gains) {
    const {paid, received} = flows.get(date) ?? {paid: 0, received: 0};
    const capital = prior + basis + paid, change = gain - prior;
    if (capital < -.01 || (capital <= 1e-8 && Math.abs(change) > .01)) return [];
    const r = capital > 1e-8 ? change / capital : 0;
    index *= 1 + r;
    basis += paid - received;
    result.push({date, gain, change, index, r, value: gain + basis, flow: received - paid});
    prior = gain;
  }
  return result;
}
export function annualReturn(rows) {
  if (rows.length < 2 || rows.at(-1).date - rows[0].date < 365 * DAY) return null;
  const flows = rows.filter(r => r.flow).map(r => [r.date, r.flow]);
  const end = rows.at(-1);
  flows.push([end.date, end.value]);
  // Multiple sign changes may allow multiple internal rates of return.
  const first = flows.findIndex(([,f]) => f > 0);
  if (first <= 0 || flows.slice(first).some(([,f]) => f < -1e-6)) return null;
  const balance = rate => flows.reduce((s,[d,f]) => s + f * (1 + rate) ** ((end.date - d) / DAY / 365), 0);
  let lo = -.999, hi = 100;
  if (!(balance(lo) > 0 && balance(hi) < 0)) return null;
  for (let i = 0; i < 70; i++) {
    const mid = (lo + hi) / 2;
    if (balance(mid) > 0) lo = mid; else hi = mid;
  }
  return lo;
}
export function risk(rows) {
  if (!rows.length) return null;
  let peak = 1, drawdown = 0, recovery = null, trough, best, worst;
  for (const row of rows) {
    if (row.index >= peak) {
      peak = row.index;
      if (trough && !recovery) recovery = row.date;
    }
    if (row.index / peak - 1 < drawdown) {
      drawdown = row.index / peak - 1;
      trough = row.date;
      recovery = null;
    }
    if (!best || row.change > best.change) best = row;
    if (!worst || row.change < worst.change) worst = row;
  }
  return {drawdown, recovery, trough, best, worst};
}
export function project(start, monthly, rate, months) {
  const growth = (1 + rate / 100) ** (1 / 12);
  let balance = start;
  for (let m = 0; m < months; m++) balance = balance * growth + monthly;
  return balance;
}

// Hypothetical lot selection. Never mutates the portfolio's average-cost ledger.
export function compareLots(trades, splits, newest = false) {
  const lots = [], sales = [];
  let realized = 0;
  for (const trade of trades) {
    if (trade.k === 'dividend') continue;
    if (trade.p == null || trade.open) return null;
    const quantity = trade.n * splitSince(trade.d, splits);
    if (trade.k === 'buy') {
      lots.push({date: trade.d, quantity, price: tradeAmount(trade) / quantity});
      continue;
    }
    let remaining = quantity;
    const proceeds = tradeAmount(trade);
    if (newest === 'highest') lots.sort((a,b) => b.price - a.price);
    realized += tradeAmount(trade);
    while (remaining > quantity * 1e-10) {
      if (!lots.length) return null;
      const at = newest === true ? lots.length - 1 : 0, lot = lots[at];
      const sold = Math.min(lot.quantity, remaining);
      const profit = sold * (proceeds / quantity - lot.price);
      sales.push({bought:lot.date, sold:trade.d, units:sold, profit, long:longTerm(lot.date, trade.d)});
      realized -= sold * lot.price;
      remaining -= sold;
      lot.quantity -= sold;
      if (!lot.quantity) lots.splice(at, 1);
    }
  }
  return {realized, lots, sales, basis: lots.reduce((v, l) => v + l.quantity * l.price, 0)};
}

// Rebuild from a statement balance, never from the current cash (which already
// includes transfers). Use entered amounts only, in original trade units.
export function reconcileCash({items, flows}, start, opening, end) {
  const sums = {transfers: 0, buy: 0, sell: 0, dividend: 0};
  let missing = 0, undated = 0;
  const within = d => d >= start && d <= end;
  for (const f of flows) if (within(f.d)) sums.transfers += f.amount;
  for (const item of items) for (const t of item.trades) {
    if (t.open) { undated++; continue; }
    if (!within(t.d)) continue;
    const amount = tradeAmount(t);
    if (amount == null) missing++;
    else sums[t.k] += amount;
  }
  const net = opening + sums.transfers - sums.buy + sums.sell + sums.dividend;
  const cents = Math.round(net * 100);
  return {...sums, missing, undated, balance: missing || !Number.isSafeInteger(cents) ? null : cents / 100};
}

// Whole cents, largest remainders first. Targets are integer basis points.
// Unallocated weight stays in cash. No trades or account updates are made.
export function rebalance(positions, cash, deposit) {
  if (![cash, deposit].every(x => Number.isFinite(x) && x >= 0)) return null;
  const cents = x => Math.round(x * 100);
  const rows = positions.map(({price, shares, weight}) => ({price, current:cents(price * shares), weight}));
  if (rows.some(r => !(r.price > 0) || !Number.isSafeInteger(r.current) || r.current < 0 ||
      !Number.isInteger(r.weight) || r.weight < 0 || r.weight > 10000)) return null;
  const weight = 10000 - rows.reduce((s, r) => s + r.weight, 0);
  if (weight < 0) return null;
  rows.push({weight, current:cents(cash) + cents(deposit)});
  const total = rows.reduce((s, r) => s + r.current, 0);
  if (!Number.isSafeInteger(total) || !total) return null;
  let left = total;
  for (const r of rows) {
    const scaled = BigInt(total) * BigInt(r.weight);
    r.target = Number(scaled / 10000n);
    r.remainder = Number(scaled % 10000n);
    left -= r.target;
  }
  for (const r of [...rows].sort((a,b) => b.remainder - a.remainder).slice(0,left)) r.target++;
  return rows.map(r => ({target:r.target / 100, delta:(r.target - r.current) / 100}));
}

// A US long-term holding must be held beyond its first anniversary.
export function longTerm(bought, sold) {
  const date = new Date(bought);
  const month = date.getUTCMonth();
  date.setUTCFullYear(date.getUTCFullYear()+1);
  if (date.getUTCMonth() !== month) date.setUTCDate(0);
  return sold > date.getTime();
}

// Last common observation per completed calendar week, Monday to Sunday.
// Reject long gaps instead of treating multi-week returns as weekly moves.
export function benchmarkRisk(series, points, now) {
  const prices = new Map(points), weeks = new Map();
  const week = d => Math.floor((d / DAY + 3) / 7);
  for (const {date,index} of series) {
    const price = prices.get(date);
    if (week(date) >= week(now) || !(price > 0) || !(index > 0)) continue;
    weeks.set(week(date),{date,index,price});
  }
  const pairs = [...weeks.values()].slice(-53);
  const n = pairs.length - 1;
  if (n < 12) return null;
  const xs = [], ys = [];
  for (let i=1; i<=n; i++) {
    const a = pairs[i-1], b = pairs[i];
    if (week(b.date)-week(a.date) !== 1 || b.date-a.date > 10*DAY || b.date-a.date < 4*DAY) return null;
    xs.push(b.price/a.price-1);
    ys.push(b.index/a.index-1);
  }
  const mean = list => list.reduce((s,x)=>s+x,0)/n;
  const mx = mean(xs), my = mean(ys);
  const covariance = (x,y,a,b) => x.reduce((s,v,i)=>s+(v-a)*(y[i]-b),0)/(n-1);
  const vx = covariance(xs,xs,mx,mx), vy = covariance(ys,ys,my,my), cov = covariance(xs,ys,mx,my);
  return {n, start:pairs[0].date,end:pairs[n].date,
    portfolio:pairs[n].index/pairs[0].index-1, benchmark:pairs[n].price/pairs[0].price-1,
    volatility:Math.sqrt(52*vy), tracking:Math.sqrt(52*Math.max(0,vx+vy-2*cov)),
    beta:vx>1e-15 ? cov/vx : null,
    correlation:vx>1e-15 && vy>1e-15 ? Math.min(1,Math.max(-1,cov/Math.sqrt(vx*vy))) : null};
}

// Equal initial dollars per symbol. No look-ahead when a market is closed.
export function basket(items, history, end, days) {
  const start = end - days*DAY;
  const price = (points, d) => {
    const point = points?.findLast(p=>p[0]<=d);
    return point && d-point[0]<=4*DAY && point[1]>0 ? point[1] : null;
  };
  const rows = [];
  for (const item of items) {
    const points = history[item.id]?.points;
    const a = price(points,start), b = price(points,end);
    if (a && b) rows.push({item,move:b/a-1});
  }
  rows.sort((a,b)=>b.move-a.move);
  return {start,end,rows,mean:rows.length ? rows.reduce((s,r)=>s+r.move,0)/rows.length : null};
}

// End-of-month cash flows. Withdrawals are in today's dollars and rise
// with inflation during both the saving and spending phases.
export function retirement(start, monthly, years, drawYears, spending, growth, inflation) {
  if (![start,monthly,years,drawYears,spending,growth,inflation].every(Number.isFinite) ||
      Math.min(start,monthly,years,spending) < 0 || growth <= -100 || inflation <= -100 ||
      !Number.isInteger(years) || !Number.isInteger(drawYears) || drawYears < 1 || years+drawYears > 160) return null;
  const factor = (1+growth/100)**(1/12), cost = (1+inflation/100)**(1/12);
  const atRetirement = project(start,monthly,growth,years*12);
  let balance = atRetirement, required = 0, exhausted = null;
  for (let m=1;m<=drawYears*12;m++) {
    const expense = spending * cost**(years*12+m);
    required += expense / factor**m;
    balance = balance*factor-expense;
    if (balance < -.00001 && exhausted === null) exhausted = m;
    balance = Math.max(0,balance);
  }
  const realEnd = balance / cost**((years+drawYears)*12);
  if (![atRetirement,required,realEnd].every(Number.isFinite)) return null;
  return {atRetirement,required,realEnd,exhausted};
}
