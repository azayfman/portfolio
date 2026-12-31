import {test} from 'node:test';
import assert from 'node:assert/strict';
import {connectPractice,minuteBars} from '../js/practice-feed.js';

const now=Date.parse('2026-12-01T16:03:02Z'), min=60000;
const response=json=>({ok:true,json:async()=>json});
const flush=()=>new Promise(resolve=>setImmediate(resolve));

async function feed(t,ids,key,fetch) {
  let time=now;
  const timers=new Set(), sockets=[], quotes=[], status={};
  t.mock.method(Date,'now',()=>time);
  t.mock.method(globalThis,'fetch',fetch);
  t.mock.method(globalThis,'setInterval',fn=>{timers.add(fn);return fn;});
  t.mock.method(globalThis,'clearInterval',fn=>timers.delete(fn));
  const original=globalThis.WebSocket;
  globalThis.WebSocket=class {
    constructor(url){this.url=new URL(url);this.sent=[];sockets.push(this);}
    send(message){this.sent.push(JSON.parse(message));}
    close(){this.closed=true;}
    emit(message){this.onmessage({data:JSON.stringify(message)});}
    open(){this.readyState=1;this.onopen();}
  };
  const stop=connectPractice({ids,key,onQuote:q=>quotes.push(q),onStatus:(id,text)=>status[id]=text});
  t.after(()=>{stop();globalThis.WebSocket=original;});
  async function advance(ms) {
    time+=ms;
    for(const fn of timers) fn();
    await flush();
  }
  await flush();
  return {sockets,quotes,status,advance,stop,timers};
}

test('Finnhub sends all fresh crossings in order and a slower REST response cannot undo them',async t=>{
  let reply;
  const f=await feed(t,['stock:SPY','stock:AAPL','stock:SPY'],'abc+&',()=>new Promise(r=>reply=r));
  const [ws]=f.sockets;
  assert.equal(ws.url.hostname,'ws.finnhub.io');
  assert.equal(ws.url.searchParams.get('token'),'abc+&');
  ws.open();
  assert.deepEqual(ws.sent,[{type:'subscribe',symbol:'SPY'},{type:'subscribe',symbol:'AAPL'}]);
  ws.onmessage({data:'invalid'});
  ws.emit({type:'trade',data:[
    {s:'SPY',t:now,p:105,v:1},{s:'SPY',t:now-1,p:102,v:2},{s:'SPY',t:now,p:99,v:3},
    {s:'SPY',t:now,p:-90},{s:'AAPL',t:now-16000,p:1},{s:'AAPL',t:now+2001,p:1},
    {s:'MSFT',t:now,p:3},null,{s:'AAPL',t:now,p:50}
  ]});
  reply(response({c:120,t:now/1000}));
  await flush();
  assert.deepEqual(f.quotes.map(q=>[q.id,q.price]),[
    ['stock:SPY',102],['stock:SPY',105],['stock:SPY',99],['stock:AAPL',50]
  ]);
  assert.equal(f.quotes[1].volume,1);
  assert.equal(f.status['stock:SPY'],'Finnhub stream');
});

test('keyless Coinbase ticker preserves trade time and spread, then counts each match once',async t=>{
  let request;
  const f=await feed(t,['stock:AAPL','crypto:BTC','crypto:../bad'],null,async url=>{
    request=url;
    return response({time:new Date(now-14000),price:'100',size:'0.5',trade_id:42,bid:'99',ask:'101'});
  });
  assert.match(f.status['stock:AAPL'],/Finnhub key/);
  assert.match(f.status['crypto:../bad'],/Invalid/);
  assert.equal(request,'https://api.exchange.coinbase.com/products/BTC-USD/ticker');
  assert.deepEqual(f.quotes,[{id:'crypto:BTC',at:now-14000,price:100,volume:.5,tradeId:42,bid:99,ask:101,source:'Coinbase ticker'}]);
  const [ws]=f.sockets;
  ws.open();
  assert.deepEqual(ws.sent[0].product_ids,['BTC-USD']);
  assert.ok(ws.sent[0].channels.includes('matches'));
  const trade={time:new Date(now),product_id:'BTC-USD',price:'105',trade_id:43};
  ws.emit({...trade,type:'last_match'});
  ws.emit({...trade,type:'ticker',best_bid:'104',best_ask:'106',last_size:'2'});
  ws.emit({...trade,type:'match',size:'2'});
  ws.emit({...trade,type:'match',trade_id:44,size:'1'});
  ws.emit({...trade,type:'match',trade_id:45,price:'107'});
  ws.emit({...trade,type:'ticker',trade_id:46,product_id:'ETH-USD'});
  assert.deepEqual(f.quotes.slice(1).map(q=>[q.price,q.ask,q.volume]),[[105,106,2],[105,106,1],[107,undefined,undefined]]);
});

