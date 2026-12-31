import test from 'node:test';
import assert from 'node:assert/strict';
import {activity, activityCSV, activityTotals, cleanTrades, sameMoney, settle, spending, splitLabel} from '../js/trades.js';
import {dayReturn, position, series, totals, tradeSeries} from '../js/math.js';
import {createStore, makeBackup, readBackup} from '../js/store.js';
import {readBars, withHistory} from '../js/bars.js';

const day = n => Date.UTC(2025, 0, n);
const quote = {price: 210, prev: 110, at: day(3) + 20 * 3_600_000};
const buy = (d, n, p, fee) => ({d: day(d), k: 'buy', n, p, fee});
const sell = (d, n, p, fee) => ({d: day(d), k: 'sell', n, p, fee});
function stock(...rows) {
  const trades = cleanTrades(rows), {shares, cost, ...sum} = settle(trades);
  return {id: 'stock:ABC', type: 'stock', symbol: 'ABC', trades, shares, cost, sum};
}

test('selling before buying again on one day resets average cost in execution order', () => {
  const item = stock(buy(2, 1, 100), sell(3, 1, 120), buy(3, 1, 200));
  assert.equal(item.cost, 200);
  assert.equal(item.sum.realized, 20);
  assert.equal(settle(cleanTrades([sell(1, 1, 1), buy(1, 1, 1)])).short, true);
  const pos = position(item, quote);
  assert.equal(pos.day, 20);
  assert.equal(dayReturn(pos), 20 / 310);
});

test('reverse splits in older six-decimal feeds allow sale of every resulting share', () => {
  for (const factor of [1 / 3, .333333, 1 / 7, .142857]) {
    const units = Math.round(1 / factor);
    const result = settle([buy(1, units, 10), sell(3, 1, 100)], {splits: [[day(2), factor]]});
    assert.equal(result.shares, null);
    assert.equal(result.short, false);
    assert.equal(result.realized, 100 - 10 * units);
    assert.equal(splitLabel(factor), '1-for-' + units);
  }
});

test('session gain includes new purchases and exited positions but excludes stale stock days and idle cash', () => {
  const a = stock(buy(3, 2, 200, 1));
  const b = {...stock(buy(1, 1, 100), sell(3, 1, 120, 2)), id: 'b'};
  const c = {...stock(buy(1, 1, 100)), id: 'c'};
  const t = totals([a, b, c], {[a.id]: quote, b: quote, c: {...quote, at: quote.at - 86400000}}, 500);
  assert.deepEqual([t.value, t.day, t.dayBase, t.noChange], [1130, 27, 511, 1]);
  assert.equal(position(stock(buy(4, 1, 200)), quote).day, null);
  assert.equal(position(stock(buy(3, 1, null)), quote).day, null);
});

test('fees are counted once in spend, basis, proceeds, gains, activity and backup', () => {
  const item = stock(buy(1, 2, 100, 2), sell(2, 1, 150, 1));
  assert.equal(item.cost, 101);
  assert.equal(item.sum.realized, 48);
  assert.deepEqual(spending([item]), {buys: 1, missing: 0, gross: 202, net: 53, basis: 101});
  const rows = activity([item], {});
  assert.deepEqual(activityTotals(rows), {buy: 202, sell: 149, profit: 48});
  assert.match(activityCSV(rows), /149.00,48.00,Entered,1/);
  const store = createStore({getItem(k) { return this[k] ?? null; }, setItem(k, v) { this[k] = v; }});
  store.replace([]);
  store.add('stock', 'ABC', {shares: 2, cost: 100, fee: 2, day: day(1)});
  assert.equal(readBackup(makeBackup(store.state)).items[0].cost, 101);
});

test('a manual ex-date adjustment preserves estimates for unrelated payments', () => {
  const manual = {k: 'dividend', d: day(2), n: 5, matchDate: true};
  const facts = {dividends: [[day(2), 1], [day(3), 2]]};
  const rows = cleanTrades([buy(1, 10, 3), manual]);
  assert.equal(settle(rows, facts).dividends, 25);
  assert.equal(settle([...rows, {...manual, matchDate: false}], facts).dividends, 10);
});

