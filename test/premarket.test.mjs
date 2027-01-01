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

import {loadHistory,morningVolumes,rollingArchive,sessionsThrough,summary} from '../tools/premarket-history.mjs';

const tradingDate=Date.UTC(2026,2,9);
const series=(start='2026-03-09T08:00Z')=>({symbol:'AMD',interval:'30minute',bounds:'extended',
  historicals:Array.from({length:11},(_,i)=>({session:'pre',begins_at:new Date(Date.parse(start)+i*1800000).toISOString(),
    volume:i<9?100:5000000,interpolated:false}))});
test('import exactly 04:00–08:30 ET and respect exchange holidays, early closes and DST',()=>{
  const days=sessionsThrough(tradingDate);
  assert.equal(days.length,20);
  assert.equal(days[1],Date.UTC(2026,2,6));
  const span=sessionsThrough(Date.UTC(2026,11,31));
  assert.equal(span.at(-1),Date.UTC(2026,11,3));
  assert.ok(span.includes(Date.UTC(2026,11,24)));
  assert.ok(!span.includes(Date.UTC(2026,11,25)));
  const d=series();
  d.historicals.push(...series('2026-03-06T09:00Z').historicals);
  assert.deepEqual([...morningVolumes(d,new Set(days))],[[days[0],900],[days[1],900]]);
  assert.equal(morningVolumes(d,new Set([days[1]])).size,1);
});
test('reject missing half hours, duplicate prints, invalid volumes and interpolated positive counts',()=>{
  const days=new Set([tradingDate]);
  for(const patch of [{session:'reg'},{interpolated:true},{volume:null},{volume:100.2},{volume:-1},{begins_at:'bad'}]){
    const d=series();Object.assign(d.historicals[2],patch);
    assert.equal(morningVolumes(d,days).size,0);
  }
  const d=series();d.historicals.push(d.historicals[1]);
  assert.equal(morningVolumes(d,days).size,0);
  d.historicals.pop();
  d.historicals[0].interpolated=true;d.historicals[0].volume=0;
  assert.equal(morningVolumes(d,days).get(tradingDate),800);
  d.historicals.forEach(x=>{x.volume=0;});
  assert.equal(morningVolumes(d,days).size,0);
});
test('bounded batches only populate requested stocks and dates, skipping unavailable symbols',async()=>{
  const days=sessionsThrough(tradingDate);
  const old=[{day:days[1],volumes:{AMD:70,BAD:-1}},{day:days.at(-1)-86400000,volumes:{AMD:60}}];
  const archive=rollingArchive(days,old);
  const request=async url=>{
    assert.equal(new URL(url).searchParams.get('symbols'),'AMD,AAPL');
    return {ok:true,json:()=>({results:[series(),{...series(),symbol:'NVDA'}]})};
  };
  await loadHistory(['AMD','AMD','../','AAPL'],archive,{request});
  assert.deepEqual(archive[0].volumes,{AMD:900});
  assert.deepEqual(archive[1].volumes,{AMD:70});
  assert.equal(summary(archive).days,2);
  const saved=structuredClone(archive);
  await loadHistory(['AMD'],archive,{request:async()=>({status:429,ok:false})});
  assert.deepEqual(archive,saved);
});

test('first report can use 20 prior sessions without blending the 08:56 volume or using future bars',()=>{
  const days=sessionsThrough(tradingDate,21);
  const archive=days.map(day=>({day,volumes:{AAA:100000,BBB:100000,CCC:100000,DDD:100000}}));
  archive[0].volumes={AAA:200001,BBB:200000,CCC:300000};
  archive.push({day:tradingDate+86400000,volumes:{AAA:20000000}});
  const r=publish([row('AAA'),row('BBB',9e6),row('CCC',499999),row('DDD')],at,[],null,archive).bundle.report;
  assert.ok(validReport(r));
  assert.equal(r.nativeDays,0);
  assert.equal(r.days,20);
  assert.equal(r.compared,2);
  assert.equal(r.backfilled,2);
  assert.deepEqual(r.pending.map(p=>p.symbol),['DDD']);
  assert.deepEqual(r.picks.map(p=>p.symbol),['AAA']);
  const item=r.picks[0];
  assert.equal(item.samples,20);
  assert.equal(item.total,2000000);
  assert.equal(item.volume,500000);
  assert.equal(item.rvolVolume,200001);
  assert.equal(relative(item),2.00001);
  for(const patch of [{rvolSource:'Other'},{rvolVolume:0},{rvolVolume:200000},{rvolVolume:undefined}]){
    assert.equal(validReport({...r,picks:[{...item,...patch}]}),false);
  }
  assert.equal(validReport({...r,version:1}),false);
  assert.equal(validReport({...r,backfilled:0}),false);
});

test('select the larger history even when that loses a match and prefer 08:56 on ties',()=>{
  const days=sessionsThrough(tradingDate,5);
  const archive=days.map(day=>({day,volumes:{AAA:100000,BBB:100000}}));
  archive[0].volumes={AAA:200000,BBB:200000};
  delete archive[4].volumes.BBB;
  const r=publish([row('AAA'),row('BBB'),row('CCC')],at,last.history,last.bundle.report,archive).bundle.report;
  assert.ok(validReport(r));
  assert.equal(r.backfilled,1);
  assert.deepEqual(r.picks.map(p=>p.symbol),['BBB','CCC']);
  assert.equal(r.picks[0].samples,3);
  assert.equal(relative(r.picks[0]),5);
  assert.equal(r.picks[0].rvolVolume,undefined);
});

test("a delayed monthly chart can pick up today's complete morning from the same provider",async()=>{
  const days=sessionsThrough(tradingDate);
  const archive=rollingArchive(days),spans=[];
  const request=async url=>{
    const span=new URL(url).searchParams.get('span');
    spans.push(span);
    assert.equal(new URL(url).searchParams.get('interval'),'30minute');
    const result=series();
    if(span==='month') result.historicals=['04','05','06'].flatMap(d=>series('2026-03-'+d+'T09:00Z').historicals);
    return {ok:true,json:()=>({results:[result]})};
  };
  await loadHistory(['AMD'],archive,{request,pace:0,checkToday:true});
  assert.deepEqual(spans,['month','day']);
  assert.deepEqual(archive.slice(0,4).map(h=>h.volumes.AMD),[900,900,900,900]);
});
