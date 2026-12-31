// Independent trading ledger. All monetary accounting uses USD, quantities
// are signed on positions and positive on orders and fills.
import {walkDepth,readyDepth,depthSize} from './practice-depth.js';
import {recordEquity} from './practice-performance.js';

const round=x=>Math.round(x*1e8)/1e8 + 0;
const positive=x=>Number.isFinite(x) && x>0 && x<=1e10;
const check=(ok,message)=>{if(!ok) throw Error(message);};
const opening=side=>side==='buy'||side==='short';
const direction=side=>side==='buy'||side==='cover'?1:-1;
const whole=(b,id)=>b.wholeShares&&id.startsWith('stock:');
export const actions={buy:'Buy',sell:'Sell',short:'Short',cover:'Cover'};
export const tags=['Manual','Momentum','Breakout','Scalp','Rumor','News','Reversal','Trend','Risk control'];

const optionsDefault={
  makerFee:.02,takerFee:.05,impact:0,latency:0,participation:0,maxTradeLoss:0,maxDayLoss:0,maxDrawdown:0,maxAge:5,
  buffer:5,noShort:false,wholeShares:false,cashOnly:false,extended:false,replayPath:'adverse'
};
export function settings(book,options){
  const b={...book},prior=book.leverage;
  const limits={leverage:10,maintenance:100,makerFee:100,takerFee:100,commission:100,spread:500,slip:500,borrow:100,shortRate:100,
    impact:500,latency:10000,participation:100,maxTradeLoss:1e10,maxDayLoss:1e10,maxDrawdown:100,maxAge:15,buffer:100};
  for(const [name,max] of Object.entries(limits)){
    const value=options[name]??b[name]??optionsDefault[name];
    const min=name==='leverage'||name==='maxAge'?1:name==='maintenance'?.5:0;
    check(Number.isFinite(value)&&value>=min&&value<=max,'Check '+name+' ('+min+' to '+max+').');
    b[name]=value;
  }
  for(const key of ['noShort','wholeShares','cashOnly','extended']){
    const value=options[key]??b[key]??false;
    check(typeof value==='boolean','Check '+key+'.');
    b[key]=value;
  }
  b.replayPath=options.replayPath??b.replayPath??'adverse';
  check(['adverse','favorable'].includes(b.replayPath),'Check the replay path.');
  check(b.maintenance*b.leverage<=100+1e-8,'Maintenance cannot exceed the initial margin of '+(100/b.leverage).toFixed(2)+'%.');
  check(!b.cashOnly || b.leverage===1,'Cash accounts require 1× leverage.');
  if(b.cashOnly||b.noShort) check(!Object.values(b.positions).some(p=>p.qty<0)&&!b.orders.some(o=>o.side==='short'),
    'Cover shorts and cancel short orders first.');
  if(b.wholeShares) check(!b.orders.some(o=>whole(b,o.id)&&!Number.isInteger(o.qty)),'Cancel fractional share orders first.');
  const v=totals(b);
  check(b.leverage>=prior||v.exposure+v.reserved<=v.value*b.leverage+1e-8||!v.exposure&&!v.reserved,
    'Reduce exposure or cancel orders before lowering leverage.');
  Object.assign(book,b);
  if(!b.maxDrawdown) delete book.drawdownLocked;
  if(!b.maxDayLoss) delete book.dayLocked;
}
export function newBook(initial=10000){
  check(positive(initial) && initial>=1,'Enter a starting balance from $1 to $10 billion.');
  return {initial,cash:initial,positions:{},orders:[],fills:[],next:1,realized:0,
    leverage:1,maintenance:.5,commission:0,borrow:8,shortRate:3,financing:0,
    spread:4,slip:1,peak:initial,drawdown:0,challenge:'Standard',start:null,baseline:null,...optionsDefault};
}