test('invested history distinguishes changing quantities from investment profit', () => {
  const item = stock(buy(1, 2, 100, 2), sell(2, 1, 150, 1));
  const seriesFor = i => tradeSeries([i], {[i.id]: {points: [[day(1), 100], [day(2), 150]]}}, {[i.id]: quote}, {});
  const result = seriesFor(item);
  assert.deepEqual(result.invested, [[day(1), 200], [day(2), 150], [day(3), 210]]);
  assert.deepEqual(result.gains, [[day(1), -2], [day(2), 97], [day(3), 157]]);
  const unknown = seriesFor(stock(buy(1, 2, null), sell(2, 1, 150)));
  assert.equal(unknown.gains, null);
  assert.deepEqual(unknown.invested, result.invested);
});

test('SPY comparison avoids future or excessively old prices and uses fee-inclusive cash flows', () => {
  const market = [[day(2), 100], [day(20), 200]];
  assert.equal(sameMoney([[buy(1, 1, 100)]], market), null);
  assert.equal(sameMoney([[buy(12, 1, 100)]], market), null);
  assert.equal(sameMoney([[buy(2, 1, 100, 1)]], market).gain, 101);
});

test('a valuation chart ends at the quote used for the balance, and bars retain older closes', () => {
  const points = [[day(1), 100], [day(2), 150], [day(4), 202]];
  assert.deepEqual(series({type: 'stock'}, {points}, quote).at(-1), [day(3), 210]);
  const bars = [[day(2), 150, 145, 151, 144], [day(4), 202, 200, 210, 180]];
  assert.deepEqual(withHistory(points, bars), [points[0], ...bars]);
  assert.throws(() => readBars([[0, 1, 1, 1, 1], [100000001, 1, 1, 1, 1]]));
});

test('chart averages and oscillators use complete history and honest warmup periods', async () => {
  const {indicators} = await import('../js/chart-tools.js');
  const line = indicators(Array.from({length: 100}, (_, t) => [t, t + 1]));
  assert.equal(line.get(18).fast, null);
  assert.equal(line.get(18).upper, null);
  assert.equal(line.get(19).upper, 10.5 + 2 * Math.sqrt(33.25));
  assert.equal(line.get(20).lower, 11.5 - 2 * Math.sqrt(33.25));
  assert.equal(line.get(19).fast, 10.5);
  assert.equal(line.get(49).slow, 25.5);
  assert.equal(line.get(13).rsi, null);
  assert.equal(line.get(14).rsi, 100);
  assert.equal(line.get(24).macd, null);
  assert.equal(line.get(32).signal, null);
  assert.ok(Math.abs(line.get(33).signal - 7) < 1e-10);
  const flat = indicators(Array.from({length: 20}, (_, t) => [t, 1]));
  assert.equal(flat.get(19).rsi, 50);
});

import {reconcileCash} from '../js/reports.js';
test('statement reconciliation includes dated fills and transfers once and ignores estimates', () => {
  const state = {cash: 500, flows: [{d: day(1), amount: 200}, {d: day(2), amount: -10}],
    items: [stock({...buy(2, 1, 10), open:true}, buy(2, 2, 10, 1), sell(3, 1, 15, .25),
      {k:'dividend', n:1.25, d:day(3)}, buy(4, 1, null))]};
  const result = reconcileCash(state, day(2), 100, day(3));
  assert.equal(result.undated, 1);
  assert.equal(result.balance, 85);
  assert.equal(reconcileCash({...state, cash:85}, day(2), 100, day(3)).balance, 85);
  assert.equal(reconcileCash(state, day(2), 100, day(4)).balance, null);
});

import {reinvestment} from '../js/trades.js';
test('a reinvested dividend adds fractional units on the fill date without creating extra cash', () => {
  const dividend = {k:'dividend', d:day(1), n:5};
  const buy = reinvestment(dividend, .037, day(3));
  const item = stock(dividend, buy);
  assert.equal(item.shares, .037);
  assert.equal(item.sum.dividends, 5);
  assert.equal(reconcileCash({items:[item], flows:[]}, day(1), 0, day(2)).balance, 5);
  assert.equal(reconcileCash({items:[item], flows:[]}, day(1), 0, day(3)).balance, 0);
  assert.equal(reinvestment(dividend, .037, day(0)), null);
  assert.equal(reinvestment(dividend, 0, day(3)), null);
});

