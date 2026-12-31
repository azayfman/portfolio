import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createStore} from '../js/store.js';
import {createBackfill} from '../js/backfill.js';

const now=Date.UTC(2026,0,8,22),day=86400000;
function setup(){
  const symbols=['SPY','AAPL','IBM','MSFT','META','GOOG','BRK.B'];
  const data={'pf:state':JSON.stringify({v:9,items:symbols.map(symbol=>({type:'stock',symbol,trades:[]}))})};
  const writes=[],disk={getItem:k=>data[k]??null,setItem(k,v){data[k]=v;writes.push(k);}};
  const make=()=>createStore(disk);
  const quote={at:now,price:110};
  const points=[[now-22*3600000-day,99],[now-22*3600000,110,106,112,105,now-22*3600000,300]];
  const daily={latest:async()=>'rev',stock:async name=>({points,facts:{name,splits:[]},quote}),symbols:async()=>[]};
  return {store:make(),make,writes,data,disk,daily,symbols};
}

test('a burst of daily files saves each market cache once and restores the same bars, names and prices',async()=>{
  const {store,writes,make,daily,symbols}=setup();
  await createBackfill({store,daily,now:()=>now,onChange(){}}).run();
  assert.deepEqual(writes.sort(),['pf:facts','pf:history','pf:quotes']);
  const restored=make();
  for(const symbol of symbols){
    const id='stock:'+symbol;
    assert.deepEqual(restored.history[id],store.history[id]);
    assert.equal(restored.facts[id].name,symbol);
    assert.equal(restored.quotes[id].price,110);
  }
});

test('edits are immediate and pending cache writes never resurrect a removed symbol',async()=>{
  const {store,make,data,daily}=setup(), id='stock:AAPL';
  store.saveDaily(id,await daily.stock('Apple'),'v',now,true);
  assert.equal(store.quotes[id].price,110);
  assert.equal(data['pf:history'],undefined);
  assert.ok(store.edit(id,{note:'Save this now'}));
  assert.equal(make().find(id).note,'Save this now');
  const undo=store.takeOut(id);
  store.flushPrices();
  const restored=make();
  assert.equal(restored.find(id),undefined);
  for(const key of ['quotes','facts','history']) assert.equal(restored[key][id],undefined);
  undo();
  assert.equal(make().quotes[id].price,110);
});

test('an aborted price refresh retains completed files and ignores late responses',async()=>{
  const {store,make,daily}=setup();
  let finish,started;
  const ready=new Promise(resolve=>{started=resolve;});
  const get=daily.stock;
  daily.stock=async s=>{
    if(s==='SPY') return get(s);
    return new Promise(resolve=>{finish??=[];finish.push(()=>resolve(get(s)));started();});
  };
  const fill=createBackfill({store,daily,now:()=>now,onChange(){}});
  const running=fill.run();
  await ready;
  await new Promise(resolve=>setImmediate(resolve));
  fill.stop();
  for(const resolve of finish) resolve();
  await running;
  assert.deepEqual(Object.keys(make().quotes),['stock:SPY']);
});

test('packed entries follow replacements and cache failures can recover without dropping portfolio edits',async()=>{
  const {store,make,disk}=setup(), id='stock:SPY', other='stock:IBM';
  const original=disk.setItem;
  store.saveHistory(id,[[day,200]],now);
  store.saveHistory(other,[[day,300]],now);
  disk.setItem=(k,v)=>{if(k==='pf:history') throw Error('Full');original(k,v);};
  store.saveHistory(id,[[day,230]],now+1,true,true);
  store.flushPrices();
  assert.equal(store.saveFailed,true);
  assert.equal(make().history[id].points[0][1],200);
  assert.ok(store.edit(other,{note:'Saved'}));
  disk.setItem=original;
  store.saveHistory(other,[[day,305]],now+1);
  assert.equal(store.saveFailed,false);
  assert.equal(make().history[id].points[0][1],230);
  assert.equal(make().history[other].points[0][1],305);
  assert.equal(make().find(other).note,'Saved');
  store.saveIndex([['IBM','First name']],now);
  assert.equal(store.nameOf(store.find(other)),'First name');
  store.saveIndex([['IBM','New name']],now+1);
  assert.equal(store.nameOf(store.find(other)),'New name');
});

test('crypto and stock history refresh independently while each provider stays serial',async()=>{
  const {store,daily}=setup();
  store.add('crypto','BTC');
  store.add('crypto','ETH');
  store.set({chartKey:'key'});
  let releaseCoins,releaseDaily;
  const firstCoin=new Promise(resolve=>{releaseCoins=resolve;});
  const revision=new Promise(resolve=>{releaseDaily=resolve;});
  const seen=[];
  daily.latest=()=>revision;
  const getHistory=async item=>{
    seen.push(item.symbol);
    if(item.symbol==='BTC') await firstCoin;
    return [[now,302]];
  };
  const run=createBackfill({store,daily,getHistory,onChange(){},now:()=>now}).run();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(seen,['BTC']);
  releaseDaily('rev');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(store.quotes['stock:SPY'].price,110);
  assert.equal(seen.includes('ETH'),false);
  assert.equal(seen[1],'SPY');
  releaseCoins();
  await run;
  assert.equal(seen.at(-1),'ETH');
  assert.equal(store.history['crypto:BTC'].points[0][1],302);
});