// The configured impact is the extra bps charged at one full print of
// liquidity. Never infer trade size from a quote without reported volume.
function impact(b,q,qty){
  return b.impact && q?.volume>0?b.impact*Math.min(1,qty/q.volume):0;
}
export function priceFor(b,side,price,q,qty=0){
  if(q?.depth) return round(walkDepth(q.depth,side,qty));
  const d=direction(side);
  const book=positive(q?.bid)&&positive(q?.ask)&&q.bid<=q.ask;
  const reference=book?(d>0?q.ask:q.bid):price;
  return round(reference*(1+d*((book?0:b.spread/2)+b.slip+impact(b,q,qty))/10000));
}
// The ticket and one-tap buttons use the same conservative price and
// buying-power calculation, including reserved orders and the Max buffer.
export function orderSizing(b,id,side,kind,mid,q,v=totals(b)){
  const scale=whole(b,id)?1:1e8;
  const cut=n=>Math.floor(n*scale)/scale;
  const unit=n=>mid>0?(kind==='Limit'?mid:priceFor(b,side,mid,kind==='Market'?q:null,n)):0;
  const depth=kind==='Market'&&q?.depth,rate=feeRate(b,kind);
  const power=Math.max(0,v.available*(1-(b.buffer??5)/100)-b.commission*b.leverage);
  const ceiling=depth?unit(0):unit(Infinity),cost=Math.max(0,(ceiling-mid)*direction(side));
  const max=opening(side)?depth?depthSize(depth,side,power,mid,b.leverage,rate):
    ceiling?power/(mid+(cost+rate*ceiling)*b.leverage):0:Math.abs(b.positions[id]?.qty??0);
  return {cut,unit,max,dollars:amount=>ceiling?cut(depth?depthSize(depth,side,amount):amount/ceiling):0};
}
const feeRate=(b,kind)=>(kind==='Limit'?(b.makerFee??.02):(b.takerFee??.05))/100;
export const fillFee=(b,kind,notional)=>round(b.commission+feeRate(b,kind)*notional);
export function movedBeyondLimit(b,shown,px){
  const bps=b.maxDrift??10;
  return !!shown&&bps>0&&Math.abs(px/shown-1)*10000>bps;
}
export function fresh(q,now,seconds=15){
  return !!q && positive(q.price) && Number.isFinite(q.at) && q.at<=now+2000 && now-q.at<=seconds*1000;
}
function execution(b,o,q){
  if(o.kind==='Limit'&&(o.coinbase||q.marketTrade||q.historical)) return o.target;
  const px=priceFor(b,o.side,q.price,q,o.qty);
  if(q.depth) check(positive(px),'Insufficient Coinbase depth for this size.');
  check(positive(px),'Invalid fill price.');
  return px;
}

