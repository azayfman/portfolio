import samples from './practice-samples.js';
import {tick,flatten} from './practice-engine.js';
import {validBar} from './bars.js';
import {newYork} from './market.js';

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
export function validateTape(tape){
  const bars=tape.bars;
  if(!Array.isArray(bars)||bars.length<31||bars.length>1440||
    bars.some((bar,i)=>!validBar(bar)||(i && bar[0]-bars[i-1][0]!==60000))) throw Error('Need a complete session of consecutive one-minute bars.');
  return tape;
}
export function replayQuote(tape,index){
  const [time,price]=tape.bars[index];
  return {id:tape.id,price,at:time+59999};
}
// The open is a gap. Inside a candle, process crossings in path order at
// the trigger rather than granting every limit order the best wick price.
function segment(b,id,from,to,at){
  const path=[to],p=b.positions[id],g=p?.guard;
  if(g){
    if(g.take) path.push(g.take);
    if(g.stop) path.push(g.stop);
    if(g.trail) path.push(g.best*(1-Math.sign(p.qty)*g.trail/100));
  }
  for(const o of b.orders) if(o.id===id){
    const dir=o.side==='buy'||o.side==='cover'?1:-1;
    const crossing=o.kind==='Limit'?o.target/(1+dir*(b.spread/2+b.slip)/10000):o.target;
    path.push(crossing);
    // A resting order may open AND hit its protection on the same leg.
    if(o.bracket){
      const {take,stop,trail}=o.bracket;
      if(take) path.push(take);
      if(stop) path.push(stop);
      if(trail) path.push(crossing*(1-dir*trail/100));
    }
  }
  const steps=[...new Set(path.filter(x=>x>=Math.min(from,to)&&x<=Math.max(from,to)))];
  steps.sort((a,b)=>Math.sign(to-from)*(a-b));
  return steps.flatMap(price=>tick(b,{id,price,at}));
}
export function advance(b,tape,index,count=1){
  const {id,bars}=tape, events=[];
  const end=Math.min(index+count,bars.length-1);
  for(let i=index+1;i<=end;i++){
    const [t,c,o,h,l]=bars[i];
    const short=b.positions[id]?.qty<0;
    const [first,last]=short?[h,l]:[l,h];
    events.push(...tick(b,{id,at:t,price:o}),...segment(b,id,o,first,t+20000),
      ...segment(b,id,first,last,t+40000),...segment(b,id,last,c,t+59999));
  }
  if(end===bars.length-1){
    const f=flatten(b,id,replayQuote(tape,end),'Session close');
    if(f) events.push(f);
  }
  return {end,events};
}
export function combineMinutes(bars,minutes){
  if(minutes===1) return bars;
  const out=[],step=minutes*60000;
  for(const [time,close,open,high,low,,volume] of bars){
    const t=Math.floor(time/step)*step,last=out.at(-1);
    if(last?.[0]!==t) out.push([t,close,open,high,low,t,volume??0]);
    else{
      last[1]=close;
      last[3]=Math.max(last[3],high);last[4]=Math.min(last[4],low);
      last[6]+=volume??0;
    }
  }
  return out;
}
export function summary(fills){
  const exits=fills.filter(f=>f.profit!=null), wins=exits.filter(f=>f.profit>0), losses=exits.filter(f=>f.profit<0);
  const sum=rows=>rows.reduce((v,r)=>v+r.profit,0);
  const average=rows=>rows.length?sum(rows)/rows.length:null;
  function groups(key){
    const map=new Map();
    for(const f of exits){
      const k=key(f);
      if(!map.has(k)) map.set(k,[]);
      map.get(k).push(f);
    }
    return Array.from(map,([title,rows])=>({title,n:rows.length,profit:sum(rows),wins:rows.filter(f=>f.profit>0).length})).sort((a,b)=>b.profit-a.profit);
  }
  return {count:exits.length,wins:wins.length,avgWin:average(wins),avgLoss:average(losses),
    factor:losses.length?sum(wins)/-sum(losses):null,
    cost:fills.reduce((a,f)=>a+f.cost,0),duration:exits.length?exits.reduce((t,f)=>t+f.at-f.since,0)/exits.length:null,
    byTag:groups(f=>f.tag),byHour:groups(f=>Math.floor(newYork(f.since).minutes/60)+':00 ET')};
}
export function review(fills,bars){
  const close=bars.at(-1)[1];
  return fills.filter(f=>f.profit!=null).map(f=>{
    const dir=f.side==='sell'?1:-1;
    const after=bars.filter(bar=>bar[0]>f.at);
    const best=after.reduce((v,bar)=>Math.max(v,dir*((dir>0?bar[3]:bar[4])-f.reference)*f.qty),0);
    const later=dir*(close-f.reference)*f.qty;
    return {f,best,later};
  });
}
