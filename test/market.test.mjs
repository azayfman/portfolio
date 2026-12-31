import test from 'node:test';
import assert from 'node:assert/strict';
import {createSync} from '../js/sync.js';
import {createBackfill} from '../js/backfill.js';
import {createStore} from '../js/store.js';
import {createDaily, join, readDaily} from '../js/daily.js';
import {getQuote, getToday, getHistory, QuoteError} from '../js/providers.js';
import {adjustTargets, closeOf, crossedTargets, isOpen, lastClosed} from '../js/market.js';

test('US equity half-days change both the open flag and the daily close', () => {
  for (const [date, hour] of [['2025-07-03', 17], ['2026-11-27', 18], ['2026-12-24', 18]]) {
    const day = Date.parse(date), close = day + hour * 3_600_000;
    assert.equal(closeOf(day), close);
    assert.ok(isOpen(close - 1) && !isOpen(close));
    assert.equal(lastClosed(close), day);
    assert.ok(lastClosed(close - 1) < day);
  }
});

test('split adjustment runs once, quotations and intraday extremes respect target dates', () => {
  const item = {type: 'stock', above: 110, below: 90, targetAt: Date.parse('2026-12-21T20:00Z')};
  const day = Date.parse('2026-12-22'), splits = [[day, 2]];
  const next = {...item, ...adjustTargets(item, splits)};
  assert.equal(next.above, 55);
  assert.equal(next.below, 45);
  assert.equal(adjustTargets(next, splits), null);
  assert.deepEqual(crossedTargets(next, {at: item.targetAt, price: 100, closing: true}), []);
  const q = {at: closeOf(day), price: 51, high: 56, low: 42};
  const hits = crossedTargets(next, q);
  assert.deepEqual(hits.map(x => x.side), ['above', 'below']);
  assert.deepEqual(crossedTargets({...next, hit: hits[0]}, q), [hits[1]]);
  assert.deepEqual(crossedTargets({...next, targetAt: q.at - 3600_000}, q), []);
});

test('partial or stale history does not truncate newer dates and bad ranges are omitted', () => {
  const original = [[1, 10], [2, 20], [3, 30], [4, 40]];
  assert.deepEqual(join(original, [[1, 9], [3, 29]]), [[1, 9], [2, 20], [3, 29], [4, 40]]);
  const f = {d: [18000, 1], p: [2, 3], q: [1, 4, 2]};
  const {quote} = readDaily(f);
  assert.deepEqual([quote.price, quote.open, quote.high, quote.low], [3, null, null, null]);
  assert.throws(() => readDaily({...f, x: [[18001, 0]]}));
  assert.throws(() => readDaily({...f, v: [[18002, 10]]}));
});

test('independently cached files cannot be marked with a different revision', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({revision: 'old', d: [18000], p: [2]}));
  const daily = createDaily('market/');
  await assert.rejects(daily.stock('ABC', undefined, 'new'), /revision/);
  await assert.rejects(daily.symbols(undefined, 'new'), /revision/);
});

test('stock providers reject missing timestamps, distinguish plan errors, and share a quota', async t => {
  let response = () => Response.json({c: 10});
  t.mock.method(globalThis, 'fetch', async () => response());
  const item = {type: 'stock', symbol: 'ABC'};
  await assert.rejects(getQuote(item, {key: 'test'}), {kind: 'network'});
  response = () => new Response(null, {status: 403});
  await assert.rejects(getQuote(item, {key: 'test'}), {kind: 'denied'});
  response = () => Response.json({values: [{datetime: '2025-01-02', close: '10'}]});
  const options = {chartKey: 'test'};
  for (let i = 0; i < 8; i++) await getHistory(item, options);
  await assert.rejects(getToday(item, options), {kind: 'limit'});
});

test('failing quotes rotate to the back without falsely reporting success', async () => {
  const items = Array.from({length: 51}, (_, n) => ({id: String(n), type: 'stock'}));
  const calls = [], store = {state: {items, key: 'test'}, quotes: {}};
  const sync = createSync({store, isOnline: () => true, isVisible: () => true, onChange() {},
    getQuote: async item => { calls.push(item.id); throw new QuoteError('unknown'); }});
  try {
    await sync.wake();
    assert.equal(calls.length, 50);
    assert.equal(sync.status, 'partial');
    await sync.wake();
    assert.equal(new Set(calls).size, 51);
  } finally { sync.offline(); }
});

