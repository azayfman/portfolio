import {tradingExport} from './trading-export.js';
import {sessionRecord} from './practice-account.js';
import {el,button,store,app} from './core.js';
import {money,price,percent,change,tone} from './math.js';
import {minuteBars} from './practice-feed.js';
import {lastClosed,marketDay,stockSession} from './market.js';
import {totals} from './practice-engine.js';
import {ruleNames,liveRule,replayStocks as liquid,exitStats,tradeConsistency,botAccount,replayAccount,historicalStep,holding,stockName} from './artificial.js';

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
  const journal=el('details',{open:matchMedia('(min-width:1000px)').matches},count,log);
  const settings=button('Set up stock prices →',()=>app.go('settings','prices'),'pt-link');
  const rule=menu('Replay entry rule',Object.entries(ruleNames).filter(([key])=>!['staged','timed','filtered','retest'].includes(key)));
  const chooseRule=row(el('label',{for:'bot-rule'},'Replay rule'),rule);
  rule.id='bot-rule';rule.value='breakout';
  const exitPlan=menu('Agreement exit plan',[['agreement','Original'],['staged','Staged'],['timed','Timed']]);
  exitPlan.id='bot-exit-plan';
  const chooseExit=row(el('label',{for:exitPlan.id},'Exit plan'),exitPlan);
  const market=menu('Agreement market filter',[['off','Off'],['rising','Rising only']]);
  market.id='bot-market-filter';
  const chooseMarket=row(el('label',{for:market.id},'Market filter'),market);
  const filtered=()=>rule.value==='agreement'&&market.value==='rising';
  const timing=menu('Agreement entry timing',[['filtered','Standard'],['retest','Retest']]);
  const delay=menu('Entry delay',[[0,'None'],[1,'1 minute'],[2,'2 minutes']]);
  const extra=menu('Extra slippage per market fill',[[0,'None'],[5,'+0.05%'],[10,'+0.10%'],[15,'+0.15%']]);
  function setting(control,id,label){
    control.id=id;
    return row(el('label',{for:id},label),control);
  }
  const chooseTiming=setting(timing,'bot-timing','Entry timing');
  const stressLabel=el('summary');
  const stress=el('details',{class:'bot-execution'},stressLabel,
    setting(delay,'bot-delay','Entry delay'),setting(extra,'bot-slippage','Extra slippage'),
    hint('Entry delay starts after the signal or retest. Extra slippage applies to each market fill, including stops. Both settings restart this day and apply to both columns in Compare four days.'));
  const scenario=()=>replayAccount(Number(delay.value),Number(extra.value));
  const assumptions=()=>[+delay.value?delay.selectedOptions[0].textContent+' delay':'',
    +extra.value?extra.selectedOptions[0].textContent+' slippage':''].filter(Boolean).join(' · ');
  const selectedRule=()=>filtered()?timing.value:rule.value==='agreement'?exitPlan.value:rule.value;
  const ruleHint=hint('');
  // A fixed historical reference, separate from the four bundled days and
  // from the user's account. See Offline comparisons in the README.
  const reference=el('details',{},el('summary',{},'Without the four biggest wins'),
    hint('All three plans lost money in the independent follow-up. Each figure removes that plan’s four largest net wins.'),
    el('b',{},'Jul 2021 – Aug 2022 · 295 sessions'),
    hint('158 identical entries with completed exits in all three plans. Two dates with missing exits were set aside.'),
    ...[['Original',-445.10],['Staged',-324.14],['Timed',-648.47]].map(([label,v])=>row(label,el('b',{class:tone(v)},change(v)))),
    hint('Staged cut the average loss from $32.63 to $22.53 and held losing trades 87 minutes less on average. It also reduced wins from 89 to 66.'),
    el('b',{},'Sep 2022 – Sep 2023 · 271 sessions'),
    hint('143 closed trades per plan. WFC had no closing price on March 13, 2023 and is excluded.'),
    ...[['Original',-163.24],['Staged',-157.84],['Timed',41.38]].map(([label,v])=>row(label,el('b',{class:tone(v)},change(v)))),
    hint('Timed was developed after this second period had been examined. Adding 0.05% slippage per market fill turned its $41.38 gain into a $76.82 loss.'),
    hint('Each day started with $10,000. Figures include modeled costs. Reconstructed morning lists, later stock listings and missing prices limit these tests.'));
  const filterResults=el('details',{},el('summary',{},'Rising only · 377-session test'),
    hint('Jan 2020 – Jun 2021 · Dates held back from the filter search. Each day started with $10,000. Both versions used the same Staged exits and modeled trading costs.'),
    row('Staged · 214 trades',el('b',{class:'up'},change(217.48))),
    row('Rising only · 69 trades',el('b',{class:'up'},change(303.05))),
    hint('Removing each version’s four best trades left Staged up $3.38 and Rising only up $91.50. Rising only had 10 profitable months out of 18.'),
    hint('On days the eight-stock basket fell at least 0.5%, trades dropped from 63 to 12. Those 12 still contributed $282.20 before removing wins.'),
    hint('Without the four biggest wins, 0.05% extra slippage per market fill left $11.15. Delaying entries one minute produced a $103.61 loss. Results depend on timing, the stock list and available prices.'));
  // Fixed historical replays, independent of the four bundled examples.
  // Key = minutes of entry delay / additional bps per market fill.
  // Each pair is Standard and Retest net without that strategy's four
  // best trades. Order is 2018–19, 2020–Jun 2021, Jul 2021–Mar 2026.
  const stressHistory={
    '0/0':[-331.31,-284.59,91.5,49.3,1026.78,1393.48],
    '0/5':[-469.88,-405.6,11.15,-10.62,580.8,1076.88],
    '0/10':[-574.13,-482.41,-154.41,-61.12,315.72,914.44],
    '0/15':[-659.15,-553.9,-413.6,-149.84,3.52,624.49],
    '1/0':[-312.9,-340.95,-103.61,-17.37,1070.07,1320.3],
    '1/5':[-429.45,-434.27,-162.56,-40.16,723.26,1073.56],
    '1/10':[-533.38,-503.41,-219.68,-58.67,305.82,795.73],
    '1/15':[-713.53,-576.66,-416.82,-153.61,11.16,525.35],
    '2/0':[-447.94,-367.2,-214.32,4.54,1046.03,1273.24],
    '2/5':[-559.9,-473.59,-289.91,-43.83,689.01,1035.16],
    '2/10':[-637.78,-530.65,-322.81,-62.64,390.18,781.94],
    '2/15':[-725.81,-602.19,-383.72,-133.93,29.39,525.98]
  };
  const historicalTable=el('div',{class:'bot-history','aria-live':'polite'});
  const historicalHint=hint('');
  const retestResults=el('details',{},el('summary',{},'Retest without the four biggest wins'),
    historicalHint,historicalTable,
    hint('Both versions lost money in all 12 execution scenarios over 503 previously unused sessions in 2018–19. Retest reduced losses in 10.'),
    hint('The next 377 sessions had been examined before. The final period was used to choose the rules and excludes four previously identified winning dates in 2025.'),
    hint('Each row also drops each version’s four largest net wins. Daily accounts started at $10,000. Trading costs, later listings and reconstructed stock lists affect these figures. Results vary across periods.'));
  function showStress(){
    const values=stressHistory[delay.value+'/'+extra.value];
    const labels=['2018–19','Jan 2020 – Jun 2021','Jul 2021 – Mar 2026'];
    text(historicalHint,'Historical net · '+(assumptions()||'Base costs')+'. Change Execution to compare fills.');
    historicalTable.replaceChildren(...['Period','Standard','Retest'].map(t=>el('b',{},t)),
      ...labels.flatMap((label,i)=>[el('span',{},label),
        ...values.slice(i*2,i*2+2).map(n=>n==null?el('span',{},'No exit'):el('b',{class:tone(n)},change(n)))]));
  }
  const comparisonPlan=()=>exitPlan.value==='timed'?'timed':'staged';
  function showRule(){
    const agreement=rule.value==='agreement';
    chooseMarket.hidden=chooseExit.hidden=!agreement;
    chooseTiming.hidden=!filtered();
    const retest=selectedRule()==='retest';
    reference.hidden=!agreement||filtered();
    filterResults.hidden=!filtered()||retest;
    retestResults.hidden=!retest;
    if(retest) showStress();
    text(stressLabel,'Execution · '+(assumptions()||'Base costs'));
    if(!agreement) reference.open=false;
    text(ruleHint,retest?
      'Retest uses Rising only and Staged. When the market accelerates, wait up to two minutes for a close near the breakout. On confirmation, widen the stop and reduce shares to keep the same risk budget. Otherwise skip the trade. Slower advances use standard entries.':
      filtered()?
      'Rising only uses Staged exits. The median stock must be up at least 0.5% since the open and the 3-minute average must match or exceed the 15-minute average. A failed check keeps the bot in cash for the day.':
      agreement?
      (exitPlan.value==='timed'?'Timed gives a losing trade up to two hours before tightening the initial stop. Its profit target is 5% farther from entry than Original’s.':
        exitPlan.value==='staged'?'Staged tightens the stop after an early gain. It aims for 10% more profit per share before costs.':'Original uses a target one stop distance above entry.')+
      ' Compare Original with '+(comparisonPlan()==='timed'?'Timed':'Staged')+' on identical entries. Changing plans restarts the day.':
      'Compare with Breakout on the same eight stocks. Changing rules restarts the day.');
  }
  showRule();
  const compareButton=button('Compare four days',compare,'pt-chip');
  const scorecard=el('div',{class:'bot-comparison','aria-live':'polite'});
  const comparison=el('div',{},chooseRule,chooseExit,chooseMarket,chooseTiming,ruleHint,stress,retestResults,compareButton,scorecard,reference,filterResults);
  const track=el('div',{class:'bot-track'});
  const results=el('details',{},el('summary',{},'Performance'),track,tradingExport(ctx,'bot',historicalRecord),comparison);
  const detail=el('details',{},el('summary',{},'Strategy & risk'),
    hint('Opening strength · Replay only. The bot compares the first 30 minutes at 10 AM ET. It needs at least three eligible stocks, 65% rising and a leader up over 1%. It skips a missed window.'),
    hint('Breakout · Live waits for today’s 9 AM picks. In both modes the rule needs 65% of eligible stocks rising. It looks for a 14-minute high, a gain over 1% since observation began, a 15-minute gain over 0.4% and a close above the volume-weighted mean. A lone qualifying stock can trade.'),
    hint('Volume · Experimental replay. A breakout also needs volume above 110% of the prior 14-minute average.'),
    hint('Agreement · Experimental replay. A breakout needs two of three signals from the eligible stocks. These are the Volume test, an average gain above 1% and all stocks rising. A single stock can meet the two price tests on its own.'),
    hint('Each stock needs 15 consecutive minutes with volume, a price of at least $2 and roughly $4M traded in those minutes. Thin or erratic trading can rule it out. Only completed bars count.'),
    hint('One cash position at a time. Whole shares only, no shorting. Target risk is 0.5% of equity, including modeled costs. Exposure is capped at 50% of cash and 2% of recent average minute volume. Gaps and halts can exceed the planned loss.'),
    hint('The stop distance is the larger of 2.3% or six times the average minute range. Breakout and Opening strength target twice that distance and start trailing after a gain of one stop distance. Volume and original Agreement target one stop distance and start trailing halfway there.'),
    hint('Staged · With a $1 initial stop distance, a $0.30 gain tightens the stop to $0.10 below entry. At a $0.70 gain the stop trails $0.65 behind the close. The target is $1.10 above entry. From 150 minutes onward, a loss of $0.65 or more queues a sale. All levels scale with the initial stop distance. Only completed minutes move the stop.'),
    hint('Retest · If the 3-minute market average leads the 15-minute average by 0.10 percentage points or more, wait for a close within 15% of the original stop distance from the signal price. A quote over 30% of that distance below the signal or 50% above it cancels the entry. Confirmed trades use 1.5 times the original stop distance. The same Staged rules scale with that distance.'),
    hint('Rising only · Agreement replay checks the eight replay stocks before its first eligible entry. At least five need opening prices, 90% coverage and 15 consecutive minutes. The filter compares the median move from the open over the last 3 and 15 completed minutes. This basket can differ from the broader market.'),
    hint('Timed · With a $1 initial stop distance, take profit $1.05 above entry. A $0.55 gain starts a $0.55 trailing stop. After two hours tighten the stop to $0.80 below entry if it is still farther away. If the completed minute already closed below that level, sell at the next price.'),
    hint('At most one completed trade per day. No entries in the last 15 minutes or after a 2% daily loss. The bot seeks to close two minutes before the bell.'),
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
  const saveWarning=el('p',{class:'pt-hint',role:'alert',hidden:true});
  const stage=el('div',{class:'bot-stage'},
    row(source,dates),row(el('div',{},hint('Bot equity'),account,profit),el('div',{},stamp,status)),
    el('div',{class:'bot-plot'},row(name,last),canvas,exposure),
    controls,settings,note,saveWarning);
  const node=el('section',{class:'bot-view'},stage,
    el('div',{class:'bot-reports'},results,journal,detail,other));
  let live=false,running=false,dead=false,tapes,sim,index,library,bundled,ids=[],timer,renderKey='',logKey,waitingUntil=0,error='';
  const empty=botAccount();
  let request,download,shownLog,partial=[],trackKey,comparisonRun=0;
  const packaged=date=>library.filter(key=>key.endsWith(' '+date)&&liquid.includes(key.split(' ')[0])).map(bundled);
  const net=value=>el('b',{class:tone(value)},change(value));
  const heldFor=minutes=>minutes==null?'':minutes<1?' · <1 min':' · '+Math.round(minutes)+' min';
  function performanceRows(){
    if(!results.open||dead) return;
    const fills=current().book.fills;
    if(trackKey?.fills===fills&&trackKey.length===fills.length) return;
    trackKey={fills,length:fills.length};
    const exits=fills.filter(f=>f.closed);
    const sum=fn=>exits.reduce((a,f)=>a+fn(f),0);
    const wins=sum(f=>Number(f.profit>0));
    const groups=new Map();
    for(const f of exits){
      const label=f.botSetup||'Previous rules';
      const g=groups.get(label)||{n:0,profit:0,wins:0,exits:[]};
      g.exits.push(f);g.n++;g.profit+=f.profit;if(f.profit>0) g.wins++;
      groups.set(label,g);
    }
    track.replaceChildren(
      row(el('b',{},live?'Live · All closed trades':'This replay · Closed trades'),net(sum(f=>f.profit))),
      exits.length?hint(wins+' of '+exits.length+' profitable · '+(100*wins/exits.length).toFixed(1)+'% wins · '+money(sum(f=>(f.fee||0)+(f.entryFee||0)))+' in fees'):
        hint('No closed trades yet. Open gains and losses appear in equity.'));
    if(live) for(const [label,g] of groups){
      track.append(row(label+' · '+g.wins+'/'+g.n+' wins',net(g.profit)));
      const {wins,losses}=exitStats(g.exits);
      if(wins.count) track.append(row('Average win'+heldFor(wins.minutes),net(wins.mean)));
      if(losses.count) track.append(row('Average loss'+heldFor(losses.minutes),net(losses.mean)));
      const r=tradeConsistency(g.exits);
      if(r.withoutFour===null){
        track.append(hint('The four-win check needs at least five closed trades and four wins with this rule.'));
      }else{
        track.append(row('Without four best wins',net(r.withoutFour)),
          hint('Top four added '+money(r.largest)+'. Other trades keep their original sizes and fees.'));
      }
      if(g.n>=2) track.append(hint(r.positive+' of '+r.months+' traded months positive · '+money(-r.drawdown)+' largest drawdown at trade close · '+r.streak+' losses in the longest streak.'));
    }
  }
  results.ontoggle=performanceRows;
  function stopComparison(){
    comparisonRun++;
    if(compareButton.disabled){
      compareButton.disabled=false;scorecard.replaceChildren();
    }
  }
  async function compare(){
    if(dead||live||!library||compareButton.disabled||request) return;
    pause();paint();
    const task=++comparisonRun;
    compareButton.disabled=true;
    const agreement=rule.value==='agreement';
    const screening=filtered(),retest=selectedRule()==='retest';
    const alternative=retest?'filtered':screening?'staged':rule.value==='breakout'?'opening':rule.value;
    const second=screening?timing.value:agreement?comparisonPlan():'breakout';
    const table=el('div',{class:'bot-table'},el('b',{},'Day'),
      el('b',{},retest?'Standard':screening?'Staged':agreement?'Original':alternative==='opening'?'Opening':ruleNames[alternative]),el('b',{},retest?'Retest':screening?'Filtered':agreement?(second==='timed'?'Timed':'Staged'):'Breakout'));
    const sums=[0,0],wins=[0,0],counts=[0,0],fees=[0,0],trades=[[],[]];
    const days=[...new Set(library.map(k=>k.split(' ')[1]))].sort();
    for(const [j,value] of days.entries()){
      text(scorecard,'Comparing day '+(j+1)+' of '+days.length+'…');
      const data=packaged(value);
      table.append(el('span',{},day.format(new Date(value)).split(',')[0]));
      for(const k of [0,1]){
        const account=scenario(),b=account.book;
        for(let i=-1;i<data[0].bars.length-1;i++){
          if((i+1)%60===0){
            await new Promise(done=>setTimeout(done,0));
            if(dead||comparisonRun!==task) return;
          }
          historicalStep(account,data,i,k===1?second:alternative);
        }
        const closed=b.fills.some(f=>f.closed);
        if(closed) counts[k]++;
        trades[k].push(...b.fills.filter(f=>f.closed));
        if(b.realized>0) wins[k]++;
        sums[k]+=b.realized;
        fees[k]+=b.fills.reduce((v,f)=>v+f.fee,0);
        table.append(closed?net(b.realized):el('span',{},'Cash'));
      }
    }
    table.append(el('b',{},'Net'),...sums.map(net),el('span',{},'Fees'),...fees.map(v=>el('span',{},money(v))),el('span',{},'Wins'),...wins.map((w,k)=>el('span',{},w+' / '+counts[k])));
    const stats=trades.map(exitStats);
    for(const [side,label] of [['wins','Win'],['losses','Loss']]){
      table.append(el('span',{},'Avg '+label.toLowerCase()),
        ...stats.map(s=>s[side].count?net(s[side].mean):el('span',{},'—')),
        el('span',{},label+' hold'),...stats.map(s=>el('span',{},s[side].minutes==null?'—':Math.round(s[side].minutes)+' min')));
    }
    scorecard.replaceChildren(table);
    if(assumptions()) scorecard.append(hint('Both columns · '+assumptions()));
    if(retest) scorecard.append(hint('Both use Rising only and Staged. Retest changes the entry and risk distance only on fast advances.'));
    else if(screening) scorecard.append(hint('Staged and Filtered use the same exits. The filter only skips entries, so some dates can match.'));
    scorecard.append(hint('These four examples were used in development. Net includes fees and modeled execution costs. Each day starts with $10,000. Cash days are outside the win count.'));
    compareButton.disabled=false;
  }
  function cancelSession(){
    request?.abort();request=null;
    fetchSession.disabled=sessionDate.disabled=false;text(progress,'');
  }
  async function loadSession(){
    if(!sessionDate.reportValidity()||!sessionDate.value||live||request||!library) return;
    stopComparison();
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
  let runInfo,lastSaved;
  function historicalRecord(){
    if(!sim||(!sim.book.fills.length&&!finished())) return null;
    return {...sessionRecord(sim.book,'historical'),...runInfo,complete:finished()};
  }
  function saveRun(){
    if(!ctx.saveBotRun||!sim||lastSaved===index) return;
    const record=historicalRecord();
    if(!record) return;
    try{
      ctx.saveBotRun(record);
      lastSaved=index;saveWarning.hidden=true;
    }catch(e){
      saveWarning.hidden=false;
      text(saveWarning,'Bot history not saved. Export this run before changing sessions. '+e.message);
    }
  }
  const current=()=>live?ctx.state().artificial||empty:sim||empty;
  const universe=()=>morning.today().slice(0,16);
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
      index=historicalStep(sim,tapes,index,selectedRule());
      if(sim.book.fills.length!==before){waitingUntil=performance.now()+1800;break;}
    }
    if(finished()||sim.book.fills.length!==before) saveRun();
    if(finished()) pause();
    paint();
  }
  function toggle(){
    if(live){
      try{
        error='';
        ids=universe();
        if(!running&&!ids.length){paint();return;}
        ctx.spectate(running?[]:ids);
        running=!running;
      }catch(e){error=e.message;}
    }else if(finished()){resetHistory();play();}
    else if(running) pause();else play();
    paint();
  }
  function resetHistory(){
    if(sim&&holding(sim)) saveRun();
    pause();waitingUntil=0;renderKey='';lastSaved=null;
    tapes=dates.value==='download'?download:packaged(dates.value);
    sim=scenario();index=-1;
    runInfo={runId:crypto.randomUUID(),date:tapes[0].date,rule:selectedRule(),
      delay:+delay.value,extra:+extra.value};
    step(15);
  }
  function select(useLive){
    if(dead||live===useLive&&liveButton.hasAttribute('aria-pressed')) return;
    if(live&&running) ctx.spectate([]);
    stopComparison();comparison.hidden=useLive;trackKey=null;
    cancelSession();pause();live=useLive;error='';renderKey='';logKey=null;
    liveButton.setAttribute('aria-pressed',String(live));
    historyButton.setAttribute('aria-pressed',String(!live));
    next.hidden=speed.hidden=dates.hidden=live;
    other.hidden=live||!store.state.chartKey;
    if(live) ids=universe();
    else if(!sim&&library){resetHistory();play();}
    paint();
  }
  rule.onchange=exitPlan.onchange=market.onchange=timing.onchange=delay.onchange=extra.onchange=dates.onchange=event=>{
    if(event.target===market&&filtered()) exitPlan.value='staged';
    if(exitPlan.value!=='staged') market.value='off';
    if(!filtered()) timing.value='filtered';
    showRule();
    if(!library) return;
    stopComparison();scorecard.replaceChildren();cancelSession();resetHistory();play();paint();
  };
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
    if(live&&running&&!ctx.botRunning()) pause();
    const s=current();
    if(live&&!holding(s)&&!s.plan){
      const fresh=universe();
      if(ids.join()!==fresh.join()){
        try{if(running) ctx.spectate(fresh);ids=fresh;}catch(e){error=e.message;}
      }
    }
    const b=s.book,v=totals(b);
    const now=live?Date.now():tapes?tapes[0].bars[index][0]+60000:0;
    const open=live&&stockSession(now)==='Regular';
    const base=live&&b.day!==marketDay(now)?v.value:b.dayBase??b.initial,pnl=v.value-base;
    const held=holding(s),id=held||(live?(ids.includes(s.focus)?s.focus:ids[0]):s.focus||tapes?.[0]?.id);
    const bars=live?(ctx.series(id)||[]).filter(x=>marketDay(x[0])===marketDay(now)&&stockSession(x[0])==='Regular'):
      tapes?.find(t=>t.id===id)?.bars.slice(0,index+1)||[];
    const q=live&&ctx.botQuote(id),px=q?.price||bars.at(-1)?.[1];
    const stale=live&&(!q||now-q.at>5000);
    const saved=money(v.value);
    if(account.textContent!==saved) account.replaceChildren(saved.slice(0,-3),el('small',{},saved.slice(-3)));
    text(profit,change(pnl)+' · '+percent(pnl,base));profit.className=tone(pnl);
    text(stamp,now?clock.format(now)+' ET':'');
    const closed=!live&&finished();
    const exits=b.fills.filter(f=>f.closed&&marketDay(f.at)===marketDay(now));
    text(status,(live?!open?'Market closed':running?'Watching':'Stopped':closed?'Complete':running?'Playing':'Paused')+' · '+exits.length+' closed');
    text(name,stockName(id)||'Scanning');text(last,px?price(px)+(stale?' · '+clock.format(q?.at||bars.at(-1)[0])+' ET':''):'—');
    const pos=b.positions[held];
    const size=live?ids.length:tapes?.length||0;
    const activeRule=ruleNames[live?liveRule:selectedRule()]+(!live&&assumptions()?' · '+assumptions():'');
    text(exposure,pos?pos.qty+' shares · Stop '+price(pos.guard.stop)+' · Target '+price(pos.guard.take):
      live&&!size?'Waiting for today’s 9 AM group':'In cash · '+size+' stock'+(size===1?'':'s')+' · '+(live&&morning.today().length?'9 AM report · ':'')+activeRule);
    settings.hidden=!live||!!store.state.key;
    text(control,live?running?'Stop & exit':'Start live bot':closed?'Run again':running?'Pause':'Play');
    control.disabled=live?!running&&(!open||!ids.length||exits.length>0||!navigator.onLine||!store.state.key||!!ctx.error()):!tapes||!!request;
    next.disabled=!tapes||closed||!!request;
    const key=[id,index,live,canvas.clientWidth,canvas.clientHeight,bars.length,bars.at(-1)?.[1],b.fills.length].join('/');
    if(renderKey!==key){renderKey=key;graph(canvas,bars,b.fills.filter(f=>f.id===id));}
    text(watch,live&&!size?'No current morning picks.':'Stocks · '+(live?ids:tapes?.map(t=>t.id)||[]).map(stockName).join(', ')+(live?'':tapes===download?' · Twelve Data minute bars':' · Marilux minute bars'));
    performanceRows();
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
      !held&&!size?'No current 9 AM matches. Live entries need today’s list. You can still use Historical.':
      !running&&exits.length?'Today’s trade is complete. See Performance for results.':
      !running?(held?'Waiting for a fresh price to close the position.':'Press Start to watch the bot trade this session.'):
      stale&&(!exits.length||held)?'Waiting for a fresh price for '+stockName(id)+'. '+(ctx.status(id)||''):progressText)));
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
  return {node,update:paint,destroy(){if(sim&&holding(sim)) saveRun();dead=true;stopComparison();cancelSession();pause();observer.disconnect();}};
}
