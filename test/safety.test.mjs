import test from 'node:test';
import assert from 'node:assert/strict';
import {createStore, readBackup, makeBackup} from '../js/store.js';
import {protect, unlock} from '../js/vault.js';
import {annualReturn, project, returns, risk} from '../js/reports.js';

const memory = (data = {}) => ({data, getItem:k=>data[k]??null, setItem:(k,v)=>data[k]=v});
test('a stale tab cannot undo a purchase, even during automatic quote updates', () => {
  const disk = memory(), one = createStore(disk), two = createStore(disk);
  one.add('stock','AAPL',{shares:2,cost:4,fee:1});
  assert.equal(two.set({syncedAt:100}),false);
  assert.equal(two.conflict,true);
  assert.equal(createStore(disk).find('stock:AAPL').cost,4.5);
});
test('bad cache entries are isolated and unreadable holdings stay untouched', () => {
  const disk = memory({'pf:history':'{"a":{},"b":{"p":[1],"d":[15]}}','pf:news':'{"items":[{}]}','pf:state':'{broken'});
  const s = createStore(disk);
  assert.equal(s.history.b.points.length,1);
  assert.equal(s.news,null);
  assert.equal(s.set({tab:'portfolio'}),false);
  assert.equal(disk.data['pf:state'],'{broken');
});
test('reject malformed or duplicate rows, invalid saved links and unrecognized settings', () => {
  const file = {app:'portfolio',v:3,items:[{symbol:'A'}]};
  for(const patch of [{items:[...file.items,...file.items]}, {items:[{symbol:'A',trades:[{k:'sell'}]}]}, {settings:{saved:[{t:'x',u:'file:',s:'x',at:1}]}}, {settings:{theme:'bright'}}]) {
    assert.equal(readBackup(JSON.stringify({...file,...patch})),null);
  }
});
test('recovery and snapshots omit keys, restore preserves notes and fails safely on quota', () => {
  const disk=memory(), s=createStore(disk);
  s.set({archive:true,key:'private-key',cash:400});
  const before=makeBackup(s.state), note='x'.repeat(4000);
  s.edit('stock:AAPL',{note});
  assert.equal(s.archives().length,1);
  assert.ok(!s.archives()[0].includes('private-key'));
  assert.ok(s.restoreBackup(readBackup(before)));
  assert.equal(s.find('stock:AAPL').note,'');
  assert.ok(!JSON.stringify(s.recovery).includes('private-key'));
  const undo=readBackup(JSON.stringify(s.recovery));
  assert.ok(s.restoreBackup(undo));
  assert.equal(s.find('stock:AAPL').note,note);
  disk.setItem=()=>{throw Error('quota')};
  assert.equal(s.restoreBackup(readBackup(before)),false);
  assert.equal(s.find('stock:AAPL').note,note);
});
test('encrypted exports require the right password',async()=>{
  const encrypted=JSON.parse(await protect('example','this is a test passphrase'));
  assert.equal(await unlock(encrypted,'this is a test passphrase'),'example');
  await assert.rejects(unlock(encrypted,'different'));
});
test('returns exclude external flows and use dated growth and recovery',()=>{
  const d=86400000;
  const values=returns([[0,0],[d,-10],[365*d,10]],[{k:'buy',amount:100,d:0}]);
  assert.ok(Math.abs(annualReturn(values)-.1)<1e-7);
  assert.equal(risk(values).recovery,365*d);
  assert.equal(returns([[0,0],[d,0]],[{k:'buy',amount:100,d:0},{k:'buy',amount:10,d}]).at(-1).index,1);
  assert.equal(project(100,10,0,12),220);
});
import {columns, importTrades} from '../js/import.js';
test('CSV import is all or nothing, rejects duplicate trades and applies fees',()=>{
  const s=createStore(memory()), text=columns+'\n2025-03-10,AAPL,stock,buy,2,210,1';
  const found=importTrades(text,s.state,s.facts);
  assert.ok(s.restoreBackup(found));
  assert.equal(s.find('stock:AAPL').cost,210.5);
  assert.throws(()=>importTrades(text,s.state,s.facts),/duplicate/);
  assert.throws(()=>importTrades(text.replace('buy','sell').replace(',2,',',5,'),s.state,s.facts),/exceeds/);
});
import {compareLots} from '../js/reports.js';
test('lot comparison adjusts quantities for splits and includes fees on both sides',()=>{
  const trades = [{k:'buy',n:1,p:100,d:1,fee:2},{k:'buy',n:2,p:70,d:3},{k:'sell',n:2,p:80,fee:1,d:4}];
  const oldest = compareLots(trades,[[2,2]]), newest = compareLots(trades,[[2,2]],true);
  assert.equal(oldest.realized,57);
  assert.equal(oldest.basis,140);
  assert.equal(newest.realized,19);
  assert.equal(newest.basis,102);
  assert.equal(trades[0].n,1);
});

