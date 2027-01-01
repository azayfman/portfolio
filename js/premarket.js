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
// The liquidity screen always uses the 08:56 snapshot. When historical
// bars are needed, both sides of RVOL instead end at 08:30 on Robinhood.
export const relative=r=>(r.rvolVolume??r.volume)*r.samples/r.total;
export const qualifies=r=>liquidRange(r)&&r.samples>=minSamples&&r.total>0&&relative(r)>2;

// Reject partial downloads and invalid cached groups. A valid zero-match day
// still replaces the previous list. Rows without enough history stay separate.
export function validReport(r){
  const count=n=>Number.isSafeInteger(n)&&n>=0;
  if(![1,2].includes(r?.version)||!snapshotTime(r.at)||!count(r.active)||!r.active||
    !count(r.days)||r.days>maxSamples||!count(r.compared)||r.compared>r.active||
    !count(r.missing)||!Array.isArray(r.picks)||!Array.isArray(r.pending)||
    r.picks.length>r.compared||r.pending.length>r.missing||r.missing+r.compared>r.active||
    (r.days<minSamples&&r.compared)) return false;
  if(r.version===2&&(!count(r.backfilled)||r.backfilled>r.compared||
    !count(r.nativeDays)||r.nativeDays>r.days)) return false;
  const symbols=new Set();
  let fromBars=0;
  function valid(row,pass){
    if(!validTicker(row?.symbol)||symbols.has(row.symbol)||!liquidRange(row)||
      !count(row.samples)||row.samples>r.days||!count(row.total)||
      row.total<row.samples||(!row.samples&&row.total)) return false;
    if(row.rvolVolume!==undefined||row.rvolSource!==undefined){
      if(r.version!==2||row.rvolSource!=='Robinhood'||!count(row.rvolVolume)||!row.rvolVolume) return false;
      if(pass) fromBars++;
    }else if(r.version===2&&row.samples>r.nativeDays) return false;
    symbols.add(row.symbol);
    return pass?qualifies(row):row.samples<minSamples;
  }
  return r.picks.every(row=>valid(row,true))&&r.pending.every(row=>valid(row,false))&&
    (r.version===1||fromBars<=r.backfilled&&r.picks.length-fromBars<=r.compared-r.backfilled);
}
export function latestReport(saved,bundle,now){
  const end=reportDay(now);
  let latest=null;
  for(const r of [saved,bundle?.previous,bundle?.report]){
    if(validReport(r)&&marketDay(r.at)<=end&&(!latest||r.at>latest.at)) latest=r;
  }
  return latest;
}

export function validBaseline(b,now){
  const count=n=>Number.isSafeInteger(n)&&n>=0;
  return !!b&&count(b.days)&&b.days>=minSamples&&b.days<=maxSamples&&
    count(b.symbols)&&count(b.ready)&&b.ready>0&&b.ready<=b.symbols&&
    count(b.full)&&b.full<=b.ready&&(b.days===maxSamples||b.full===0)&&
    count(b.from)&&count(b.through)&&b.from<b.through&&b.through<=reportDay(now)&&
    b.through-b.from<=45*86400000&&reportDay(now)-b.through<=7*86400000&&
    tradingDay(b.from)&&tradingDay(b.through);
}
