import test from 'node:test';
import assert from 'node:assert/strict';
import {createStore, cleanSymbol, cleanAmount, makeBackup, readBackup} from '../js/store.js';
import {createSync} from '../js/sync.js';
import {createBackfill} from '../js/backfill.js';
import {getQuote, getHistory, matchCoins, QuoteError} from '../js/providers.js';
import {totals, change, percent, price, series, holdingsSeries, sorted} from '../js/math.js';

function memory(start = {}) {
  const data = {...start};
  return {data, getItem: k => data[k] ?? null, setItem: (k, v) => { data[k] = v; }};
}
function rig(t, {items, key = 'k', answer}) {
  t.mock.timers.enable({apis: ['setTimeout']});
  const tick = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
  const net = {online: true, calls: []}, store = createStore(memory());
  store.set({key, items: items.map(([type, symbol]) => ({id: `${type}:${symbol}`, type, symbol, shares: null, cost: null}))});
  const sync = createSync({store, isOnline: () => net.online, isVisible: () => true, onChange() {}, now: () => 1000,
    getQuote: async (item, options) => { net.calls.push(item.symbol); return answer(item, options); }});
  return {net, store, sync, tick};
}

test('symbols and amounts are cleaned', () => {
  assert.equal(cleanSymbol('stock', ' $brk.b '), 'BRK.B');
  assert.equal(cleanSymbol('crypto', 'btc-usd'), 'BTC');
  assert.equal(cleanSymbol('stock', '<img>'), null);
  assert.equal(cleanAmount('$1,234.5'), 1234.5);
  assert.equal(cleanAmount(''), null);
  assert.equal(cleanAmount('lots'), undefined);
  assert.equal(cleanAmount('-3'), undefined);
});

test('state and prices survive a restart', () => {
  const disk = memory(), a = createStore(disk);
  const item = a.add('stock', 'AAPL', {shares: 2, cost: 100, name: 'Apple'});
  a.saveQuote(item.id, {price: 150});
  const b = createStore(disk);
  assert.deepEqual(b.find('stock:AAPL'), item);
  assert.equal(b.quotes['stock:AAPL'].price, 150);
  b.remove(item.id);
  assert.equal(createStore(disk).quotes['stock:AAPL'], undefined);
});

test('unreadable data is set aside, not lost', () => {
  const disk = memory({'pf:state': '{broken'}), s = createStore(disk);
  s.set({tab: 'settings'});
  assert.equal(disk.data['pf:state:unreadable'], '{broken');
});

test('totals leave out what they cannot know', () => {
  const items = [{id: 'a', type: 'stock', shares: 2, cost: 100}, {id: 'b', type: 'stock', shares: 1, cost: null}, {id: 'c', type: 'stock', shares: 5, cost: 1}, {id: 'd', type: 'stock', shares: null, cost: null}];
  const t = totals(items, {a: {price: 150, prev: 140}, b: {price: 10, prev: 20}, d: {price: 999, prev: 1}});
  assert.deepEqual([t.value, t.day, t.dayBase, t.gain, t.paid, t.held, t.unpriced, t.uncosted], [310, 10, 300, 100, 200, 3, 1, 1]);
});

test('numbers read correctly', () => {
  assert.equal(change(-12.3), '\u2212$12.30');
  assert.equal(change(-0.001), '$0.00');
  assert.equal(percent(5, 200), '+2.50%');
  assert.equal(price(0.012345), '$0.012345');
});

test('a failed refresh keeps the last prices and retries', async t => {
  let down = false;
  const {net, store, sync, tick} = rig(t, {items: [['crypto', 'BTC']], answer: () => { if (down) throw new QuoteError('network'); return {price: 5}; }});
  await sync.refresh();
  assert.equal(sync.status, 'live');
  down = true;
  await sync.refresh();
  assert.equal(sync.status, 'unreachable');
  assert.equal(store.quotes['crypto:BTC'].price, 5);
  down = false;
  t.mock.timers.tick(1000);
  await tick();
  assert.equal(net.calls.length, 3);
  assert.equal(sync.status, 'live');
});

