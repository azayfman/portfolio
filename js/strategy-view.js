import {leaderboard} from './leaderboard.js';
import {models} from './factors.js';
import {factorGuide,factorResult,factorDetail,missing,catalysts} from './factor-view.js';
import {classify,threshold,advantage} from './strategy-signal.js';
import {el,button,dateName,store} from './core.js';
import {getJSON} from './providers.js';
import {dailyURL} from './daily.js';
import {lastClosed} from './market.js';
import {rules,minimum,rating,study,readStudies} from './strategies.js';
import {openSheet} from './sheet.js';

const DAY=86400000, url=dailyURL(location)+'s/_strategies.json';
const latest=type=>type==='stock'?lastClosed():(Math.floor(Date.now()/DAY)-1)*DAY;
const pct=x=>(100*x).toFixed(1)+'%';
const fine=text=>el('p',{class:'fine'},text);
const badge=signal=>signal?el('span',{class:'trade-badge','data-signal':signal.label},signal.label):null;
function reason(signal,k){
  const {bulls,bears,direction,rate,usual}=signal;
  const votes=k?'':bulls+' bullish · '+bears+' bearish. ';
  if(!direction) return votes+'No majority among qualifying patterns.';
  const outcome=direction>0?'Rise':'Fall';
  const target=Math.max(threshold,100*usual+advantage);
  return votes+outcome+' rate '+pct(rate)+' vs usual '+pct(usual)+'. '+
    (target>100?'The required advantage is unreachable.':'Needs '+target.toFixed(1)+'% for '+(direction>0?'Buy':'Sell')+'.');
}
const options=(label,list,value)=>el('select',{'aria-label':label},list.map(([id,name])=>
  el('option',{value:id,selected:id===value},name)));
const chooser=()=>options('Strategy',[[0,'All patterns · average'],[-1,models[0].title],[-2,models[1].title],...rules.map(([title],i)=>[i+1,title])],0);
const periods=()=>options('Outcome period',[[1,'Next session'],[5,'Next 5 sessions']],5);
const method=()=>el('details',{},el('summary',{},'How to read the rates'),
  el('div',{class:'inside'},fine('Each pattern uses completed daily bars for this symbol only. Starting with the latest known outcome, we count earlier matches in the same direction and skip overlapping outcome windows. Stocks use trading sessions and crypto uses UTC days.'),
    fine('Rise and fall compare closing prices. The remainder is flat. The baseline uses all non-overlapping windows. The combined rating averages active patterns with at least '+minimum+' matches each. Related signals can count the same events.'),
    fine('Historical frequencies are not forecast probabilities. Small samples, comparing thousands of symbols, missing sessions and market changes can produce misleading extremes. No fees or dividends are included.')));
