// A single cash-only stock book. Signal selection sees closed minutes only.
// The manual trading accounts never supply a position, fill or buying power.
import {newBook,totals,order,flatten,riskLock,priceFor,fillFee} from './practice-engine.js';
import {advance} from './practice-replay.js';
import {eligible,liveTick,rollover,sessionEnd} from './practice-account.js';
import {marketDay,stockSession,closeOf,newYork} from './market.js';

export const ruleNames={breakout:'Breakout',opening:'Opening strength',volume:'Volume',agreement:'Agreement',staged:'Agreement · Staged',timed:'Agreement · Timed',filtered:'Staged · Market filter',retest:'Staged · Rising only · Retest'};
export const liveRule='breakout';
export const replayStocks=['AAPL','AMD','AMZN','GOOGL','META','MSFT','NVDA','TSLA'];
const minute=60000;
export const stockName=id=>id?.split(':')[1]||'';
const stock=id=>/^stock:[A-Z][A-Z0-9.-]{0,14}$/.test(id);
export const holding=s=>Object.keys(s.book.positions)[0];
const price=n=>'$'+n.toFixed(n<5?4:2);
const signed=n=>(n<0?'−':'+')+price(Math.abs(n));
// Stress closed trades in fill order. Removing a win leaves every other
// trade's size and costs unchanged. It is not a new account simulation.
export function tradeConsistency(exits){
  const best=[],months=new Map();
  let total=0,high=0,drawdown=0,losses=0,streak=0;
  for(const {profit,at} of exits){
    const month=new Date(marketDay(at)).toISOString().slice(0,7);
    months.set(month,(months.get(month)||0)+profit);
    total+=profit;
    high=Math.max(high,total);
    drawdown=Math.min(drawdown,total-high);
    losses=profit<0?losses+1:0;
    streak=Math.max(streak,losses);
    if(profit>0){
      best.push(profit);best.sort((a,b)=>b-a);
      if(best.length>4) best.pop();
    }
  }
  const largest=best.reduce((a,b)=>a+b,0);
  return {largest,withoutFour:best.length===4&&exits.length>4?total-largest:null,drawdown,streak,
    positive:[...months.values()].filter(x=>x>0).length,months:months.size};
}

// Only completed round trips count. An older fill without a recorded
// entry time contributes to net profit but not to average holding time.
export function exitStats(exits){
  function side(sign){
    let total=0,count=0,elapsed=0,timed=0;
    for(const {profit,at,since} of exits){
      if(!(profit*sign>0)) continue;
      total+=profit;count++;
      if(Number.isFinite(since)&&Number.isFinite(at)&&at>=since){
        elapsed+=at-since;timed++;
      }
    }
    return {count,mean:count?total/count:null,minutes:timed?elapsed/(timed*minute):null};
  }
  return {wins:side(1),losses:side(-1)};
}

export function botAccount(initial=10000){
  const book=Object.assign(newBook(initial),{cashOnly:true,noShort:true,wholeShares:true,challenge:'Day trading',
    maxDayLoss:initial*.02,maxTradeLoss:initial*.005});
  return {book,notes:[],focus:null,plan:null,decision:0};
}
// Only historical accounts can request execution stress. Live quotes
// still expire 15 seconds after the original decision.
export function replayAccount(delay=0,extra=0){
  if(!Number.isInteger(delay)||delay<0||delay>2||!Number.isFinite(extra)||extra<0||extra>100)
    throw RangeError('Invalid replay delay or slippage');
  const s=botAccount();
  s.entryDelay=delay*minute;
  s.book.slip+=extra;
  return s;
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
    s.decision=0;s.plan=null;s.retest=null;s.changed=0;
    s.notes=s.notes.filter(n=>marketDay(n.at)===s.book.day);
    if(!holding(s)) s.focus=null;
  }
}
export function botExit(s,f){
  if(f?.side!=='sell') return;
  if(s.entry?.label) f.botSetup=s.entry.label;
  s.plan=null;s.entry=null;s.exit=null;
  explain(s,f.at,'Sell',(f.catchUp?'1m estimate · ':'')+f.reason+' · '+f.qty+' shares at '+price(f.price)+' · '+signed(f.profit)+' net.',f.id);
}
function sell(s,q,at,why){
  const f=flatten(s.book,q.id,q,why,at);
  if(f) botExit(s,f);
}
export function pauseEntries(s){
  s.plan=null;s.retest=null;
  if(holding(s)) s.exit='Stopped watching · closing on the next fresh trade';
}

