import test from 'node:test';
import assert from 'node:assert/strict';
import {sectorMoves, readScan, matches} from '../js/signals.js';
import {companyIndex, coverage} from '../js/events.js';

test('large scan and headline batch retain every distinct company and stay filterable', {timeout:15000}, () => {
  const n=5000;
  const letters=i=>String.fromCharCode(65+Math.floor(i/676),65+Math.floor(i/26)%26,65+i%26);
  const stocks=Array.from({length:n},(_,i)=>({
    symbol:'Z'+letters(i), name:'Company'+i, sector:'Sector '+i%10, closes:[...Array(21).fill(100),101],
    averages:[103,102,101], high:100, level:103, volume:2, swing:1, turnover:1e7, rsi:55,lowRsi:40,eps:null
  }));
  const data=readScan({version:1,days:Array.from({length:22},(_,i)=>i+1),spy:Array(22).fill(100),stocks});
  const index=companyIndex(data.stocks);
  const now=Date.now();
  const groups=coverage(index, stocks.slice(0,1000).map(({name},i)=>({t:name+' reportedly in talks',at:now-i,u:String(i)})),now);
  assert.equal(groups.size,1000);
  assert.equal(matches(data.stocks,{sector:'Sector 2',minScore:3}).length,500);
  assert.equal(sectorMoves(data.stocks,'week').length,10);
});

import {trimIntraday} from '../js/history.js';
test('intraday cache evicts older intervals without dropping the active or pending views',()=>{
  const cache=new Map(Array.from({length:300},(_,i)=>[i,{loading:i===1}]));
  trimIntraday(cache,0);
  assert.equal(cache.size,32);
  assert.ok(cache.has(0) && cache.has(1) && cache.has(299) && !cache.has(2));
});
