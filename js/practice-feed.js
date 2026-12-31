// Market data only. Quotes retain provider time even when a REST request was just made.
import {getJSON, getQuote, getToday, QuoteError} from './providers.js';
import {closeOf, isOpen, stockSession, newYork, tradingDay} from './market.js';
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

function cryptoQuote(data,stream) {
  const at = Date.parse(data.time);
  const bid = data.best_bid ?? data.bid, ask = data.best_ask ?? data.ask;
  return {
    price:data.price, at, volume:data.last_size ?? data.size, trade:data.trade_id,
    source:stream?'Coinbase stream':'Coinbase ticker',
    ...(positive(bid) && positive(ask) && +bid<=+ask && {bid:+bid,ask:+ask})
  };
}

// One socket per service. Each symbol has independent freshness and polling state.
// Only the UI may coalesce paints. Send every trade to the order engine, including
// price reversals within the same millisecond in one Finnhub packet.
function service(stock,slots,key,onQuote,onStatus,extended) {
  const controller = new AbortController(), {signal} = controller;
  let socket, lastPacket=0, failures=0, reconnect=0, nextPoll=0, blocked=false;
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
    // The ticker and match channels can carry the very same Coinbase fill.
    // Tickers supply the book, matches supply every trade. Do not replay
    // the initial last_match snapshot on reconnect.
    if (trade!=null) {
      if (s.seen.has(trade)) return;
      if (s.seen.size>=256) s.seen.delete(s.seen.values().next().value);
      s.seen.add(trade);
    }
    s.last=at;
    status(s,source);
    if (signal.aborted) return;
    onQuote({id:s.id,price:+price,at,source,
      ...(trade!=null&&{tradeId:trade}),...(positive(volume)&&{volume:+volume}),...(q.bid&&{bid:q.bid,ask:q.ask})});
  }
  function disconnect() {
    const old=socket;
    socket=null;
    try { old?.close(); } catch {}
    reconnect=Date.now()+Math.min(60000,2000*2**Math.min(5,failures++));
  }
  function open() {
    lastPacket=Date.now();
    try {
      const ws=socket=new WebSocket(stock?'wss://ws.finnhub.io?token='+encodeURIComponent(key)
        :'wss://ws-feed.exchange.coinbase.com');
      ws.onopen=()=>{
        if (socket!==ws) return;
        lastPacket=Date.now();
        try {
          if (stock) {
            for (const symbol of slots.keys()) ws.send(JSON.stringify({type:'subscribe',symbol}));
          } else {
            ws.send(JSON.stringify({type:'subscribe',product_ids:[...slots.keys()],channels:['ticker','matches','heartbeat']}));
          }
        } catch { disconnect(); }
      };
      ws.onclose=ws.onerror=()=>{if (socket===ws) disconnect();};
      ws.onmessage=event=>{
        if (socket!==ws) return;
        let m;
        try { m=JSON.parse(event.data); } catch { return; }
        lastPacket=Date.now();
        if (m?.type==='error') { disconnect(); return; }
        if (stock && m?.type==='trade' && Array.isArray(m.data)) {
          const trades=m.data.filter(t=>Number.isSafeInteger(t?.t)).sort((a,b)=>a.t-b.t);
          for (const trade of trades) {
            deliver(slots.get(trade.s),{price:trade.p,at:trade.t,volume:trade.v,source:'Finnhub stream'},true);
          }
        } else if (!stock && (m?.type==='ticker'||m?.type==='match')) {
          const s=slots.get(m.product_id);
          if (!s) return;
          const q=cryptoQuote(m,true);
          if (q.bid && q.at>=s.last && q.at<=Date.now()+2000) s.book=q;
          // A recent spread is usable only while the trade still lies inside it.
          const b=s.book;
          if (!q.bid && b && q.at>=b.at && q.at-b.at<=1000 && q.price>=b.bid && q.price<=b.ask) {
            q.bid=b.bid; q.ask=b.ask;
          }
          deliver(s,q,true);
        }
      };
    } catch { disconnect(); }
  }
  async function poll(s) {
    s.pending=true;
    s.next=Date.now()+3000;
    try {
      const q=stock
        ? {...await getQuote({symbol:s.symbol,type:'stock'},{key,signal}),source:'Finnhub quote'}
        : cryptoQuote(await getJSON(coinURL+s.symbol+'-USD/ticker',signal),false);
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
    if (socket && now-lastPacket>(socket.readyState===1?45000:10000)) disconnect();
    if (!socket && now>=reconnect) open();
    if (now<nextPoll || (stock && !isOpen(now) && !(extended && stockSession(now)))) return;
    // Pick the longest-waiting symbol. Respect the existing app-wide key quota.
    let due;
    for (const s of slots.values()) {
      if (!s.pending && now>=s.next && now-s.streamed>=4000 && (!due || s.next<due.next)) due=s;
    }
    if (due) {
      nextPoll=now+(stock?1500:500);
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
          else socket.send(JSON.stringify({type,product_ids:products,channels:['ticker','matches','heartbeat']}));
        }
      }catch{disconnect();}
    }
  };
}

export function connectPractice({ids,key,onQuote,onStatus=()=>{},extended=false}) {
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
      else services.set(stock,service(stock,group,key,onQuote,onStatus,extended));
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
async function stockHistory(symbol,chartKey,signal,start,end,extended) {
  if (!chartKey) throw problem('key','Add a Twelve Data key in Settings for stock minute history.');
  if (start==null) return getToday({type:'stock',symbol},{chartKey,signal,minutes:1,extended});
  const canonical=s=>/^(BRK|BF)-[AB]$/.test(s)?s.replace('-','.'):s;
  const params=new URLSearchParams({symbol:canonical(symbol),country:'United States',interval:'1min',
    start_date:utc(start),end_date:utc(end-MIN),outputsize:(end-start)/MIN,timezone:'UTC',apikey:chartKey});
  const r=await getJSON('https://api.twelvedata.com/time_series?'+params,signal);
  if (r?.status==='error') throw problem(({401:'key',403:'denied',429:'limit'})[r.code]??'unknown');
  const m=r?.meta;
  if (!Array.isArray(r?.values) || (m?.symbol && canonical(m.symbol)!==canonical(symbol)) ||
      (m?.currency && m.currency!=='USD') || (m?.country && m.country!=='United States') ||
      (m?.interval && m.interval!=='1min')) throw problem('unknown');
  return r.values.filter(v=>v?.datetime).map(v=>bar(Date.parse(String(v.datetime).replace(' ','T')+'Z'),v.close,v.open,v.high,v.low,v.volume));
}

// Only finished bars. An explicit date requires an uninterrupted session.
// Undated live charts may contain gaps. Never fabricate missing minutes.
export async function minuteBars(id,{chartKey,signal,date,extended=false}={}) {
  const parsed=ticker.exec(id);
  if (!parsed) throw problem('unknown','Invalid symbol.');
  const stock=parsed[1]==='stock', symbol=parsed[2], now=Date.now();
  const [start,end]=date?bounds(stock,date):[null,Math.floor(now/MIN)*MIN];
  if (end>now) throw problem('unknown','Choose a completed session.');
  try {
    let points;
    if (stock) points=await stockHistory(symbol,chartKey,signal,start,end,extended);
    else {
      const range=date?'&start='+iso(start)+'&end='+iso(end):'';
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
    if (!result.length) throw problem('unknown');
    return date?result:result.filter(([t],i)=>t!==result[i+1]?.[0]);
  } catch (err) {
    if (err instanceof QuoteError && err.message!==err.kind) throw err;
    throw problem(err.kind??'network');
  }
}
