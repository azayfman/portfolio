import {el,button,store,dateName} from './core.js';
import {openSheet} from './sheet.js';
import {models,score} from './factors.js';
import {companyIndex,coverage,phase} from './events.js';
import {leadGroups} from './attention.js';
import {headlines,lateBulletin} from './news.js';
const fine=t=>el('p',{class:'fine'},t);
const points=v=>Number(v.toFixed(1));
const companies=new WeakMap();
export function catalysts(data){
  const result=new Map();
  if(!store.news?.made || lateBulletin(store.news.made)) return result;
  let index=companies.get(data);
  if(!index){
    const stocks=[...data.values()].filter(r=>r.type==='stock').map(r=>({symbol:r.symbol,name:typeof r.s.name==='string'?r.s.name:''}));
    index=companyIndex(stocks);
    companies.set(data,index);
  }
  const news=headlines(store,'all',null,{sources:true,free:store.state.free});
  for(const [symbol,group] of coverage(index,news)){
    const latest=group.all.find(n=>n.k==='news' && phase(n.t)!=='news' && index({t:n.t}).has(symbol));
    if(!latest || Date.now()-latest.at>2*86400000) continue;
    const kind=phase(latest.t);
    const open=group.threads.some(t=>!t.followUp && t.reports.includes(latest) && leadGroups(t.reports).length>=2);
    if(open || kind==='announcement') result.set(symbol,{kind,story:latest});
  }
  return result;
}
export function factorResult(row,kind){
  const {factor,story}=row;
  if(!factor || row.factorExpired) return null;
  if(kind===1) return row.type==='stock' && Number.isInteger(factor.filing) && factor.filing>0 &&
    factor.filing*86400000<row.factorAt ? score(factor.q,1):null;
  const m=factor.m;
  if(!Array.isArray(m?.parts)||![m.rank,m.ratio,m.change].every(Number.isFinite)||
     !(m.rank>=0 && m.rank<=1 && m.ratio>0)||typeof m.market!=='boolean') return null;
  const parts=[...m.parts];
  if(story && m.ratio>=1.5 && Math.abs(m.delta)===1) parts[5]=5+5*m.delta;
  return score(parts,0,m);
}
export function missing(row,kind){
  if(kind===1 && row.type==='crypto') return 'Quality value requires company accounts.';
  if(row.factorExpired) return 'The market snapshot is out of date.';
  return kind===1?'Requires complete US accounts, positive invested capital and an eligible trading history.':'Needs 200 daily bars, volume, peers and a benchmark. Stocks also need $5M median daily turnover and no fivefold daily move.';
}
export function factorGuide(kind,back){
  const model=models[kind];
  openSheet('Strategy guide',el('div',{class:'stack patterns'},button('Back',back,'quiet'),el('h3',{},model.title),
    fine(model.period+' · Weighted score out of 100'),
    el('p',{},kind?'Look for profitable businesses trading at reasonable earnings yields. Review changes in debt, cash flow and competitive position before deciding to sell.':'Look for leaders with rising prices and strong participation. Review a position when its relative strength or trend weakens.'),
    el('p',{},'Buy starts at 75 points. '+(kind?'':'Momentum also requires top-decile relative strength, price above the 50-session average, the 50 above the 200, and SPY above its 200-session average. Coins use BTC and 180 days for peer returns. ')+'Sell applies at 35 or below. Other scored results show Hold.'),
    model.parts.map(([title,weight,description])=>el('div',{},el('b',{},title+' · '+weight+' points'),fine(description))),
    fine(kind?'Only US companies with comparable USD accounts qualify. The capital return is an estimate. Banks and other financial companies may not be comparable.':'The earnings and news factors each give five neutral points when unavailable. A named announcement or an open rumor from two source groups within 48 hours can add or remove five points with a rising or falling close on at least 1.5× normal volume. Source groups cannot establish that a rumor is true.'),
    fine('Stocks need 200 trading sessions without a fivefold price change in a day and at least $5 million in median daily turnover over 20 sessions.'),
    fine('The score is a checklist. Its thresholds have not been calibrated as probabilities.'),button('Back to ratings',back)));
}
export function factorDetail(row,kind){
  const model=models[kind],v=factorResult(row,kind);
  if(!v) return fine(missing(row,kind));
  const m=row.factor.m, filing=row.factor.filing;
  return el('div',{class:'stack'},fine('Close '+dateName(row.factorAt)+' · '+model.period),
    el('section',{class:'pattern-card','data-signal':v.label,role:'status'},
      el('div',{class:'line'},el('strong',{},points(v.total)+' / 100'),el('span',{class:'trade-badge'},v.label)),
      fine(v.label==='Hold' && v.total>=75?'The momentum score clears 75 but a trend or top-decile requirement is missing.':'Buy at 75 with all required checks. Sell at 35 or below.'),
      fine('Screening points do not measure the probability of a gain.')),
    kind?fine('Annual filing '+dateName(filing*86400000)):fine('Six-month return '+points(100*m.change)+'% · Peer percentile '+points(100*m.rank)+' · Volume '+points(m.ratio)+'× · '+(row.type==='stock'?'SPY':'BTC')+(m.market?' above':' at or below')+' its 200-session average.'),
    model.parts.map(([name,weight,text],i)=>el('div',{class:'factor-line'},
      el('div',{class:'line'},el('b',{},name),el('span',{},points(v.parts[i])+' / '+weight)),
      el('meter',{min:0,max:weight,value:v.parts[i],'aria-label':name}),fine(text))),
    !kind && !m.hasEPS?fine('Earnings unavailable. Five neutral points applied.'):null,
    !kind && (row.story?fine(row.story.story.s+' · '+row.story.story.t):fine('No qualifying recent catalyst. Five neutral points applied.')));
}