// The last 15 bars must be consecutive. Earlier observed bars in this
// session supply the starting price and volume-weighted mean of closes.
export function candidate(id,bars,end){
  const n=bars.length;
  if(!stock(id)||n<15||bars[n-1][0]!==end-minute) return;
  const first=bars[0],c=bars[n-1][1];
  const elapsed=(end-first[0])/minute;
  if(n<elapsed*.9||elapsed<15||marketDay(first[0])!==marketDay(end)||stockSession(first[0])!=='Regular') return;
  let cash=0,volume=0,tr=0,high=0,vol=0;
  for(let i=0;i<n;i++){
    const [at,close,open,h,l,,v]=bars[i];
    const valid=Number.isFinite(v)&&v>0&&l>0&&l<=Math.min(open,close)&&Math.max(open,close)<=h&&Number.isFinite(h);
    if(i>=n-15){
      if(!valid||at!==end-(n-i)*minute) return;
      vol+=v;tr+=(h-l)/15;
      if(i<n-1) high=Math.max(high,h);
    }
    if(valid){cash+=close*v;volume+=v;}
  }
  if(!(first[2]>0)) return;
  const move=c/first[2]-1,mean=c/(cash/volume)-1;
  const recent=c/bars[n-15][2]-1;
  const volumeSurge=bars[n-1][6]*14>1.1*(vol-bars[n-1][6]);
  return {id,c,vol,move,mean,recent,tr,elapsed,breakout:c>high,volumeSurge,
    liquid:c>=2&&vol*c>=4000000&&tr>0&&tr/c<=.02};
}

// Use the same reference stocks for the entire 15-minute window. Only
// completed minutes in the current session can influence this decision.
export function marketTrend(series,end){
  const elapsed=newYork(end).minutes-570,start=end-elapsed*minute;
  const moves=Array.from({length:15},()=>[]);
  if(elapsed>=15) for(const symbol of replayStocks){
    const bars=series['stock:'+symbol];
    if(!bars) continue;
    const current=bars.filter(b=>b&&b[0]>=start&&b[0]<end&&b[1]>0&&b[6]>0);
    const last=current.slice(-15),open=current[0]?.[2];
    if(current.length<elapsed*.9||current[0][0]!==start||!(open>0)||last.length<15||
      last.some((bar,i)=>bar[0]!==end-(15-i)*minute)) continue;
    last.forEach((bar,i)=>moves[i].push((bar[1]/open-1)*100));
  }
  const count=moves[0].length;
  if(count<5) return {pass:false,count,reason:'Only '+count+' of 8 market stocks have enough history. Need at least 5.'};
  const medians=moves.map(values=>{
    values.sort((a,b)=>a-b);
    return (values[Math.floor((count-1)/2)]+values[Math.floor(count/2)])/2;
  });
  const average=n=>medians.slice(-n).reduce((sum,v)=>sum+v,0)/n;
  const latest=medians.at(-1),recent=average(3),trend=average(15);
  const strong=latest>=.5-1e-10,rising=recent>=trend-1e-10;
  const reason='Market median '+latest.toFixed(2)+'% since open across '+count+' stocks. '+
    (!strong?'Below the +0.50% minimum.':rising?'The last 3 minutes held above or matched the 15-minute average.':'The 3-minute average fell below the 15-minute average.');
  return {pass:strong&&rising,count,latest,recent,trend,reason};
}
export const usesMarketFilter=rule=>rule==='filtered'||rule==='retest';
const agreement=rule=>rule==='agreement'||rule==='staged'||rule==='timed'||usesMarketFilter(rule);
const pct=x=>(x*100).toFixed(1)+'%';
function setup(rows,end,rule){
  const top=(list,score)=>list.reduce((best,r)=>!best||score(r)>score(best)?r:best,null);
  const trend=(r,reason,label)=>({...r,reason,label,stop:Math.max(r.c*.023,6*r.tr),target:2});
  const clock=newYork(end).minutes;
  if(rule!=='opening'){
    const rising=rows.filter(r=>r.move>0).length;
    if(!rising||rising<rows.length*.65) return;
    const strong=rows.reduce((v,r)=>v+r.move,0)/rows.length>.01;
    const allUp=rising===rows.length;
    const eligible=rows.filter(x=>{
      if(!(x.breakout&&x.move>.01&&x.mean>0&&x.recent>.004)) return false;
      if(rule==='volume') return x.volumeSurge;
      if(agreement(rule)) return Number(x.volumeSurge)+Number(strong)+Number(allUp)>=2;
      return rule==='breakout';
    });
    const r=top(eligible,x=>x.move*x.c/x.tr);
    if(!r) return;
    const group=rows.length>1?rising+' of '+rows.length+' eligible stocks up':'only one eligible stock';
    const signals=[r.volumeSurge&&'higher volume',strong&&'group average above +1%',allUp&&'all eligible stocks up'].filter(Boolean);
    const reason='Cleared the prior 14-minute high · '+group+
      (agreement(rule)?' · '+signals.join(', '):rule==='volume'?' · volume over 110% of the prior 14-minute average':'');
    const plan=trend(r,reason,ruleNames[rule]);
    // Keep the original entry, gap limit and sized risk distance for all
    // Agreement variants. No shares are added when the stop moves up.
    if(rule==='staged'||usesMarketFilter(rule)) Object.assign(plan,{target:1.1,protect:.7,trail:.65,staged:true});
    else if(rule==='timed') Object.assign(plan,{target:1.05,protect:.55,trail:.55,timed:true});
    else if(rule!=='breakout') Object.assign(plan,{target:1,protect:.5,trail:.65});
    return plan;
  }else if(clock===600){
    const opening=rows.filter(x=>x.elapsed===30);
    const rising=opening.filter(x=>x.move>0).length;
    if(opening.length>=3&&rising>=opening.length*.65){
      const r=top(opening,x=>x.move);
      if(r.move>.01) return trend(r,'Led the first half hour at +'+pct(r.move)+' with '+rising+' of '+opening.length+' stocks up','Opening strength');
    }
  }
}

