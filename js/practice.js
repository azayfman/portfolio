// Keep the trade clock and feed independent of the portfolio refresh loop.
// Every trade goes through the matcher. Only paints and mark-only saves coalesce.
import {disk} from './accounts.js';
import {el,store,toast} from './core.js';
import {price} from './math.js';
import {actions,fresh} from './practice-engine.js';
import {activeIds,liveBar,liveTick,openPractice,rollover,tradable,sessionEnd} from './practice-account.js';
import {connectPractice,minuteBars} from './practice-feed.js';
import {advance,replayQuote,bundled} from './practice-replay.js';
import {workspace} from './practice-view.js';

let leave;
export function leavePractice(){leave?.();leave=null;}
export function practiceView(){
  leavePractice();
  try{return [start()];}
  catch(e){return [el('p',{class:'error'},'Unable to open Trade. '+e.message)];}
}
function start(){
  const spy='stock:SPY',account=openPractice(disk,store.state.key&&tradable(spy,Date.now())?spy:'crypto:BTC');
  const state=()=>account.state, replay=()=>state().mode==='replay', run=()=>state()[state().mode];
  const done=()=>replay()&&run().index===run().tape.bars.length-1;
  const blind=()=>run().blind&&!done();
  const label=id=>blind()?'Mystery':id.split(':')[1];
  let quotes={},status={},history={},prints=[],ohlcError='',feed,subscribed='',controller,player,watcher,failure='',dirty=false,ended=false;
  let benchmarkBars,paintTimer,lastSave=0;
  const quote=id=>replay()?replayQuote(run().tape,run().index):quotes[id];
  const bars=()=>replay()?run().tape.bars.slice(0,run().index+1):history[run().id]||[];
  function benchmark(){
    if(replay()) return benchmarkBars?benchmarkBars[run().index][1]/benchmarkBars[29][1]-1:null;
    const {baseline,spyMark}=run().book;
    return baseline&&spyMark?spyMark/baseline-1:null;
  }
  function block(id){
    if(failure) return failure;
    if(replay()) return done()?'Session complete':'';
    if(!navigator.onLine||document.hidden) return 'Live trading paused';
    const now=Date.now();
    if(id.startsWith('stock:')&&!store.state.key) return 'Add a Finnhub key in Settings for live stocks.';
    if(!tradable(id,now)) return 'US market closed · regular hours only';
    if(run().book.challenge==='Day trading'&&sessionEnd(id,now)-now<=60000) return 'Closing positions for the day';
    if(!fresh(quotes[id],now)||!tradable(id,quotes[id].at)) return quotes[id]?'Price stale · waiting for a new trade':status[id]||'Waiting for a fresh price';
    return '';
  }
  function notify(events){
    if(!events.length) return;
    const f=events.at(-1);
    toast(f.failed?'Order #'+f.num+' canceled · '+f.failed:
      f.price?(events.length>1?events.length+' fills · ':'')+f.reason+' · '+actions[f.side]+' '+f.qty+' '+label(f.id)+' at '+price(f.price):
      f.kind+' order #'+f.num+' placed');
  }
  function edit(change){
    if(ended||failure) throw Error(failure||'Trading is closed.');
    const result=account.edit((d,r)=>{
      if(d.mode==='live') rollover(r.book,Date.now());
      return change(d,r);
    });
    dirty=false;
    paintSoon();
    return result;
  }
  function paint(){
    clearTimeout(paintTimer);paintTimer=null;
    if(ended) return;
    view.update();
    if(watcher&&!watcher()) watcher=null;
  }
  function paintSoon(){
    if(!paintTimer&&!ended) paintTimer=setTimeout(paint,140);
  }
  function pause(){clearInterval(player);player=null;}
  function stop(){
    pause();controller?.abort();feed?.();feed=null;
    subscribed='';quotes={};status={};prints=[];
  }
  function halt(e){failure=e.message;stop();paintSoon();}
  function persist(){
    if(!dirty||failure) return;
    try{account.save();dirty=false;lastSave=Date.now();}
    catch(e){halt(e);}
  }
  function step(count=1){
    if(!replay()||done()) return;
    try{
      const events=edit((d,r)=>{
        const result=advance(r.book,r.tape,r.index,count);
        r.index=result.end;
        return result.events;
      });
      if(done()) pause();
      notify(events);paint();
    }catch(e){halt(e);}
  }
  function play(){
    if(player) pause();
    else if(!done()) player=setInterval(step,60000/run().speed);
    paint();
  }
  function onQuote(q){
    if(ended||failure||replay()||document.hidden||!navigator.onLine) return;
    const now=Date.now(),b=run().book;
    if(q.at<b.positions[q.id]?.asOf||q.at<quotes[q.id]?.at||!fresh(q,now)||!tradable(q.id,q.at)||!tradable(q.id,now)) return;
    if(q.id===run().id){
      prints.unshift({...q,move:q.price-(quotes[q.id]?.price??q.price)});
      if(prints.length>20) prints.pop();
    }
    quotes[q.id]=q;
    liveBar(history[q.id]??=[],q);
    if(b.challenge==='Beat SPY'&&q.id===spy){
      b.baseline??=q.price;
      b.start??=q.at;b.spyMark=q.price;dirty=true;
    }
    if(b.positions[q.id]||b.orders.some(o=>o.id===q.id)){
      const events=liveTick(b,q,now);
      dirty=true;
      if(events.length){persist();if(!failure) notify(events);}
    }
    paintSoon();
  }
  function subscribe(){
    if(replay()||failure||document.hidden||!navigator.onLine||ended) return;
    const {id,book}=run();
    const ids=[...new Set([id,...activeIds(book),...(book.challenge==='Beat SPY'?[spy]:[])])].sort();
    if(subscribed===ids.join()) return;
    feed?.();subscribed=ids.join();
    feed=connectPractice({ids,key:store.state.key,onQuote,onStatus:(id,text)=>{status[id]=text;paintSoon();}});
  }
  function clock(){
    if(ended||failure||document.hidden) return;
    if(account.conflict()) return halt(Error('Trading account changed in another tab. Reload to continue.'));
    if(replay()) return;
    const b=run().book,n=b.orders.length,day=b.day,missed=b.missed;
    rollover(b,Date.now());
    if(b.day!==day||b.orders.length!==n||b.missed!==missed) dirty=true;
    if(Date.now()-lastSave>=3000) persist();
    subscribe();paint();
  }
  async function historyFor(id){
    if(!navigator.onLine||document.hidden||(id.startsWith('stock:')&&!store.state.chartKey)) return;
    const {signal}=controller=new AbortController();
    try{
      const prior=await minuteBars(id,{chartKey:store.state.chartKey,signal});
      if(signal.aborted) return;
      const all=new Map([...(history[id]||[]),...prior].map(bar=>[bar[0],bar]));
      history[id]=[...all.values()].sort((a,b)=>a[0]-b[0]).slice(-1440);
    }catch(e){if(!signal.aborted) ohlcError=e.message;}
    paintSoon();
  }
  function restart(){
    stop();ohlcError='';benchmarkBars=null;
    if(failure||ended) return;
    if(replay()){
      if(run().tape.source==='Marilux') benchmarkBars=bundled('SPY '+run().tape.date).bars;
    }else{
      clock();if(!failure) historyFor(run().id);
    }
    view.reset();paint();
  }
  const ctx={state,replay,run,done,blind,label,quote,bars,benchmark,block,notify,edit,restart,step,play,pause,
    prints:()=>prints,playing:()=>!!player,watch:fn=>{watcher=fn;},error:()=>failure,historyError:()=>ohlcError};
  const view=workspace(ctx);
  function suspend(){persist();stop();paintSoon();}
  function visibility(){if(document.hidden) suspend();else restart();}
  function restore(e){if(e.persisted) restart();}
  const timer=setInterval(clock,1000);
  document.addEventListener('visibilitychange',visibility);
  addEventListener('pagehide',suspend);addEventListener('pageshow',restore);
  addEventListener('online',restart);addEventListener('offline',suspend);
  leave=()=>{
    ended=true;persist();stop();clearInterval(timer);clearTimeout(paintTimer);
    document.removeEventListener('visibilitychange',visibility);
    removeEventListener('pagehide',suspend);removeEventListener('pageshow',restore);
    removeEventListener('online',restart);removeEventListener('offline',suspend);
    view.destroy();
  };
  try{restart();}catch(e){leavePractice();throw e;}
  return view.node;
}