test('offline makes no requests, and reconnecting refreshes at once', async t => {
  const {net, store, sync} = rig(t, {items: [['crypto', 'BTC']], answer: () => ({price: 7})});
  net.online = false;
  await sync.refresh();
  assert.equal(sync.status, 'offline');
  assert.equal(net.calls.length, 0);
  net.online = true;
  await sync.wake();
  assert.equal(store.quotes['crypto:BTC'].price, 7);
});

test('a request stuck from before the drop does not block or overwrite the new one', async t => {
  const waiting = [];
  const {store, sync, tick} = rig(t, {items: [['crypto', 'BTC']], answer: () => new Promise(r => waiting.push(r))});
  sync.refresh();
  sync.offline();
  const second = sync.wake();
  waiting[1]({price: 2});
  await second;
  waiting[0]({price: 1});
  await tick();
  assert.equal(store.quotes['crypto:BTC'].price, 2);
  assert.equal(sync.status, 'live');
});

test('one bad symbol or a refused key does not stop the rest or claim an update', async t => {
  const {store, sync} = rig(t, {items: [['stock', 'NOPE'], ['crypto', 'BTC']], answer: i => { if (i.type === 'stock') throw new QuoteError('key'); return {price: 3}; }});
  await sync.refresh();
  assert.equal(sync.problems['stock:NOPE'], 'key');
  assert.equal(store.quotes['crypto:BTC'].price, 3);
  store.set({syncedAt: null, items: store.state.items.filter(i => i.type === 'stock')});
  await sync.refresh();
  assert.equal(store.state.syncedAt, null);
});

test('stocks wait for a key while crypto goes ahead', async t => {
  const {net, sync} = rig(t, {key: '', items: [['stock', 'SPY'], ['crypto', 'ETH']], answer: () => ({price: 1})});
  await sync.refresh();
  assert.deepEqual(net.calls, ['ETH']);
  assert.equal(sync.problems['stock:SPY'], 'key');
});

test('provider answers become quotes or named problems', async t => {
  let reply;
  t.mock.method(globalThis, 'fetch', async () => { if (!reply) throw new TypeError('offline'); return new Response(JSON.stringify(reply[1]), {status: reply[0]}); });
  const stock = {type: 'stock', symbol: 'SPY'}, coin = {type: 'crypto', symbol: 'BTC'}, fails = kind => e => e.kind === kind;
  reply = [200, {c: 10, pc: 9, o: 9.5, h: 11, l: 9, t: 5}];
  assert.deepEqual(await getQuote(stock, {key: 'k'}), {price: 10, prev: 9, open: 9.5, high: 11, low: 9, at: 5000});
  reply = [200, {c: 0, d: null, pc: 0, t: 0}];
  await assert.rejects(getQuote(stock, {key: 'k'}), fails('unknown'));
  reply = [200, {last: '47000.5', open: '46000', high: '1', low: '2'}];
  assert.equal((await getQuote(coin, {})).price, 47000.5);
  for (const [status, kind] of [[401, 'key'], [404, 'unknown'], [429, 'limit'], [500, 'network']]) {
    reply = [status, {}];
    await assert.rejects(getQuote(coin, {}), fails(kind));
  }
  reply = null;
  await assert.rejects(getQuote(coin, {}), fails('network'));
});

const D = 86_400_000;
test('backups round trip without keys, and other files are refused', () => {
  const s = createStore(memory());
  s.set({key: 'SECRET', chartKey: 'SECRET'});
  s.add('stock', 'AAPL', {shares: 2, cost: 100, name: 'Apple'});
  const text = makeBackup(s.state.items);
  assert.ok(!text.includes('SECRET'));
  assert.deepEqual(readBackup(text), s.state.items);
  for (const bad of ['nope', '{}', '[]', '{"app":"portfolio","v":99,"items":[]}', '{"app":"portfolio","v":1}']) assert.equal(readBackup(bad), null);
  assert.deepEqual(readBackup('{"app":"portfolio","v":1,"items":[{"symbol":"<b>"},{"symbol":"x","shares":"-1","name":{}}]}'), [{id: 'stock:X', type: 'stock', symbol: 'X', name: null, shares: null, cost: null}]);
});

