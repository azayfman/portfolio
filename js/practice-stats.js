// Practice-only snapshots. No account storage, quote fetches or real portfolio data.
import {marketDay} from './market.js';
import {roundTrips,streaks,breakdown,leverageScenarios,recurring,emotions} from './practice-performance.js';
import {el,button} from './dom.js';
import {money,price,percent,change,tone} from './math.js';
import {actions,totals} from './practice-engine.js';
import {summary,review} from './practice-replay.js';

const fine=text=>el('p',{class:'fine'},text);
const pnl=n=>el('b',{class:tone(n)},change(n));
const metric=(label,value)=>el('div',{},el('dt',{},label),el('dd',{},value));
const grid=(...cells)=>el('dl',{class:'ps-grid'},cells);
const rate=(wins,n)=>n?(100*wins/n).toFixed(1)+'%':'—';
const ratio=n=>Number.isFinite(n)?n.toFixed(2)+'×':'—';
const symbol=id=>id.split(':')[1];
const qty=n=>n.toLocaleString('en-US',{maximumFractionDigits:8});
const time=(at,blind)=>new Date(at).toLocaleString('en-US',{
  ...(!blind && {month:'short',day:'numeric',year:'numeric'}),
  hour:'numeric',minute:'2-digit',second:'2-digit',timeZone:'America/New_York'
})+' ET';
function duration(ms){
  if(ms==null) return '—';
  const s=Math.round(Math.max(0,ms)/1000);
  if(s<60) return s+'s';
  if(s<3600) return Math.floor(s/60)+'m '+s%60+'s';
  if(s<86400) return Math.floor(s/3600)+'h '+Math.floor(s%3600/60)+'m';
  return Math.floor(s/86400)+'d '+Math.floor(s%86400/3600)+'h';
}

export function practiceCSV({book,blind}){
  if(blind) throw Error('Reveal the session before exporting.');
  // Quantities and prices remain numeric. Never let a note start a formula,
  // even after a spreadsheet trims whitespace or drops leading control codes.
  function quote(v){
    if(typeof v==='number' && Number.isFinite(v)) return String(v);
    const text=String(v??'').replace(/[\p{Cc}\p{Cf}]/gu,' ').trim();
    const safe=/^[=+\-@＝＋－＠]/u.test(text)?"'"+text:text;
    return '"'+safe.replaceAll('"','""')+'"';
  }
  const utc=at=>at==null?'':new Date(at).toISOString();
  const header='Time UTC,Asset,Symbol,Side,Quantity,Fill USD,Reference USD,Execution cost incl fee USD,Fee USD,Gross P&L USD,Net fill P&L USD,Liquidity,Liquidation fee USD,Candle estimate,Realized P&L USD,Entry UTC,Reason,Trade ID,Order number,Submitted UTC,Quote UTC,Partial fill,Closed position,Ambiguous bar,Best open P&L USD,Worst open P&L USD,Leverage limit,Emotion,Reflection,Strategy,Note';
  return [header,...book.fills.map(f=>[
    new Date(f.at).toISOString(),...f.id.split(':'),actions[f.side],f.qty,f.price,f.reference,f.cost,f.fee??0,f.gross,f.net,f.liquidity,f.liquidationFee,f.catchUp,
    f.profit,utc(f.since),f.reason,f.tradeId,f.orderNum,utc(f.submittedAt),utc(f.quoteAt),f.partial,f.closed,f.ambiguous,
    f.mfe,f.mae,f.leverage,f.emotion,f.reflection,f.tag,f.note
  ].map(quote).join(','))].join('\r\n')+'\r\n';
}

function download(data){
  const csv=new Blob([practiceCSV(data)],{type:'text/csv;charset=utf-8'});
  const href=URL.createObjectURL(csv);
  const a=el('a',{href,download:'trades-'+data.mode+'-fills.csv'});
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(()=>URL.revokeObjectURL(href),60000);
}

function groups(title,rows){
  return el('section',{class:'ps-group'},el('h3',{},title),rows.map(r=>el('div',{class:'ps-row'},
    el('span',{},r.title,el('small',{},r.n+' '+(r.n===1?'trade':'trades')+' · '+rate(r.wins,r.n)+' won')),pnl(r.profit))));
}