// Signal selection is complete before the next executable print arrives.
function stayFlat(s,id,at,reason){
  s.retest=s.plan=null;
  s.filterDay=s.book.day;
  explain(s,at,'Wait',reason+' Staying in cash today.',id);
}
function queueEntry(s,plan,end){
  const delay=s.entryDelay||0;
  s.plan={...plan,at:end+delay};
  if(delay) explain(s,end,'Wait',plan.reason+'. Testing a '+delay/minute+' min entry delay.',plan.id);
}
// A retest observes up to two completed closes. Even when a close
// qualifies, only a later executable quote can buy shares.
function checkRetest(s,series,end,left){
  const p=s.retest,bar=series[p.id]?.at(-1);
  if(!bar||bar[0]!==end-minute||end!==p.next||!(bar[1]>0&&bar[6]>0))
    return stayFlat(s,p.id,end,'A minute was missing during the retest.');
  if(left<=15*minute+(s.entryDelay||0))
    return stayFlat(s,p.id,end,'Too late for a new entry.');
  if(Math.abs(bar[1]-p.c)<=.15*p.stop){
    s.retest=null;
    const reason=p.reason+'. Retest confirmed near '+price(p.c)+'. Using a wider stop and sizing to the same risk budget';
    queueEntry(s,{...p,confirmed:true,reason},end);
    if(!s.entryDelay) explain(s,end,'Wait',reason+'. Checking the next price.',p.id);
  }else if(end>=p.at+2*minute){
    stayFlat(s,p.id,end,'No retest near the breakout within two minutes.');
  }else{
    p.next=end+minute;
    explain(s,end,'Wait','One more minute to confirm near '+price(p.c)+'.',p.id);
  }
}
export function decide(s,series,end,rule='opening',reference=series){
  const report=rule!=='opening';
  if(end<=s.decision||stockSession(end)!=='Regular') return;
  begin(s,end);
  s.decision=end;
  if(s.entryDelay&&s.plan?.at>=end&&!riskLock(s.book)) return;
  s.plan=null;
  const b=s.book,held=holding(s),left=closeOf(b.day)-end;
  if(riskLock(b)){
    if(held) s.exit='Daily loss limit';
    explain(s,end,'Wait','Daily risk limit reached. No more entries this session.');return;
  }
  if(held){
    const p=b.positions[held];
    if(left<=2*minute) s.exit='Closing before the bell';
    // Raise protection from the last completed close, never the high
    // of the bar in which the old stop was already active.
    const bar=series[held]?.at(-1),risk=s.entry?.distance;
    if(!s.exit&&risk&&bar?.[0]===end-minute){
      const close=bar[1];
      if(s.entry.staged){
        if(close>=p.entryPrice+.3*risk){
          p.guard.stop=Math.max(p.guard.stop,p.entryPrice-.1*risk);
        }
        if(end-p.at>=150*minute&&close<=p.entryPrice-.65*risk){
          s.exit='Still down at least 65% of the initial stop distance after 150 minutes';
        }
      }
      if(s.entry.timed&&end-p.at>=120*minute){
        const floor=p.entryPrice-.8*risk;
        // A price that already crossed the new threshold cannot be sold
        // retroactively at that level. Use the next actual price instead.
        if(close<=floor) s.exit='Down 0.8R after two hours';
        else p.guard.stop=Math.max(p.guard.stop,floor);
      }
      if(close>=p.entryPrice+risk*(s.entry.protect??1)){
        p.guard.stop=Math.max(p.guard.stop,p.avg*1.001,close-risk*(s.entry.trail??1));
      }
    }
    if(end-p.at<=minute&&!s.exit) return;
    const reason=p.guard.stop>p.avg?'Trailing the stop to protect gains. ':
      s.entry?.staged&&p.guard.stop>=p.entryPrice-.1*risk?'Tightened the stop after the first gain. ':
      s.entry?.timed&&p.guard.stop>=p.entryPrice-.8*risk?'Tightened the stop after two hours. ':
      'Holding while price stays inside the exit levels. ';
    explain(s,end,'Hold',s.exit?'Exit queued · '+s.exit:reason+'Stop '+price(p.guard.stop)+' · target '+price(p.guard.take)+'.',held);
    return;
  }
  if(s.filterDay===b.day) return;
  if(s.retest) return checkRetest(s,series,end,left);
  if(b.fills.at(-1)?.closed&&marketDay(b.fills.at(-1).at)===b.day){
    if(end-b.fills.at(-1).at>minute) explain(s,end,'Wait','One trade completed. Staying in cash to avoid repeat trades and fees.');
    return;
  }
  if(left<=15*minute){explain(s,end,'Wait','No new entries in the final 15 minutes.');return;}
  if(!report&&newYork(end).minutes>600){
    explain(s,end,'Wait','The 10 AM entry window closed. Staying in cash until the next session.');return;
  }
  const ranked=Object.entries(series).map(([id,bars])=>candidate(id,bars,end)).filter(Boolean);
  const rows=ranked.filter(r=>r.liquid);
  const best=setup(rows,end,rule);
  const lead=best||rows.sort((a,b)=>Math.abs(b.move)-Math.abs(a.move))[0];
  if(!lead){
    explain(s,end,'Wait',ranked.length?'No stock meets the price, trading volume and range limits.':
      'Waiting for 15 consecutive minutes with prices and volume. Missing minutes are skipped.');return;
  }
  const prev=s.focus;
  if(!prev||best||!rows.some(x=>x.id===prev)||end-s.changed>=5*minute){
    s.focus=lead.id;
    if(s.focus!==prev){
      s.changed=end;
      if(prev) explain(s,end,'Switch',stockName(prev)+' → '+stockName(lead.id)+'. '+(best?lead.reason+'.':'Largest move among liquid stocks. No entry yet.'));
    }
  }
  if(!best){
    const up=rows.filter(r=>r.move>0).length;
    if(s.focus===prev||!prev) explain(s,end,'Wait',report?
      up<rows.length*.65?up+' of '+rows.length+' eligible stocks are up. Waiting for at least 65%.':
        rule==='volume'?'Waiting for a breakout with momentum and volume over 110% of the prior 14-minute average.':
        agreement(rule)?'Waiting for a breakout with two confirmations from volume, average return and participation.':
        'Enough stocks are rising. Still waiting for a 14-minute breakout with momentum.':clockHint(end));
    return;
  }
  if(usesMarketFilter(rule)){
    best.market=marketTrend(reference,end);
    if(best.market.pass) best.reason+=' · '+best.market.reason;
  }
  const m=best.market;
  if(rule==='retest'&&m.pass&&m.recent-m.trend>=.10){
    // Validate the original quote first. Any simulated execution delay
    // starts after confirmation, never during this observation window.
    s.plan={...best,at:end,watch:true};
  }else queueEntry(s,best,end);
  if((prev===best.id||!prev)&&s.plan.at===end) explain(s,end,'Wait',best.reason+'. Checking the next trade price before buying.');
}

