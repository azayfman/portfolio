// Recovery is exit-only. Minute candles cannot prove a trade through a resting
// entry, reconstruct the order queue or supply the historical exchange book.
import {accountsOf,extendedHours,isExtended,rollover,tradable} from './practice-account.js';
import {tick,trailing} from './practice-engine.js';
import {minuteBars,refineEdges} from './practice-feed.js';
import {segment} from './practice-replay.js';

const MIN=60000;
const minute=t=>Math.floor(t/MIN)*MIN;
export async function missedBars(state,until,signal,chartKey){
  const from=state.lastActiveTime,rows=[],missing=new Set(),markets=new Map();
  if(!Number.isSafeInteger(from)||from<=0||from>=until) return {rows,missing:[]};
  for(const {live:{book:b}} of accountsOf(state)){
    for(const id of Object.keys(b.positions)) markets.set(id,extendedHours(b)||markets.get(id)||false);
  }
  for(const id of Object.keys(state.artificial?.book.positions??{})){
    if(!markets.has(id)) markets.set(id,false);
  }
  const queue=[...markets];
  async function fetchNext(){
    while(queue.length&&!signal.aborted){
      const [id,extended]=queue.shift(),stock=id.startsWith('stock:');
      const span=(stock?4800:290)*MIN;
      // Include both boundary minutes. Preserve actual gaps, including
      // symbols without a provider key, for the recovery notice.
      const end=minute(until-1)+MIN;
      for(let start=minute(from);start<end&&!signal.aborted;start+=span){
        const stop=Math.min(start+span,end);
        try{
          let bars=await minuteBars(id,{chartKey,signal,extended,window:[start,stop]});
          if(!stock&&stop===end&&!signal.aborted){
            // Keep valid candles if the optional recent-trades endpoint fails.
            try{bars=await refineEdges(id,Math.max(from,start),until,bars,signal);}catch{}
          }
          const times=new Set();
          for(const bar of bars){
            if(!tradable(id,bar[0],extended)) continue;
            times.add(bar[0]);
            rows.push({id,bar});
          }
          for(let t=start;t<stop;t+=MIN) if(!times.has(t)&&tradable(id,t,extended)){
            missing.add(id);break;
          }
        }catch{
          missing.add(id);
          break;
        }
      }
    }
  }
  await Promise.all([fetchNext(),fetchNext()]);
  rows.sort((a,b)=>a.bar[0]-b.bar[0]||a.id.localeCompare(b.id));
  return {rows,missing:[...missing]};
}

// Process each minute across all held symbols before advancing time. Follow
// adverse extremes first, recomputing crossings after partial exits. A gap
// through a stop uses the open. Defer a favorable opening gap in a tie.
export function recover(book,rows,from,until){
  const events=[];
  for(let i=0;i<rows.length;){
    const time=rows[i].bar[0],paths=[];
    const start=Math.max(time,from+1),end=Math.min(time+MIN-1,until);
    while(i<rows.length&&rows[i].bar[0]===time){
      const {id,bar:[,close,open,high,low]}=rows[i++],p=book.positions[id];
      if(start>end||!p||p.asOf>end||!tradable(id,time,extendedHours(book))) continue;
      const d=Math.sign(p.qty),adverse=d>0?low:high,favorable=d>0?high:low;
      const touched=x=>x>0&&(x-adverse)*d>=0;
      const tie=touched(p.guard?.stop)||touched(trailing(p))||book.orders.some(o=>o.id===id&&
        o.kind==='Stop'&&o.side===(d>0?'sell':'cover')&&touched(o.target));
      // At the first boundary the candle's open may precede suspension.
      const origin=time<from?p.mark:open;
      const q={id,historical:true,extended:isExtended(id,time)};
      paths.push({q,tie,points:[origin,adverse,favorable,close]});
    }
    if(!paths.length) continue;
    rollover(book,start);
    for(let phase=0;phase<4;phase++){
      const at=start+Math.floor((end-start)*phase/3);
      for(const {q,tie,points} of paths){
        if(!book.positions[q.id]) continue;
        const price=points[phase],print={...q,at,deferTake:tie&&phase<2};
        if(!phase||price===points[phase-1]) events.push(...tick(book,{...print,price}));
        else events.push(...segment(book,print,points[phase-1],price));
      }
    }
    if(!Object.keys(book.positions).length) break;
  }
  return events;
}

// A request may resolve after the final exit or a visibility transition.
// Never leave such a sentinel held or spin on permission / low-battery denial.
export function screenLock(api){
  let held,waiting=false,wanted=false,next=0;
  function release(lock){try{lock.release().catch(()=>{});}catch{}}
  return function update(open){
    wanted=open;
    if(!open){
      next=0;
      if(held){release(held);held=null;}
      return;
    }
    if(!api||held||waiting||Date.now()<next) return;
    waiting=true;
    next=Date.now()+30000;
    Promise.resolve().then(()=>api.request('screen')).then(lock=>{
      if(!wanted||lock.released){release(lock);return;}
      held=lock;
      lock.addEventListener('release',()=>{if(held===lock) held=null;},{once:true});
    }).catch(()=>{}).finally(()=>{waiting=false;});
  };
}