test('only failed symbols are retried before the next regular refresh', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const calls = [], store = createStore({getItem(k) { return this[k] ?? null; }, setItem(k, v) { this[k] = v; }});
  store.replace(store.state.items.filter(i => i.type === 'crypto'));
  const sync = createSync({store, isOnline: () => true, isVisible: () => true, onChange() {},
    getQuote: async i => {
      calls.push(i.symbol);
      if (i.symbol === 'ETH') throw new QuoteError('network');
      return {price: 10, at: Date.now()};
    }});
  try {
    await sync.wake();
    t.mock.timers.tick(1_000);
    assert.deepEqual(calls, ['BTC', 'ETH', 'ETH']);
  } finally { sync.offline(); }
});

test('a failing coin does not block stocks and explicit refresh rechecks the daily revision', async () => {
  const store = createStore({getItem(k) { return this[k] ?? null; }, setItem(k, v) { this[k] = v; }});
  store.replace(store.state.items.filter(i => ['BTC', 'SPY'].includes(i.symbol)));
  store.set({chartKey: 'test'});
  let checks = 0;
  const daily = {latest: async () => String(++checks), stock: async () => readDaily({d: [18000], p: [10]}), symbols: async () => []};
  const fill = createBackfill({store, daily, onChange() {}, getHistory: async i => {
    if (i.type === 'crypto') throw new QuoteError('network');
    return [[18001 * 86_400_000, 12]];
  }});
  await fill.run();
  assert.equal(store.history['stock:SPY'].points.at(-1)[1], 12);
  await fill.run();
  assert.equal(checks, 1);
  await fill.run(true);
  assert.equal(checks, 2);
});

test('after hours a late fetch cannot make a prior session look settled', async () => {
  const close = Date.parse('2026-12-24T18:00Z'), now = close + 60 * 60_000;
  const store = createStore({getItem(k) { return this[k] ?? null; }, setItem(k, v) { this[k] = v; }});
  store.replace(store.state.items.filter(i => ['AAPL', 'SPY'].includes(i.symbol)));
  store.set({key: 'test'});
  store.saveQuote('stock:AAPL', {price: 10, at: close, fetchedAt: now});
  store.saveQuote('stock:SPY', {price: 20, at: close - 86_400_000, fetchedAt: now});
  const calls = [];
  const sync = createSync({store, now: () => now, isOnline: () => true, isVisible: () => true, onChange() {},
    getQuote: async item => { calls.push(item.symbol); return {price: 12, at: close}; }});
  try {
    await sync.refresh();
    await sync.refresh();
    assert.deepEqual(calls, ['SPY']);
    await sync.wake();
    assert.equal(calls.length, 3);
  } finally { sync.offline(); }
});

import {advanceTrail} from '../js/market.js';
test('trailing floor rises only on observed quotes, ignores stale and ambiguous extremes and survives backup',()=>{
  const first = {type:'stock',trail:10,below:90,targetAt:Date.UTC(2026,0,2)};
  const q = {price:120,low:80,high:150,at:Date.UTC(2026,0,5,21)};
  const next = {...first,...advanceTrail(first,q)};
  assert.equal(next.below,108);
  assert.deepEqual(crossedTargets(next,q),[]);
  assert.deepEqual(crossedTargets(next,{...q,at:q.at-1,price:100}),[]);
  assert.equal(advanceTrail(next,{...q,price:109,at:q.at+1}).below,108);
  assert.equal(crossedTargets(next,{...q,price:107,at:q.at+2})[0].target,108);
  const data = new Map(), disk = {getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v)};
  const store = createStore(disk);
  store.edit('stock:SPY',next);
  assert.equal(createStore(disk).find('stock:SPY').trail,10);
});

import {filingURL} from '../js/daily.js';
test('annual statement needs a matching SEC form and filing URLs only use validated identifiers',()=>{
  const row=['10-K',20760,320193,'0000320193-26-000026'];
  const file={d:[20800],p:[100],forms:[row],annual:{end:20722, filed:20760,total_revenue:100}};
  assert.equal(readDaily(file).facts.annual.total_revenue,100);
  assert.equal(filingURL(row),'https://www.sec.gov/Archives/edgar/data/320193/000032019326000026/0000320193-26-000026-index.html');
  assert.equal(filingURL([...row.slice(0,3),'../bad']),null);
  assert.equal(readDaily({...file,forms:[]}).facts.annual,undefined);
  assert.equal(readDaily({...file,d:[20730]}).facts.annual,undefined);
});

