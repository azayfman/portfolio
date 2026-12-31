// Market data only. Quotes retain provider time even when a REST request was just made.
import {getJSON, getQuote, getToday, QuoteError} from './providers.js';
import {closeOf, marketDay, isOpen, stockSession, newYork, tradingDay} from './market.js';
import {applyDepth,depthBook,readyDepth} from './practice-depth.js';
import {validBar} from './bars.js';

const MIN = 60000;
const coinURL = 'https://api.exchange.coinbase.com/products/';
const ticker = /^(stock|crypto):([A-Z0-9][A-Z0-9.-]{0,14})$/;
const positive = x => (typeof x==='string'||typeof x==='number') && Number.isFinite(+x) && +x>0;
const errors = {
  key:'Check the API key in Settings.',
  denied:'Your plan does not include this data.',
  limit:'Provider limit reached. Wait a minute.',
  unknown:'No data for this symbol or session.',
  network:'Market data unavailable. Check your connection.'
};
const problem = (kind,text=errors[kind]) => new QuoteError(kind,text);

const channels=['level2','ticker','market_trades','heartbeats'];
function subscribeCoins(ws,type,products,initial=false){
  for(const channel of channels){
    if(channel==='heartbeats'&&!initial) continue;
    ws.send(JSON.stringify({type,product_ids:products,channel}));
  }
}

