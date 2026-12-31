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
