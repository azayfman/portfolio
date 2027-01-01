import {newBook,totals,overnight,tick,flatten,fresh,workingBook,order,orderSizing,movedBeyondLimit,priceFor,tags} from './practice-engine.js';
import {roundTrips,recordEquity} from './practice-performance.js';
import {marketDay,closeOf,stockSession} from './market.js';
const DAY=86400000;
export const exercise={
  'Standard':'Positions can stay open overnight.',
  'Day trading':'Finish profitable and flat. Live exits start in the final minute of each session. Missing a close fails the challenge.',
  'Momentum':'Log three profitable round trips tagged Momentum.',
  'Breakout':'Log three profitable round trips tagged Breakout.',
  'Buy the rumor':'Log a profitable rumor trade and compare it with a trade tagged News.',
  'Scalp':'Record three profitable round trips after holding for five minutes or less.',
  'Risk control':'Complete five round trips with a gain overall and drawdown no worse than 2%.',
  'Beat SPY':'Finish ahead of SPY over 30 calendar days in Live, or beat SPY over one bundled replay.'
};
// Fills append in place on live quotes. Journal edits and account switches
// commit a new array. Marks alone cannot change a completed round trip.
const completed=new WeakMap();
function scores(b){
  const prev=completed.get(b.fills);
  if(prev&&prev.count===b.fills.length) return prev;
  const exits=roundTrips(b),wins=exits.filter(f=>f.profit>0);
  const score={count:b.fills.length,
    Momentum:wins.filter(f=>f.tag==='Momentum').length,
    Breakout:wins.filter(f=>f.tag==='Breakout').length,
    Scalp:wins.filter(f=>f.at-f.since<=300000).length,
    'Buy the rumor':wins.some(f=>f.tag==='Rumor')&&exits.some(f=>f.tag==='News'),
    'Risk control':exits.length};
  completed.set(b.fills,score);
  return score;
}
export function challenge(b,benchmark,now,replay,v=totals(b)){
  const flat=!Object.keys(b.positions).length, gain=v.value/b.initial-1;
  switch(b.challenge){
    case 'Day trading':return b.missed?'Missed close':flat&&gain>0?'Flat and profitable':'Goal open';
    case 'Momentum': case 'Breakout': case 'Scalp':return Math.min(3,scores(b)[b.challenge])+' / 3 wins';
    case 'Buy the rumor':return scores(b)[b.challenge]?'Goal met':'Goal open';
    case 'Risk control':{
      const count=scores(b)[b.challenge];
      return b.drawdown<-.02?'Drawdown limit exceeded':count>=5&&gain>0?'Goal met':count+' round trips';
    }
    case 'Beat SPY':return benchmark==null?'Waiting for benchmark':!replay && now-b.start<30*DAY?'Day '+(1+Math.floor((now-b.start)/DAY))+' of 30':gain>benchmark?'Ahead':'Behind or tied';
    default:return '';
  }
}
export function activeIds(b){
  return [...new Set([...Object.keys(b.positions),...b.orders.map(o=>o.id)])];
}
export function submitOrder(book,spec,q,now){
  const ids=activeIds(book);
  if(!ids.includes(spec.id)&&ids.length>=10) throw Error('Close a symbol or cancel its orders first. Up to ten active symbols.');
  return order(book,spec,q,now);
}
export function validateOneTap(preset,wholeShares){
  const {mode,amount,sell,id}=preset;
  if(!['dollars','power','units'].includes(mode)||!Number.isFinite(amount)||amount<=0||amount>1e10)
    throw Error('Enter a positive buy amount.');
  if(mode==='power'&&amount>100) throw Error('Use up to 100% of buying power.');
  if(mode==='dollars'&&amount<.01) throw Error('Enter at least $0.01.');
  if(mode==='units'){
    if(!id||Number(amount.toFixed(8))!==amount) throw Error('Enter up to eight decimal places.');
    if(wholeShares&&id.startsWith('stock:')&&!Number.isInteger(amount)) throw Error('Use whole shares for one-tap buys.');
  }
  if(!Number.isFinite(sell)||sell<=0||sell>100) throw Error('Sell more than 0% and up to 100% of your position.');
  return preset;
}
export function oneTapActive(book,id){
  const p=book.oneTap;
  return p?.enabled===true&&(p.mode!=='units'||p.id===id);
}
// Capture VWAP at paint time. The exchange book inside the quote keeps
// changing while a finger is down, so retaining the quote alone is unsafe.
export function oneTapEstimate(b,side,id,q,v){
  const {mode,amount,sell}=b.oneTap;
  const {max,cut,unit,dollars}=orderSizing(b,id,side,'Market',q.price,q,v);
  const qty=side==='sell'?(sell===100?max:cut(max*sell/100)):
    mode==='power'?cut(max*amount/100):mode==='dollars'?dollars(amount):amount;
  return {qty,price:unit(qty)};
}
// Run on the same transaction copy as a reviewed order. No bypass of
// liquidity, delay, fresh price, position, risk or margin rules.
export function oneTapOrder(b,side,id,q,now,live,shown){
  if(!oneTapActive(b,id)||!['buy','sell'].includes(side)) throw Error('Review your one-tap settings.');
  validateOneTap(b.oneTap,b.wholeShares);
  if(live&&isExtended(id,now)) throw Error('Use a limit order outside regular hours.');
  if(!q||q.id!==id||shown?.quote?.id!==id||!fresh(q,now,b.maxAge??5)) throw Error('Wait for a fresh price on this symbol.');
  if((b.positions[id]?.qty??0)!==shown.held) throw Error('Position changed. Check the new size and tap again.');
  if(b.orders.some(o=>o.id===id&&o.kind==='Market'&&o.side===side)) throw Error('A market '+side+' order is still pending.');
  const {qty,price}=oneTapEstimate(b,side,id,q);
  if(q.depth&&(!Number.isFinite(qty)||!Number.isFinite(price))) throw Error('Insufficient Coinbase depth for this size.');
  if(!(qty>0)) throw Error('Order size rounds to zero. Check your one-tap settings and buying power.');
  const prior=shown.prices?.[side]??priceFor(b,side,shown.quote.price,shown.quote,qty);
  if(!Number.isFinite(prior)||movedBeyondLimit(b,prior,price)) throw Error('Price moved. Check the latest quote and tap again.');
  const tag=b.challenge==='Buy the rumor'?'Rumor':b.challenge;
  return submitOrder(b,{id,side,qty,kind:'Market',live,tag:tags.includes(tag)?tag:'Manual',emotion:'Unspecified',
    expires:live&&id.startsWith('stock:')?sessionEnd(id,now):undefined},q,now);
}
export function sessionEnd(id,at,extended=false){
  if(id.startsWith('crypto:')) return (1+Math.floor(at/DAY))*DAY;
  return closeOf(marketDay(at))+(extended?4*3600000:0);
}
export function extendedHours(b){
  return !!b?.extended&&b.challenge!=='Day trading';
}
export function tradable(id,at,extended=false){
  if(id.startsWith('crypto:')) return true;
  const session=stockSession(at);
  return session==='Regular'||(extended&&!!session&&at<sessionEnd(id,at,true));
}
export function isExtended(id,at){
  return id.startsWith('stock:')&&stockSession(at)!=='Regular';
}
export function eligible(b,q,now){
  const extended=extendedHours(b);
  return fresh(q,now)&&now-q.at<=(b.maxAge??5)*1000&&tradable(q.id,q.at,extended)&&tradable(q.id,now,extended)
    &&isExtended(q.id,now)===isExtended(q.id,q.at);

}
export function rollover(b,at){
  const d=marketDay(at);
  if(!b.day||b.day<d){
    const days=b.day?(d-b.day)/DAY:0;
    b.day=d;b.dayBase=totals(b).value;
    if(days) overnight(b,days);
    recordEquity(b,at);
  }
  if(b.challenge==='Day trading'){
    for(const [id,p] of Object.entries(b.positions)) if(at>=sessionEnd(id,p.at)) b.missed=true;
    b.orders=b.orders.filter(o=>at<sessionEnd(o.id,o.placed)-60000);
  }
  if(b.orders.some(o=>o.expires&&o.expires<=at)) b.orders=b.orders.filter(o=>!o.expires||o.expires>at);
}
export function liveTick(b,q,now,lookup){
  if(!eligible(b,q,now)) return [];
  const {id}=q,p=b.positions[id];
  if(p && p.asOf>q.at) return [];
  rollover(b,now);
  if(b.challenge==='Day trading'){
    const missed=p && now>=sessionEnd(id,p.at);
    if(missed || sessionEnd(id,now)-now<=60000){
      if(missed) b.missed=true;
      const f=flatten(b,id,q,missed?'Late exit':'Day close',now);
      return f?[f]:[];
    }
  }
  const events=tick(b,isExtended(id,now)?{...q,extended:true}:q,now);
  // One cross-margin breach closes the account, including other symbols
  // with fresh executable quotes. Missing markets stay latched until tradable.
  if(b.liquidating&&lookup) for(const other of Object.keys(b.positions)){
    if(other===id) continue;
    const quote=lookup(other);
    if(eligible(b,quote,now)&&!quote.indicative) events.push(...tick(b,quote,now));
  }
  return events;
}
export function liveBar(series,q,interval=60000){
  const t=Math.floor(q.at/interval)*interval;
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
  for(const item of accountsOf(state)) for(const entry of [item.live?.book,item.replay?.book,...item.history]){
    if(entry?.challenge==='Free practice') entry.challenge='Standard';
  }
  // Prospective rates only. Keep realized history, cash and custom maintenance.
  for(const owner of accountsOf(state)) for(const run of [owner.live,owner.replay]){
    const b=run?.book;
    if(!b||b.makerFee!=null) continue;
    b.makerFee=.02;b.takerFee=.05;
    b.maintenance=b.maintenance===25?.5:Math.max(.5,b.maintenance??.5);
    if(run===owner.live) for(const o of b.orders) if(o.id.startsWith('crypto:')) o.coinbase=true;
    // The old average included entry commissions. Rebuild raw weighted
    // prices for any position which is still open without changing its basis.
    for(const [id,p] of Object.entries(b.positions)){
      let held=0,avg=0;
      for(const f of b.fills) if(f.id===id&&f.at>=p.at){
        if(f.side==='buy'||f.side==='short'){
          avg=(held*avg+f.qty*f.price)/(held+f.qty);held+=f.qty;
        }else held=Math.max(0,held-f.qty);
      }
      p.entryPrice=avg||p.avg;
    }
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
  // Execution may append fills and replace the latest equity mark. Keep
  // old rows and the replay tape read-only. General settings, journal edits
  // and switches still use the fully isolated transaction above.
  function transact(change){
    const run=state[state.mode],original=run.book,book=workingBook(original);
    book.fills=original.fills.slice();
    if(original.curve) book.curve=original.curve.slice();
    else delete book.curve;
    if(original.daily){
      book.daily=original.daily.slice();
      if(book.daily.length) book.daily[book.daily.length-1]=book.daily.at(-1).slice();
    }else delete book.daily;
    const next={...run,book};
    const result=change(next);
    save({...state,[state.mode]:next});
    return result;
  }
  // A watched replay never rolls over or edits a manual account. Replace
  // the same run on entry, exit and completion instead of counting each twice.
  function saveBotRun(snapshot){
    const botHistory=withBotRun(state.botHistory,snapshot);
    save({...state,botHistory});
  }
  return {get state(){return state;},save,edit,transact,saveBotRun,conflict:()=>disk.getItem(key)!==saved};
}
export function withBotRun(history=[],snapshot){
  return snapshot ? [snapshot,...history.filter(h=>h.runId!==snapshot.runId)] : history;
}

// Preserve executions when a book is replaced, without keeping its minute
// tape, private journal text, settings or equity samples. Older summaries
// still have numeric fills and positions, but no details.
export function sessionRecord(b,mode,at=Date.now()){
  const v=totals(b);
  const {initial,drawdown,challenge,realized,financing,leverage,cash}=b;
  const omitJournal=({note,reflection,...row})=>row;
  return {mode,at,initial,value:v.value,drawdown,challenge,fills:b.fills.length,
    positions:Object.keys(b.positions).length,details:{realized,financing,leverage,cash,open:v.open,
      fills:b.fills.map(omitJournal),positions:structuredClone(b.positions),orders:b.orders.map(omitJournal)}};
}

export function archive(data,mode){
  const r=data[mode];
  if(!r?.book.fills.length) return;
  data.history.unshift({...sessionRecord(r.book,mode),id:r.id,date:r.tape?.date});
}

// Keep the current account at the original root for backward compatibility.
// A switch is one transaction, including both books and their session history.
export function accountsOf(data){return [data,...(data.others??[])];}
export function accountName(item){return item.name||'Main';}
export function switchAccount(data,index,name,initial){
  const others=data.others??=[];
  let next;
  if(index===-1){
    name=name.trim();
    if(!name||name.length>32) throw Error('Enter a name up to 32 characters.');
    if(accountsOf(data).some(a=>accountName(a).toLowerCase()===name.toLowerCase())) throw Error('Choose a different account name.');
    next={name,live:{id:data.live.id,book:newBook(initial)},mode:'live',replay:null,history:[]};
  }else{
    if(!others[index]) throw Error('Account unavailable.');
    next=others.splice(index,1)[0];
  }
  const {live,replay,mode,history}=data;
  others.push({name:accountName(data),live,replay,mode,history});
  Object.assign(data,next);
}