function outcomes(wins,losses,flat){
  const counts=[wins,losses,flat];
  const words=[wins===1?'win':'wins',losses===1?'loss':'losses','flat'];
  const parts=counts.map((n,i)=>{
    if(!n) return null;
    const part=el('span',{class:['ps-win','ps-loss','ps-flat'][i]});
    part.style.flex=String(n);
    return part;
  });
  return [fine(counts.map((n,i)=>n+' '+words[i]).join(' · ')),el('div',{class:'ps-bar','aria-hidden':'true'},parts)];
}

function svg(name,attrs){
  const node=document.createElementNS('http://www.w3.org/2000/svg',name);
  for(const [key,value] of Object.entries(attrs)) node.setAttribute(key,value);
  return node;
}

function spark(values,reference){
  const high=Math.max(...values),low=Math.min(...values);
  const y=n=>high===low?38:5+66*(high-n)/(high-low);
  const x=i=>300*i/Math.max(1,values.length-1);
  const line=values.map((n,i)=>x(i).toFixed(2)+','+y(n).toFixed(2)).join(' ');
  const plot=svg('svg',{viewBox:'0 0 300 76','aria-hidden':'true',class:'ps-history '+tone(values.at(-1)-reference)});
  if(reference>=low&&reference<=high) plot.append(svg('line',{x1:0,x2:300,y1:y(reference),y2:y(reference)}));
  if(high===low) plot.append(svg('polyline',{points:'0,38 300,38'}));
  else plot.append(svg('polyline',{points:line}));
  return {plot,low,high,x,y};
}

// Keep updates small on the main screen. The report has the full stored window.
export function equityWidget(){
  const node=el('figure',{class:'ps-equity-widget'});
  let last='',dead=false;
  function update(book){
    if(dead) return;
    const marks=book.curve??[];
    const equity=totals(book).value;
    // A session can switch to a different account on the same minute.
    const tail=marks.slice(-120).map(p=>p[1]);
    if(tail.length) tail[tail.length-1]=equity;
    else tail.push(equity);
    if(tail.length===1) tail.unshift(book.initial);
    const key=book.initial+' '+tail.join();
    if(key===last) return;
    last=key;
    const {plot,low,high}=spark(tail,book.initial);
    node.replaceChildren(plot,el('figcaption',{},'Equity · '+(marks.length>1?'Last '+Math.min(marks.length,120)+' marks':'Since open')+' · '+money(low)+' – '+money(high)));
  }
  return {node,update,destroy:()=>{dead=true;node.replaceChildren();}};
}

function equityHistory(book,blind){
  const marks=book.curve;
  if(!marks?.length) return null;
  const values=marks.map(m=>m[1]),{plot,low,high,x,y}=spark(values,book.initial);
  const dot=svg('circle',{r:3,fill:'currentColor'});
  plot.append(dot);
  const at=el('span'),value=el('b');
  const range=el('input',{type:'range',min:0,max:marks.length-1,step:1,value:marks.length-1,'aria-label':'Inspect equity',hidden:marks.length===1});
  function show(){
    const i=+range.value;
    at.textContent=time(marks[i][0],blind);value.textContent=money(values[i]);
    range.setAttribute('aria-valuetext',at.textContent+', '+value.textContent);
    dot.setAttribute('cx',x(i));dot.setAttribute('cy',y(values[i]));
  }
  range.oninput=show;show();
  return el('figure',{class:'ps-equity-curve'},el('h3',{},'Equity history'),
    el('div',{class:'ps-row'},at,value),plot,range,el('figcaption',{class:'fine'},
    'Low '+money(low)+' · High '+money(high)+'. One mark per observed minute. Gaps connect consecutive marks. Up to 2,000 marks.'));
}

function realizedHistory(exits){
  if(exits.length<2) return null;
  const values=[0];
  for(const f of exits) values.push(values.at(-1)+f.profit);
  const {plot,low,high}=spark(values,0);
  return el('figure',{},plot,el('figcaption',{class:'fine'},'Realized P&L by exit · Low '+change(low)+' · High '+change(high)));
}