test('legacy forecast windows survive restart alongside newer baselines and malformed records', () => {
  const valid = [[1,.6,.1,-.2,.2,null],[2,.55,.15,-.3,.3,21,.54]];
  const disk = memory({'pf:log':JSON.stringify({a:[valid[1],{},valid[0]]})});
  assert.deepEqual(createStore(disk).log.a, valid);
});
test('highest cost first attributes net gains to each purchase through the sale anniversary',()=>{
  const trades = [{k:'buy',d:Date.UTC(2023,0,1),n:2,p:10},
    {k:'buy',d:Date.UTC(2024,1,29),n:1,p:19,fee:1},
    {k:'buy',d:Date.UTC(2024,5,4),n:1,p:15},
    {k:'sell',d:Date.UTC(2025,1,28),n:3,p:25,fee:3}];
  const r = compareLots(trades,[],'highest');
  assert.equal(r.basis,10);
  assert.deepEqual(r.sales.map(s=>[s.long,s.profit]),[[false,4],[false,9],[true,14]]);
  assert.equal(r.realized,27);
});

import {activityCSV,activity} from '../js/trades.js';
test('Robinhood quoted equity fills retain cents and reject unsupported rows and malformed money',()=>{
  const s=createStore(memory());
  const header='Activity Date,Process Date,Settle Date,Instrument,Description,Trans Code,Quantity,Price,Amount\r\n';
  const buy='1/2/2025,,,AAPL,"Apple, Inc.\nCUSIP ""x""",Buy,5,$200.00,"($1,000.00)"';
  const sell='1/3/2025,,,AAPL,Apple,Sell,2,$250.00,$499.97';
  const result=importTrades(header+buy+'\r\n'+sell,s.state,s.facts);
  assert.equal(result.items.find(i=>i.symbol==='AAPL').trades[1].fee,.03);
  assert.throws(()=>importTrades(header+buy+'\n'+sell.replace('Sell','OASGN'),s.state,s.facts));
  assert.throws(()=>importTrades(header+buy.replace('1,000','10,00'),s.state,s.facts));
  assert.throws(()=>importTrades(header+buy.slice(0,-1),s.state,s.facts));
});
test('dated Activity CSV reimports fees and precise ex-date dividends without market estimates',()=>{
  const s=createStore(memory());
  const d=Date.UTC(2025,0,1);
  const trades=[{d,k:'buy',n:2,p:10,fee:.5},{d:d+86400000,k:'dividend',n:.0345,matchDate:true}];
  const rows=activity([{symbol:'ABC',id:'stock:ABC',type:'stock',trades}],{'stock:ABC':{dividends:[[d+172800000,1]]}});
  const result=importTrades(activityCSV(rows),s.state,s.facts);
  const actual=result.items.find(i=>i.symbol==='ABC').trades;
  assert.equal(actual[0].fee,.5);
  assert.equal(actual[1].n,.0345);
  assert.equal(actual[1].matchDate,true);
  assert.equal(result.ignored,1);
});

test('independent tab changes preserve the active symbol, order and unsaved form identity', () => {
  const disk = memory(), first = createStore(disk), second = createStore(disk);
  const opened = second.find('stock:AAPL');
  first.add('stock','TEST',{shares:3,cost:45});
  first.move('stock:TEST','stock:SPY');
  assert.ok(second.acceptItems(opened.id));
  assert.equal(second.find(opened.id), opened);
  assert.equal(second.state.items[0].symbol,'TEST');
  second.edit(opened.id, {note:'draft'});
  assert.equal(createStore(disk).find('stock:TEST').shares,3);
  assert.ok(first.acceptItems('stock:TEST'));
  assert.equal(first.find(opened.id).note,'draft');
  first.takeOut('stock:AAPL');
  assert.equal(second.acceptItems(opened.id), false);
  assert.equal(second.acceptItems(),true);
  assert.equal(second.find(opened.id),undefined);
});

