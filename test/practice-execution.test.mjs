import test from 'node:test';
import assert from 'node:assert/strict';
import {
  newBook,settings,order,preview,tick,reserved,totals,protect,trailing,
  riskLock,liquidation,priceFor
} from '../js/practice-engine.js';
import {advance,replayQuote} from '../js/practice-replay.js';

const id='stock:SPY',crypto='crypto:BTC';
const quote=(price,at=1000,fields={})=>({id,price,at,...fields});
function setup(options={},initial=1000){
  const b=newBook(initial);
  settings(b,{spread:0,slip:0,makerFee:0,takerFee:0,...options});
  return b;
}
const market=(side='buy',qty=1,fields={})=>({id,kind:'Market',side,qty,...fields});
const submit=(b,ticket=market(),q=quote(100),now=q.at)=>order(b,ticket,q,now);

test('preview fills an isolated clone at trigger prices and reserves buying power on the real order',()=>{
  const b=setup({commission:1});
  const t=market('buy',5,{kind:'Limit',target:90,bracket:{stop:80,take:100}});
  const before=structuredClone(b),estimate=preview(b,t,quote(100),1500);
  assert.deepEqual(b,before);
  assert.equal(estimate.cash,549);
  assert.equal(estimate.positions[id].avg,90.2);
  assert.equal(estimate.positions[id].guard.take,100);
  assert.equal(estimate.orders.length,0);
  submit(b,t);
  assert.equal(reserved(b),451);
  const stop=market('buy',5,{kind:'Stop',target:105});
  assert.equal(preview(b,stop,quote(100),1000).positions[id].avg,105.2);
  submit(b,stop);
  assert.equal(totals(b).available,23);
  assert.match(tick(b,quote(110,2000))[0].failed,/buying power/);
  assert.equal(reserved(b),451);
  b.orders=[];
  assert.equal(totals(b).available,1000);
});

test('market latency needs a fresh print after readiness and preserves separate timestamps and notes',()=>{
  const b=setup({latency:2000,maxAge:1,leverage:2});
  submit(b,market('buy',1,{live:true,emotion:'Calm',note:'breakout'}),quote(99),1500);
  assert.equal(b.orders[0].readyAt,3500);
  assert.equal(reserved(b),99);
  assert.deepEqual(tick(b,quote(100,3499),3600),[]);
  assert.deepEqual(tick(b,quote(101,3500),4501),[]);
  const [f]=tick(b,quote(102,4000),4600);
  assert.deepEqual([f.submittedAt,f.quoteAt,f.at,f.price,f.emotion,f.note,f.leverage],[1500,4000,4600,102,'Calm','breakout',2]);
  assert.equal(reserved(b),0);
  assert.throws(()=>submit(b,market('buy',1,{live:true}),quote(50,3999),4600),/newer/);
  assert.equal(submit(b,market('sell'),quote(110,4700)).profit,8);
});

test('partial fills share a single volume budget and activated stops do not revert when price retraces',()=>{
  const b=setup({participation:25});
  submit(b,market('buy',3,{kind:'Stop',target:105,bracket:{stop:94}}));
  const gap=quote(110,2000,{volume:4,tradeId:42});
  const [entry]=tick(b,gap);
  assert.deepEqual([entry.price,entry.qty,entry.remaining],[110,1,2]);
  assert.ok(entry.partial&&b.orders[0].partial&&b.orders[0].activated);
  assert.deepEqual(tick(b,gap),[]);
  assert.equal(reserved(b),220);
  const [second]=tick(b,quote(99,3000,{volume:4,tradeId:43}));
  assert.equal(second.tradeId,entry.tradeId);
  assert.equal(b.positions[id].avg,104.5);
  // Risk exits do not wait behind participation or leave a residual entry.
  const [exit]=tick(b,quote(90,4000,{volume:1}));
  assert.equal(exit.reason,'Stop-loss');
  assert.equal(exit.price,90);
  assert.equal(exit.qty,2);
  assert.equal(exit.closed,true);
  assert.equal(b.orders.length,0);
  assert.equal(b.cash,971);
});

test('unknown volume waits for a reported print and price impact scales with actual fill size',()=>{
  const b=setup({participation:50,impact:100});
  submit(b,market('buy',3));
  assert.equal(b.fills.length,0);
  assert.equal(b.orders.length,1);
  const q=quote(100,1200,{volume:2});
  assert.equal(priceFor(b,'buy',100,q,2),101);
  assert.equal(priceFor(b,'sell',100,q,1),99.5);
  const [partial]=tick(b,q);
  assert.equal(partial.price,100.5);
  assert.equal(partial.qty,1);
  const [complete]=tick(b,quote(100,1300,{volume:8}));
  assert.equal(complete.price,100.25);
  assert.equal(complete.qty,2);
  assert.equal(b.orders.length,0);
});