test('stale tickers never fill, sockets retry, and cleanup aborts inflight requests and ignores late packets',async t=>{
  let signal;
  const f=await feed(t,['crypto:BTC'],null,async (url,options)=>{
    if(!signal) {
      signal=options.signal;
      return response({time:new Date(now-60000),price:'100'});
    }
    signal=options.signal;
    return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(new Error('abort'))));
  });
  assert.match(f.status['crypto:BTC'],/Delayed/);
  const [ws]=f.sockets;
  ws.onerror();
  assert.ok(ws.closed);
  await f.advance(1500);
  assert.equal(f.sockets.length,1);
  await f.advance(500);
  assert.equal(f.sockets.length,2);
  await f.advance(11000);
  assert.ok(f.sockets[1].closed);
  assert.equal(signal.aborted,false);
  f.stop();
  assert.ok(signal.aborted);
  assert.equal(f.timers.size,0);
  ws.emit({type:'ticker',time:new Date(now+13000),product_id:'BTC-USD',price:'101'});
  await f.advance(10000);
  assert.equal(f.sockets.length,2);
  assert.deepEqual(f.quotes,[]);
});

test('Finnhub REST polls fairly and backs off all symbols when quota is exhausted',async t=>{
  const requests=[];
  const f=await feed(t,['stock:SPY','stock:AAPL'],'demo',async url=>{
    requests.push(new URL(url).searchParams.get('symbol'));
    return requests.length===2?{status:429}:response({c:101,t:now/1000});
  });
  await f.advance(1500);
  assert.equal(f.quotes[0].source,'Finnhub quote');
  assert.match(f.status['stock:AAPL'],/limit/);
  await f.advance(10000);
  assert.deepEqual(requests,['SPY','AAPL']);
  await f.advance(50000);
  assert.deepEqual(requests,['SPY','AAPL','SPY']);
  assert.equal(f.quotes.length,1);
});

test('Coinbase historical replay uses 240 completed UTC minutes and rejects gaps, duplicates and malformed ranges',async t=>{
  t.mock.method(Date,'now',()=>now);
  const date='2026-11-02', start=Date.parse(date);
  const rows=Array.from({length:241},(_,i)=>[start/1000+i*60,99,104,101,103,5]).reverse();
  let request;
  t.mock.method(globalThis,'fetch',async url=>{request=new URL(url);return response(rows);});
  const load=()=>minuteBars('crypto:BTC',{date});
  const bars=await load();
  assert.equal(request.pathname,'/products/BTC-USD/candles');
  assert.equal(request.searchParams.get('granularity'),'60');
  assert.equal(request.searchParams.get('end'),date+'T04:00:00.000Z');
  assert.deepEqual(bars[0],[start,103,101,104,99,start,5]);
  assert.equal(bars.length,240);
  assert.equal(bars.at(-1)[0],start+239*min);
  rows[9][1]=104;
  await assert.rejects(load(),/incomplete/);
  rows[9]=rows[8];
  await assert.rejects(load(),/incomplete/);
  rows.splice(9,1);
  await assert.rejects(load(),/incomplete/);
});

