import test from 'node:test';
import assert from 'node:assert/strict';
import {archive,sessionRecord,switchAccount,openPractice} from '../js/practice-account.js';
import {newBook,order} from '../js/practice-engine.js';
import {botAccount} from '../js/artificial.js';
const at=Date.parse('2026-02-12T16:04:00Z');
const execution=(b,id,side,qty,price,dt=0,extra={})=>order(b,{id,side,qty,kind:'Market',...extra},
  {id,price,at:at+dt},at+dt);
function storage(){
  let value=null;
  return {getItem:()=>value,setItem:(_,v)=>{value=v;}};
}

test('reset and replay archives keep their fills across account switches and exclude private notes',()=>{
  const disk=storage(),account=openPractice(disk);
  account.edit(d=>{
    for(let i=0;i<52;i++){
      execution(d.live.book,'crypto:ABC','buy',1,55,i,{note:'private note'});
      archive(d,'live');
      d.live.book=newBook();
    }
    d.replay={book:newBook(1400),id:'stock:XYZ',tape:{date:'2026-02-12',bars:['private tape']}};
    execution(d.replay.book,'stock:XYZ','short',10,12);
    archive(d,'replay');d.replay=null;
    switchAccount(d,-1,'Second',800);
  });
  const d=openPractice(disk).state;
  assert.equal(d.history.length,0);
  const h=d.others[0].history;
  assert.equal(h.length,53);
  assert.equal(h[0].details.fills[0].side,'short');
  assert.equal(h[0].date,'2026-02-12');
  assert.equal(h[1].fills,1);
  assert.equal(h[1].details.positions['crypto:ABC'].qty,1);
  assert.doesNotMatch(disk.getItem(),/private note|private tape/);
});

test('watched runs survive reload, replace earlier checkpoints and leave both live accounts untouched',()=>{
  const disk=storage(),a=openPractice(disk);
  a.edit(d=>{d.artificial=botAccount();});
  const original=structuredClone(a.state);
  const b=botAccount().book;
  const save=runId=>a.saveBotRun({...sessionRecord(b,'historical'),runId,rule:'retest'});
  execution(b,'stock:WATCH','buy',1,55);
  save('first');
  execution(b,'stock:WATCH','sell',1,56,1000);
  save('first');save('second');
  const {botHistory,...other}=openPractice(disk).state;
  assert.deepEqual(other,original);
  assert.deepEqual(botHistory.map(r=>r.fills),[2,2]);
  const stale=openPractice(disk);
  save('third');
  assert.throws(()=>stale.saveBotRun(botHistory[0]),/another tab/);
  assert.equal(openPractice(disk).state.botHistory.length,3);
});
