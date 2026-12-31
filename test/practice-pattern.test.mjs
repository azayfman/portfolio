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
