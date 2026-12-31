// Read-only tools for the active market. Quotes, orders and account state stay
// with the controller. No headline, scanner row or book level can trigger a fill.
import {el,button,store,link,toast} from './core.js';
import {morningReport} from './practice-morning.js';
import {headlines,ago,lateBulletin} from './news.js';
import {labels,phase} from './events.js';
import {price,percent,tone} from './math.js';
import {readyDepth,topDepth} from './practice-depth.js';

const symbol=id=>id.split(':')[1];
const hint=text=>el('p',{class:'pt-hint'},text);
const set=(node,text)=>{if(node.textContent!==text) node.textContent=text;};
const compact=new Intl.NumberFormat('en-US',{notation:'compact',maximumFractionDigits:2});
const size=n=>n>0&&n<.01?n.toLocaleString('en-US',{maximumSignificantDigits:3}):compact.format(n);
const liquid=['crypto:BTC','crypto:ETH','crypto:SOL','stock:SPY','stock:QQQ','stock:NVDA','stock:TSLA','stock:AAPL',
  'stock:MSFT','stock:AMZN','stock:META','stock:AMD','stock:GOOGL','stock:IWM','stock:PLTR','stock:DIA'];

function bulletin(ctx){
  const node=el('div',{class:'pm-news',hidden:true});
  let source,id,stories=[],seen,stamp;
  function reset(){
    source=id=seen=stamp=null;stories=[];node.hidden=true;
    node.replaceChildren();
  }
  function update(now){
    const active=ctx.run().id;
    if(id!==active){reset();id=active;}
    if(!store.news){if(source) reset();return;}
    if(source!==store.news){
      const [type,code]=id.split(':'),item=store.state.items.find(i=>i.id===id);
      stories=headlines(store,'all',{type,symbol:code,name:item?store.nameOf(item):code},{free:store.state.free});
      const additions=seen&&stories.filter(n=>!seen.has(n.t)&&n.at>=(source.made??source.fetchedAt??0)-60000);
      if(additions?.length&&!document.hidden){
        const latest=additions[0],kind=labels[phase(latest.t)];
        toast(code+' · '+kind+' · '+latest.t.slice(0,100));
        if(ctx.run().book.sounds) ctx.ping();
      }
      seen=new Set(stories.map(n=>n.t));source=store.news;stamp=null;
    }
    if(stamp===Math.floor(now/60000)) return;
    stamp=Math.floor(now/60000);
    const latest=stories[0],rumor=stories.find(n=>phase(n.t)==='rumor'&&now-n.at<86400000);
    node.hidden=!latest;
    node.replaceChildren();
    if(!latest) return;
    for(const n of new Set([latest,rumor].filter(Boolean))){
      const kind=phase(n.t);
      node.append(el('div',{},hint((kind==='rumor'?'Unverified rumor':labels[kind])+' · '+n.s+' · '+ago(n.at,now)),link(n.u,n.t)));
    }
    if(lateBulletin(source.made,now)) node.append(hint('Delayed feed · Published '+ago(source.made,now)));
  }
  return {node,update,reset};
}

