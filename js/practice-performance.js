// Derived performance, independent of the execution engine and the DOM.
import {marketDay} from './market.js';

export const emotions=['Unspecified','Calm','Confident','Hesitant','Anxious','FOMO','Frustrated','Impulsive'];
const round=n=>Math.round(n*1e8)/1e8+0;
const minute=t=>Math.floor(t/60000);

// Persist just the last mark each minute and the opening/closing equity of
// each observed New York day. A rollover can include financing and overnight gaps.
// Repeated calls in the same minute update the mark without extending the series.
export function recordEquity(book,at){
  if(!Number.isFinite(at)) return;
  const curve=book.curve??=[],daily=book.daily??=[];
  const last=curve.at(-1);
  if(last&&at<last[0]) return;
  let value=book.cash;
  for(const p of Object.values(book.positions)) value+=p.qty*p.mark;
  value=round(value);
  const same=last&&minute(at)===minute(last[0]);
  const prev=daily.at(-1);
  const day=same&&prev?prev[0]:marketDay(at);
  if(prev?.[0]===day) prev[2]=value;
  else daily.push([day,prev?.[2]??book.dayBase??book.initial,value]);
  const point=[at,value];
  if(same) curve[curve.length-1]=point;
  else curve.push(point);
  if(curve.length>2000) curve.shift();
  if(daily.length>1096) daily.shift();
}

// Group by the lifecycle from flat to flat. Reconstruct quantities for books
// saved before trade IDs existed. Separate symbols may be interleaved.
export function roundTrips(book){
  const open=new Map(),completed=[];
  for(const f of book.fills){
    let t=open.get(f.id);
    if(f.profit==null){
      if(!t){
        t={id:f.id,tradeId:f.tradeId,since:f.at,tag:f.tag,emotion:f.emotion,
          entries:0,exits:0,remaining:0,qty:0,notional:0,cost:0,fee:0,profit:0};
        open.set(f.id,t);
      }
      if(t.tag!==f.tag) t.tag='Mixed';
      t.entries++;
      t.remaining=round(t.remaining+f.qty);
      t.notional+=f.qty*f.price;
    }else{
      if(!t) continue;
      t.exits++;
      t.qty=round(t.qty+f.qty);
      t.remaining=round(t.remaining-f.qty);
      t.profit=round(t.profit+f.profit);
    }
    t.cost+=f.cost??0;
    t.fee+=f.fee??0;
    if(f.ambiguous) t.ambiguous=true;
    if(f.reason==='Margin call') t.liquidated=true;
    if(Number.isFinite(f.mfe)) t.mfe=Math.max(t.mfe??0,f.mfe);
    if(Number.isFinite(f.mae)) t.mae=Math.min(t.mae??0,f.mae);
    if(f.profit!=null&&(f.closed||t.remaining<=0)){
      Object.assign(t,{at:f.at,reason:f.reason,side:f.side});
      completed.push(t);
      open.delete(f.id);
    }
  }
  return completed;
}