const explanation=k=>fine(k?rules[k-1][1]:'Equal weight for each qualifying pattern. Select a symbol to compare its average with its usual rise rate.');
const status=r=>r[0]===null?'Missing history':r[0]===0?'Inactive':(r[0]>0?'Bullish':'Bearish')+' setup';
const stale=row=>row.s && (row.expired ?? (latest(row.type)-row.s.at>3*DAY));
const note=(row,k,h)=>{
  if(!row.s) return 'Waiting for daily bars';
  if(stale(row)) return 'Outdated history';
  if(!k) return 'No qualifying patterns';
  const r=row.s[h][k];
  return status(r)+(r[0]?' · '+r[3]+' of '+minimum+' matches':'');
};
let snapshot,until=0,inflight;
async function download(){
  if(snapshot && until>Date.now()) return snapshot;
  if(inflight) return inflight;
  inflight=(async()=>{
    const parse=data=>{
      const rows=readStudies(data,latest('stock'),latest('crypto'));
      if(data.leaderboard?.version===2) rows.leaderboard=data.leaderboard;
      return rows;
    };
    try{
      const data=await getJSON(url), rows=parse(data);
      snapshot=rows; until=Date.now()+(rows.leaderboard?900000:30000);
      try{await (await caches.open('pf-screener-v1')).put(url,new Response(JSON.stringify(data)));}catch{}
      return rows;
    }catch{
      if(snapshot) return snapshot;
      try{return parse(await (await caches.match(url)).json());}catch{return new Map();}
    }
  })();
  try{return await inflight;}finally{inflight=null;}
}
// History arrays are replaced on update. Reusing a study still requires
// the same completed session because its trailing time window moves.
const localStudies=new WeakMap();
function deviceStudy(points,type,end){
  const prior=localStudies.get(points);
  if(prior?.end===end && prior.type===type) return prior.study;
  const bars=points.filter(p=>p[0]<=end && p[0]>=end-400*DAY);
  const result=study(bars,type==='crypto');
  localStudies.set(points,{end,type,study:result});
  return result;
}
function withWatchlist(data,only=null){
  const rows=only ? new Map(data.has(only)?[[only,data.get(only)]]:[]) : new Map(data);
  const latestDay={stock:latest('stock'),crypto:latest('crypto')};
  for(const item of store.state.items){
    if(only && item.id!==only) continue;
    const {id,symbol,type}=item, old=rows.get(id)?.s, end=latestDay[type];
    const points=store.history[id]?.points;
    const local=points?.length && (!old || (points.at(-1)[0]>old.at && old.at<end)) ? deviceStudy(points,type,end):null;
    const s=local && (!old || local.at>old.at) ? local : old;
    rows.set(id,{symbol,type,s,mine:true,local:s!==old});
  }
  const events=data.leaderboard && (!only || only.startsWith('stock:')) ? catalysts(data) : new Map();
  for(const [id,row] of rows){
    const source=data.get(id)?.s;
    rows.set(id,{...row,factor:data.leaderboard?source?.factor:null,factorAt:source?.at,factorExpired:source?.at<latestDay[row.type]-3*DAY,
      story:row.type==='stock'?events.get(row.symbol):null});
  }
  return rows;
}
function breakdown(row,k,h,select){
  const {s}=row, main=el('div',{class:'stack'});
  if(!s) return fine('No completed daily history for this symbol yet.');
  const rows=s[h], value=rating(rows,k), base=rows[0];
  main.append(fine((row.type==='stock'?'Stock / ETF':'Crypto')+' · '+dateName(s.at)+' · '+s.days+' daily bars'+(row.local?' · Device history':'')));
  if(stale(row)) return el('div',{},main,fine('History is too old for a rating.'));
  const card=el('section',{class:'pattern-card',role:'status'});
  if(value){
    const signal=classify(rows,k,value);
    card.dataset.signal=signal.label;
    card.append(el('div',{class:'line'},el('b',{},'Strategy signal'),badge(signal)),fine(reason(signal,k)),el('b',{},k?status(rows[k])+' · '+rows[k][3]+' matches':value.count+' of '+rules.length+' patterns averaged'),
      el('div',{class:'line pattern-rates'},el('strong',{class:'up'},'Rise '+pct(value.up)),el('strong',{class:'down'},'Fall '+pct(value.down))),
      el('meter',{min:0,max:1,value:value.up,'aria-label':'Historical rise rate'}),
      fine('Flat '+pct(Math.max(0,1-value.up-value.down))+' · Usual rise rate '+pct(base[1]/base[3])+' in '+base[3]+' windows'));
    if(k) card.append(fine(rows[k][1]+' higher · '+rows[k][2]+' lower · '+(rows[k][3]-rows[k][1]-rows[k][2])+' unchanged'));
  }else card.append(el('b',{},note(row,k,h)),fine('Rates require at least '+minimum+' completed matches per active pattern.'));
  main.append(card,fine('Past outcomes only. Future prices can move differently.'),method(),el('h3',{},'Pattern breakdown'));
  for(let i=1;i<rows.length;i++){
    const r=rows[i], v=rating(rows,i), signal=classify(rows,i,v);
    main.append(button([el('span',{class:'signal-heading'},el('b',{},rules[i-1][0]),badge(signal)),el('span',{class:'fine'},status(r)+(r[0]?' · '+r[3]+' matches':'')),
      v?el('span',{},'Rise '+pct(v.up)+' · Fall '+pct(v.down)):null],()=>select(i),'pattern-row',{'aria-pressed':i===k,'data-signal':signal?.label}));
  }
  return main;
}
const lessons=[
  'Each active pattern with enough history contributes one vote and the same weight in the average. For example, rise rates of 60% and 50% average to 55%. A tie in the votes gives Hold. Several patterns may reflect the same price move.',
  'Compare the average close over 20 sessions with the last 50. A higher short average suggests an uptrend. A lower one suggests a downtrend. Both averages lag sudden reversals.',
  'A 50-session average above the 200 signals a long-term uptrend. Below it signals a downtrend. The signal lasts while the averages stay in that order, even months after they cross.',
  'Exponential averages give recent prices more weight. When the 8-session average is above the 13 and the 13 above the 21, momentum points up. Reverse the order for a bearish setup. Mixed order is inactive.',
  'Subtract the 26-session exponential average from the 12-session average. When that difference exceeds its own 9-session exponential average, momentum is bullish. Below it, momentum is bearish. Sideways markets can trigger frequent changes.',
  'The relative strength index compares recent gains and losses. A 14-session reading above 55 suggests buying pressure. Below 45 suggests selling pressure. The middle range gives no setup.',
  'This looks for a rebound when the 14-session relative strength index drops below 30, or a pullback above 70. Strong trends can stay overextended for a long time.',
  'The bands sit two standard deviations from the 20-session average. A close below the lower band suggests a rebound. Above the upper band suggests a pullback. A breakout can keep running instead.',
  'A close above the previous 20 closing prices suggests an upward breakout. A close below all 20 suggests a downward breakout. A quick return inside the range can invalidate the move.',
  'Compare the latest close with the close 10 sessions earlier. A gain is bullish and a loss bearish. A single unusual close at either end can dominate this comparison.',
  'Compare today’s close with prices 5, 21 and 63 sessions ago. Gains at all three horizons are bullish. Losses at all three are bearish. Mixed moves give no setup.',
  'Three falling closes in a row suggest a rebound. Three rising closes suggest a pullback. This assumes a short streak may reverse even though strong trends can continue.',
  'Williams %R locates the close within the last 14 sessions’ trading range. Below −80 suggests a rebound near the bottom. Above −20 suggests a pullback near the top. A narrow range can exaggerate small moves.',
  'Compare the opening and closing prices of two consecutive candles. A rising body covering the prior falling body is bullish. A falling body covering a rising one is bearish. The wicks do not count.',
  'Volume must reach twice the average of the preceding 20 sessions. A higher close then signals buying pressure and a lower close selling pressure. One-off events can distort volume.',
  'On-balance volume adds volume on rising closes and subtracts it on falling closes. A positive 10-session total is bullish and a negative total bearish. A single high-volume session can dominate.'
];
function guide(rule,horizon,back){
  const k=+rule.value, h=+horizon.value;
  if(k<0) return factorGuide(-k-1,back);
  const direction=k?'the selected setup':'the majority of qualifying setups';
  const line=(label,text)=>el('div',{class:'stack'},el('span',{},badge({label})),el('p',{},text));
  openSheet('Strategy guide',el('div',{class:'stack patterns'},
    button('Back',back,'quiet'),
    el('h3',{},rule.selectedOptions[0].textContent),
    el('p',{},lessons[k]),
    el('h3',{},h===1?'Next session':'Next 5 sessions'),
    el('p',{},'For this symbol, the app finds earlier setups pointing the same way and compares each closing price with the close '+(h===1?'one session':'five sessions')+' later. Stocks use trading sessions. Crypto uses UTC days.'),
    fine('Each pattern needs '+minimum+' completed matches. Counts start at the newest known outcome and skip overlapping windows within each pattern. The usual rate uses all non-overlapping windows for the same symbol and period.'),
    el('h3',{},'How signals are assigned'),
    line('Buy','When '+direction+' points up, the historical rise rate must reach '+threshold+'% and exceed the usual rise rate by at least '+advantage+' percentage points.'),
    line('Sell','When '+direction+' points down, the historical fall rate must reach '+threshold+'% and exceed the usual fall rate by at least '+advantage+' percentage points.'),
    line('Hold','There is enough evidence to calculate rates, but the direction or the historical advantage is unclear.'),
    el('p',{},'Unrated means the setup is inactive, history is missing or too old, or too few matches qualify.'),
    fine('These thresholds are screening rules. Historical frequencies exclude trading costs and dividends. They cannot predict your return or account for your personal risk.'),
    button('Back to ratings',back)));
}