test('another tab changing the open symbol, cash, or storage format still blocks editing', () => {
  for (const mutate of [
    s=>s.edit('stock:AAPL',{note:'different'}),
    s=>s.set({cash:50}),
    s=>s.set({hidden:'all'}),
    s=>s.set({v:100}),
    (_,disk)=>disk.setItem('pf:state','invalid')
  ]) {
    const disk = memory(), a = createStore(disk), b = createStore(disk);
    mutate(a,disk);
    assert.equal(b.acceptItems('stock:AAPL'),false);
    assert.equal(b.set({tab:'portfolio'}),false);
    assert.equal(b.conflict,true);
  }
});

test('a failed edit cannot leak into the next save or remove cached data', () => {
  const disk = memory(), s = createStore(disk), write = disk.setItem;
  const id = 'stock:AAPL';
  s.add('stock','AAPL',{shares:1,cost:10});
  s.saveQuote(id,{price:12,at:5});
  const before = s.state.changed;
  disk.setItem = (k,v) => { if (k === 'pf:state') throw Error('storage full'); write(k,v); };
  assert.equal(s.add('stock','AAPL',{shares:1,cost:20}),null);
  assert.equal(s.add('stock','TEST'),null);
  assert.equal(s.takeOut(id),null);
  assert.equal(s.state.changed,before);
  assert.equal(s.find(id).shares,1);
  assert.equal(s.quotes[id].price,12);
  assert.equal(s.set({hidden:'all'}),false);
  assert.equal(s.state.hidden,'all');
  disk.setItem = write;
  assert.ok(s.set({tab:'news'}));
  assert.equal(createStore(disk).find(id).shares,1);
  assert.equal(createStore(disk).find('stock:TEST'),undefined);
});

test('automatic cash is opt-in, rejects incomplete fills and survives edits, deletes, undo and backups', () => {
  const disk=memory(), s=createStore(disk), start=Date.UTC(2022,1,1);
  const deposit = {amount:20,d:start}, cashLedger={start,opening:50};
  s.add('stock','ABC',{shares:1,cost:10,day:start});
  assert.equal(s.state.cash,null);
  assert.ok(s.set({cashLedger,flows:[deposit],cash:999}));
  assert.equal(s.state.cash,60);
  assert.equal(s.add('stock','ABC',{shares:5,cost:12,day:start,fee:1}),null);
  assert.match(s.editError,/negative/);
  assert.equal(s.add('stock','ABC',{shares:1,day:start}),null);
  assert.match(s.editError,/valid price/);
  assert.equal(s.find('stock:ABC').shares,1);
  assert.ok(s.add('stock','ABC',{shares:1,cost:12,day:start,fee:1}));
  assert.equal(s.state.cash,47);
  const undo=s.takeOut('stock:ABC');
  assert.equal(s.state.cash,70);
  undo();
  assert.equal(s.state.cash,47);
  const fresh=createStore(disk);
  assert.equal(fresh.state.cash,47);
  const b=JSON.parse(makeBackup(fresh.state));
  assert.deepEqual(b.settings.cashLedger,cashLedger);
  b.settings.cash=1;
  assert.equal(readBackup(JSON.stringify(b)).settings.cash,47);
  b.settings.cashLedger.opening=-1;
  assert.equal(readBackup(JSON.stringify(b)),null);
  assert.ok(fresh.set({cashLedger:null}));
  fresh.takeOut('stock:ABC');
  assert.equal(fresh.state.cash,47);
});

test('fractional fill cash and basis use broker rounding with a verified price and amount', () => {
  const s=createStore(memory());
  const header='Activity Date,Process Date,Settle Date,Instrument,Description,Trans Code,Quantity,Price,Amount\n';
  const data=header+'1/2/2025,,,ABC,Equity,Buy,0.1234,$10.00,($1.23)';
  const found=importTrades(data,s.state,s.facts);
  assert.ok(s.restoreBackup(found));
  const item=s.find('stock:ABC');
  assert.equal(item.sum.bought,1.23);
  const out=activityCSV(activity([item],{})), other=createStore(memory());
  assert.equal(importTrades(out,other.state,{}).items.find(i=>i.symbol==='ABC').trades[0].net,1.23);
  assert.throws(()=>importTrades(out.replace('1.23,','1.22,'),other.state,{}));
  const backup=JSON.parse(makeBackup(s.state));
  backup.items.find(i=>i.symbol==='ABC').trades[0].net=10;
  assert.equal(readBackup(JSON.stringify(backup)),null);
});

