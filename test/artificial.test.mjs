import test from 'node:test';
import assert from 'node:assert/strict';
import {botAccount,candidate,decide,botPrint,holding,historicalStep,pauseEntries} from '../js/artificial.js';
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
  decide(s,{[id]:series},end,true);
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
test('a missing volume reading cannot create a breakout and incomplete minutes do not extend the time stop',()=>{
  const rows=structuredClone(series);
  rows[2][6]=0;
  assert.ok(!candidate(id,rows,end));
  const s=botAccount();
  const fall=series.map(([t],i)=>{
    const c=105-i*.24;
    return [t,c,c+.15,c+.18,c-.02,t,20000];
  });
  decide(s,{[id]:fall},end);
  assert.equal(s.plan.label,'Rebound');
  print(s,0,101.64);
  decide(s,{},end+45*minute);
  assert.match(s.exit,/45-minute/);
  print(s,45*minute+500,101.64);
  assert.equal(holding(s),undefined);
  assert.equal(s.notes[0].action,'Sell');
  assert.equal(s.book.fills.at(-1).reason,'45-minute holding limit');
});
test('the morning group can change only the next opportunity, never an existing cash position',()=>{
  const s=plan();print(s);
  const seriesB=series.map(([at,c,o,h,l,,v])=>[at+minute,c,o,h,l,at+minute,v]);
  decide(s,{'stock:NEW':seriesB},end+minute);
  botPrint(s,{id:'stock:NEW',price:102.25,at:end+minute},end+minute);
  assert.equal(holding(s),id);
  assert.equal(s.book.fills.length,1);
});
