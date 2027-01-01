// Offline, one independent cash account per date. A local session file is
// [09:30 ET in epoch ms, {ticker: [[open,high,low,close,volume],null,...]}, picks].
// Picks must have been available before the open. Use null for a missing minute.
import {readFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {parseArgs} from 'node:util';
import assert from 'node:assert/strict';
import {tradeConsistency,ruleNames,replayStocks as fixed,botAccount,decide,botPrint,botExit,holding} from '../js/artificial.js';
import {advance} from '../js/practice-replay.js';
import {marketDay,closeOf,newYork,stockSession} from '../js/market.js';
import {library,bundled} from '../js/practice-library.js';

const {values,positionals}=parseArgs({allowPositionals:true,options:{
  from:{type:'string'},to:{type:'string'},opening:{type:'boolean'},fixed:{type:'boolean'},
  carry:{type:'boolean'},exitAfterGap:{type:'boolean'},rule:{type:'string'},delay:{type:'boolean'},extra:{type:'string',default:'0'}
}});
const [directory]=positionals;
const rule=values.rule??(values.opening?'opening':'breakout');
assert(Object.hasOwn(ruleNames,rule)&&(!values.opening||rule==='opening'),'Choose a single rule from '+Object.keys(ruleNames).join(', '));
const extra=Number(values.extra);
assert(positionals.length<=1&&Number.isFinite(extra)&&extra>=0&&extra<=100,'Expected at most one directory and 0–100 extra bps');
const dates=directory?readdirSync(directory).filter(f=>/^\d{4}-\d\d-\d\d\.json$/.test(f)).map(f=>f.slice(0,10)):
  [...new Set(library.map(key=>key.split(' ')[1]))];
const days=dates.sort().filter(d=>(!values.from||d>=values.from)&&(!values.to||d<=values.to));
assert(days.length,'No session files in date range');

function inputs(day){
  if(!directory){
    const tapes=library.filter(k=>k.endsWith(' '+day)&&fixed.includes(k.split(' ')[0])).map(bundled);
    return {tapes,start:tapes[0].bars[0][0],length:tapes[0].bars.length};
  }
  const [start,all,picks]=JSON.parse(readFileSync(join(directory,day+'.json'),'utf8'));
  assert(Number.isSafeInteger(start)&&start%60000===0&&marketDay(start)===Date.parse(day)&&
    newYork(start).minutes===570&&stockSession(start)==='Regular',day+' must begin at the US open');
  const length=(closeOf(marketDay(start))-start)/60000;
  const names=values.fixed?fixed:picks;
  assert(Array.isArray(names)&&names.length<=16&&new Set(names).size===names.length,day+' invalid list');
  // Keep the market proxy out of the list eligible for a trade.
  const extraNames=rule==='filtered'?fixed.filter(symbol=>!names.includes(symbol)):[];
  const tapes=[...names,...extraNames].map(symbol=>{
    assert(/^[A-Z][A-Z0-9.-]{0,14}$/.test(symbol),'Invalid symbol');
    const data=all[symbol]??Array(length).fill(null);
    assert(Array.isArray(data)&&data.length===length,day+' '+symbol+' must include missing minutes as null');
    const bars=data.map((row,i)=>{
      if(row===null) return null;
      const [o,h,l,c,v]=row,t=start+i*60000;
      assert([o,h,l,c,v].every(Number.isFinite)&&v>0&&l>0&&l<=Math.min(o,c)&&h>=Math.max(o,c),day+' invalid OHLCV for '+symbol+' minute '+i);
      return [t,c,o,h,l,t,v];
    });
    return {id:'stock:'+symbol,bars};
  });
  return {start,length,tapes:tapes.slice(0,names.length),reference:tapes.slice(names.length)};
}

function run(day,state){
  const {start,length,tapes,reference=[]}=inputs(day);
  const b=state.book,first=b.fills.length,before=b.realized;
  const series=Object.fromEntries(tapes.map(t=>[t.id,[]]));
  const market=rule==='filtered'?{...series,...Object.fromEntries(reference.map(t=>[t.id,[]]))}:series;
  b.slip=1+extra;
  let delayed=null,missing=0;
  for(let i=0;i<length;i++){
    const at=start+60000*i;
    // Stress only. Move the entry window one minute later, retaining the
    // original signal price and gap check. Live signals expire in 15 seconds.
    if(values.delay){
      if(delayed){state.plan={...delayed,at};delayed=null;}
      else if(state.plan){delayed=state.plan;state.plan=null;}
    }
    const id=holding(state)||state.plan?.id,tape=tapes.find(t=>t.id===id);
    if(tape?.bars[i]){
      botPrint(state,{id,price:tape.bars[i][2],at},at);
      if(holding(state)) for(const f of advance(b,tape,i-1).events) botExit(state,f);
    }else if(id){
      if(holding(state)){
        missing++;
        if(values.exitAfterGap) state.exit='Exit after missing minute';
      }
      state.plan=null;
    }
    for(const t of tapes) if(t.bars[i]) series[t.id].push(t.bars[i]);
    for(const t of reference) if(t.bars[i]) market[t.id].push(t.bars[i]);
    if(i<length-1) decide(state,series,at+60000,rule,market);
    if(rule==='filtered'&&state.filterDay===b.day) break;
    if(delayed) state.plan=null;
    assert(b.cash>=0&&Object.keys(b.positions).length<=1);
  }
  const open=holding(state);
  return {day,...(rule==='filtered'&&state.filterDay===b.day?{skipped:true}:{}),net:open?null:b.realized-before,open:open||null,missing,drawdown:b.drawdown,
    trades:b.fills.slice(first).filter(f=>f.closed).map(f=>({id:f.id,entered:f.since,exited:f.at,qty:f.qty,
      gross:f.gross,fees:f.entryFee+f.fee,net:f.profit,reason:f.reason}))};
}

const shared=values.carry?botAccount():null,sessions=[];
for(const day of days){
  sessions.push(run(day,shared||botAccount()));
  // A missing close invalidates a continuous-account comparison. Never
  // reset an open position or pretend the following day starts flat.
  if(shared&&holding(shared)) break;
}
const unresolved=sessions.filter(s=>s.open).length;
const net=unresolved?null:sessions.reduce((sum,s)=>sum+s.net,0);
const trades=sessions.flatMap(s=>s.trades);
const consistency=tradeConsistency(trades.map(t=>({profit:t.net,at:t.exited})));
const report=JSON.stringify({rule:ruleNames[rule],extra,delay:!!values.delay,exitAfterGap:!!values.exitAfterGap,
  fixed:!directory||!!values.fixed,carry:!!shared,unresolved,net,
  wins:trades.filter(t=>t.net>0).length,closed:trades.length,consistency,sessions},null,2);
// Verify the exported ledger as well as the in-memory totals. The bot has
// one round trip per day, with no partial orders or overnight borrowing.
for(const s of JSON.parse(report).sessions){
  if(s.open){assert.equal(s.net,null);continue;}
  const pnl=s.trades.reduce((sum,t)=>sum+t.gross-t.fees,0);
  assert(Number.isFinite(s.net)&&Math.abs(s.net-pnl)<1e-6,s.day+' net differs from fills');
}
console.log(report);
