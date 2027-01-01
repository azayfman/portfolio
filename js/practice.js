// Keep the trade clock and feed independent of the portfolio refresh loop.
// Every trade goes through the matcher. Only paints and mark-only saves coalesce.
import {botAccount,decide,explain,holding,botPrint,botExit,pauseEntries} from './artificial.js';
import {stockSession,marketDay} from './market.js';
import {disk} from './accounts.js';
import {el,store,toast} from './core.js';
import {price} from './math.js';
import {actions,fresh} from './practice-engine.js';
import {accountsOf,accountName,eligible,extendedHours,isExtended,activeIds,liveBar,liveTick,openPractice,rollover,tradable,sessionEnd} from './practice-account.js';
import {readyDepth} from './practice-depth.js';
import {connectPractice,minuteBars,patternArchive} from './practice-feed.js';
import {missedBars,recover,screenLock} from './practice-resume.js';
import {advance,replayQuote} from './practice-replay.js';

let service;
export function leavePractice(){service?.detach();}
export function resumeTrading(){service??=start();}
export function practiceView(workspace){
  // An already-open page from the previous release may import its first
  // Trade screen after the new service worker has taken over.
  if (!workspace) {
    const slot=el('div',{role:'status'},'Opening Trade…');
    import('./practice-view.js').then(m=>{
      if(slot.isConnected) slot.replaceWith(...practiceView(m.workspace));
    }).catch(()=>{slot.textContent='Trade could not load. Reconnect and reload the app.';});
    return [slot];
  }
  try{resumeTrading();return [service.attach(workspace)];}
  catch(e){return [el('p',{class:'error'},'Unable to open Trade. '+e.message)];}
}
function start(){
  const spy='stock:SPY',account=openPractice(disk,store.state.key&&tradable(spy,Date.now())?spy:'crypto:BTC');
  const state=()=>account.state, replay=()=>state().mode==='replay', run=()=>state()[state().mode];
  const done=()=>replay()&&run().index===run().tape.bars.length-1;
  const blind=()=>run().blind&&!done();
  const label=id=>blind()?'Mystery':id.split(':')[1];
  let quotes={},status={},history={},prints=[],ohlcError='',feed,subscribed='',controller,player,watcher,failure='',dirty=false,view,scanIds=[],gap='';
  let seconds={},feedKey,feedExtended,sound;
  let benchmarkBars,paintTimer,queued=false,lastSave=0,lastPaint=0;
  const quote=id=>replay()?replayQuote(run().tape,run().index):quotes[id];
  // null = manual desk, [] = watching history or stopped, ids = live bot.
  let botIds=null,botHistory,botDay,reportList=false;
  if(state().artificial) pauseEntries(state().artificial);
  const liveBooks=()=>accountsOf(state()).map(a=>a.live.book).concat(state().artificial?.book||[]);
  const monitored=b=>[...activeIds(b),...(b.alerts||[]).map(a=>a.id)];
  const exposed=()=>liveBooks().some(b=>monitored(b).length);
  const lock=screenLock(navigator.wakeLock);
  const wake=()=>lock(!document.hidden&&liveBooks().some(b=>Object.keys(b.positions).length>0));
  const recovering='Checking missed minutes…';
  let recovery;
  function enableSounds(){
    try{
      sound??=new (window.AudioContext||window.webkitAudioContext)();
      sound.resume().catch(()=>{});
    }catch{}
  }
  function ping(warning=false){
    if(sound?.state!=='running') return;
    const tone=sound.createOscillator(),gain=sound.createGain(),t=sound.currentTime;
    tone.frequency.value=warning?330:880;
    gain.gain.setValueAtTime(.065,t);gain.gain.exponentialRampToValueAtTime(.0001,t+.18);
    tone.connect(gain).connect(sound.destination);tone.start(t);tone.stop(t+.2);
  }
  const bars=()=>replay()?run().tape.bars.slice(0,run().index+1):history[run().id]||[];
  function benchmark(){
    if(replay()) return benchmarkBars?benchmarkBars[run().index][1]/benchmarkBars[29][1]-1:null;
    const {baseline,spyMark}=run().book;
    return baseline&&spyMark?spyMark/baseline-1:null;
  }
  function block(id){
    if(failure) return failure;
    if(recovery) return recovering;
    if(replay()) return done()?'Session complete':'';
    if(!navigator.onLine||document.hidden) return 'Live trading paused';
    const now=Date.now();
    if(id.startsWith('stock:')&&!store.state.key) return 'Add a Finnhub key in Settings for live stocks.';
    const b=run().book;
    if(!tradable(id,now,extendedHours(b))) return extendedHours(b)?'US market closed':'US market closed · regular hours only';
    if(run().book.challenge==='Day trading'&&sessionEnd(id,now)-now<=60000) return 'Closing positions for the day';
    if(!eligible(b,quotes[id],now)) return quotes[id]?'Price stale · waiting for a new trade':status[id]||'Waiting for a fresh price';
    if(id.startsWith('crypto:')&&!readyDepth(quotes[id].depth,now,b.maxAge)) return 'Waiting for live Coinbase depth';
    return '';
  }
  function notify(events,owner=null){
    if(!events.length) return;
    const f=events.at(-1);
    const background=owner&&(owner!==state()||replay());
    if((owner?.live??run()).book.sounds) ping(!!f.failed||/margin|stop|loss/i.test(f.reason));
    const message=(background?accountName(owner)+' · Live · ':'')+(f.failed?'Order #'+f.num+' canceled · '+f.failed:
      f.price?(events.length>1?events.length+' fills · ':'')+f.reason+(f.partial?' · partial':'')+' · '+actions[f.side]+' '+f.qty+' '+(owner?f.id.split(':')[1]:label(f.id))+' at '+price(f.price):
      f.kind+' order #'+f.num+' placed');
    if(!background&&!f.failed&&view) toast(message,'',null,3200);
    else toast(message);
  }
  function edit(change){
    return commit(()=>account.edit((d,r)=>{
      if(d.mode==='live') rollover(r.book,Date.now());
      return change(d,r);
    }));
  }
  function transact(change){
    return commit(()=>account.transact(r=>{
      if(!replay()) rollover(r.book,Date.now());
      return change(r);
    }));
  }
  function commit(write){
    if(failure||recovery) throw Error(failure||recovering);
    const result=write();
    dirty=false;
    committed();
    return result;
  }
  // A replacement gets a new order number. Refresh its cancel handler
  // before another click can target the old row, even with motion disabled.
  // Defer until the caller has finished closing the ticket or changing books.
  function committed(){
    wake();
    if(!view||queued) return;
    queued=true;
    queueMicrotask(()=>{if(queued) paint();});
  }
  function paint(){
    lastPaint=performance.now();
    queued=false;
    clearTimeout(paintTimer);paintTimer=null;
    view?.update();
    if(watcher&&!watcher()) watcher=null;
  }
  function paintSoon(){
    if(view&&!paintTimer) paintTimer=setTimeout(paint,Math.max(0,lastPaint+150-performance.now()));
  }
  function pause(){clearInterval(player);player=null;}
  function stop(){
    cancelArchive();pause();controller?.abort();feed?.();feed=null;
    subscribed='';quotes={};status={};prints=[];
  }
  function halt(e){
    failure=e.message;stop();paintSoon();
    if(!view) toast('Trading paused · '+failure);
  }
  function persist(){
    if(!dirty||failure) return;
    try{account.save();dirty=false;lastSave=Date.now();}
    catch(e){halt(e);}
  }
  function step(count=1){
    if(!replay()||done()) return;
    try{
      const events=transact(r=>{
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
  function onDepth(id,depth){
    const q=quotes[id];
    if(q) quotes[id]={...q,depth,bid:depth.bids.prices[0],ask:depth.asks.prices[0]};
    if(view&&!replay()&&run().id===id) paintSoon();
  }
  function onQuote(q){
    if(failure||recovery||document.hidden||!navigator.onLine) return;
    const now=Date.now(),id=q.id,prior=quotes[id];
    if((!prior?.indicative&&q.at<prior?.at)||!fresh(q,now)||!tradable(id,q.at,feedExtended)||!tradable(id,now,feedExtended)) return;
    const desk=view&&!botIds&&!replay()?run():null;
    let refresh=desk?.id===id;
    if(q.indicative){
      quotes[id]=q;
      if(q.depth) onDepth(id,q.depth);
      if(refresh) paintSoon();
      return;
    }
    if(refresh){
      prints.unshift({price:q.price,volume:q.volume,at:q.at,move:q.price-(prior?.price??q.price)});
      if(prints.length>20) prints.pop();
    }
    quotes[id]=q;
    liveBar(history[id]??=[],q);
    liveBar(seconds[id]??=[],q,5000);
    const bot=state().artificial;
    if(botIds?.length&&id===(bot?.focus||botIds[0])) refresh=true;
    if(bot&&(bot.book.positions[id]||bot.plan?.id===id)){
      const n=bot.book.fills.length;
      botPrint(bot,q,now);
      dirty=true;
      if(n!==bot.book.fills.length){persist();wake();paintSoon();}
    }
    for(const owner of accountsOf(state())){
      const b=owner.live.book;
      if(b.challenge==='Beat SPY'&&id===spy&&eligible(b,q,now)&&!isExtended(id,now)){
        b.baseline??=q.price;b.start??=q.at;b.spyMark=q.price;dirty=true;
        if(desk?.book===b) refresh=true;
      }
      const watching=b.alerts?.some(a=>a.id===id);
      if(!watching&&!b.positions[id]&&!b.orders.some(o=>o.id===id)) continue;
      if(!eligible(b,q,now)) continue;
      const triggered=watching?b.alerts.filter(a=>a.id===id&&(a.above?q.price>=a.target:q.price<=a.target)):[];
      if(triggered.length) b.alerts=b.alerts.filter(a=>!triggered.includes(a));
      if(desk?.book===b) refresh=true;
      const events=liveTick(b,q,now,id=>quotes[id]);
      dirty=true;
      if(events.length||triggered.length){
        persist();wake();
        if(failure) return;
        if(triggered.length){
          if(b.sounds) ping();
          toast(accountName(owner)+' · '+id.split(':')[1]+' hit '+price(triggered[0].target)+' · '+price(q.price));
        }
        notify(events,owner);
        if(desk?.book===b) committed();
      }
    }
    // The scanner refreshes on the one-second clock. Other accounts and
    // inactive symbols do not need chart paints or visible ticket estimates.
    if(refresh) paintSoon();
  }
  function subscribe(){
    if(failure||recovery||document.hidden||!navigator.onLine) return;
    const books=liveBooks(),live=view&&!botIds&&!replay();
    const ids=[...new Set([...books.flatMap(monitored),...(botIds||[]),...(live?[run().id,...scanIds]:[]),
      ...(books.some(b=>b.challenge==='Beat SPY'&&(monitored(b).length||live&&b===run().book))?[spy]:[])])].sort();
    const key=store.state.key,extended=books.some(extendedHours);
    if(key!==feedKey||extended!==feedExtended){
      feed?.();feed=null;subscribed='';feedKey=key;feedExtended=extended;
    }
    if(subscribed===ids.join()) return;
    subscribed=ids.join();
    for(const id of Object.keys(quotes)) if(!ids.includes(id)){delete quotes[id];delete status[id];}
    if(!ids.length){feed?.();feed=null;return;}
    if(feed) feed.update(ids);
    else feed=connectPractice({ids,key,extended,onQuote,onDepth,onStatus:(id,text)=>{status[id]=text;paintSoon();}});
  }
  function spectate(ids,report=false){
    if(ids!==null){
      pause();cancelArchive();controller?.abort();
    }
    if(ids?.length&&(recovery||failure||!store.state.key)) throw Error(failure||'Waiting for stock access.');
    const prior=state().artificial;
    if(botIds?.length&&!ids?.length&&prior){
      pauseEntries(prior);
      const q=quotes[holding(prior)];
      if(q) botPrint(prior,q,Date.now());
      dirty=true;persist();
    }
    botHistory?.abort();botHistory=null;
    if(ids?.length&&!prior) account.edit(data=>{data.artificial=botAccount();});
    reportList=report;botIds=ids;botDay=ids?.length?marketDay(Date.now()):null;
    subscribe();
    if(ids?.length&&store.state.chartKey&&stockSession(Date.now())==='Regular'){
      const signal=(botHistory=new AbortController()).signal;
      // Warm the first few stocks within the existing provider quota.
      // Historical candles never become executable live quotes.
      (async()=>{
        for(const id of ids.slice(0,5)){
          if(signal.aborted) break;
          try{
            const bars=await minuteBars(id,{signal,chartKey:store.state.chartKey});
            if(signal.aborted) break;
            history[id]=[...new Map([...bars,...(history[id]||[])].map(r=>[r[0],r])).values()]
              .sort((a,b)=>a[0]-b[0]).slice(-1440);
          }catch{break;}
        }
      })();
    }
  }
  function checkBot(now){
    const s=state().artificial,end=Math.floor(now/60000)*60000;
    if(!s||!botIds?.length||!navigator.onLine) return;
    if(botDay!==marketDay(now)||stockSession(now)!=='Regular'){spectate([]);return;}
    if(s.plan&&now-s.plan.at>15000){
      explain(s,now,'Wait','No fresh trade in the 15-second entry window. Skipping the setup.',s.plan.id);
      s.plan=null;dirty=true;
    }
    if(s.decision>=end) return;
    const series={};
    for(const id of botIds){
      if(!eligible(s.book,quotes[id],now)) continue;
      // Keep the observed session for relative moves and weighted prices.
      // Never mix in a previous day, an extended session or the forming bar.
      series[id]=(history[id]||[]).slice(-391).filter(([at])=>at<end&&marketDay(at)===botDay&&stockSession(at)==='Regular');
    }
    // Allow the first print of the minute to arrive without trading on old data.
    if(!Object.keys(series).length&&now-end<10000) return;
    decide(s,series,end,reportList);
    if(now-end>15000&&s.plan){
      explain(s,now,'Wait','Entry window closed. Waiting for the next completed minute.',s.plan.id);
      s.plan=null;
    }
    dirty=true;
  }
  function clock(force=false){
    if(failure||recovery||document.hidden||state().lastActiveTime||(!view&&!feed&&!exposed())) return;
    wake();
    if(account.conflict()) return halt(Error('Trading account changed in another tab. Reload to continue.'));
    checkBot(Date.now());
    for(const b of liveBooks()){
      if(b===state().artificial?.book) continue;
      if(!monitored(b).length&&!(view&&!replay()&&b===run().book)) continue;
      const n=b.orders.length,day=b.day,missed=b.missed;
      rollover(b,Date.now());
      if(b.day!==day||b.orders.length!==n||b.missed!==missed) dirty=true;
    }
    if(Date.now()-lastSave>=3000) persist();
    subscribe();
    if(force) paint();else if(botIds||!replay()) paintSoon();
  }
  // Store only market bars in memory. A switch can never replace another
  // symbol's readings. A replay always uses just the revealed tape.
  const archives=new Map();
  let fetchTask,priorKey;
  function cancelArchive(){
    fetchTask?.abort();fetchTask=null;
  }
  function guideHistory(id,interval){
    if(!view||replay()||failure||recovery||document.hidden||!navigator.onLine||
       !state().patternGuide||run().id!==id) return;
    const chartKey=store.state.chartKey,extended=extendedHours(run().book);
    if(chartKey!==priorKey){
      cancelArchive();archives.clear();priorKey=chartKey;
    }
    const sub=interval<60,key=id+'|'+sub+'|'+extended;
    if(fetchTask?.key!==key) cancelArchive();
    if(archives.has(key)) return archives.get(key);
    if(archives.size>=4) archives.delete(archives.keys().next().value);
    const entry={notice:'Loading earlier prices…',loading:true};
    archives.set(key,entry);
    const task=fetchTask=new AbortController(),{signal}=task;
    task.key=key;
    signal.addEventListener('abort',()=>archives.delete(key),{once:true});
    // Avoid fetching intermediate selections when stepping through symbols.
    setTimeout(async()=>{
      if(signal.aborted) return;
      try{
        const result=await patternArchive(id,interval,{chartKey,extended,signal});
        if(signal.aborted) return;
        entry.rows=result.rows;
        entry.notice=result.notice||'';
        // Also show the recent part of the archive in the chart. Provider
        // history never generates live fills, alerts or exchange quotes.
        if(entry.rows.length){
          const target=sub?seconds:history;
          const merged=new Map([...entry.rows,...(target[id]||[])].map(row=>[row[0],row]));
          target[id]=[...merged.values()].sort((a,b)=>a[0]-b[0]).slice(-1440);
        }
      }catch{
        entry.notice='Earlier prices unavailable. Using observed bars.';
      }finally{
        if(!signal.aborted){entry.loading=false;fetchTask=null;paintSoon();}
      }
    },200);
    return entry;
  }
  async function historyFor(id){
    if(!navigator.onLine||document.hidden||(id.startsWith('stock:')&&!store.state.chartKey)) return;
    const {signal}=controller=new AbortController();
    try{
      const prior=await minuteBars(id,{chartKey:store.state.chartKey,signal,extended:extendedHours(run().book)});
      if(signal.aborted) return;
      const all=new Map([...(history[id]||[]),...prior].map(bar=>[bar[0],bar]));
      history[id]=[...all.values()].sort((a,b)=>a[0]-b[0]).slice(-1440);
    }catch(e){if(!signal.aborted) ohlcError=e.message;}
    paintSoon();
  }
  function restart(){
    cancelArchive();pause();controller?.abort();ohlcError='';benchmarkBars=null;prints=[];scanIds=[];
    if(failure||recovery||state().lastActiveTime){paint();return;}
    if(view&&botIds){clock(true);return;}
    if(view&&replay()){
      const {date,source}=run().tape;
      if(source==='Marilux') import('./practice-library.js').then(({bundled})=>{
        if(!view||!replay()||run().tape.date!==date||run().tape.source!==source) return;
        benchmarkBars=bundled('SPY '+date).bars;
        paintSoon();
      }).catch(()=>{if(view&&replay()&&run().tape.date===date) toast('Replay benchmark unavailable.');});
    }else if(view) historyFor(run().id);
    view?.reset();clock(true);
  }
  const ctx={state,replay,run,spectate,botRunning:()=>!!botIds?.length,botQuote:id=>quotes[id],guideHistory,cancelArchive,done,blind,label,quote,bars,benchmark,block,notify,edit,transact,restart,step,play,pause,
    enableSounds,ping,gap:()=>gap,ack:()=>{gap='';paint();},seconds:()=>replay()?[]:seconds[run().id]||[],
    scan:ids=>{scanIds=ids;subscribe();},series:id=>history[id]||[],status:id=>status[id],
    prints:()=>prints,playing:()=>!!player,watch:fn=>{watcher=fn;},error:()=>failure,historyError:()=>ohlcError};
  function suspend(event){
    recovery?.abort();recovery=null;
    stop();botHistory?.abort();
    if(state().artificial) state().artificial.plan=null;
    if(document.hidden||event?.type==='pagehide') lock(false);
    if(!failure&&state().lastActiveTime==null){
      // Same atomic profile record as all live accounts. Never write an
      // unencrypted second copy of positions or timestamps.
      state().lastActiveTime=Date.now();dirty=true;persist();
    }
    if(exposed()) gap='Monitoring paused. Open positions will be checked on return.';
    paintSoon();
  }
  async function resume(){
    if(recovery||failure||document.hidden||!navigator.onLine) return;
    wake();
    const from=state().lastActiveTime,until=Date.now();
    if(!from){restart();return;}
    const task=recovery=new AbortController();
    const timer=setTimeout(()=>task.abort(),20000);
    if(exposed()) gap=recovering;
    paintSoon();
    try{
      const {rows,missing}=await missedBars(state(),until,task.signal,store.state.chartKey);
      if(recovery!==task||document.hidden) return;
      let count=0;
      const exposedBefore=exposed();
      account.edit(d=>{
        for(const {live:{book}} of accountsOf(d)){
          const fills=recover(book,rows,from,until);
          count+=fills.filter(f=>f.price).length;
        }
        if(d.artificial){
          const bot=d.artificial;
          for(const f of recover(bot.book,rows,from,until)) botExit(bot,f);
          if(holding(bot)&&missing.includes(holding(bot))) bot.exit='Unobserved prices · reducing exposure';
        }
        delete d.lastActiveTime;
      });
      dirty=false;
      const notes=[];
      if(rows.length) notes.push('1m catch-up · '+count+' estimated fill'+(count===1?'':'s')+'. Boundary minutes can include earlier trades. Stops take priority in ties.');
      if(task.signal.aborted||missing.length) notes.push('History incomplete'+(missing.length?' for '+missing.map(id=>id.split(':')[1]).join(', '):'')+'. Some exits may have been missed.');
      if(exposedBefore&&!rows.length&&!notes.length) notes.push('Monitoring resumed. Missed entries and alerts are not replayed.');
      gap=notes.join(' ');
      if(count) toast(count+' catch-up fill'+(count===1?'':'s')+' · See Trade → Results');
    }catch(e){
      if(recovery===task) halt(e);
    }finally{
      clearTimeout(timer);
      if(recovery===task){
        recovery=null;
        wake();restart();
      }
    }
  }
  function visibility(){if(document.hidden) suspend();else resume();}
  document.addEventListener('visibilitychange',visibility);
  addEventListener('pagehide',suspend);addEventListener('pageshow',e=>{if(e.persisted) resume();});
  addEventListener('online',resume);addEventListener('offline',suspend);
  document.addEventListener('pointerdown',()=>{if(liveBooks().some(b=>b.sounds)||run().book.sounds) enableSounds();});
  setInterval(clock,1000);
  function detach(){
    if(botIds) spectate(null);
    cancelArchive();pause();controller?.abort();persist();watcher=null;scanIds=[];
    view?.destroy();view=null;subscribe();
  }
  function attach(workspace){
    if(view) detach();
    view=workspace(ctx);restart();return view.node;
  }
  if(state().lastActiveTime) resume();
  else if(exposed()){
    gap='Monitoring resumed. Orders could miss prices while the app was closed.';
    clock();
  }
  return {attach,detach};
}
