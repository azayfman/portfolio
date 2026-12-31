// The guide evaluates the latest completed interval, regardless of zoom or
// crosshair location. Only observed, consecutive candles can support a call.
import {validBar} from './bars.js';
import {combineMinutes} from './practice-replay.js';
import {fillFee,priceFor} from './practice-engine.js';

const minimum=21;
const side=n=>n>0?'Bullish':n<0?'Bearish':'Neutral';

export function patternSnapshot(raw,seconds,until){
  const step=seconds*1000,base=seconds<60?5000:60000;
  const end=Math.floor(until/step)*step;
  let right=raw.length;
  while(right&&raw[right-1][0]>=end) right--;
  let left=right;
  // Ignore incomplete groups and never join prices from across a session
  // gap, a paused feed, or a period with no reported trades.
  while(left&&right-left<100*step/base){
    const bar=raw[left-1];
    if(bar[0]!==end-(right-left+1)*base||!validBar(bar)) break;
    left--;
  }
  const count=Math.floor((right-left)*base/step);
  if(count<minimum) return {count,minimum,end};
  const slice=raw.slice(right-count*step/base,right);
  const bars=step===base?slice:combineMinutes(slice,seconds/60);
  return {count,minimum,end,...setupAt(bars,bars.length-1)};
}

// Use the same trailing window at every historical close as at the live
// edge. Evaluate just the five guide inputs instead of all 15 strategy
// series per candidate. Tests check parity with the full Minute signals.
function setupAt(bars,i){
  const start=Math.max(0,i-99),close=bars[i][1];
  let gain=0,loss=0,fast=0,slow=0,high=-Infinity,low=Infinity;
  for(let j=start+1;j<=i;j++){
    const diff=bars[j][1]-bars[j-1][1];
    gain=(j-start<=14?gain:gain*13/14)+Math.max(diff,0);
    loss=(j-start<=14?loss:loss*13/14)+Math.max(-diff,0);
  }
  for(let j=i-19;j<=i;j++){
    slow+=bars[j][1];
    if(j>i-5) fast+=bars[j][1];
    high=Math.max(high,bars[j-1][1]);low=Math.min(low,bars[j-1][1]);
  }
  fast/=5;slow/=20;
  const trend=close>fast&&fast>slow?1:close<fast&&fast<slow?-1:0;
  const strength=gain+loss?100*gain/(gain+loss):50;
  const rsi=strength>55?1:strength<45?-1:0;
  const breakout=close>high?1:close<low?-1:0,change=Math.sign(close-bars[i-10][1]);
  const open=bars[i][2],[,prev,prior]=bars[i-1];
  const engulf=prior>prev&&open<=prev&&close>=prior?1:prior<prev&&open>=prev&&close<=prior?-1:0;
  const key=[trend,rsi,breakout,change,engulf].join('/');
  const direction=trend&&trend===rsi&&(trend===breakout||trend===change)&&engulf!==-trend?trend:0;
  const name=direction>0?(breakout?'Bullish breakout':'Uptrend'):
    direction<0?(breakout?'Bearish breakdown':'Downtrend'):
    trend&&engulf===-trend?'Opposing engulfing candle':!trend&&!rsi&&!change?'Sideways':'Mixed signals';
  return {key,direction,name,fast,slow,close,rsi,breakout,change,engulf};
}

// Translate a pattern into an action for this book. Sell closes a long and
// Buy covers a short. The guide never suggests opening a short by accident.
export function patternCall(snapshot,{qty=0,blocked='',canBuy=true}={}){
  const wait=reason=>({action:'Wait',reason});
  if(blocked) return wait(blocked);
  const {count,minimum,direction,name}=snapshot;
  if(count<minimum) return wait(count+' of '+minimum+' consecutive candles closed');
  if(qty<0) return direction>0?{action:'Buy',reason:name+' · Cover the short'}:
    {action:'Hold',reason:name+' · Keep the short'};
  if(qty>0) return direction<0?{action:'Sell',reason:name+' · Exit the long'}:
    {action:'Hold',reason:name+' · Keep the long'};
  if(direction<0) return wait(name+' · Avoid a long entry');
  if(!direction) return wait(name+' · No clear entry');
  return canBuy?{action:'Buy',reason:name+' · Long entry'}:wait('No available buying power');
}

