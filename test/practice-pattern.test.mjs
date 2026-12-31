import test from 'node:test';
import assert from 'node:assert/strict';
import {patternSnapshot,patternCall,patternEvidence} from '../js/practice-pattern.js';

const minute=60000;
function series(count,dir=1,step=minute){
  return Array.from({length:count},(_,i)=>{
    const t=i*step,c=500+i*dir;
    return [t,c,c-dir,c+1,c-1,t,5];
  });
}
const snapshot=dir=>patternSnapshot(series(30,dir),60,30*minute);
test('direction and existing long or short position determine all four calls',()=>{
  for(const [dir,flat,long,short] of [[1,'Buy','Hold','Buy'],[-1,'Wait','Sell','Hold'],[0,'Wait','Hold','Hold']]){
    const s=snapshot(dir);
    assert.equal(s.direction,dir);
    assert.equal(patternCall(s).action,flat);
    assert.equal(patternCall(s,{qty:1}).action,long);
    assert.equal(patternCall(s,{qty:-1}).action,short);
  }
  assert.match(patternCall(snapshot(1),{qty:-1}).reason,/Cover/);
  assert.match(patternCall(snapshot(-1)).reason,/Bearish/);
  assert.deepEqual(patternEvidence(snapshot(1),String)[3],['RSI (14)','Bullish · above 55']);
  assert.match(patternCall(snapshot(1),{canBuy:false}).reason,/buying power/);
  assert.deepEqual(patternCall(snapshot(-1),{qty:1,blocked:'Price stale'}),{action:'Wait',reason:'Price stale'});
});
test('all chart intervals exclude forming and future candles, including partial replay groups',()=>{
  for(const seconds of [5,15,30,60,300]){
    const base=seconds<60?5000:minute,step=seconds*1000;
    const raw=series(25*step/base,1,base);
    const before=patternSnapshot(raw,seconds,21*step-1);
    assert.equal(before.count,20);
    assert.equal(patternCall(before).action,'Wait');
    const result=patternSnapshot(raw,seconds,21*step);
    assert.equal(patternCall(result).action,'Buy');
    for(const row of raw) if(row[0]>=21*step) row[1]=1;
    assert.deepEqual(patternSnapshot(raw,seconds,22*step-1),result);
  }
});
test('missing, malformed, stale and empty candle runs cannot produce action signals',()=>{
  const raw=series(110);
  raw.splice(9,1);
  assert.equal(patternSnapshot(raw,300,110*minute).count,20);
  raw.at(-1)[4]=NaN;
  assert.equal(patternSnapshot(raw,60,110*minute).count,0);
  assert.equal(patternSnapshot(series(25),60,26*minute).count,0);
  assert.equal(patternCall(patternSnapshot([],60,0),{qty:1}).action,'Wait');
});
test('a bearish engulfing candle vetoes an otherwise bullish trend',()=>{
  const raw=series(30);
  raw.at(-1).splice(1,4,527,529,530,525);
  const s=patternSnapshot(raw,60,30*minute);
  assert.equal(s.engulf,-1);
  assert.equal(s.rsi,1);
  assert.equal(patternCall(s).action,'Wait');
  assert.match(s.name,/engulfing/);
});

import {patternMatches,patternResults} from '../js/practice-pattern.js';
import {newBook} from '../js/practice-engine.js';
import {states} from '../js/strategies.js';

const costs={...newBook(),takerFee:0,commission:0,slip:0,spread:0};
test('optimized guide agrees with existing RSI, channel, momentum and engulfing readings',()=>{
  const bars=series(300);
  for(let i=0;i<bars.length;i++){
    const open=bars[i-1]?.[1]??100;
    const c=open+Math.cos(i*.27)+1.3*Math.sin(i*1.34);
    bars[i]=[i*minute,c,open,Math.max(open,c),Math.min(open,c)];
    if(i<20) continue;
    const s=patternSnapshot(bars,60,(i+1)*minute);
    const row=states(bars.slice(Math.max(0,i-99),i+1)).at(-1);
    assert.deepEqual([s.rsi,s.breakout,s.change,s.engulf],[row[4],row[7],row[8],row[12]]);
  }
});

test('history uses non-overlapping forward outcomes in the chosen interval without future leakage',()=>{
  for(const seconds of [5,15,30,60,300]){
    const base=seconds<60?5000:minute,step=seconds*1000,bars=series(35*step/base,1,base);
    const s=patternSnapshot(bars,seconds,31*step);
    const sample=patternMatches(bars,seconds,s,5);
    assert.deepEqual(sample.matches.map(([a,b])=>[a[0],b[0]]),[[21*step,25*step],[26*step,30*step]]);
    assert.equal(patternResults(sample,s,costs).rate,1);
    assert.equal(patternMatches(bars,seconds,s,1).matches.length,10);
    assert.equal(patternMatches(bars,seconds,s,11).matches.length,0);
    bars.at(-1)[1]=1;
    assert.deepEqual(patternMatches(bars,seconds,s,5),sample);
  }
});

test('no outcomes across gaps, no borrowing an opposite pattern and no invented rate',()=>{
  const bars=series(50),s=patternSnapshot(bars,60,50*minute);
  bars.splice(23,1);
  const sample=patternMatches(bars,60,s,5);
  assert.equal(sample.matches.length,1);
  assert.equal(sample.matches[0][0][0],45*minute);
  const opposite=patternMatches(series(50,-1),60,s,5);
  assert.equal(patternResults(opposite,s,costs).rate,null);
  assert.equal(patternResults(opposite,s,costs).average,null);
  assert.equal(patternMatches(bars,60,{...s,key:'1/1/0/1/0'},5).matches.length,0);
});

test('exact after-cost wins use both market legs, actual fill notional, and no double leverage',()=>{
  const pairs=[100.09,100.20,99].map(exit=>[[0,100,100,100,100,0,10],[minute,exit,exit,exit,exit,minute,10]]);
  const sample={matches:pairs},s=snapshot(1);
  const measure=opts=>patternResults(sample,s,{...costs,...opts});
  assert.equal(measure({}).rate,2/3);
  assert.equal(measure({takerFee:.05,leverage:10}).rate,1/3);
  const expected=(.09+.2-1-(600-.71)*.0005)/300;
  assert.ok(Math.abs(measure({takerFee:.05}).average-expected)<1e-10);
  assert.equal(measure({slip:12}).wins,0);
  assert.equal(measure({spread:24}).wins,0);
  assert.equal(measure({impact:12}).wins,0);
  assert.equal(measure({commission:1}).wins,0); // Break-even is not a win.
  assert.equal(measure({commission:1.01}).wins,0);
  assert.equal(patternResults(sample,s,{...costs,commission:1.01},{dollars:5000}).wins,2);
  assert.equal(patternResults(sample,s,costs,{whole:true,dollars:20}).rate,null);
  assert.equal(measure({makerFee:10}).wins,2);
});
test('bearish targets, covering shorts, holds and neutral waits have explicit outcome definitions',()=>{
  const sample={matches:[99,100,101,102].map(px=>[[0,100,100],[minute,px,px]])};
  assert.equal(patternResults(sample,snapshot(-1),costs).wins,1);
  assert.equal(patternResults(sample,snapshot(1),costs,{qty:-2}).wins,2);
  assert.equal(patternResults(sample,snapshot(0),costs,{qty:-2}).wins,1);
  assert.equal(patternResults(sample,snapshot(0),costs,{qty:2}).wins,2);
  const none=patternResults(sample,snapshot(0),costs);
  assert.equal(none.wins,1);
  assert.equal(none.direction,0);
  assert.equal(none.average,null);
});
