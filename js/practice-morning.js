// Public market data only. A report never changes holdings, orders or watchlists.
import {el,button} from './dom.js';
import {dailyURL} from './daily.js';
import {getJSON} from './providers.js';
import {marketDay,newYork,tradingDay} from './market.js';
import {validBaseline,validReport,latestReport,reportDay,relative,minSamples,maxSamples,releaseMinute} from './premarket.js';

const cache='pf:premarket',url=dailyURL(location).replace(/market(-data)?\/$/,'premarket$1/')+'latest.json';
const date=new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',timeZone:'America/New_York'});
const dayLabel=d=>date.format(d+12*3600000);
const compact=new Intl.NumberFormat('en-US',{notation:'compact',maximumFractionDigits:2});
const hint=text=>el('p',{class:'pt-hint'},text);
const ticker=r=>'stock:'+r.symbol;
const tag=r=>date.format(r.at)+' · '+(r.days<minSamples?'Baseline '+(r.days+1)+'/'+minSamples:
  r.picks.length+' match'+(r.picks.length===1?'':'es'));
const count=n=>n.toLocaleString('en-US');

function rows(items,focus,waiting=false){
  return el('div',{class:'am-list'},items.map(r=>{
    const ratio=relative(r);
    const multiple=ratio<2.005?'>2×':ratio.toFixed(2)+'×';
    const stats=el('span',{},el('b',{},r.symbol),el('small',{},compact.format(r.volume)+' pre · '+
      (r.average!==null?compact.format(r.average)+' avg':'No daily avg')));
    const cutoff=r.rvolSource?'8:30':'8:56';
    const rvol=el('span',{},el('b',{},waiting?'—':multiple),el('small',{},r.samples+' prior'),
      !waiting&&el('small',{},cutoff+' ET'));
    const atr=el('span',{},r.atr.toFixed(2)+'%',el('small',{},'ATR'));
    const label=[r.symbol,count(r.volume)+' premarket',r.average===null?'No daily average':count(r.average)+' daily average',
      waiting?'RVOL pending':multiple+' RVOL at '+cutoff+' ET · '+(r.rvolSource||'TradingView')+' · '+
        count(r.rvolVolume??r.volume)+' versus '+count(Math.round(r.total/r.samples))+' shares',
      r.samples+' prior sessions',r.atr.toFixed(2)+'% ATR'].join(' · ');
    return button([stats,rvol,atr],()=>focus(ticker(r)),'am-row',{'aria-label':label,title:label});
  }));
}