import {rebalance} from '../js/reports.js';
test('rebalance keeps remaining cash and conserves cents including new deposits', () => {
  const a = {price:10, shares:5, weight:2500}, b = {price:25, shares:1, weight:6500};
  assert.deepEqual(rebalance([a,b], 5, 20), [
    {target:25, delta:-25}, {target:65, delta:40}, {target:10, delta:-15}
  ]);
  assert.equal(rebalance([b,b],0,0), null);
  assert.equal(rebalance([{...b,price:null}],0,0), null);
  const tiny = rebalance([{...a,price:.01,shares:1,weight:5000}],0,0);
  assert.equal(tiny[0].target + tiny[1].target, .01);
});

import {aggregate, weightedPrices} from '../js/bars.js';
test('volume bars aggregate only known quantities and VWAP resets at the window start',()=>{
  const points = readBars([[1,10,9,12,8,1,100],[2,20,20,21,19,2,300]]);
  assert.equal(aggregate(points,1)[0][6],400);
  assert.equal(weightedPrices(points)[1][1],17.5);
  assert.equal(weightedPrices(points.slice(1))[0][1],20);
  points[1].pop();
  assert.equal(aggregate(points,1)[0][6],undefined);
  assert.deepEqual(weightedPrices(points),[]);
});

import {benchmarkRisk} from '../js/reports.js';
test('weekly risk matches exact dates, excludes current week and rejects large gaps or constant benchmark beta',()=>{
  const rows = Array.from({length:16},(_,i)=>({date:day(3+7*i),index:1+i*.01+(i%2)*.015}));
  const points = rows.map(r=>[r.date,r.index]);
  const risk = benchmarkRisk(rows,points,rows.at(-1).date);
  assert.equal(risk.n,14);
  assert.equal(risk.beta,1);
  assert.equal(risk.correlation,1);
  assert.equal(risk.tracking,0);
  assert.equal(benchmarkRisk(rows,points.toSpliced(7,1),day(130)),null);
  assert.equal(benchmarkRisk(rows,points.map(([d])=>[d,100]),day(130)).beta,null);
});

import {basket} from '../js/reports.js';
test('basket returns exclude stale endpoints and future prices and weight members equally',()=>{
  const items = ['a','b','c'].map(id=>({id}));
  const data = {a:{points:[[day(1),10],[day(8),15],[day(9),20]]},b:{points:[[day(1),200],[day(7),150]]},c:{points:[[day(2),100],[day(8),90]]}};
  const r = basket(items,data,day(8),7);
  assert.equal(r.mean,.125);
  assert.equal(r.rows.length,2);
  assert.equal(basket(items,data,day(21),14).mean,null);
});

import {retirement} from '../js/reports.js';
test('retirement budgets include inflation in deferral and withdrawals and stop at zero',()=>{
  assert.deepEqual(retirement(0,100,1,1,100,0,0),{atRetirement:1200,required:1200,realEnd:0,exhausted:null});
  assert.equal(retirement(100,0,0,1,50,0,0).exhausted,3);
  const x=retirement(1200,0,2,1,100,0,5);
  assert.ok(x.required>1200*1.05**2);
  assert.equal(x.realEnd,0);
  assert.equal(retirement(0,0,0,1.5,100,0,0),null);
});

import {portfolioQuotes} from '../js/math.js';
test('UTC crypto gains count new fills, exits and fees without changing the rolling watchlist quote', () => {
  const a = {...stock(buy(3,2,200,1)), type:'crypto', id:'crypto:A'};
  const b = {...stock(buy(1,2,70),sell(3,2,140,2)), type:'crypto', id:'crypto:B'};
  const c = {...stock(buy(1,1,70)), type:'crypto', id:'crypto:C'};
  const items = [a,b,c], quotes = Object.fromEntries(items.map(i => [i.id,quote]));
  const days = {points:[[day(2),120],[day(3),210]],fetchedAt:day(3)+5000};
  const daily = portfolioQuotes(items,quotes,{[b.id]:days,[c.id]:{...days,fetchedAt:day(2)+100}});
  assert.equal(quotes[b.id].prev,110);
  assert.equal(position(a,daily[a.id]).day,19);
  assert.equal(position(b,daily[b.id]).day,38);
  assert.equal(position(c,daily[c.id]).day,null);
  const result = totals(items,daily);
  assert.deepEqual([result.day,result.dayBase,result.noChange],[57,641,1]);
});

