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
const options=(label,list,value)=>el('select',{'aria-label':label},list.map(([id,name])=>
  el('option',{value:id,selected:id===value},name)));
const chooser=()=>options('Strategy',[[0,'All strategies · average'],...rules.map(([title],i)=>[i+1,title])],0);
const periods=()=>options('Outcome period',[[1,'Next session'],[5,'Next 5 sessions']],5);
const method=()=>el('details',{},el('summary',{},'How to read the rates'),
  el('div',{class:'inside'},fine('Each pattern uses completed daily bars for this symbol only. Starting with the latest known outcome, we count earlier matches in the same direction and skip overlapping outcome windows. Stocks use trading sessions and crypto uses UTC days.'),
    fine('Rise and fall compare closing prices. The remainder is flat. The baseline uses all non-overlapping windows. The combined rating averages active patterns with at least '+minimum+' matches each. Related signals can count the same events.'),
    fine('Historical frequencies are not forecast probabilities. Small samples, comparing thousands of symbols, missing sessions and market changes can produce misleading extremes. No fees or dividends are included.')));
const explanation=k=>fine(k?rules[k-1][1]:'Equal weight for each qualifying pattern. Compare the average with the usual rise rate below.');
const status=r=>r[0]===null?'Missing history':r[0]===0?'Inactive':(r[0]>0?'Bullish':'Bearish')+' setup';
const stale=row=>row.s && latest(row.type)-row.s.at>3*DAY;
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
    const parse=data=>readStudies(data,latest('stock'),latest('crypto'));
    try{
      const data=await getJSON(url), rows=parse(data);
      snapshot=rows; until=Date.now()+900000;
      try{await (await caches.open('pf-screener-v1')).put(url,new Response(JSON.stringify(data)));}catch{}
      return rows;
    }catch{
      if(snapshot) return snapshot;
      try{return parse(await (await caches.match(url)).json());}catch{return new Map();}
    }
  })();
  try{return await inflight;}finally{inflight=null;}
}
function withWatchlist(data){
  const rows=new Map(data);
  for(const item of store.state.items){
    const {id,symbol,type}=item, old=rows.get(id)?.s, end=latest(type);
    const points=store.history[id]?.points?.filter(p=>p[0]<=end && p[0]>=end-400*DAY);
    const local=points?.length && (!old || points.at(-1)[0]>old.at) ? study(points,type==='crypto'):null;
    const s=local || old;
    rows.set(id,{symbol,type,s,mine:true,local:!!local});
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
    card.append(el('b',{},k?status(rows[k])+' · '+rows[k][3]+' matches':value.count+' of '+rules.length+' patterns averaged'),
      el('div',{class:'line pattern-rates'},el('strong',{class:'up'},'Rise '+pct(value.up)),el('strong',{class:'down'},'Fall '+pct(value.down))),
      el('meter',{min:0,max:1,value:value.up,'aria-label':'Historical rise rate'}),
      fine('Flat '+pct(Math.max(0,1-value.up-value.down))+' · Usual rise rate '+pct(base[1]/base[3])+' in '+base[3]+' windows'));
    if(k) card.append(fine(rows[k][1]+' higher · '+rows[k][2]+' lower · '+(rows[k][3]-rows[k][1]-rows[k][2])+' unchanged'));
  }else card.append(el('b',{},note(row,k,h)),fine('Rates require at least '+minimum+' completed matches per active pattern.'));
  main.append(card,fine('Past outcomes only. Future prices can move differently.'),method(),el('h3',{},'Pattern breakdown'));
  for(let i=1;i<rows.length;i++){
    const r=rows[i], v=rating(rows,i);
    main.append(button([el('b',{},rules[i-1][0]),el('span',{class:'fine'},status(r)+(r[0]?' · '+r[3]+' matches':'')),
      v?el('span',{},'Rise '+pct(v.up)+' · Fall '+pct(v.down)):null],()=>select(i),'pattern-row',{'aria-pressed':i===k}));
  }
  return main;
}
function detail(row,back,k=0,h=5){
  const rule=chooser(), horizon=periods(), result=el('div',{class:'stack'});
  rule.value=k; horizon.value=h;
  function refresh(){
    const index=+rule.value;
    result.replaceChildren(explanation(index),breakdown(row,index,+horizon.value,i=>{
      rule.value=i; refresh(); rule.focus(); rule.scrollIntoView({block:'center'});
    }));
  }
  rule.onchange=horizon.onchange=refresh;
  refresh();
  openSheet(row.symbol+' patterns',el('div',{class:'stack patterns'},button('Back',back,'quiet'),rule,horizon,result));
}
export function strategyButton(item,back){
  return button('Strategy ratings',async e=>{
    if(store.state.hidden==='all') return openSheet('Strategy ratings',[button('Back',back,'quiet'),fine('Show percentages to view strategy ratings.')]);
    const source=e.currentTarget;
    source.disabled=true; source.textContent='Loading daily patterns…';
    const rows=withWatchlist(await download());
    source.disabled=false; source.textContent='Strategy ratings';
    if(source.isConnected) detail(rows.get(item.type+':'+item.symbol)??item,back);
  },'secondary wide');
}