test('only actual broker dividend reinvestment fills are paired, in either file order, with no extra cash', () => {
  const s=createStore(memory());
  s.set({cashLedger:{start:Date.UTC(2025,0,1),opening:50}});
  const header='Activity Date,Process Date,Settle Date,Instrument,Description,Trans Code,Quantity,Price,Amount\n';
  const credit='1/3/2025,,,ABC,Cash Dividend,CDIV,,,$1.23';
  const fill='1/5/2025,,,ABC,Dividend Reinvestment,Buy,0.1234,$10.00,($1.23)';
  const load = rows => importTrades(header+rows.join('\n'),s.state,s.facts);
  assert.throws(()=>load([fill]),/single matching/);
  assert.throws(()=>load([credit.replace('ABC','XYZ'),fill]));
  assert.throws(()=>load([credit,fill.replace('1/5','1/14')]));
  assert.throws(()=>load([credit.replace('$1.23','($1.23)')]));
  assert.equal(load([credit]).reinvested,0);
  assert.equal(load([credit,fill.replace('Dividend Reinvestment','Apple')]).reinvested,0);
  const found=load([fill,credit]);
  assert.equal(found.payments,1);
  assert.equal(found.reinvested,1);
  assert.ok(s.restoreBackup(found));
  assert.equal(s.state.cash,50);
  const item=s.find('stock:ABC');
  assert.equal(item.trades[0].matchDate,undefined);
  assert.equal(item.trades[1].drip,true);
  assert.equal(item.shares,.1234);
  const out=activityCSV(activity([item],{})), other=createStore(memory());
  assert.equal(importTrades(out,other.state,{}).items.find(i=>i.symbol==='ABC').trades[1].drip,true);
});

import {exchange} from '../js/currency.js';
test('Activity exports round-trip currency and purchase IDs without spreadsheet formulas or reset lot elections', () => {
  const s=createStore(memory()), d=Date.UTC(2025,0,1);
  const item={id:'stock:ABC',symbol:'ABC',type:'stock',trades:[
    {k:'buy',n:1,p:20,d,lotId:'one'},
    exchange({k:'buy',n:1,p:15,d,lotId:'-two',fee:.1},'EUR',1.2),
    {k:'sell',n:1,p:50,d:d+86400000,lots:[{id:'-two',n:1}]}
  ]};
  const csv=activityCSV(activity([item],{}));
  assert.ok(!csv.includes(',-two'));
  assert.match(csv,/lot_-two=1/);
  const fresh=importTrades(csv,s.state,{});
  assert.ok(s.restoreBackup(fresh));
  assert.equal(s.find(item.id).cost,20);
  assert.equal(s.find(item.id).trades[1].fx.rate,1.2);
  assert.throws(()=>importTrades(csv.replace('lot_-two=1','lot_none=1'),createStore(memory()).state,{}));
  assert.throws(()=>importTrades(csv.replace('EUR,1.2','EUR,1.3'),createStore(memory()).state,{}));
});

test('snapshot quota failures retry, then skip same-day archive reads and preserve the first copy',()=>{
  const disk=memory(),read=disk.getItem,write=disk.setItem;
  let reads=0;
  disk.getItem=k=>{if(k==='pf:archives') reads++;return read(k);};
  disk.setItem=(k,v)=>{if(k==='pf:archives') throw Error('quota');write(k,v);};
  const s=createStore(disk);
  s.set({archive:true});
  s.edit('stock:AAPL',{note:'one'});
  assert.ok(s.archiveFailed);
  disk.setItem=write;
  s.edit('stock:AAPL',{note:'two'});
  assert.equal(s.archiveFailed,false);
  const count=reads,copy=disk.data['pf:archives'];
  s.edit('stock:AAPL',{note:'three'});
  assert.equal(reads,count);
  assert.equal(disk.data['pf:archives'],copy);
  assert.match(copy,/one/);
});