import {assignLots,compareLots} from '../js/lots.js';
test('specific lots drive realized and remaining cost through fees, splits, activity and backup',()=>{
  const first=buy(1,1,100,2), second=buy(2,2,80), sale=sell(4,3,70,3);
  const trades=assignLots([first,second,sale],sale,[{trade:second,n:3}]);
  const facts={splits:[[day(3),2],[day(5),.5]]};
  const result=settle(trades,facts);
  assert.equal(result.shares,1.5);
  assert.ok(Math.abs(result.realized-87)<1e-8);
  assert.ok(Math.abs(result.cost*1.5-142)<1e-8);
  assert.equal(result.usesLots,true);
  assert.equal(result.lotProblem,false);
  assert.equal(first.lotId,undefined);
  const restored=readBackup(makeBackup({items:[{symbol:'S',type:'stock',trades}]}));
  assert.deepEqual(settle(restored.items[0].trades,facts),result);
  const rows=activity(restored.items,{'stock:S':facts});
  assert.ok(Math.abs(rows.find(r=>r.k==='sell').profit-87)<1e-8);
  assert.notEqual(compareLots(trades,facts.splits).realized,result.realized);
});

test('a specific lot cannot be double spent, removed or assigned to a prior sale',()=>{
  const a=buy(1,2,20),b=buy(1,3,30),s=sell(2,2,40);
  const assigned=assignLots([a,b,s],s,[{trade:b,n:2}]);
  assert.equal(assignLots([s,a,b],s,[{trade:a,n:2}]),null);
  assert.equal(assignLots([a,b,s],s,[{trade:a,n:1}]),null);
  assert.equal(assignLots([a,b,s],s,[{trade:a,n:1},{trade:a,n:1}]),null);
  const broken=[...assigned,{...s,d:day(3),lots:assigned[2].lots}];
  assert.equal(settle(broken).lotProblem,true);
  assert.equal(settle(broken).cost,null);
  assert.equal(readBackup(makeBackup({items:[{symbol:'S',type:'stock',trades:[a,assigned[2]]}]})),null);
});

test('cash history groups filled orders and transfers by day without compounding rounding errors', () => {
  const state = {flows:[{d:day(2),amount:10},{d:day(1),amount:50}],
    items:[stock(buy(2,1,.004),buy(3,1,.004),buy(4,1,null),sell(5,1,2))]};
  const r = reconcileCash(state,day(1),5,day(5));
  assert.deepEqual(r.history.map(h => [h.d,h.balance]), [[day(1),55],[day(2),65],[day(3),64.99],[day(4),null],[day(5),null]]);
  assert.equal(r.history.at(-2).net,null);
  assert.equal(reconcileCash(state,day(1),5,day(3)).balance,64.99);
  assert.equal(reconcileCash(state,day(5),0,day(5)).balance,2);
});

import {accountSeries} from '../js/math.js';
test('account value pairs closing shares and cash on each date including transfers and full exit', () => {
  const cashLedger = {start:day(1), opening:100}, flows=[{d:day(3),amount:10}];
  const item = stock(buy(2,1,20,1),sell(4,1,22,1));
  const state = {items:[item],flows,cashLedger};
  const hist = {[item.id]:{points:[[day(2),19],[day(4),22]]}};
  const facts = {[item.id]:{dividends:[[day(3),2]]}};
  assert.deepEqual(accountSeries(state,hist,{},facts,day(5)),[
    [day(1),100],[day(2),98],[day(3),108],[day(4),110],[day(5),110]
  ]);
  assert.deepEqual(accountSeries({...state,items:[]},{},{},{},day(4)),[[day(1),100],[day(3),110],[day(4),110]]);
  assert.equal(accountSeries({...state,cashLedger:null},hist,{},facts,day(5)),null);
  assert.equal(accountSeries({...state,items:[stock(buy(2,1,20))]},hist,{[item.id]:quote},{},day(10)),null);
});

