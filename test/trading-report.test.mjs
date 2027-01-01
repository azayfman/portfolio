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

import {tradingReport} from '../js/trading-report.js';

test('personal and bot reports isolate owners and distinguish overlapping sessions, partial exits and legacy summaries',()=>{
  const a=openPractice(storage());
  a.edit(d=>{
    const b=d.live.book;
    execution(b,'stock:TRADER','buy',4,40);
    execution(b,'stock:TRADER','sell',1,50,10);
    d.history.push({mode:'live',at,initial:70,value:67,positions:0,fills:4});
    d.artificial=botAccount();
    execution(d.artificial.book,'stock:BOT','buy',10,20);
    const h={...sessionRecord(d.artificial.book,'historical'),runId:'id',rule:'staged'};
    d.botHistory=[h];
    switchAccount(d,-1,'Second',1200);
    execution(d.live.book,'crypto:COIN','short',3,30);
    execution(d.live.book,'crypto:COIN','cover',3,25,20);
  });
  const d=a.state,before=JSON.stringify(d);
  const manual=tradingReport(d,'manual'),live=manual.groups[0];
  assert.equal(live.closed,1);
  assert.equal(live.wins,1);
  assert.equal(live.fills,4);
  assert.deepEqual(live.records.map(s=>s.owner),['Second','Main']);
  assert.ok(Math.abs(live.net-live.realized-live.open+live.financing)<1e-6);
  assert.equal(manual.legacy.length,1);
  assert.doesNotMatch(JSON.stringify(manual),/stock:BOT/);
  const bot=tradingReport(d,'bot',d.botHistory[0]);
  assert.deepEqual(bot.groups.map(g=>[g.mode,g.fills]),[['live',1],['historical',1]]);
  assert.doesNotMatch(JSON.stringify(bot),/TRADER|COIN|Second|Main/);
  assert.equal(JSON.stringify(d),before);
});

test('unfinished blind sessions cannot be revealed by exporting from a different account',()=>{
  const a=openPractice(storage()),d=a.state;
  const b=newBook();
  execution(b,'stock:HIDDEN','buy',10,15);
  d.replay={blind:true,index:29,tape:{date:'2026-02-12',bars:Array(32)},book:b};
  switchAccount(d,-1,'Second',500);
  const report=tradingReport(d,'manual');
  assert.equal(report.blind,1);
  assert.doesNotMatch(JSON.stringify(report),/HIDDEN|2026/);
  d.others[0].replay.index=31;
  assert.equal(tradingReport(d,'manual').groups[0].fills,1);
});

import {tradingPDF} from '../js/trading-pdf.js';

test('separate PDFs show actual net P&L and older summaries, never journal text, comparison studies or other books',async()=>{
  const d=openPractice(storage()).state;
  execution(d.live.book,'stock:ALPHA','buy',10,20,0,{note:'personal secret'});
  execution(d.live.book,'stock:ALPHA','sell',6,22,1000);
  d.history.push({mode:'replay',initial:200,value:250,fills:50,positions:1,at,drawdown:-.1});
  d.artificial=botAccount();
  const entry=execution(d.artificial.book,'stock:BETA','buy',11,35);
  entry.botSetup='Breakout';entry.botReason='Volume and price rose';
  const pdf=scope=>tradingPDF(tradingReport(d,scope),at).text();
  const report=await pdf('manual'),bot=await pdf('bot');
  assert.match(report,/ALPHA/);
  assert.match(report,/Older session summaries/);
  assert.ok(report.includes('Realized +$'+d.live.book.realized.toFixed(2)));
  assert.match(report,/Open positions/);
  assert.doesNotMatch(report,/personal secret|BETA|Volume and price rose|undefined|NaN/);
  assert.match(bot,/BETA/);
  assert.match(bot,/Volume and price rose/);
  assert.doesNotMatch(bot,/ALPHA|Older session|personal secret|undefined|NaN/);
});
