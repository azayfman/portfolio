import {tradingExport} from './trading-export.js';
import {$,el,button,icon,store,toast,link,app} from './core.js';
import {price,money,percent,tone,change} from './math.js';
import {openSheet,closeSheet} from './sheet.js';
import {actions,totals,trailing,flatten,liquidation,riskLock,protect} from './practice-engine.js';
import {exercise,challenge,isExtended,extendedHours,accountName,oneTapActive,oneTapEstimate,oneTapOrder} from './practice-account.js';
import {practiceChart} from './practice-chart.js';
import {artificialView} from './artificial-view.js';
import {marketTools} from './practice-market.js';
import {stockSession} from './market.js';
import {practiceStats,equityWidget} from './practice-stats.js';
import {ticket,chartOrder,protection,exitPlan,exitSummary,row,pair,options,hint,pnl,number,field,errorBox,quoteInfo} from './practice-ticket.js';
import {choose,replaySetup,setup,oneTapSetup} from './practice-setup.js';
import {states,rules} from './strategies.js';
import {headlines,ago} from './news.js';
import {labels,phase} from './events.js';

const div=cls=>el('div',{class:'pt-'+cls});
const set=(node,key,value)=>{if(node[key]!==value) node[key]=value;};
const text=(node,s)=>set(node,'textContent',s);
const attr=(node,key,value)=>{if(node.getAttribute(key)!==value) node.setAttribute(key,value);};
const small=(s,fn)=>button(s,fn,'pt-link');
const easternTime=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const time=at=>easternTime.format(at)+' ET';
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
function alerts(ctx){
  const {id,book}=ctx.run(),level=number(),direction=options(['At or above','At or below']),error=errorBox();
  const list=book.alerts||[];
  function add(){
    try{
      const target=level.valueAsNumber,above=direction.selectedIndex===0;
      if(!(target>0&&target<=1e10)) throw Error('Enter a positive price.');
      ctx.edit((d,r)=>{
        const items=r.book.alerts??=[];
        if(items.some(a=>a.id===id&&a.above===above&&a.target===target)) throw Error('Alert already set.');
        if(items.length>=20) throw Error('Remove an alert before adding another.');
        items.push({id,above,target});
      });
      closeSheet();toast('Price alert saved');
    }catch(e){error.textContent=e.message;}
  }
  openSheet('Price alerts',el('div',{class:'pt-form'},
    hint('Alerts fire once on an eligible trade while the app is visible. Enable sounds in Trading settings.'),
    pair(field(ctx.label(id),direction),field('Price ($)',level)),error,button('Add alert',add,'primary'),
    list.map(a=>row(el('b',{},ctx.label(a.id)+(a.above?' ≥ ':' ≤ ')+price(a.target)),small('Remove',()=>{
      try{
        ctx.edit((d,r)=>{r.book.alerts=r.book.alerts.filter(x=>x.id!==a.id||x.above!==a.above||x.target!==a.target);});
        alerts(ctx);
      }catch(e){error.textContent=e.message;}
    })))));
}
function account(ctx){
  const {book:b}=ctx.run(),v=totals(b);
  const entries={'Starting capital':b.initial,'Cash balance':b.cash,'Reserved power':v.reserved,'Available power':v.available,'Gross exposure':v.exposure,'Initial margin used':v.exposure/b.leverage,
    'Maintenance required':v.required,'Equity cushion':v.value-v.required,'Overnight costs':b.financing,'Realized P&L':b.realized,'Open P&L':v.open};
  openSheet('Margin & balances',el('div',{class:'pt-form'},Object.entries(entries).map(([k,n])=>row(k,el('b',{},money(n)))),
    hint('Buying power uses '+b.leverage+'× equity less gross exposure and reservations. Gaps can still prevent a fill. A margin call cancels orders and sells or covers enough to restore margin as prices arrive. Losses can exceed capital.'),
    hint('Opening fees are included in average cost. Marks use the last eligible trade and can be stale. Margin call estimates hold other positions fixed and exclude exit costs. Keep this app visible and connected.'),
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
    set(node,'hidden',!ctx.replay());
    if(node.hidden) return;
    const {index,tape,speed:n}=run(),done=ctx.done();
    text(clock,done?'Session complete':time(tape.bars[index][0])+' · '+(index+1)+'/'+tape.bars.length);
    set(progress,'max',tape.bars.length);set(progress,'value',index+1);
    set(controls,'hidden',done);set(finish,'hidden',done);
    set(speed,'value',String(n));text(toggle,playing()?'Pause':'Play');
  }
  return {node,update};
}
// Reviewed shortcuts are separate from the one-tap market buttons. The
// same controls move into the chart when expanded.
function orderShortcuts(ctx){
  const node=el('div',{class:'pt-order-types',role:'group','aria-label':'Order shortcuts'});
  let layout;
  function update(id,position){
    const side=position?.qty<0?'short':'buy',exit=side==='short'?'cover':'sell';
    const linked=exitPlan(position?.guard)==='oco';
    const key=id+' '+(position?side:'flat')+' '+linked;
    if(key===layout) return;
    layout=key;
    const open=(s,type)=>()=>ticket(ctx,s,id,null,type);
    const pick=(label,sub,fn)=>button([el('span',{},label),el('small',{},sub)],fn,'pt-order-type',{'aria-label':label,'aria-description':sub,'aria-haspopup':'dialog'});
    node.replaceChildren(
      pick(actions[side]+' limit',position?'Add':'Entry',open(side,'Limit')),
      ...(position?[
        pick(actions[exit]+' limit','Take profit',open(exit,'Limit')),
        pick('Stop loss','Stop market',open(exit,'Stop')),
        pick('OCO',linked?'Active':'Link exits',()=>protection(ctx,id,true))
      ]:[
        pick('Stop market','Buy stop',open('buy','Stop')),
        pick('Bracket','Entry + OCO',open('buy','Bracket'))
      ]));
  }
  return {node,update};
}
export function workspace(ctx){
  const {run,replay,edit,quote,block,label}=ctx;
  const chart=practiceChart({
    onPrice:(id,level)=>chartOrder(ctx,id,level),
    guideEnabled:ctx.state().patternGuide===true,guideHistory:ctx.guideHistory,
    guideHorizon:ctx.state().patternHorizon,
    saveGuide(enabled,horizon){
      try{edit(data=>{data.patternGuide=enabled;data.patternHorizon=horizon;});if(!enabled) ctx.cancelArchive();}
      catch(e){toast(e.message);return false;}
    }
  }),player=replayControls(ctx),curve=equityWidget(),tools=marketTools(ctx,focus);
  const accountLine=div('account'),equity=div('amount'),gain=div('gain'),power=el('b'),today=el('b'),risk=div('risk');
  const tool=(label,path,fn)=>button([icon(path),el('span',{},label)],fn,'pt-tool',{'aria-label':label,title:label});
  const settings=tool('Settings','M3 7h9m5 0h4M3 17h4m5 0h9M12 7a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0M7 17a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0',()=>setup(ctx));
  const results=tool('Results','M3 3v18h18M8 16v-4m5 4V8m5 8V4',()=>{
    const {id,book}=run();
    openSheet('Results',practiceStats({book,blind:ctx.blind(),bars:ctx.bars(),id,mode:ctx.state().mode,benchmark:ctx.benchmark(),edit:ctx.edit,exportPDF:()=>tradingExport(ctx,'manual')}));
  });
  let spectator;
  function watchBot(){
    if(spectator) return;
    reset();ctx.spectate([]);
    tools.morning.update(Date.now());
    spectator=artificialView(ctx,tools.morning);
    node.classList.add('bot-open');node.append(spectator.node);
    actionsBar.hidden=true;
    for(const chip of [live,past,art]) attr(chip,'aria-pressed',String(chip===art));
    update();scrollTo(0,0);
  }
  function switchTo(mode){
    if(spectator){
      spectator.destroy();spectator.node.remove();spectator=null;
      node.classList.remove('bot-open');actionsBar.hidden=false;
      if(location.hash==='#artificial') window.history.replaceState(null,'',location.pathname+location.search);
      ctx.spectate(null);ctx.restart();update();scrollTo(0,0);
    }
    if(mode===ctx.state().mode) return;
    if(!ctx.state()[mode]) return replaySetup(ctx);
    try{edit(data=>{data.mode=mode;});ctx.restart();}catch(e){toast(e.message);}
  }
  const live=button('Live',()=>switchTo('live'),'pt-chip'),past=button('Replay',()=>switchTo('replay'),'pt-chip');
  const art=button('Artificial',watchBot,'pt-chip');
  const mode=el('div',{class:'pt-mode'},live,past,art);
  const actionsBar=el('div',{class:'pt-tools'},results,settings);
  const bar=el('div',{class:'pt-toolbar'},mode,actionsBar);
  const title=button('Market',()=>replay()?replaySetup(ctx):choose(ctx,tools.morning),'pt-symbol');
  const last=div('price'),spread=div('spread'),source=div('source'),notice=div('notice');
  const goal=div('goal'),desc=hint(''),goalText=el('b');
  goal.append(goalText,desc);
  const owner=hint(''),goalProgress=hint(''),gapMessage=hint('');
  const gap=el('div',{class:'pt-gap'},gapMessage,small('Dismiss',ctx.ack));
  const history=el('details',{class:'pt-curve'},el('summary',{},'Equity history'),curve.node);
  history.ontoggle=()=>{if(history.open) curve.update(run().book);};
  accountLine.append(el('div',{},owner,small('Equity',()=>account(ctx)),equity,gain),
    el('div',{},hint('Buying power'),power,hint('Session P&L'),today));
  const presetKey=p=>p?.enabled?[p.mode,p.amount,p.sell,p.id].join('/') : '';
  let shown,pressed,lastTap;
  function sideClick(side,event){
    const {id,book}=run(),snapshot=event.detail&&pressed?.side===side?pressed.shown:shown;
    pressed=null;
    if(!snapshot||snapshot.id!==id) return;
    const tick=performance.now();
    // Suppress a second tap on the same action, without delaying the first.
    if(lastTap?.id===id&&tick-lastTap.at<350&&(lastTap.side===side||lastTap.side==='sell'&&side==='short')) return;
    if(!snapshot.direct||!['buy','sell'].includes(side)) return ticket(ctx,side,id);
    try{
      const reason=block(id);
      if(reason) throw Error(reason);
      if(!oneTapActive(book,id)||snapshot.key!==presetKey(book.oneTap)) throw Error('Order settings changed. Check the buttons and tap again.');
      const q=quote(id),live=!replay(),now=live?Date.now():q.at;
      const result=ctx.transact(r=>oneTapOrder(r.book,side,id,q,now,live,snapshot));
      lastTap={side,id,at:tick};
      ctx.notify([result]);
    }catch(e){toast(e.message);}
  }
  const sides=Object.fromEntries(Object.keys(actions).map(side=>{
    const btn=button(actions[side],e=>sideClick(side,e),side==='buy'||side==='cover'?'primary':'secondary pt-sell');
    btn.onpointerdown=()=>{pressed={side,shown};};
    btn.onpointercancel=()=>{pressed=null;};
    btn.onkeydown=e=>{if(e.repeat&&(e.key==='Enter'||e.key===' ')) e.preventDefault();};
    return [side,btn];
  }));
  const preset=button([icon('M13 2 4 14h7l-1 8 10-12h-8z'),el('span',{},'One-tap')],()=>oneTapSetup(ctx),'pt-preset',
    {'aria-label':'One-tap trading','aria-haspopup':'dialog'});
  const buyTicket=small('Buy ticket',()=>ticket(ctx,'buy',run().id));
  const sellTicket=small('Sell ticket',()=>ticket(ctx,'sell',run().id));
  const reviewed=el('div',{class:'pt-reviewed'},hint('Market'),buyTicket,sellTicket);
  const active=div('active'),shortcuts=orderShortcuts(ctx);
  const exit=button('Close position',quickExit,'pt-link');
  const action=el('div',{class:'pt-action'},pair(...Object.values(sides),preset),shortcuts.node,reviewed,row(active,exit));
  chart.setActions(action);
  const alarms=small('Alerts',()=>alerts(ctx));
  const headlinesBtn=small('News & rumors',()=>news(ctx)),studies=small('Minute signals',()=>signals(ctx));
  const key=small('Set up stock prices →',()=>app.go('settings','prices'));
  const move=el('b'),priceLine=row(title,move,last),prints=div('prints');
  const tapeList=el('details',{class:'pt-tape'},el('summary',{},'Time & sales'),prints,
    hint('Latest observed trades, newest first. Polling can skip trades. Colors show movement from the preceding price.'));
  const quoteLine=el('div',{class:'pt-quote'},el('div',{},priceLine,row(source,spread)),action);
  const market=el('section',{class:'pt-market'},player.node,quoteLine,key,
    chart.node,row(studies,alarms,headlinesBtn),notice,tools.node,tapeList);
  let lastPrint;
  const sizeFormat=new Intl.NumberFormat('en-US',{maximumFractionDigits:8});
  const printTime=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
  function updatePrints(){
    if(!tapeList.open||replay()||lastPrint===ctx.prints()[0]) return;
    // Newest first. Retain the rows already displayed in the rolling tape.
    const items=ctx.prints(),seen=items.indexOf(lastPrint);
    lastPrint=items[0];
    if(seen<0) prints.replaceChildren(row('Time (ET)','Price','Size'));
    const added=items.slice(0,seen<0?items.length:seen);
    prints.firstChild.after(...added.map(f=>row(printTime.format(f.at),
      el('b',{class:tone(f.move)},price(f.price)),f.volume==null?'—':sizeFormat.format(f.volume))));
    while(prints.childElementCount>items.length+1) prints.lastChild.remove();
  }
  tapeList.ontoggle=updatePrints;
  const positions=div('positions'),pending=div('orders'),recent=div('recent');
  function closeNow(b,id,reason){
    if(block(id)) throw Error(label(id)+' · '+block(id));
    if(!replay()&&isExtended(id,Date.now())) throw Error('Use a limit order outside regular hours.');
    const q=quote(id);
    if(!b.positions[id]) throw Error('Position already closed.');
    return flatten(b,id,q,reason,replay()?q.at:Date.now());
  }
  function quickExit(){
    const {id,book}=run();
    if(book.confirmClose!==false&&!confirm('Close '+label(id)+' at market and cancel all its orders?')) return;
    try{
      exit.disabled=true;
      ctx.notify([ctx.transact(r=>closeNow(r.book,id,'Quick exit'))]);
    }catch(e){toast(e.message);exit.disabled=false;}
  }
  function shortcut(e){
    if(spectator||!run().book.shortcuts||e.defaultPrevented||e.repeat||e.metaKey||e.altKey||e.ctrlKey||
      e.target.closest?.('input,textarea,select,[contenteditable]')||document.querySelector('dialog[open]')) return;
    const control={b:sides.buy,s:e.shiftKey?sides.short:sides.sell,c:sides.cover,x:exit}[e.key.toLowerCase()];
    if(!control||control.disabled||control.hidden) return;
    e.preventDefault();
    if(control===exit) control.click();
    else ticket(ctx,Object.keys(sides).find(side=>sides[side]===control),run().id);
  }
  function exitAll(){
    if(!confirm('Cancel all orders and close all positions at market?')) return;
    try{
      const events=ctx.transact(({book:b})=>{
        b.orders=[];
        return Object.keys(b.positions).map(id=>closeNow(b,id,'Close all'));
      });
      ctx.notify(events);
    }catch(e){toast(e.message);}
  }
  const close=small('Close all',exitAll);
  const blurb=hint('');
  const sidebar=el('section',{class:'pt-side'},goal,goalProgress,row(el('h3',{},'Positions'),close),positions,
    el('h3',{},'Open orders'),pending,el('h3',{},'Latest fills'),recent,blurb);
  const error=el('p',{class:'error',role:'alert'});
  const reminder=hint('Switch to Live for the 9 AM report.');
  const overview=el('div',{class:'pt-overview'},accountLine,history,risk,reminder,tools.morning.node);
  const node=el('div',{class:'practice'},error,gap,overview,el('div',{class:'pt-desk'},market,sidebar));
  let listKey='',orderKey='',fillKey='',marks=[],lastChart=[];
  function reset(){pressed=lastTap=shown=null;tools.reset();chart.collapse();lastChart=[];listKey=orderKey=fillKey='';lastPrint=null;prints.replaceChildren();}
  function focus(id){
    try{edit((d,r)=>{r.id=id;});ctx.restart();scrollTo(0,0);}catch(e){toast(e.message);}
  }
  function position(id){
    const {qty,avg,guard:g}=run().book.positions[id], gain=el('b'),mark=hint(''),exits=hint('');
    marks.push(v=>{
      const p=run().book.positions[id],d=p.qty*(p.mark-p.avg);
      text(gain,change(d));set(gain,'className',tone(d));
      text(mark,(qty>0?'Long ':'Short ')+Math.abs(qty)+' · Avg '+price(avg)+' · '+price(p.mark)+(block(id)?' last mark':''));
      const liq=liquidation(run().book,id,v);
      text(exits,[g?.stop&&'Stop '+price(g.stop),g?.take&&'Take profit '+price(g.take),g?.trail&&'Trail '+price(trailing(p)),
        liq&&'Margin call near '+price(liq)].filter(Boolean).join(' · '));
    });
    const side=qty>0?'sell':'cover';
    return el('div',{class:'pt-record'},row(replay()?el('b',{},label(id)):small(label(id),()=>focus(id)),gain),
      mark,exits,row(small(g?'Edit exits':'Add exits',()=>protection(ctx,id)),small(actions[side]+' '+label(id),()=>ticket(ctx,side,id))));
  }
  function linkedRow(id,p){
    const side=p.qty>0?'Sell':'Cover',plan=exitPlan(p.guard);
    const title=plan==='oco'?'OCO':plan==='take'?'Take-profit limit':'Stop loss';
    return el('div',{class:'pt-record pt-linked'},
      row(el('b',{},title+' · '+label(id)),small('Manage',()=>protection(ctx,id))),
      hint(side+' '+Math.abs(p.qty)+' · '+exitSummary(p.guard)),
      hint((plan==='oco'?'One cancels the other · ':'')+'Until closed or removed'));
  }
  function orderRow(o){
    const cancel=small('Cancel',()=>{
      try{
        ctx.transact(r=>{
          const index=r.book.orders.findIndex(x=>x.num===o.num);
          if(index<0) throw Error('Order already changed. Review open orders.');
          r.book.orders.splice(index,1);
        });
      }catch(e){toast(e.message);}
    });
    const modify=o.kind!=='Market'&&!o.partial&&!o.activated&&small('Edit',()=>ticket(ctx,o.side,o.id,o));
    return el('div',{class:'pt-record'},row(el('b',{},actions[o.side]+' '+o.qty+' '+label(o.id)),modify,cancel),
      hint([(o.kind==='Stop'?'Stop market':o.kind)+(o.target?' '+price(o.target):''),o.partial?'Remaining':o.activated?'Triggered':o.readyAt>Date.now()?'Queued':'Working',
        o.expires?'Day':'GTC',o.extended&&'Extended'].filter(Boolean).join(' · ')),
      o.bracket&&hint((exitPlan(o.bracket)==='oco'?'Bracket · OCO':'Linked exit')+' on fill · '+exitSummary(o.bracket)));
  }
  function updateLists(b,v){
    const ids=Object.keys(b.positions);
    const next=JSON.stringify(ids.map(id=>{
      const {qty,avg,guard:g}=b.positions[id];
      return [id,qty,avg,g?.trail,g?.stop,g?.take];
    }));
    if(listKey!==next){
      listKey=next;marks=[];close.hidden=!ids.length;
      positions.replaceChildren(...(ids.length?ids.map(position):[hint('No open positions.')]));
    }
    marks.forEach(fn=>fn(v));
    const orders=next+JSON.stringify(b.orders.map(o=>[o.num,o.qty,o.activated,o.readyAt>Date.now()]));
    if(orderKey!==orders){
      orderKey=orders;
      const rows=b.orders.map(orderRow);
      for(const id of ids) if(b.positions[id].guard) rows.push(linkedRow(id,b.positions[id]));
      pending.replaceChildren(...(rows.length?rows:[hint('No pending orders.')]));
    }
    const fills=b.fills.length+' '+!!ctx.blind();
    if(fillKey!==fills){
      fillKey=fills;
      recent.replaceChildren(...(b.fills.length?b.fills.slice(-4).reverse().map(f=>el('div',{class:'pt-record'},
        row(el('b',{},actions[f.side]+' '+f.qty+' '+label(f.id)),f.profit!=null?el('span',{},'Realized ',pnl(f.profit)):price(f.price)),
        hint(time(f.at)+' · '+f.reason+(f.liquidity?' · '+f.liquidity:'')+' · '+price(f.price)+(f.partial?' · Partial':'')+(f.ambiguous?' · Path dependent':'')+(f.catchUp?' · 1m estimate':'')),
        f.gross!=null&&hint('Gross '+money(f.gross)+' · Fees '+price(f.fee)+' · Net P&L '+change(f.net,Math.abs(f.net)<.01)))):[hint('No fills yet.')]));
    }
  }
  function update(){
    if(spectator){tools.morning.update(Date.now());spectator.update();return;}
    attr(art,'aria-pressed','false');
    const {id,book:b,tape}=run(),v=totals(b),q=quote(id),p=b.positions[id],blocker=block(id),day=v.value-(b.dayBase??b.initial);
    const priceBars=ctx.bars(),gainValue=v.value-b.initial;
    set(error,'hidden',!ctx.error());text(error,ctx.error());
    attr(live,'aria-pressed',String(!replay()));attr(past,'aria-pressed',String(replay()));
    player.update();set(headlinesBtn,'hidden',replay());set(alarms,'hidden',replay());
    set(gap,'hidden',!ctx.gap());text(gapMessage,ctx.gap());
    text(owner,ctx.state().others?.length?accountName(ctx.state()):'');
    if(history.open) curve.update(b);
    set(reminder,'hidden',!replay()||location.hash!=='#premarket');
    tools.update();
    text(goalProgress,b.goal>0?'Profit target · '+change(gainValue)+' of '+money(b.goal)+(gainValue>=b.goal?' · Reached':''):'');
    text(alarms,'Alerts'+(b.alerts?.length?' ('+b.alerts.length+')':''));
    const amount=money(v.value);
    if(equity.textContent!==amount) equity.replaceChildren(amount.slice(0,-3),el('small',{},amount.slice(-3)));
    set(gain,'className','pt-gain '+tone(gainValue));text(gain,change(gainValue)+' ('+percent(gainValue,b.initial)+')');
    text(power,money(v.available));set(today,'className',tone(day));text(today,change(day));
    set(goal,'hidden',b.challenge==='Standard');
    if(!goal.hidden){
      text(goalText,b.challenge+' · '+challenge(b,ctx.benchmark(),Date.now(),replay(),v));
      text(desc,exercise[b.challenge]);
    }
    const lock=riskLock(b,v);
    set(risk,'hidden',!v.exposure&&!v.reserved&&!lock);
    text(risk,[lock,b.liquidating?'Liquidation pending':v.marginCall&&'Margin call',b.leverage+'×',v.exposure&&'Exposure '+money(v.exposure),
      v.reserved&&'Reserved '+money(v.reserved),'Cushion '+money(v.value-v.required)].filter(Boolean).join(' · '));
    risk.classList.toggle('down',!!lock||v.marginCall);
    text(title,label(id)+' ⌄');text(last,q?price(q.price):'—');
    set(title,'title',replay()?'Choose another replay':'Choose a stock, ETF or cryptocurrency');
    const previous=priceBars.at(-2)?.[1];
    set(move,'className','pt-move '+tone(previous&&q?q.price-previous:0));
    text(move,q&&previous?percent(q.price-previous,previous)+' · 1m':'');
    set(move,'hidden',!previous||!q||priceBars.at(-1)[0]-priceBars.at(-2)[0]!==60000);
    set(active,'hidden',!p);set(exit,'hidden',!p);
    set(exit,'disabled',!!blocker||!replay()&&isExtended(id,Date.now()));
    if(p){
      const pl=p.qty*(p.mark-p.avg);
      set(active,'className','pt-active '+tone(pl));
      text(active,(p.qty>0?'Long ':'Short ')+Math.abs(p.qty)+' · Avg '+price(p.avg));
      text(exit,'Close '+label(id)+' · '+change(pl));
      attr(exit,'aria-label','Close '+label(id)+' position');
    }
    set(tapeList,'hidden',replay()||!ctx.prints().length);
    if(!tapeList.hidden) updatePrints();
    const delay=q?Math.max(0,(Date.now()-q.at)/1000).toFixed(1):0;
    const src=replay()?ctx.blind()?'Blind replay':tape.date+' · '+tape.source:blocker||q.source+' · '+delay+'s'+(isExtended(id,Date.now())?' · '+stockSession(Date.now()):'');
    text(source,src);source.classList.toggle('pt-ready',!blocker);
    text(spread,quoteInfo(b,q));
    set(key,'hidden',!!(replay()||store.state.key||!id.startsWith('stock:')));
    const noHistory=!replay()&&!store.state.chartKey&&id.startsWith('stock:');
    const note=p?.pendingExit?p.pendingExit+' triggered · waiting for executable depth':ctx.done()?'All positions closed. Open Results to review.':ctx.historyError()|| (noHistory?'Chart builds from live trades. Add Twelve Data in Settings for earlier bars.':'');
    text(notice,note);set(notice,'hidden',!note||note===src);
    shortcuts.update(id,p);
    const enabled=oneTapActive(b,id),direct=enabled&&!(p?.qty<0)&&(replay()||!isExtended(id,Date.now()));
    shown={id,quote:q,held:p?.qty??0,key:presetKey(b.oneTap),direct};
    if(direct&&q?.depth&&!blocker) shown.prices={
      buy:oneTapEstimate(b,'buy',id,q,v).price,
      sell:oneTapEstimate(b,'sell',id,q,v).price
    };
    const config=b.oneTap;
    const size=direct?(config.mode==='dollars'?'$'+config.amount:config.mode==='power'?config.amount+'%':config.amount):'';
    text(sides.buy,direct?'Buy '+size:'Buy');
    text(sides.sell,direct?'Sell '+config.sell+'%':'Sell');
    set(reviewed,'hidden',!direct);
    set(sellTicket,'hidden',!p);
    attr(preset,'data-active',String(direct));
    attr(preset,'title',direct?'One-tap market orders on':enabled?'One-tap unavailable for this order':'Set up one-tap trading');
    for(const [s,btn] of Object.entries(sides)){
      const excluded=!p?s==='sell'||s==='cover':p.qty>0?s==='short'||s==='cover':s==='buy'||s==='sell';
      set(btn,'hidden',excluded||s==='short'&&!!(b.noShort||b.cashOnly));
      set(btn,'disabled',!!blocker||!!lock&&(s==='buy'||s==='short'));
    }
    // The clock, other holdings and scanner quotes still refresh the desk.
    // Only redraw the chart for an active print, history load or book change.
    const guideBlock=blocker||lock||(b.liquidating||v.marginCall?'Liquidation pending':
      p?.pendingExit?'Exit pending':b.orders.some(o=>o.id===id&&(o.kind==='Market'||o.activated))?'Order pending':'');
    const shortBars=ctx.seconds();
    const chartState=[id,b,shortBars.length&&shortBars,b.orders.length,b.fills.length,q?.at,q?.price,
      replay()?run().index:q?.depth?q.tradeId:q,!replay()&&priceBars.length&&priceBars];
    if(lastChart.length&&chartState.every((value,i)=>value===lastChart[i])) chart.source(src,guideBlock,v.available>0);
    else chart.update({id,guideBlock,canBuy:v.available>0,book:b,bars:priceBars,seconds:shortBars,source:src,label:label(id),replay:replay(),
      fills:b.fills,orders:b.orders,position:p,blind:ctx.blind(),onProtect:(guard,original)=>ctx.transact(r=>{
        const current=r.book.positions[id];
        if(r.id!==id||!current||current.qty!==original.qty||(current.tradeId??current.at)!==(original.tradeId??original.at))
          throw Error('Position changed. Review exits.');
        protect(r.book,id,guard);
      })});
    lastChart=chartState;
    updateLists(b,v);
    if(replay()) text(blurb,'One-minute replay · '+(b.replayPath==='favorable'?'Higher':'Lower')+' equity path when uncertain. '+(b.ambiguousBars||0)+' ambiguous bars. All positions close on the final bar.');
    else text(blurb,'Monitoring continues across app screens. On return, available 1m candles estimate missed exits. Entries and alerts need live prices. Price limit '+(b.maxAge??5)+'s · US '+(extendedHours(b)?'extended limits':'regular hours')+' · Crypto 24/7.');
  }
  $('bar').append(bar);
  if(location.hash==='#artificial') queueMicrotask(()=>{if(node.isConnected) watchBot();});
  document.addEventListener('keydown',shortcut);
  return {node,update,reset,destroy:()=>{
    document.removeEventListener('keydown',shortcut);
    spectator?.destroy();bar.remove();tools.destroy();chart.destroy();curve.destroy();
  }};
}
