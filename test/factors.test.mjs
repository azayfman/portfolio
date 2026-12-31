import test from 'node:test';
import assert from 'node:assert/strict';
import {momentum,quality,rankPeers,score} from '../js/factors.js';
test('quality requires a complete statement pair and a meaningful capital base',()=>{
 const a={op:40,debt:10,equity:100,cash:15,eps:5,prevEPS:4,fcf:20,prevFCF:15,sales:110,prevSales:100,net:20,prevNet:15};
 assert.equal(score(quality(a,90),1).total,100);
 assert.equal(quality({...a,cash:200},90),null);
 assert.equal(quality({...a,prevNet:null},90),null);
 assert.equal(score([100,0,0,0,0,0],1),null);
});
test('momentum waits for history, ranks ties equally and respects market trend',()=>{
 const bars=Array.from({length:200},(_,i)=>[i,100+i,0,0,0,0,i===199?200:100]);
 assert.equal(momentum(bars,198,null,true),null);
 const m=momentum(bars,199,null,true);
 const peers=[m,{parts:[],change:0},{parts:[],change:0}];
 rankPeers(peers);
 assert.equal(peers[0].rank,peers[1].rank);
 assert.equal(score(m.parts,0,m).label,'Buy');
 assert.equal(score(m.parts,0,{...m,market:false}).label,'Hold');
});