// Reserve gross exposure plus the buying power lost to the estimated fill
// costs. A gap or an account loss can still make execution unaffordable.
function need(b,o,px,mid){
  const cost=Math.max(0,(px-mid)*direction(o.side))*o.qty+fillFee(b,o.kind,px*o.qty);
  return o.qty*mid+cost*b.leverage;
}
// Replay has trades and volume but no bid/ask. Solve for the trade
// price where the executable limit is reached, accounting for costs.
function limitCrossing(b,side,target,q,qty){
  return target/(1+direction(side)*(b.spread/2+b.slip+impact(b,q,qty))/10000);
}
export function crossing(b,o,q){
  if(o.coinbase||q?.historical) return o.target;
  return o.kind==='Limit'?limitCrossing(b,o.side,o.target,q,availableQty(b,o,q)):o.target;
}
export function takeCrossing(b,p,q){
  if(q?.historical) return p.guard?.take;
  if(p.guard?.take) return limitCrossing(b,p.qty>0?'sell':'cover',p.guard.take,q,Math.abs(p.qty));
}
function commitment(b,o){
  if(!opening(o.side)) return 0;
  if(o.kind==='Market'||o.activated) return need(b,o,o.expected,o.reference);
  const mid=crossing(b,o);
  return need(b,o,o.kind==='Limit'?o.target:priceFor(b,o.side,mid),mid);
}
export function reserved(b){
  return round(b.orders.reduce((sum,o)=>sum+commitment(b,o),0));
}
// Mark-to-market and margin checks never depend on pending reservations.
// Only sizing, capacity and the balances view need to reprice those orders.
function valuation(b){
  let value=b.cash,exposure=0;
  for(const p of Object.values(b.positions)){
    value+=p.qty*p.mark;
    exposure+=Math.abs(p.qty*p.mark);
  }
  const required=exposure*b.maintenance/100;
  return {value,exposure,required,marginCall:exposure>0 && value<required};
}
export function totals(b){
  const {value,exposure,required,marginCall}=valuation(b),held=reserved(b);
  return {value:round(value),available:Math.max(0,round(value*b.leverage-exposure-held)),reserved:held,
    open:round(value-b.initial-b.realized+b.financing),exposure,required,marginCall};
}
// Other marks are held fixed. No fees, spread or gaps are assumed here.
export function liquidation(b,id,v){
  const p=b.positions[id];
  if(!p) return null;
  const {value,required}=v??valuation(b),slope=p.qty-Math.abs(p.qty)*b.maintenance/100;
  if(!slope) return null;
  const price=p.mark-(round(value)-required)/slope;
  return price>0?round(price):null;
}
function lockReason(b,value){
  if(value<=0||b.deficit) return 'Equity exhausted';
  if(b.maxDrawdown>0&&(b.drawdownLocked||value<=b.peak*(1-b.maxDrawdown/100))) return 'Drawdown limit';
  if(b.maxDayLoss>0&&(b.dayLocked===(b.day??'session')||value<=(b.dayBase??b.initial)-b.maxDayLoss)) return 'Daily loss limit';
  return '';
}
export function riskLock(b,v){return lockReason(b,v?.value??round(valuation(b).value));}
function mark(b,at,v=valuation(b)){
  const value=round(v.value);
  b.peak=Math.max(b.peak,value);
  b.drawdown=Math.min(b.drawdown,value/b.peak-1);
  if(value<=0) b.deficit=true;
  if(b.maxDrawdown>0&&value<=b.peak*(1-b.maxDrawdown/100)) b.drawdownLocked=true;
  if(b.maxDayLoss>0&&value<=(b.dayBase??b.initial)-b.maxDayLoss) b.dayLocked=b.day??'session';
  const lock=lockReason(b,value);
  if(lock) b.orders=[];
  if(at!=null) recordEquity(b,at,value);
  return lock;
}
export function overnight(b,days){
  const short=Object.values(b.positions).reduce((sum,p)=>sum+Math.max(0,-p.qty*p.mark),0);
  const loan=Math.max(0,short-b.cash);
  const interest=round((loan*b.borrow+short*b.shortRate)*days/36500);
  b.cash=round(b.cash-interest);
  b.financing=round(b.financing+interest);
  mark(b);
  return interest;
}
function capacity(b,o,required){
  const p=b.positions[o.id],{side,qty}=o;
  if(whole(b,o.id)) check(Number.isInteger(qty)||(!opening(side)&&qty===Math.abs(p?.qty)),
    'Only whole shares or an entire remaining position can be traded.');
  if(opening(side)){
    const v=totals(b),lock=riskLock(b,v);
    check(!lock,lock+'. New positions are blocked.');
    check(!p?.pendingExit,'An exit is pending on this position.');
    check(!v.marginCall&&!b.liquidating,'Resolve the margin call before adding exposure.');
    check(side!=='short'||(!b.noShort&&!b.cashOnly),'Short selling is disabled.');
    check(!p || (p.qty>0)===(side==='buy'),'Close the opposite position first.');
    check(required<=v.available+1e-8,'Insufficient buying power.');
    return v;
  }else{
    check(p && (p.qty>0)===(side==='sell'),'There is no matching position to close.');
    check(qty<=Math.abs(p.qty),'Quantity exceeds your position.');
  }
}