// One socket per service. Each symbol has independent freshness and polling state.
// Only the UI may coalesce paints. Send every trade to the order engine, including
// price reversals within the same millisecond in one Finnhub packet.
function service(stock,slots,key,onQuote,onStatus,extended,onDepth) {
  const controller = new AbortController(), {signal} = controller;
  let sequence, socket, lastPacket=0, failures=0, reconnect=0, nextPoll=0, blocked=false;
  function status(s,text) {
    if (!signal.aborted && s.status!==text) {
      s.status=text;
      onStatus(s.id,text);
    }
  }
  function deliver(s,q,stream) {
    const now=Date.now(), {at,price,volume,trade,source}=q;
    if (signal.aborted || !s || s.removed || !positive(price) || !Number.isSafeInteger(at) ||
        at<=0 || at<s.last) return;
    if (at>now+2000) {
      if (now-s.last>15000) status(s,'Future timestamp · check your clock');
      return;
    }
    if (now-at>15000) {
      if (now-s.last>15000) status(s,'Delayed price · waiting for a fresh trade');
      return;
    }
    if (stream) {
      s.streamed=now;
      failures=0;
    } else if (at===s.last || now-s.streamed<4000) return;
    if (trade!=null) {
      if (s.seen.has(trade)) return;
      if (s.seen.size>=256) s.seen.delete(s.seen.values().next().value);
      s.seen.add(trade);
    }
    s.last=at;
    status(s,source);
    if (signal.aborted) return;
    onQuote({id:s.id,price:+price,at,source,
      ...(!stock&&{depth:s.book,marketTrade:true}),...(trade!=null&&{tradeId:trade}),...(positive(volume)&&{volume:+volume}),...(q.bid&&{bid:q.bid,ask:q.ask})});
  }
  function disconnect() {
    if(!stock) for(const s of slots.values()){
      if(s.book) s.book.at=0;
      s.book=null;
      if(!signal.aborted) status(s,'Reconnecting to Coinbase…');
    }
    const old=socket;
    socket=null;
    try { old?.close(); } catch {}
    reconnect=Date.now()+Math.min(60000,2000*2**Math.min(5,failures++));
  }
  function coinPacket(m){
    // Sequence numbers span ALL channels and products on this connection.
    if(!Number.isSafeInteger(m?.sequence_num)||sequence!=null&&m.sequence_num!==sequence+1){
      disconnect();return;
    }
    sequence=m.sequence_num;
    const at=Date.parse(m.timestamp),now=Date.now();
    if(!Array.isArray(m.events)||!Number.isFinite(at)) return;
    if(m.channel==='heartbeats'){failures=0;return;}
    const trades=[];
    for(const event of m.events){
      if(m.channel==='l2_data'||m.channel==='level2'){
        const s=slots.get(event?.product_id);
        if(!s) continue;
        const book=s.book??=depthBook();
        if(!applyDepth(book,event,at)){disconnect();return;}
        onDepth(s.id,book);
      }else if(m.channel==='ticker'){
        for(const t of event.tickers||[]){
          const s=slots.get(t.product_id);
          // Seed the display between prints. Tickers are never matched,
          // and cannot push the exchange trade watermark forward.
          if(!s||!positive(t.price)||now-at>15000||at>now+2000||now-s.last<5000) continue;
          onQuote({id:s.id,at,price:+t.price,depth:s.book,indicative:true,source:'Coinbase ticker'});
        }
      }else if(m.channel==='market_trades'&&event.type==='update'){
        for(const t of event.trades||[]) if(t?.trade_id!=null&&positive(t.size))
          trades.push({...t,at:Date.parse(t.time)});
      }
    }
    for(const t of trades.sort((a,b)=>a.at-b.at||Number(a.trade_id)-Number(b.trade_id))){
      const s=slots.get(t.product_id);
      if(!s) continue;
      const book=s.book;
      deliver(s,{price:t.price,at:t.at,volume:t.size,trade:String(t.trade_id),source:'Coinbase stream',
        ...(readyDepth(book,now,15)&&{bid:book.bids.prices[0],ask:book.asks.prices[0]})},true);
    }
  }
  function open() {
    sequence=null;
    lastPacket=Date.now();
    try {
      const ws=socket=new WebSocket(stock?'wss://ws.finnhub.io?token='+encodeURIComponent(key)
        :'wss://advanced-trade-ws.coinbase.com');
      ws.onopen=()=>{
        if (socket!==ws) return;
        lastPacket=Date.now();
        try {
          if (stock) {
            for (const symbol of slots.keys()) ws.send(JSON.stringify({type:'subscribe',symbol}));
          } else {
            subscribeCoins(ws,'subscribe',[...slots.keys()],true);
          }
        } catch { disconnect(); }
      };
      ws.onclose=ws.onerror=()=>{if (socket===ws) disconnect();};
      ws.onmessage=event=>{
        if (socket!==ws) return;
        let m;
        try { m=JSON.parse(event.data); } catch { if(!stock) disconnect();return; }
        lastPacket=Date.now();
        if (m?.type==='error') { disconnect(); return; }
        if (stock && m?.type==='trade' && Array.isArray(m.data)) {
          const trades=m.data.filter(t=>Number.isSafeInteger(t?.t)).sort((a,b)=>a.t-b.t);
          for (const trade of trades) {
            deliver(slots.get(trade.s),{price:trade.p,at:trade.t,volume:trade.v,source:'Finnhub stream'},true);
          }
        } else if(!stock) coinPacket(m);
      };
    } catch { disconnect(); }
  }
  async function poll(s) {
    s.pending=true;
    s.next=Date.now()+3000;
    try {
      const q={...await getQuote({symbol:s.symbol,type:'stock'},{key,signal}),source:'Finnhub quote'};
      if (!positive(q.price) || !positive(q.at)) throw problem('unknown');
      deliver(s,q,false);
    } catch (e) {
      if (signal.aborted || s.removed) return;
      if (Date.now()-s.last>15000) status(s,errors[e.kind]??errors.network);
      if (stock && e.kind==='key') {
        for (const item of slots.values()) status(item,errors.key);
        blocked=true;
        disconnect();
      }
      s.next=Date.now()+(['limit','unknown','denied'].includes(e.kind)?60000:5000);
      if (e.kind==='limit') nextPoll=s.next;
    } finally { s.pending=false; }
  }
  function pump() {
    const now=Date.now();
    if (signal.aborted || blocked) return;
    if (socket && now-lastPacket>(stock&&socket.readyState===1?45000:10000)) disconnect();
    if (!socket && now>=reconnect) open();
    if (!stock || now<nextPoll || (!isOpen(now) && !(extended && stockSession(now)))) return;
    // Pick the longest-waiting symbol. Respect the existing app-wide key quota.
    let due;
    for (const s of slots.values()) {
      if (!s.pending && now>=s.next && now-s.streamed>=4000 && (!due || s.next<due.next)) due=s;
    }
    if (due) {
      nextPoll=now+1500;
      poll(due);
    }
  }
  const timer=setInterval(pump,500);
  queueMicrotask(pump);
  return {
    close(){clearInterval(timer);controller.abort();disconnect();},
    update(next){
      const removed=[],added=[];
      for(const [symbol,s] of slots) if(!next.has(symbol)){
        s.removed=true;slots.delete(symbol);removed.push(symbol);
      }
      for(const [symbol,s] of next) if(!slots.has(symbol)){
        slots.set(symbol,s);added.push(symbol);
      }
      if(socket?.readyState!==1) return;
      // Keep the held symbols streaming through market changes and tab switches.
      try{
        for(const [type,products] of [['unsubscribe',removed],['subscribe',added]]){
          if(!products.length) continue;
          if(stock) for(const symbol of products) socket.send(JSON.stringify({type,symbol}));
          else subscribeCoins(socket,type,products);
        }
      }catch{disconnect();}
    }
  };
}

