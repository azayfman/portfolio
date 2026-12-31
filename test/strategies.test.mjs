import test from 'node:test';
import assert from 'node:assert/strict';
import {study,rating,rules} from '../js/strategies.js';
const bars=Array.from({length:301},(_,i)=>[86400000*i,100+i,99+i,102+i,98+i,86400000*i,123]);
test('daily patterns count completed non-overlapping outcomes including ties',()=>{
  const s=study(bars);
  assert.equal(s[1].length,rules.length+1);
  assert.deepEqual(s[5][0],[1,60,0,60]);
  assert.deepEqual(s[5][2],[1,20,0,20]);
  assert.deepEqual(s[1][2],[1,101,0,101]);
  assert.equal(rating(s[5]).up,1);
  assert.equal(rating(study(bars.slice(3))[5],2),null);
  assert.deepEqual(study(bars.map(([t])=>[t,1]))[5][0],[1,0,0,60]);
  assert.equal(study(bars.map(([t,p])=>[t,p]))[1][15][0],null);
});
test('equal weight excludes baseline, inactive and thin samples',()=>{
  assert.deepEqual(rating([[1,50,0,50],[1,20,0,20],[-1,0,100,100],[1,10,0,10],[0,0,0,0]]),{up:.5,down:.5,count:2});
  assert.equal(study([...bars.slice(0,-2),bars.at(-1)],true),null);
  const crash=study([...bars.slice(0,-1),[300*86400000,1]]);
  assert.deepEqual(crash[5][0],[1,59,1,60]);
  assert.equal(crash[5][8][0],-1);
});
import {readStudies} from '../js/strategies.js';
test('reject future dates, impossible counts and mismatched rule versions',()=>{
  const s=study(bars), bad=structuredClone(s);
  bad[5][1][1]=999;
  const feed={version:1,labels:rules.map(r=>r[0]),stocks:{A:s,B:bad},crypto:{BTC:s}};
  assert.deepEqual([...readStudies(feed,s.at,s.at-1).keys()],['stock:A']);
  assert.equal(readStudies(feed,s.at,s.at).size,2);
  assert.throws(()=>readStudies({...feed,labels:[]},s.at,s.at));
});

test('equal decimal averages stay neutral at stock and fractional crypto prices',()=>{
  for(const price of [145.13,0.1,0.0000000013]){
    const flat=bars.map(([t])=>[t,price]);
    const result=study(flat);
    for(const k of [1,2,7]) assert.equal(result[5][k][0],0);
    flat.at(-1)[1]*=1.001;
    const higher=study(flat);
    for(const k of [1,2]) assert.equal(higher[5][k][0],1);
    assert.equal(higher[5][7][0],-1); // Above the upper band is a reversion setup.
  }
});

import {classify} from '../js/strategy-signal.js';
test('signals need a matching setup, a majority outcome and an advantage over usual rates',()=>{
  const call=(rows,k=1)=>classify(rows,k,rating(rows,k))?.label;
  const base=[1,50,50,100], bull=[1,11,9,20], bear=[-1,9,11,20];
  assert.equal(call([base,bull]),'Buy');
  assert.equal(call([base,bear]),'Sell');
  assert.equal(call([base,bull,bear],0),'Hold');
  assert.equal(call([base,bull,bull],0),'Buy');
  assert.equal(call([base,bear,bear],0),'Sell');
  assert.equal(call([[1,54,46,100],bull]),'Hold');
  assert.equal(call([base,[1,8,12,20]]),'Hold');
  assert.equal(call([base,[1,10,0,10]]),undefined);
  assert.equal(call([base,[0,0,0,0]]),undefined);
  assert.equal(call([[1,40,40,100],[-1,9,11,21]]),'Hold');
});