// Record the largest unrealized gain and loss across the entire position
// lifecycle. Entry commissions are included in average cost.
function track(p){
  const open=(p.mark-p.avg)*p.qty;
  p.mfe=round(Math.max(p.mfe??0,open));
  p.mae=round(Math.min(p.mae??0,open));
}
export const exitProfit=(p,qty,price,fee)=>round((price-p.avg)*qty*Math.sign(p.qty)-fee);
function fill(b,o,q,now,reason=o.kind){
  const {id,side,qty}=o,px=execution(b,o,q);
  const p=b.positions[id],sign=direction(side);
  const liquidationFee=reason==='Margin call'?round(px*qty*.005):0;
  const fee=round(fillFee(b,o.kind,px*qty)+liquidationFee);
  const f={id,qty,side,price:px,at:now,quoteAt:q.at,submittedAt:o.submittedAt??o.placed??now,
    orderNum:o.num,tradeId:p?.tradeId??p?.at??o.num,reason,tag:o.tag,note:o.note,emotion:o.emotion,
    reference:q.price,fee,cost:Math.abs(px-q.price)*qty+fee,leverage:b.leverage,
    liquidity:o.kind==='Limit'?'Maker':'Taker',gross:0,net:-fee||0,
    ...(liquidationFee&&{liquidationFee}),...(q.historical&&{catchUp:true})};
  if(p){p.mark=q.price;p.asOf=q.at;track(p);}
  if(opening(side)){
    const units=round(qty+Math.abs(p?.qty??0));
    const entryPrice=((p?Math.abs(p.qty)*(p.entryPrice??p.avg):0)+qty*px)/units;
    const avg=((p?Math.abs(p.qty)*p.avg:0)+qty*px+sign*fee)/units;
    b.positions[id]={...p,qty:units*sign,avg,entryPrice,at:p?.at??now,mark:q.price,asOf:q.at,tradeId:f.tradeId,
      tag:p && p.tag!==o.tag?'Mixed':o.tag,guard:p?.guard??null};
    if(o.bracket) b.positions[id].guard={...o.bracket,best:q.price};
    track(b.positions[id]);
  }else{
    f.profit=exitProfit(p,qty,px,fee);
    f.gross=round((px-(p.entryPrice??p.avg))*qty*Math.sign(p.qty));
    f.net=round(f.gross-fee);
    f.entryFee=round(f.net-f.profit);
    f.basis=p.avg*qty;
    f.since=p.at;
    f.tag=p.tag;
    b.realized=round(b.realized+f.profit);
    p.realized=round((p.realized??0)+f.profit);
    p.qty=round(p.qty+qty*sign);
    f.closed=!p.qty;
    if(f.closed){
      delete b.positions[id];
      if(b.liquidating&&!Object.keys(b.positions).length) delete b.liquidating;
      // Stop a partially executed entry from re-opening a position that
      // has already been closed. Independent, unfilled entries survive.
      b.orders=b.orders.filter(x=>x.id!==id || (opening(x.side)&&!x.partial));
    }
  }
  const tracked=b.positions[id]??p;
  f.mfe=tracked.mfe;f.mae=tracked.mae;
  b.cash=round(b.cash-sign*px*qty-fee);
  b.start??=now;
  b.fills.push(f);
  mark(b,now);
  return f;
}
function triggered(b,o,q){
  if(o.activated||o.kind==='Market') return true;
  const d=direction(o.side);
  if(o.kind==='Limit'&&q.historical) return (q.price-o.target)*d<=0;
  if(o.kind==='Limit'&&(o.coinbase||q.marketTrade)) return !!q.marketTrade&&(q.price-o.target)*d<0;
  if(o.kind==='Limit') return (execution(b,{...o,qty:availableQty(b,o,q)},q)-o.target)*d<=0;
  return (q.price-o.target)*d>=0;
}

