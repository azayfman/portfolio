import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import {setTimeout as wait} from 'node:timers/promises';
import {join} from 'node:path';
import {marketDay,tradingDay} from '../js/market.js';
import {maxSamples,reportDay,validTicker,liquidRange} from '../js/premarket.js';
import {loadHistory,rollingArchive,sessionsThrough,summary} from './premarket-history.mjs';
import {listings,publish,query,untilSnapshot} from './premarket.mjs';

const [dir,mode]=process.argv.slice(2);
const file=name=>join(dir,name+'.json');
const read=name=>JSON.parse(readFileSync(file(name),'utf8'));
const write=(name,v)=>writeFileSync(file(name),JSON.stringify(v)+'\n');

async function scan(){
  const res=await fetch('https://scanner.tradingview.com/america/scan',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(query),signal:AbortSignal.timeout(12000)
  });
  if(!res.ok) throw Error('Screener HTTP '+res.status);
  const feed=await res.json();
  if(feed.totalCount<3500||feed.totalCount!==feed.data?.length) throw Error('Incomplete US screener result');
  return feed;
}
async function main(){
  const exists=existsSync(file('latest'));
  const prev=exists?read('latest').report:null,history=exists?read('history'):[];
  const saved=existsSync(file('baseline'))?read('baseline'):[];
  const now=Date.now(),delay=untilSnapshot(now);
  if(mode==='seed'){
    // One-time launch, independent of the 08:56 feed. A supplied cache can
    // also be revalidated and summarized without fetching the charts again.
    const baseline=rollingArchive(sessionsThrough(reportDay(now)),saved);
    if(!saved.length){
      const feed=await scan();
      const universe=feed.data.filter(({d:[s,,,,,type,,,subtype,currency]})=>
        validTicker(s)&&currency==='USD'&&(type==='dr'||subtype==='common'));
      universe.sort((a,b)=>(b.d[2]||0)-(a.d[2]||0));
      await loadHistory(universe.map(({d})=>d[0]),baseline);
    }
    const stats=summary(baseline);
    console.log('Historical baseline',stats);
    if(stats.days!==maxSamples||stats.ready<500) throw Error('Incomplete historical coverage');
    write('baseline',baseline);
    write('history',history);
    write('latest',{...(exists?read('latest'):{report:null,previous:null}),baseline:stats});
    return;
  }
  if(mode==='check'||delay===null){
    if(mode==='schedule'&&tradingDay(marketDay(now))&&(!prev||marketDay(prev.at)<marketDay(now)))
      throw Error('Missed 08:56 ET. Preserving the prior group.');
    if(mode==='schedule') return;
    const sample=await scan();
    console.log('Source check:',sample.totalCount,'US listings. No out-of-window volumes saved.');
    const check=rollingArchive(sessionsThrough(reportDay(now)));
    await loadHistory(['AMD','NVDA'],check);
    console.log('Extended-hours source check:',summary(check));
    if(!exists){write('history',[]);write('latest',{report:null,previous:null});}
    return;
  }
  if(prev&&marketDay(prev.at)>=marketDay(now)) return;
  // GitHub schedules may queue for a long time. Wake early, but never
  // substitute a later reading or an entire premarket session for 08:56.
  if(delay>4*3600000) throw Error('Too early. Run after 04:56 ET.');
  console.log('Sampling at',new Date(now+delay).toISOString());
  await wait(delay);
  let rows,at;
  for(let retry=0;;retry++){
    try{
      const feed=await scan();at=Date.now();
      rows=listings(feed,at);
      const normal=history.slice(0,10).map(h=>Object.keys(h.volumes).length).sort((a,b)=>a-b);
      const median=normal[Math.floor(normal.length/2)]||0;
      if(rows.length<Math.max(500,median*.5)||rows.filter(r=>r.atr&&r.average).length<rows.length*.8)
        throw Error('Missing or stale premarket coverage');
      if(untilSnapshot(at)!==0) throw Error('Missed 08:56 sampling minute');
      break;
    }catch(e){
      if(retry>=3||untilSnapshot(Date.now()+5000)===null) throw e;
      console.warn(e.message);
      await wait(5000);
    }
  }
  // The TradingView snapshot is fixed. Fetch only the eligible names whose
  // native 08:56 coverage can still improve, preserving time for publication.
  const days=sessionsThrough(marketDay(at),maxSamples+1);
  const baseline=rollingArchive(days,saved);
  const prior=new Set(days.slice(1));
  const native=history.filter(h=>prior.has(marketDay(h.at)));
  const needed=rows.filter(r=>liquidRange(r)&&
    (native.length<maxSamples||native.some(h=>!h.volumes[r.symbol]))).map(r=>r.symbol);
  await loadHistory(needed,baseline,{deadline:at+115000,checkToday:true});
  const out=publish(rows,at,history,prev,baseline);
  const {active,compared,backfilled,missing,picks}=out.bundle.report;
  console.log({active,compared,backfilled,missing,matches:picks.length});
  const next=baseline.slice(0,maxSamples);
  out.bundle.baseline=summary(next);
  write('baseline',next);
  write('history',out.history);
  write('latest',out.bundle);
}
await main();
