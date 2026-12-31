import {test} from 'node:test';
import assert from 'node:assert/strict';
import {connectPractice,minuteBars,patternArchive} from '../js/practice-feed.js';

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

const product_id='BTC-USD';
const trade={product_id,price:'105',time:new Date(now),size:'1',trade_id:'9'};
const packet=(sequence_num,channel,event)=>({sequence_num,channel,timestamp:new Date(now),events:[event]});
const prints=(n,...trades)=>packet(n,'market_trades',{type:'update',trades});
const snapshot=packet(0,'l2_data',{type:'snapshot',product_id,updates:[
  {side:'bid',price_level:'104',new_quantity:'3'},{side:'offer',price_level:'106',new_quantity:'5'}]});
test('Coinbase Advanced Trade streams depth and deduplicated prints without polling',async t=>{
  let calls=0;
  const f=await feed(t,['stock:AAPL','crypto:BTC','crypto:../bad'],null,async()=>{calls++;});
  assert.match(f.status['stock:AAPL'],/Finnhub key/);
  assert.match(f.status['crypto:../bad'],/Invalid/);
  const [ws]=f.sockets;
  ws.open();
  assert.equal(ws.url.hostname,'advanced-trade-ws.coinbase.com');
  assert.deepEqual(ws.sent.map(x=>x.channel),['level2','ticker','market_trades','heartbeats']);
  assert.ok(ws.sent.every(x=>x.product_ids.join()==='BTC-USD'));
  ws.emit(snapshot);
  ws.emit(packet(1,'market_trades',{type:'snapshot',trades:[trade]}));
  assert.equal(f.quotes.length,0);
  ws.emit(packet(2,'ticker',{type:'snapshot',tickers:[trade]}));
  assert.equal(f.quotes[0].indicative,true);
  ws.emit(prints(3,trade,trade,{...trade,trade_id:'10',size:'2'}));
  assert.deepEqual(f.quotes.slice(1).map(q=>[q.marketTrade,q.price,q.ask,q.volume]),[[true,105,106,1],[true,105,106,2]]);
  ws.emit(packet(4,'l2_data',{type:'update',product_id,updates:[{side:'bid',price_level:'104',new_quantity:'8'}]}));
  assert.equal(f.quotes[1].depth.bids.sizes.get(104),8);
  ws.emit(prints(6,trade));
  assert.ok(ws.closed);
  assert.equal(f.quotes[1].depth.at,0);
  await f.advance(6000);
  assert.equal(calls,0);
});

test('stale trades never fill, silent sockets retry, cleanup ignores late packets',async t=>{
  const f=await feed(t,['crypto:BTC'],null,async()=>response({}));
  const [ws]=f.sockets;
  ws.open();
  ws.emit(prints(0,{...trade,time:new Date(now-60000)}));
  assert.match(f.status['crypto:BTC'],/Delayed/);
  ws.onerror();
  assert.ok(ws.closed);
  await f.advance(1500);
  assert.equal(f.sockets.length,1);
  await f.advance(500);
  assert.equal(f.sockets.length,2);
  await f.advance(11000);
  assert.ok(f.sockets[1].closed);
  f.stop();
  assert.equal(f.timers.size,0);
  ws.emit(prints(1,{...trade,time:new Date(now+13000)}));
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
  const f=await feed(t,['crypto:BTC'],null,async()=>response({}));
  const [ws]=f.sockets;
  ws.open();
  ws.emit(prints(0,trade));
  f.stop.update(['crypto:BTC','crypto:ETH']);
  ws.emit(prints(1,trade,{...trade,trade_id:'10'}));
  f.stop.update(['crypto:BTC']);
  ws.emit(prints(2,{...trade,product_id:'ETH-USD'}));
  assert.deepEqual(f.quotes.map(q=>q.tradeId),['9','10']);
  assert.deepEqual(ws.sent.slice(4).map(m=>[m.type,m.product_ids]),
    ['subscribe','unsubscribe'].flatMap(type=>Array(3).fill([type,['ETH-USD']])));
  assert.ok(!ws.closed);
});

test('guide second bars use ordered Coinbase prints, deduplicate IDs and skip unfinished edges',async t=>{
  t.mock.method(Date,'now',()=>now);
  const start=Math.floor(now/5000)*5000-20000;
  const trade=(id,ms,p)=>({trade_id:id,price:String(p),size:'0.5',time:new Date(start+ms).toISOString()});
  t.mock.method(globalThis,'fetch',async url=>{
    assert.match(url,/BTC-USD\/trades\?limit=1000/);
    return response([trade(6,18000,95),trade(5,11000,97),trade(4,8800,100),trade(4,8800,100),
      trade(3,7200,105),trade(2,6500,101),trade(1,100,99)]);
  });
  const result=await patternArchive('crypto:BTC',15);
  assert.deepEqual(result.rows,[
    [start+5000,100,101,105,100,start+5000,1.5],
    [start+10000,97,97,97,97,start+10000,.5]
  ]);
});

test('guide stock history respects the chosen session, cutoff and native data resolution',async t=>{
  t.mock.method(Date,'now',()=>now);
  let calls=0;
  t.mock.method(globalThis,'fetch',async url=>{
    calls++;
    assert.equal(new URL(url).searchParams.get('outputsize'),'5000');
    return response({values:['12:00:00','15:00:00','16:03:00'].map(time=>({
      datetime:'2026-12-01 '+time,open:101,high:104,low:99,close:103,volume:234
    }))});
  });
  assert.equal((await patternArchive('stock:SPY',60)).rows.length,0);
  assert.equal((await patternArchive('stock:SPY',5,{chartKey:'demo'})).rows.length,0);
  assert.equal((await patternArchive('stock:SPY',60,{chartKey:'demo'})).rows.length,1);
  assert.equal((await patternArchive('stock:SPY',300,{chartKey:'demo',extended:true})).rows.length,2);
  assert.equal(calls,2);
});
