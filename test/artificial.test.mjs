import test from 'node:test';
import assert from 'node:assert/strict';
import {marketTrend,replayStocks,exitStats,tradeConsistency,botAccount,replayAccount,candidate,decide,botPrint,holding,historicalStep,pauseEntries} from '../js/artificial.js';
import {advance} from '../js/practice-replay.js';
import {riskLock} from '../js/practice-engine.js';
import {library,bundled} from '../js/practice-library.js';
const minute=60000,start=Date.parse('2026-11-09T14:30:00Z'),end=start+15*minute;
const id='stock:TEST';
const series=Array.from({length:15},(_,i)=>{
  const at=start+i*minute,c=100+i*.16;
  return [at,c,c-.12,c+.04,c-.19,at,i===14?20000:10000];
});
function plan(){
  const s=botAccount();
  decide(s,{[id]:series},end,'breakout');
  assert.equal(s.plan?.id,id);
  assert.equal(s.book.fills.length,0);
  return s;
}
const print=(s,delta=0,price=102.24)=>botPrint(s,{id,price,at:end+delta},end+delta);
test('a signal cannot fill until the next valid trade, or on another ticker, a stale price, an outsize gap or crypto',()=>{
  const s=plan();print(s,-1);
  botPrint(s,{id:'stock:OTHER',price:102.24,at:end},end);
  botPrint(s,{id,price:102.24,at:end},end+6000);
  botPrint(s,{id,price:102.24,at:end,indicative:true},end);
  assert.ok(!holding(s));
  print(s,0,130);
  assert.ok(!holding(s));
  assert.ok(!candidate('crypto:BTC',series,end));
  assert.ok(!candidate(id,series.slice(1),end));
  assert.ok(!candidate(id,series,end+minute));
});
test('size accounts for costs, cash and protective stop, daily lock persists through reload',()=>{
  const s=plan();print(s);
  const b=s.book,p=b.positions[id];
  assert.ok(p.qty>0&&Number.isInteger(p.qty)&&p.qty*p.avg<=5000&&b.cash>=0&&b.noShort&&b.cashOnly);
  print(s,1,p.guard.stop);
  assert.ok(b.realized>=-50&&b.realized<0&&!holding(s));
  assert.equal(s.notes[0].action,'Sell');
  const gap=plan();print(gap);print(gap,5,90);
  assert.equal(riskLock(gap.book),'Daily loss limit');
  const after=JSON.parse(JSON.stringify(gap));
  decide(after,{[id]:series},end+minute);
  assert.equal(after.plan,null);
  assert.match(after.notes[0].text,/Daily risk/);
});
test('leaving cancels queued entries and closes open holdings only on fresh prints',()=>{
  const s=plan();pauseEntries(s);print(s);
  assert.ok(!holding(s));
  const open=plan();print(open);pauseEntries(open);assert.equal(holding(open),id);
  print(open,2000);
  assert.equal(holding(open),undefined);
  assert.equal(open.book.fills[1].side,'sell');
});
test('sampling cannot see the next candle. All four sessions finish flat and cash only',()=>{
  let trades=0;
  for(const date of new Set(library.map(s=>s.split(' ')[1]))){
    const tapes=library.filter(s=>s.endsWith(date)&&!/^(SPY|QQQ|DIA|IWM) /.test(s)).map(bundled);
    const s=botAccount();
    for(let i=-1;i<389;i++){
      historicalStep(s,tapes,i);
      assert.ok(Object.keys(s.book.positions).length<=1&&s.book.cash>=0);
      if(s.plan){
        assert.equal(s.plan.at,tapes[0].bars[i+1][0]+minute);
        assert.equal(s.plan.c,tapes.find(t=>t.id===s.plan.id).bars[i+1][1]);
      }
    }
    assert.ok(!holding(s));
    assert.ok(s.book.fills.length<=2);
    trades+=s.book.fills.length;
    assert.ok(s.book.fills.every(f=>['buy','sell'].includes(f.side)&&f.id.startsWith('stock:')));
    assert.ok(Math.abs(s.book.cash-10000-s.book.realized)<1e-5);
  }
  assert.ok(trades>0);
});
test('missing volume and rapid declines cannot create an entry',()=>{
  const rows=structuredClone(series);
  rows[2][6]=0;
  assert.ok(!candidate(id,rows,end));
  const s=botAccount();
  const fall=series.map(([t],i)=>{
    const c=105-i*.24;
    return [t,c,c+.15,c+.18,c-.02,t,20000];
  });
  decide(s,{[id]:fall},end);
  assert.equal(s.plan,null);
  const down=botAccount();
  decide(down,{[id]:series,'stock:LOW':fall},end,'breakout');
  assert.equal(down.plan,null);
  assert.match(down.notes[0].text,/65%/);
});
test('the morning group can change only the next opportunity, never an existing cash position',()=>{
  const s=plan();print(s);
  const seriesB=series.map(([at,c,o,h,l,,v])=>[at+minute,c,o,h,l,at+minute,v]);
  decide(s,{'stock:NEW':seriesB},end+minute);
  botPrint(s,{id:'stock:NEW',price:102.25,at:end+minute},end+minute);
  assert.equal(holding(s),id);
  assert.equal(s.book.fills.length,1);
});
test('opening strength needs three covered stocks at 10 ET, a rising group and a leader above 1%',()=>{
  const rising=Array.from({length:30},(_,i)=>{
    const t=start+minute*i,c=100+i*.05;
    return [t,c,c-.03,c+.04,c-.06,t,12000];
  });
  const stronger=rising.map(([t,c,o,h,l,,v],i)=>[t,c+i*.03,o+i*.03,h+i*.03,l+i*.03,t,v]);
  const rows={'stock:A':rising,'stock:B':stronger,'stock:C':rising};
  const at=start+30*minute;
  for(const [basket,time] of [[rows,at+minute],[{'stock:A':rising,'stock:B':stronger},at],
      [Object.fromEntries(Object.entries(rows).map(([k,v])=>[k,v.slice(1)])),at]]){
    const s=botAccount();decide(s,basket,time);assert.equal(s.plan,null);
  }
  const s=botAccount();
  decide(s,rows,at);assert.equal(s.plan.id,'stock:B');
  assert.equal(s.plan.label,'Opening strength');
});
test('a raised stop only uses a completed close, never loosens and blocks a second trade until tomorrow',()=>{
  const s=plan();print(s);
  const pos=s.book.positions[id],initial=pos.guard.stop,high=pos.entryPrice+1.1*s.entry.distance;
  const bar=(i,close)=>[end+i*minute,close,close,high,close,end+i*minute,10000];
  decide(s,{[id]:[bar(0,102.3)]},end+minute,'breakout');
  assert.equal(pos.guard.stop,initial);
  print(s,minute+1,high);
  decide(s,{[id]:[bar(1,high)]},end+2*minute,'breakout');
  const raised=pos.guard.stop;
  assert.ok(raised>pos.avg);
  decide(s,{[id]:[bar(2,high-.1)]},end+3*minute,'breakout');
  assert.equal(pos.guard.stop,raised);
  print(s,3*minute+1,raised);
  assert.ok(s.book.realized>0&&!holding(s));
  assert.equal(s.book.fills.at(-1).botSetup,'Breakout');
  const shift=ms=>series.map(([t,c,o,h,l,,v])=>[t+ms,c,o,h,l,t+ms,v]);
  decide(s,{[id]:shift(60*minute)},end+60*minute,'breakout');assert.equal(s.plan,null);
  decide(s,{[id]:shift(86400000)},end+86400000,'breakout');assert.equal(s.plan.id,id);
});
test('a stale close cannot move the stop and a fresh price still closes before the bell',()=>{
  const s=plan();print(s);
  const p=s.book.positions[id],stop=p.guard.stop;
  decide(s,{[id]:[[end,110]]},end+2*minute,'breakout');
  assert.equal(p.guard.stop,stop);
  const bell=Date.parse('2026-11-09T20:58:00Z');
  decide(s,{},bell,'breakout');print(s,bell-end+5);
  assert.equal(holding(s),undefined);
  assert.equal(s.book.fills.at(-1).reason,'Closing before the bell');
});