function detail(row,back,k=0,h=5){
  const rule=chooser(), horizon=periods(), result=el('div',{class:'stack'});
  rule.value=k; horizon.value=h;
  function refresh(){
    const index=+rule.value;
    horizon.hidden=index<0;
    if(index<0) return result.replaceChildren(factorDetail(row,-index-1));
    result.replaceChildren(index?explanation(index):fine('Equal weight for each qualifying pattern.'),breakdown(row,index,+horizon.value,i=>{
      rule.value=i; refresh(); rule.focus(); rule.scrollIntoView({block:'center'});
    }));
  }
  rule.onchange=horizon.onchange=refresh;
  refresh();
  const region=el('div',{class:'stack patterns'},button('Back',back,'quiet'),rule,horizon,
    button('Explain this strategy',()=>guide(rule,horizon,show),'quiet'),result);
  function show(){openSheet(row.symbol+' patterns',region);}
  show();
}
export function strategyButton(item,back){
  return button('Strategy ratings',async e=>{
    if(store.state.hidden==='all') return openSheet('Strategy ratings',[button('Back',back,'quiet'),fine('Show percentages to view strategy ratings.')]);
    const source=e.currentTarget;
    source.disabled=true; source.textContent='Loading daily patterns…';
    const rows=withWatchlist(await download(),item.type+':'+item.symbol);
    source.disabled=false; source.textContent='Strategy ratings';
    if(source.isConnected && store.state.hidden!=='all') detail(rows.get(item.type+':'+item.symbol)??item,back);
  },'secondary wide');
}

