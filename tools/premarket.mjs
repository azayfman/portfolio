import {sessionsThrough} from './premarket-history.mjs';
import {marketDay,newYork,tradingDay} from '../js/market.js';
import {snapshotMinute,snapshotTime,validTicker,liquidRange,relative,qualifies,minSamples,maxSamples,validReport} from '../js/premarket.js';

export const columns='name premarket_volume average_volume_10d_calc ATR close type premarket_time exchange subtype currency time'.split(' ');
export const query={
  filter:[{left:'type',operation:'in_range',right:['stock','dr']},
    {left:'exchange',operation:'in_range',right:['NASDAQ','NYSE','AMEX']}],
  columns,range:[0,20000]
};
export function untilSnapshot(now){
  if(!tradingDay(marketDay(now))) return null;
  const ms=(snapshotMinute-newYork(now).minutes)*60000-now%60000;
  return ms<=-60000?null:Math.max(0,ms);
}
const positive=n=>Number.isFinite(n)&&n>0;
export function listings(feed,at){
  if(!Array.isArray(feed?.data)||feed.totalCount!==feed.data.length) throw Error('Incomplete listing feed');
  const stocks=new Map(),date=marketDay(at);
  let prior=date-86400000;
  while(!tradingDay(prior)) prior-=86400000;
  for(const {d} of feed.data){
    const [symbol,volume,average,range,close,type,session,exchange,subtype,currency,time]=d;
    if(!validTicker(symbol)||!['NYSE','NASDAQ','AMEX'].includes(exchange)||currency!=='USD'||
      !(type==='stock'&&subtype==='common'||type==='dr')||
      !Number.isSafeInteger(volume)||volume<=0||!positive(session)||marketDay(session*1000)!==date||
      session*1000>at||!positive(time)||marketDay(time*1000)!==prior||!positive(close)) continue;
    if(stocks.has(symbol)) throw Error('Ambiguous ticker '+symbol);
    stocks.set(symbol,{symbol,volume,average:positive(average)?average:null,atr:positive(range)?range/close*100:null});
  }
  return [...stocks.values()];
}

export function publish(rows,at,history=[],previous=null,archive=[]){
  if(!snapshotTime(at)) throw Error('Outside the premarket sampling minute');
  if(!Array.isArray(history)||history.length>maxSamples||history.some((h,i)=>!snapshotTime(h.at)||
    marketDay(h.at)>=marketDay(i?history[i-1].at:at)||!h.volumes||Array.isArray(h.volumes)||
    !Object.keys(h.volumes).length||Object.entries(h.volumes).some(([s,n])=>!validTicker(s)||!Number.isSafeInteger(n)||n<=0)))
    throw Error('Invalid or duplicate volume history');
  if(history.length?(!validReport(previous)||history[0].at!==previous.at):previous!==null)
    throw Error('Volume history and report disagree');
  const [today,...prior]=sessionsThrough(marketDay(at),maxSamples+1);
  const recent=history.filter(h=>prior.includes(marketDay(h.at)));
  const morning=new Map(archive.map(h=>[h.day,h.volumes]));
  const backfill=prior.map(day=>morning.get(day)).filter(v=>v&&Object.keys(v).length);
  const current=morning.get(today);
  const report={version:1,at,active:rows.length,days:recent.length,compared:0,missing:0,picks:[],pending:[]};
  if(current&&backfill.length) Object.assign(report,{version:2,days:Math.max(recent.length,backfill.length),
    nativeDays:recent.length,backfilled:0});
  const volumes={};
  for(const row of rows){
    const s=row.symbol;
    volumes[s]=row.volume;
    if(!liquidRange(row)) continue;
    // An absent reading is unknown, never zero. Compare like-for-like
    // cumulative premarket shares only, leaving today's shares out of the mean.
    const native=recent.map(h=>h.volumes[s]).filter(positive);
    const historical=positive(current?.[s])?backfill.map(v=>v[s]).filter(positive):[];
    // Select by coverage before measuring the ratio. Prefer the more recent
    // 08:56 cutoff on ties. Never combine share counts from different feeds.
    const useBars=historical.length>native.length;
    const observed=useBars?historical:native;
    const item={...row,samples:observed.length,total:observed.reduce((a,b)=>a+b,0)};
    if(useBars) Object.assign(item,{rvolSource:'Robinhood',rvolVolume:current[s]});
    if(item.samples<minSamples){report.missing++;report.pending.push(item);continue;}
    if(useBars) report.backfilled++;
    report.compared++;
    if(qualifies(item)) report.picks.push(item);
  }
  report.picks.sort((a,b)=>relative(b)-relative(a)||b.volume-a.volume||a.symbol.localeCompare(b.symbol));
  report.pending.sort((a,b)=>b.volume-a.volume);
  report.pending=report.pending.slice(0,10);
  if(!validReport(report)) throw Error('Failed report validation');
  return {bundle:{report,previous},history:[{at,volumes},...recent].slice(0,maxSamples)};
}