function calendar(book,blind,trades){
  if(blind||!book.daily?.length) return null;
  const months=new Map(),counts=new Map();
  for(const row of book.daily){
    const month=new Date(row[0]).toISOString().slice(0,7);
    if(!months.has(month)) months.set(month,[]);
    months.get(month).push(row);
  }
  for(const trade of trades){
    const day=marketDay(trade.at);
    counts.set(day,(counts.get(day)??0)+1);
  }
  const keys=[...months.keys()];
  let index=keys.length-1;
  const title=el('h3'),days=el('div',{class:'ps-days'}),selected=el('div',{'aria-live':'polite'});
  const prev=button('‹',()=>draw(-1),'ps-arrow',{'aria-label':'Previous active month'});
  const next=button('›',()=>draw(1),'ps-arrow',{'aria-label':'Next active month'});
  function draw(step){
    index+=step;
    const rows=months.get(keys[index]),first=new Date(keys[index]+'-01T00:00:00Z');
    prev.disabled=!index;next.disabled=index===keys.length-1;
    title.textContent=first.toLocaleString('en-US',{month:'long',year:'numeric',timeZone:'UTC'});
    days.replaceChildren(...['Su','Mo','Tu','We','Th','Fr','Sa'].map(d=>el('small',{},d)));
    for(let i=0;i<first.getUTCDay();i++) days.append(el('span'));
    for(let at=+first;new Date(at).getUTCMonth()===first.getUTCMonth();at+=86400000){
      const day=new Date(at).getUTCDate(),row=rows.find(r=>r[0]===at);
      if(!row){days.append(el('span',{},day));continue;}
      const net=row[2]-row[1],label=new Date(at).toLocaleString('en-US',{month:'short',day:'numeric',timeZone:'UTC'});
      const cell=button([day,el('small',{},net>0?'+':net<0?'−':'=')],choose,'ps-day '+tone(net),
        {'aria-label':label+' · '+change(net),'aria-pressed':'false'});
      function choose(){
        for(const b of days.querySelectorAll('button')) b.setAttribute('aria-pressed',String(b===cell));
        selected.replaceChildren(grid(metric(label+' · P&L',pnl(net)),metric('Completed trades',counts.get(at)??0),
          metric('Starting equity',money(row[1])),metric('Last equity',money(row[2]))));
      }
      days.append(cell);
      if(row===rows.at(-1)) choose();
    }
  }
  draw(0);
  return el('details',{},el('summary',{},'Daily P&L'),el('div',{class:'ps-row'},prev,title,next),days,selected,
    fine('New York days with recorded equity. Changes include open positions, financing and any gaps since the previous recorded day.'));
}

function excursions(t){
  if(!excursionsAvailable(t)) return null;
  return [metric('Best open P&L',pnl(t.mfe)),metric('Worst open P&L',pnl(t.mae))];
}

function positions(book,trades,blind){
  const live=Object.entries(book.positions).filter(([,p])=>excursionsAvailable(p));
  if(!live.length&&!trades.length) return null;
  const list=el('div'),more=button('Show more trades',append);
  let i=trades.length;
  function append(){
    const stop=Math.max(i-20,0);
    while(i>stop){
      const t=trades[--i];
      list.append(el('section',{class:'ps-review'},
        el('div',{class:'ps-row'},el('span',{},(blind?'':symbol(t.id)+' · ')+(t.side==='sell'?'Long':'Short'),
          el('small',{},time(t.at,blind))),pnl(t.profit)),
        fine(t.tag+' · '+t.reason+' · '+duration(t.at-t.since)),
        grid(metric('Entry fills',t.entries),metric('Exit fills',t.exits),excursions(t))));
    }
    more.hidden=!i;
  }
  append();
  return el('details',{},el('summary',{},'Positions & excursions'),
    fine('Best and worst open P&L use observed prices during each position. Earlier fills may lack this history.'),
    live.map(([id,p])=>el('section',{class:'ps-review'},el('h3',{},blind?'Open position':symbol(id)+' · Open'),grid(excursions(p)))),
    list,more);
}
function excursionsAvailable(t){return Number.isFinite(t.mfe)&&Number.isFinite(t.mae);}

function patterns(trades){
  const rows=recurring(trades);
  return el('details',{},el('summary',{},'Patterns to review'+(rows.length?' · '+rows.length:'')),
    rows.length?rows.map(r=>el('section',{class:'ps-review'},el('div',{class:'ps-row'},
      el('span',{},r.title,el('small',{},r.losses+' losses in '+r.n+' trades')),pnl(r.profit)),fine(r.prompt))):
      fine('No recurring losses detected yet.'),
    fine('Shows the largest net loss in each category with at least three trades and two thirds losing. Groups may overlap. A pattern does not establish a cause.'));
}