export function strategyBoard(scope='all'){
  if(store.state.hidden==='all') return openSheet('Strategy ratings',fine('Show percentages to view strategy ratings.'));
  const region=el('div',{class:'stack patterns'}), body=el('div',{class:'stack'});
  const rule=chooser(), horizon=periods();
  const universe=options('Asset group',[['all','All assets'],['stock','Stocks & ETFs'],['crypto','Crypto'],['mine','My watchlist']],scope);
  const action=options('Signal',[['all','All signals'],['Buy','Buy'],['Hold','Hold'],['Sell','Sell'],['none','Unrated']],'all');
  const sort=options('Rank by',[['up','Rise rate ↓'],['down','Fall rate ↓'],['name','Symbol A–Z']],'up');
  const search=el('input',{type:'search',placeholder:'Search symbols','aria-label':'Search symbols',autocomplete:'off'});
  const caption=el('div',{role:'status'});
  const controls=el('div',{class:'pattern-controls'},horizon,universe);
  let rows=[], ranked;
  function show(){
    openSheet('Strategy ratings',region);
  }
  function render(){
    const k=+rule.value,h=+horizon.value,q=search.value.trim().toUpperCase().replace(/^\$/,'');
    const group=universe.value, key=sort.value, factor=k<0, kind=-k-1;
    horizon.hidden=factor;
    methodNote.hidden=factor;
    sort.options[0].textContent=factor?'Score ↓':'Rise rate ↓';
    sort.options[1].textContent=factor?'Score ↑':'Fall rate ↓';
    // Ratings are fixed for this snapshot and period. Text search,
    // signal filters and paging must not rerun the full market study.
    const matchesGroup=r=>group==='all'||r.type===group||group==='mine'&&r.mine;
    if(!ranked || ranked.k!==k || ranked.h!==h || (ranked.group!=='all' && ranked.group!==group)){
      const entries=rows.filter(matchesGroup).map(row=>{
        if(factor){
          const signal=factorResult(row,kind);
          return {row,signal,v:signal?{up:signal.total,down:-signal.total}:null};
        }
        const v=row.s&&!stale(row)?rating(row.s[h],k):null;
        return {row,v,signal:v?classify(row.s[h],k,v):null};
      });
      ranked={k,h,group,entries};
    }
    if(ranked.key!==key){
      ranked.order=[...ranked.entries].sort((a,b)=>(key==='name'?0:(b.v?.[key]??-Infinity)-(a.v?.[key]??-Infinity))||a.row.symbol.localeCompare(b.row.symbol));
      ranked.key=key;
    }
    const wanted=action.value;
    const list=ranked.order.filter(({row,signal})=>matchesGroup(row)&&row.symbol.includes(q)&&
      (wanted==='all'||wanted===(signal?.label??'none')));
    const count=list.filter(x=>x.v).length;
    caption.replaceChildren(fine(count.toLocaleString()+' rated of '+list.length.toLocaleString()+' assets · '+(factor?'Points out of 100':'Past outcomes only')));
    function item({row,v,signal}){
      const sample=row.s?.[h][k];
      return button([
        el('span',{class:'line'},el('b',{},row.symbol),badge(signal)??el('span',{class:'fine'},'Unrated')),
        factor?(signal?el('strong',{},Number(signal.total.toFixed(1))+' / 100'):null):v?el('span',{class:'line pattern-pair'},el('span',{class:'up'},'Rise '+pct(v.up)),el('span',{class:'down'},'Fall '+pct(v.down))):null,
        el('span',{class:'fine'},factor?(signal?models[kind].period:missing(row,kind)):v?(k?status(sample)+' · '+sample[3]+' matches':v.count+' patterns · Usual rise '+pct(sample[1]/sample[3])) : note(row,k,h)),
        el('span',{class:'fine'},(row.type==='crypto'?'Crypto':'Stock / ETF')+(factor?(row.factorAt?' · '+dateName(row.factorAt):''):row.s?' · '+dateName(row.s.at)+(row.local?' · Device':''):''))
      ],e=>{
        const source=e.currentTarget;
        detail(row,()=>{show();source.focus();source.scrollIntoView({block:'center'});},k,h);
      },'pattern-row',{'data-signal':signal?.label});
    }
    body.replaceChildren(factor?fine(models[kind].period+' · Open a symbol for the six factors behind its score.'):explanation(k));
    if(!list.length) return body.append(fine('No matching symbols in this group.'));
    let shown=0;
    const more=button('Show more ratings',append);
    function append(){
      more.remove();
      body.append(...list.slice(shown,shown+30).map(item));
      shown+=30;
      if(shown<list.length) body.append(more);
    }
    append();
  }
  search.oninput=render;
  for(const input of [rule,horizon,universe,sort,action]) input.onchange=render;
  const warning=el('div'), methodNote=method();
  const learn=button('Explain this strategy',()=>guide(rule,horizon,show),'quiet');
  let replay;
  const compare=button('Leaderboard',()=>leaderboard(replay,show),'quiet');
  learn.disabled=compare.disabled=true;
  region.append(rule,el('div',{class:'pattern-controls'},learn,compare),controls,search,el('div',{class:'pattern-controls'},action,sort),caption,warning,methodNote,body);
  show();
  async function load(){
    caption.replaceChildren(fine('Checking the daily market file…'));
    const data=await download();
    replay=data.leaderboard;
    learn.disabled=compare.disabled=false;
    if(!region.isConnected) return;
    const cutoff={stock:latest('stock')-3*DAY,crypto:latest('crypto')-3*DAY};
    ranked=null;
    rows=[...withWatchlist(data).values()].map(row=>({...row,expired:row.s?.at<cutoff[row.type]}));
    if(!data.size) warning.replaceChildren(fine('Market file unavailable. Showing saved watchlist history.'),button('Retry market file',load));
    else if(!replay) warning.replaceChildren(fine('The weighted scores and leaderboard are waiting for a newer market file.'));
    else if(![...data.values()].some(r=>r.type==='crypto')) warning.replaceChildren(fine('Crypto feed unavailable. Only watched coins with saved history can be rated.'));
    else warning.replaceChildren();
    render();
  }
  load();
}