function clockHint(end){
  return newYork(end).minutes<600?'Waiting for 10 AM to compare the first 30 minutes.':'The leader or the group fell short at 10 AM. Staying in cash.';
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
  if(plan.confirmed&&(q.price<plan.c-.3*plan.stop||q.price>plan.c+.5*plan.stop))
    return stayFlat(s,id,now,'The quote left the retest entry range.');
  if(now-plan.at>15000||sessionEnd(id,now)-now<=15*minute||riskLock(b)||
    Math.abs(q.price-plan.c)>plan.stop*.5){
    explain(s,now,'Wait','Price moved too far or the entry window closed. Skipping the trade.',id);
    return;
  }
  const value=totals(b).value;
  const budget=Math.min(value*.005,value-(b.dayBase-b.maxDayLoss));
  const entry=priceFor(b,'buy',q.price,q);
  const distance=plan.confirmed?1.5*plan.stop:plan.stop;
  const stop=q.price-distance,exit=priceFor(b,'sell',stop);
  const unit=entry-exit+fillFee(b,'Market',entry)+fillFee(b,'Market',exit);
  // One position, 50% cash exposure at most and at most 2% of recent
  // average minute volume. Gaps can still lose more than the risk budget.
  const qty=Math.floor(Math.min(budget/unit,.5*b.cash/entry,.02*plan.vol/15));
  if(!(qty>0&&unit>0&&stop>0)){
    explain(s,now,'Wait','Even one share would exceed the cash, liquidity or risk budget.',id);return;
  }
  // Reject only a setup that otherwise could enter. A failed market
  // check ends the session so a later, different breakout cannot replace it.
  if(plan.market&&!plan.market.pass){
    return stayFlat(s,id,now,plan.market.reason);
  }
  if(plan.watch&&!plan.confirmed){
    s.retest={...plan,next:plan.at+minute};
    explain(s,now,'Wait','The market accelerated. Waiting up to two completed minutes for a retest near '+price(plan.c)+'.',id);
    return;
  }
  b.maxTradeLoss=budget;
  // Use the same precision as priceFor. A fractional remainder above an
  // executable target would skip the crossing and fill at the candle high.
  const take=Math.round((entry+plan.target*distance)*1e8)/1e8;
  let f;
  try{
    f=order(b,{id,side:'buy',kind:'Market',qty,tag:plan.label==='Breakout'?'Breakout':'Momentum',bracket:{stop,take}},q,now);
  }catch(e){
    explain(s,now,'Wait','Skipped the entry. '+e.message,id);return;
  }
  f.botSetup=plan.label;
  f.botReason=plan.reason;
  s.entry={distance,label:plan.label,protect:plan.protect,trail:plan.trail,staged:plan.staged,timed:plan.timed};
  explain(s,now,'Buy',plan.reason+'. '+qty+' shares at '+price(f.price)+' · planned risk '+price(unit*qty)+'.',id);
}

// All tapes share the same clock. Advance only the position through the
// minute's OHLC, using Replay’s more adverse path for ambiguous exits.
export function historicalStep(s,tapes,index,rule='opening'){
  const i=index+1,t=tapes[0].bars[i][0],end=t+minute;
  const id=holding(s)||(s.plan?.at<=t?s.plan.id:null),tape=tapes.find(x=>x.id===id);
  if(tape){
    botPrint(s,{id,at:t,price:tape.bars[i][2]},t);
    if(holding(s)){
      const result=advance(s.book,tape,index);
      for(const f of result.events) botExit(s,f);
    }
  }
  if(i===tapes[0].bars.length-1){
    s.plan=s.retest=null;
    const last=s.book.fills.at(-1);
    if(s.filterDay===s.book.day) return i;
    explain(s,end,'Wait',last?'Closing bell. Finished in cash with '+signed(s.book.realized)+' net.':
      'Closing bell. No trade passed all the entry checks. Cash unchanged.');
  }else decide(s,Object.fromEntries(tapes.map(x=>[x.id,x.bars.slice(0,i+1)])),end,rule);
  return i;
}
