import {$,el,button,icon,store,toast,link,app} from './core.js';
import {price,money,percent,tone,change} from './math.js';
import {openSheet} from './sheet.js';
import {actions,totals,trailing,flatten} from './practice-engine.js';
import {exercise,challenge} from './practice-account.js';
import {practiceChart} from './practice-chart.js';
import {practiceStats} from './practice-stats.js';
import {ticket,protection,row,pair,options,hint,pnl} from './practice-ticket.js';
import {choose,replaySetup,setup} from './practice-setup.js';
import {states,rules} from './strategies.js';
import {headlines,ago} from './news.js';
import {labels,phase} from './events.js';

const div=cls=>el('div',{class:'pt-'+cls});
const text=(node,s)=>{if(node.textContent!==s) node.textContent=s;};
const small=(s,fn)=>button(s,fn,'pt-link');
const time=at=>new Date(at).toLocaleTimeString('en-US',{timeZone:'America/New_York',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})+' ET';
function signals(ctx){
  const bars=ctx.bars().filter(([t])=>ctx.replay()||t+60000<=Date.now());
  const current=states(bars).at(-1)||[];
  openSheet('Minute signals',el('div',{class:'pt-form'},
    hint((bars.length?time(bars.at(-1)[0])+' · ':'')+'Snapshot of completed 1-minute bars. Each period is one bar. Gaps and partial volume can affect results. These signals describe price action, without predicting odds.'),
    rules.map(([title,info],i)=>{
      const v=current[i];
      return el('div',{class:'pt-record'},row(el('b',{},title.replace('Three-day','Three-bar')),
        el('b',{class:v==null?'':tone(v)},v==null?'Waiting':v>0?'Bullish':v<0?'Bearish':'Neutral')),
        hint(info.replaceAll('session','bar')));
    })));
}
function news(ctx){
  const {id}=ctx.run(),[type,symbol]=id.split(':'),item=store.state.items.find(i=>i.id===id);
  const list=headlines(store,'all',{type,symbol,name:item?store.nameOf(item):symbol},{free:store.state.free});
  openSheet(symbol+' headlines',el('div',{class:'pt-form'},hint('Rumor labels reflect wording. Verify the source before acting. Times reflect the latest news refresh.'),
    !list.length&&hint('No matching stories in the current feed.'),
    list.slice(0,25).map(n=>el('div',{class:'pt-record'},hint((labels[phase(n.t)]||'News')+' · '+n.s+' · '+ago(n.at)),link(n.u,n.t)))));
}
function account(ctx){
  const {book:b}=ctx.run(),v=totals(b);
  const entries={'Starting capital':b.initial,'Cash balance':b.cash,'Gross exposure':v.exposure,'Initial margin used':v.exposure/b.leverage,
    'Maintenance required':v.required,'Equity cushion':v.value-v.required,'Overnight costs':b.financing,'Realized P&L':b.realized,'Open P&L':v.open};
  openSheet('Margin & balances',el('div',{class:'pt-form'},Object.entries(entries).map(([k,n])=>row(k,el('b',{},money(n)))),
    hint('Buying power uses '+b.leverage+'× equity less gross exposure. Pending orders use available power at fill. A maintenance breach cancels orders and liquidates marked positions as fresh quotes arrive. Losses can exceed capital.'),
    hint('Opening commissions are included in average cost. Marks use the last eligible trade and can be stale. Equity updates while this tab is visible.'),
    button('Trading settings',()=>setup(ctx))));
}
function replayControls(ctx){
  const {step,play,playing,pause,run}=ctx;
  const toggle=button('Play',play,'pt-chip'),one=button('+1m',()=>step(),'pt-chip'),five=button('+5m',()=>step(5),'pt-chip');
  const speed=options({'1':'1×','5':'5×','10':'10×','30':'30×'},'10');
  speed.setAttribute('aria-label','Playback speed');
  speed.onchange=()=>{
    const resume=playing();pause();
    try{ctx.edit((d,r)=>{r.speed=+speed.value;});if(resume) play();}catch(e){toast(e.message);}
  };
  const finish=small('Finish',()=>{if(confirm('Run to the last bar and close all positions?')) step(1440);});
  const clock=el('b'),progress=el('progress',{'aria-label':'Replay progress'});
  const controls=el('div',{class:'pt-quick'},toggle,one,five,speed);
  const node=el('div',{class:'pt-player'},row(clock,finish,small('New replay',()=>replaySetup(ctx))),progress,controls);
  function update(){
    node.hidden=!ctx.replay();
    if(node.hidden) return;
    const {index,tape,speed:n}=run(),done=ctx.done();
    clock.textContent=done?'Session complete':time(tape.bars[index][0])+' · '+(index+1)+'/'+tape.bars.length;
    progress.max=tape.bars.length;progress.value=index+1;
    controls.hidden=finish.hidden=done;
    speed.value=String(n);text(toggle,playing()?'Pause':'Play');
  }
  return {node,update};
}
export function workspace(ctx){
  const {run,replay,edit,quote,block,label}=ctx;
  const chart=practiceChart(),player=replayControls(ctx);
  const accountLine=div('account'),equity=div('amount'),gain=div('gain'),power=el('b'),today=el('b'),risk=div('risk');
  const tool=(label,path,fn)=>button([icon(path),el('span',{},label)],fn,'pt-tool',{'aria-label':label,title:label});
  const settings=tool('Settings','M3 7h9m5 0h4M3 17h4m5 0h9M12 7a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0M7 17a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0',()=>setup(ctx));
  const results=tool('Results','M3 3v18h18M8 16v-4m5 4V8m5 8V4',()=>{
    const {id,book}=run();
    openSheet('Results',practiceStats({book,blind:ctx.blind(),bars:ctx.bars(),id,mode:ctx.state().mode,benchmark:ctx.benchmark()}));
  });
  function switchTo(mode){
    if(mode===ctx.state().mode) return;
    if(!ctx.state()[mode]) return replaySetup(ctx);
    try{edit(data=>{data.mode=mode;});ctx.restart();}catch(e){toast(e.message);}
  }
  const live=button('Live',()=>switchTo('live'),'pt-chip'),past=button('Replay',()=>switchTo('replay'),'pt-chip');
  const mode=el('div',{class:'pt-mode'},live,past);
  const bar=el('div',{class:'pt-toolbar'},mode,el('div',{class:'pt-tools'},results,settings));
  const title=button('Market',()=>replay()?replaySetup(ctx):choose(ctx),'pt-symbol');
  const last=div('price'),spread=div('spread'),source=div('source'),notice=div('notice');
  const goal=div('goal'),desc=hint(''),goalText=el('b');
  goal.append(goalText,desc);
  accountLine.append(el('div',{},small('Equity',()=>account(ctx)),equity,gain),
    el('div',{},hint('Buying power'),power,hint('Session P&L'),today));
  const sides=Object.fromEntries(Object.keys(actions).map(s=>[s,button(actions[s],()=>ticket(ctx,s,run().id),s==='buy'||s==='cover'?'primary':'secondary pt-sell')]));
  const action=pair(...Object.values(sides));
  const headlinesBtn=small('News & rumors',()=>news(ctx)),studies=small('Minute signals',()=>signals(ctx));
  const key=small('Set up stock prices →',()=>app.go('settings','prices'));
  const move=el('b'),priceLine=row(title,move,last),active=div('active'),prints=div('prints');
  const tapeList=el('details',{class:'pt-tape'},el('summary',{},'Time & sales'),prints,
    hint('Latest observed trades, newest first. Polling can skip trades. Colors show movement from the preceding price.'));
  const quoteLine=el('div',{class:'pt-quote'},el('div',{},priceLine,row(source,spread)),action);
  const market=el('section',{class:'pt-market'},player.node,quoteLine,active,key,
    chart.node,row(studies,headlinesBtn),notice,tapeList);
  let lastPrint;
  const printTime=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
  function updatePrints(){
    if(!tapeList.open||replay()||lastPrint===ctx.prints()[0]) return;
    lastPrint=ctx.prints()[0];
    prints.replaceChildren(row('Time (ET)','Price','Size'),...ctx.prints().map(f=>
      row(printTime.format(f.at),el('b',{class:tone(f.move)},price(f.price)),f.volume?.toLocaleString('en-US',{maximumFractionDigits:8})||'—')));
  }
  tapeList.ontoggle=updatePrints;
  const positions=div('positions'),pending=div('orders'),recent=div('recent');
  function exitAll(){
    if(!confirm('Cancel all orders and close all positions at market?')) return;
    try{
      const events=edit((data,{book:b})=>{
        b.orders=[];
        return Object.keys(b.positions).map(id=>{
          if(block(id)) throw Error(label(id)+' · '+block(id));
          return flatten(b,id,quote(id),'Close all');
        });
      });
      ctx.notify(events);
    }catch(e){toast(e.message);}
  }
  const close=small('Close all',exitAll);
  const blurb=hint('');
  const sidebar=el('section',{class:'pt-side'},goal,row(el('h3',{},'Positions'),close),positions,
    el('h3',{},'Open orders'),pending,el('h3',{},'Latest fills'),recent,blurb);
  const error=el('p',{class:'error',role:'alert'});
  const node=el('div',{class:'practice'},error,accountLine,risk,el('div',{class:'pt-desk'},market,sidebar));
  let listKey='',orderKey='',fillKey='',marks=[];
  function reset(){listKey=orderKey=fillKey='';lastPrint=null;prints.replaceChildren();}
  function focus(id){
    try{edit((d,r)=>{r.id=id;});ctx.restart();scrollTo(0,0);}catch(e){toast(e.message);}
  }
  function position(id){
    const {qty,avg,guard:g}=run().book.positions[id], gain=el('b'),mark=hint(''),exits=hint('');
    marks.push(()=>{
      const p=run().book.positions[id],d=p.qty*(p.mark-p.avg);
      gain.textContent=change(d);gain.className=tone(d);
      mark.textContent=(qty>0?'Long ':'Short ')+Math.abs(qty)+' · Avg '+price(avg)+' · '+price(p.mark)+(block(id)?' last mark':'');
      exits.textContent=g?[g.stop&&'Stop '+price(g.stop),g.take&&'Target '+price(g.take),g.trail&&'Trail '+price(trailing(p))].filter(Boolean).join(' · '):'';
    });
    const side=qty>0?'sell':'cover';
    return el('div',{class:'pt-record'},row(replay()?el('b',{},label(id)):small(label(id),()=>focus(id)),gain),
      mark,exits,row(small(g?'Edit exits':'Add exits',()=>protection(ctx,id)),small(actions[side]+' '+label(id),()=>ticket(ctx,side,id))));
  }
  function orderRow(o){
    const cancel=small('Cancel',()=>{
      try{edit((d,r)=>{r.book.orders=r.book.orders.filter(x=>x.num!==o.num);});}catch(e){toast(e.message);}
    });
    return el('div',{class:'pt-record'},row(el('b',{},actions[o.side]+' '+o.qty+' '+label(o.id)),cancel),
      hint(o.kind+' '+price(o.target)+' · '+(o.expires?'Day':'GTC')+(o.bracket?' · Linked exits':'')));
  }
  function updateLists(b){
    const ids=Object.keys(b.positions);
    const next=JSON.stringify(ids.map(id=>{
      const {qty,avg,guard:g}=b.positions[id];
      return [id,qty,avg,g?.trail,g?.stop,g?.take];
    }));
    if(listKey!==next){
      listKey=next;marks=[];close.hidden=!ids.length;
      positions.replaceChildren(...(ids.length?ids.map(position):[hint('No open positions.')]));
    }
    marks.forEach(fn=>fn());
    const orders=JSON.stringify(b.orders.map(o=>o.num));
    if(orderKey!==orders){
      orderKey=orders;pending.replaceChildren(...(b.orders.length?b.orders.map(orderRow):[hint('No pending orders.')]));
    }
    const fills=b.fills.length+' '+!!ctx.blind();
    if(fillKey!==fills){
      fillKey=fills;
      recent.replaceChildren(...(b.fills.length?b.fills.slice(-4).reverse().map(f=>el('div',{class:'pt-record'},
        row(el('b',{},actions[f.side]+' '+f.qty+' '+label(f.id)),f.profit!=null?pnl(f.profit):price(f.price)),
        hint(time(f.at)+' · '+f.reason+' · '+price(f.price)))):[hint('No fills yet.')]));
    }
  }
  function update(){
    const {id,book:b,tape}=run(),v=totals(b),q=quote(id),p=b.positions[id],blocker=block(id),day=v.value-(b.dayBase??b.initial);
    const priceBars=ctx.bars(),gainValue=v.value-b.initial;
    error.hidden=!ctx.error();text(error,ctx.error());
    live.setAttribute('aria-pressed',String(!replay()));past.setAttribute('aria-pressed',String(replay()));
    player.update();headlinesBtn.hidden=replay();
    const amount=money(v.value);
    if(equity.textContent!==amount) equity.replaceChildren(amount.slice(0,-3),el('small',{},amount.slice(-3)));
    gain.className='pt-gain '+tone(gainValue);text(gain,change(gainValue)+' ('+percent(gainValue,b.initial)+')');
    text(power,money(v.available));today.className=tone(day);text(today,change(day));
    goal.hidden=b.challenge==='Standard';
    if(!goal.hidden){
      text(goalText,b.challenge+' · '+challenge(b,ctx.benchmark(),Date.now(),replay()));
      text(desc,exercise[b.challenge]);
    }
    risk.hidden=!v.exposure;
    text(risk,(v.marginCall?'Margin call · ':'')+b.leverage+'× · Exposure '+money(v.exposure)+' · Cushion '+money(v.value-v.required));
    risk.classList.toggle('down',v.marginCall);
    text(title,label(id)+' ⌄');text(last,q?price(q.price):'—');
    title.title=replay()?'Choose another replay':'Choose a stock, ETF or cryptocurrency';
    const previous=priceBars.at(-2)?.[1];
    move.className='pt-move '+tone(previous&&q?q.price-previous:0);
    text(move,q&&previous?percent(q.price-previous,previous)+' · 1m':'');
    move.hidden=!previous||!q||priceBars.at(-1)[0]-priceBars.at(-2)[0]!==60000;
    active.hidden=!p;
    if(p){
      const pl=p.qty*(p.mark-p.avg);
      active.className='pt-active '+tone(pl);
      text(active,(p.qty>0?'Long ':'Short ')+Math.abs(p.qty)+' · '+change(pl)+' open P&L');
    }
    tapeList.hidden=replay()||!ctx.prints().length;
    if(!tapeList.hidden) updatePrints();
    const delay=q?Math.max(0,Math.round((Date.now()-q.at)/1000)):0;
    const src=replay()?ctx.blind()?'Blind replay':tape.date+' · '+tape.source:blocker||q.source+' · '+delay+'s';
    text(source,src);source.classList.toggle('pt-ready',!blocker);
    text(spread,q?.bid?'Bid '+price(q.bid)+' · Ask '+price(q.ask):q?b.spread+' bps spread':'');
    key.hidden=!!(replay()||store.state.key||!id.startsWith('stock:'));
    const noHistory=!replay()&&!store.state.chartKey&&id.startsWith('stock:');
    const note=ctx.done()?'All positions closed. Open Results to review.':ctx.historyError()|| (noHistory?'Chart builds from live trades. Add Twelve Data in Settings for earlier bars.':'');
    text(notice,note);notice.hidden=!note||note===src;
    for(const [s,btn] of Object.entries(sides)){
      btn.hidden=!p?s==='sell'||s==='cover':p.qty>0?s==='short'||s==='cover':s==='buy'||s==='sell';
      btn.disabled=!!blocker;
    }
    chart.update({id,bars:priceBars,fills:b.fills,orders:b.orders,position:p,blind:ctx.blind()});
    updateLists(b);
    if(replay()) text(blurb,'Replay uses one-minute bars. The exact price path within each bar is unknown. Positions close on the final bar.');
    else text(blurb,'Keep Trade open and connected. Orders require a price from the last 15 seconds. US regular hours · Crypto 24/7.');
  }
  $('bar').append(bar);
  return {node,update,reset,destroy:()=>{bar.remove();chart.destroy();}};
}
