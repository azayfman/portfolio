// Regression coverage for bounded ticket work and transactional rollback.
// No wall-time assertions, so slow devices exercise the same checks.
import test from 'node:test';
import assert from 'node:assert/strict';
import {newBook,order,preview,protect,totals} from '../js/practice-engine.js';
import {openPractice,rollover} from '../js/practice-account.js';
import {advance,replayQuote} from '../js/practice-replay.js';
import {bundled} from '../js/practice-library.js';

const id='stock:SPY',at=Date.parse('2026-11-03T15:00:10Z');
const q={id,at,price:100,volume:100};
const buy={id,qty:2,side:'buy',kind:'Market'};
const sell={...buy,side:'sell'};
function account(){
  let raw=null,full=false;
  const disk={getItem:()=>raw,setItem:(k,v)=>{if(full) throw Error('Quota');raw=v;}};
  const a=openPractice(disk,id);
  a.edit((_,r)=>{
    rollover(r.book,at);
    order(r.book,buy,q,at);
    protect(r.book,id,{stop:80,trail:5});
  });
  return {a,disk,fail:()=>{full=true;}};
}

test('live preview ignores archived fills and marks and isolates current positions and orders',()=>{
  const {a}=account(),b=a.state.live.book;
  order(b,{...buy,kind:'Limit',target:90},q,at);
  const value=totals(b),before=structuredClone(b);
  // Reading old entries (including through a deep clone) fails this test.
  for(const list of [b.fills,b.curve,b.daily]){
    Object.defineProperty(list,0,{get:()=>{throw Error('read historical row');}});
  }
  const after=preview(b,{...sell,qty:1},q,at);
  assert.equal(after.positions[id].qty,1);
  after.positions[id].guard.stop=75;
  after.orders[0].target=78;
  assert.deepEqual(totals(b),value);
  assert.deepEqual(b.positions,before.positions);
  assert.deepEqual(b.orders,before.orders);
});

test('a failed live trade cannot change positions, prior fills, equity history or journal data',()=>{
  const {a,disk,fail}=account(),before=structuredClone(a.state);
  const close=r=>order(r.book,sell,{...q,price:101},at+1000);
  assert.throws(()=>a.transact(r=>{close(r);throw Error('Abort');}),/Abort/);
  assert.deepEqual(a.state,before);
  fail();
  assert.throws(()=>a.transact(close),/storage/);
  assert.throws(()=>a.edit((_,r)=>{r.book.fills[0].note='Unsaved';}),/storage/);
  assert.deepEqual(a.state,before);
  assert.equal(JSON.stringify(a.state),disk.getItem());
});

test('fast replay transaction advances exactly the same state as an isolated full copy',()=>{
  const {a,disk}=account(),tape=bundled('SPY 2026-11-03');
  a.edit(d=>{
    d.mode='replay';
    d.replay={id,book:newBook(),tape,index:29};
  });
  const copy=structuredClone(a.state);
  const run=r=>{
    const q=replayQuote(r.tape,r.index);
    order(r.book,buy,q,q.at);
    r.index=advance(r.book,r.tape,r.index,30).end;
  };
  for(let i=0;i<2;i++){
    run(copy.replay);
    a.transact(run);
  }
  assert.deepEqual(a.state,copy);
  assert.equal(JSON.stringify(copy),disk.getItem());
  const other=openPractice(disk);
  a.transact(r=>{r.index++;});
  assert.throws(()=>other.transact(run),/another tab/);
  assert.deepEqual(other.state,JSON.parse(JSON.stringify(copy)));
});
