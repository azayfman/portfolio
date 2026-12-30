import test from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {readFileSync} from 'node:fs';

function worker(tag) {
  const events={}, notices=[], disk=new Map();
  const self={registration:{scope:'https://azayfman.github.io/portfolio/',
    periodicSync:{getTags:async()=>[tag]},showNotification:async(title,data)=>notices.push(data)},
    addEventListener:(name,handler)=>events[name]=handler};
  const cache={match:async k=>disk.has(k)?new Response(disk.get(k)):undefined,put:async(k,v)=>disk.set(k,await v.text())};
  const context={self,URL,Date,Response,caches:{open:async()=>cache},Notification:{permission:'granted'}};
  runInNewContext(readFileSync(new URL('../sw.js',import.meta.url),'utf8'),context);
  const run=()=>{let task;events.periodicsync({tag,waitUntil:t=>{task=t;}});return task;};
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
