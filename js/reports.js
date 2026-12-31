export {compareLots, longTerm} from './lots.js';
export {reconcileCash} from './cash.js';
// Performance of dated investments, excluding the separately entered cash balance.
// Treat purchases as opening flows and sales and distributions as closing flows.
const DAY = 86400000;
export function returns(gains, rows) {
  if (!gains?.length || rows.some(t => t.open || (t.k !== 'split' && t.k !== 'conversion' && t.amount == null))) return [];
  const flows = new Map();
  for (const t of rows) {
    if (t.k === 'split' || t.k === 'conversion') continue;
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

export function goalScenarios(start,monthly,rate,months,target) {
  return [...new Set([Math.max(-99,rate-5),rate,Math.min(100,rate+5)])].map(assumption=>{
    const value=project(start,monthly,assumption,months);
    const gap=target-project(start,0,assumption,months);
    const needed=Math.max(0,gap/project(0,1,assumption,months));
    return {assumption,value,needed:Math.ceil(needed*100)/100};
  });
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

// Last common observation per completed calendar week, Monday to Sunday.
// Reject long gaps instead of treating multi-week returns as weekly moves.
export function blendPrices(items, history) {
  const parts = items.filter(i=>i.benchmarkBps);
  if (parts.reduce((s,i)=>s+i.benchmarkBps,0)!==10000) return [];
  const maps = parts.map(i=>new Map(history[i.id]?.points));
  const result = [];
  let initial;
  for (const date of maps[0].keys()) {
    const prices = maps.map(m=>m.get(date));
    if (!prices.every(p=>Number.isFinite(p) && p>0)) continue;
    initial ??= prices;
    result.push([date,prices.reduce((sum,p,j)=>sum+p/initial[j]*parts[j].benchmarkBps/100,0)]);
  }
  return result;
}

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
    downside:Math.sqrt(52*mean(ys.map(y=>Math.min(0,y)**2))),
    worst:Math.min(...ys), winRate:mean(ys.map((y,i)=>Number(y>xs[i]))),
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

// US holding-period scenario. Opposite-sign gains offset before applying
// the rate for the surviving category. No tax credit assumed for a net loss.
export function gainTax(short,long,ordinary,preferred) {
  if (![short,long,ordinary,preferred].every(Number.isFinite) ||
      [ordinary,preferred].some(r=>r<0 || r>100)) return null;
  const taxableShort=Math.max(0,short+Math.min(0,long));
  const taxableLong=Math.max(0,long+Math.min(0,short));
  return {taxableShort,taxableLong,estimate:(taxableShort*ordinary+taxableLong*preferred)/100};
}

// Annual broker reconciliation uses units and ticker at execution. Later
// splits must not change historical quantities or the distribution of fees.
import {compareLots as recordedLots} from './lots.js';
import {actionFacts, symbolOn} from './corporate.js';
export function annualSales(items,facts,year) {
  const yearOf=d=>new Date(d).getUTCFullYear();
  const rows=[],missing=[];
  let short=0,long=0;
  for (const item of items) {
    const trades=item.trades.filter(t=>yearOf(t.d)<=year);
    if (!trades.some(t=>t.k==='sell' && yearOf(t.d)===year)) continue;
    const adjusted=actionFacts(item,facts[item.id]);
    const result=adjusted?.conflicting ? null : recordedLots(trades,adjusted?.splits,'recorded');
    if (!result) {missing.push(item.symbol);continue;}
    // Include January purchases when reviewing December losses. A later
    // purchase on the sale date counts even with no overnight position.
    const nextBuy=new Map();
    let following;
    for (let i=item.trades.length-1;i>=0;i--) {
      const t=item.trades[i];
      if (t.k==='buy') following=t.d;
      if (t.k==='sell') nextBuy.set(t,following);
    }
    for (const sale of result.sales) {
      if (yearOf(sale.sold)!==year) continue;
      if (sale.long) long+=sale.profit; else short+=sale.profit;
      const {saleTrade,recentHolding,...detail}=sale;
      const purchase=nextBuy.get(saleTrade);
      if (item.type==='stock' && sale.profit<0) {
        detail.reviewUntil=sale.sold+30*DAY;
        detail.prior=!!recentHolding;
        if (purchase<=detail.reviewUntil) detail.repurchased=purchase;
      }
      rows.push({...detail,symbol:symbolOn(item,sale.sold),type:item.type});
    }
  }
  if (missing.length) return {missing};
  return {rows:rows.sort((a,b)=>a.sold-b.sold),missing,short,long};
}

export function salesCSV(rows) {
  const iso=d=>new Date(d).toISOString().slice(0,10);
  const amount=n=>Number(n.toFixed(8));
  const lines=['symbol,asset,acquired,sold,units_at_sale,net_proceeds_usd,basis_usd,gain_usd,term'];
  for (const r of rows) {
    if (!/^[A-Z0-9][A-Z0-9.-]{0,11}$/.test(r.symbol) || !['crypto','stock'].includes(r.type))
      throw Error('Invalid sale');
    lines.push([r.symbol,r.type,iso(r.bought),iso(r.sold),Number(r.saleUnits.toPrecision(15)),
      amount(r.proceeds),amount(r.basis),amount(r.profit),r.long?'long':'short'].join(','));
  }
  return lines.join('\r\n')+'\r\n';
}

// Start at the first recorded closing balance. Deposits are available at
// the start of their day. Withdrawals leave at the end. Trades stay internal.
export function accountReturns(points, flows) {
  if (!points || points.length < 2) return [];
  const first=points[0][0], last=points.at(-1)[0];
  const transfers=new Map();
  for (const {d,amount} of flows) {
    if (d<=first || d>last) continue;
    if (!Number.isFinite(amount)) return [];
    const pair=transfers.get(d) ?? {paid:0,withdrawn:0};
    if (amount>0) pair.paid+=amount;
    else pair.withdrawn-=amount;
    transfers.set(d,pair);
  }
  const rows=[];
  let previous=0,index=1,gain=0;
  for (const [date,value] of points) {
    if (!Number.isFinite(value) || value<0 || !Number.isFinite(date) || date<=(rows.at(-1)?.date ?? -Infinity)) return [];
    const {paid,withdrawn}=transfers.get(date) ?? {paid:0,withdrawn:0};
    transfers.delete(date);
    const capital=previous+paid;
    const change=rows.length ? value+withdrawn-capital : 0;
    if (capital===0 && Math.abs(change)>.005) return [];
    const r=capital ? change/capital : 0;
    if (index===0 && capital>0) return [];
    index*=1+r;
    gain+=change;
    rows.push({date,value,change,index,gain,r,flow:rows.length ? withdrawn-paid : -value});
    previous=value;
  }
  return transfers.size ? [] : rows;
}

// Fund positive gaps in proportion to their size, keeping the requested
// cash reserve. Distribute leftover pennies by largest remainder.
export function buysOnly(rows,cash,deposit) {
  const cents=n=>Math.round(n*100);
  const available=cents(cash)+cents(deposit);
  const needs=rows.slice(0,-1).map(r=>Math.max(0,cents(r.delta)));
  const total=needs.reduce((a,b)=>a+b,0);
  const spend=Math.min(total,Math.max(0,available-cents(rows.at(-1).target)));
  const parts=needs.map((need,i)=>{
    const product=BigInt(need)*BigInt(spend), divisor=BigInt(total||1);
    return {i,paid:Number(product/divisor),extra:Number(product%divisor)};
  });
  const left=spend-parts.reduce((n,p)=>n+p.paid,0);
  for(const p of [...parts].sort((a,b)=>b.extra-a.extra).slice(0,left)) p.paid++;
  return [...parts.map(p=>({target:(cents(rows[p.i].target)-cents(rows[p.i].delta)+p.paid)/100,delta:p.paid/100})),
    {target:(available-spend)/100,delta:-spend/100}];
}