export function connectPractice({ids,key,onQuote,onStatus=()=>{},onDepth=()=>{},extended=false}) {
  const services=new Map();
  let prior=new Set();
  function update(ids){
    const stocks=new Map(),coins=new Map(),next=new Set(ids);
    for(const id of next){
      const parsed=ticker.exec(id);
      if(!parsed){onStatus(id,'Invalid symbol.');continue;}
      const stock=parsed[1]==='stock',symbol=parsed[2];
      if(stock&&!key){onStatus(id,'Add a Finnhub key in Settings for live stocks.');continue;}
      (stock?stocks:coins).set(stock?symbol:symbol+'-USD',{id,symbol,last:0,streamed:0,next:0,seen:new Set()});
      if(!prior.has(id)) onStatus(id,stock&&!isOpen()&&!extended?'Regular session closed':'Connecting…');
    }
    prior=next;
    for(const [stock,group] of [[true,stocks],[false,coins]]){
      const current=services.get(stock);
      if(!group.size){current?.close();services.delete(stock);}
      else if(current) current.update(group);
      else services.set(stock,service(stock,group,key,onQuote,onStatus,extended,onDepth));
    }
  }
  update(ids);
  const close=()=>{for(const s of services.values()) s.close();services.clear();};
  close.update=update;
  return close;
}

const iso = t=>new Date(t).toISOString();
const utc = t=>iso(t).slice(0,19).replace('T',' ');
function bounds(stock,date) {
  const day=Date.parse(date+'T00:00:00Z');
  if (!Number.isFinite(day) || iso(day).slice(0,10)!==date) throw problem('unknown','Choose a valid date.');
  if (!stock) return [day,day+240*MIN];
  if (!tradingDay(day)) throw problem('unknown','Choose a US trading day.');
  const noon=day+12*60*MIN;
  return [noon+(570-newYork(noon).minutes)*MIN,closeOf(day)];
}
function bar(t,c,o,h,l,v) {
  return [t,...[c,o,h,l].map(x=>positive(x)?+x:null),t,positive(v)?+v:null];
}
async function stockHistory(symbol,chartKey,signal,start,end,extended,archive=false) {
  if (!chartKey) throw problem('key','Add a Twelve Data key in Settings for stock minute history.');
  if (start==null&&!archive) return getToday({type:'stock',symbol},{chartKey,signal,minutes:1,extended});
  const canonical=s=>/^(BRK|BF)-[AB]$/.test(s)?s.replace('-','.'):s;
  const params=new URLSearchParams({symbol:canonical(symbol),country:'United States',interval:'1min',
    ...(archive?{outputsize:5000}:{start_date:utc(start),end_date:utc(end-MIN),outputsize:(end-start)/MIN}),
    timezone:'UTC',apikey:chartKey});
  if(extended) params.set('prepost','true');
  const r=await getJSON('https://api.twelvedata.com/time_series?'+params,signal);
  if (r?.status==='error') throw problem(({401:'key',403:'denied',429:'limit'})[r.code]??'unknown');
  const m=r?.meta;
  if (!Array.isArray(r?.values) || (m?.symbol && canonical(m.symbol)!==canonical(symbol)) ||
      (m?.currency && m.currency!=='USD') || (m?.country && m.country!=='United States') ||
      (m?.interval && m.interval!=='1min')) throw problem('unknown');
  return r.values.filter(v=>v?.datetime).map(v=>bar(Date.parse(String(v.datetime).replace(' ','T')+'Z'),v.close,v.open,v.high,v.low,v.volume));
}