import {readStatement, statementComparison, statementHeader} from '../js/statement.js';
test('statement check uses the shares, basis, split factors and cash on the statement date only', () => {
  const item=stock(buy(1,2,20,1),sell(4,1,20)), facts={[item.id]:{splits:[[day(2),2],[day(4),3]]}};
  const state={items:[item],cashLedger:{start:day(1),opening:100},flows:[]};
  const read = rows => readStatement(statementHeader+'\n'+rows);
  const rows = '2025-01-03,ABC,stock,4,41\n2025-01-03,USD,cash,59,';
  const check = rows => statementComparison(read(rows),state,facts);
  assert.equal(check(rows).matching.length,2);
  assert.deepEqual(check(rows.replace('4,41','4,45').replace('59','50')).differences.map(r=>r.issue),['Cost basis differs','Cash differs']);
  assert.deepEqual(check(rows.replace('ABC','ZZZ')).differences.map(r=>r.issue),['Missing in portfolio','Missing on statement']);
  assert.throws(()=>read(rows+'\n'+rows),/Combine/);
  assert.throws(()=>read(rows.replace('03,USD','04,USD')),/Check row/);
  assert.throws(()=>read(rows.replace('cash,59','cash,-1')),/Check row/);
});

import {exchange, originalFill} from '../js/currency.js';
test('dated foreign prices, income and fees convert once and keep the original statement amounts', () => {
  const a=exchange(buy(1,2,100,1),'EUR',1.2), b=exchange(sell(2,1,150,1),'EUR',1.1);
  const c=exchange({k:'dividend',d:day(2),n:5},'GBP',1.3);
  const item=stock(a,b,c);
  assert.equal(originalFill(item.trades[0]).p,100);
  assert.equal(item.sum.bought,241.2);
  assert.equal(item.sum.dividends,6.5);
  assert.ok(Math.abs(item.sum.realized-43.3)<1e-8);
  assert.equal(reconcileCash({items:[item],flows:[]},day(1),300,day(2)).balance,229.2);
  const data={app:'portfolio',v:7,items:[item]};
  assert.equal(readBackup(JSON.stringify(data)).items[0].trades[1].fx.rate,1.1);
  item.trades[1].fx.rate=3;
  assert.equal(readBackup(JSON.stringify(data)),null);
  assert.equal(exchange(buy(1,1,null),'EUR',1.25),null);
  assert.equal(exchange(buy(1,1,1),'JPY',0),null);
  assert.equal(exchange(buy(1,1,1),'XX',12),null);
});

import {transfer, validTransfer} from '../js/currency.js';
test('foreign transfers carry statement rates, signed USD cents and cannot override the backup value', () => {
  const t=transfer(day(1),111.1,-1,'CAD',.74);
  assert.equal(t.amount,-82.21);
  assert.equal(validTransfer(t),true);
  assert.equal(transfer(day(1),.1,1,'JPY',.0067),null);
  assert.equal(transfer(day(1),1,0),null);
  const file={app:'portfolio',v:7,items:[],settings:{flows:[t]}};
  assert.deepEqual(readBackup(JSON.stringify(file)).settings.flows,[t]);
  t.fx.rate=1;
  assert.equal(readBackup(JSON.stringify(file)),null);
});

import {validActions, actionFacts} from '../js/corporate.js';
test('a missing split from a statement adjusts shares only once and prevents use of a pre-split quote', () => {
  const split={kind:'split',d:day(2),ratio:2};
  const item={...stock(buy(1,3,100),sell(2,1,60)),actions:[split]};
  const read = () => readBackup(JSON.stringify({app:'portfolio',v:8,items:[item]}));
  const restored=read().items[0];
  assert.equal(restored.cost,50);
  assert.equal(restored.shares,5);
  assert.equal(restored.sum.realized,10);
  assert.equal(spending([restored]).gross,300);
  assert.equal(position(restored,{at:day(1),price:120}),null);
  assert.equal(position(restored,quote).value,5*quote.price);
  assert.equal(activity([restored],{}).filter(t=>t.k==='split' && t.manual).length,1);
  for (const d of [day(2),day(3)]) {
    const facts=actionFacts(item,{splits:[[d,2]]});
    assert.equal(settle(item.trades,facts).shares,5);
    assert.equal(facts.adjustedFrom!=null,d!==day(2));
  }
  const conflict=actionFacts(item,{splits:[[day(2),3]]});
  assert.equal(conflict.conflicting,true);
  assert.equal(settle(item.trades,conflict).shares,5);
  item.actions.push(split);
  assert.equal(validActions(item,day(5)),false);
  assert.equal(read(),null);
});

