import test from 'node:test';
import {depthBook,applyDepth} from '../js/practice-depth.js';
import assert from 'node:assert/strict';
import {newBook,order,totals} from '../js/practice-engine.js';
import {oneTapActive,oneTapOrder,validateOneTap,sessionEnd,openPractice} from '../js/practice-account.js';

const id='stock:SPY',at=Date.parse('2026-12-01T16:00:00Z'),q={id,price:100,at};
const preset={enabled:true,mode:'dollars',amount:250,sell:50};
const setup=(p={},opts={})=>({...newBook(),spread:0,slip:0,oneTap:{...preset,...p},...opts});
const tap=(b,side='buy',quote=q,live=true)=>oneTapOrder(b,side,quote.id,quote,quote.at,live,
  {quote,held:b.positions[quote.id]?.qty??0});

test('one-tap uses the same order ledger as a reviewed market ticket, including costs and journal',()=>{
  const b=setup({},{commission:1,challenge:'Momentum',leverage:2}),manual=structuredClone(b);
  assert.equal(tap(b).qty,2.5);
  order(manual,{id,side:'buy',qty:2.5,kind:'Market',tag:'Momentum',emotion:'Unspecified',expires:sessionEnd(id,at),live:true},q,at);
  assert.deepEqual(b,manual);
  assert.equal(tap(b,'sell').qty,1.25);
  b.oneTap.sell=100;
  assert.ok(tap(b,'sell').closed);
  assert.deepEqual(b.positions,{});
  assert.throws(()=>tap(b,'sell'),/zero|no matching/);
  assert.throws(()=>tap(b,'short'),/settings/);
  assert.equal(b.fills.length,3);
});

test('power sizing respects leverage, reservations, whole shares and the unused buffer',()=>{
  const b=setup({mode:'power',amount:50},{leverage:2,wholeShares:true,buffer:10});
  order(b,{id,qty:100,kind:'Limit',target:90,side:'buy'},q,at);
  assert.equal(totals(b).available,10996.4);
  assert.equal(tap(b).qty,49);
  assert.equal(tap(b,'sell').qty,24);
  b.oneTap.sell=100;
  assert.equal(tap(b,'sell').qty,25);
  b.oneTap={...preset,amount:70};
  assert.throws(()=>tap(b),/zero/);
  b.oneTap.amount=100000;
  assert.throws(()=>tap(b),/buying power/);
});

test('one-tap is opt-in, units stay on their ticker, and invalid amounts fail closed',()=>{
  assert.equal(oneTapActive(newBook(),id),false);
  for (const bad of [{amount:0},{mode:'broken'},{amount:Infinity},{sell:-1},{sell:101},{mode:'power',amount:101},
    {mode:'units',id,amount:2.5},{mode:'units',id,amount:1e-9}]){
    assert.throws(()=>validateOneTap({...preset,...bad},true));
  }
  const depth=depthBook();
  applyDepth(depth,{type:'snapshot',updates:[{side:'bid',price_level:99,new_quantity:2},{side:'offer',price_level:101,new_quantity:2}]},at);
  const btc={...q,id:'crypto:BTC',depth},b=setup({mode:'units',id:btc.id,amount:.125},{wholeShares:true});
  assert.throws(()=>tap(b),/settings/);
  assert.equal(tap(b,'buy',btc).qty,.125);
  b.oneTap.enabled=false;
  assert.throws(()=>tap(b,'sell',btc),/settings/);
});

test('stale, moved, extended-hours, outdated position and loss-locked orders are rejected',()=>{
  const b=setup();
  const buy=(current,held=0)=>oneTapOrder(b,'buy',id,current,at,true,{quote:q,held});
  assert.throws(()=>buy({...q,at:at-6000}),/fresh/);
  assert.throws(()=>buy({...q,ask:102,bid:99}),/Price moved/);
  assert.throws(()=>buy(q,2),/Position changed/);
  assert.throws(()=>tap(b,'buy',{...q,at:at-7200000}),/limit order/);
  b.maxDayLoss=5;b.dayLocked='session';
  assert.throws(()=>buy(q),/Daily loss/);
  assert.equal(b.fills.length,0);
  assert.equal(b.next,1);
});

test('delays and partial fills queue normally and duplicate pending orders stay blocked',()=>{
  const b=setup({},{latency:200});
  assert.equal(tap(b).readyAt,at+200);
  assert.throws(()=>tap(b),/pending/);
  assert.equal(b.orders.length,1);
  const replay=setup({},{latency:200,participation:25});
  assert.ok(tap(replay,'buy',{...q,volume:2},false).partial);
  assert.equal(replay.positions[id].qty,.5);
  assert.equal(replay.orders[0].qty,2);
  assert.throws(()=>tap(replay),/pending/);
});

test('a failed save cannot commit a one-tap fill',()=>{
  let raw;
  const disk={getItem:()=>raw,setItem:(_,next)=>{raw=next;}};
  const a=openPractice(disk,id);
  a.edit((_,r)=>{r.book.oneTap=preset;});
  disk.setItem=()=>{throw Error('Full');};
  assert.throws(()=>a.transact(r=>tap(r.book)));
  assert.equal(a.state.live.book.fills.length,0);
  assert.deepEqual(a.state.live.book.positions,{});
  assert.deepEqual(openPractice(disk,id).state.live.book.oneTap,preset);
});
