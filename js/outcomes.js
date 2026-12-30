import {button,dateName,el,link,store} from './core.js';
import {netMove,observations,outcomes} from './journal.js';
import {outletOn,outletOf} from './news.js';
import {percent,tone,when} from './math.js';

const gain = n => el('span',{class:tone(n)},percent(n,2));
const rate = n => (n*100).toFixed(1)+'%';
const note = (...children) => el('p',{class:'fine'},...children);
const reasons = {announcement:'Announcement',denial:'Denial',ended:'Talks off',timeout:'Five sessions',missing:'Missing prices',skipped:'Response before entry'};
const enabled = source => outletOn(store.state.outlets, outletOf(source));
let bps=0, expanded=false, selection='all';
function evidence(label,n,seen) {
  if (!n) return null;
  if (!enabled(n.s)) return note('A linked source is disabled in Settings.');
  return el('div',{},el('small',{},label+' · '+n.s+' · '+when(n.at)),el('p',{},link(n.u,n.t)),
    el('small',{},'First seen '+when(seen)));
}

export function outcomeCard(label,stats,full=false) {
  if (!stats) return note('Waiting for completed observations.');
  const {n,mean,spy,higher,positive,low,high,median,worst,best,excess}=stats;
  return el('div',{class:'reaction'},
    el('b',{},label+' · '+n+' completed'),
    el('p',{},'Mean ',gain(mean),' vs SPY ',gain(spy)),
    el('p',{},'Difference ',gain(excess),' · Median ',gain(median)),
    el('p',{},higher+' beat SPY · '+positive+' positive'),
    full ? [el('p',{},'Worst ',gain(worst),' · Best ',gain(best)),
      note('Beat SPY in '+rate(higher/n)+' of observations. Approximate 95% interval '+rate(low)+' to '+rate(high)+'.'),
      note('This interval assumes independent outcomes. Related stocks, overlapping dates and missing prices can make uncertainty much larger.')] : null,
    n<30 ? note('Small sample. Results may change sharply.') : null);
}

function grouped(rows,key,label) {
  const groups=new Map();
  for (const r of rows) {
    if (!groups.has(key(r))) groups.set(key(r),[]);
    groups.get(key(r)).push(r);
  }
  return el('details',{},el('summary',{},label),[...groups].sort((a,b)=>b[1].length-a[1].length)
    .map(([name,list])=>outcomeCard(name,outcomes(list,bps))));
}

export function journal() {
  const all=observations(store.news?.journal,Date.now());
  const rows=all.filter(r=>enabled(r.source));
  const body=el('div',{class:'stack'});
  const chosen=el('select',{'aria-label':'Journal observations',onchange:()=>{selection=chosen.value;draw();}},
    [['all','All observations'],['answered','Possible news exit'],['timeout','Five-session exit'],['pending','Pending only'],
      ['mine','Watchlist only']].map(([value,label])=>el('option',{value,selected:value===selection},label)));
  const cost=el('select',{'aria-label':'Estimated trading cost per side',onchange:()=>{bps=Number(cost.value);draw();}},
    [0,5,10,25,50,100].map(v=>el('option',{value:v,selected:v===bps},v ? (v/100).toFixed(2)+'% each way':'No trading costs')));
  function draw() {
    const list=rows.filter(r=>selection==='mine' ? store.find('stock:'+r.symbol)
      : selection==='answered' ? ['announcement','denial','ended'].includes(r.done)
      : selection==='timeout' ? r.done==='timeout' : selection==='pending' ? !r.done : true);
    const closed=list.filter(r=>Number.isFinite(r.move));
    const counts=type=>list.filter(r=>r.done===type).length;
    const entries=el('div',{}), pending=list.slice().reverse();
    const more=button('Older observations',append,'quiet');
    function append(){
      more.remove();
      for (const r of pending.splice(0,25)) entries.append(el('div',{class:'reaction'},
        el('b',{}, r.symbol+' · '+r.topic),
        note(r.source+' · Detected '+when(r.seen)+(r.lead?' · 15 min delay':' · Original timing')+' · '+(reasons[r.done] ?? 'Pending')),
        evidence('Report',r.first,r.seen), evidence('Possible follow-up',r.response,r.update),
        Number.isFinite(r.move) ? el('p',{},dateName(r.entry),' – ',dateName(r.exit),' · ',gain(netMove(r.move,bps)),' vs SPY ',gain(r.spy)) : null));
      if (pending.length) entries.append(more);
    }
    append();
    body.replaceChildren(el('p',{},closed.length+' completed · '+counts(undefined)+' pending · '+counts('skipped')+' skipped · '+counts('missing')+' missing'),
      ...(list.length ? [outcomeCard('Selected observations',outcomes(closed,bps),true)] : [note('No matching observations.')]),
      ...(closed.length ? [grouped(closed,r=>reasons[r.done],'By exit reason'),grouped(closed,r=>r.source,'By first observed outlet'),
        grouped(closed,r=>r.topic.split(' · ')[0],'By topic')] : []),
      ...(list.length ? [el('details',{},el('summary',{},'Recent observations'),entries)] : []));
  }
  draw();
  return el('details',{id:'rumor-outcomes',class:'card',open:expanded,ontoggle:e=>{expanded=e.target.open;}},
    el('summary',{},'Rumor outcomes · 90 days'),el('div',{class:'stack inside'},
      note('Paper observations from enabled publishers across the daily stock scan. Personal feeds and screener filters are excluded.'),
      rows.length<all.length ? note((all.length-rows.length)+' observations hidden by News source settings.') : null,
      chosen,cost,note('Costs apply to both sides of the stock trade. SPY uses gross price returns.'),body,
      el('details',{},el('summary',{},'How the simulation works'),
        note('New entries require a company name or ticker in the headline. Use the first close more than 15 minutes after detection. Exit at the first eligible close after a possible announcement, denial or cancellation seen within a week, or after five sessions. Skip if answered by entry. Repeat topics have a seven-day cooldown. Earlier observations used the next close without the delay.'),
        note('Simulated price returns exclude dividends and taxes. Matches may be unrelated. A price change cannot establish that a rumor was true. The results do not measure publisher accuracy.'))));
}
