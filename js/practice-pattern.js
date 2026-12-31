// The guide evaluates the latest completed interval, regardless of zoom or
// crosshair location. Only observed, consecutive candles can support a call.
import {validBar} from './bars.js';
import {combineMinutes} from './practice-replay.js';
import {states} from './strategies.js';

const minimum=21;
const side=n=>n>0?'bullish':n<0?'bearish':'neutral';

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
  const mean=n=>bars.slice(-n).reduce((total,row)=>total+row[1],0)/n;
  const fast=mean(5),slow=mean(20),close=bars.at(-1)[1];
  const trend=close>fast&&fast>slow?1:close<fast&&fast<slow?-1:0;
  // Use the same RSI, Donchian, rate-of-change and candle definitions as
  // Minute signals. A contrary engulfing candle vetoes the direction.
  const indicators=states(bars).at(-1);
  const rsi=indicators[4],breakout=indicators[7],change=indicators[8],engulf=indicators[12];
  const direction=trend&&trend===rsi&&(trend===breakout||trend===change)&&engulf!==-trend?trend:0;
  const name=direction>0?(breakout?'Bullish breakout':'Uptrend'):
    direction<0?(breakout?'Bearish breakdown':'Downtrend'):
    trend&&engulf===-trend?'Opposing engulfing candle':!trend&&!rsi&&!change?'Sideways':'Mixed signals';
  return {count,minimum,end,direction,name,fast,slow,close,rsi,breakout,change,engulf};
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
  if(s.direction==null) return 'Each interval needs complete price data. A gap restarts the count.';
  return [
    'Close '+price(s.close)+' · 5-bar average '+price(s.fast)+' · 20-bar average '+price(s.slow),
    'RSI (14) '+side(s.rsi)+' · 10-bar momentum '+side(s.change),
    s.breakout?'The close broke '+(s.breakout>0?'above':'below')+' the prior 20 closing prices.':'',
    s.engulf?'The last candle formed a '+side(s.engulf)+' engulfing pattern.':''
  ].filter(Boolean).join('\n');
}