function scenarios(trades,book){
  const levels=[...new Set([1,2,4,5,10,book.leverage])].filter(n=>n>0).sort((a,b)=>a-b);
  const limits=breakdown(trades,t=>t.leverage?t.leverage+'× limit':null);
  return el('details',{},el('summary',{},'Leverage comparison'),
    limits.length?groups('Actual results by entry limit',limits):null,
    el('h3',{},'What if you used the full limit?'),
    fine('Resizes each completed trade independently against '+money(book.initial)+' in starting equity. Prices and fixed fees stay the same. Excludes compounding, financing, liquidity limits and forced exits.'),
    leverageScenarios(trades,book.initial,levels).map(r=>el('div',{class:'ps-row'},
      el('span',{},r.leverage+'×',el('small',{},'Worst trade '+change(r.worst))),
      el('span',{},pnl(r.average),el('small',{},'Per trade')))));
}

function results({book,benchmark,blind}){
  const {value,open}=totals(book),net=value-book.initial,trades=roundTrips(book),s=summary(trades);
  const exits=book.fills.filter(f=>f.profit!=null),losses=trades.filter(f=>f.profit<0).length;
  const fee=book.fills.reduce((n,f)=>n+(f.fee??0),0),cost=book.fills.reduce((n,f)=>n+f.cost,0);
  const hero=el('div',{class:'ps-hero'},
    fine('Total P&L'),el('div',{class:'ps-amount'},pnl(net),el('small',{},percent(net,book.initial))),
    grid(metric('Equity',money(value)),metric('Starting cash',money(book.initial)),
      metric('Realized',pnl(book.realized)),metric('Open P&L',pnl(open)),
      Number.isFinite(benchmark)?[metric('SPY return',percent(benchmark,1)),
        metric('Gap vs SPY',((net/book.initial-benchmark)*100).toFixed(2)+' pp')]:null),equityHistory(book,blind));
  const costs=el('details',{},el('summary',{},'Trading costs'),realizedHistory(exits),grid(
    metric('Fill difference',money(cost-fee)),metric('Fees',money(fee)),metric('Financing',money(book.financing??0))),
    fine('Fill difference is the absolute gap between the fill and reference prices times quantity. Realized and open P&L include fees. Total P&L also deducts financing.'));
  const history=[calendar(book,blind,trades),positions(book,trades,blind),costs];
  if(!s.count) return [hero,fine('Fully close a position to see trading statistics. Partial exits already count toward realized P&L.'),...history];
  const tags=s.byTag.filter(r=>!['Rumor','News'].includes(r.title));
  const paired=['Rumor','News'].map(name=>s.byTag.find(r=>r.title===name));
  const netExits=trades.reduce((sum,f)=>sum+f.profit,0);
  const run=streaks(trades),moods=breakdown(trades,t=>t.emotion&&t.emotion!=='Unspecified'?t.emotion:null);
  return [hero,
    el('section',{class:'ps-group'},el('h3',{},'Closed trades'),
      outcomes(s.wins,losses,s.count-s.wins-losses),
      grid(metric('Win rate',rate(s.wins,s.count)),
        metric('Profit factor',s.wins && !losses?'No losses':ratio(s.factor)),
        metric('Average win',s.avgWin==null?'—':pnl(s.avgWin)),
        metric('Average loss',s.avgLoss==null?'—':pnl(s.avgLoss)),
        metric('Payoff ratio',s.avgLoss==null||s.avgWin==null?'—':ratio(s.avgWin/-s.avgLoss)),
        metric('P&L per trade',pnl(netExits/s.count)),
        metric('Average hold',duration(s.duration)),metric('Max drawdown',percent(book.drawdown,1)),
        metric('Current streak',run.current?Math.abs(run.current)+(run.current>0?' winning':' losing'):'Flat'),
        metric('Longest win / loss',run.wins+' / '+run.losses)),
      fine(s.count+' completed · '+exits.length+' exit fills. Partial exits combine when the position closes. A flat trade ends a streak. Profit factor divides total wins by total losses. Payoff ratio compares average win and loss sizes.')),
    ...history,patterns(trades),scenarios(trades,book),
    el('section',{class:'ps-group'},el('h3',{},'Rumor vs news'),
      grid(paired.map((row,i)=>metric(i?'News':'Rumor',row?
        [pnl(row.profit),el('small',{},row.wins+' of '+row.n+' won')]: '—'))),
      paired.every(Boolean)?null:fine('Use Rumor or News when entering a trade to compare them here.')),
    tags.length?groups('Other strategies',tags):null,
    moods.length?groups('Entry emotions',moods):null,
    groups('Entry hours',s.byHour),
    fine('Ranked by realized P&L. Hours and emotions use the first entry in Eastern time.'+(tags.some(r=>r.title==='Mixed')?' Mixed combines positions built with different tags.':''))];
}