test('reject malformed or future daily data and isolate invalid cached fields', () => {
  const valid = {d:[18000,1], p:[10,12]};
  for (const patch of [{d:[18000,1.5]},{n:{}},{s:12},{p:[1,2,3]},{r:'NaN'}, {e:['bad']},{d:[80000,1]}]) {
    assert.throws(()=>readDaily({...valid,...patch}));
  }
  const disk = {'pf:quotes':JSON.stringify({a:{price:5,at:'bad'},b:{price:8,at:1,prev:'9',low:10,high:1,open:4}}),
    'pf:facts':JSON.stringify({x:{industry:3},y:{splits:[[1,-2]]},z:{splits:[[1,2]]}})};
  const s = createStore({getItem:k=>disk[k]});
  assert.deepEqual(s.quotes,{b:{price:8,at:1,prev:null,low:null,high:null,open:null}});
  assert.deepEqual(s.facts,{z:{splits:[[1,2]]}});
  assert.equal(s.saveQuote('stock:AAPL',{at:Date.now()+86400000,price:8}),false);
});

import {pack, unpack} from '../js/daily.js';
import {weightedPrices} from '../js/bars.js';
test('reopening offline retains volume, VWAP and the start of aggregated ranges', () => {
  const D=86400000;
  const points=[[D,5,5,6,4,D,7],[3*D,10,9,11,8,2*D,41]];
  const disk=new Map(), source={getItem:k=>disk.get(k),setItem:(k,v)=>disk.set(k,v)};
  const s = createStore(source);
  s.saveHistory('crypto:BTC',points,4*D);
  const actual = createStore(source).history['crypto:BTC'].points;
  assert.deepEqual(actual,points);
  assert.deepEqual(weightedPrices(actual),weightedPrices(points));
  assert.deepEqual(unpack(pack([[D,5,5,6,4],[2*D,9]])),[[D,5,5,6,4],[2*D,9]]);
  assert.deepEqual(unpack({d:[1],p:[5],b:[[5,2,4]]}),[[D,5]]);
});

import {updateIntraday} from '../js/history.js';
test('partial intraday refreshes preserve prior bars without appending other sessions or stale prices',()=>{
  const start=Date.parse('2026-06-04T14:00Z'), n=900000, now=start+4*n;
  const prior = [[start-86400000,10],[start,11],[start+n,12],[start+2*n,13]];
  const incoming = [[start+2*n,13.5],[start+3*n,14]];
  assert.deepEqual(updateIntraday('stock',prior,incoming,now),[...prior.slice(1,3),...incoming]);
  assert.deepEqual(updateIntraday('crypto',prior,incoming,now),[...prior.slice(1,3),...incoming]);
  assert.throws(()=>updateIntraday('stock',prior,[],now));
  assert.throws(()=>updateIntraday('stock',prior,[[start,10]],now));
  assert.throws(()=>updateIntraday('stock',prior,[[now+900000,10]],now));
  assert.deepEqual(updateIntraday('stock',prior,[[start+86400000,10]],now+86400000),[[start+86400000,10]]);
});

import {quoteHealth} from '../js/market.js';
test('price health distinguishes a closed market from delayed sessions and stale crypto',()=>{
  const holiday=Date.parse('2026-12-25T19:00Z'), prior=Date.parse('2026-12-24T18:00Z');
  assert.equal(quoteHealth('stock',{at:prior,closing:true},holiday),'Daily close');
  assert.equal(quoteHealth('stock',{at:prior-86400000},holiday),'Older session');
  assert.equal(quoteHealth('stock',{at:prior},Date.parse('2026-12-28T15:00Z')),'Delayed');
  assert.equal(quoteHealth('crypto',{at:prior},prior+181000),'Delayed');
  assert.equal(quoteHealth('crypto',{at:prior},prior+60000),'Recent');
});

test('intraday intervals request the correct candle count and keep one New York date',async t=>{
  let url;
  t.mock.method(globalThis,'fetch',async u=>{
    url=new URL(u);
    return new Response(JSON.stringify({values:['2025-03-06 14:30:00','2025-03-05 21:00:00'].map(datetime=>({datetime,close:10}))}));
  });
  const stock={type:'stock',symbol:'ABC'};
  assert.equal((await getToday(stock,{chartKey:'interval',minutes:1})).length,1);
  assert.equal(url.searchParams.get('interval'),'1min');
  assert.equal(url.searchParams.get('outputsize'),'390');
  await assert.rejects(getToday(stock,{minutes:3}));
});

test('extended sessions preserve the US evening beyond UTC midnight',async t=>{
  t.mock.method(globalThis,'fetch',async url=>{
    assert.equal(new URL(url).searchParams.get('prepost'),'true');
    return new Response(JSON.stringify({values:['2025-02-06 00:45:00','2025-02-05 09:00:00'].map(datetime=>({datetime,close:11}))}));
  });
  assert.equal((await getToday({type:'stock',symbol:'ABC'},{chartKey:'hours',extended:true})).length,2);
});

