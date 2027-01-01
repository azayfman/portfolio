// A single cash-only stock book. Signal selection sees closed minutes only.
// The manual trading accounts never supply a position, fill or buying power.
import {newBook,totals,order,flatten,riskLock,priceFor,fillFee} from './practice-engine.js';
import {advance} from './practice-replay.js';
import {eligible,liveTick,rollover,sessionEnd} from './practice-account.js';
import {marketDay,stockSession,closeOf} from './market.js';

const minute=60000;
export const stockName=id=>id?.split(':')[1]||'';
const stock=id=>/^stock:[A-Z][A-Z0-9.-]{0,14}$/.test(id);
export const holding=s=>Object.keys(s.book.positions)[0];
const price=n=>'$'+n.toFixed(n<5?4:2);
const signed=n=>(n<0?'−':'+')+price(Math.abs(n));
export function botAccount(initial=10000){
  const book=Object.assign(newBook(initial),{cashOnly:true,noShort:true,wholeShares:true,challenge:'Day trading',
    maxDayLoss:initial*.02,maxTradeLoss:initial*.005});
  return {book,notes:[],focus:null,cooldown:{},plan:null,decision:0};
}
export function explain(s,at,action,text,id=s.focus){
  const last=s.notes[0];
  if(last?.action===action&&last.text===text&&last.id===id) return;
  s.notes.unshift({at,action,text,id});
  if(s.notes.length>450) s.notes.length=450;
}
function begin(s,now){
  if(s.book.day!==marketDay(now)){
    rollover(s.book,now);
    s.book.maxDayLoss=Math.max(.01,s.book.dayBase*.02);
    s.cooldown={};s.decision=0;s.plan=null;s.changed=0;
    s.notes=s.notes.filter(n=>marketDay(n.at)===s.book.day);
    if(!holding(s)) s.focus=null;
  }
}
export function botExit(s,f){
  if(f?.side!=='sell') return;
  s.cooldown[f.id]=f.at+10*minute;s.plan=null;s.entry=null;s.exit=null;
  explain(s,f.at,'Sell',(f.catchUp?'1m estimate · ':'')+f.reason+' · '+f.qty+' shares at '+price(f.price)+' · '+signed(f.profit)+' net.',f.id);
}
function sell(s,q,at,why){
  const f=flatten(s.book,q.id,q,why,at);
  if(f) botExit(s,f);
}
export function pauseEntries(s){
  s.plan=null;
  if(holding(s)) s.exit='Stopped watching · closing on the next fresh trade';
}

// Rank a liquid, rising stock breaking a 10-minute high or reclaiming
// its short mean. Require enough recent range to justify two market fills.
export function candidate(id,bars,end){
  if(!stock(id)||bars.length<15) return;
  const window=bars.slice(-15);
  let sum=0,vol=0,fast=0,slow=0,tr=0,high=0;
  for(let i=0;i<15;i++){
    const [at,c,,h,l,,v]=window[i];
    if(at!==end-(15-i)*minute||stockSession(at)!=='Regular'||!(c>0&&h>=c&&c>=l&&l>0)) return;
    if(!(v>0&&Number.isFinite(v))) return;
    vol+=v;sum+=c*v;
    slow+=c/15;
    if(i>=10) fast+=c/5;
    if(i>0) tr+=Math.max(h-l,Math.abs(h-window[i-1][1]),Math.abs(l-window[i-1][1]))/14;
    if(i>=4&&i<14) high=Math.max(high,h);
  }
  const last=window[14],c=last[1],vwap=vol?sum/vol:slow;
  const momentum=c/window[9][1]-1,range=tr/c;
  const breakout=c>high,reclaim=window[13][1]<=fast&&c>fast;
  const ratio=vol>last[6]?last[6]*14/(vol-last[6]):0;
  const trend=c>vwap&&fast>slow&&c>=fast&&momentum>.0048&&c>window[0][2]*1.005;
  const stop=Math.max(2.1*tr,c*.005);
  const viable=c>=1&&range<=.02&&vol*c>=1500000&&
    c-fast<2.4*tr&&last[6]>0;
  const reason=breakout?'Broke the prior 10-minute high':'Reclaimed the 5-minute average';
  const score=momentum/Math.max(.0005,range)+Math.min(3,ratio)*.5+(breakout?.6:0);
  return {id,c,fast,slow,vwap,stop,momentum,score,vol,reason,
    buy:trend&&viable&&(breakout&&ratio>=1.2||reclaim&&ratio>=1.4)&&last[1]>=last[2]};
}

