import test from 'node:test';
import assert from 'node:assert/strict';
import {newBook,order,totals,tick,protect,flatten,priceFor} from '../js/practice-engine.js';
const id='stock:SPY', quote=(price,at=1000)=>({price,at,id});
const submit=(b,side,qty,price,opts={})=>order(b,{id,side,qty,kind:'Market',...opts},quote(price),1000);
test('paper longs, partial exits, average basis and costs reconcile',()=>{
 const b=newBook(2000);settings(b,{makerFee:0,takerFee:0});
 submit(b,'buy',2,100); submit(b,'buy',2,110);
 assert.equal(b.positions[id].avg,priceFor(b,'buy',105));
 submit(b,'sell',1,115);
 assert.throws(()=>submit(b,'sell',4,100));
 flatten(b,id,quote(115),'Session close');
 assert.equal(totals(b).open,0);
 assert.equal(b.cash,2000+b.realized);
 assert.equal(b.realized,39.736);
});
test('short proceeds cannot be spent twice and protection is directional',()=>{
 const b=newBook(1000);
 submit(b,'short',8,100);
 assert.throws(()=>submit(b,'short',4,100));
 assert.throws(()=>submit(b,'buy',1,100));
 protect(b,id,{stop:110,take:70,trail:5});
 tick(b,quote(80,2000));
 assert.equal(tick(b,quote(85,3000))[0].reason,'Trailing stop');
 assert.ok(b.realized>0);assert.equal(totals(b).open,0);
});
test('limit checks execution costs, stop gaps fill at the new price, no stale trades',()=>{
 const b=newBook();
 submit(b,'buy',1,102,{kind:'Limit',target:100});
 assert.deepEqual(tick(b,quote(100,2000)),[]);
 assert.ok(tick(b,quote(99,3000))[0].price<=100);
 protect(b,id,{stop:97,take:110});
 assert.ok(tick(b,quote(94,4000))[0].price<94);
 assert.throws(()=>order(b,{id,side:'buy',kind:'Market',qty:1},quote(10),20000));
 assert.throws(()=>submit(b,'buy',-1,10));
});
test('pending orders cannot overspend and closing cancels competing exit orders',()=>{
 const b=newBook(100);
 submit(b,'buy',1,70,{kind:'Stop',target:80});
 assert.ok(totals(b).available<20);
 assert.throws(()=>submit(b,'buy',1,70,{kind:'Stop',target:80}),/buying power/);
 assert.ok(tick(b,quote(81,4000))[0].price>81);
 submit(b,'sell',1,81,{kind:'Limit',target:90});
 protect(b,id,{take:89});
 tick(b,quote(100,5000));
 assert.equal(b.orders.length,0);assert.equal(b.fills.length,2);
});

import {library,bundled} from '../js/practice-library.js';
import {advance,combineMinutes,replayQuote,validateTape,review,summary} from '../js/practice-replay.js';
test('all practice sessions have 390 complete minutes and a matching benchmark',()=>{
 for(const key of library){
   const tape=validateTape(bundled(key));
   assert.equal(tape.bars.length,390);
   assert.equal(bundled('SPY '+tape.date).bars[0][0],tape.bars[0][0]);
   assert.equal(combineMinutes(tape.bars,5).length,78);
 }
});
test('replay reveals only the next bar and tests adverse protection first',()=>{
 const b=newBook(),tape={id,bars:[[0,100,100,101,99],[60000,100,100,120,80],[120000,120,100,125,100]]};
 submit(b,'buy',1,100,{tag:'Rumor'});protect(b,id,{stop:95,take:110});
 const result=advance(b,tape,0);
 assert.equal(result.events[0].reason,'Stop-loss');
 assert.equal(result.events[0].reference,95);
 assert.equal(summary(b.fills).byTag[0].title,'Rumor');
 assert.equal(review(b.fills,tape.bars)[0].later,25);
 assert.equal(combineMinutes(tape.bars.slice(0,1),5)[0][3],101);
});
test('market replay gaps fill at the open and remaining shares close at the end',()=>{
 const b=newBook(), tape=bundled('SPY 2026-11-03'), q=replayQuote(tape,388);
 order(b,{id,kind:'Market',side:'short',qty:1},q,q.at);
 advance(b,tape,388);
 assert.equal(b.fills[1].reason,'Session close');
 assert.equal(totals(b).open,0);
});
import {settings,overnight} from '../js/practice-engine.js';
test('margin uses gross exposure, accrues financing and liquidates on maintenance breach',()=>{
 const b=newBook(1000);
 settings(b,{leverage:2,maintenance:30,borrow:10});
 submit(b,'buy',18,100);
 assert.ok(overnight(b,5)>1);
 assert.throws(()=>submit(b,'buy',3,100));
 assert.equal(tick(b,quote(50,3000))[0].reason,'Margin call');
 assert.equal(b.positions[id],undefined);
 assert.ok(b.fills.at(-1).liquidationFee>0);
 assert.equal(totals(b).marginCall,false);
 flatten(b,id,quote(50,3001),'Manual');
 assert.equal(totals(b).open,0);
 assert.equal(b.cash,Math.round((1000+b.realized-b.financing)*1e8)/1e8);
 assert.throws(()=>settings(newBook(),{leverage:5,maintenance:30}));
});
test('book prices replace simulated spread, commissions enter basis, attached stops and limits expire',()=>{
 const b=newBook();
 settings(b,{commission:1,slip:0,makerFee:0,takerFee:0});
 const f=order(b,{id,kind:'Market',side:'buy',qty:2,bracket:{take:105,trail:2}},{...quote(100),bid:99,ask:101},1000);
 assert.equal(f.price,101);
 submit(b,'sell',1,100,{kind:'Limit',target:110,expires:1500});
 const exit=tick(b,{...quote(106,2000),bid:105,ask:106})[0];
 assert.equal(exit.reason,'Take-profit');
 assert.equal(exit.profit,6);
 assert.equal(b.cash,10006);assert.deepEqual(b.orders,[]);
});