test('the latest price replaces today and extends the line', () => {
  const coin = {type: 'crypto'}, h = {points: [[0, 1], [D, 2]]};
  assert.deepEqual(series(coin, h, {price: 9, at: D + 5}), [[0, 1], [D, 9]]);
  assert.deepEqual(series(coin, h, {price: 9, at: 3 * D}), [[0, 1], [D, 2], [3 * D, 9]]);
  assert.equal(series(coin, undefined, {price: 9, at: 0}), null);
  // 1 am UTC is still the previous trading day in New York
  const day = Date.UTC(2026, 11, 22);
  assert.deepEqual(series({type: 'stock'}, {points: [[day - D, 1], [day, 2]]}, {price: 3, at: day + 25 * 3_600_000}).at(-1), [day, 3]);
});

test('past value carries closed days forward and starts when every holding has a price', () => {
  const items = [{id: 'a', type: 'stock', shares: 2}, {id: 'b', type: 'crypto', shares: 1}, {id: 'c', type: 'stock', shares: null}];
  const history = {a: {points: [[D, 10], [3 * D, 20]]}, b: {points: [[0, 1], [D, 1], [2 * D, 2], [3 * D, 3]]}};
  assert.deepEqual(holdingsSeries(items, history, {}), [[D, 21], [2 * D, 22], [3 * D, 43]]);
  assert.equal(holdingsSeries(items, {a: history.a}, {}), null);
});

test('sorting and coin search', () => {
  const items = [{id: 'b', symbol: 'B'}, {id: 'a', symbol: 'A'}, {id: 'c', symbol: 'C'}], q = {b: {price: 11, prev: 10}, a: {price: 5, prev: 10}};
  assert.equal(sorted(items, q, 'move').map(i => i.id).join(''), 'abc');
  assert.equal(sorted(items, q, 'name').map(i => i.id).join(''), 'abc');
  assert.equal(sorted(items, q, 'added').map(i => i.id).join(''), 'bac');
  assert.equal(matchCoins([{symbol: 'LAYER', name: 'Solayer'}, {symbol: 'SOL', name: 'Solana'}], 'sol')[0].symbol, 'SOL');
});

test('past prices are collected once a day, within the free limit', async () => {
  let time = 1e12, asked = [];
  const store = createStore(memory()), item = (type, n) => ({id: `${type}:${n}`, type, symbol: n, shares: null, cost: null});
  store.set({chartKey: 'k', items: [...'ABCDEFGHI'].map(n => item('stock', n)).concat(item('crypto', 'BTC'))});
  const fill = createBackfill({store, onChange() {}, now: () => time, getHistory: async i => { asked.push(i.symbol); if (i.symbol === 'B') throw new QuoteError('unknown'); return [[0, 1]]; }});
  await fill.run();
  assert.equal(asked.join(' '), 'BTC A B C D E F G');
  await fill.run();
  assert.equal(asked.length, 8, 'a second refresh in the same minute asks for nothing');
  time += 60_000;
  store.set({items: [...store.state.items, item('stock', 'J')]});
  await fill.run();
  assert.equal(asked.slice(8).join(' '), 'H I J');
  store.add('stock', 'K');
  await fill.run();
  assert.equal(asked.at(-1), 'K', 'a new stock is asked for at once while there is allowance left');
  time += 60_000;
  await fill.run();
  assert.equal(asked.length, 12);
  time += 25 * 3_600_000;
  await fill.run();
  assert.ok(asked.length > 12);
});

test('history answers', async t => {
  let body;
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify(body)));
  const stock = {type: 'stock', symbol: 'SPY'}, options = {chartKey: 'k'};
  body = {values: [{datetime: '2026-01-03', close: '2'}, {datetime: '2026-01-02', close: '1'}]};
  assert.deepEqual(await getHistory(stock, options), [[Date.UTC(2026, 0, 2), 1], [Date.UTC(2026, 0, 3), 2]]);
  for (const [code, kind] of [[401, 'key'], [429, 'limit'], [404, 'unknown'], [500, 'network']]) {
    body = {status: 'error', code};
    await assert.rejects(getHistory(stock, options), e => e.kind === kind);
  }
});