test('concentration excludes exactly four profitable exits and preserves cost-adjusted losses and ties',()=>{
  const trades=[-10,12,12,-3,-20,9,8,8,0].map((profit,i)=>({profit,at:Date.parse('2025-05-01T19:00:00Z')+i*86400000}));
  trades[8].at=Date.parse('2025-06-01T01:00:00Z');
  const copy=structuredClone(trades);
  assert.deepEqual(tradeConsistency(trades),{largest:41,withoutFour:-25,drawdown:-23,streak:2,positive:1,months:1});
  assert.deepEqual(trades,copy);
  assert.equal(tradeConsistency(trades.slice(0,6)).withoutFour,null);
  assert.equal(tradeConsistency(trades.filter(x=>x.profit>0).slice(0,4)).withoutFour,null);
  assert.equal(tradeConsistency([]).withoutFour,null);
  trades.push({profit:-3,at:Date.parse('2025-06-03T17:00:00Z')});
  assert.equal(tradeConsistency(trades).months,2);
});

test('volume and agreement use only the last closed bar and its fourteen predecessors',()=>{
  const pick=(rows,rule)=>{const s=botAccount();decide(s,rows,end,rule);return s.plan;};
  const quiet=series.map(r=>[...r.slice(0,-1),10000]);
  quiet.at(-1)[6]=11000;
  assert.equal(pick({[id]:quiet},'volume'),null);
  assert.equal(pick({[id]:quiet},'agreement').label,'Agreement');
  const other=quiet.map(([t],i)=>[t,100-i*.17,100-i*.17,100.1-i*.17,99.9-i*.17,t,12000]);
  const mixed={[id]:quiet,'stock:NEXT':quiet,'stock:LAST':other};
  assert.equal(pick(mixed,'agreement'),null);
  quiet.at(-1)[6]++;
  assert.equal(pick(mixed,'volume').label,'Volume');
  assert.equal(pick(mixed,'agreement'),null);
  const slightlyDown=quiet.map(([t],i)=>[t,100-i*.01,100-i*.01,100.1-i*.01,99.9-i*.01,t,12000]);
  assert.equal(pick({...mixed,'stock:LAST':slightlyDown},'agreement').label,'Agreement');
  assert.equal(pick({[id]:quiet,'stock:LAST':other},'volume'),null);
});
test('experimental replay targets one stop distance and tightens only after a half-distance close',()=>{
  for(const rule of ['volume','agreement']){
    const s=botAccount();decide(s,{[id]:series},end,rule);
    const risk=s.plan.stop;
    print(s);
    const p=s.book.positions[id],startStop=p.guard.stop;
    assert.ok(Math.abs(p.guard.take-p.entryPrice-risk)<.000001);
    for(const [i,factor] of [.49,.51].entries()){
      const close=p.entryPrice+factor*risk;
      decide(s,{[id]:[[end+i*minute,close,close,close,close,end+i*minute,10000]]},end+(i+1)*minute,rule);
      if(i===0) assert.equal(p.guard.stop,startStop);
      else assert.ok(p.guard.stop>p.avg);
    }
  }
});

