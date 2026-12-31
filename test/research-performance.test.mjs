import test from 'node:test';
import assert from 'node:assert/strict';
import {bundle} from '../js/news.js';

test('grouping keeps the earliest eligible anchor, source exclusions and free lead',()=>{
  const item=(t,s,at=0,k='news')=>({t,s,k,at});
  const first='Sun Moon Earth Mars Pluto',second='Frog Toad Fish Deer Rabbit';
  const bridge='Frog Toad Fish Deer Sun Moon Earth Mars';
  const a=item(first,'Bloomberg'),b=item(second,'Reuters'),c=item(bridge,'CNBC'),
    d=item(bridge,'CNBC'),e=item(bridge,'AP News',36*3600000),
    f=item(bridge,'Community',0,'community'),g=item(bridge+' reportedly','BBC');
  assert.deepEqual(bundle([a,b,c,d,e,f,g]),[
    {...c,more:[a]},{...b,more:[d]},{...e,more:[]},{...f,more:[]},{...g,more:[]}
  ]);
});

import {followedUpdates,headlines} from '../js/news.js';
import {searchArchive} from '../js/archive.js';
import {WEEK} from '../js/events.js';

test('batched followed topics respect publisher, tag, deduplication, time and read rules',()=>{
  const now=2*WEEK;
  const article=(t,u,age=5,s='Reuters',tags=[])=>({t,u,at:now-age,s,tags,k:'news'});
  const originals=['ABC','DEF'].map(follow=>({
    ...article('Alpha reportedly in talks','original',50),follow,followName:'Alpha Inc.'}));
  const update=article('Alpha denies talks','update'), own=article('Alpha announces a deal','mine',2);
  const store={state:{items:[{id:'stock:ABC'}],outlets:{},key:'key'},news:{
    own:{'stock:ABC':{items:[own]}},items:[
      update,article('Alpha denies talks!','duplicate',6),article('Alpha denies talks','late',55),
      article('Alpha agrees to acquire a competitor','read'),article('Gamma denies talks','tag',4,'BBC',['ABC']),
      article('Alpha denies a dividend','different-topic'),article('Alpha ends talks','paid',10,'Bloomberg'),
      article('Alpha confirms talks','future',-1)
    ]},seen:['read']};
  assert.deepEqual(followedUpdates(store,originals,now).map(a=>a.u),['mine','update','paid']);
  store.state.free=true;store.state.key='';
  assert.deepEqual(followedUpdates(store,originals,now),[update]);
  store.state.outlets.reuters=false;
  assert.deepEqual(followedUpdates(store,originals,now),[]);
  assert.deepEqual(followedUpdates(store,originals,now+WEEK),[]);
});

test('archive and current feed invalidate changed article text, tags and source settings',()=>{
  const n={t:'Alpha reportedly in talks',at:1,s:'BBC',tags:['AB'],k:'news'};
  const news={items:[n]},state={items:[],outlets:{}};
  const find=()=>searchArchive(news,state,{kind:'rumor',query:'AB',now:2});
  assert.deepEqual(find(),[n]);
  assert.deepEqual(headlines({news,state},'rumors'),[n]);
  n.tags[0]='CD';
  assert.deepEqual(find(),[]);
  n.t='Alpha denies talks';
  assert.deepEqual(headlines({news,state},'rumors'),[]);
  n.s='Reuters';state.outlets.reuters=false;
  assert.deepEqual(headlines({news,state},'updates'),[]);
});