test('stock mergers preserve fill units, prior splits, historical symbols and cash without false proceeds', () => {
  const data={}, storage={getItem:k=>data[k] ?? null,setItem:(k,v)=>data[k]=v};
  const store=createStore(storage), id='stock:AAA';
  store.facts[id]={splits:[[day(2),2]]};
  const item=store.add('stock','AAA',{shares:10,cost:10,day:day(1)});
  assert.equal(item.shares,20);
  assert.equal(store.convert(item,'AAPL',day(3),1),null);
  assert.equal(store.convert(item,'BBB',day(1),.5),null);
  const next=store.convert(item,'BBB',day(3),.5);
  assert.equal(next.shares,10);
  assert.equal(next.cost,10);
  assert.equal(next.sum.sales,0);
  assert.equal(next.sum.splits.length,1);
  assert.equal(next.trades[0].n,10);
  assert.equal(spending([next]).gross,100);
  assert.equal(reconcileCash(store.state,day(1),500,day(3)).balance,400);
  assert.deepEqual(activity([next],{}).map(t=>[t.symbol,t.k]),[['BBB','conversion'],['AAA','split'],['AAA','buy']]);
  assert.equal(statementComparison(readStatement(statementHeader+'\n2025-01-02,AAA,stock,20,100'),store.state,{}).matching.length,1);
  assert.equal(createStore(storage).find(next.id).shares,10);
  const restored=readBackup(makeBackup(store.state)).items.find(i=>i.id===next.id);
  assert.equal(restored.cost,10);
  const rename=store.convert(next,'CCC',day(4),1);
  assert.equal(rename.shares,10);
  assert.equal(store.convert(rename,null,null,null,true).symbol,'BBB');
  assert.equal(store.convert(store.find('stock:BBB'),null,null,null,true).shares,20);
});

import {gainTax} from '../js/reports.js';
test('tax scenarios offset opposite-term losses before applying supplied rates',()=>{
  assert.equal(gainTax(100,-50,30,15).estimate,15);
  assert.equal(gainTax(-50,100,30,15).estimate,7.5);
  assert.equal(gainTax(-100,10,30,15).estimate,0);
  assert.equal(gainTax(100,100,30,15).estimate,45);
  assert.equal(gainTax(1,1,NaN,0),null);
});

test('portfolio weight targets survive backup restore and reject malformed allocations',()=>{
  const data={app:'portfolio',v:9,items:[{...stock(buy(1,1,10)),targetBps:4050}]};
  assert.equal(readBackup(JSON.stringify(data)).items[0].targetBps,4050);
  data.items[0].targetBps=10001;
  assert.equal(readBackup(JSON.stringify(data)),null);
});

import {blendPrices} from '../js/reports.js';
test('custom benchmark holds shares across shared closes and fails closed on missing components',()=>{
  const items=[{id:'a',benchmarkBps:6000},{id:'b',benchmarkBps:4000},{id:'c'}];
  const history={a:{points:[[1,20],[2,10],[3,20],[4,40]]},b:{points:[[2,100],[4,50]]}};
  assert.deepEqual(blendPrices(items,history),[[2,100],[4,260]]);
  assert.deepEqual(blendPrices(items,{a:history.a}),[]);
  assert.deepEqual(blendPrices(items.slice(1),history),[]);
});

test('downside risk treats positive and flat weeks as zero, and ties are not wins',()=>{
  const rows=Array.from({length:14},(_,i)=>({date:day(3+7*i),index:i===0?100:i===1?90:99}));
  const r=benchmarkRisk(rows,rows.map(x=>[x.date,1]),day(110));
  assert.ok(Math.abs(r.downside-.20)<1e-12);
  assert.ok(Math.abs(r.worst+.10)<1e-12);
  assert.equal(r.winRate,1/13);
});

import {fundExposure} from '../js/statement.js';
test('ETF exposure counts direct and indirect holdings once and leaves missing weights unassigned',()=>{
  const held=[{symbol:'X',value:200},{symbol:'Y',value:100},{symbol:'A',value:50}];
  const text='fund,symbol,weight_percent\nX,A,50\nY,A,10\nY,B,90';
  const {list,total,remainder}=fundExposure(text,held);
  assert.equal(total,350);
  assert.equal(remainder,100);
  assert.deepEqual(list[0],{symbol:'A',value:160,sources:['X','Y','Direct']});
  assert.equal(list[1].value,90);
  for (const bad of ['X,A,20','Z,A,30','Y,C,1','X,X,1','X,C,-1']) assert.throws(()=>fundExposure(text+'\n'+bad,held));
});