test('fractional bot targets fill at the crossing, independent of the later high, while real gaps improve the price',()=>{
  for(const [open,high,price] of [[4.57,4.65,4.6083425],[4.57,4.9,4.6083425],[4.7,4.9,4.69859]]){
    const s=plan();
    Object.assign(s.plan,{stop:.13200000000000073,c:4.475,target:1});
    print(s,0,4.475);
    const at=end+minute;
    const tape={id,bars:[[at,open,open,high,open,at,10000]]};
    const result=advance(s.book,tape,-1);
    assert.equal(result.events[0].reason,'Take-profit');
    assert.equal(result.events[0].price,price);
  }
});

test('exit statistics split net wins and losses and ignore missing times and flat results',()=>{
  assert.deepEqual(exitStats([
    {profit:25,at:5*minute,since:minute},{profit:15,at:12*minute,since:2*minute},
    {profit:-8,at:12*minute},{profit:0,at:20*minute,since:0}
  ]),{wins:{count:2,mean:20,minutes:7},losses:{count:1,mean:-8,minutes:null}});
  assert.deepEqual(exitStats([]).wins,{count:0,mean:null,minutes:null});
});

test('Agreement exits share the same entry and risk sizing, then Staged tightens only from completed closes',()=>{
  const enter=rule=>{
    const s=botAccount();decide(s,{[id]:series},end,rule);print(s);
    return s;
  };
  const a=enter('agreement'),s=enter('staged'),p=s.book.positions[id],risk=s.entry.distance;
  const original=a.book.positions[id];
  assert.equal(p.entryPrice,original.entryPrice);assert.equal(p.qty,original.qty);
  assert.equal(p.guard.stop,original.guard.stop);
  assert.ok(Math.abs(p.guard.take-p.entryPrice-risk*1.1)<1e-7);
  const first=p.guard.stop;
  function close(i,factor,stale=false){
    const c=p.entryPrice+factor*risk,at=end+i*minute;
    decide(s,{[id]:[[at-(stale?minute:0),c,c,p.guard.take,c,at,1000]]},at+minute,'staged');
  }
  close(0,.29);assert.equal(p.guard.stop,first);
  close(1,.8,true);assert.equal(p.guard.stop,first);
  close(2,.31);assert.equal(p.guard.stop,p.entryPrice-.1*risk);
  close(3,.15);assert.equal(p.guard.stop,p.entryPrice-.1*risk);
  close(4,.71);assert.ok(p.guard.stop>p.avg);
  const trailed=p.guard.stop;close(5,.65);assert.equal(p.guard.stop,trailed);
});
test('time-based Agreement exit queues at 150 minutes, observes the next print, and leaves recovering stocks open',()=>{
  for(const factor of [-.64,-.66]){
    const s=botAccount();decide(s,{[id]:series},end,'staged');print(s);
    const p=s.book.positions[id],c=p.entryPrice+factor*s.entry.distance;
    const check=i=>{
      const t=end+(i-1)*minute;
      decide(s,{[id]:[[t,c,c,c,c,t,12000]]},t+minute,'staged');
    };
    check(149);assert.ok(!s.exit);
    check(150);assert.equal(holding(s),id);
    assert.equal(!!s.exit,factor<-.65);
    print(s,150*minute+500,c);
    assert.equal(!!holding(s),factor>-.65);
    if(!holding(s)){
      assert.equal(s.book.fills.at(-1).at,end+150*minute+500);
      assert.match(s.book.fills.at(-1).reason,/150 minutes/);
    }
  }
});

