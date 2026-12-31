import {newBook,totals,overnight,tick,flatten,fresh} from './practice-engine.js';
import {marketDay,tradingDay,closeOf,stockSession} from './market.js';
const DAY=86400000;
export const exercise={
  'Standard':'Positions can stay open overnight.',
  'Day trading':'Finish profitable and flat. Live exits start in the final minute of each session. Missing a close fails the challenge.',
  'Momentum':'Log three profitable exits tagged Momentum.',
  'Breakout':'Log three profitable exits tagged Breakout.',
  'Buy the rumor':'Log a profitable rumor trade and compare it with a trade tagged News.',
  'Scalp':'Record three profitable exits after holding for five minutes or less.',
  'Risk control':'Complete five exits with a gain overall and drawdown no worse than 2%.',
  'Beat SPY':'Finish ahead of SPY over 30 calendar days in Live, or beat SPY over one bundled replay.'
};
export function challenge(b,benchmark,now,replay){
  const exits=b.fills.filter(f=>f.profit!=null), wins=exits.filter(f=>f.profit>0);
  const flat=!Object.keys(b.positions).length, gain=totals(b).value/b.initial-1;
  switch(b.challenge){
    case 'Day trading':return b.missed?'Missed close':flat&&gain>0?'Flat and profitable':'Goal open';
    case 'Momentum': case 'Breakout':return Math.min(3,wins.filter(f=>f.tag===b.challenge).length)+' / 3 wins';
    case 'Scalp':return Math.min(3,wins.filter(f=>f.at-f.since<=300000).length)+' / 3 wins';
    case 'Buy the rumor':return wins.some(f=>f.tag==='Rumor')&&exits.some(f=>f.tag==='News')?'Goal met':'Goal open';
    case 'Risk control':return b.drawdown<-.02?'Drawdown limit exceeded':exits.length>=5&&gain>0?'Goal met':exits.length+' exits';
    case 'Beat SPY':return benchmark==null?'Waiting for benchmark':!replay && now-b.start<30*DAY?'Day '+(1+Math.floor((now-b.start)/DAY))+' of 30':gain>benchmark?'Ahead':'Behind or tied';
    default:return '';
  }
}
export function activeIds(b){
  return [...new Set([...Object.keys(b.positions),...b.orders.map(o=>o.id)])];
}
export function sessionEnd(id,at){
  if(id.startsWith('crypto:')) return (1+Math.floor(at/DAY))*DAY;
  return closeOf(marketDay(at));
}
export function tradable(id,at){
  return id.startsWith('crypto:') || (tradingDay(marketDay(at)) && stockSession(at)==='Regular');
}
export function rollover(b,at){
  const d=marketDay(at);
  if(!b.day||b.day<d){
    const days=b.day?(d-b.day)/DAY:0;
    b.day=d;b.dayBase=totals(b).value;
    if(days) overnight(b,days);
  }
  if(b.challenge==='Day trading'){
    for(const [id,p] of Object.entries(b.positions)) if(at>=sessionEnd(id,p.at)) b.missed=true;
    b.orders=b.orders.filter(o=>at<sessionEnd(o.id,o.placed)-60000);
  }
  b.orders=b.orders.filter(o=>!o.expires||o.expires>at);
}
export function liveTick(b,q,now){
  if(!fresh(q,now)||!tradable(q.id,q.at)||!tradable(q.id,now)) return [];
  const {id}=q,p=b.positions[id];
  if(p && p.asOf>q.at) return [];
  rollover(b,now);
  if(b.challenge==='Day trading'){
    const missed=p && now>=sessionEnd(id,p.at);
    if(missed || sessionEnd(id,now)-now<=60000){
      if(missed) b.missed=true;
      const f=flatten(b,id,q,missed?'Late exit':'Day close');
      return f?[f]:[];
    }
  }
  return tick(b,q);
}
export function liveBar(series,q){
  const t=Math.floor(q.at/60000)*60000;
  const last=series.at(-1), v=Number.isFinite(q.volume)?q.volume:0;
  if(last?.[0]===t){
    last[1]=q.price;last[3]=Math.max(last[3],q.price);last[4]=Math.min(last[4],q.price);last[6]=(last[6]||0)+v;
  }else if(!last || last[0]<t){
    series.push([t,q.price,q.price,q.price,q.price,t,v]);
    if(series.length>1440) series.shift();
  }
}
// A dedicated key inside the selected local or encrypted account. Never put
// order records or exercise balances into the user's investment ledger.
export function openPractice(disk,focus='crypto:BTC'){
  const key='pf:practice';
  let saved=disk.getItem(key);
  const blank=()=>({version:1,mode:'live',live:{book:newBook(),id:focus},replay:null,history:[]});
  let state=saved?JSON.parse(saved):blank();
  if(state?.version!==1||!state[state.mode]?.book||!Array.isArray(state.history)) throw Error('Unable to read the trading account.');
  // Preserve existing live, replay and archived accounts under the new mode name.
  for(const entry of [state.live?.book,state.replay?.book,...state.history]){
    if(entry?.challenge==='Free practice') entry.challenge='Standard';
  }
  function save(next=state){
    if(disk.getItem(key)!==saved) throw Error('Trading account changed in another tab. Reload to continue.');
    const raw=JSON.stringify(next);
    if(raw!==saved){
      try{disk.setItem(key,raw);}catch{throw Error('Unable to save trades. Check device storage.');}
      saved=raw;
    }
    state=next;
  }
  function edit(change){
    const next=structuredClone(state);
    const result=change(next,next[next.mode]);
    save(next);
    return result;
  }
  return {get state(){return state;},save,edit,conflict:()=>disk.getItem(key)!==saved};
}
export function archive(data,mode){
  const r=data[mode],b=r?.book;
  if(!b?.fills.length) return;
  const v=totals(b);
  data.history.unshift({mode,id:r.id,at:Date.now(),initial:b.initial,value:v.value,drawdown:b.drawdown,
    challenge:b.challenge,fills:b.fills.length,positions:Object.keys(b.positions).length});
  data.history.length=Math.min(50,data.history.length);
}
