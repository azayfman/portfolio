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

import {annualAt,metrics,net} from '../js/replay.js';
test('replay measures net basket drawdown, inactive cash and benchmark separately',()=>{
 const basket=gross=>({positions:2,gross,spy:.01});
 const result=metrics([basket(.1),basket(-.2),{positions:0,gross:0,spy:.01}]);
 assert.equal(result.win,.5);
 assert.equal(result.active,2);
 assert.equal(result.median,0);
 assert.ok(Math.abs(result.drawdown-net(-.2))<1e-12);
 assert.ok(result.avg<result.gross);
 assert.equal(result.sharpe,null);
 assert.equal(metrics([]),null);
});
test('a future filing or filing at the signal close cannot change an earlier decision',()=>{
 const old={filed:40,end:20}, updated={filed:420,end:390};
 assert.equal(annualAt([updated,old],420),old);
 assert.equal(annualAt([updated,old],421),updated);
 assert.equal(annualAt([updated,old],1000),null);
});

import {replay} from '../tools/factor-replay.mjs';
test('cross-sectional replay uses the next close and a separate final twelve periods',()=>{
 const bars=Array.from({length:1260},(_,i)=>[i*86400000,100+i,99+i,101+i,98+i,i*86400000,100000]);
 const run=replay(bars,{}), record={};
 run.stock('TEST',bars,record);
 const board=run.finish();
 const trend=board.entries[2];
 assert.equal(trend.all.n,48);
 assert.equal(trend.recent.n,12);
 assert.equal(trend.all.gross,trend.all.spy);
 assert.ok(trend.all.excess<0);
 assert.equal(trend.bear.avg,undefined);
 assert.ok(trend.long[1].n>0);
 assert.equal(record.factor.m.rank,.5);
});
import {liquid,discontinuity} from '../tools/factor-replay.mjs';
test('a single volume spike cannot admit a thin stock or make a split a return',()=>{
 const bars=Array.from({length:21},(_,i)=>[i,10,0,0,0,0,i===20?1e9:100]);
 assert.equal(liquid(bars,20),false);
 assert.ok(discontinuity(.15,6250));
 assert.ok(discontinuity(6250,.15));
 assert.equal(discontinuity(100,160),false);
});