test('Timed keeps Agreement sizing, applies the two-hour floor from a fresh close, and never lowers protection',()=>{
  const entry=rule=>{
    const s=botAccount();decide(s,{[id]:series},end,rule);print(s);
    return s;
  };
  const original=entry('agreement').book.positions[id];
  for(const move of [-.85,-.7,.72]){
    const s=entry('timed'),p=s.book.positions[id],risk=s.entry.distance;
    assert.equal(p.qty,original.qty);assert.equal(p.entryPrice,original.entryPrice);
    assert.equal(p.guard.stop,original.guard.stop);
    assert.equal(p.guard.take,Math.round((p.entryPrice+1.05*risk)*1e8)/1e8);
    function finish(at,delta,stale=false){
      const c=p.entryPrice+delta*risk,t=end+(at-1)*minute;
      decide(s,{[id]:[[t-(stale?minute:0),c,c,c,c,t,12000]]},t+minute,'timed');
    }
    finish(119,move<0?move:.54);
    assert.equal(p.guard.stop,original.guard.stop);assert.ok(!s.exit);
    finish(120,move,true);
    assert.equal(p.guard.stop,original.guard.stop);assert.ok(!s.exit);
    finish(121,move);
    assert.equal(holding(s),id);
    if(move<-.8){
      assert.match(s.exit,/two hours/);
      print(s,121*minute+500,p.entryPrice-.9*risk);
      assert.ok(!holding(s));
      assert.equal(s.book.fills.at(-1).at,end+121*minute+500);
      assert.ok(s.book.fills.at(-1).price<p.entryPrice-.8*risk);
    }else if(move<0){
      assert.equal(p.guard.stop,p.entryPrice-.8*risk);assert.ok(!s.exit);
    }else{
      const raised=p.guard.stop;
      assert.ok(Math.abs(raised-(p.entryPrice+.17*risk))<1e-7);
      finish(122,.45);assert.equal(p.guard.stop,raised);
    }
  }
});

function marketBars(values,count=8){
  return Object.fromEntries(replayStocks.slice(0,count).map((ticker,k)=>['stock:'+ticker,
    values.map((move,i)=>{
      const t=start+i*minute,c=100+move;
      return [t,c,100,Math.max(100,c),Math.min(100,c),t,10000];
    })]));
}
test('market filter uses only the last complete window, same-day opens and a broad median',()=>{
  const flat=Array(15).fill(.5);
  assert.equal(marketTrend(marketBars(flat,5),end).pass,true);
  assert.equal(marketTrend(marketBars(flat,4),end).pass,false);
  assert.equal(marketTrend(marketBars(Array(15).fill(.49)),end).pass,false);
  const down=marketBars([...Array(12).fill(1),.8,.7,.6]);
  assert.equal(marketTrend(down,end).pass,false);
  const up=marketBars([...Array(12).fill(.2),.5,.6,.7]);
  const original=marketTrend(up,end);
  assert.ok(original.pass&&original.latest>.69&&original.recent>original.trend);
  for(const rows of Object.values(up)) rows.push([end,1,105,105,1,end,90000]);
  assert.deepEqual(marketTrend(up,end),original,'the forming bar is unknown');
  const narrow=marketBars(Array(15).fill(-1));
  narrow['stock:AAPL']=marketBars(Array(15).fill(50))['stock:AAPL'];
  assert.equal(marketTrend(narrow,end).pass,false,'one outsized name cannot rescue a falling basket');
  for(const rows of Object.values(up).slice(0,4)) rows.splice(6,1);
  assert.equal(marketTrend(up,end).count,4);
  const missingOpen=marketBars(Array(20).fill(1));
  for(const rows of Object.values(missingOpen)) rows.shift();
  assert.equal(marketTrend(missingOpen,end+5*minute).pass,false);
});