// Charts and date replays use finished bars. Catch-up can request a partial minute.
// Undated live charts may contain gaps. Never fabricate missing minutes.
export async function minuteBars(id,{chartKey,signal,date,extended=false,window}={}) {
  const parsed=ticker.exec(id);
  if (!parsed) throw problem('unknown','Invalid symbol.');
  const stock=parsed[1]==='stock', symbol=parsed[2], now=Date.now();
  const [start,end]=window??(date?bounds(stock,date):[null,Math.floor(now/MIN)*MIN]);
  if (!window&&end>now) throw problem('unknown','Choose a completed session.');
  try {
    let points;
    if (stock) points=await stockHistory(symbol,chartKey,signal,start,end,extended);
    else {
      const range=start!=null?'&start='+iso(start)+'&end='+iso(end):'';
      const rows=await getJSON(coinURL+symbol+'-USD/candles?granularity=60'+range,signal);
      if (!Array.isArray(rows)) throw problem('unknown');
      points=rows.filter(Array.isArray).map(([t,l,h,o,c,v])=>bar(+t*1000,c,o,h,l,v));
    }
    if (signal?.aborted) throw problem('network');
    const result=points.filter(row=>validBar(row)&&row[0]>0&&(start==null||row[0]>=start)&&row[0]<end&&row[0]%MIN===0)
      .sort((a,b)=>a[0]-b[0]);
    if (date && (result.length!==(end-start)/MIN || result.some(([t],i)=>t!==start+i*MIN))) {
      throw problem('unknown','Session incomplete. Choose a different date or a more liquid symbol.');
    }
    if (!result.length&&!window) throw problem('unknown');
    return date?result:result.filter(([t],i)=>t!==result[i+1]?.[0]);
  } catch (err) {
    if (err instanceof QuoteError && err.message!==err.kind) throw err;
    throw problem(err.kind??'network');
  }
}

// Coinbase candles can lag the current minute. When available, trim boundary
// bars to actual prints inside the suspension window. This is a one-off REST
// read on resume, never a live quote source or proof of an entry fill.
export async function refineEdges(id,from,until,bars,signal){
  const symbol=ticker.exec(id)?.[2];
  if(!symbol||!id.startsWith('crypto:')||from>=until||!(from%MIN||until%MIN)) return bars;
  const trades=await getJSON(coinURL+symbol+'-USD/trades?limit=1000',signal);
  if(!Array.isArray(trades)||!trades.length) return bars;
  const prints=trades.filter(t=>positive(t?.price)).map(t=>({at:Date.parse(t.time),price:+t.price}))
    .filter(t=>Number.isFinite(t.at)).reverse().sort((a,b)=>a.at-b.at);
  if(!prints.length) return bars;
  const byMinute=new Map(bars.map(bar=>[bar[0],bar]));
  const first=Math.floor(from/MIN)*MIN,last=Math.floor((until-1)/MIN)*MIN;
  for(const time of new Set([first,last])){
    const start=Math.max(time,from),end=Math.min(time+MIN,until);
    if(prints[0].at>start||end-start===MIN) continue;
    const prices=prints.filter(p=>p.at>=time&&p.at>from&&p.at<time+MIN&&p.at<=until).map(p=>p.price);
    if(prices.length){
      byMinute.set(time,bar(time,prices.at(-1),prices[0],Math.max(...prices),Math.min(...prices),null));
    }else if(prints.at(-1).at>=end||first===last){
      byMinute.delete(time);
    }
  }
  return [...byMinute.values()].sort((a,b)=>a[0]-b[0]);
}