// All submitted orders share one measured trade's participation budget.
// Replay quotes use a common volume key through the whole candle.
const volumeKey=q=>q.volumeKey??q.tradeId??q.at;
function availableQty(b,o,q){
  if(!q||q.historical||!(b.participation>0)) return o.qty;
  const pool=b.liquidity?.[q.id],used=pool?.key===volumeKey(q)?pool.qty:0;
  const size=Number.isFinite(q.volume)?q.volume:0;
  const spare=Math.max(0,size*b.participation/100-used);
  if(spare>=o.qty) return o.qty;
  const scale=whole(b,o.id)?1:1e8;
  return Math.floor(spare*scale+1e-8)/scale;
}
function execute(b,o,q,now){
  const qty=availableQty(b,o,q);
  const px=execution(b,qty?{...o,qty}:o,q);
  // A partial fill incurs a fee now and needs room for at least one more
  // fee on the remainder. Never spend power reserved for a different order.
  const extra=qty&&qty<o.qty?b.commission*b.leverage:0;
  const v=capacity(b,o,need(b,o,px,q.price)+extra);
  if(qty&&opening(o.side)){
    // A small position with a large commission can hit the configured
    // loss limits before the next print. Reject that entry up front.
    const p=b.positions[o.id],cost=direction(o.side)*(px-q.price)*qty+fillFee(b,o.kind,px*qty);
    const projected=v.value+(p?(q.price-p.mark)*p.qty:0)-cost;
    const projectedExposure=v.exposure+(p?Math.abs(p.qty)*(q.price-p.mark):0)+qty*q.price;
    const lock=lockReason(b,round(projected));
    check(!lock,lock+' would be reached on entry.');
    check(projected+1e-8>=projectedExposure*b.maintenance/100,'Entry would breach maintenance margin.');
    const profit=p?(p.realized??0)+(q.price-p.avg)*p.qty:0;
    check(!(b.maxTradeLoss>0&&round(profit-cost)<=-b.maxTradeLoss),'Trade loss limit would be reached on entry.');
  }
  if(b.participation>0&&!q.historical){
    if(o.kind==='Stop') o.activated=true;
    if(!qty){
      o.expected=px;o.reference=q.price;
      b.orders.push(o);
      return o;
    }
    const key=volumeKey(q),used=b.liquidity??={};
    if(used[q.id]?.key!==key) used[q.id]={key,qty:0};
    used[q.id].qty=round(used[q.id].qty+qty);
  }
  const f=fill(b,{...o,qty},q,now);
  if(qty<o.qty&&!riskLock(b)){
    const rest={...o,qty:round(o.qty-qty),partial:true,bracket:null,reference:q.price,expected:px};
    f.partial=true;f.remaining=rest.qty;
    b.orders.push(rest);
  }
  return f;
}

// Call on a transaction copy. Commit only on successful validation and save.
export function order(b,ticket,q,now){
  const {id,side,kind,target}=ticket;
  check(/^(stock|crypto):[A-Z0-9][A-Z0-9.-]{0,14}$/.test(id) && id===q?.id && fresh(q,now,b.maxAge??5),'Wait for a fresh price on this symbol.');
  check(!ticket.live||!(b.positions[id]?.asOf>q.at),'Wait for a newer quote.');
  check(Object.hasOwn(actions,side)&&['Market','Limit','Stop'].includes(kind),'Choose an order type.');
  check(positive(ticket.qty)&&round(ticket.qty)>0,'Enter a positive quantity, up to eight decimal places.');
  check(kind==='Market'||positive(target),'Enter a valid trigger price.');
  const o={id,side,kind,target,qty:round(ticket.qty),placed:Math.max(now,q.at),submittedAt:now,
    tag:tags.includes(ticket.tag)?ticket.tag:'Manual',note:String(ticket.note??'').slice(0,160),
    emotion:String(ticket.emotion??'').slice(0,40),num:b.next};
  if(ticket.live&&id.startsWith('crypto:')){
    check(readyDepth(q.depth,now,b.maxAge),'Wait for live Coinbase depth.');
    check(!b.liquidating&&!b.positions[id]?.pendingExit,'An automatic exit is pending.');
    o.coinbase=true;
  }
  if(ticket.extended){
    check(kind==='Limit'&&id.startsWith('stock:')&&b.extended&&b.challenge!=='Day trading',
      'Extended hours require an eligible stock limit order.');
    o.extended=true;
  }
  if(q.extended) check(o.extended,'Only extended-hours limit orders are eligible now.');
  if(ticket.expires!=null){
    check(ticket.expires>now&&Number.isSafeInteger(ticket.expires),'The session has ended.');
    o.expires=ticket.expires;
  }
  if(ticket.live&&b.latency>0) o.readyAt=now+b.latency;
  const px=o.coinbase&&kind!=='Market'?target:execution(b,o,q);
  const crossed=!(o.coinbase&&kind==='Limit')&&triggered(b,o,q);
  if(!crossed||o.readyAt||availableQty(b,o,q)<o.qty) check(b.orders.length<100,'Cancel a pending order before adding another.');
  if(kind==='Stop') check(!crossed,'Place the stop beyond the current price.');
  if(ticket.bracket&&opening(side)){
    const test={positions:{[id]:{qty:direction(side),mark:crossed?q.price:target}}};
    protect(test,id,ticket.bracket);
    o.bracket=test.positions[id].guard;
  }
  check(o.qty*px>=.01||(!opening(side)&&Math.abs(b.positions[id]?.qty)===o.qty),'Minimum order is $0.01.');
  if(kind==='Market'){o.expected=px;o.reference=q.price;}
  let result=o;
  if(crossed&&!o.readyAt) result=execute(b,o,q,now);
  else{
    capacity(b,o,commitment(b,o));
    b.orders.push(o);
  }
  b.next++;
  return result;
}