export function patternEvidence(s,price){
  if(s.direction==null) return [];
  return [
    ['Close',price(s.close)],['5-bar average',price(s.fast)],['20-bar average',price(s.slow)],
    ['RSI (14)',side(s.rsi)+(s.rsi>0?' · above 55':s.rsi<0?' · below 45':' · 45–55')],
    ['10-bar momentum',side(s.change)],
    ['20-bar channel',s.breakout>0?'Breakout':s.breakout<0?'Breakdown':'Inside range'],
    ['Engulfing candle',s.engulf?side(s.engulf):'None']
  ];
}

// Group from the native cadence. A missing five-second print or minute
// cannot be replaced by an interpolated bar, even inside a larger bucket.
function completedRuns(raw,seconds,end){
  const step=seconds*1000,base=seconds<60?5000:60000,runs=[];
  let block=[],last;
  function flush(){
    const full=block.length-block.length%(step/base);
    if(full>=minimum){
      const points=block.slice(0,full);
      runs.push(step===base?points:combineMinutes(points,seconds/60));
    }
    block=[];
  }
  for(const bar of raw){
    const at=bar[0];
    if(at>=end) break;
    if(at!==last+base||!validBar(bar)){
      flush();
      if(!validBar(bar)) continue;
    }
    if(block.length||at%step===0) block.push(bar);
    last=at;
  }
  flush();
  return runs;
}

// A match has the exact same trend ordering, RSI band, 20-bar channel,
// ten-bar direction and engulfing side. Only the outcome window is forward.
// Enter at the next open and exit at the Nth close, never across a gap.
export function patternMatches(raw,seconds,snapshot,horizon){
  const matches=[];
  let candles=0;
  if(!snapshot.key||!Number.isInteger(horizon)||horizon<1) return {matches,candles};
  for(const bars of completedRuns(raw,seconds,snapshot.end)){
    candles+=bars.length;
    for(let i=minimum-1;i+horizon<bars.length;){
      if(setupAt(bars,i).key!==snapshot.key){i++;continue;}
      matches.push([bars[i+1],bars[i+horizon]]);
      i+=horizon;
    }
  }
  return {matches,candles};
}

// Historical depth is unavailable. Use the engine's historical market
// model on both legs, including size impact when the candle has volume.
function roundTrip(book,entry,exit,qty,direction){
  const buy=direction>0;
  const open=priceFor(book,buy?'buy':'short',entry[2],{volume:entry[6]},qty);
  const close=priceFor(book,buy?'sell':'cover',exit[1],{volume:exit[6]},qty);
  const fees=fillFee(book,'Market',open*qty)+fillFee(book,'Market',close*qty);
  const net=Math.round((direction*(close-open)*qty-fees)*1e8)/1e8;
  return net/(qty*entry[2]);
}

export function patternResults(sample,snapshot,book,{qty=0,dollars=1000,whole=false}={}){
  // A bearish call tests the downside even when the account is flat.
  // For a mixed pattern, Hold tests the held side. Flat Wait tests whether
  // both directions would have failed to earn a positive net return.
  const direction=snapshot.direction||Math.sign(qty);
  let wins=0,total=0,sum=0,first,last;
  for(const [entry,exit] of sample.matches){
    const units=Math.floor(dollars/entry[2]*(whole?1:1e8))/(whole?1:1e8);
    if(!(units>0&&Number.isFinite(units))) continue;
    const net=direction?roundTrip(book,entry,exit,units,direction):
      Math.max(roundTrip(book,entry,exit,units,1),roundTrip(book,entry,exit,units,-1));
    if(!Number.isFinite(net)) continue;
    first??=entry[0];last=exit[0];
    if(direction?net>0:net<=0) wins++;
    total++;sum+=net;
  }
  return {direction,wins,total,rate:total?wins/total:null,average:direction&&total?sum/total:null,first,last};
}
