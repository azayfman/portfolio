// The historical sample pack is needed only by users who open Replay.
import samples from './practice-samples.js';

export const library=Object.keys(samples);
export function bundled(key){
  const [symbol,date]=key.split(' ');
  const start=Date.parse(date+'T09:30:00-05:00'); // the four November sample sessions use EST
  const bars=samples[key].map(([c,o,h,l,v],i)=>{
    const t=start+i*60000;
    return [t,c/100,(c+o)/100,(c+h)/100,(c+l)/100,t,v];
  });
  return {id:'stock:'+symbol,key,date,bars,source:'Marilux'};
}
