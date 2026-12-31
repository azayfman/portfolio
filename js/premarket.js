// The publisher and the client use the same ET clock and qualification rules.
import {marketDay,newYork,tradingDay} from './market.js';

export const snapshotMinute=8*60+56,releaseMinute=9*60,minSamples=3,maxSamples=20;
export const validTicker=s=>typeof s==='string'&&/^[A-Z][A-Z0-9.-]{0,14}$/.test(s);
export const snapshotTime=at=>Number.isSafeInteger(at)&&at>0&&at<4e12&&
  newYork(at).minutes===snapshotMinute&&tradingDay(marketDay(at));
export function reportDay(now){
  let day=marketDay(now);
  if(newYork(now).minutes<releaseMinute) day-=86400000;
  while(!tradingDay(day)) day-=86400000;
  return day;
}
export const liquidRange=r=>Number.isSafeInteger(r.volume)&&r.volume>0&&
  (r.average===null||Number.isFinite(r.average)&&r.average>=0)&&
  (r.volume>=500000||r.average>=5000000)&&Number.isFinite(r.atr)&&r.atr>=2;
export const relative=r=>r.volume*r.samples/r.total;
export const qualifies=r=>liquidRange(r)&&r.samples>=minSamples&&r.total>0&&relative(r)>2;

// Reject partial downloads and invalid cached groups. A valid zero-match day
// still replaces the previous list. Rows without enough history stay separate.
export function validReport(r){
  const count=n=>Number.isSafeInteger(n)&&n>=0;
  if(r?.version!==1||!snapshotTime(r.at)||!count(r.active)||!r.active||
    !count(r.days)||r.days>maxSamples||!count(r.compared)||r.compared>r.active||
    !count(r.missing)||!Array.isArray(r.picks)||!Array.isArray(r.pending)||
    r.picks.length>r.compared||r.pending.length>r.missing||r.missing+r.compared>r.active||
    (r.days<minSamples&&r.compared)) return false;
  const symbols=new Set();
  function valid(row,pass){
    if(!validTicker(row?.symbol)||symbols.has(row.symbol)||!liquidRange(row)||
      !count(row.samples)||row.samples>r.days||!count(row.total)||
      row.total<row.samples||(!row.samples&&row.total)) return false;
    symbols.add(row.symbol);
    return pass?qualifies(row):row.samples<minSamples;
  }
  return r.picks.every(row=>valid(row,true))&&r.pending.every(row=>valid(row,false));
}
export function latestReport(saved,bundle,now){
  const end=reportDay(now);
  let latest=null;
  for(const r of [saved,bundle?.previous,bundle?.report]){
    if(validReport(r)&&marketDay(r.at)<=end&&(!latest||r.at>latest.at)) latest=r;
  }
  return latest;
}
