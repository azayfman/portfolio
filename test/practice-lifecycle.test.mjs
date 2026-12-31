import test from 'node:test';
import assert from 'node:assert/strict';
import {openPractice,switchAccount,accountName,accountsOf,eligible,sessionEnd,tradable,liveBar,challenge} from '../js/practice-account.js';
import {newBook,order} from '../js/practice-engine.js';
const id='stock:SPY',time=Date.parse('2026-11-27T17:00:00Z');
test('extended window follows early closing and price age overrides',()=>{
 const b=newBook(),t=time+2*3600000;
 assert.equal(tradable(id,t),false);
 assert.equal(tradable(id,t,true),true);
 assert.equal(sessionEnd(id,t,true),Date.parse('2026-11-27T22:00Z'));
 assert.equal(tradable(id,Date.parse('2026-11-27T22:01Z'),true),false);
 b.extended=true;b.maxAge=2;
 const q={id,at:t,price:25};
 assert.equal(eligible(b,q,t+2100),false);
 assert.equal(eligible(b,q,t+1300),true);
 b.challenge='Day trading';assert.equal(eligible(b,q,t),false);
});
test('same profile supports independent account settings, balances and histories',()=>{
 let raw=null;
 const disk={getItem:()=>raw,setItem:(key,v)=>{raw=v;}};
 const a=openPractice(disk);
 a.edit(data=>{data.live.book.cash=123;data.history.push({value:88});switchAccount(data,-1,'Options',550);});
 assert.equal(a.state.live.book.cash,550);
 assert.throws(()=>a.edit(d=>switchAccount(d,-1,'maIN',1000)),/different/);
 a.edit(d=>switchAccount(d,0));
 const copy=openPractice(disk);
 assert.equal(copy.state.live.book.cash,123);assert.equal(copy.state.history.length,1);
 assert.deepEqual(accountsOf(copy.state).map(accountName),['Main','Options']);
});
test('one round trip split five ways counts as a single win',()=>{
 const b=newBook();b.challenge='Momentum';
 for(let i=0;i<=5;i++)order(b,{id,side:i?'sell':'buy',kind:'Market',qty:i?1:5,tag:'Momentum'},{id,at:time+i,price:i?110:100},time+i);
 assert.equal(challenge(b,null,time+10,false),'1 / 3 wins');
});
test('observed five-second bars preserve gaps',()=>{
 const bars=[];
 for(const dt of [0,2500,18000])liveBar(bars,{at:time+dt,price:1+dt,volume:3},5000);
 assert.equal(bars.length,2); assert.equal(bars[1][0]-bars[0][0],15000);assert.equal(bars[0][6],6);
});