import {alternateQuote} from '../js/providers.js';
test('alternate stock quotes require matching ticker, USD currency and timestamp',async t=>{
  const q={symbol:'ABC',currency:'USD',timestamp:1790000000,close:'23.00',previous_close:'22.00'};
  t.mock.method(globalThis,'fetch',async()=>new Response(JSON.stringify(q)));
  assert.equal((await alternateQuote('ABC','alt')).price,23);
  await assert.rejects(alternateQuote('XYZ','alt'));
  q.country='Canada';
  await assert.rejects(alternateQuote('ABC','alt'));
  delete q.country;
  q.currency='EUR';
  await assert.rejects(alternateQuote('ABC','alt'));
  q.currency='USD'; q.timestamp=Date.now();
  await assert.rejects(alternateQuote('ABC','alt'));
});

test('daily and intraday charts reject inconsistent listings and handle BRK class shares',async t=>{
  const meta={symbol:'BRK.B',currency:'USD'};
  const stock={type:'stock',symbol:'BRK-B'},options={chartKey:'mapping'};
  t.mock.method(globalThis,'fetch',async url=>{
    assert.equal(new URL(url).searchParams.get('symbol'),'BRK.B');
    return new Response(JSON.stringify({meta,values:[{datetime:'2025-02-05 14:30:00',close:15}]}));
  });
  assert.equal((await getHistory(stock,options)).length,1);
  meta.currency='CAD';
  await assert.rejects(getToday(stock,options),{kind:'unknown'});
  meta.currency='USD'; meta.symbol='BRK.A';
  await assert.rejects(getHistory(stock,options),{kind:'unknown'});
});

test('SEC ownership reports exclude future dates and invalid accessions',()=>{
  const row=['4',20760,320193,'0000320193-26-000026'];
  const ownership=[row,['SC 13G/A',20801,...row.slice(2)],['4/A',20760,320193,'bad']];
  const f=readDaily({d:[20800],p:[100],forms:ownership,ownership}).facts;
  assert.deepEqual(f.ownership,[row]);
  assert.equal(f.forms,undefined);
});

import {analystData} from '../js/providers.js';
test('analyst panels match ticker, period and bounds without depending on the other entitlement',async t=>{
  const row={symbol:'ABC',period:'2025-01-01',strongSell:0,sell:0,hold:1,buy:3,strongBuy:1};
  let data=[row,{...row,period:'2025-02-01',buy:-1},{...row,period:'2999-01-01'}];
  t.mock.method(globalThis,'fetch',async()=>new Response(JSON.stringify(data)));
  assert.deepEqual(await analystData('ABC','mock','ratings'),row);
  await assert.rejects(analystData('DEF','mock','ratings'));
  data={symbol:'ABC',lastUpdated:'2025-01-01 10:30:00',targetLow:12,targetHigh:20,targetMedian:16,targetMean:17};
  assert.equal((await analystData('ABC','mock','targets')).targetMedian,16);
  data.targetMean=21;
  await assert.rejects(analystData('ABC','mock','targets'));
});

test('backup prices require consent, rotate fairly and never replace newer data',async()=>{
  let now=Date.parse('2025-03-06T17:00Z');
  const items=['ABC','XYZ'].map(symbol=>({symbol,id:symbol,type:'stock'}));
  const store={set(){},state:{items,key:'one',chartKey:'two'},quotes:{ABC:{price:21,at:now-500}},
    saveQuote(id,q){this.quotes[id]=q;return true;}};
  const calls=[];
  const sync=createSync({store,now:()=>now,isOnline:()=>true,isVisible:()=>true,onChange(){},
    getQuote:async()=>{throw new QuoteError('network');},
    alternateQuote:async symbol=>{calls.push(symbol);return {price:22,at:now-1000};}});
  try {
    await sync.wake();
    assert.equal(calls.length,0);
    store.state.backupQuotes=true;
    await sync.wake();
    await sync.wake();
    assert.deepEqual(calls,['ABC']);
    assert.equal(store.quotes.ABC.price,21);
    now+=60000;
    await sync.wake();
    assert.deepEqual(calls,['ABC','XYZ']);
    assert.equal(store.quotes.XYZ.price,22);
    assert.equal(sync.problems.XYZ,undefined);
  } finally {sync.offline();}
});

