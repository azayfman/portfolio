import test from 'node:test';
import assert from 'node:assert/strict';
import {newBook,order,tick,protect} from '../js/practice-engine.js';
import {advance} from '../js/practice-replay.js';

const id='stock:SPY',quote=(price,at,extra={})=>({id,price,at,...extra});
const enter=(book,side,bracket,extra={})=>order(book,{id,side,qty:4,kind:'Market',bracket,...extra},quote(100,1000,{volume:2}),1000);

for (const side of ['buy','short']){
  const long=side==='buy',d=long?1:-1,take=100+10*d,stop=100-5*d;
  test(side+' bracket waits for a tradable limit and cancels the sibling stop',()=>{
    const b=newBook();
    enter(b,side,{stop,take});
    // A touch, a wide spread and adverse impact can all prevent a fill.
    assert.deepEqual(tick(b,quote(take,2000)),[]);
    assert.deepEqual(tick(b,quote(take+d,3000,{bid:take-1,ask:take+1})),[]);
    b.impact=100;
    assert.deepEqual(tick(b,quote(take+.5*d,4000,{volume:2})),[]);
    assert.equal(b.positions[id].guard.stop,stop);
    const [f]=tick(b,quote(take+3*d,5000,{volume:2}));
    assert.equal(f.reason,'Take-profit');
    assert.ok((f.price-take)*d>=0);
    assert.equal(f.qty,4);
    assert.deepEqual(tick(b,quote(stop,6000)),[]);
    assert.equal(b.positions[id],undefined);
    assert.equal(b.fills.length,2);
  });

  test(side+' stop-market fills through a gap and retires the linked target',()=>{
    const b=newBook();
    enter(b,side);
    protect(b,id,{stop,take});
    const [f]=tick(b,quote(stop-3*d,2000));
    assert.equal(f.reason,'Stop-loss');
    assert.ok((f.price-stop)*d<0);
    assert.deepEqual(tick(b,quote(take+5*d,3000)),[]);
    assert.equal(b.fills.length,2);
  });

  test(side+' replay executes the target at its limit within a candle, including costs',()=>{
    const b=newBook();
    enter(b,side,{take,stop});
    const tape={id,bars:[[0,100,100,100,100],[60000,100,100,long?115:101,long?99:85],[120000,100,100,100,100]]};
    const {events}=advance(b,tape,0);
    assert.equal(events.length,1);
    assert.equal(events[0].price,take);
    assert.equal(events[0].reason,'Take-profit');
  });
}

test('a resting bracket only activates on a fill, and exits cannot reopen a partial entry',()=>{
  const b={...newBook(),participation:50};
  enter(b,'buy',{stop:89,take:99},{kind:'Limit',target:95});
  assert.equal(b.positions[id],undefined);
  assert.deepEqual(tick(b,quote(104,2000,{volume:4})),[]);
  assert.equal(tick(b,quote(94,3000,{volume:4}))[0].qty,2);
  assert.ok(b.orders[0].partial);
  assert.equal(b.positions[id].guard.take,99);
  assert.equal(tick(b,quote(100,4000,{volume:1}))[0].reason,'Take-profit');
  assert.deepEqual(b.orders,[]);
  assert.deepEqual(tick(b,quote(85,5000,{volume:10})),[]);
  assert.deepEqual(b.positions,{});
});
