import test from 'node:test';
import assert from 'node:assert/strict';
import {newBook,order,protect,settings,totals} from '../js/practice-engine.js';
import {missedBars,recover,screenLock} from '../js/practice-resume.js';
const id='crypto:BTC',t=Date.parse('2026-12-01T15:00:00Z'),min=60000;
const q={id,price:100,at:t-1000};
function position(short=false,qty=2){
  const b=newBook(1000);
  settings(b,{spread:0,slip:0,leverage:10});
  order(b,{id,side:short?'short':'buy',kind:'Market',qty},q,q.at);
  return b;
}
const candle=(low,high,open=100,close=100,at=t)=>({id,bar:[at,close,open,high,low]});
test('long and short same-minute ties choose stop first, including favorable gaps',()=>{
  for(const short of [true,false]){
    const b=position(short);
    protect(b,id,short?{stop:105,take:95}:{stop:95,take:105});
    const rows=[candle(85,115,short?90:110),candle(80,120,100,100,t+min)];
    const events=recover(b,rows,t,t+2*min);
    assert.equal(events.length,1);
    const [f]=events;
    assert.deepEqual([f.reason,f.price,f.catchUp,f.liquidity],['Stop-loss',short?105:95,true,'Taker']);
    assert.ok(f.at>=t&&f.at<t+min);
    assert.equal(totals(b).open,0);
    assert.deepEqual(recover(b,rows,t,t+2*min),[]);
  }
});
test('profit touch, stop gap, trailing stop and chronological partial exits',()=>{
  const b=position();
  protect(b,id,{take:110,stop:90});
  const [take]=recover(b,[candle(95,110)],t,t+min);
  assert.deepEqual([take.reason,take.price,take.fee],['Take-profit',110,.044]);
  const gap=position();
  protect(gap,id,{stop:95});
  assert.equal(recover(gap,[candle(80,110,85)],t,t+min)[0].price,85);
  const trail=position();
  protect(trail,id,{trail:5});
  assert.equal(recover(trail,[candle(99,120)],t,t+min)[0].price,114);
  const partial=position();
  for(const [kind,target] of [['Stop',95],['Limit',110]])
    order(partial,{id,side:'sell',qty:1,kind,target},q,q.at);
  const events=recover(partial,[candle(92,103),candle(99,111,100,105,t+min)],t,t+2*min);
  assert.deepEqual(events.map(x=>[x.reason,x.price]),[['Stop',95],['Limit',110]]);
});
test('breach inside a wick liquidates with fees before recovery, closer stop wins when applicable',()=>{
  for(const stop of [false,true]){
    const b=position(false,90);
    if(stop) protect(b,id,{stop:95,take:120});
    const [f]=recover(b,[candle(60,110)],t,t+min);
    assert.equal(f.reason,stop?'Stop-loss':'Margin call');
    if(!stop){
      assert.ok(f.price>89&&f.price<90);
      assert.ok(f.liquidationFee>40);
      assert.ok(f.fee>f.liquidationFee);
    }
    assert.deepEqual(b.positions,{});
  }
});
test('catch-up skips resting entries, expired exits, earlier candles and later prices',()=>{
  const b=position();
  order(b,{id,side:'buy',qty:1,kind:'Limit',target:95},q,q.at);
  order(b,{id,side:'sell',qty:1,kind:'Stop',target:93,expires:t},q,q.at);
  protect(b,id,{stop:85});
  const rows=[candle(50,100,100,100,t-min),candle(90,100),candle(50,100,100,100,t+min)];
  assert.deepEqual(recover(b,rows,t,t+50000),[]);
  assert.equal(b.orders.length,1);
  assert.equal(b.positions[id].qty,2);
});
test('history pages deduplicate overlapping candles, share markets across accounts and report missing history',async tcase=>{
  const requests=[];
  const until=t+311*min;
  tcase.mock.method(Date,'now',()=>until);
  tcase.mock.method(globalThis,'fetch',async url=>{
    if(url.includes('/trades?')) return {ok:true,json:async()=>[]};
    const params=new URL(url).searchParams;
    const start=Date.parse(params.get('start')),end=Date.parse(params.get('end'));
    requests.push([start,end]);
    const bars=[];
    for(let at=end;at>=start;at-=min) bars.push([at/1000,99,110,100,100,123]);
    return {ok:true,json:async()=>[...bars,bars[0]]};
  });
  const book=position();
  const state={lastActiveTime:t+100,live:{book},others:[{live:{book:structuredClone(book)}}]};
  state.others[0].live.book.positions['stock:SPY']={qty:1};
  const {rows,missing}=await missedBars(state,until,new AbortController().signal);
  assert.equal(requests.length,2);
  assert.ok(requests.every(([a,z])=>z-a<=300*min));
  assert.equal(rows.length,311);
  assert.equal(rows.at(-1).bar[0],until-min);
  assert.deepEqual(missing,['stock:SPY']);
});
test('wake lock acquired once, released on exit, handles stale promises and permission denial',async()=>{
  const flush=()=>new Promise(resolve=>setImmediate(resolve));
  let calls=0,releases=0,resolve;
  const update=screenLock({request:type=>{
    assert.equal(type,'screen');calls++;
    if(calls===3) throw Error('permission denied');
    return new Promise(r=>{resolve=r;});
  }});
  const lock={addEventListener(){},async release(){releases++;}};
  update(true);update(true);await flush();
  resolve(lock);await flush();
  update(true);update(false);
  assert.deepEqual([calls,releases],[1,1]);
  update(true);await flush();update(false);
  resolve(lock);await flush();
  assert.equal(releases,2);
  update(true);await flush();update(true);
  assert.equal(calls,3);
  screenLock(undefined)(true);
});

test('trade history trims pre-suspension extremes and fills in a missing current candle',async context=>{
  const from=t+20000,until=t+80000;
  context.mock.method(Date,'now',()=>until);
  context.mock.method(globalThis,'fetch',async url=>({ok:true,json:async()=>url.includes('/trades?')?
    [[81000,300],[75000,108],[70000,109],[65000,101],[50000,100],[30000,101],[12000,75]]
      .map(([ms,price])=>({time:new Date(t+ms).toISOString(),price})):[[t/1000,75,101,100,100,1]]}));
  const book=position();
  protect(book,id,{stop:95,take:108});
  const {rows,missing}=await missedBars({live:{book},lastActiveTime:from},until,new AbortController().signal);
  assert.deepEqual(missing,[]);
  assert.equal(rows[0].bar[4],100);
  assert.equal(rows[1].bar[3],109);
  assert.equal(recover(book,rows,from,until)[0].reason,'Take-profit');
});
