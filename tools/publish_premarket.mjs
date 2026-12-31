import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import {setTimeout as wait} from 'node:timers/promises';
import {join} from 'node:path';
import {marketDay,tradingDay} from '../js/market.js';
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
  const now=Date.now(),delay=untilSnapshot(now);
  if(mode==='check'||delay===null){
    if(mode==='schedule'&&tradingDay(marketDay(now))&&(!prev||marketDay(prev.at)<marketDay(now)))
      throw Error('Missed 08:56 ET. Preserving the prior group.');
    if(mode==='schedule') return;
    const sample=await scan();
    console.log('Source check:',sample.totalCount,'US listings. No out-of-window volumes saved.');
    if(!exists){write('history',[]);write('latest',{report:null,previous:null});}
    return;
  }
  if(prev&&marketDay(prev.at)>=marketDay(now)) return;
  // GitHub schedules may queue for a long time. Wake early, but never
  // substitute a later reading or an entire premarket session for 08:56.
  if(delay>4*3600000) throw Error('Too early. Run after 04:56 ET.');
  console.log('Sampling at',new Date(now+delay).toISOString());
  await wait(delay);
  for(let retry=0;;retry++){
    try{
      const feed=await scan(),at=Date.now();
      const rows=listings(feed,at);
      const normal=history.slice(0,10).map(h=>Object.keys(h.volumes).length).sort((a,b)=>a-b);
      const median=normal[Math.floor(normal.length/2)]||0;
      if(rows.length<Math.max(500,median*.5)||rows.filter(r=>r.atr&&r.average).length<rows.length*.8)
        throw Error('Missing or stale premarket coverage');
      const out=publish(rows,at,history,prev);
      const {active,compared,missing,picks}=out.bundle.report;
      console.log({active,compared,missing,matches:picks.length});
      write('history',out.history);
      write('latest',out.bundle);
      return;
    }catch(e){
      if(retry>=3||untilSnapshot(Date.now()+5000)===null) throw e;
      console.warn(e.message);
      await wait(5000);
    }
  }
}
await main();