// Make a decision once per minute. A plan is an intention, never a fill
// against the close that revealed the signal.
export function decide(s,series,end){
  if(end<=s.decision||stockSession(end)!=='Regular') return;
  begin(s,end);
  s.decision=end;s.plan=null;
  const b=s.book,held=holding(s),left=closeOf(b.day)-end;
  if(riskLock(b)){
    if(held) s.exit='Daily loss limit';
    explain(s,end,'Wait','Daily risk limit reached. No more entries this session.');return;
  }
  // Keep the sale visible through the minute that triggered it.
  if(!held&&s.notes[0]?.action==='Sell'&&end-s.notes[0].at<=minute) return;
  const ranked=Object.entries(series).map(([id,bars])=>candidate(id,bars,end)).filter(Boolean).sort((a,b)=>b.score-a.score);
  const choices=ranked.filter(r=>r.buy&&!(s.cooldown[r.id]>end));
  const best=choices[0];
  if(held){
    const p=b.positions[held],r=ranked.find(x=>x.id===held);
    if(left<=2*minute) s.exit='Closing before the bell';
    if(!s.exit&&end-p.at>=45*minute) s.exit='45-minute holding limit';
    if(!s.exit&&r){
      if(end-p.at>=5*minute&&r.c<r.slow&&r.c<r.vwap) s.exit='Lost the 15-minute trend and volume-weighted mean';
      else if(best&&best.id!==held&&end-p.at>=5*minute&&r.c<r.fast&&best.score>r.score+1)
        s.exit=stockName(best.id)+' is stronger and '+stockName(held)+' lost its short trend';
      if(!s.exit&&s.entry&&r.c>=p.entryPrice+s.entry){
        p.guard.stop=Math.max(p.guard.stop,p.avg*1.001,r.c-s.entry);
      }
    }
    if(end-p.at<=minute&&!s.exit) return;
    explain(s,end,'Hold',s.exit?'Exit queued · '+s.exit:!r?'Waiting for a complete minute. The protective stop remains active.':
      (r.c>=r.fast?'Above the 5-minute average. ':'Pullback inside the exit limits. ')+'Stop '+price(p.guard.stop)+' · target '+price(p.guard.take)+'.',held);
    return;
  }
  if(left<=10*minute){explain(s,end,'Wait','No new entries in the final 10 minutes.');return;}
  const exits=b.fills.filter(f=>f.closed&&marketDay(f.at)===b.day);
  if(exits.length>=8){explain(s,end,'Wait','Eight trades completed. Done for the day to limit turnover.');return;}
  const last=exits.at(-1);
  const cooling=last?.profit<0&&exits.at(-2)?.profit<0?20:3;
  if(last&&end-last.at<cooling*minute){
    if(end-last.at>=minute) explain(s,end,'Wait',cooling===20?'Two consecutive losses. Taking a 20-minute break.':'Letting the setup reset after the last exit.');
    return;
  }
  const lead=best||ranked[0];
  if(!lead){explain(s,end,'Wait','Waiting for 15 consecutive minutes with prices and volume. Missing minutes are skipped.');return;}
  const prev=s.focus;
  if(!s.focus||best||!ranked.some(x=>x.id===s.focus)||end-(s.changed||0)>=5*minute){
    s.focus=lead.id;
    if(s.focus!==prev){
      s.changed=end;
      if(prev) explain(s,end,'Switch',stockName(prev)+' → '+stockName(lead.id)+'. '+(best?
        lead.reason+' with the strongest qualifying momentum.':'Monitoring the strongest recent momentum. No entry yet.'));
    }
  }
  if(!best){
    if(s.focus===prev||!prev) explain(s,end,'Wait','No stock cleared the trend, volume and price-range checks. Staying in cash.');
    return;
  }
  s.plan={...best,at:end};
  if(prev===best.id||!prev) explain(s,end,'Wait',best.reason+'. Checking the next trade price before buying.');
}

export function botPrint(s,q,now){
  if(!stock(q.id)||q.indicative||!eligible(s.book,q,now)) return;
  const b=s.book,id=q.id;
  begin(s,now);
  if(holding(s)){
    if(!b.positions[id]||q.at<b.positions[id].asOf) return;
    const events=liveTick(b,q,now);
    for(const f of events) botExit(s,f);
    if(b.positions[id]&&s.exit) sell(s,q,now,s.exit);
    return;
  }
  const plan=s.plan;
  if(!plan||id!==plan.id||q.at<plan.at||now<plan.at) return;
  s.plan=null;
  if(now-plan.at>15000||sessionEnd(id,now)-now<=10*minute||riskLock(b)||
    Math.abs(q.price-plan.c)>plan.stop*.5||q.price<plan.vwap){
    explain(s,now,'Wait','Price moved too far or the entry window closed. Skipping the trade.',id);
    return;
  }
  const value=totals(b).value;
  const budget=Math.min(value*.005,value-(b.dayBase-b.maxDayLoss));
  const entry=priceFor(b,'buy',q.price,q);
  const stop=q.price-plan.stop,exit=priceFor(b,'sell',stop);
  const unit=entry-exit+fillFee(b,'Market',entry)+fillFee(b,'Market',exit);
  // One position, 50% cash exposure at most and at most 2% of recent
  // average minute volume. Gaps can still lose more than the risk budget.
  const qty=Math.floor(Math.min(budget/unit,.5*b.cash/entry,.02*plan.vol/15));
  if(!(qty>0&&unit>0&&stop>0)){
    explain(s,now,'Wait','Even one share would exceed the cash, liquidity or risk budget.',id);return;
  }
  b.maxTradeLoss=budget;
  let f;
  try{
    f=order(b,{id,side:'buy',kind:'Market',qty,tag:'Momentum',bracket:{stop,take:entry+2.4*plan.stop}},q,now);
  }catch(e){
    explain(s,now,'Wait','Skipped the entry. '+e.message,id);return;
  }
  s.entry=plan.stop;
  explain(s,now,'Buy',plan.reason+' above the volume-weighted mean. '+qty+' shares at '+price(f.price)+' · planned risk '+price(unit*qty)+'.',id);
}

// All tapes share the same clock. Advance only the position through the
// minute's OHLC, using Replay’s more adverse path for ambiguous exits.
export function historicalStep(s,tapes,index){
  const i=index+1,t=tapes[0].bars[i][0],end=t+minute;
  const id=holding(s)||s.plan?.id,tape=tapes.find(x=>x.id===id);
  if(tape){
    botPrint(s,{id,at:t,price:tape.bars[i][2]},t);
    if(holding(s)){
      const result=advance(s.book,tape,index);
      for(const f of result.events) botExit(s,f);
    }
  }
  if(i===tapes[0].bars.length-1){
    s.plan=null;
    explain(s,end,'Wait','Closing bell. Session complete, all positions closed.');
  }else decide(s,Object.fromEntries(tapes.map(x=>[x.id,x.bars.slice(Math.max(0,i-14),i+1)])),end);
  return i;
}