test('extended hours require explicit participation and do not trip regular protections or unmarked orders',()=>{
  const b=setup({extended:true});
  submit(b,market('buy',1,{bracket:{stop:95}}));
  submit(b,market('buy',1,{kind:'Limit',target:92}));
  submit(b,market('buy',1,{kind:'Limit',target:93,extended:true}));
  const pre=quote(90,2000,{extended:true});
  assert.throws(()=>submit(b,market(),pre),/extended-hours/);
  const result=tick(b,pre);
  assert.equal(result.length,1);
  assert.equal(result[0].reason,'Limit');
  assert.equal(b.positions[id].qty,2);
  assert.equal(b.orders.length,1);
  assert.equal(tick(b,quote(94,3000))[0].reason,'Stop-loss');
  b.challenge='Day trading';
  assert.throws(()=>submit(b,market('buy',1,{kind:'Limit',target:80,extended:true}),pre),/eligible/);
});

test('whole shares, short-sale restrictions and cash account limits still allow exits and crypto fractions',()=>{
  assert.throws(()=>setup({leverage:2,cashOnly:true}),/Cash/);
  const b=setup({cashOnly:true,wholeShares:true});
  assert.throws(()=>submit(b,market('short')),/Short selling/);
  assert.throws(()=>submit(b,market('buy',.5)),/whole/);
  submit(b,market('buy',.5,{id:crypto}),quote(80,1000,{id:crypto}));
  assert.equal(b.positions[crypto].qty,.5);
  const other=setup();
  submit(other,market('buy',.5));
  settings(other,{wholeShares:true});
  assert.ok(submit(other,market('sell',.5)).closed);
  submit(other,market('short'));
  assert.throws(()=>settings(other,{noShort:true}),/Cover/);
});

test('trail changes preserve the most favorable print and excursions span all fills',()=>{
  const b=setup();
  const entry=submit(b,market('short',2,{bracket:{trail:10}}));
  tick(b,quote(102,1100));tick(b,quote(90,1200));tick(b,quote(93,1300));
  protect(b,id,{trail:10,take:80});
  assert.ok(Math.abs(trailing(b.positions[id])-99)<1e-8);
  const [f]=tick(b,quote(101,1400));
  assert.equal(f.tradeId,entry.tradeId);
  assert.deepEqual([f.reason,f.mfe,f.mae,f.profit],['Trailing stop',20,-4,-2]);
});

test('trade limits include realized losses while daily and peak drawdown stops lock the account',()=>{
  const b=setup({maxTradeLoss:20});
  submit(b,market('buy',2));
  submit(b,market('sell'),quote(94,1200));
  assert.equal(tick(b,quote(85,1300))[0].reason,'Trade loss limit');
  assert.equal(riskLock(b),'');
  const day=setup({maxDayLoss:10});
  day.day=1;
  submit(day);submit(day,market('buy',1,{kind:'Limit',target:80}));
  assert.equal(tick(day,quote(90,1400))[0].reason,'Daily loss limit');
  assert.equal(day.orders.length,0);
  assert.throws(()=>submit(day),/Daily loss/);
  day.day=2;day.dayBase=day.cash;
  assert.equal(riskLock(day),'');
  const peak=setup({maxDrawdown:5});
  submit(peak,market('buy',5));
  tick(peak,quote(120,2000));
  assert.equal(tick(peak,quote(109,3000))[0].reason,'Drawdown limit');
  assert.equal(peak.cash,1045);
  assert.throws(()=>submit(peak),/Drawdown/);
});

test('cross-margin liquidation closes all units, including short gaps with an explicit deficit',()=>{
  const b=setup({leverage:2,maintenance:25});
  submit(b,market('short',20));
  assert.equal(liquidation(b,id),120);
  assert.deepEqual(tick(b,quote(120,1200)),[]);
  const [f]=tick(b,quote(125,1300));
  assert.equal(f.reason,'Margin call');
  assert.equal(f.qty,20);
  assert.equal(f.liquidationFee,12.5);
  assert.equal(totals(b).available,975);
  assert.equal(totals(b).marginCall,false);
  const gap=setup({leverage:2,maintenance:25});
  submit(gap,market('short',20));
  const [loss]=tick(gap,quote(200,1400));
  assert.equal(loss.reason,'Margin call');
  assert.equal(gap.cash,-1020);
  assert.equal(totals(gap).available,0);
  assert.throws(()=>submit(gap),/Equity exhausted/);
});