test('an accepted filter preserves Staged orders, while a veto stays in cash for the rest of the day',()=>{
  const enter=(rule,move,price=102.24)=>{
    const s=botAccount();
    decide(s,{[id]:series},end,rule,marketBars(Array(15).fill(move)));
    assert.equal(s.plan.id,id);
    print(s,0,price);
    return s;
  };
  const a=enter('staged',.1),b=enter('filtered',.9);
  assert.deepEqual(a.book.positions[id],b.book.positions[id]);
  assert.equal(a.book.cash,b.book.cash);
  const skipped=enter('filtered',-.3);
  assert.equal(skipped.book.fills.length,0);
  assert.equal(skipped.book.cash,10000);
  assert.match(skipped.notes[0].text,/Staying in cash/);
  const t=end+minute;
  decide(skipped,{[id]:[...series,[end,103,102,103,102,end,30000]]},t,'filtered',marketBars(Array(16).fill(1)));
  assert.equal(skipped.plan,null);
  assert.equal(skipped.filterDay,skipped.book.day);
  const gap=enter('filtered',-.3,200);
  assert.equal(gap.filterDay,undefined,'a gap already prevented the trade');
});

function retest(delay=0,extra=0){
  const s=replayAccount(delay,extra);
  decide(s,{[id]:series},end,'retest',marketBars([...Array(12).fill(.2),.5,.6,.7]));
  assert.equal(s.plan.watch,true);
  print(s);
  assert.ok(s.retest&&!s.plan&&!holding(s));
  return s;
}
function completed(s,n,close){
  const t=end+(n-1)*minute;
  const bars=close==null?[]:[[t,close,close,close,close,t,10000]];
  decide(s,{[id]:bars},t+minute,'retest');
}
test('retest uses a completed close and waits the entire execution delay after confirmation',()=>{
  const s=retest(2,5),{stop,c}=s.retest;
  assert.equal(s.book.slip,6);
  completed(s,1,c+.2*stop);
  assert.equal(s.plan,null);
  completed(s,2,c+.1*stop);
  assert.equal(s.plan.at,end+4*minute);
  for(const n of [2,3]){
    print(s,n*minute,c);
    assert.equal(s.book.fills.length,0);
    completed(s,n+1,c);
  }
  print(s,4*minute,c);
  const p=s.book.positions[id];
  assert.ok(p&&s.entry.staged);
  assert.equal(p.guard.stop,c-1.5*stop);
  assert.equal(s.entry.distance,stop*1.5);
  assert.ok(p.qty>0&&p.qty*1.5*stop<50);
  const old=plan();
  print(old);
  assert.ok(p.qty<old.book.positions[id].qty);
  assert.ok(s.book.fills[0].price>old.book.fills[0].price);
  completed(s,5,p.entryPrice+.31*s.entry.distance);
  assert.ok(Math.abs(p.guard.stop-(p.entryPrice-.1*s.entry.distance))<1e-7);
});
test('retest never backfills a missing close, an expired setup or a quote outside its price limits',()=>{
  for(const kind of ['gap','late','high','low']){
    const s=retest(),{c,stop}=s.retest;
    if(kind==='gap') completed(s,1,null);
    if(kind==='late'){
      completed(s,1,c-.2*stop);completed(s,2,c+.2*stop);
    }
    if(kind==='high'||kind==='low'){
      completed(s,1,c);
      print(s,minute,c+(kind==='high'?.51:-.31)*stop);
    }
    completed(s,3,c);
    assert.equal(s.filterDay,s.book.day);
    assert.equal(s.retest,null);
    assert.ok(!s.plan&&!holding(s)&&!s.book.fills.length);
  }
  const s=retest();pauseEntries(s);
  assert.ok(!s.plan&&!s.retest);
});
test('retest keeps the market veto and ordinary Staged fills on slower advances',()=>{
  for(const move of [-.2,.7]){
    const results=['filtered','retest'].map(rule=>{
      const s=replayAccount(1,10);
      decide(s,{[id]:series},end,rule,marketBars(Array(15).fill(move)));
      print(s);
      assert.equal(s.book.fills.length,0);
      print(s,minute);
      assert.equal(!!holding(s),move>0);
      return s.book.positions;
    });
    assert.deepEqual(...results);
  }
  assert.throws(()=>replayAccount(-1));
  assert.throws(()=>replayAccount(3));
  assert.throws(()=>replayAccount(.5));
  assert.throws(()=>replayAccount(0,Infinity));
});
