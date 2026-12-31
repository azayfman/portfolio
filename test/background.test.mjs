import test from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {readFileSync} from 'node:fs';

function worker(tag) {
  const events={}, notices=[], disk=new Map();
  const self={registration:{scope:'https://azayfman.github.io/portfolio/',
    periodicSync:{getTags:async()=>[tag]},showNotification:async(title,data)=>notices.push(data)},
    addEventListener:(name,handler)=>(events[name]??=[]).push(handler)};
  const cache={match:async k=>disk.has(k)?new Response(disk.get(k)):undefined,put:async(k,v)=>disk.set(k,await v.text())};
  const context={self,URL,Date,Response,caches:{open:async()=>cache},Notification:{permission:'granted'}};
  runInNewContext(readFileSync(new URL('../sw.js',import.meta.url),'utf8'),context);
  const run=()=>{let task;events.periodicsync.forEach(f=>f({tag,waitUntil:t=>{task=t;}}));return task;};
  return {context,notices,disk,run};
}
test('background journal checks require opt-in, deduplicate, and suppress revoked or stale results',async()=>{
  const {context,notices,disk,run}=worker('pf-public-journal');
  const now=Date.now(), key='https://azayfman.github.io/portfolio/journal-notice';
  const body={made:new Date(now-5000).toISOString(),journal:[{symbol:'ABC',seen:now-6000}]};
  await run();
  disk.set(key,String(now-7000));
  context.fetch=async(url,options)=>{
    assert.equal(options.credentials,'omit');
    assert.equal(url,'https://raw.githubusercontent.com/azayfman/portfolio/news-data/latest.json');
    return Response.json(body);
  };
  await run();
  await run();
  assert.equal(notices.length,1);
  assert.doesNotMatch(notices[0].body,/ABC/);
  body.made=new Date(now).toISOString();
  body.journal[0].update=now-1;
  context.Notification.permission='denied';
  await run();
  assert.equal(notices.length,1);
  context.Notification.permission='granted';
  await run();
  assert.equal(notices.length,2);
  disk.set(key,String(now-3*86400000));
  body.made=new Date(now-2*86400000).toISOString();
  body.journal[0].seen=now-2*86400000;
  await run();
  assert.equal(notices.length,2);
});
test('closing notices skip old prices, stop for splits and notify once without showing the symbol',async()=>{
  const tag='pf-close-main', key='https://azayfman.github.io/portfolio/'+tag;
  const {context,notices,disk,run}=worker(tag);
  const day=Math.floor(Date.now()/86400000)-1;
  const entry={symbol:'AAA',side:'above',price:100,since:(day-1)*86400000};
  disk.set(key,JSON.stringify(entry));
  let body={p:[102],d:[day-1]};
  context.fetch=async url=>{
    assert.ok(url.endsWith('/market-data/s/AAA.json'));
    return Response.json(body);
  };
  await run();
  body={p:[99],d:[day]};
  await run();
  assert.equal(notices.length,0);
  body={p:[100],d:[day],x:[[day,'unknown']]};
  await run();
  body.x=[[day+1,2]];
  await run();
  assert.equal(notices.length,0);
  body={p:[10,100],d:[-100,day+100]};
  await run();
  await run();
  assert.equal(notices.length,1);
  assert.doesNotMatch(notices[0].body,/AAA|100/);
  disk.set(key,JSON.stringify({...entry,side:'below'}));
  body.x=[[day,2]];
  await run();
  assert.match(notices[1].body,/split/);
  assert.equal(JSON.parse(disk.get(key)).finished,true);
});

test('failed app updates abort outstanding downloads without activating a partial release',async()=>{
  const events={},signals=[];
  let activated=false;
  const self={addEventListener:(type,f)=>{events[type]=f;},skipWaiting:()=>{activated=true;}};
  const context={self,AbortController,caches:{open:async()=>({})},fetch:async(url,{signal})=>{
    signals.push(signal);
    if (url.startsWith('js/math.js')) return {ok:false,status:500};
    return new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(Error('stopped'))));
  }};
  runInNewContext(readFileSync(new URL('../sw.js',import.meta.url),'utf8'),context);
  let job;
  events.install({waitUntil:p=>{job=p;}});
  await assert.rejects(job,/math.js: 500/);
  assert.ok(signals.length>10 && signals.every(s=>s.aborted));
  assert.equal(activated,false);
});

test('a sleeping browser catches a close that crossed then reversed, with split priority',async()=>{
  const tag='pf-close-main',key='https://azayfman.github.io/portfolio/'+tag;
  const {context,disk,run}=worker(tag);
  const day=Math.floor(Date.now()/86400000)-1;
  const entry={symbol:'AAA',side:'above',price:100,since:(day-3)*86400000};
  const data={d:[day-3,1,1,1],p:[107,101,102,98]};
  context.fetch=async()=>Response.json(data);
  disk.set(key,JSON.stringify(entry));
  await run();
  assert.equal(JSON.parse(disk.get(key)).day,(day-2)*86400000);
  assert.equal(JSON.parse(disk.get(key)).close,101);
  disk.set(key,JSON.stringify(entry));
  data.x=[[day,2]];
  await run();
  assert.equal(JSON.parse(disk.get(key)).split,true);
});

test('overlapping periodic events send one summary and separate responses from open rumors',async()=>{
  const {context,notices,disk,run}=worker('pf-public-journal');
  const now=Date.now(), key='https://azayfman.github.io/portfolio/journal-notice';
  disk.set(key,String(now-10000));
  context.fetch=async()=>Response.json({made:new Date(now-50).toISOString(),journal:[
    {symbol:'AAA',seen:now-300},{symbol:'BBB',seen:now-300,update:now-100},
    {symbol:'CCC',seen:now-500,done:'timeout'},{symbol:'???',seen:now-80}]});
  await Promise.all([run(),run()]);
  assert.equal(notices.length,1);
  assert.match(notices[0].body,/1 open rumor entry · 1 possible follow-up since/);
});

test('fresh headlines cannot advance the alert clock when journal publication failed',async()=>{
  const {context,notices,disk,run}=worker('pf-public-journal');
  const now=Date.now(),key='https://azayfman.github.io/portfolio/journal-notice';
  disk.set(key,String(now-8000));
  const data={made:new Date(now-100).toISOString(),journalCurrent:false,journal:[{symbol:'ABC',seen:now-500}]};
  context.fetch=async()=>Response.json(data);
  await run();
  assert.equal(disk.get(key),String(now-8000));
  assert.equal(notices.length,0);
  data.journalCurrent=true;
  await run();
  assert.equal(notices.length,1);
});
