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
  const items=new Map(), ambiguous=new Set();
  for (const item of state.items) {
    // A ticker can be reused after a merger. A later purchase must not
    // overwrite the former issuer when checking an older statement.
    if (!item.trades.some(t=>t.open || t.d<=date)) continue;
    const id=item.type+':'+symbolOn(item,date);
    if (items.has(id)) ambiguous.add(id);
    items.set(id,item);
  }
  for (const id of new Set([...positions.keys(),...items.keys()])) {
    const item=items.get(id), reported=positions.get(id), [type,symbol]=id.split(':');
    let n=0, cost=0, issue;
    if (ambiguous.has(id)) {
      issue='Multiple records use this ticker on the statement date';
      n=null;
    } else if (type==='cash') {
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

// One level only. Unknown constituents remain assigned to their fund.
export function fundExposure(text, positions) {
  const [header=[],...rows]=csv(text.trim().replace(/\r\n?/g,'\n'));
  if (header.join(',').toLowerCase()!=='fund,symbol,weight_percent' || !rows.length)
    throw Error('Use fund,symbol,weight_percent followed by one row per constituent.');
  const held=new Map(positions.map(p=>[p.symbol,p.value]));
  const funds=new Map(), exposure=new Map();
  for (const row of rows) {
    const [fund,symbol,weight]=row.map(v=>v.toUpperCase());
    if (row.length!==3 || !held.has(fund) || !/^[A-Z0-9][A-Z0-9.-]{0,11}$/.test(symbol) ||
        symbol===fund || !/^\d+(\.\d+)?$/.test(weight) || !(+weight>0))
      throw Error('Use held fund symbols, distinct constituent tickers and positive decimal percentages.');
    const entries=funds.get(fund)??new Map();
    if (entries.has(symbol)) throw Error('Duplicate constituent in '+fund+'.');
    entries.set(symbol,+weight);
    funds.set(fund,entries);
  }
  function add(symbol,source,value) {
    const entry=exposure.get(symbol)??{symbol,value:0,sources:[]};
    entry.value+=value;
    entry.sources.push(source);
    exposure.set(symbol,entry);
  }
  let total=0, remainder=0;
  for (const [ticker,value] of held) {
    if (!Number.isFinite(value) || value<=0) throw Error('Prices are needed for all stock and ETF positions.');
    total+=value;
    if (!funds.has(ticker)) { add(ticker,'Direct',value); continue; }
    let weight=0;
    for (const [symbol,pct] of funds.get(ticker)) {
      weight+=pct;
      add(symbol,ticker,value*pct/100);
    }
    if (weight>100+1e-8) throw Error(ticker+' weights exceed 100%.');
    remainder+=value*Math.max(0,100-weight)/100;
  }
  const list=[...exposure.values()].sort((a,b)=>b.value-a.value);
  // Compare percentage weights rather than dollar amounts. Missing
  // constituents add no overlap, so these are lower bounds.
  const pairs=[];
  const names=[...funds.keys()];
  for (const [i,left] of names.entries()) for (const right of names.slice(i+1)) {
    let weight=0,shared=0;
    const a=funds.get(left),b=funds.get(right);
    for (const [symbol,pct] of a) if (b.has(symbol)) {
      shared++;
      weight+=Math.min(pct,b.get(symbol));
    }
    pairs.push({left,right,weight,shared});
  }
  return {total,remainder,list,pairs:pairs.sort((a,b)=>b.weight-a.weight)};
}