test('dashboard layout travels with the portfolio but device privacy stays local',()=>{
  const layout={holdingsFirst:true,hideIndexCard:true,compact:true,hideSpy:true,chartFirst:true,landing:'news'};
  const file=makeBackup({items:[],...layout,cover:false,autoHide:false,key:'private'});
  assert.deepEqual(readBackup(file).settings,layout);
  assert.equal(readBackup(file.replace('"news"','"invalid"')),null);
  assert.equal(readBackup(file.replace('"hideSpy": true','"hideSpy": 1')),null);
});

import {spinOffPreview} from '../js/corporate.js';
test('spin-off preview conserves basis per lot at eligibility, ignoring later sales and splits',()=>{
  const item={trades:[buy(1,2,100,2),buy(3,3,10,0),{k:'sell',d:day(6),n:3,p:40}]};
  const facts={splits:[[day(2),2],[day(7),5]]};
  const r=spinOffPreview(item,facts,day(4),.25,20);
  assert.equal(r.basis,232);
  assert.deepEqual(r.lots.map(l=>l.shares),[1,.75]);
  assert.deepEqual(r.lots.map(l=>l.parent+l.child),[202,30]);
  assert.equal(spinOffPreview(item,facts,day(4),1,101),null);
  assert.equal(spinOffPreview(item,facts,day(4),0,25),null);
});

import {mergerPreview} from '../js/corporate.js';
test('mixed offers value fractional shares and cash on eligible units only',()=>{
  const item={trades:[buy(1,5,10,1),buy(6,8,10,0)]}, facts={splits:[[day(2),2]]};
  assert.deepEqual(mergerPreview(item,facts,day(3),.25,4,30),
    {shares:10,received:2.5,payment:40,value:115,basis:51});
  assert.equal(mergerPreview(item,facts,day(3),.25,4,Infinity),null);
  assert.equal(mergerPreview(item,facts,day(3),.25,-4,30),null);
});

import {annualSales} from '../js/reports.js';
test('annual sale detail preserves historical share quantities across later splits and renames',()=>{
  const item={id:'stock:NEW',type:'stock',symbol:'NEW',trades:[buy(1,2,100,2),{d:day(2),k:'sell',n:1,p:120,fee:1}],
    conversions:[{from:'OLD',ratio:2,d:day(3),priorSplits:[]}]};
  const r=annualSales([item],{[item.id]:{splits:[[day(4),3]]}},2025);
  assert.equal(r.rows[0].saleUnits,1);
  assert.equal(r.rows[0].symbol,'OLD');
  assert.equal(r.rows[0].basis,101);
  assert.equal(r.rows[0].proceeds,119);
  assert.ok(Math.abs(r.short-18)<1e-9);
  assert.deepEqual(annualSales([{...item,trades:item.trades.slice(1)}],{},2025),{missing:['NEW']});
});

import {salesCSV} from '../js/reports.js';
test('annual export includes only sale fields and rejects spreadsheet formulas',()=>{
  const sale={symbol:'ABC',type:'stock',bought:day(1),sold:day(2),saleUnits:.25,
    proceeds:35.33,basis:38,profit:35.33-38,long:false,note:'private'};
  assert.equal(salesCSV([sale]).split('\r\n')[1],'ABC,stock,2025-01-01,2025-01-02,0.25,35.33,38,-2.67,short');
  assert.throws(()=>salesCSV([{...sale,symbol:'=2+2'}]));
});

test('reused tickers cannot erase earlier statement positions or silently overwrite duplicate histories',()=>{
  const former={...stock(buy(1,2,50)),conversions:[{from:'OLD',d:day(3),ratio:1,priorSplits:[]}]};
  const later={...stock(buy(4,1,20)),symbol:'OLD',id:'stock:OLD'};
  const check=(ticker,items)=>statementComparison(readStatement(statementHeader+'\n2025-01-02,'+ticker+',stock,2,100'),{items},{});
  assert.equal(check('OLD',[former,later]).matching.length,1);
  assert.equal(check('OTHER',[former,later]).differences[1].symbol,'OLD');
  const duplicate={...later,trades:[buy(1,2,50)]};
  assert.match(check('OLD',[former,duplicate]).differences[0].issue,/Multiple records/);
});

