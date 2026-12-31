import test from 'node:test';
import assert from 'node:assert/strict';
import {newBook,order,totals,tick,protect,flatten,priceFor} from '../js/practice-engine.js';
const id='stock:SPY', quote=(price,at=1000)=>({price,at,id});
const submit=(b,side,qty,price,opts={})=>order(b,{id,side,qty,kind:'Market',...opts},quote(price),1000);
test('paper longs, partial exits, average basis and costs reconcile',()=>{
 const b=newBook(2000);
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
 for(let i=0;i<2;i++) submit(b,'buy',1,70,{kind:'Stop',target:80});
 assert.match(tick(b,quote(81,4000))[1].failed,/buying power/);
 submit(b,'sell',1,81,{kind:'Limit',target:90});
 protect(b,id,{take:89});
 tick(b,quote(100,5000));
 assert.equal(b.orders.length,0);assert.equal(b.fills.length,2);
});
