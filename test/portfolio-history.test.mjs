import test from 'node:test';
import assert from 'node:assert/strict';
import {portfolioHistory, tradeSeries} from '../js/math.js';
import {pointStart} from '../js/chart-tools.js';
import {compareLots} from '../js/lots.js';

const day = d => Date.UTC(2025, 0, d);
const buy = (d,p,lotId) => ({d:day(d),k:'buy',n:1,p,lotId});
const sell = (d,n=1) => ({d:day(d),k:'sell',n,p:200});
const state = {
  items:[{id:'stock:A',type:'stock',trades:[buy(2,100)]}],
  cashLedger:{start:day(1),opening:1000}, flows:[{d:day(8),amount:20}]
};
const quotes = {'stock:A':{at:day(10)+20*3600000,price:120}};

test('cash-only dates do not change invested value or gain history', () => {
  const history = {'stock:A':{points:[[day(2),101],[day(7),105]]}};
  const {account,series} = portfolioHistory(state,history,quotes,{},day(10));
  assert.deepEqual(account,[[day(1),1000],[day(2),1001],[day(7),1005],[day(8),1025],[day(10),1040]]);
  assert.deepEqual(series,tradeSeries(state.items,history,quotes,{}));
  assert.deepEqual(series.gains,[[day(2),1],[day(7),5],[day(10),20]]);
});

test('only the automatic cash chart restarts after a transfer without a recent price', () => {
  const history = {'stock:A':{points:[[day(2),101],[day(9),115]]}};
  const {account,series} = portfolioHistory(state,history,quotes,{},day(10));
  assert.deepEqual(account,[[day(9),1035],[day(10),1040]]);
  assert.deepEqual(series.invested,[[day(2),101],[day(9),115],[day(10),120]]);
});

test('a cash-only account needs no invested prices', () => {
  const {account,series} = portfolioHistory({...state,items:[]},{},{},{},day(10));
  assert.deepEqual(account,[[day(1),1000],[day(8),1020],[day(10),1020]]);
  assert.equal(series,null);
});

test('the start of a chart window includes the first match, even with duplicate dates', () => {
  const points = [[1,10],[2,11],[2,12],[4,15]];
  assert.deepEqual([0,1,2,3,4,5].map(t=>pointStart(points,t)),[0,0,1,3,3,4]);
  assert.equal(pointStart([],1),0);
});

test('partial sales keep equal-cost lots in order and new buys update highest basis', () => {
  const trades = [buy(1,90,'a'),buy(2,100,'b'),buy(3,100,'c'),sell(4,.5),sell(5,.75),buy(6,130,'d'),sell(7)];
  const result = compareLots(trades,[],'highest');
  assert.deepEqual(result.sales.map(s=>s.lotId),['b','b','c','d']);
  assert.equal(result.basis,165);
  const sale = {...sell(2),lots:[{id:'a',n:1}]};
  assert.equal(compareLots([buy(1,90,'a'),buy(1,80,'b'),sale,{...sale,d:day(3)}],[],'recorded'),null);
});

test('selling specific lots leaves FIFO and prior replacement checks on open lots only', () => {
  const trades = [buy(1,220,'a'),buy(2,220,'b'),buy(41,220,'c'),buy(42,220,'d'),
    {...sell(43),lots:[{id:'c',n:1}]}, {...sell(44),lots:[{id:'d',n:1}]},
    sell(45,2),buy(46,220,'e'),sell(47)];
  const {lots,sales} = compareLots(trades,[],'recorded');
  assert.deepEqual(sales.map(s=>s.lotId),['c','d','a','b','e']);
  assert.deepEqual(sales.map(s=>s.recentHolding),[true,false,false,false,false]);
  assert.deepEqual(lots,[]);
});
