import samples from './practice-samples.js';
import {tick,flatten,liquidation,totals,trailing,crossing} from './practice-engine.js';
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
  const [time,price,,,,,volume]=tape.bars[index];
  return {id:tape.id,price,at:time+59999,volume,volumeKey:time};
}

// Recompute the next crossing after every fill. A limit may add a stop
// inside the same leg, or a partial liquidation may change the next one.
function segment(b,q,from,to){
  const {id}=q,events=[],direction=Math.sign(to-from);
  let current=from;
  while(current!==to){
    let next=to;
    function include(x){
      if(x>0&&(x-current)*direction>0&&(next-x)*direction>0) next=x;
    }
    const p=b.positions[id];
    if(p){
      include(p.guard?.stop);
      include(p.guard?.take);
      include(trailing(p));
      if(p.qty*direction<0){
        const {value}=totals(b);
        if(b.maxTradeLoss>0) include(p.avg+(-b.maxTradeLoss-(p.realized??0))/p.qty);
        if(b.maxDayLoss>0) include(current+((b.dayBase??b.initial)-b.maxDayLoss-value)/p.qty);
        if(b.maxDrawdown>0) include(current+(b.peak*(1-b.maxDrawdown/100)-value)/p.qty);
        const call=liquidation(b,id);
        // Margin triggers strictly below maintenance, never at equality.
        if(call) include(call+direction*1e-8);
      }
    }
    for(const o of b.orders) if(o.id===id&&!o.activated&&o.kind!=='Market') include(crossing(b,o,q));
    events.push(...tick(b,{...q,price:next}));
    current=next;
  }
  return events;
}
function path(b,q,open,first,last,close){
  return [...segment(b,{...q,at:q.at+20000},open,first),
    ...segment(b,{...q,at:q.at+40000},first,last),
    ...segment(b,{...q,at:q.at+59999},last,close)];
}
// Replay only the working state for the alternate path, so a long ledger
// or price history is never cloned per candle.
function branch(b){
  return {...b,positions:structuredClone(b.positions),orders:structuredClone(b.orders),
    liquidity:structuredClone(b.liquidity),fills:[],curve:[],daily:[]};
}
function outcome(events){
  return JSON.stringify(events.map(e=>[e.reason,e.side,e.orderNum,e.qty,e.price,e.failed]));
}
export function advance(b,tape,index,count=1){
  const {id,bars}=tape, events=[];
  const end=Math.min(index+count,bars.length-1);
  for(let i=index+1;i<=end;i++){
    const [t,c,o,h,l,,volume]=bars[i],q={id,at:t,volume,volumeKey:t};
    // An opening gap always executes at the open, before any path choice.
    events.push(...tick(b,{...q,price:o}));
    const p=b.positions[id],intent=b.orders.find(order=>order.id===id);
    if(!p&&!intent) continue;
    const short=p?p.qty<0:intent.side==='short',favorable=b.replayPath==='favorable';
    let [first,last]=short!==favorable?[h,l]:[l,h];
    let ambiguous=false;
    if(h!==l&&(intent||p.guard||b.maxTradeLoss||b.maxDayLoss||b.maxDrawdown||short||b.leverage>1)){
      // OHLC does not reveal the order of extremes. Compare the two possible
      // routes by their equity at the close. Never inspect a future minute.
      const a=branch(b),other=branch(b);
      const route=path(a,q,o,first,last,c),reverse=path(other,q,o,last,first,c);
      ambiguous=outcome(route)!==outcome(reverse);
      if(ambiguous){
        b.ambiguousBars=(b.ambiguousBars??0)+1;
        if((totals(other).value-totals(a).value)*(favorable?1:-1)>0) [first,last]=[last,first];
      }
    }
    const fills=path(b,q,o,first,last,c);
    if(ambiguous) for(const f of fills) f.ambiguous=true;
    events.push(...fills);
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