// Matching reads current positions, risk state and open orders. The journals
// are output only. Avoid traversing years of fills for every ticket repaint.
export function workingBook(b){
  return structuredClone({...b,fills:[],curve:[],daily:[]});
}

// Show a hypothetical position and its new fill at the first possible
// trigger price. No future price, volume or execution is guaranteed.
export function preview(b,ticket,q,now){
  const next=workingBook(b);
  next.participation=next.latency=0;
  const o=order(next,ticket,q,now);
  if(!o.price){
    next.orders=next.orders.filter(x=>x!==o);
    const trigger={id:o.id,at:now,price:crossing(next,o,q),volume:q.volume};
    // Reprice existing shares at the trigger, just as tick() will. A
    // falling buy limit can lose power on an existing leveraged position.
    if(next.positions[o.id]) next.positions[o.id].mark=trigger.price;
    execute(next,o,trigger,now);
  }
  next.participation=b.participation??0;
  next.latency=b.latency??0;
  return next;
}

export function protect(b,id,{stop,take,trail}){
  const p=b.positions[id];
  check(p,'No position to protect.');
  const sign=Math.sign(p.qty);
  if(stop!=null) check(positive(stop)&&(p.mark-stop)*sign>0,'Stop-loss must be on the loss side of the current price.');
  if(take!=null) check(positive(take)&&(take-p.mark)*sign>0,'Take-profit must be on the profit side of the current price.');
  if(trail!=null) check(positive(trail)&&trail<100,'Enter a trailing distance between 0 and 100%.');
  const best=trail&&trail===p.guard?.trail?p.guard.best:p.mark;
  p.guard=stop==null&&take==null&&trail==null?null:{stop,take,trail,best};
}
export function trailing(p){
  const g=p.guard;
  return g?.trail?g.best*(1-Math.sign(p.qty)*g.trail/100):null;
}
function guardExit(b,q,p,now){
  const g=p.guard,d=Math.sign(p.qty);
  if(!g||q.extended) return;
  if((q.price-g.best)*d>0) g.best=q.price;
  const trail=trailing(p),side=d>0?'sell':'cover',qty=Math.abs(p.qty);
  const stop=g.stop&&(q.price-g.stop)*d<=0?'Stop-loss':trail&&(q.price-trail)*d<=0?'Trailing stop':null;
  if(stop) return forceExit(b,q,p,stop,now);
  if(!g.take||q.deferTake) return;
  const hit=q.historical?(q.price-g.take)*d>=0:q.marketTrade?(q.price-g.take)*d>0:
    !q.depth&&(priceFor(b,side,q.price,q,qty)-g.take)*d>=0;
  if(hit) return fill(b,{id:q.id,side,qty,kind:'Limit',target:g.take},q,now,'Take-profit');
}

