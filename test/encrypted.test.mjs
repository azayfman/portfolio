import {newVault,openVault,vaultKey} from '../js/encrypted.js';
import assert from 'node:assert/strict';
import test from 'node:test';

test('device vault authenticates account and password, coalesces edits and refuses stale writes',async()=>{
  const name=vaultKey('a'),password='long testing phrase';
  let file=await newVault('a',password,{items:[]}),full=false;
  const storage={getItem:()=>file,setItem:(k,v)=>{assert.equal(k,name);if (full) throw Error();file=v;}};
  const locks={request:async(k,write)=>write()};
  const open=(id='a',pass=password)=>openVault(id,pass,storage,locks,()=>{});
  await assert.rejects(open('a','wrong'));
  await assert.rejects(open('b'));
  const a=await open(),b=await open();
  const state=JSON.stringify({items:[{symbol:'TESTDATA'}],key:'private-secret'});
  a.setItem('pf:state',state);
  a.setItem('pf:alerts','private-alert');
  a.setItem('pf:seen','private-headline');
  a.setItem('pf:history','transient');
  assert.ok(a.unsaved);
  assert.ok(await a.flush());
  assert.doesNotMatch(file,/TESTDATA|private-secret|private-alert|private-headline/);
  const stored=file;
  b.setItem('pf:state','{}');
  assert.equal(await b.flush(),false);
  assert.equal(file,stored);
  const c=await open();
  assert.equal(c.getItem('pf:state'),state);
  assert.equal(c.getItem('pf:alerts'),'private-alert');
  assert.equal(c.getItem('pf:seen'),'private-headline');
  assert.equal(c.getItem('pf:history'),null);
  full=true;
  c.removeItem('pf:alerts');
  assert.equal(await c.flush(),false);
  assert.equal(file,stored);
  full=false;
  c.retry();
  assert.ok(await c.flush());
  assert.equal((await open()).getItem('pf:alerts'),null);
});

import {snapshots,writeSnapshot,readSnapshot} from '../js/snapshots.js';
test('folder snapshots are encrypted, independently named, read back and never overwrite an existing copy',async()=>{
  const files=[{name:'unrelated.json',kind:'file'}];
  const folder={
    values:()=>files.values(),
    async getFileHandle(name) {
      let body='';
      const handle={name,kind:'file',getFile:async()=>new Blob([body]),
        createWritable:async()=>({write:async text=>{body=text;},close:async()=>{}})};
      files.push(handle);
      return handle;
    }
  };
  const p='test snapshot phrase';
  const a=await writeSnapshot(folder,'first snapshot',p);
  const b=await writeSnapshot(folder,'second snapshot',p);
  assert.deepEqual(await snapshots(folder),[b,a]);
  assert.ok(!(await (await a.getFile()).text()).includes('first snapshot'));
  assert.equal(await readSnapshot(a,p),'first snapshot');
  await assert.rejects(readSnapshot(b,'wrong password'));
  await assert.rejects(writeSnapshot({getFileHandle:async()=>a},'overwrite',p));
  assert.equal(await readSnapshot(a,p),'first snapshot');
});