test('stock replay respects US daylight saving time, early closes and the requested listing',async t=>{
  t.mock.method(Date,'now',()=>now);
  let request,currency='USD';
  t.mock.method(globalThis,'fetch',async url=>{
    request=new URL(url).searchParams;
    const time=k=>Date.parse(request.get(k).replace(' ','T')+'Z');
    const values=[];
    for(let i=time('end_date');i>=time('start_date');i-=min){
      values.push({datetime:new Date(i).toISOString().slice(0,19).replace('T',' '),open:'101',high:'104',low:'99',close:'103',volume:'234'});
    }
    return response({meta:{symbol:'BRK.B',currency,interval:'1min'},values});
  });
  const load=date=>minuteBars('stock:BRK-B',{date,chartKey:'demo'});
  const full=await load('2026-07-13');
  assert.equal(request.get('timezone'),'UTC');
  assert.equal(request.get('symbol'),'BRK.B');
  assert.equal(full.length,390);
  assert.equal(full[0][0],Date.parse('2026-07-13T13:30Z'));
  const short=await load('2026-11-27');
  assert.equal(short.length,210);
  const close=Date.parse('2026-11-27T17:59Z');
  assert.deepEqual(short.at(-1),[close,103,101,104,99,close,234]);
  currency='EUR';
  await assert.rejects(load('2026-11-27'),{kind:'unknown'});
});

test('undated charts drop live unfinished candles and deduplicate timestamps',async t=>{
  t.mock.method(Date,'now',()=>now);
  const open=now-2000;
  t.mock.method(globalThis,'fetch',async url=>{
    if(url.includes('coinbase')) return response([0,1,1,2].map(i=>[(open-i*min)/1000,99,104,101,103,5]));
    return response({values:['16:03:00','16:02:00','12:00:00'].map(time=>({
      datetime:'2026-12-01 '+time,open:101,high:104,low:99,close:103,volume:234
    }))});
  });
  assert.deepEqual((await minuteBars('crypto:ETH')).map(b=>b[0]),[open-2*min,open-min]);
  assert.deepEqual((await minuteBars('stock:SPY',{chartKey:'demo'})).map(b=>b[0]),[open-min]);
});

test('bad dates, missing keys, cancellations and provider limits are actionable',async t=>{
  t.mock.method(Date,'now',()=>now);
  let count=0;
  t.mock.method(globalThis,'fetch',async ()=>{count++;return response({status:'error',code:429});});
  const load=(date,options)=>minuteBars('stock:SPY',{date,...options});
  await assert.rejects(load('2026-02-30'),/valid date/);
  await assert.rejects(load('2026-11-26'),/trading day/);
  await assert.rejects(load('2026-12-01'),/completed session/);
  await assert.rejects(load('2026-11-30'),{kind:'key'});
  await assert.rejects(load('2026-11-30',{chartKey:'demo',signal:AbortSignal.abort()}),{kind:'network'});
  assert.equal(count,0);
  await assert.rejects(load('2026-11-30',{chartKey:'demo'}),{kind:'limit'});
  assert.equal(count,1);
});

test('moving between symbols preserves active connections, trade IDs and subscriptions',async t=>{
  const f=await feed(t,['crypto:BTC'],null,()=>new Promise(()=>{}));
  const [ws]=f.sockets;
  ws.open();
  const trade={product_id:'BTC-USD',type:'match',price:'99',time:new Date(now),trade_id:9};
  ws.emit(trade);
  f.stop.update(['crypto:BTC','crypto:ETH']);
  ws.emit(trade);
  ws.emit({...trade,trade_id:10});
  f.stop.update(['crypto:BTC']);
  ws.emit({...trade,product_id:'ETH-USD'});
  assert.deepEqual(f.quotes.map(q=>q.tradeId),[9,10]);
  assert.deepEqual(ws.sent.slice(1).map(m=>[m.type,m.product_ids]),[['subscribe',['ETH-USD']],['unsubscribe',['ETH-USD']]]);
  assert.ok(!ws.closed);
});
