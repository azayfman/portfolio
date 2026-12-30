import {actionFacts, symbolOn} from './corporate.js';
// Compare statement positions at close of business. Never synthesize entries
// from a discrepancy: missing fills, different lot conventions and corporate
// actions can all produce the same apparent difference.
import {csv} from './import.js';
import {cleanSymbol} from './store.js';
import {settle, today} from './trades.js';
import {reconcileCash} from './cash.js';

export const statementHeader = 'date,symbol,asset,quantity,basis_usd';
const number = v => /^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(v) && Number.isFinite(+v) ? +v : null;
export function readStatement(text) {
  const [names=[], ...rows] = csv(text.trim().replace(/\r\n?/g,'\n'));
  if (!rows.length || names.length !== 5 || names.join(',').toLowerCase() !== statementHeader)
    throw Error('Use the positions header and at least one statement row.');
  const positions = new Map();
  let date;
  for (const [i,row] of rows.entries()) {
    const [day,ticker,asset,qty,basis] = row;
    const type=asset?.toLowerCase(), symbol=cleanSymbol(type,ticker);
    const n=number(qty), cost=basis ? number(basis) : null, d=Date.parse(day);
    if (row.length!==5 || !symbol || !['stock','crypto','cash'].includes(type) ||
        n==null || (basis && cost==null) || (type==='cash' && (symbol!=='USD' || basis)) ||
        !Number.isFinite(d) || d>today() || new Date(d).toISOString().slice(0,10)!==day ||
        (date!=null && d!==date)) throw Error('Check row ' + (i+2) + '. Use one statement date, unsigned amounts and one USD cash row at most.');
    date=d;
    const id=type+':'+symbol;
    if (positions.has(id)) throw Error('Combine multiple lots of ' + symbol + ' into one row.');
    positions.set(id,{type,symbol,n,cost});
  }
  return {date,positions};
}

export function statementComparison({date,positions}, state, facts) {
  const matching=[], differences=[];
  const items = new Map(state.items.filter(i=>i.trades.length).map(i=>[i.type+':'+symbolOn(i,date),i]));
  for (const id of new Set([...positions.keys(),...items.keys()])) {
    const item=items.get(id), reported=positions.get(id), {type,symbol}=reported ?? item;
    let n=0, cost=0, issue;
    if (type==='cash') {
      const base=state.cashLedger;
      n=date===today() ? state.cash ?? 0 : base && base.start<=date
        ? reconcileCash(state,base.start,base.opening,date).balance : null;
      if (n==null) issue='No cash history for this date';
    } else if (item) {
      const trades=item.trades.filter(t=>t.d<=date);
      const splits=(actionFacts(item,facts[item.id])?.splits ?? []).filter(([d])=>d<=date);
      const sum=settle(trades,{splits});
      n=sum.shares ?? 0;
      cost=sum.cost==null && n ? null : n*(sum.cost ?? 0);
      if (date!==today() && item.trades.some(t=>t.open)) issue='Undated opening balance';
      else if (sum.short || sum.lotProblem) issue='Check sales or split dates';
      else if (!reported && !n) continue;
    }
    if (!issue) {
      if (!reported) issue='Missing on statement';
      else if (!item && type!=='cash' && reported.n) issue='Missing in portfolio';
      else if (Math.abs(n-reported.n) > (type==='cash' ? .005 : Math.max(1e-10,n*1e-10))) issue=type==='cash'?'Cash differs':'Quantity differs';
      else if (reported.cost!=null && (cost==null || Math.abs(cost-reported.cost)>.005)) issue=cost==null?'Missing basis':'Cost basis differs';
    }
    const row={id,type,symbol,n,cost,issue,reported};
    (issue ? differences : matching).push(row);
  }
  return {matching,differences};
}