// Optional history for Pattern guide only. The trade matcher never receives
// this data. Fetch older pages serially and stay below Coinbase's public quota.
const pace=()=>new Promise(resolve=>setTimeout(resolve,160));
export async function patternArchive(id,seconds,{chartKey,signal,extended=false}={}){
  const parsed=ticker.exec(id);
  if(!parsed) throw problem('unknown','Invalid symbol.');
  const stock=parsed[1]==='stock',symbol=parsed[2],now=Date.now(),end=Math.floor(now/MIN)*MIN;
  if(stock){
    if(seconds<60||!chartKey) return {rows:[],notice:'Using observed trades only.'};
    const rows=await stockHistory(symbol,chartKey,signal,null,null,extended,true);
    const usable=rows.filter(row=>{
      const t=row[0];
      if(t>=end||t<=0||t%MIN!==0||!validBar(row)) return false;
      const session=stockSession(t);
      return session==='Regular'||!!(extended&&session&&t<closeOf(marketDay(t))+4*3600000);
    });
    return {rows:[...new Map(usable.map(r=>[r[0],r])).values()].sort((a,b)=>a[0]-b[0])};
  }
  if(seconds<60) return coinSeconds(symbol,now,signal);
  const rows=[];
  let notice='';
  for(let page=0;page<12&&!signal?.aborted;page++){
    const stop=end-page*290*MIN;
    try{
      const batch=await minuteBars(id,{signal,window:[stop-290*MIN,stop]});
      if(!batch.length) break;
      rows.unshift(...batch);
    }catch{notice='Earlier candles unavailable.';break;}
    if(page<11) await pace();
  }
  return {rows,notice};
}

async function coinSeconds(symbol,now,signal){
  // Coinbase's candle API starts at one minute. Use real trade IDs for
  // pagination and discard both partial edge buckets. Never split a minute
  // candle into invented second bars.
  const url=coinURL+symbol+'-USD/trades?limit=1000';
  const trades=new Map();
  let after,notice='';
  for(let page=0;page<12&&!signal?.aborted;page++){
    let batch;
    try{batch=await getJSON(url+(after?'&after='+after:''),signal);}
    catch{notice='Earlier trades unavailable.';break;}
    if(!Array.isArray(batch)||!batch.length) break;
    let oldest=Infinity,first=Infinity;
    for(const t of batch){
      const at=Date.parse(t?.time),key=Number(t?.trade_id);
      if(!Number.isSafeInteger(key)||key<=0||!Number.isFinite(at)||at>now||!positive(t.price)||!positive(t.size)) continue;
      oldest=Math.min(oldest,key);first=Math.min(first,at);
      trades.set(key,{at,key,price:+t.price,size:+t.size});
    }
    if(!Number.isFinite(oldest)||oldest>=after||first<now-7200000||batch.length<1000) break;
    after=oldest;
    if(page<11) await pace();
  }
  const list=[...trades.values()].sort((a,b)=>a.at-b.at||a.key-b.key);
  if(!list.length) return {rows:[],notice:notice||'Using observed trades only.'};
  const step=5000,start=(Math.floor(list[0].at/step)+1)*step,end=Math.floor(list.at(-1).at/step)*step;
  const rows=[];
  for(const {at,price,size} of list){
    if(at<start||at>=end) continue;
    const t=Math.floor(at/step)*step,last=rows.at(-1);
    if(last?.[0]!==t) rows.push([t,price,price,price,price,t,size]);
    else{
      last[1]=price;last[3]=Math.max(price,last[3]);last[4]=Math.min(price,last[4]);last[6]+=size;
    }
  }
  return {rows,notice};
}