import {runInNewContext} from 'node:vm';
import {readFileSync} from 'node:fs';
test('first paint reads only the selected registered portfolio theme',()=>{
  const script=readFileSync(new URL('../js/theme.js',import.meta.url),'utf8');
  const id='12345678-abcd-4321-1234-123456789012';
  const disk=memory({'pf:accounts':JSON.stringify([{id,name:'Second'}]),
    'pf:state':'{"theme":"light"}',['pf:'+id+':state']:'{"theme":"dark"}'});
  for(const [search,expected] of [['','light'],['?portfolio='+id,'dark'],['?portfolio=other','light']]){
    const document={documentElement:{dataset:{}}};
    runInNewContext(script,{URLSearchParams,location:{search},localStorage:disk,document});
    assert.equal(document.documentElement.dataset.theme,expected);
  }
});

import {schwabHeader} from '../js/import.js';
test('Schwab activity verifies explicit fees and net amounts before appending any rows',()=>{
  const s=createStore(memory());
  const parse=rows=>importTrades(schwabHeader+'\n'+rows,s.state,{});
  const buy='01/02/2025,Buy,ABC,"Example, Inc.",10,$30.00,$0.50,-$300.50';
  const sell='01/04/2025,Sell,ABC,Example,2,$40,$0.10,$79.90';
  const credit='01/05/2025,Reinvest Dividend,ABC,Example,,,,$3.00';
  const drip='01/05/2025,Reinvest Shares,ABC,Example,0.1,$30,,-$3.00';
  const rows=parse([sell,buy,credit,drip].join('\n'));
  assert.ok(rows.schwab);
  assert.deepEqual(rows.preview,{symbols:1,buy:303.5,sell:79.9,dividend:3,fees:.6});
  assert.equal(rows.reinvested,1);
  const trades=rows.items.find(i=>i.symbol==='ABC').trades;
  assert.equal(trades[0].fee,.5);
  assert.equal(trades[1].net,79.9);
  for (const bad of [sell.replace('$79.90','$80.00'),sell.replace('Sell','Transfer'),drip,
    sell.replace('2,$40','-2,$40'),sell.replace('$0.10','-$0.10')])
    assert.throws(()=>parse(buy+'\n'+bad));
  assert.equal(s.find('stock:ABC'),undefined);
});

test('imports reject ambiguous predecessor fills and malformed negative sale proceeds',()=>{
  const s=createStore(memory());
  const item=s.add('stock','OLDSYM',{shares:10,cost:12,day:Date.UTC(2024,0,1)});
  assert.ok(s.convert(item,'NEWSYM',Date.UTC(2025,0,5),2));
  for (const symbol of ['OLDSYM','NEWSYM']) {
    assert.throws(()=>importTrades(columns+'\n2025-01-02,'+symbol+',stock,buy,1,20,',s.state,{}),/predates/);
  }
  assert.throws(()=>importTrades(schwabHeader+'\n01/06/2025,Sell,NEWSYM,Example,2,$40,,($80.000',s.state,{}),/Schwab/);
  assert.equal(importTrades(columns+'\n2025-01-06,NEWSYM,stock,buy,1,20,',s.state,{}).count,1);
});

test('batch read status persists once, stays bounded and survives a failed write', () => {
  const disk = memory(), s = createStore(disk);
  assert.ok(s.markSeen('original'));
  assert.ok(s.markSeen(...Array.from({length:400}, (_,i)=>'report'+i), 'report399'));
  assert.equal(s.seen.length,400);
  assert.equal(s.seen[0],'report0');
  disk.setItem = () => {throw Error('full')};
  assert.equal(s.markSeen('another'), false);
  assert.deepEqual(s.seen, createStore(disk).seen);
});

test('a failed portfolio write keeps the previous recovery point and active holdings',()=>{
  const disk=memory(), s=createStore(disk);
  const initial=readBackup(makeBackup(s.state));
  s.set({cash:123});
  assert.ok(s.restoreBackup(initial));
  const recovery=disk.data['pf:recovery'], state=disk.data['pf:state'];
  const write=disk.setItem;
  disk.setItem=(k,v)=>{if(k==='pf:state') throw Error('quota');write(k,v);};
  assert.equal(s.restoreBackup(readBackup(recovery)),false);
  assert.equal(disk.data['pf:state'],state);
  assert.equal(disk.data['pf:recovery'],recovery);
  assert.equal(s.recovery.cash ?? s.recovery.settings?.cash,123);
});