// Use the opening price of the oldest observed minute in the current
// five-minute window. Never backfill missing or stale volume with a guess.
function observation(ctx,id,now){
  const q=ctx.quote(id),block=ctx.block(id)||(!q&&(ctx.status(id)||'Waiting for a price'));
  const row={id,last:q?.price,stale:!!block,status:block||ctx.status(id)};
  if(block||!q) return row;
  const bars=ctx.series(id),start=(Math.floor(now/60000)-4)*60000;
  let volume=0;
  for(let i=bars.length-1;i>=0&&bars[i][0]>=start;i--){
    const [at,,open,,,,size]=bars[i];
    if(at>now) continue;
    if(open>0) row.move=(q.price-open)/open;
    if(size>0) volume+=size;
  }
  if(volume>0) row.volume=volume;
  return row;
}
function select(label,values){
  return el('select',{'aria-label':label},Object.entries(values).map(([value,text])=>el('option',{value},text)));
}
function scanner(ctx,focus,morning){
  const universe=select('Scanner list',{auto:'All',am:'9 AM report',mine:'My list',liquid:'Popular',held:'Positions'});
  const sort=select('Sort scanner',{abs:'Biggest moves',move:'Gainers',loss:'Losers',volume:'Most volume',last:'Highest price',low:'Lowest price'});
  const list=el('div',{class:'pm-list'}),status=hint('');
  const prev=button('Previous',()=>pageBy(-1),'pt-link'),next=button('Next',()=>pageBy(1),'pt-link');
  const pages=el('div',{class:'pt-row',hidden:true},prev,next);
  const node=el('details',{class:'pt-tape'},el('summary',{},'Market movers'),
    el('div',{class:'pm-controls'},universe,sort),status,pages,
    el('div',{class:'pm-columns pt-hint'},'Symbol',el('span',{},'Last'),el('span',{},'Move'),el('span',{},'Volume')),list,
    hint('Up to 16 symbols per page. Change and volume use observed trades in the current minute and four prior minutes. Missing ticks and warm-up can distort both. Volume is in shares or coins. Stocks require a Finnhub key.'));
  let subscription='',last=0,start=0,group='';
  function pageBy(n){
    start+=n*16;last=0;list.scrollTop=0;update(Date.now());
  }
  function reset(){
    if(subscription) ctx.scan([]);
    node.open=false;list.replaceChildren();subscription='';last=start=0;
  }
  function update(now){
    if(!node.open||ctx.replay()){if(subscription) reset();return;}
    if(last&&now-last<1000) return;
    last=now;
    const {id,book}=ctx.run(),mine=store.state.items.map(i=>i.id),held=Object.keys(book.positions);
    const am=universe.value==='am',date=am?morning.label():'';
    const choices={auto:[id,...held,...mine,...liquid],am:am?morning.ids():[],mine,held,liquid};
    const all=[...new Set(choices[universe.value])];
    if(group!==date||start>=all.length||start<0) start=0;
    group=date;
    const ids=all.slice(start,start+16);
    pages.hidden=all.length<=16;
    prev.disabled=!start;next.disabled=start+16>=all.length;
    if(subscription!==ids.join()){
      subscription=ids.join();ctx.scan(ids);list.replaceChildren();
    }
    const shown=start?(start+1)+'–'+(start+ids.length):ids.length;
    set(status,(date?date+' · ':'')+(ids.length?'Showing '+shown+' of '+all.length+' · Up to 5 min':am?'No confirmed matches.':'No symbols in this list.'));
    const rows=ids.map(id=>observation(ctx,id,now));
    function value(r){
      if(r.stale) return -Infinity;
      if(sort.value==='abs') return Math.abs(r.move);
      if(sort.value==='loss') return -r.move;
      if(sort.value==='low') return -r.last;
      return r[sort.value];
    }
    const rank=r=>Number.isFinite(value(r))?value(r):-Infinity;
    rows.sort((a,b)=>rank(b)-rank(a));
    // Keep a symbol in place while a finger or keyboard is selecting it.
    if(list.matches(':active')) return;
    if(list.contains(document.activeElement)){
      const byID=new Map(rows.map(r=>[r.id,r]));
      for(const b of list.children){
        const row=byID.get(b.dataset.id);
        if(row) paint(b,row);
      }
      delete list.dataset.rows;
      return;
    }
    const key=rows.map(r=>[r.id,r.last,r.move,r.volume,r.stale&&r.status].join('|')).join('/');
    if(list.dataset.rows===key&&list.children.length===rows.length) return;
    list.dataset.rows=key;
    list.replaceChildren(...rows.map(r=>{
      const b=button([],()=>focus(r.id),'pm-columns',{'data-id':r.id});
      paint(b,r);
      return b;
    }));
  }
  function paint(b,r){
    b.classList.toggle('pm-muted',r.stale);
    b.replaceChildren(
      el('strong',{},symbol(r.id),el('small',{},r.id.startsWith('stock:')?'Stock / ETF':'Crypto')),
      el('span',{},r.last?price(r.last):'—'),
      el('span',{class:r.move==null?'':tone(r.move)},r.move==null?'—':percent(r.move,1)),
      el('span',{},r.volume?size(r.volume):'—'));
    if(r.stale) b.append(el('small',{class:'pm-state'},r.status));
  }
  universe.onchange=()=>{start=0;last=0;update(Date.now());};
  node.ontoggle=sort.onchange=()=>{last=0;update(Date.now());};
  return {node,update,reset};
}

