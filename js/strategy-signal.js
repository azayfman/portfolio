import {minimum} from './strategies.js';

// Screening defaults, not fitted forecasts. Flat outcomes stay in the denominator.
export const threshold=55, advantage=5;
export function classify(rows,k,value){
  if(!value || !rows?.[0]?.[3]) return null;
  const base=rows[0], eligible=(k?[rows[k]]:rows.slice(1)).filter(r=>r[0] && r[3]>=minimum);
  if(!eligible.length) return null;
  const votes=eligible.reduce((sum,r)=>sum+r[0],0);
  const direction=Math.sign(votes);
  const rate=direction>0?value.up:value.down;
  const usual=base[direction>0?1:2]/base[3];
  const clears=rate*100+1e-10>=threshold && (rate-usual)*100+1e-10>=advantage;
  const label=direction && clears?(direction>0?'Buy':'Sell'):'Hold';
  return {label,direction,rate,usual,bulls:(eligible.length+votes)/2,bears:(eligible.length-votes)/2};
}