function notes(f,{book,blind,mode,edit}){
  if(blind) return null;
  const root=el('div'),readout=el('div'),status=el('p',{role:'status',class:'fine'});
  const start=edit?button('Edit journal',open):null;
  function show(){
    readout.replaceChildren();
    if(f.emotion&&f.emotion!=='Unspecified') readout.append(fine('Emotion · '+f.emotion));
    if(f.note) readout.append(el('p',{class:'ps-note'},f.note));
    if(f.reflection) readout.append(el('p',{class:'ps-note'},el('strong',{},'Reflection · '),f.reflection));
    if(start) readout.append(start);
  }
  function open(){
    status.textContent='';
    const mood=el('select',{},emotions.map(name=>el('option',{value:name,selected:name===f.emotion},name)));
    const note=el('textarea',{rows:2,maxlength:160},f.note??'');
    const reflection=el('textarea',{rows:3,maxlength:400,placeholder:'What would you repeat or change?'},f.reflection??'');
    function finish(){show();start.focus();}
    function save(){
      const patch={emotion:mood.value,note:note.value.trim(),reflection:reflection.value.trim()};
      const index=book.fills.indexOf(f);
      try{
        edit((data,run)=>{
          const live=run?.book.fills[index];
          const keys=['id','tradeId','orderNum','side','qty','price','at','emotion','note','reflection'];
          if(data.mode!==mode||!live||keys.some(k=>f[k]!==live[k])) throw Error('Trade changed. Reopen Results and try again.');
          Object.assign(live,patch);
        });
      }catch(error){status.textContent=error.message;return;}
      Object.assign(f,patch);
      finish();
      status.textContent='Journal saved.';
    }
    readout.replaceChildren(el('div',{class:'ps-editor'},
      el('label',{},'Emotion',mood),el('label',{},'Trade notes',note),el('label',{},'Reflection',reflection),
      button('Save journal',save,'primary'),button('Cancel',finish)));
    mood.focus();
  }
  show();
  root.append(readout,status);
  return root;
}
function elapsed(ms){
  return ms<0?'—':ms<1000?Math.round(ms)+' ms':ms<60000?(ms/1000).toFixed(2)+'s':duration(ms);
}
function fillItem(f,data){
  const {blind}=data;
  const label=actions[f.side]+(blind?'':' '+symbol(f.id));
  return el('details',{class:'ps-fill'},el('summary',{},
    el('span',{},label,el('small',{},time(f.at,blind))),
    f.profit==null?el('b',{},price(f.price)):pnl(f.profit)),
    fine([f.reason,f.liquidity,f.catchUp?'1m catch-up estimate':'',f.tag,f.partial?'Partial fill':'',f.closed===false?'Partial exit':'',f.closed?'Position closed':''].filter(Boolean).join(' · ')),
    f.ambiguous?fine('The order of prices within this bar could change the execution.'):null,
    grid(
      metric('Quantity',qty(f.qty)),metric('Fill',price(f.price)),
      metric('Reference',price(f.reference)),metric('Cost incl. fee',money(f.cost)),
      metric('Notional',money(f.price*f.qty)),metric('Fees',price(f.fee??0)),
      f.gross!=null?[metric('Gross P&L',pnl(f.gross)),metric('Net P&L',pnl(f.net))]:null,
      f.liquidationFee?metric('Liquidation fee included',price(f.liquidationFee)):null,
      f.entryFee!=null?[metric('Entry fees allocated',price(f.entryFee)),metric('Realized P&L',pnl(f.profit))]:null,
      f.since!=null?[metric('Held',duration(f.at-f.since)),metric('Exit return',f.basis>0?percent(f.profit,f.basis):'—')]:null,
      f.submittedAt!=null?metric('Order to fill',elapsed(f.at-f.submittedAt)):null,
      f.quoteAt!=null?metric('Quote age at fill',elapsed(f.at-f.quoteAt)):null,
      excursions(f),
      f.leverage?metric('Leverage limit',f.leverage+'×'):null),
    f.net!=null?fine('Net P&L deducts this fill’s fees. Realized P&L also deducts the entry fees for the units closed.'):null,
    notes(f,data));
}

