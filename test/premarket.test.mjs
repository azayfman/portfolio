import test from 'node:test';
import assert from 'node:assert/strict';
import {listings,untilSnapshot,publish} from '../tools/premarket.mjs';
import {relative,latestReport,validReport,reportDay} from '../js/premarket.js';

const at=Date.parse('2026-03-09T12:56:00Z'); // Monday following spring forward
const days=[6,5,4].map(d=>Date.parse('2026-03-0'+d+'T13:56Z'));
const row=(symbol,volume=500000,average=0,atr=2)=>({symbol,volume,average,atr});
const initial=['AAA','BBB','CCC','DDD','EEE','FFF','GGG'].map(s=>row(s,100000,6000000));
const next=(prior,rows,at)=>publish(rows,at,prior?.history,prior?.bundle.report);
let last;
for(const day of [...days].reverse()) last=next(last,initial,day);
const today=next(last,[row('AAA'),row('BBB',499999),row('CCC',200001,5000000,6),
  row('DDD',200000,5000000),row('EEE',200001,4999999),row('FFF',1000000,1,1.999),row('GGG',1e6,null,7),row('NEW')],at);

test('same-time mean excludes today and requires all three filters, including strictly above 2x',()=>{
  const {picks,pending,compared}=today.bundle.report;
  assert.equal(compared,4);
  assert.deepEqual(picks.map(r=>r.symbol),['GGG','AAA','CCC']);
  assert.deepEqual(picks.map(relative),[10,5,2.00001]);
  assert.deepEqual(pending.map(r=>r.symbol),['NEW']);
  assert.equal(pending[0].samples,0);
  assert.equal(last.bundle.report.picks.length,0);
  assert.equal(last.bundle.report.missing,7);
  assert.throws(()=>next(today,initial,at),/duplicate/);
  assert.throws(()=>next(last,initial,at+60000),/Outside/);
});
test('missing observations never inflate RVOL, snapshots expire, partial reports cannot replace an earlier group',()=>{
  const missing=structuredClone(last);
  delete missing.history[1].volumes.AAA;
  const result=next(missing,[row('AAA')],at);
  assert.equal(result.bundle.report.picks.length,0);
  assert.equal(result.bundle.report.pending[0].samples,2);
  const fresh=next(last,[row('AAA')],Date.parse('2026-05-04T12:56Z'));
  assert.equal(fresh.bundle.report.days,0);
  const r=today.bundle.report;
  assert.equal(latestReport(null,today.bundle,at+239999),last.bundle.report);
  assert.equal(latestReport(null,today.bundle,at+240000),r);
  const empty=next(today,initial,at+86400000);
  assert.equal(latestReport(r,empty.bundle,at+86400000+240000).picks.length,0);
  assert.equal(latestReport(r,last.bundle,at+86400000),r);
  for(const patch of [{compared:0},{at:1},{picks:null},{picks:[r.picks[0],r.picks[0]]},
    ...[{symbol:'<evil>'},{volume:0},{atr:1},{samples:1},{total:1500000}].map(p=>({picks:[{...r.picks[0],...p}]}))]){
    assert.equal(validReport({...r,...patch}),false);
  }
});
test('use New York sessions, holidays, DST and the exact capture window',()=>{
  assert.equal(untilSnapshot(at-5000),5000);
  assert.equal(untilSnapshot(at+55000),0);
  assert.equal(untilSnapshot(at+60000),null);
  assert.equal(untilSnapshot(Date.parse('2026-01-01T12:00Z')),null);
  assert.equal(untilSnapshot(Date.parse('2026-03-08T12:00Z')),null);
  assert.equal(reportDay(at),Date.UTC(2026,2,6));
  assert.equal(reportDay(Date.parse('2026-11-27T13:59Z')),Date.UTC(2026,10,25));
});
test('only same-session US common stocks and ADRs with prior regular close, complete scan and real volume',()=>{
  const base=['TEST',500000,30000,2,100,'stock',Date.parse('2026-03-09T08:00Z')/1000,'NYSE','common','USD',Date.parse('2026-03-06T14:30Z')/1000];
  const feed=data=>({totalCount:data.length,data:data.map(d=>({d}))});
  assert.deepEqual(listings(feed([base]),at),[row('TEST',500000,30000)]);
  for(const [i,v] of [[0,'../Bad'],[6,base[6]-86400],[1,null],[4,0],[7,'OTC'],[8,'preferred'],[5,'fund'],[10,base[10]-86400]]){
    const d=[...base];d[i]=v;
    assert.deepEqual(listings(feed([d]),at),[]);
  }
  assert.throws(()=>listings({data:[],totalCount:10},at),/Incomplete/);
});