function canSweep(b,q,side,qty,now){
  return readyDepth(q.depth,now,b.maxAge)&&positive(walkDepth(q.depth,side,qty));
}
function forceExit(b,q,p,reason,now){
  // Latch mandatory exits through a stale or insufficient book. A rebound
  // before the next valid print must not disarm a triggered stop.
  if(q.marketTrade&&!canSweep(b,q,p.qty>0?'sell':'cover',Math.abs(p.qty),now)){
    p.pendingExit=reason;
    b.orders=b.orders.filter(o=>o.id!==q.id);
    return;
  }
  return flatten(b,q.id,q,reason,now);
}
function safety(b,q,p,now,lock,v){
  if(v.marginCall||b.liquidating){
    b.liquidating=true;
    b.orders=[];
    return forceExit(b,q,p,'Margin call',now);
  }
  if(p.pendingExit||lock) return forceExit(b,q,p,p.pendingExit||lock,now);
  if(b.maxTradeLoss>0&&(p.realized??0)+(p.mark-p.avg)*p.qty<=-b.maxTradeLoss)
    return forceExit(b,q,p,'Trade loss limit',now);
  return guardExit(b,q,p,now);
}
export function tick(b,q,now=q.at){
  const {id,price,at}=q,events=[];
  if(q.indicative||!fresh(q,now,b.maxAge??5)) return events;
  if(q.extended&&(!b.extended||b.challenge==='Day trading')) return events;
  if(b.orders.some(o=>o.expires&&o.expires<=now)) b.orders=b.orders.filter(o=>!o.expires||o.expires>now);
  const p=b.positions[id];
  if(p&&at<p.asOf) return events;
  if(p){
    p.mark=price;p.asOf=at;track(p);
    const v=valuation(b),f=safety(b,q,p,now,mark(b,now,v),v);
    if(f) events.push(f);
  }
  // Matching replaces the order list before a fill. Until the first
  // replacement the original entries are known to be pending.
  const pending=b.orders;
  for(const o of pending){
    if(q.historical&&(opening(o.side)||o.kind==='Market'||q.deferTake&&o.kind==='Limit')) continue;
    if(o.id!==id||at<=o.placed||(b.orders!==pending&&!b.orders.includes(o))) continue;
    if(q.extended&&(!o.extended||o.kind!=='Limit')) continue;
    if(o.readyAt&&(now<o.readyAt||at<o.readyAt)) continue;
    // Remove its reservation before checking execution capacity, preserving
    // the buying power set aside for every other order on the account.
    try{
      if(!triggered(b,o,q)) continue;
      if(q.marketTrade&&o.kind!=='Limit'&&!canSweep(b,q,o.side,availableQty(b,o,q)||o.qty,now)){
        if(o.kind==='Stop'){o.activated=true;o.expected=o.target;o.reference=q.price;}
        continue;
      }
      b.orders=b.orders.filter(x=>x!==o);
      const f=execute(b,o,q,now);
      if(!f.price) continue;
      events.push(f);
      const position=b.positions[id];
      if(position){
        const v=valuation(b),exit=safety(b,q,position,now,lockReason(b,round(v.value)),v);
        if(exit) events.push(exit);
      }
    }catch(e){
      b.orders=b.orders.filter(x=>x!==o);
      events.push({id,failed:e.message,num:o.num});
    }
  }
  return events;
}
export function flatten(b,id,q,reason,now=q.at){
  const p=b.positions[id];
  if(p&&q.marketTrade&&!canSweep(b,q,p.qty>0?'sell':'cover',Math.abs(p.qty),now)){
    if(reason==='Day close'||reason==='Late exit'){p.pendingExit=reason;return null;}
    throw Error('Waiting for sufficient Coinbase depth.');
  }
  b.orders=b.orders.filter(o=>o.id!==id);
  return p?fill(b,{id,side:p.qty>0?'sell':'cover',qty:Math.abs(p.qty)},q,now,b.liquidating?'Margin call':p.pendingExit||reason):null;
}