const currency=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',minimumFractionDigits:2,maximumFractionDigits:10});
function ladder({bids,asks}){
  const max=Math.max(1e-12,...bids.concat(asks).map(([,s])=>s||0));
  const column=(title,rows,tone)=>el('div',{class:'pm-depth'},
    el('div',{class:'pt-hint'},title,el('span',{},'Size')),
    rows.map(([p,s])=>{
      const node=el('div',{class:tone},currency.format(p),el('span',{},s>0?size(s):'—'));
      if(s>0) node.style.setProperty('--level',(100*s/max)+'%');
      return node;
    }));
  return el('div',{class:'pm-book'},column('Bid',bids,'up'),column('Ask',asks,'down'));
}

function depth(ctx){
  const title=el('summary'),status=hint(''),table=el('div'),notes=hint('');
  const node=el('details',{class:'pt-tape'},title,status,table,notes);
  let id,lastQuote,version;
  function clear(){
    lastQuote=version=null;table.replaceChildren();status.textContent='';
  }
  function reset(){id=null;node.open=false;clear();title.textContent=notes.textContent='';}
  function update(now){
    if(ctx.replay()) return;
    const active=ctx.run().id,stock=active.startsWith('stock:');
    if(id!==active){
      clear();id=active;
      title.textContent=(stock?'Top of book':'Level 2')+' · '+symbol(id);
      notes.textContent=stock?'Stock depth is unavailable. Bid and ask appear only if the feed supplies them.':
        'Coinbase USD · Five price levels per side. Bars show relative size. Market orders use the full live book.';
    }
    if(!node.open) return;
    if(stock){
      const q=ctx.quote(id),blocked=ctx.block(id);
      if(blocked||!Number.isFinite(q?.bid)||q.bid<=0||!Number.isFinite(q.ask)||q.ask<q.bid){
        set(status,blocked||'No bid or ask in this feed.');
        if(lastQuote){table.replaceChildren();lastQuote=null;}
      }else if(q!==lastQuote){
        set(status,'Latest quoted prices');
        table.replaceChildren(ladder({bids:[[q.bid,q.bidSize]],asks:[[q.ask,q.askSize]]}));
        lastQuote=q;
      }
    }else{
      const book=ctx.quote(id)?.depth;
      if(!readyDepth(book,now,ctx.run().book.maxAge)){
        if(lastQuote) clear();
        set(status,'Waiting for live Coinbase depth');
      }else if(book!==lastQuote||version!==book.version){
        set(status,'Live · Coinbase Level 2');
        table.replaceChildren(ladder(topDepth(book)));
        lastQuote=book;version=book.version;
      }
    }
  }
  node.ontoggle=()=>node.open?update(Date.now()):clear();
  return {node,update,reset};
}

export function marketTools(ctx,focus){
  const morning=morningReport(focus);
  const parts=[bulletin(ctx),scanner(ctx,focus,morning),depth(ctx)];
  const node=el('div',{class:'pm-tools',hidden:true},parts.map(p=>p.node));
  let dead=false;
  function reset(){node.hidden=true;morning.reset();for(const p of parts) p.reset();}
  function update(){
    if(dead) return;
    if(ctx.replay()){if(!node.hidden) reset();return;}
    node.hidden=false;
    const now=Date.now();
    morning.update(now);
    for(const p of parts) p.update(now);
  }
  return {node,morning,update,reset,destroy(){dead=true;reset();}};
}
