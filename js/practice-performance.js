// Derived performance, independent of the execution engine and the DOM.
import {marketDay} from './market.js';

export const emotions=['Unspecified','Calm','Confident','Hesitant','Anxious','FOMO','Frustrated','Impulsive'];
const round=n=>Math.round(n*1e8)/1e8+0;
const minute=t=>Math.floor(t/60000);

// Persist just the last mark each minute and the opening/closing equity of
// each observed New York day. A rollover can include financing and overnight gaps.
// Repeated calls in the same minute update the mark without extending the series.
export function recordEquity(book,at,value){
  if(!Number.isFinite(at)) return;
  const curve=book.curve??=[],daily=book.daily??=[];
  const last=curve.at(-1);
  if(last&&at<last[0]) return;
  if(value==null){
    value=book.cash;
    for(const p of Object.values(book.positions)) value+=p.qty*p.mark;
    value=round(value);
  }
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
        t={id:f.id,tradeId:f.tradeId,leverage:f.leverage,since:f.at,tag:f.tag,emotion:f.emotion,
          entries:0,exits:0,remaining:0,qty:0,notional:0,cost:0,fee:0,profit:0};
        open.set(f.id,t);
      }
      if(t.tag!==f.tag) t.tag='Mixed';
      if(t.leverage!==f.leverage) t.leverage=null;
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

// A flat trade breaks both streaks. The current count is signed.
export function streaks(trades){
  let current=0,wins=0,losses=0;
  for(const {profit} of trades){
    const direction=Math.sign(profit);
    current=direction===Math.sign(current)?current+direction:direction;
    wins=Math.max(wins,current);losses=Math.max(losses,-current);
  }
  return {current,wins,losses};
}

// Size each completed trade independently. Scale exposure, spread and slippage
// proportionally, keeping commissions fixed. Account limits never determine
// measured leverage here, because most trades use less than the full limit.
export function leverageScenarios(trades,initial,levels=[1,2,4,5,10]){
  const valid=trades.filter(t=>t.notional>0);
  if(!valid.length) return [];
  return levels.map(leverage=>{
    let total=0,worst=Infinity;
    for(const t of valid){
      const size=initial*leverage/t.notional;
      const profit=(t.profit+t.fee)*size-t.fee;
      total+=profit;
      worst=Math.min(worst,profit);
    }
    return {leverage,count:valid.length,average:round(total/valid.length),worst:round(worst)};
  });
}

export function breakdown(trades,key){
  const map=new Map();
  for(const trade of trades){
    const title=key(trade);
    if(!title) continue;
    const row=map.get(title)??{title,n:0,wins:0,losses:0,profit:0};
    row.n++;
    if(trade.profit>0) row.wins++;
    if(trade.profit<0) row.losses++;
    row.profit=round(row.profit+trade.profit);
    map.set(title,row);
  }
  return [...map.values()].sort((a,b)=>b.profit-a.profit);
}

// Evidence rather than predictions. Require repetition and a net loss,
// then suggest a concrete journal question for the observed pattern.
export function recurring(trades){
  const patterns=[];
  function add(rows,prompt){
    const loss=rows.filter(r=>r.n>=3&&r.profit<0&&r.losses*3>=r.n*2).at(-1);
    if(loss) patterns.push({...loss,prompt});
  }
  add(breakdown(trades,t=>t.emotion&&t.emotion!=='Unspecified'?t.emotion:null),
    'Compare these entries with your original plan. What made you act?');
  add(breakdown(trades,t=>t.tag==='Manual'||t.tag==='Mixed'?null:t.tag),
    'Review the entry conditions and identify any rules you skipped.');
  add(breakdown(trades,t=>t.leverage>1?t.leverage+'× limit':null),
    'Check the position size and margin cushion on each opening fill.');
  const afterLoss=[],sameSymbol=new Map();
  for(const t of trades){
    const last=sameSymbol.get(t.id);
    if(last?.profit<0&&t.since>=last.at&&t.since-last.at<=5*60000) afterLoss.push(t);
    sameSymbol.set(t.id,t);
  }
  add(breakdown(afterLoss,()=> 'Re-entry within 5 minutes of a loss'),
    'What changed on the same symbol before you entered again?');
  add(breakdown(trades.filter(t=>t.mfe>0&&t.profit<0),()=> 'Positive open P&L before a loss'),
    'Compare your exit plan with your best open profit on each trade.');
  return patterns.sort((a,b)=>a.profit-b.profit);
}