const tape=(open=100,volume=8)=>({id,bars:[
  [0,100,100,100,100,0,volume],
  [60000,100,open,120,80,60000,volume],
  [120000,110,100,120,80,120000,volume]
]});
test('replay compares ambiguous intrabar stop and take outcomes on both sides, before any future minute',()=>{
  for(const side of ['buy','short']) for(const replayPath of ['adverse','favorable']){
    const b=setup({replayPath});
    submit(b,market(side,1,{bracket:side==='buy'?{stop:90,take:110}:{stop:110,take:90}}));
    const {events:[f]}=advance(b,tape(),0);
    assert.equal(f.reason,replayPath==='adverse'?'Stop-loss':'Take-profit');
    assert.equal(f.profit,replayPath==='adverse'?-10:10);
    assert.equal(f.ambiguous,true);
    assert.equal(b.ambiguousBars,1);
    assert.equal(b.fills.length,2);
    assert.ok(b.curve.at(-1)[0]<120000);
  }
});

test('replay budget persists across all intrabar ticks and an opening gap precedes either path',()=>{
  const b=setup({participation:25});
  const source=tape();
  submit(b,market('buy',5),replayQuote(source,0));
  assert.equal(b.positions[id].qty,2);
  advance(b,source,0);
  assert.equal(b.positions[id].qty,4);
  assert.equal(b.orders[0].qty,1);
  advance(b,source,1);
  assert.deepEqual(b.fills.map(f=>f.qty),[2,2,1,5]);
  const gap=setup({replayPath:'favorable'});
  submit(gap,market('buy',1,{bracket:{stop:95,take:110}}));
  const {events:[f]}=advance(gap,tape(85),0);
  assert.equal(f.price,85);
  assert.ok(!f.ambiguous);
});

test('replay stops on the loss threshold rather than jumping directly to the low wick',()=>{
  const b=setup({maxTradeLoss:10});
  submit(b,market('buy',1,{kind:'Limit',target:99}));
  const {events}=advance(b,tape(),0);
  assert.deepEqual(events.map(f=>f.price),[99,89]);
  assert.equal(events[1].reason,'Trade loss limit');
});

test('invalid settings and excessive projected loss cannot damage a book',()=>{
  const b=setup({maxDayLoss:1,commission:1});
  const snapshot=structuredClone(b);
  assert.throws(()=>settings(b,{leverage:8,maintenance:25}),/Maintenance/);
  assert.throws(()=>submit(b),/Daily loss limit would be reached/);
  assert.deepEqual(b,snapshot);
  settings(b,{maxDayLoss:0,maxTradeLoss:.1});
  assert.throws(()=>submit(b),/Trade loss limit would be reached/);
  assert.equal(b.fills.length,0);
});

test('a market request waiting on size or latency respects the pending order cap',()=>{
  const b=setup({participation:50},50000);
  for(let i=0;i<100;i++) submit(b);
  assert.equal(b.orders.length,100);
  assert.throws(()=>submit(b),/Cancel a pending/);
  assert.equal(reserved(b),10000);
  const events=tick(b,quote(101,2000,{volume:5}));
  assert.deepEqual(events.map(f=>f.qty),[1,1,.5]);
  assert.equal(b.orders.length,98);
  assert.equal(b.positions[id].qty,2.5);
});

test('trigger preview reprices an existing leveraged position and leaves the original untouched',()=>{
  const b=setup({leverage:4,maintenance:20});
  submit(b,market('buy',24));
  const t=market('buy',10,{kind:'Limit',target:90});
  assert.throws(()=>preview(b,t,quote(100),1100),/buying power/);
  assert.equal(b.positions[id].mark,100);
  submit(b,t);
  assert.match(tick(b,quote(90,1300))[0].failed,/buying power/);
  assert.equal(b.positions[id].qty,24);
});

test('partial fills reserve the next commission and disabling a drawdown limit releases the lock',()=>{
  const b=setup({participation:50,commission:1},101);
  assert.throws(()=>submit(b,market(),quote(100,1200,{volume:1})),/buying power/);
  assert.equal(b.fills.length,0);
  const peak=setup({maxDrawdown:1});
  submit(peak);
  tick(peak,quote(89,1200));
  assert.equal(riskLock(peak),'Drawdown limit');
  settings(peak,{maxDrawdown:0});
  settings(peak,{maxDrawdown:5});
  assert.equal(riskLock(peak),'');
});
