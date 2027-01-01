// Aggregate public extended-hours bars, never prices or account data.
// Month charts use half hours. At 08:56 the 08:30–09:00 bar is still open.
import {setTimeout as wait} from 'node:timers/promises';
import {marketDay,newYork,tradingDay} from '../js/market.js';
import {validTicker,minSamples,maxSamples} from '../js/premarket.js';

const dayMs=86400000,step=1800000;
export function sessionsThrough(day,count=maxSamples){
  const days=[];
  if(!Number.isSafeInteger(day)||day%dayMs||day<dayMs*60||day>4e12) throw Error('Invalid market date');
  for(;days.length<count;day-=dayMs) if(tradingDay(day)) days.push(day);
  return days;
}

// A day must include all nine half hours from 04:00 through 08:29 ET.
// Empty price carry-forwards can contribute zero, never estimated shares.
// The publisher excludes all-zero days from a stock's comparison sample.
export function morningVolumes(series,days){
  const totals=new Map();
  if(series?.bounds!=='extended'||series.interval!=='30minute'||!Array.isArray(series.historicals)) return totals;
  const groups=new Map();
  for(const bar of series.historicals){
    if(bar?.session!=='pre'||typeof bar.begins_at!=='string'||!bar.begins_at.endsWith('Z')) continue;
    const at=Date.parse(bar.begins_at);
    if(!Number.isFinite(at)||at%step!==0) continue;
    const day=marketDay(at);
    if(!days.has(day)) continue;
    const minute=newYork(at).minutes;
    if(minute<240||minute>=510) continue;
    const g=groups.get(day)??{sum:0,seen:new Set()};
    const v=bar.volume;
    if(g.seen.has(minute)||!Number.isSafeInteger(v)||v<0||
       !(bar.interpolated===false||bar.interpolated===true&&v===0)) g.invalid=true;
    g.seen.add(minute);g.sum+=v;
    groups.set(day,g);
  }
  for(const [day,g] of groups){
    if(!g.invalid&&g.seen.size===9&&Number.isSafeInteger(g.sum)&&g.sum>0) totals.set(day,g.sum);
  }
  return totals;
}

export function rollingArchive(days,prior=[]){
  const byDate=new Map(days.map(day=>[day,{}]));
  for(const entry of prior){
    if(!byDate.has(entry?.day)) continue;
    const volumes=byDate.get(entry.day);
    for(const [s,v] of Object.entries(entry.volumes??{})){
      if(validTicker(s)&&Number.isSafeInteger(v)&&v>0) volumes[s]=v;
    }
  }
  return [...byDate].map(([day,volumes])=>({day,volumes}));
}

export function summary(history){
  const dates=history.filter(h=>Object.keys(h.volumes).length),counts=new Map();
  for(const h of dates) for(const s of Object.keys(h.volumes)) counts.set(s,(counts.get(s)||0)+1);
  const samples=[...counts.values()];
  return {days:dates.length,from:dates.at(-1)?.day,through:dates[0]?.day,
    symbols:samples.length,ready:samples.filter(n=>n>=minSamples).length,
    full:samples.filter(n=>n===maxSamples).length};
}

export async function loadHistory(symbols,archive,{deadline=Infinity,request=fetch,pace=650,span='month',checkToday=false}={}){
  const byDate=new Map(archive.map(h=>[h.day,h.volumes]));
  const needed=[...new Set(symbols.filter(validTicker))];
  const missing=[],today=archive[0]?.day;
  let read=0,failures=0,stopped=false;
  for(let i=0;i<needed.length;i+=40){
    if(i&&pace) await wait(pace);
    const timeout=Math.min(15000,deadline-Date.now());
    if(timeout<1000) break;
    const batch=needed.slice(i,i+40);
    const url='https://api.robinhood.com/marketdata/historicals/?symbols='+batch.join(',')+
      '&span='+span+'&interval=30minute&bounds=extended';
    try{
      const res=await request(url,{signal:AbortSignal.timeout(timeout),credentials:'omit'});
      if(!res.ok){
        if([401,403,429].includes(res.status)){console.warn('History unavailable, HTTP',res.status);stopped=true;break;}
        throw Error('HTTP '+res.status);
      }
      const {results}=await res.json();
      if(!Array.isArray(results)||results.length!==batch.length) throw Error('Incomplete history batch');
      const seen=new Set();
      for(const series of results){
        const symbol=series?.symbol;
        if(!batch.includes(symbol)||seen.has(symbol)) continue;
        seen.add(symbol);
        const totals=morningVolumes(series,byDate);
        for(const [day,volume] of totals) byDate.get(day)[symbol]=volume;
        // Some chart views can lag today's session. Check the day view at
        // exactly the same granularity before discarding a usable history.
        if(checkToday&&totals.size>=minSamples&&!totals.has(today)) missing.push(symbol);
      }
      read+=batch.length;failures=0;
    }catch(e){
      console.warn('Skipped history batch:',e.message);
      if(++failures>=3){stopped=true;break;}
    }
  }
  console.log('Robinhood chart coverage requested for',needed.length,'stocks, received',read,'responses');
  if(!stopped&&missing.length&&Date.now()+pace+1000<deadline){
    if(pace) await wait(pace);
    await loadHistory(missing,[archive[0]],{deadline,request,pace,span:'day'});
  }
  return archive;
}
