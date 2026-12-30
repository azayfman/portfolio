// Strict interchange format. Reject ambiguous broker columns and mixed
// date formats. Do not overwrite existing history or infer split factors.
import {cleanSymbol, makeBackup, readBackup} from './store.js';
import {settle, today} from './trades.js';
export const columns = 'date,symbol,asset,action,quantity,price,fee';
// Parse quoted descriptions, escaped quotes and embedded newlines locally.
export function csv(text) {
  const rows = [];
  let row = [], cell = '', quoted = false, closed = false;
  for (let i = 0; i <= text.length; i++) {
    const c = text[i] ?? '\n';
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i+1] === '"') { cell += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (c === ',' || c === '\n') {
      row.push(cell.trim());
      cell = '';
      closed = false;
      if (c === '\n') { if (row.some(Boolean)) rows.push(row); row = []; }
    } else if (c === '"' && !cell && !closed) quoted = true;
    else if (closed || c === '"') throw Error('Malformed CSV quoting.');
    else cell += c;
  }
  if (quoted) throw Error('Unclosed CSV quote.');
  return rows;
}

const native = 'date,symbol,asset,activity,quantity,unit price usd,amount usd,realized gain usd,source';
const robinhood = 'activity date,process date,settle date,instrument,description,trans code,quantity,price,amount';
const numeric = /^\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i;
function brokerRow(row, index) {
  const [activity,,,ticker,,code,quantity,price,amount] = row;
  const date = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(activity);
  const type = code.toLowerCase();
  const fail = () => { throw Error('Check Robinhood record '+index+'. Only USD stock Buy and Sell rows with matching net amounts are supported. Nothing imported.'); };
  if (!date || !['buy','sell'].includes(type) || !ticker || !numeric.test(quantity)) fail();
  const dollars = s => /^\$?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(s) ? Number(s.replace(/[$,]/g,'')) : NaN;
  const negative = /^\(.*\)$/.test(amount) || amount.startsWith('-');
  if ((type === 'buy') !== negative) fail();
  const net = dollars(amount.startsWith('(') ? amount.slice(1,-1) : amount.replace(/^-/,''));
  const unit = dollars(price), gross = Number(quantity)*unit;
  const diff = (net-gross)*(negative ? 1 : -1);
  if (!Number.isFinite(diff) || diff < -.005001 || !(unit > 0) || !(net > 0)) fail();
  const fee = diff > .005001 ? Math.round(diff*100)/100 : 0;
  if (fee > gross || fee > Math.max(5,gross*.02)) fail();
  return {net, cells:[date[3]+'-'+date[1].padStart(2,'0')+'-'+date[2].padStart(2,'0'),ticker,'stock',type,quantity,String(unit),String(fee)]};
}

export function importTrades(text, state, facts) {
  const [names=[],...lines] = csv(text.trim().replace(/\r\n?/g,'\n'));
  const header = names.join(',').toLowerCase(), broker = header === robinhood;
  const activity = header === native || header === native+',fee usd';
  if ((!broker && !activity && header !== columns) || names.length !== header.split(',').length || !lines.length) throw Error('Use a supported CSV header shown in Settings.');
  let ignored = 0;
  const file = JSON.parse(makeBackup(state)), touched = new Set();
  const map = new Map(file.items.map(i => [i.type + ':' + i.symbol, i]));
  const decimal = s => numeric.test(s) && Number.isFinite(+s) ? +s : NaN;
  for (const [index,line] of lines.entries()) {
    if (line.length !== names.length) throw Error('Unexpected columns on record '+(index+2)+'.');
    let {cells,net} = broker ? brokerRow(line,index+2) : {cells:line};
    let matchDate = true;
    if (activity) {
      const [day,symbol,asset,label,units,price,amount,,source,fee] = line;
      if ((source === 'Estimated' && label === 'Dividend') || (source === 'Market data' && label.endsWith(' split'))) { ignored++; continue; }
      if (!['Entered','Entered (ex-date)','Broker fill'].includes(source) || !['Bought','Sold','Dividend'].includes(label)) throw Error('Unsupported or undated activity on record '+(index+2)+'. Use a JSON backup for opening balances.');
      const action = {Bought:'buy',Sold:'sell',Dividend:'dividend'}[label];
      if (source === 'Broker fill') net = decimal(amount);
      matchDate = source === 'Entered (ex-date)';
      cells = [day,symbol,asset,action,action === 'dividend' ? amount : units,price,fee || ''];
    }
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
    item.trades.push({d,k,n,p,...(net !== undefined && {net}),...(fee && {fee}),...(k === 'dividend' && matchDate && {matchDate:true})});
    touched.add(id);
  }
  if (!touched.size) throw Error('No entered transactions in this export.');
  const result = readBackup(JSON.stringify({...file,items:[...map.values()]}));
  if (!result || result.items.some(i => touched.has(i.id) && (settle(i.trades,facts[i.id]).short || settle(i.trades,facts[i.id]).lotProblem)))
    throw Error('Invalid amounts or sale exceeds recorded shares. Check historical split coverage first.');
  return {...result, count:lines.length-ignored,ignored,broker};
}
