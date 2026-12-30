// Strict interchange format. Reject ambiguous broker columns and mixed
// date formats. Do not overwrite existing history or infer split factors.
import {cleanSymbol, makeBackup, readBackup} from './store.js';
import {settle, today} from './trades.js';
export const columns = 'date,symbol,asset,action,quantity,price,fee';
export function importTrades(text, state, facts) {
  const [header,...lines] = text.trim().split(/\r?\n/);
  if (header.toLowerCase() !== columns || !lines.length) throw Error('Use the CSV header shown in Settings.');
  const file = JSON.parse(makeBackup(state)), touched = new Set();
  const map = new Map(file.items.map(i => [i.type + ':' + i.symbol, i]));
  const decimal = s => /^\d+(?:\.\d+)?$/.test(s) ? Number(s) : NaN;
  for (const [index,line] of lines.entries()) {
    const cells = line.split(',').map(s => s.trim());
    const [date,ticker,type,k,qty,unit,charge] = cells;
    const d = Date.parse(date), symbol = cleanSymbol(type,ticker), n = decimal(qty), fee = charge ? decimal(charge) : 0;
    const p = unit ? decimal(unit) : null;
    if (cells.length !== 7 || !ticker || !symbol || !['stock','crypto'].includes(type) ||
        !['buy','sell','dividend'].includes(k) || !Number.isFinite(d) || d > today() ||
        new Date(d).toISOString().slice(0,10) !== date || !(n>0) || !(fee>=0) ||
        (k === 'dividend' ? p !== null || fee !== 0 : p === null || !(p >= 0))) throw Error('Check CSV row ' + (index+2) + '. Nothing imported.');
    const id = type + ':' + symbol;
    if (!map.has(id)) map.set(id,{symbol,type,trades:[]});
    const item = map.get(id);
    if (item.trades.some(t => t.d === d && t.k === k && t.n === n && t.p === p && (t.fee||0) === fee))
      throw Error('Possible duplicate on row ' + (index+2) + '. Nothing imported.');
    item.trades.push({d,k,n,p,...(fee && {fee}),...(k === 'dividend' && {matchDate:true})});
    touched.add(id);
  }
  const result = readBackup(JSON.stringify({...file,items:[...map.values()]}));
  if (!result || result.items.some(i => touched.has(i.id) && settle(i.trades,facts[i.id]).short))
    throw Error('Invalid amounts or sale exceeds recorded shares. Check historical split coverage first.');
  return {...result, count:lines.length};
}
