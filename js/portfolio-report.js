// Read one portfolio at export time. Keep the calculations shared with Portfolio
// and Activity, including original fill units, elected lots and corporate actions.
import {isHeld, portfolioQuotes, position, totals, tradeSeries} from './math.js';
import {activity, activityTotals, looksSplit, spending} from './trades.js';

function summarize(rows) {
  const {buy=0,sell=0,profit=0,dividend=0} = activityTotals(rows);
  let fees=0, estimates=0, reinvested=0;
  for (const row of rows) {
    fees += row.fee || 0;
    if (row.automatic) estimates += row.amount;
    if (row.drip) reinvested += row.amount;
  }
  return {buy,sell,profit,dividend,fees,estimates,reinvested};
}

function group(map, key, row) {
  if (!map.has(key)) map.set(key,[]);
  map.get(key).push(row);
}

// Corporate actions apply before fills on their effective day. Stable sorting
// preserves the entered order of purchases and sales on the same date.
const priority = row => row.k==='conversion' || row.k==='split' ? 0 : 1;
export function portfolioReport({state,quotes,history,facts}) {
  const {cash,cashLedger,flows} = state;
  const items = state.items.filter(i=>i.trades.length);
  if (!items.length && !cashLedger && cash==null && !flows.length) return null;
  const prices = portfolioQuotes(items,quotes,history);
  const t = totals(items,prices,cash);
  const rows = activity(items,facts).sort((a,b)=>a.d-b.d || priority(a)-priority(b));
  const byYear = new Map(), byItem = new Map();
  for (const row of rows) {
    group(byItem,row.id,row);
    if (priority(row)) group(byYear,row.open ? 'Undated' : String(new Date(row.d).getUTCFullYear()),row);
  }
  const pending = [], conflicts = [], excess = [], lots = [];
  const symbols = items.map(item=>{
    const {id,symbol,type,sum,shares,cost} = item;
    const label = symbol + (type==='crypto' ? ' (crypto)' : '');
    const held = isHeld(item), q = prices[id], p = held && position(item,q);
    if (held && type==='stock' && looksSplit(q,history[id]?.points)) pending.push(label);
    if (sum.conflicting) conflicts.push(label);
    if (sum.short) excess.push(label);
    if (sum.lotProblem) lots.push(label);
    const unrealized = held ? p?.gain ?? null : 0;
    const total = unrealized==null || sum.missingSales ? null : unrealized + sum.realized + sum.dividends;
    return {label,held,shares,cost,unrealized,total,lots:!!sum.usesLots,
      value:p ? p.value : null, basis:cost==null ? null : shares*cost,
      price:p ? q.price : null, at:p ? q.at : null,
      ...summarize(byItem.get(id))};
  }).sort((a,b)=>a.label.localeCompare(b.label));
  const positions = symbols.filter(s=>s.held).sort((a,b)=>(b.value??-1)-(a.value??-1));
  const years = Array.from(byYear,([year,list])=>({year,...summarize(list)})).sort((a,b)=>a.year.localeCompare(b.year));
  const transfers = [...flows].sort((a,b)=>a.d-b.d);
  const netTransfers = transfers.reduce((sum,row)=>sum+row.amount,0);
  const provisional = !!(pending.length || conflicts.length || excess.length);
  const warnings = [];
  if (t.unpriced) warnings.push('Value excludes positions without a usable price. Their weights and total gain are unavailable.');
  if (t.uncosted || t.missingSales) warnings.push('Missing costs or incomplete sales prevent a full gain calculation. N/A marks unavailable figures.');
  if (pending.length) warnings.push('Check for possible splits before relying on values or gains for '+pending.join(', ')+'.');
  if (conflicts.length) warnings.push('Statement splits conflict with market data for '+conflicts.join(', ')+'.');
  if (excess.length) warnings.push('Sales exceed recorded units for '+excess.join(', ')+'. Check quantities and dates.');
  if (lots.length) warnings.push('Check the recorded lot allocations for '+lots.join(', ')+'.');
  const gains = !provisional && t.totalGain!=null && items.length
    ? tradeSeries(items,history,quotes,facts)?.gains : null;
  const stock = items.filter(i=>i.type==='stock');
  return {t,cash:cashLedger ? t.cash : cash,cashLedger,transfers,netTransfers,rows,positions,symbols,years,
    ...summarize(rows),basis:spending(items).basis,
    stockSpend:stock.length && stock.length<items.length ? spending(stock) : null,
    warnings,provisional,gains};
}
