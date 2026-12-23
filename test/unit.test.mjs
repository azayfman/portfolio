import test from 'node:test';
import assert from 'node:assert/strict';
import {createStore, cleanSymbol, cleanAmount} from '../js/store.js';
import {createSync} from '../js/sync.js';
import {getQuote, QuoteError} from '../js/providers.js';
import {totals, change, percent, price} from '../js/math.js';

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
  const item = a.add('stock', 'AAPL', 2, 100);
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
