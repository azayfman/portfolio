// Practice-only snapshots. No account storage, quote fetches or real portfolio data.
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
  const header='Time UTC,Asset,Symbol,Side,Quantity,Fill USD,Reference USD,Execution cost incl fee USD,Fee USD,Realized P&L USD,Entry UTC,Reason,Strategy,Note';
  return [header,...book.fills.map(f=>[
    new Date(f.at).toISOString(),...f.id.split(':'),actions[f.side],f.qty,f.price,f.reference,f.cost,f.fee??0,
    f.profit,f.since==null?'':new Date(f.since).toISOString(),f.reason,f.tag,f.note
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
    el('span',{},r.title,el('small',{},r.n+' '+(r.n===1?'exit':'exits')+' · '+rate(r.wins,r.n)+' won')),pnl(r.profit))));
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

function results({book,benchmark,blind}){
  const {value,open}=totals(book),net=value-book.initial, s=summary(book.fills);
  const exits=book.fills.filter(f=>f.profit!=null);
  const losses=exits.filter(f=>f.profit<0).length;
  const fee=book.fills.reduce((n,f)=>n+(f.fee??0),0);
  const hero=el('div',{class:'ps-hero'},
    fine('Total P&L'),el('div',{class:'ps-amount'},pnl(net),el('small',{},percent(net,book.initial))),
    grid(metric('Equity',money(value)),metric('Starting cash',money(book.initial)),
      metric('Realized',pnl(book.realized)),metric('Open P&L',pnl(open)),
      Number.isFinite(benchmark)?[metric('SPY return',percent(benchmark,1)),
        metric('Gap vs SPY',((net/book.initial-benchmark)*100).toFixed(2)+' pp')]:null),equityHistory(book,blind));
  const costs=el('details',{},el('summary',{},'Trading costs'),realizedHistory(exits),grid(
    metric('Fill difference',money(s.cost-fee)),metric('Fees',money(fee)),metric('Financing',money(book.financing??0))),
    fine('Fill difference is the absolute gap between the fill and reference prices times quantity. Realized and open P&L include fees. Total P&L also deducts financing.'));
  if(!s.count) return [hero,fine('Close a position to see win rate, payoff ratio and performance by strategy and entry hour.'),costs];
  const tags=s.byTag.filter(r=>!['Rumor','News'].includes(r.title));
  const paired=['Rumor','News'].map(name=>s.byTag.find(r=>r.title===name));
  const netExits=exits.reduce((sum,f)=>sum+f.profit,0);
  return [hero,
    el('section',{class:'ps-group'},el('h3',{},'Closed trades'),
      outcomes(s.wins,losses,s.count-s.wins-losses),
      grid(metric('Win rate',rate(s.wins,s.count)),
        metric('Profit factor',s.wins && !losses?'No losses':ratio(s.factor)),
        metric('Average win',s.avgWin==null?'—':pnl(s.avgWin)),
        metric('Average loss',s.avgLoss==null?'—':pnl(s.avgLoss)),
        metric('Payoff ratio',s.avgLoss==null||s.avgWin==null?'—':ratio(s.avgWin/-s.avgLoss)),
        metric('P&L per exit',pnl(netExits/s.count)),
        metric('Average hold',duration(s.duration)),metric('Max drawdown',percent(book.drawdown,1))),
      fine('Each partial exit counts once. Profit factor divides total wins by total losses. Payoff ratio compares average win and loss sizes.')),
    costs,
    el('section',{class:'ps-group'},el('h3',{},'Rumor vs news'),
      grid(paired.map((row,i)=>metric(i?'News':'Rumor',row?
        [pnl(row.profit),el('small',{},row.wins+' of '+row.n+' won')]: '—'))),
      paired.every(Boolean)?null:fine('Use Rumor or News when entering a trade to compare them here.')),
    tags.length?groups('Other strategies',tags):null,
    groups('Entry hours',s.byHour),
    fine('Ranked by realized P&L. Hours use the first entry in Eastern time.'+(tags.some(r=>r.title==='Mixed')?' Mixed combines positions built with different tags.':''))];
}

function fillItem(f,blind){
  const label=actions[f.side]+(blind?'':' '+symbol(f.id));
  return el('details',{class:'ps-fill'},el('summary',{},
    el('span',{},label,el('small',{},time(f.at,blind))),
    f.profit==null?el('b',{},price(f.price)):pnl(f.profit)),
    fine(f.reason+' · '+f.tag),grid(
      metric('Quantity',qty(f.qty)),metric('Fill',price(f.price)),
      metric('Reference',price(f.reference)),metric('Cost incl. fee',money(f.cost)),
      metric('Notional',money(f.price*f.qty)),metric('Fee',money(f.fee??0)),
      f.since!=null?[metric('Held',duration(f.at-f.since)),metric('Exit return',f.basis>0?percent(f.profit,f.basis):'—')]:null),
    !blind && f.note?el('p',{class:'ps-note'},f.note):null);
}

function journal(data){
  const {book,blind}=data;
  if(!book.fills.length) return [fine('No fills yet.')];
  const select=el('select',{'aria-label':'Filter fills'},
    ['All fills','Entries','Exits',...new Set(book.fills.map(f=>f.tag))].map(t=>el('option',{value:t},t)));
  const list=el('div',{}), count=el('p',{class:'fine',role:'status'});
  const more=button('Show more fills',append,'secondary');
  let rows=[],offset=0;
  function append(){
    const page=rows.slice(offset,offset+30);
    list.append(...page.map(f=>fillItem(f,blind)));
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
  return [select,count,list,more,blind?fine('Notes and exports remain hidden during blind replay.'):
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

export function practiceStats({book,blind=false,bars=[],id,mode,benchmark}){
  const data=structuredClone({book,blind,bars,id,mode,benchmark});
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
