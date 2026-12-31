import test from 'node:test';
import assert from 'node:assert/strict';
import {practiceCSV,exitReview} from '../js/practice-stats.js';
import {newBook,settings,order} from '../js/practice-engine.js';
import {summary} from '../js/practice-replay.js';

const id='stock:AAPL';
const minute=60000, t=Date.parse('2025-09-03T14:05:00Z');
function trade(book,side,price,offset,tag='Rumor',note=''){
  const at=t+offset*minute;
  return order(book,{id,side,qty:2,kind:'Market',tag,note},{id,price,at},at);
}
test('Trading costs, exit tags and net profitability use the actual ledger',()=>{
  const b=newBook();
  settings(b,{commission:1,slip:0,spread:0,takerFee:0});
  trade(b,'buy',90,0);
  trade(b,'sell',100,1,'News');
  trade(b,'short',100,2,'News');
  trade(b,'cover',101,3);
  const s=summary(b.fills);
  assert.equal(s.factor,18/4);
  assert.equal(s.cost,4);
  assert.equal(s.duration,minute);
  assert.deepEqual(s.byTag,[
    {title:'Rumor',n:1,profit:18,wins:1},
    {title:'News',n:1,profit:-4,wins:0}
  ]);
  assert.deepEqual(s.byHour,[{title:'10:00 ET',n:2,profit:14,wins:1}]);
  assert.equal(s.byHour[0].profit,b.realized);
});
test('Exit comparisons use later bars only, for the active symbol and covered history',()=>{
  const m=i=>t+i*minute;
  const long={id,side:'sell',profit:4,at:m(1),qty:2,reference:100};
  const short={...long,side:'cover',at:m(2)};
  const fills=[{...long,id:'stock:MSFT'},{...long,at:t},{...long,profit:null},long,short];
  const bars=[[m(1),100,100,200,30],[m(2),101,100,102,80],[m(3),90,101,103,89]];
  assert.deepEqual(exitReview(fills,[],id),[]);
  assert.deepEqual(exitReview(fills,bars.slice(0,1),id),[]);
  assert.deepEqual(exitReview(fills,bars.slice(0,2),id),[{f:long,best:4,later:2}]);
  assert.deepEqual(exitReview(fills,bars,id),[{f:long,best:6,later:-20},{f:short,best:22,later:20}]);
});
test('Blind export is blocked and CSV text stays within a quoted, non-formula cell',()=>{
  const book=newBook();
  trade(book,'buy',100,0,'News','\uFEFF\r\t =SUM(1,2)"\n@a');
  trade(book,'sell',99,1,'Manual','  +1');
  book.fills[0].reflection='=SUM(1,2)';
  book.fills[0].emotion='Calm';
  assert.throws(()=>practiceCSV({book,blind:true}),/Reveal/);
  const rows=practiceCSV({book}).split('\r\n');
  assert.equal(rows.length,4);
  assert.ok(rows[1].includes(`"Calm","'=SUM(1,2)"`));
  assert.ok(rows[1].endsWith(`"News","'=SUM(1,2)"" @a"`));
  assert.ok(rows[2].endsWith(`"News","'+1"`));
  assert.ok(rows[2].includes(','+book.fills[1].profit+','));
  assert.ok(rows[1].startsWith('"2025-09-03T14:05:00.000Z","stock","AAPL","Buy",2,'));
});

import {recordEquity,roundTrips,streaks,leverageScenarios,recurring} from '../js/practice-performance.js';

test('Minute marks and daily equity include open P&L and carry the previous ET close',()=>{
  const b=newBook(1000);
  const at=Date.parse('2026-03-08T04:59:03Z');
  b.positions[id]={qty:2,mark:99};b.cash=800;
  recordEquity(b,at);b.positions[id].mark=101;recordEquity(b,at+200);
  assert.deepEqual(b.curve,[[at+200,1002]]);
  b.cash-=2;recordEquity(b,at+minute);
  b.positions[id].mark=110;recordEquity(b,at+23*3600000+minute);
  recordEquity(b,at);
  assert.deepEqual(b.daily,[[Date.UTC(2026,2,7),1000,1002],[Date.UTC(2026,2,8),1002,1000],[Date.UTC(2026,2,9),1000,1018]]);
  for(let i=0;i<2100;i++) recordEquity(b,at+86400000+i*minute);
  assert.equal(b.curve.length,2000);
  assert.equal(b.daily.at(-1)[2],1018);
});

test('Round trips combine scale-ins, legacy partial closes and interleaved symbols',()=>{
  const b={fills:[
    {id,at:0,qty:.1,price:100,fee:1,tag:'News',leverage:2,emotion:'Calm'},
    {id:'crypto:BTC',at:100,qty:1,price:12,tag:'News'},
    {id,at:200,qty:.2,price:100,fee:1,tag:'News',leverage:2},
    {id,at:300,qty:.25,price:95,fee:0,profit:-1.5,mfe:2,mae:-3},
    {id:'crypto:BTC',at:400,qty:1,price:14,profit:-2,side:'cover',closed:true},
    {id,at:500,qty:.05,price:105,fee:0,profit:2,mfe:3,mae:-2,ambiguous:true},
    {id,at:600,qty:5,price:10},{id,at:700,qty:2,profit:4}
  ]};
  const rows=roundTrips(b);
  assert.equal(rows.length,2);
  assert.equal(rows[0].id,'crypto:BTC');
  const t=rows[1];
  assert.equal(t.since,0);assert.equal(t.at,500);
  assert.equal(t.notional,30);assert.equal(t.profit,.5);
  assert.equal(t.fee,2);assert.equal(t.leverage,2);assert.equal(t.emotion,'Calm');
  assert.deepEqual([t.entries,t.exits,t.mfe,t.mae,t.ambiguous],[2,2,3,-3,true]);
});

test('Position outcomes break streaks on flat trades and expose recurring loss evidence',()=>{
  const trades=[1,4,0,2,-3,-2,-4,-2].map((profit,i)=>({id,since:i*60000,at:i*60000+1,profit,
    emotion:profit<0?'FOMO':'Calm',tag:'Manual'}));
  assert.deepEqual(streaks(trades),{current:-4,wins:2,losses:4});
  const warnings=recurring(trades);
  assert.deepEqual(warnings.map(r=>[r.title,r.n,r.profit]),[['FOMO',4,-11],['Re-entry within 5 minutes of a loss',3,-8]]);
  assert.deepEqual(recurring(trades.slice(-2)),[]);
  assert.deepEqual(streaks([]),{current:0,wins:0,losses:0});
});

test('Leverage comparison scales the entry notional and price return while retaining fixed fees',()=>{
  const trades=[{notional:200,fee:2,profit:8},{notional:400,fee:2,profit:-6}];
  assert.deepEqual(leverageScenarios(trades,1000,[1,2]),[
    {leverage:1,count:2,average:18,worst:-12},{leverage:2,count:2,average:38,worst:-22}
  ]);
  assert.deepEqual(leverageScenarios([],1000),[]);
});
