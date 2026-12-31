import {el,button,dateName} from './core.js';
import {openSheet} from './sheet.js';
const pct=n=>Number.isFinite(n)?(100*n).toFixed(2)+'%':'—';
const fine=text=>el('p',{class:'fine'},text);
const select=(label,choices)=>el('select',{'aria-label':label},choices.map(([value,text])=>el('option',{value},text)));
const pair=(label,text)=>el('div',{class:'line'},el('span',{class:'fine'},label),el('b',{},text));
const subsets=[['all','Full history'],['recent','Last 12 · holdout'],['early','Earlier periods'],['bull','SPY above 200-day average'],['bear','SPY at or below 200-day average']];
const rankings=[['excess','Net advantage vs SPY'],['avg','Average net return'],['median','Median net return'],['win','Win rate'],['sharpe','Sharpe ratio'],['drawdown','Smallest drawdown']];
export function leaderboard(data,back){
  const region=el('div',{class:'stack patterns'},button('Back to ratings',back,'quiet'));
  openSheet('Strategy leaderboard',region);
  if(data?.version!==2||!Array.isArray(data?.entries)||!data.entries.length||![data.start,data.split,data.end].every(t=>Number.isSafeInteger(t)&&t<=Date.now()&&t>0)){
    region.append(fine('The market file has no historical results yet. Check again after the next publication.'));
    return;
  }
  const subset=select('Test period',subsets),sort=select('Rank strategies by',rankings);
  const list=el('div',{class:'stack'});
  function render(){
    const key=subset.value, field=sort.value;
    const rows=data.entries.filter(e=>typeof e?.name==='string' && e[key]?.active>0 && Number.isFinite(e[key][field]))
      .sort((a,b)=>b[key][field]-a[key][field]);
    list.replaceChildren(fine(rows.length+' ranked · Each period covers 21 trading sessions. Expand a result for details.'),
      ...rows.map((e,i)=>{
        const r=e[key], shown=field==='sharpe'?r.sharpe.toFixed(2):field==='excess'?(r.excess*100).toFixed(2)+' pp':pct(r[field]);
        return el('details',{class:'rank-entry'},el('summary',{},
          el('span',{},(i+1)+'. '+e.name),el('b',{},shown)),
          el('div',{class:'inside stack'},
            pair('Active periods',r.active+' / '+r.n),pair('Winning baskets',pct(r.win)),
            pair('Mean before costs',pct(r.gross)),pair('Mean after costs',pct(r.avg)),
            pair('Median after costs',pct(r.median)),pair('SPY mean',pct(r.spy)),
            pair('Net minus SPY',(100*r.excess).toFixed(2)+' pp'),pair('Beat SPY',pct(r.beat)),
            pair('Max drawdown',pct(r.drawdown)),pair('Annualized Sharpe',Number.isFinite(r.sharpe)?r.sharpe.toFixed(2):'—'),
            key==='all'||key==='recent'||key==='early'?pair('Cumulative net return',pct(r.total)):null,
            r.missing?fine(r.missing+' positions had missing prices or a fivefold daily jump and were omitted.'):null,
            key==='all' && Array.isArray(e.long)?e.long.map((v,j)=>v?el('div',{},
              pair(j?'3 years · 756 sessions':'6 months · 126 sessions',pct(v.avg)),
              fine('SPY '+pct(v.spy)+' · '+v.n+' overlapping baskets. Mean net return for one hold. '+(v.missing||0)+' positions omitted.')):null):null));
      }));
  }
  subset.onchange=sort.onchange=render;
  region.append(el('b',{},'US stocks & funds · Historical simulation'),
    fine(dateName(data.start)+' – '+dateName(data.end)+' · Holdout begins '+dateName(data.split)),
    fine('Today’s surviving symbols and potentially revised accounts can inflate returns. Past results cannot establish an edge.'),
    subset,sort,
    el('details',{},el('summary',{},'How the replay works'),el('div',{class:'inside stack'},
      fine('Every 21 sessions, select bullish setups for each of the 15 price patterns, or Buy scores for the two weighted strategies. Enter equal amounts at the next close, hold 21 sessions and exit. Technical rows test the raw setup without the separate historical-rate filter.'),
      fine('Require $5 million median daily turnover over the last 20 sessions and 200 sessions without a fivefold daily move. Positions with missing endpoints or a fivefold jump before exit are omitted. This can exclude genuine moves and bias returns.'),
      fine('Momentum assumes five neutral news points because dated source coverage is incomplete. Filings must precede the signal day. The final 12 periods test the fixed rules on later historical dates. The universe and account revisions still reflect present information.'),
      fine('Charge 0.10% on entry and exit. SPY uses gross price returns. Both exclude dividends and taxes. Win rate uses invested periods. Other returns include zero for periods in cash. Net advantage is the mean difference in percentage points.'),
      fine('Drawdown uses period-end balances. Sharpe uses the sample standard deviation, a zero cash rate and 12 periods per year, with at least six observations. Market filters use SPY at the signal date and join only matching periods.'),
      fine('Full history also shows six-month and three-year holds from the same entry baskets. Their windows overlap, so they are not independent samples. Short histories and restatements limit the comparison.'))),list);
  render();
}
