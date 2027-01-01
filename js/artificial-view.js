import {el,button,store,app} from './core.js';
import {money,price,percent,change,tone} from './math.js';
import {minuteBars} from './practice-feed.js';
import {lastClosed,marketDay,stockSession} from './market.js';
import {totals} from './practice-engine.js';
import {botAccount,historicalStep,holding,stockName} from './artificial.js';

const liquid=['AAPL','AMD','AMZN','GOOGL','META','MSFT','NVDA','TSLA'];
const clock=new Intl.DateTimeFormat('en-US',{hour:'numeric',minute:'2-digit',timeZone:'America/New_York'});
const day=new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',year:'numeric',timeZone:'UTC'});
const row=(...items)=>el('div',{class:'pt-row'},items);
const hint=t=>el('p',{class:'pt-hint'},t);
function text(n,s){if(n.textContent!==s) n.textContent=s;}
function menu(label,items){
  return el('select',{'aria-label':label},items.map(([value,title])=>el('option',{value},title)));
}
function graph(canvas,bars,fills){
  const w=canvas.clientWidth,h=canvas.clientHeight,dpr=Math.min(3,devicePixelRatio||1);
  if(!w||!h) return;
  canvas.width=w*dpr;canvas.height=h*dpr;
  const c=canvas.getContext('2d');c.scale(dpr,dpr);
  const css=getComputedStyle(canvas),color=k=>css.getPropertyValue('--'+k).trim();
  c.font='12px "DM Sans",sans-serif';c.fillStyle=color('soft');
  if(bars.length<2){c.fillText('Waiting for minute bars',10,h/2);return;}
  const first=bars[0],last=bars.at(-1),line=color(last[1]>=first[1]?'graph':'negative');
  const lo=Math.min(...bars.map(b=>b[4])),hi=Math.max(...bars.map(b=>b[3]));
  const x=t=>8+(t-first[0])/(last[0]-first[0])*(w-16);
  const y=v=>30+(hi-v)/Math.max(hi-lo,.000001)*(h-80);
  c.strokeStyle=color('soft');c.setLineDash([2,5]);c.beginPath();c.moveTo(0,y(first[1]));c.lineTo(w,y(first[1]));c.stroke();c.setLineDash([]);
  c.textAlign='left';c.fillText(clock.format(first[0]),6,h-3);
  c.textAlign='right';c.fillText(clock.format(last[0]),w-6,h-3);
  const fade=c.createLinearGradient(0,0,0,h);
  fade.addColorStop(0,line);fade.addColorStop(1,'transparent');
  let start=0;
  for(let i=1;i<=bars.length;i++){
    if(i<bars.length&&bars[i][0]===bars[i-1][0]+60000) continue;
    c.beginPath();c.moveTo(x(bars[start][0]),y(bars[start][1]));
    for(let j=start+1;j<i;j++) c.lineTo(x(bars[j][0]),y(bars[j][1]));
    c.lineWidth=2;c.strokeStyle=line;c.stroke();
    c.lineTo(x(bars[i-1][0]),h-23);c.lineTo(x(bars[start][0]),h-23);c.closePath();
    c.globalAlpha=.21;c.fillStyle=fade;c.fill();c.globalAlpha=1;
    start=i;
  }
  for(const f of fills){
    const t=Math.floor(f.at/60000)*60000;
    if(t<first[0]||t>last[0]) continue;
    const buy=f.side==='buy',xx=Math.max(12,Math.min(w-12,x(t))),yy=Math.max(12,Math.min(h-31,y(f.price)+(buy?13:-13)));
    c.beginPath();c.fillStyle=color(buy?'positive':'negative');c.arc(xx,yy,10,0,Math.PI*2);c.fill();
    c.textAlign='center';c.fillStyle='#071008';c.font='bold 12px sans-serif';c.fillText(buy?'B':'S',xx,yy+4);
  }
  c.beginPath();c.fillStyle=line;c.arc(x(last[0]),y(last[1]),4,0,Math.PI*2);c.fill();
}

