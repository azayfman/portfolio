// A paper ledger only. No dependencies on brokerage APIs, portfolio state or price caches.
const round=x=>Math.round(x*1e8)/1e8 + 0;
const positive=x=>Number.isFinite(x) && x>0 && x<=1e10;
const check=(ok,message)=>{if(!ok) throw Error(message);};
export const actions={buy:'Buy',sell:'Sell',short:'Short',cover:'Cover'};
export const tags=['Manual','Momentum','Breakout','Scalp','Rumor','News','Reversal','Trend','Risk control'];
export function settings(b,options){
  const prior=b.leverage;
  for(const [name,max] of Object.entries({leverage:10,maintenance:100,commission:100,spread:500,slip:500,borrow:100,shortRate:100})){
    const value=options[name]??b[name];
    check(Number.isFinite(value)&&value>=(name==='leverage'?1:name==='maintenance'?.1:0)&&value<=max,'Check '+name+' (maximum '+max+').');
    b[name]=value;
  }
  check(b.maintenance*b.leverage<=100+1e-8,'Maintenance cannot exceed the initial margin of '+(100/b.leverage).toFixed(2)+'%.');
  check(b.leverage>=prior||totals(b).exposure<=totals(b).value*b.leverage || !totals(b).exposure,'Reduce your position before lowering leverage.');
}
export function newBook(initial=10000){
  check(positive(initial) && initial>=1,'Enter a starting balance from $1 to $10 billion.');
  return {initial,cash:initial,positions:{},orders:[],fills:[],next:1,realized:0,
    leverage:1,maintenance:25,commission:0,borrow:8,shortRate:3,financing:0,
    spread:4,slip:1,peak:initial,drawdown:0,challenge:'Standard',start:null,baseline:null};
}
export function totals(b){
  let value=b.cash, exposure=0;
  for(const p of Object.values(b.positions)){
    value+=p.qty*p.mark;
    exposure+=Math.abs(p.qty*p.mark);
  }
  const required=exposure*b.maintenance/100;
  return {value:round(value),available:Math.max(0,round(value*b.leverage-exposure)),
    open:round(value-b.initial-b.realized+b.financing),exposure,required,marginCall:exposure>0 && value<required};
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
function mark(b){
  const {value}=totals(b);
  b.peak=Math.max(b.peak,value);
  b.drawdown=Math.min(b.drawdown,value/b.peak-1);
}
export function priceFor(b,side,price,q){
  const direction=side==='buy'||side==='cover'?1:-1;
  const book=positive(q?.bid)&&positive(q?.ask)&&q.bid<=q.ask;
  const reference=book?(direction>0?q.ask:q.bid):price;
  return round(reference*(1+direction*((book?0:b.spread/2)+b.slip)/10000));
}
export function fresh(q,now){
  return !!q && positive(q.price) && Number.isFinite(q.at) && q.at<=now+2000 && now-q.at<=15000;
}
const opening=side=>side==='buy'||side==='short';
function capacity(b,o,px,mid=px){
  const p=b.positions[o.id], {side,qty}=o;
  if(opening(side)){
    check(!p || (p.qty>0)===(side==='buy'),'Close the opposite position first.');
    const need=qty*mid+(Math.max(0,(px-mid)*(side==='buy'?1:-1))*qty+b.commission)*b.leverage;
    check(need<=totals(b).available+1e-8,'Insufficient buying power.');
  }else{
    check(p && (p.qty>0)===(side==='sell'),'There is no matching position to close.');
    check(qty<=Math.abs(p.qty),'Quantity exceeds your position.');
  }
}
function execution(b,o,q){
  const px=priceFor(b,o.side,q.price,q);
  check(positive(px),'Invalid fill price.');
  return px;
}
export const exitProfit=(p,qty,price,fee)=>round((price-p.avg)*qty*Math.sign(p.qty)-fee);
function fill(b,o,q,reason=o.kind){
  const {id,side,qty}=o, px=execution(b,o,q);
  capacity(b,o,px,q.price);
  const p=b.positions[id], sign=side==='buy'||side==='cover'?1:-1;
  const f={id,qty,side,price:px,at:q.at,reason,tag:o.tag,note:o.note,reference:q.price,fee:b.commission,cost:Math.abs(px-q.price)*qty+b.commission};
  if(opening(side)){
    const units=round(qty+Math.abs(p?.qty??0));
    const avg=((p?Math.abs(p.qty)*p.avg:0)+qty*px+sign*b.commission)/units;
    b.positions[id]={qty:units*sign,avg,at:p?.at??q.at,mark:q.price,asOf:q.at,
      tag:p && p.tag!==o.tag?'Mixed':o.tag,guard:p?.guard??null};
    if(o.bracket) b.positions[id].guard={...o.bracket,best:q.price};
  }else{
    f.profit=exitProfit(p,qty,px,b.commission);
    f.basis=p.avg*qty;
    f.since=p.at;
    f.tag=p.tag;
    b.realized=round(b.realized+f.profit);
    p.qty=round(p.qty+qty*sign);p.mark=q.price;p.asOf=q.at;
    if(!p.qty){
      delete b.positions[id];
      b.orders=b.orders.filter(x=>x.id!==id || opening(x.side));
    }
  }
  b.cash=round(b.cash-sign*px*qty-b.commission);
  b.start??=q.at;
  b.fills.push(f);
  mark(b);
  return f;
}
function triggered(b,o,q){
  const buy=o.side==='buy'||o.side==='cover';
  if(o.kind==='Limit'){
    const px=execution(b,o,q);
    return buy?px<=o.target:px>=o.target;
  }
  return o.kind==='Market'||(buy?q.price>=o.target:q.price<=o.target);
}
// Pass a copy of the account. The caller commits only after a successful save.
export function order(b,ticket,q,now){
  const {id,side,kind,target}=ticket;
  check(/^(stock|crypto):[A-Z0-9][A-Z0-9.-]{0,14}$/.test(id) && id===q?.id && fresh(q,now),'Wait for a fresh price on this symbol.');
  check(Object.hasOwn(actions,side) && ['Market','Limit','Stop'].includes(kind),'Choose an order type.');
  check(positive(ticket.qty) && round(ticket.qty)>0,'Enter a positive quantity, up to eight decimal places.');
  check(kind==='Market'||positive(target),'Enter a valid trigger price.');
  check(b.orders.length<100 || kind==='Market','Cancel a pending order before adding another.');
  const o={id,side,kind,target,qty:round(ticket.qty),placed:Math.max(now,q.at),tag:tags.includes(ticket.tag)?ticket.tag:'Manual',
    note:String(ticket.note??'').slice(0,160),num:b.next};
  if(ticket.expires!=null){
    check(ticket.expires>now && Number.isSafeInteger(ticket.expires),'The session has ended.');
    o.expires=ticket.expires;
  }
  if(ticket.bracket && opening(side)){
    const mark=triggered(b,ticket,q)?q.price:target;
    const test={positions:{[id]:{qty:side==='buy'?1:-1,mark}}};
    protect(test,id,ticket.bracket);
    o.bracket=test.positions[id].guard;
  }
  const px=execution(b,o,q);
  check(o.qty*px>=.01 || (!opening(side)&&Math.abs(b.positions[id]?.qty)===o.qty),'Minimum order is $0.01.');
  if(kind==='Stop') check(!triggered(b,o,q),'Place the stop beyond the current price.');
  if(triggered(b,o,q)){
    const f=fill(b,o,q); b.next++; return f;
  }
  capacity(b,o,target);
  b.orders.push(o);
  b.next++;
  return o;
}
export function protect(b,id,{stop,take,trail}){
  const p=b.positions[id];
  check(p,'No position to protect.');
  const sign=Math.sign(p.qty);
  if(stop!=null) check(positive(stop)&&(p.mark-stop)*sign>0,'Stop-loss must be on the loss side of the current price.');
  if(take!=null) check(positive(take)&&(take-p.mark)*sign>0,'Take-profit must be on the profit side of the current price.');
  if(trail!=null) check(positive(trail)&&trail<100,'Enter a trailing distance between 0 and 100%.');
  p.guard=stop==null&&take==null&&trail==null?null:{stop,take,trail,best:p.mark};
}
export function trailing(p){
  const g=p.guard;
  return g?.trail?g.best*(1-Math.sign(p.qty)*g.trail/100):null;
}
function guardExit(b,q,p,events){
    const {id,price}=q;
    const g=p.guard, d=Math.sign(p.qty);
    if(g){
      if((price-g.best)*d>0) g.best=price;
      const trail=trailing(p);
      const reason=g.stop && (price-g.stop)*d<=0?'Stop-loss':trail && (price-trail)*d<=0?'Trailing stop':
        g.take && (price-g.take)*d>=0?'Take-profit':null;
      if(reason) events.push(fill(b,{id,side:d>0?'sell':'cover',qty:Math.abs(p.qty)},q,reason));
    }
}
export function tick(b,q){
  const {id,price,at}=q, events=[];
  if(!positive(price)||!Number.isFinite(at)) return events;
  b.orders=b.orders.filter(o=>!o.expires || o.expires>at);
  const p=b.positions[id];
  if(p && at<p.asOf) return events;
  if(p){
    p.mark=price;p.asOf=at;
    if(totals(b).marginCall){
      b.orders=[];
      return [flatten(b,id,q,'Margin call')];
    }
    guardExit(b,q,p,events);
  }
  for(const o of [...b.orders]){
    if(o.id!==id || at<=o.placed || !b.orders.includes(o) || !triggered(b,o,q)) continue;
    b.orders=b.orders.filter(x=>x!==o);
    try{
      events.push(fill(b,o,q));
      // A gap on an entry can already be through the linked exit.
      if(o.bracket) guardExit(b,q,b.positions[id],events);
    }catch(e){events.push({id,failed:e.message,num:o.num});}
  }
  mark(b);
  return events;
}
export function flatten(b,id,q,reason){
  const p=b.positions[id];
  b.orders=b.orders.filter(o=>o.id!==id);
  return p?fill(b,{id,side:p.qty>0?'sell':'cover',qty:Math.abs(p.qty)},q,reason):null;
}