import {stockSession} from '../js/market.js';
test('US bar sessions respect DST, early closes, weekends and overnight limits',()=>{
  for (const [stamp,expected] of [['2025-07-03T07:59Z',null],['2025-07-03T08:00Z','Premarket'],
    ['2025-07-03T13:30Z','Regular'],['2025-07-03T17:00Z','After hours'],['2025-07-04T14:00Z',null],
    ['2025-02-06T00:45Z','After hours'],['2025-02-06T01:00Z',null],['2025-02-08T15:00Z',null]])
    assert.equal(stockSession(Date.parse(stamp)),expected,stamp);
});
test('regular stock charts discard extended bars even when supplied by default',async t=>{
  const values=['2025-02-06 00:45:00','2025-02-05 15:00:00','2025-02-05 09:00:00'].map(datetime=>({datetime,close:11}));
  t.mock.method(globalThis,'fetch',async()=>Response.json({values}));
  const points=await getToday({type:'stock',symbol:'ABC'},{chartKey:'regular'});
  assert.deepEqual(points.map(p=>p[0]),[Date.parse('2025-02-05T15:00Z')]);
});

import {insiderTrades} from '../js/providers.js';
test('insider transactions require matched tickers, signed P or S trades, dated filings and prices',async t=>{
  const row={name:'Example',symbol:'ABC',change:200,transactionPrice:25,transactionCode:'P',
    transactionDate:'2025-01-02',filingDate:'2025-01-04'};
  const sale={...row,change:-2,transactionCode:'S'};
  const data=[sale,row,{...row,transactionCode:'A'},{...row,transactionCode:'S'},
    {...row,symbol:'DEF'},{...row,transactionPrice:0},{...row,filingDate:'2025-01-01'}];
  t.mock.method(globalThis,'fetch',async()=>Response.json({symbol:'ABC',data}));
  assert.deepEqual(await insiderTrades('ABC','test'),[sale,row]);
  await assert.rejects(insiderTrades('DEF','test'));
});

test('rating history sorts unique periods and excludes invalid analysts',async t=>{
  const row={symbol:'ABC',period:'2025-01-01',strongSell:0,sell:1,hold:2,buy:3,strongBuy:4};
  const data=[row,{...row,period:'2025-03-01'},{...row,buy:-1,period:'2025-04-01'},row];
  t.mock.method(globalThis,'fetch',async()=>Response.json(data));
  assert.deepEqual((await analystData('ABC','key','ratingHistory')).map(r=>r.period),['2025-03-01','2025-01-01']);
});

import {upcomingEarnings} from '../js/market.js';
test('reported earnings dates override seasonal estimates and stale history makes no guess',()=>{
  const now=Date.UTC(2026,0,15), D=86400000, history=[now-350*D,now-75*D];
  assert.deepEqual(upcomingEarnings(history,now),{at:now+14*D,estimated:true});
  assert.deepEqual(upcomingEarnings([...history,now+20*D],now),{at:now+20*D,estimated:false});
  assert.deepEqual(upcomingEarnings(history,now,now),{at:now,estimated:false});
  assert.equal(upcomingEarnings([now-350*D],now),null);
});

import {bucketBars} from '../js/bars.js';
test('intraday resampling preserves high, low and volume without bridging gaps',()=>{
  const bar=(i,p)=>[i*60000,p,p,p+1,p-1,i*60000,50];
  assert.deepEqual(bucketBars([bar(0,10),bar(1,12),bar(3,15),bar(4,16)],2,1),
    [[0,12,10,13,9,0,100],[180000,15],[240000,16,16,17,15,240000,50]]);
});

test('repeated US market clocks keep both sides of DST and opening boundaries independent',async()=>{
  const {newYork,marketDay}=await import('../js/market.js');
  const first=Date.parse('2026-11-01T05:58:50Z'), late=first+3600000;
  assert.equal(newYork(first).minutes,118);
  assert.equal(newYork(first+70000).minutes,60);
  assert.equal(newYork(late).minutes,118);
  assert.equal(newYork(Date.parse('2026-03-08T06:59:59Z')).minutes,119);
  assert.equal(newYork(Date.parse('2026-03-08T07:00:00Z')).minutes,180);
  const opening=Date.parse('2026-11-02T14:30:00Z');
  newYork(opening).minutes=0;
  assert.equal(newYork(opening+59999).minutes,570);
  assert.equal(stockSession(opening-1),'Premarket');
  assert.equal(stockSession(opening),'Regular');
  assert.equal(marketDay(opening),Date.UTC(2026,10,2));
  assert.equal(closeOf(marketDay(opening)),Date.parse('2026-11-02T21:00:00Z'));
});