import {observationHistory} from '../js/research.js';
test('research history survives backup, separates tickers and reports percentage point changes',()=>{
  const s=createStore(memory()), row={symbol:'AAPL',date:86400000,kind:'institutions',value:60,base:100};
  const observations=[row,{...row,date:2*row.date,value:70},{...row,symbol:'MSFT'}];
  assert.ok(s.edit('stock:AAPL',{observations}));
  const rows=readBackup(makeBackup(s.state)).items.find(i=>i.symbol==='AAPL').observations;
  assert.equal(observationHistory(rows,'AAPL','institutions')[0].delta,10);
  assert.equal(observationHistory(rows,'MSFT','institutions').length,1);
  assert.equal(readBackup(makeBackup(s.state).replace('"base": 100','"base": 0')),null);
});

test('short interest uses the matching daily volume for each report',()=>{
  const row={kind:'shortInterest',date:86400000,symbol:'ABC',value:12000,base:4000};
  const rows=observationHistory([row,{...row,date:172800000,base:3000}],'ABC',row.kind);
  assert.equal(rows[0].ratio,4);
  assert.equal(rows[0].delta,1);
  assert.equal(observationHistory([{...row,base:0}],'ABC',row.kind).length,0);
});

test('chart strokes restore per symbol and reject invalid saved coordinates',()=>{
  const disk=memory(),s=createStore(disk);
  const ink={daily:[[[1,20],[2,21]]],intraday:[]};
  assert.ok(s.edit('stock:AAPL',{ink}));
  assert.deepEqual(createStore(disk).find('stock:AAPL').ink,ink);
  const backup=JSON.parse(makeBackup(s.state));
  const item=backup.items.find(i=>i.symbol==='AAPL');
  item.ink.daily[0][0][1]=null;
  assert.equal(readBackup(JSON.stringify(backup)),null);
});

import {fidelityHeader} from '../js/import.js';
test('Fidelity equity history verifies net amounts, negative sale quantities and separate fees',()=>{
  const s=createStore(memory());
  const buy='01/02/2025,YOU BOUGHT ABC,ABC,Example,Cash,30,5,0.50,0.05,,-150.55,,01/03/2025';
  const sale='01/03/2025,YOU SOLD ABC,ABC,Example,Cash,32,-2,,0.10,,63.90,,01/06/2025';
  const parse=line=>importTrades([fidelityHeader,buy,line].join('\n'),s.state,{});
  assert.equal(parse(sale).preview.sell,63.9);
  assert.equal(parse(sale).preview.buy,150.55);
  for(const bad of [sale.replace('63.90','64.00'),sale.replace('YOU SOLD','TRANSFER'),
    sale.replace('Cash','Options'),sale.replace('0.10,,','0.10,5,')]) assert.throws(()=>parse(bad));
});

test('Robinhood update skips only saved matches and previews only new rows',()=>{
  const s=createStore(memory());
  const header='Activity Date,Process Date,Settle Date,Instrument,Description,Trans Code,Quantity,Price,Amount\n';
  const buy='1/2/2025,,,AAPL,Apple,Buy,5,$200,($1000)';
  const payment='1/3/2025,,,AAPL,Apple,CDIV,,,$2';
  const drip='1/4/2025,,,AAPL,Apple,DRIP,0.01,$200,($2)';
  const report=header+buy+'\n'+payment;
  assert.ok(s.restoreBackup(importTrades(report,s.state,s.facts)));
  const update=text=>importTrades(text,s.state,s.facts,{updateRobinhood:true});
  assert.throws(()=>update(report),/All Robinhood/);
  assert.throws(()=>importTrades(report,s.state,s.facts),/duplicate/);
  assert.throws(()=>update(report+'\n'+buy),/Identical/);
  assert.throws(()=>update(report.replace('$1000','$1000.004')),/Ambiguous/);
  assert.throws(()=>update(report.replace('$1000','$1001')),/Ambiguous/);
  assert.throws(()=>update(header+buy+'\n'+drip),/matching dividend/);
  assert.throws(()=>update('date,symbol,asset,action,quantity,price,fee\n2025-01-01,AAPL,stock,buy,2,3,0'),/nine-column/);
  const result=update(report+'\n'+drip);
  assert.equal(result.count,1);
  assert.equal(result.matched,2);
  assert.equal(result.preview.buy,2);
  assert.equal(result.preview.dividend,0);
  assert.ok(s.restoreBackup(result));
  assert.throws(()=>update(report+'\n'+drip),/All Robinhood/);
});