export function morningReport(focus){
  const badge=el('small'),state=hint(''),body=el('div',{}),refresh=button('Refresh',()=>load(Date.now()),'pt-link');
  const summary=el('summary',{},el('span',{},'9 AM report'),badge);
  const node=el('details',{class:'am-report',hidden:true},summary,el('div',{class:'am-content'},
    el('div',{class:'pt-row'},state,refresh),body,
    el('details',{class:'am-method'},el('summary',{},'How stocks qualify'),
      hint('US common stocks and ADRs on Nasdaq, NYSE and NYSE American. Ranked by relative volume.'),
      hint('RVOL above 2× · Premarket shares divided by the same-time average over the last 20 trading days. Each stock needs at least 3 valid readings. Empty and incomplete mornings are skipped.'),
      hint('8:30 ET uses Robinhood’s completed half-hour bars from 4 AM. 8:56 ET uses TradingView snapshots. We use the series with more valid mornings, preferring 8:56 on ties. Both sides always use the same source.'),
      hint('Liquidity · At least 500K premarket shares or a 10-day daily average of 5M shares.'),
      hint('Range · Daily ATR (14) of at least 2% of the prior close. No upper cap.'),
      hint('TradingView and Robinhood · Data may be delayed. Volume alone cannot identify who is trading or guarantee a fill.'))));
  let requested=location.hash==='#premarket',online=navigator.onLine;
  let baseline=null,current=null,queued=null,task,day,due=0,tick,group,select,problem='',initialized=false;
  // Hold onto the last valid group on errors or while waiting for publication.
  try{current=latestReport(null,{report:JSON.parse(localStorage.getItem(cache))},Date.now());}catch{}
  function fillGroup(){
    if(!group?.isConnected) return;
    group.replaceChildren(el('h3',{},'9 AM report'+(current?' · '+date.format(current.at):'')));
    if(!current?.picks.length){
      group.append(hint(current?'No confirmed matches.':'Waiting for the first trading-day report.'));
      return;
    }
    group.append(el('div',{class:'pt-wrap'},current.picks.map(r=>button(r.symbol,()=>select(ticker(r)),'pt-chip'))));
  }
  function picker(fn){
    select=fn;group=el('div',{class:'am-group'});
    queueMicrotask(fillGroup);
    return group;
  }
  function render(now){
    const r=current,prior=r&&marketDay(r.at)<day;
    const ready=validBaseline(baseline,now);
    badge.textContent=r?(prior?'Last · ':'')+tag(r):ready?baseline.days+' sessions loaded':'Premarket · ET';
    badge.classList.toggle('am-ready',!!r?.picks.length&&!prior||!r&&ready);
    if(!r) body.replaceChildren(el('div',{},
      ready&&el('div',{class:'am-warm'},el('strong',{},count(baseline.ready)+' stocks with RVOL history'),
        hint(dayLabel(baseline.from)+' – '+dayLabel(baseline.through)+' · '+count(baseline.full)+' with all '+maxSamples+' readings'),
        hint('Robinhood · 4:00–8:30 AM ET')),
      hint('The next report arrives at 9:00 AM ET on a US trading day. '+(ready?
        'Only stocks that pass all three filters join the group.':'Each stock needs at least 3 prior mornings of comparable volume.'))));
    else{
      const {picks,active,compared,missing,days,pending}=r;
      body.replaceChildren(el('div',{},
        hint(count(active)+' with volume · '+count(compared)+' checked for RVOL · '+count(missing)+' awaiting history'),
        r.backfilled>0&&hint('RVOL through 8:30 ET uses Robinhood. All other figures use TradingView at 8:56 ET.'),
        days<minSamples&&hint('More same-time volume history is needed. The screen checks again next trading day.'),
        picks.length?[
          el('div',{class:'am-row am-label'},'Shares',el('span',{},'RVOL'),el('span',{},'Range')),
          rows(picks,focus)
        ]:days>=minSamples&&hint(missing&&!compared?'No stocks with enough comparable volume data.':'No confirmed matches across all three filters.'),
        pending.length>0&&el('details',{class:'am-pending',open:!picks.length},
          el('summary',{},'Awaiting history · '+count(missing)),
          hint('Liquidity and range only. '+(missing>pending.length?'Showing the top '+pending.length+' by premarket shares. ':'')+'Excluded from the trading group.'),
          rows(pending,focus,true)),
        hint('8:56 AM ET snapshot · '+date.format(r.at)+' · TradingView')));
    }
    fillGroup();
    status(now);
  }
  function status(now){
    const today=marketDay(now),fresh=current&&marketDay(current.at)===today;
    const text=!tradingDay(today)?'Market closed · Next trading day at 9 AM ET':
      newYork(now).minutes<releaseMinute?'Next report today at 9 AM ET':
      fresh?'Today · 9:00 AM ET':current?'Today’s report is pending. Prior group shown.':'Trading days · 9:00 AM ET';
    state.textContent=[text,navigator.onLine?problem:'Offline'].filter(Boolean).join(' · ');
    refresh.disabled=!!task||!navigator.onLine;
    refresh.textContent=task?'Checking…':'Refresh';
  }
  function accept(r,now){
    if(!r||current&&current.at>=r.at) return;
    current=r;
    try{localStorage.setItem(cache,JSON.stringify(r));}catch{}
    render(now);
  }
  async function load(now){
    if(task||node.hidden||document.hidden||!navigator.onLine) return;
    const request=task=new AbortController();
    problem='';status(now);
    try{
      const data=await getJSON(url+'?minute='+Math.floor(now/60000),request.signal);
      if(task!==request) return;
      if(!data||data.report!==null&&!validReport(data.report)) throw Error();
      initialized=true;
      now=Date.now();
      if(!current&&validBaseline(data.baseline,now)){
        baseline=data.baseline;render(now);
      }
      if(data.report&&marketDay(data.report.at)===marketDay(now)&&marketDay(now)>reportDay(now)) queued=data.report;
      accept(latestReport(current,data,now),now);
    }catch{
      if(task===request) problem=navigator.onLine?'Refresh failed':'Offline';
    }finally{
      if(task===request){
        task=null;
        const early=newYork(now).minutes>=releaseMinute-3&&newYork(now).minutes<releaseMinute;
        const pending=tradingDay(marketDay(now))&&newYork(now).minutes>=releaseMinute&&(!current||marketDay(current.at)<marketDay(now));
        due=now+(early||pending&&newYork(now).minutes<600?60000:900000);
        status(now);
      }
    }
  }
  function update(now){
    const minute=Math.floor(now/60000);
    if(online!==navigator.onLine){
      online=navigator.onLine;problem='';tick=null;
    }
    if(tick===minute) return;
    const next=reportDay(now);
    if(tick==null||next!==day||marketDay(now)!==marketDay(tick*60000)){
      day=next;node.hidden=false;
      if(requested){node.open=true;requested=false;}
      if(queued&&marketDay(queued.at)<=day){accept(queued,now);queued=null;}
      render(now);due=0;
    }
    tick=minute;
    const clock=newYork(now).minutes;
    const early=tradingDay(marketDay(now))&&clock>=releaseMinute-3&&clock<releaseMinute;
    if((now>=due&&(!initialized||!current||marketDay(current.at)<day))||(early&&!queued)) load(now);
  }
  function reset(){
    task?.abort();task=null;node.hidden=true;node.open=false;tick=null;group=select=null;
    badge.textContent=state.textContent='';body.replaceChildren();
  }
  return {node,update,reset,picker,today:()=>current&&marketDay(current.at)===marketDay(Date.now())?current.picks.map(ticker):[],ids:()=>current?.picks.map(ticker)||[],label:()=>current?date.format(current.at):''};
}
