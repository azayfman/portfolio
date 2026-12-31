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
  settings(b,{commission:1,slip:0,spread:0});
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
  assert.throws(()=>practiceCSV({book,blind:true}),/Reveal/);
  const rows=practiceCSV({book}).split('\r\n');
  assert.equal(rows.length,4);
  assert.ok(rows[1].endsWith(`"News","'=SUM(1,2)"" @a"`));
  assert.ok(rows[2].endsWith(`"News","'+1"`));
  assert.ok(rows[2].includes(','+book.fills[1].profit+','));
  assert.ok(rows[1].startsWith('"2025-09-03T14:05:00.000Z","stock","AAPL","Buy",2,'));
});