export function artificialView(ctx,morning){
  const liveButton=button('Live stocks',()=>select(true),'pt-chip');
  const historyButton=button('Historical',()=>select(false),'pt-chip');
  const dates=menu('Historical session',[]),speed=menu('Bot playback speed',[[1,'1 min/s'],[3,'3 min/s'],[10,'10 min/s'],[30,'30 min/s']]);
  speed.value='3';
  const source=el('div',{class:'pt-mode'},liveButton,historyButton);
  const account=el('div',{class:'pt-amount'}),profit=el('b'),stamp=el('b'),status=hint('');
  const name=el('strong'),last=el('b'),exposure=hint(''),watch=hint('');
  const canvas=el('canvas',{role:'img','aria-label':'Selected stock price and bot trades'});
  const control=button('Play',toggle,'bot-primary'),next=button('Next trade',()=>step(390,true),'pt-chip');
  const controls=el('div',{class:'bot-controls'},control,next,speed);
  const tag=el('strong'),message=el('p'),when=el('small');
  const note=el('div',{class:'bot-note',role:'status','aria-live':'polite'},row(tag,when),message);
  const log=el('div',{class:'bot-log'}),count=el('summary',{},'Decision log');
  const journal=el('details',{},count,log);
  const settings=button('Set up stock prices →',()=>app.go('settings','prices'),'pt-link');
  const detail=el('details',{},el('summary',{},'Strategy & risk'),
    hint('The bot compares US stocks every minute. It looks for a 10-minute breakout or a recovery above the 5-minute average, with above-average volume and a positive trend. Trades need 15 consecutive minutes of data.'),
    hint('One cash position at a time. Whole shares only, no shorting. Target risk is 0.5% of equity, including modeled costs. Exposure is capped at 50% of cash and 2% of recent average minute volume. Gaps and halts can exceed the planned loss.'),
    hint('Stops follow volatility. After a gain of one risk unit the stop ratchets up. The bot exits on weakness, near the close or after 45 minutes. It stops entering at a 2% daily loss or eight round trips.'),
    hint('Separate $10,000 ledger. Market fills include a 0.05% fee on each side, 4 bps spread and 1 bp slippage per side. Profit targets use a 0.02% fee. No broker orders.'),
    hint('Live entries run only while watching with a Finnhub key. Leaving or stopping queues an exit. After an interruption, missing prices can delay exits. Historical runs use the same rules and a new balance each time.'),
    watch);
  const recent=new Date(lastClosed()).toISOString().slice(0,10);
  const sessionDate=el('input',{type:'date','aria-label':'US session date',value:recent,max:recent});
  const fetchSession=button('Load day',loadSession,'pt-chip');
  const progress=hint('');
  const other=el('details',{hidden:true},el('summary',{},'Another trading day'),
    hint('Load a completed session for the same eight US stocks. This uses up to eight Twelve Data requests. All eight need complete one-minute prices and volume.'),
    row(sessionDate,fetchSession),progress);
  const node=el('section',{class:'bot-view'},
    row(source,dates),row(el('div',{},hint('Bot equity'),account,profit),el('div',{},stamp,status)),
    el('div',{class:'bot-plot'},row(name,last),canvas,exposure),
    controls,settings,note,journal,detail,other);
  let live=false,running=false,dead=false,tapes,sim,index,library,bundled,ids=[],timer,renderKey='',logKey,waitingUntil=0,error='';
  const empty=botAccount();
  let request,download,armedDay,shownLog,partial=[];
  function cancelSession(){
    request?.abort();request=null;
    fetchSession.disabled=sessionDate.disabled=false;text(progress,'');
  }
  async function loadSession(){
    if(!sessionDate.reportValidity()||!sessionDate.value||live||request||!library) return;
    const date=sessionDate.value,signal=(request=new AbortController()).signal;
    const rows=partial[0]?.date===date?partial:[];
    partial=[];
    fetchSession.disabled=sessionDate.disabled=true;
    pause();paint();
    try{
      for(const symbol of liquid.slice(rows.length)){
        text(progress,'Loading '+symbol+' · '+(rows.length+1)+' of '+liquid.length);
        const id='stock:'+symbol;
        const bars=await minuteBars(id,{date,chartKey:store.state.chartKey,signal});
        if(signal.aborted) return;
        if(bars.some(r=>!(r[6]>0))) throw Error('Missing volume for '+symbol+'. Choose another session.');
        rows.push({id,date,bars});
      }
      download=rows;
      dates.querySelector('option[value="download"]')?.remove();
      dates.prepend(el('option',{value:'download'},day.format(new Date(date))+' · TD'));
      dates.value='download';other.open=false;
      cancelSession();resetHistory();play();paint();scrollTo(0,0);
    }catch(e){
      if(signal.aborted) return;
      if(e.kind==='limit') partial=rows;
      cancelSession();paint();
      text(progress,'Could not load '+date+'. '+e.message+(partial.length?' Tap Load day to continue from stock '+(rows.length+1)+'.':''));
    }
  }
  const finished=()=>!!tapes&&index===tapes[0].bars.length-1;
  const current=()=>live?ctx.state().artificial||empty:sim||empty;
  const universe=()=>{
    const today=morning.today();
    return today.length?today.slice(0,16):liquid.map(s=>'stock:'+s);
  };
  function pause(){
    clearInterval(timer);timer=null;running=false;
  }
  function play(){
    pause();running=true;
    timer=setInterval(()=>{
      if(document.hidden||performance.now()<waitingUntil) return;
      step(1);
    },1000/Number(speed.value));
  }
  function step(n,untilTrade=false){
    if(!tapes||live||finished()) return;
    if(untilTrade) pause();
    const before=sim.book.fills.length;
    for(let i=0;i<n&&!finished();i++){
      index=historicalStep(sim,tapes,index);
      if(sim.book.fills.length!==before){waitingUntil=performance.now()+1800;break;}
    }
    if(finished()) pause();
    paint();
  }
  function toggle(){
    if(live){
      try{
        error='';
        ids=universe();
        ctx.spectate(running?[]:ids);
        running=!running;
        armedDay=running?marketDay(Date.now()):null;
      }catch(e){error=e.message;}
    }else if(finished()){resetHistory();play();}
    else if(running) pause();else play();
    paint();
  }
  function resetHistory(){
    pause();waitingUntil=0;renderKey='';
    tapes=dates.value==='download'?download:library.filter(key=>key.endsWith(' '+dates.value)&&liquid.includes(key.split(' ')[0])).map(bundled);
    sim=botAccount();index=-1;
    step(15);
  }
  function select(useLive){
    if(dead||live===useLive&&liveButton.hasAttribute('aria-pressed')) return;
    if(live&&running) ctx.spectate([]);
    cancelSession();pause();live=useLive;error='';renderKey='';logKey=null;
    liveButton.setAttribute('aria-pressed',String(live));
    historyButton.setAttribute('aria-pressed',String(!live));
    next.hidden=speed.hidden=dates.hidden=live;
    other.hidden=live||!store.state.chartKey;
    if(live) ids=universe();
    else if(!sim&&library){resetHistory();play();}
    paint();
  }
  dates.onchange=()=>{cancelSession();resetHistory();play();paint();};
  speed.onchange=()=>{if(running) play();};
  function renderLog(){
    const s=current();
    if(!journal.open||shownLog===s.notes) return;
    shownLog=s.notes;
    log.replaceChildren(...s.notes.map(n=>el('div',{},el('b',{},clock.format(n.at)+' · '+n.action+' '+stockName(n.id)),hint(n.text))));
  }
  journal.ontoggle=renderLog;
  function paint(){
    if(dead) return;
    if(live&&running&&(marketDay(Date.now())!==armedDay||stockSession(Date.now())!=='Regular')){
      ctx.spectate([]);pause();
    }
    const s=current();
    if(live&&!holding(s)&&!s.plan){
      const fresh=universe();
      if(ids.join()!==fresh.join()){
        try{if(running) ctx.spectate(fresh);ids=fresh;}catch(e){error=e.message;}
      }
    }
    const b=s.book,v=totals(b),pnl=v.value-(b.dayBase??b.initial);
    const now=live?Date.now():tapes?tapes[0].bars[index][0]+60000:0;
    const open=live&&stockSession(now)==='Regular';
    const held=holding(s),id=held||(live?(ids.includes(s.focus)?s.focus:ids[0]):s.focus||tapes?.[0]?.id);
    const bars=live?(ctx.series(id)||[]).filter(x=>marketDay(x[0])===marketDay(now)&&stockSession(x[0])==='Regular'):
      tapes?.find(t=>t.id===id)?.bars.slice(0,index+1)||[];
    const q=live&&ctx.botQuote(id),px=q?.price||bars.at(-1)?.[1];
    const stale=live&&(!q||now-q.at>5000);
    const saved=money(v.value);
    if(account.textContent!==saved) account.replaceChildren(saved.slice(0,-3),el('small',{},saved.slice(-3)));
    text(profit,change(pnl)+' · '+percent(pnl,b.dayBase??b.initial));profit.className=tone(pnl);
    text(stamp,now?clock.format(now)+' ET':'');
    const closed=!live&&finished();
    const exits=b.fills.filter(f=>f.closed&&marketDay(f.at)===b.day);
    text(status,(live?!open?'Market closed':running?'Watching':'Stopped':closed?'Complete':running?'Playing':'Paused')+' · '+exits.length+' closed');
    text(name,stockName(id)||'Scanning');text(last,px?price(px)+(stale?' · '+clock.format(q?.at||bars.at(-1)[0])+' ET':''):'—');
    const pos=b.positions[held];
    const size=live?ids.length:tapes?.length||0;
    text(exposure,pos?pos.qty+' shares · Stop '+price(pos.guard.stop)+' · Target '+price(pos.guard.take):
      'In cash · '+size+' stock'+(size===1?'':'s')+' · '+(live&&morning.today().length?'9 AM report':'US equities'));
    settings.hidden=!live||!!store.state.key;
    text(control,live?running?'Stop & exit':'Start live bot':closed?'Run again':running?'Pause':'Play');
    control.disabled=live?!running&&(!open||!navigator.onLine||!store.state.key||!!ctx.error()):!tapes||!!request;
    next.disabled=!tapes||closed||!!request;
    const key=[id,index,live,canvas.clientWidth,canvas.clientHeight,bars.length,bars.at(-1)?.[1],b.fills.length].join('/');
    if(renderKey!==key){renderKey=key;graph(canvas,bars,b.fills.filter(f=>f.id===id));}
    text(watch,'Stocks · '+(live?ids:tapes?.map(t=>t.id)||[]).map(stockName).join(', ')+(live?'':tapes===download?' · Twelve Data minute bars':' · Marilux minute bars'));
    const latest=s.notes[0];
    let progressText='';
    if(live&&running&&!held&&(!latest||latest.text.startsWith('Waiting for 15'))){
      let ready=0;
      for(let i=bars.length-1,t=Math.floor(now/60000)*60000;i>=0&&ready<15;i--){
        const r=bars[i];
        if(r[0]>=t) continue;
        if(r[0]!==t-60000||!(r[6]>0)) break;
        ready++;t=r[0];
      }
      progressText='Building the signal · '+ready+' of 15 complete minutes with volume for '+stockName(id)+'.';
    }
    const alert=error||(live&&(ctx.error()||(!navigator.onLine?'Offline. Live decisions are paused.':
      !store.state.key?'Add a Finnhub key to watch live US stocks. Historical sessions work without a key.':
      !open?(held?'Market closed. The exit is queued for a fresh regular-session price.':'US market closed. Switch to Historical to watch a completed session.'):
      !running?(held?'Waiting for a fresh price to close the position.':'Press Start to watch the bot trade this session.'):
      stale?'Waiting for a fresh price for '+stockName(id)+'. '+(ctx.status(id)||''):progressText)));
    const action=alert?'Wait':latest?.action||'Wait';
    const head=action+(!alert&&latest?.id?' · '+stockName(latest.id):'');
    text(tag,head);tag.className=action==='Sell'?'down':action==='Buy'?'up':'';
    text(when,alert?'':latest?clock.format(latest.at)+' ET':'');
    text(message,alert||latest?.text||'Loading the stock session…');
    if(logKey!==latest){
      logKey=latest;
      text(count,'Decision log · '+s.notes.length);
      shownLog=null;renderLog();
    }
  }
  const observer=new ResizeObserver(()=>paint());observer.observe(canvas);
  select(!!store.state.key&&stockSession(Date.now())==='Regular');
  import('./practice-library.js').then(pack=>{
    if(dead) return;
    ({library,bundled}=pack);
    const values=[...new Set(library.map(k=>k.split(' ')[1]))].sort().reverse();
    dates.replaceChildren(...values.map(value=>el('option',{value},day.format(new Date(value)))));
    if(!live){resetHistory();play();paint();}
  }).catch(()=>{if(!dead){error='Session unavailable. Reload the app to try again.';paint();}});
  return {node,update:paint,destroy(){dead=true;cancelSession();pause();observer.disconnect();}};
}
