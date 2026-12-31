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
const dollars = s => /^\$?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(s) ? Number(s.replace(/[$,]/g,'')) : NaN;
export const schwabHeader='Date,Action,Symbol,Description,Quantity,Price,Fees & Comm,Amount';
export const fidelityHeader='Run Date,Action,Symbol,Description,Type,Price ($),Quantity,Commission ($),Fees ($),Accrued Interest ($),Amount ($),Cash Balance ($),Settlement Date';
function fidelityRow(row,index) {
  const [date,description,symbol,,type,price,quantity,commission,fees,interest,amount]=row;
  const kind=/^(YOU BOUGHT|YOU SOLD|DIVIDEND RECEIVED|REINVESTMENT)\b/i.exec(description)?.[1].toUpperCase();
  const action={'YOU BOUGHT':'Buy','YOU SOLD':'Sell','DIVIDEND RECEIVED':'Cash Dividend',REINVESTMENT:'Reinvest Shares'}[kind];
  const charge=dollars(commission||'0')+dollars(fees||'0');
  if (!action || !/^(cash|margin)$/i.test(type) || dollars(interest||'0')!==0 ||
      !Number.isFinite(charge) || /\b(?:CALL|PUT)\s*\(/i.test(description))
    throw Error('Unsupported Fidelity row '+index+'. Check USD equity actions and fees.');
  const units=action==='Sell'?quantity.replace(/^-/,''):quantity;
  return schwabRow([date,action,symbol,'',units,price,charge.toFixed(8),amount],index,'Fidelity');
}
function schwabRow(row,index,brokerName='Schwab') {
  const [date,action,symbol,,units,price,charge,amount]=row;
  const fail=()=>{throw Error('Check '+brokerName+' row '+index+'. Verify USD stock action, units, fees and net amount. Nothing imported.');};
  const parts=/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(date);
  if (!parts || !symbol) fail();
  const day=parts[3]+'-'+parts[1].padStart(2,'0')+'-'+parts[2].padStart(2,'0');
  const fee=charge?dollars(charge):0;
  if (!Number.isFinite(fee)) fail();
  if (['Cash Dividend','Qualified Dividend','Reinvest Dividend'].includes(action)) {
    const paid=dollars(amount);
    if (units || price || fee || !(paid>0)) fail();
    return {cells:[day,symbol,'stock','dividend',String(paid),'','']};
  }
  const drip=action==='Reinvest Shares', buy=action==='Buy'||drip;
  if (!buy && action!=='Sell') fail();
  const negative=amount.startsWith('-') || /^\(.*\)$/.test(amount);
  const net=dollars(amount.startsWith('(') && amount.endsWith(')')?amount.slice(1,-1):amount.replace(/^-/,''));
  const quantity=units.includes('$')?NaN:dollars(units), unit=dollars(price);
  const expected=quantity*unit+(buy?fee:-fee);
  if (negative!==buy || !(unit>0 && quantity>0 && net>0) || !Number.isFinite(expected) ||
      Math.abs(expected-net)>.005001) fail();
  return {net,drip,cells:[day,symbol,'stock',buy?'buy':'sell',String(quantity),String(unit),String(fee)]};
}

function brokerRow(row, index) {
  const [activity,,,ticker,description,code,quantity,price,amount] = row;
  const date = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(activity);
  const drip = /^drip$/i.test(code) || (/^buy$/i.test(code) && /\b(?:dividend reinvestment|drip)\b/i.test(description));
  const type = drip ? 'buy' : code.toLowerCase();
  const fail = () => { throw Error('Check Robinhood record '+index+'. Check USD Buy, Sell, CDIV or reinvestment details. Nothing imported.'); };
  if (!date || !ticker) fail();
  const day = date[3]+'-'+date[1].padStart(2,'0')+'-'+date[2].padStart(2,'0');
  if (type === 'cdiv') {
    const payment = dollars(amount);
    if (!(payment>0) || quantity || price) fail();
    return {cells:[day,ticker,'stock','dividend',String(payment),'','']};
  }
  if (!['buy','sell'].includes(type) || !numeric.test(quantity)) fail();
  const negative = /^\(.*\)$/.test(amount) || amount.startsWith('-');
  if ((type === 'buy') !== negative) fail();
  const net = dollars(amount.startsWith('(') && amount.endsWith(')') ? amount.slice(1,-1) : amount.replace(/^-/,''));
  const unit = dollars(price), gross = Number(quantity)*unit;
  const diff = (net-gross)*(negative ? 1 : -1);
  if (!Number.isFinite(diff) || diff < -.005001 || !(unit > 0) || !(net > 0)) fail();
  const fee = diff > .005001 ? Math.round(diff*100)/100 : 0;
  if (fee > gross || fee > Math.max(5,gross*.02)) fail();
  return {net, drip, cells:[day,ticker,'stock',type,quantity,String(unit),String(fee)]};
}

export function importTrades(text, state, facts, {updateRobinhood=false}={}) {
  const [names=[],...lines] = csv(text.trim().replace(/\r\n?/g,'\n'));
  const header = names.join(',').toLowerCase(), schwab = header===schwabHeader.toLowerCase();
  const fidelity=header===fidelityHeader.toLowerCase();
  const broker = header===robinhood || schwab || fidelity;
  const details = header === native+',fee usd'+detailsHeader.toLowerCase();
  const activity = details || header === native || header === native+',fee usd';
  if ((!broker && !activity && header !== columns) || names.length !== header.split(',').length || !lines.length) throw Error('Use a supported CSV header shown in Settings.');
  if (updateRobinhood && header !== robinhood) throw Error('Choose a nine-column Robinhood activity CSV.');
  const matched = [], seen = new Set(), saved = new Map();
  const fillKey = (id,t) => JSON.stringify([id,t.d,t.k,t.n,t.p]);
  let ignored = 0, payments = 0, reinvested = 0;
  const entries = [];
  const file = JSON.parse(makeBackup(state)), touched = new Set();
  const map = new Map(file.items.map(i => [i.type + ':' + i.symbol, i]));
  // Index once per import. Both predecessor and successor symbols can
  // otherwise create duplicate positions for trades before a conversion.
  const converted = new Map(), signatures = new Map();
  for (const item of file.items) {
    if (updateRobinhood) {
      for (const t of item.trades) {
        const key = fillKey(item.type+':'+item.symbol,t);
        saved.set(key,saved.has(key) ? null : t);
      }
    }
    for (const c of item.conversions ?? []) {
      for (const symbol of [c.from,item.symbol])
        converted.set(symbol,Math.max(converted.get(symbol) ?? -Infinity,c.d));
    }
  }
  const signature = t => JSON.stringify([t.d,t.k,t.n,t.p,t.fee || 0]);
  const decimal = s => numeric.test(s) && Number.isFinite(+s) ? +s : NaN;
  for (const [index,line] of lines.entries()) {
    if (line.length !== names.length) throw Error('Unexpected columns on record '+(index+2)+'.');
    let {cells,net,drip} = fidelity ? fidelityRow(line,index+2) : schwab ? schwabRow(line,index+2) : broker ? brokerRow(line,index+2) : {cells:line};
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
    if (type==='stock' && d < converted.get(symbol)) {
      throw Error('Row '+(index+2)+' predates a recorded conversion. Check the predecessor ticker in Activity before adding this trade.');
    }
    if (!map.has(id)) map.set(id,{symbol,type,trades:[]});
    const item = map.get(id);
    if (!signatures.has(id)) signatures.set(id, new Set(item.trades.map(signature)));
    const known = signatures.get(id), key = signature({d,k,n,p,fee});
    if (updateRobinhood) {
      const identity = fillKey(id,{d,k,n,p});
      if (seen.has(identity)) throw Error('Identical fills in this report on row '+(index+2)+'. Review them manually. Nothing imported.');
      seen.add(identity);
      if (saved.has(identity)) {
        const old = saved.get(identity);
        if (!old || signature(old)!==key || old.net!==net || !!old.drip!==!!drip || old.matchDate || old.fx)
          throw Error('Ambiguous Robinhood match on row '+(index+2)+'. Compare the saved activity before importing.');
        matched.push({id,entry:old});
        continue;
      }
    }
    if (known.has(key)) throw Error('Possible duplicate on row ' + (index+2) + '. Nothing imported.');
    known.add(key);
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
  if (broker && (reinvested || matched.some(r=>r.entry.drip))) {
    const report = entries.concat(matched);
    const used = new Set();
    for (const {id,entry} of report) {
      if (!entry.drip) continue;
      const matches = report.filter(r => r.id === id && r.entry.k === 'dividend' &&
        r.entry.d <= entry.d && entry.d - r.entry.d <= 7 * 86400000 &&
        Math.abs(r.entry.n - tradeAmount(entry)) < .005 && !used.has(r.entry));
      if (matches.length !== 1) throw Error('Each reinvestment needs a single matching dividend payment for the same ticker in the preceding seven days. Nothing imported.');
      used.add(matches[0].entry);
    }
  }
  if (!touched.size && matched.length) throw Error('All Robinhood rows match saved activity. Nothing changed.');
  if (!touched.size) throw Error('No entered transactions in this export.');
  const result = readBackup(JSON.stringify({...file,items:[...map.values()]}));
  if (!result || result.items.some(i => {
    if (!touched.has(i.id)) return false;
    const check = settle(i.trades,actionFacts(i,facts[i.id]));
    return check.short || check.lotProblem;
  }))
    throw Error('Invalid amounts, cash balance or sale exceeds recorded shares. Check prices, lots and split coverage.');
  const preview = {symbols:touched.size,buy:0,sell:0,dividend:0,fees:0};
  for (const {entry} of entries) {
    preview[entry.k] += tradeAmount(entry);
    preview.fees += entry.fee || 0;
  }
  return {...result, preview, count:entries.length,matched:matched.length,ignored,broker,schwab,fidelity,payments,reinvested};
}