import {accountReturns} from '../js/reports.js';
test('account returns neutralize deposits and withdrawals but include cash and actual income',()=>{
  const values=accountReturns([[1,100],[2,220],[3,170],[4,171]],[
    {d:1,amount:100},{d:2,amount:100},{d:3,amount:-50}]);
  assert.equal(values[1].r,.1);
  assert.equal(values[2].r,0);
  assert.equal(values.at(-1).gain,21);
  assert.equal(values[0].flow,-100);
  assert.deepEqual(accountReturns([[1,100],[3,120]],[{d:2,amount:20}]),[]);
  assert.deepEqual(accountReturns([[1,0],[3,120]],[]),[]);
  assert.equal(accountReturns([[1,100],[2,0],[3,200]],[{d:2,amount:-100},{d:3,amount:200}]).at(-1).index,1);
});

import {fractionalSettlement} from '../js/corporate.js';
test('cash in lieu depends on broker pooling and preserves mixed-offer lot details',()=>{
  const item={trades:[buy(1,3,10,1),buy(2,3,20,2)]};
  const r=mergerPreview(item,{},day(3),.25,4,30,true);
  assert.deepEqual(r.lots.map(l=>[l.shares,l.payment,l.basis]),[[.75,12,31],[.75,12,62]]);
  const units=r.lots.map(l=>l.shares);
  assert.deepEqual(fractionalSettlement(units,20,true),{whole:1,fraction:.5,payment:10});
  assert.deepEqual(fractionalSettlement(units,20,false),{whole:0,fraction:1.5,payment:30});
  assert.equal(fractionalSettlement(units,-1,true),null);
});

test('wash review sees retained purchases and next-year reinvestments through day 30 only',()=>{
  const sold=Date.UTC(2025,11,20), D=86400000;
  const check=(n,delay,type='stock')=>annualSales([{type,symbol:'ABC',trades:[
    {d:sold-30*D,k:'buy',p:100,n},{d:sold,k:'sell',n:1,p:80},
    {d:sold+delay*D,k:'buy',n:.2,p:75,drip:true}]}],{},2025).rows[0];
  assert.equal(check(2,30).prior,true);
  assert.equal(check(1,30).prior,false);
  assert.equal(check(1,30).repurchased,sold+30*D);
  assert.equal(check(1,31).repurchased,undefined);
  assert.equal(check(1,0).repurchased,sold);
  assert.equal(check(1,1,'crypto').reviewUntil,undefined);
});

test('fund overlap compares common weights regardless of position size',()=>{
  const text='fund,symbol,weight_percent\nX,A,20\nX,B,30\nY,A,40\nY,B,5';
  const r=fundExposure(text,[{symbol:'X',value:5000},{symbol:'Y',value:100}]);
  assert.deepEqual(r.pairs,[{left:'X',right:'Y',weight:25,shared:2}]);
});

import {goalScenarios} from '../js/reports.js';
test('goal scenarios solve for full monthly deposits, rounded up and bounded at zero',()=>{
  const [low,base,high]=goalScenarios(1000,100,0,12,2201);
  assert.equal(base.needed,100.09);
  assert.equal(base.value,2200);
  assert.ok(low.needed>base.needed && high.needed<base.needed);
  assert.equal(goalScenarios(2000,0,5,12,1500)[0].needed,0);
});

import {dividendReview} from '../js/trades.js';
test('dividend reconciliation flags ambiguous amounts without posting estimated income',()=>{
  const item={trades:[buy(1,10,20,0),{d:day(15),k:'dividend',n:5}]};
  const f={dividends:[[day(5),.5]]};
  assert.equal(dividendReview(item,f)[0].estimate.d,day(5));
  f.dividends.push([day(10),.5]);
  assert.equal(dividendReview(item,f)[0].ambiguous,true);
  assert.equal(item.trades.length,2);
  assert.equal(dividendReview(item)[0],undefined);
});

import {buysOnly} from '../js/reports.js';
test('buy-only allocation preserves reserve and conserves available pennies',()=>{
  const positions=[{price:90,shares:1,weight:3000},{price:1,shares:1,weight:3000},{price:1,shares:1,weight:3000}];
  const rows=rebalance(positions,10,10.01);
  const proposal=buysOnly(rows,10,10.01);
  assert.deepEqual(proposal.map(r=>r.delta),[0,4.41,4.4,-8.81]);
  assert.equal(proposal.at(-1).target,11.2);
  assert.equal(buysOnly(rows,0,0)[0].target,90);
});
