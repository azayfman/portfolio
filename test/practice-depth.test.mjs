import test from 'node:test';
import assert from 'node:assert/strict';
import {depthBook,applyDepth,readyDepth,topDepth,walkDepth} from '../js/practice-depth.js';
import {newBook,settings,order,orderSizing,preview,tick,totals,protect} from '../js/practice-engine.js';
import {liveTick,openPractice} from '../js/practice-account.js';

const id='crypto:BTC',at=Date.parse('2026-12-01T15:00:00Z');
function book(t=at,price=100){
  const depth=depthBook();
  const row=(side,offset,size)=>({side,price_level:String(price+offset),new_quantity:String(size)});
  applyDepth(depth,{type:'snapshot',updates:[
    row('bid',-2,5),row('bid',-1,1),row('offer',3,4),row('offer',1,2)]},t);
  return depth;
}
const quote=(price=100,time=at)=>({id,at:time,price,marketTrade:true,depth:book(time,price)});
const market=(side='buy',qty=3)=>({id,side,qty,live:true,kind:'Market'});
test('absolute depth changes replace, insert, remove and reject stale or crossed books',()=>{
  const d=book();
  assert.deepEqual(topDepth(d),{bids:[[99,1],[98,5]],asks:[[101,2],[103,4]]});
  const update=(price,size)=>({side:'offer',price_level:price,new_quantity:size});
  applyDepth(d,{type:'update',updates:[update(101,0),update(102,3),update(103,1)]},at+1);
  assert.deepEqual(topDepth(d).asks,[[102,3],[103,1]]);
  assert.equal(readyDepth(d,at+5002),false);
  assert.equal(walkDepth(d,'cover',4),102.25);
  applyDepth(d,{type:'update',updates:[update(98,3)]},at+2);
  assert.equal(readyDepth(d,at+2),false);
});
test('live VWAP, sizing and full notional entry / partial exit fees reconcile',()=>{
  const b=newBook(1000),q=quote(),t=market('buy',4);
  settings(b,{leverage:4,spread:300,slip:300,impact:500});
  const est=preview(b,t,q,at);
  assert.equal(b.fills.length,0);
  assert.equal(orderSizing(b,id,'buy','Market',100,q).dollars(408),4);
  const f=order(b,t,q,at);
  assert.equal(est.fills[0].price,f.price);
  assert.deepEqual([f.price,f.fee,f.gross,f.net,b.cash],[102,.204,0,-.204,591.796]);
  assert.equal(b.positions[id].avg,102.051);
  const out=order(b,market('sell',2),quote(110,at+1),at+1);
  assert.deepEqual([out.price,out.fee,out.gross,out.net,out.profit],[108.5,.1085,13,12.8915,12.7895]);
  assert.equal(b.realized,out.profit);
  order(b,market('sell',2),quote(110,at+2),at+2);
  assert.equal(b.cash,1000+b.realized);
  assert.equal(totals(b).open,0);
  assert.throws(()=>order(b,market('buy',10),q,at),/Insufficient Coinbase depth/);
  assert.throws(()=>order(b,market(),{...q,depth:null},at),/depth/);
});
test('a resting limit needs a later print strictly through, takes no synthetic slippage and pays maker fees',()=>{
  const b=newBook(),q=quote();
  const t={...market(),kind:'Limit',target:102};
  assert.equal(order(b,t,q,at).price,undefined);
  assert.deepEqual(tick(b,{...quote(100,at+1),marketTrade:false}),[]);
  assert.deepEqual(tick(b,quote(102,at+2)),[]);
  const [f]=tick(b,quote(101,at+3));
  assert.deepEqual([f.price,f.fee,f.liquidity],[102,.0612,'Maker']);
  protect(b,id,{take:110,stop:95});
  assert.deepEqual(tick(b,quote(110,at+4)),[]);
  const [close]=tick(b,quote(111,at+5));
  assert.equal(close.price,110);
  assert.equal(close.fee,.066);
  assert.equal(close.profit,23.8728);
});
test('short and cover walk opposite sides, and a triggered stop survives unavailable liquidity',()=>{
  const b=newBook();
  settings(b,{makerFee:.1,takerFee:.2});
  const f=order(b,market('short',2),quote(),at);
  assert.deepEqual([f.price,f.fee],[98.5,.394]);
  protect(b,id,{stop:110,take:80});
  assert.deepEqual(tick(b,{...quote(111,at+1),depth:null}),[]);
  assert.equal(b.positions[id].pendingExit,'Stop-loss');
  const [cover]=tick(b,quote(108,at+2));
  assert.deepEqual([cover.price,cover.fee,cover.profit],[109,.436,-21.83]);
  assert.equal(b.cash,9978.17);
});
test('0.5% cross-maintenance liquidates across symbols and charges the surcharge plus taker fee',()=>{
  const b=newBook(100),eth='crypto:ETH';
  settings(b,{leverage:10});
  assert.equal(b.maintenance,.5);
  assert.throws(()=>settings(b,{maintenance:.49}),/maintenance/);
  for(const symbol of [id,eth]) order(b,{...market('buy',4),id:symbol},{...quote(),id:symbol},at);
  order(b,{...market('buy',.1),kind:'Limit',target:80},quote(),at);
  const events=liveTick(b,quote(80,at+1),at+1,()=>({...quote(100,at+1),id:eth}));
  assert.equal(events.length,2);
  for(const f of events){
    assert.equal(f.reason,'Margin call');
    assert.equal(f.liquidationFee,f.price*f.qty*.005);
    assert.equal(f.fee,Math.round(f.price*f.qty*.0055*1e8)/1e8);
  }
  assert.deepEqual(b.positions,{});
  assert.deepEqual(b.orders,[]);
  assert.equal(totals(b).open,0);
});
test('old accounts migrate prospectively without repricing past fills',()=>{
  const b=newBook();
  settings(b,{commission:1,takerFee:0});
  order(b,market(),quote(),at);
  delete b.positions[id].entryPrice;delete b.takerFee;delete b.makerFee;b.maintenance=25;
  const app=openPractice({getItem:()=>JSON.stringify({version:1,mode:'live',live:{book:b},history:[]})});
  const current=app.state.live.book;
  assert.deepEqual([current.makerFee,current.takerFee,current.maintenance],[.02,.05,.5]);
  assert.equal(current.cash,b.cash);
  assert.equal(current.positions[id].entryPrice,b.fills[0].price);
  assert.deepEqual(current.fills,b.fills);
});

import {oneTapEstimate,oneTapOrder} from '../js/practice-account.js';
test('one-tap freezes the displayed VWAP even as the same book changes under a pressed button',()=>{
  const b=newBook(),q=quote();
  b.oneTap={enabled:true,id,mode:'units',amount:2,sell:100};
  const shown={quote:q,held:0,prices:{buy:oneTapEstimate(b,'buy',id,q).price}};
  applyDepth(q.depth,{type:'update',updates:[{side:'offer',price_level:101,new_quantity:0}]},at+1);
  assert.throws(()=>oneTapOrder(b,'buy',id,q,at+1,true,shown),/Price moved/);
  b.oneTap={...b.oneTap,mode:'dollars',amount:1000};
  assert.throws(()=>oneTapOrder(b,'buy',id,q,at+1,true,shown),/depth/);
  assert.equal(b.fills.length,0);
});
