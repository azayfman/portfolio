import {actionFacts} from './corporate.js';
// Strict interchange format. Reject ambiguous broker columns and mixed
// date formats. Do not overwrite existing history or infer split factors.
import {cleanSymbol, makeBackup, readBackup} from './store.js';
import {settle, today, tradeAmount, detailsHeader} from './trades.js';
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
  const [activity,,,ticker,description,code,quantity,price,amount] = row;
  const date = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(activity);
  const drip = /^drip$/i.test(code) || (/^buy$/i.test(code) && /\b(?:dividend reinvestment|drip)\b/i.test(description));
  const type = drip ? 'buy' : code.toLowerCase();
  const fail = () => { throw Error('Check Robinhood record '+index+'. Check USD Buy, Sell, CDIV or reinvestment details. Nothing imported.'); };
  if (!date || !ticker) fail();
  const day = date[3]+'-'+date[1].padStart(2,'0')+'-'+date[2].padStart(2,'0');
  const dollars = s => /^\$?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(s) ? Number(s.replace(/[$,]/g,'')) : NaN;
  if (type === 'cdiv') {
    const payment = dollars(amount);
    if (!(payment>0) || quantity || price) fail();
    return {cells:[day,ticker,'stock','dividend',String(payment),'','']};
  }
  if (!['buy','sell'].includes(type) || !numeric.test(quantity)) fail();
  const negative = /^\(.*\)$/.test(amount) || amount.startsWith('-');
  if ((type === 'buy') !== negative) fail();
  const net = dollars(amount.startsWith('(') ? amount.slice(1,-1) : amount.replace(/^-/,''));
  const unit = dollars(price), gross = Number(quantity)*unit;
  const diff = (net-gross)*(negative ? 1 : -1);
  if (!Number.isFinite(diff) || diff < -.005001 || !(unit > 0) || !(net > 0)) fail();
  const fee = diff > .005001 ? Math.round(diff*100)/100 : 0;
  if (fee > gross || fee > Math.max(5,gross*.02)) fail();
  return {net, drip, cells:[day,ticker,'stock',type,quantity,String(unit),String(fee)]};
}

export function importTrades(text, state, facts) {
  const [names=[],...lines] = csv(text.trim().replace(/\r\n?/g,'\n'));
  const header = names.join(',').toLowerCase(), broker = header === robinhood;
  const details = header === native+',fee usd'+detailsHeader.toLowerCase();
  const activity = details || header === native || header === native+',fee usd';
  if ((!broker && !activity && header !== columns) || names.length !== header.split(',').length || !lines.length) throw Error('Use a supported CSV header shown in Settings.');
  let ignored = 0, payments = 0, reinvested = 0;
  const entries = [];
  const file = JSON.parse(makeBackup(state)), touched = new Set();
  const map = new Map(file.items.map(i => [i.type + ':' + i.symbol, i]));
  const decimal = s => numeric.test(s) && Number.isFinite(+s) ? +s : NaN;
  for (const [index,line] of lines.entries()) {
    if (line.length !== names.length) throw Error('Unexpected columns on record '+(index+2)+'.');
    let {cells,net,drip} = broker ? brokerRow(line,index+2) : {cells:line};
    let matchDate = !broker;
    if (activity) {
      const [day,symbol,asset,label,units,price,amount,,source,fee] = line;
      if (source === 'Conversion') throw Error('Use a JSON backup to preserve ticker changes and merger ratios.');
      if (source === 'Statement split') throw Error('Use a JSON backup for manual splits so the exact ratio and date are preserved.');
      if ((source === 'Estimated' && label === 'Dividend') || (source === 'Market data' && label.endsWith(' split'))) { ignored++; continue; }
      if (!['Entered','Entered (ex-date)','Broker fill'].includes(source) || !['Bought','Sold','Dividend','Reinvested'].includes(label)) throw Error('Unsupported or undated activity on record '+(index+2)+'. Use a JSON backup for opening balances.');
      const action = {Bought:'buy',Sold:'sell',Dividend:'dividend',Reinvested:'buy'}[label];
      drip = label === 'Reinvested';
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
    if (broker && k === 'dividend') payments++;
    if (drip) reinvested++;
    const entry = {d,k,n,p,...(drip && {drip:true}),...(net !== undefined && {net}),...(fee && {fee}),...(k === 'dividend' && matchDate && {matchDate:true})};
    if (details) {
      const [code,rate,value,originalFee,purchase,lots] = line.slice(10);
      if (code || rate || value || originalFee) entry.fx={code,rate:decimal(rate),value:decimal(value),fee:decimal(originalFee)};
      const reference = raw => {
        if (!/^lot_[A-Za-z0-9_-]{1,64}$/.test(raw)) throw Error('Invalid purchase reference on row '+(index+2)+'.');
        return raw.slice(4);
      };
      if (purchase) entry.lotId=reference(purchase);
      if (lots) entry.lots=lots.split('|').map(pair=>{
        const [raw,n,...extra] = pair.split('=');
        if (extra.length) throw Error('Invalid sale allocation on row '+(index+2)+'.');
        return {id:reference(raw),n:decimal(n)};
      });
    }
    entries.push({id,entry});
    item.trades.push(entry);
    touched.add(id);
  }
  // Only pair explicit, completed reinvestment buys, never similarly sized
  // ordinary buys or market dividend estimates. File order can be newest first.
  if (broker && reinvested) {
    const used = new Set();
    for (const {id,entry} of entries) {
      if (!entry.drip) continue;
      const matches = entries.filter(r => r.id === id && r.entry.k === 'dividend' &&
        r.entry.d <= entry.d && entry.d - r.entry.d <= 7 * 86400000 &&
        Math.abs(r.entry.n - tradeAmount(entry)) < .005 && !used.has(r.entry));
      if (matches.length !== 1) throw Error('Each reinvestment needs a single matching CDIV payment for the same ticker in the preceding seven days. Nothing imported.');
      used.add(matches[0].entry);
    }
  }
  if (!touched.size) throw Error('No entered transactions in this export.');
  const result = readBackup(JSON.stringify({...file,items:[...map.values()]}));
  if (!result || result.items.some(i => touched.has(i.id) && (settle(i.trades,actionFacts(i,facts[i.id])).short || settle(i.trades,actionFacts(i,facts[i.id])).lotProblem)))
    throw Error('Invalid amounts, cash balance or sale exceeds recorded shares. Check prices, lots and split coverage.');
  return {...result, count:lines.length-ignored,ignored,broker,payments,reinvested};
}