function journal(data){
  const {book,blind}=data;
  const report=!blind&&data.exportPDF?.();
  if(!book.fills.length) return [fine('No fills yet.'),report];
  const select=el('select',{'aria-label':'Filter fills'},
    ['All fills','Entries','Exits',...new Set(book.fills.map(f=>f.tag))].map(t=>el('option',{value:t},t)));
  const list=el('div',{}), count=el('p',{class:'fine',role:'status'});
  const more=button('Show more fills',append,'secondary');
  let rows=[],offset=0;
  function append(){
    const page=rows.slice(offset,offset+30);
    list.append(...page.map(f=>fillItem(f,data)));
    offset+=page.length;
    more.hidden=offset>=rows.length;
  }
  function draw(){
    rows=book.fills.filter(f=>select.value==='All fills'||(select.value==='Entries'&&f.profit==null)||
      (select.value==='Exits'&&f.profit!=null)||f.tag===select.value).reverse();
    count.textContent=rows.length+' '+(rows.length===1?'fill':'fills')+' · Newest first';
    list.replaceChildren();offset=0;append();
  }
  select.onchange=draw;
  draw();
  return [report,select,count,list,more,blind?fine('Notes and exports remain hidden during blind replay.'):
    button('Download all fills as CSV',()=>download(data),'secondary')];
}

// Only compare an exit against already-revealed minutes of its own symbol.
// An incomplete chart is never treated as complete evidence of a missed high.
export function exitReview(fills,bars,id){
  if(!bars?.length) return [];
  const end=bars.at(-1)[0];
  return review(fills.filter(f=>f.id===id && f.at>=bars[0][0] && f.at<end),bars);
}
function exits({book,blind,id,bars}){
  const entries=exitReview(book.fills,bars,id).reverse();
  const label=blind?'This session':symbol(id);
  if(!entries.length) return [el('h3',{},label),fine('Close a trade and wait for a later one-minute bar. Only exits within the loaded chart are compared.')];
  const list=el('div',{}),more=button('Show more exits',append,'secondary');
  let i=0;
  function append(){
    for(const {f,best,later} of entries.slice(i,i+20)){
      list.append(el('section',{class:'ps-review'},
        el('div',{class:'ps-row'},el('span',{},actions[f.side]+' · '+f.reason,el('small',{},time(f.at,blind))),pnl(f.profit)),
        grid(metric('Best extra gain',money(best)),metric(later<0?'Loss avoided':'Extra if held',money(Math.abs(later))))));
      i++;
    }
    more.hidden=i===entries.length;
  }
  append();
  return [el('h3',{},label),fine('Through the latest visible bar at '+time(bars.at(-1)[0],blind)+'. Only exits and prices within this chart are included.'),
    fine('Best extra gain uses the most favorable later price. The second figure compares holding until the latest price with exiting. Both use the exit reference and exclude new costs.'),
    list,more];
}

export function practiceStats({book,blind=false,bars=[],id,mode,benchmark,edit,exportPDF}){
  const data={...structuredClone({book,blind,bars,id,mode,benchmark}),edit,exportPDF};
  const body=el('div',{class:'ps-panel'});
  const tabs=el('div',{class:'ps-tabs',role:'group','aria-label':'Trading reports'});
  const views=[['Results',results],['Journal',journal],['Exit review',exits]];
  function show(index){
    [...tabs.children].forEach((b,i)=>b.setAttribute('aria-pressed',String(i===index)));
    body.replaceChildren(...views[index][1](data).filter(Boolean));
  }
  views.forEach(([label],i)=>tabs.append(button(label,()=>show(i),'ps-tab')));
  show(0);
  return el('div',{class:'practice-stats'},fine((mode==='replay'?'Replay':'Live')+' · Snapshot when opened'),tabs,body);
}