import {openPractice,liveTick,liveBar,sessionEnd,rollover} from '../js/practice-account.js';
test('session discipline, stale prices and rejected after-hours fills',()=>{
 const start=Date.parse('2026-11-03T15:00Z'),end=sessionEnd(id,start);
 const b=newBook();b.challenge='Day trading';
 order(b,{id,side:'buy',qty:1,kind:'Market'},quote(100,start),start);
 assert.deepEqual(liveTick(b,quote(100,end-50000),end-5000),[]);
 assert.deepEqual(liveTick(b,quote(101,end),end),[]);
 assert.equal(liveTick(b,quote(99,end+86400000-7200000),end+86400000-7200000)[0].reason,'Late exit');
 assert.ok(b.missed);
 const regular=newBook();
 order(regular,{id,side:'buy',qty:1,kind:'Market'},quote(100,start),start);
 rollover(regular,start);liveTick(regular,quote(110,start+86400000),start+86400000);
 assert.equal(regular.positions[id].mark,110);
});
test('practice storage cannot change real cash and refuses conflicting tabs',()=>{
 const records=new Map([['pf:state','real holdings']]);
 const disk={getItem:k=>records.get(k),setItem:(k,v)=>records.set(k,v)};
 const a=openPractice(disk),other=openPractice(disk);
 a.edit((_,r)=>{r.book=newBook(25000);});
 assert.throws(()=>other.save(),/another tab/);
 assert.equal(records.get('pf:state'),'real holdings');
 assert.equal(openPractice(disk).state.live.book.cash,25000);
 disk.setItem=()=>{throw Error('quota');};
 assert.throws(()=>a.edit((_,r)=>{r.book=newBook(50);}),/storage/);
 assert.equal(a.state.live.book.cash,25000);
});
test('ticks build real OHLC without manufacturing empty minutes',()=>{
 const bars=[];
 for(const [t,p] of [[0,4],[1,5],[2,3],[3,4],[180000,6]]) liveBar(bars,quote(p,t));
 assert.deepEqual(bars,[[0,4,4,5,3,0,0],[180000,6,6,6,6,180000,0]]);
});
test('linked stops work on the entry leg, including a gap past both prices',()=>{
  const b=newBook();
  settings(b,{slip:0,spread:0});
  submit(b,'buy',1,100,{kind:'Limit',target:99,bracket:{stop:98}});
  const {events}=advance(b,{id,bars:[[0,100,100,100,100],[60000,100,100,102,90]]},0);
  assert.deepEqual(events.map(e=>e.price),[99,98]);
  submit(b,'buy',1,100,{kind:'Limit',target:99,bracket:{stop:98}});
  assert.deepEqual(tick(b,quote(90,2000)).map(e=>e.reason),['Limit','Stop-loss']);
  assert.equal(b.realized,-1.1318);
});
test('resting orders ignore delayed trades from before submission',()=>{
  const b=newBook();
  order(b,{id,kind:'Limit',side:'buy',qty:2,target:97},quote(100,5000),10000);
  assert.deepEqual(tick(b,quote(96,9000)),[]);
  assert.equal(tick(b,quote(96,11000)).length,1);
});
test('a disconnected day challenge cannot roll GTC orders into the next session',()=>{
  const start=Date.parse('2026-11-03T15:00Z'),end=sessionEnd(id,start);
  const b=newBook();b.challenge='Day trading';
  order(b,{id,side:'buy',qty:1,kind:'Market'},quote(100,start),start);
  order(b,{id,side:'buy',qty:1,kind:'Limit',target:90},quote(100,start),start);
  rollover(b,end);
  assert.equal(b.missed,true);
  assert.equal(b.orders.length,0);
  assert.equal(b.positions[id].qty,1);
});
test('renaming Standard preserves active books, orders, other modes and old history',()=>{
  const disk={getItem:()=>raw,setItem:(key,value)=>{raw=value;}};
  const old=newBook(4500);
  old.challenge='Free practice';
  submit(old,'buy',2,105);
  submit(old,'sell',1,105,{kind:'Limit',target:110});
  const data={version:1,mode:'live',live:{id,book:old},replay:{id,book:old,index:78},
    history:[{challenge:'Free practice',value:5200},{challenge:'Day trading',value:3900}]};
  let raw=JSON.stringify(data);
  const account=openPractice(disk);
  assert.equal(raw,JSON.stringify(data));
  old.challenge='Standard';
  data.history[0].challenge='Standard';
  assert.deepEqual(account.state,JSON.parse(JSON.stringify(data)));
  account.save();
  assert.deepEqual(openPractice(disk).state,account.state);
});
