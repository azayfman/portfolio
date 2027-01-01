import {aggregate, readBars, withHistory} from '../js/bars.js';
import {companyIndex, coverage, phase, WEEK} from '../js/events.js';
import test from 'node:test';
import {matches, readScan} from '../js/signals.js';
import assert from 'node:assert/strict';
import {settle, spending, looksSplit, sameMoney, activity, activityTotals, activityCSV} from '../js/trades.js';
import {createStore, cleanSymbol, cleanAmount, makeBackup, readBackup} from '../js/store.js';
import {createSync} from '../js/sync.js';
import {readFileSync} from 'node:fs';
import {estimate, outlook, verdict, trust, noteEstimate, review} from '../js/outlook.js';
import {feedURL, cleanNews, mentions, headlines, createNews, OUTLETS, outletOf, outletOn, bundle, isPaid} from '../js/news.js';
import {parseFeed, merge, SOURCES} from '../tools/publish_news.mjs';
import {pack, unpack, readDaily, join, dailyURL, thin} from '../js/daily.js';
import {createBackfill} from '../js/backfill.js';
import {getQuote, getHistory, matchCoins, QuoteError} from '../js/providers.js';
import {isOpen, lastClosed, closeOf, tradingDay} from '../js/market.js';
import {totals, gainSeries, gainText, change, percent, price, series, holdingsSeries, sorted, slices, bumps, alongside} from '../js/math.js';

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

test('privacy keeps existing saves masked and remembers each visibility choice', () => {
  const disk = memory({'pf:state': JSON.stringify({v: 3, items: [], hidden: true})});
  const store = createStore(disk);
  assert.equal(store.state.hidden, 'all');
  for (const hidden of ['dollars', false, 'all']) {
    store.set({hidden});
    assert.equal(createStore(disk).state.hidden, hidden);
  }
  assert.equal(gainText(15, 100, 'all'), '$••••');
  assert.equal(gainText(15, 100, 'dollars'), '+15.00%');
  assert.equal(gainText(15, 0, 'dollars'), '$••••');
  assert.equal(gainText(15, 100, false), '+$15.00 (+15.00%)');
});

test('state and prices survive a restart', () => {
  const disk = memory(), a = createStore(disk);
  const item = a.add('stock', 'AAPL', {shares: 2, cost: 100, name: 'Apple'});
  a.saveQuote(item.id, {price: 150});
  const b = createStore(disk);
  assert.deepEqual(b.find('stock:AAPL'), item);
  assert.equal(b.quotes['stock:AAPL'].price, 150);
  b.takeOut(item.id);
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
  assert.equal(change(44.775), '+$44.78');
  assert.equal(change(-44.775), '\u2212$44.78');
  assert.equal(change(-0.000001,true), '\u2212$0.000001');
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
  s.add('stock', 'MCD', {shares: 2, cost: 100, name: 'McDonalds'});
  s.edit('stock:MCD', {note: 'Fries', group: 'Food', above: 150});
  s.set({cash: 50, theme: 'dark', outlets: {hn: false}});
  const text = makeBackup(s.state);
  assert.ok(!text.includes('SECRET'));
  assert.deepEqual(readBackup(text).items, s.state.items);
  const {cash, theme, outlets} = readBackup(text).settings;
  assert.deepEqual({cash, theme, outlets}, {cash: 50, theme: 'dark', outlets: {hn: false}});
  // Version 1 to 3 backups held one amount per holding.
  const [old] = readBackup('{"app":"portfolio","v":3,"saved":"2026-05-06T12:00:00Z","items":[{"symbol":"x","shares":4,"cost":5}]}').items;
  assert.deepEqual([old.shares, old.cost, old.trades], [4, 5, [{k: 'buy', d: Date.UTC(2026, 4, 6), n: 4, p: 5, open: true}]]);
  for (const bad of ['nope', '{}', '[]', '{"app":"portfolio","v":99,"items":[]}', '{"app":"portfolio","v":1}']) assert.equal(readBackup(bad), null);
  const odd = readBackup('{"app":"portfolio","v":1,"items":[{"symbol":"<b>"},{"symbol":"x","shares":"-1","name":{},"above":"y","trades":[{"k":"steal","n":1}]}]}');
  assert.equal(odd, null, 'reject a damaged file instead of silently dropping invalid rows');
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

test('past value carries closed days forward and starts when most of the value has a price', () => {
  const items = [{id: 'a', type: 'stock', shares: 2}, {id: 'b', type: 'crypto', shares: 1}, {id: 'c', type: 'stock', shares: null}];
  const history = {a: {points: [[D, 10], [3 * D, 20]]}, b: {points: [[0, 1], [D, 1], [2 * D, 2], [3 * D, 3]]}};
  assert.deepEqual([...holdingsSeries(items, history, {})], [[D, 21], [2 * D, 22], [3 * D, 43]]);
  assert.equal(holdingsSeries(items, {}, {}), null);
});

test('sorting and coin search', () => {
  const items = [{id: 'b', symbol: 'B'}, {id: 'a', symbol: 'A'}, {id: 'c', symbol: 'C'}], q = {b: {price: 11, prev: 10}, a: {price: 5, prev: 10}};
  assert.equal(sorted(items, q, 'down').map(i => i.id).join(''), 'abc');
  assert.equal(sorted(items, q, 'up').map(i => i.id).join(''), 'bac', 'one with no price goes last either way');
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
  assert.equal(asked.join(' '), 'BTC SPY A B C D E F', 'the market is collected first, for the estimates');
  await fill.run();
  assert.equal(asked.length, 8, 'a second refresh in the same minute asks for nothing');
  time += 60_000;
  store.set({items: [...store.state.items, item('stock', 'J')]});
  await fill.run();
  assert.equal(asked.slice(8).join(' '), 'G H I J');
  store.add('stock', 'K');
  await fill.run();
  assert.equal(asked.at(-1), 'K', 'a new stock is asked for at once while there is allowance left');
  time += 60_000;
  await fill.run();
  assert.equal(asked.length, 13);
  time += 25 * 3_600_000;
  await fill.run();
  assert.ok(asked.length > 13);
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

test('the app estimates exactly what the trained model does', () => {
  for (const x of JSON.parse(readFileSync(new URL('outlook-examples.json', import.meta.url)))) {
    const got = estimate(x.kind, x.closes, x.market);
    assert.equal(got.horizons.length, x.answers.length);
    x.answers.forEach((want, i) => {
      const h = got.horizons[i], near = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-6, `${x.kind} ${h.days} ${what}: ${a} is not ${b}`);
      for (const k of ['up', 'fall10', 'fall20']) near(h[k], want[k], k);
      near(Math.log(1 + h.low), want.low, 'low');
      near(Math.log(1 + h.high), want.high, 'high');
    });
  }
});

test('estimates stay sensible at the edges', () => {
  const walk = (n, step) => Array.from({length: n}, (_, i) => [i * D, 100 * Math.exp(step * (i % 2 ? 1 : -1) + i / 1e4)]), stock = {type: 'stock', symbol: 'X'}, spy = walk(300, .005);
  assert.equal(outlook(stock, walk(50, .01), spy), null, 'too new');
  assert.equal(outlook(stock, null, spy), null);
  const calm = outlook(stock, walk(300, .004), spy), wild = outlook(stock, walk(300, .06), spy), young = outlook(stock, walk(100, .01), spy);
  calm.horizons.forEach((h, i) => {
    assert.ok(wild.horizons[i].fall10 > h.fall10 && wild.horizons[i].low < h.low);
    for (const o of [h, wild.horizons[i]]) assert.ok(o.up > .4 && o.up < .75 && o.fall20 <= o.fall10 && o.low < 0 && o.high > 0);
    assert.equal(young.horizons[i].up, h.usual);
  });
  assert.equal(calm.risk, 'low');
  assert.equal(wild.risk, 'high');
  assert.equal(outlook({type: 'stock', symbol: 'SPY'}, walk(300, .008), spy).kind, 'fund');
  assert.equal(outlook({type: 'stock', symbol: 'TQQQ'}, walk(300, .008), spy).kind, 'stock');
  assert.equal(outlook({type: 'crypto', symbol: 'BTC'}, walk(300, .03), walk(300, .03)).horizons.length, 1);
  assert.match(verdict(wild, wild.horizons[0], .5).text, /already 50% of your portfolio/);
  assert.ok(trust(wild, wild.horizons[0]).length > 4);
});

test('headlines match the right symbols', () => {
  const hit = (item, t, tags = []) => mentions(item)({t, tags});
  const apple = {symbol: 'AAPL', name: 'APPLE INC'}, now = {symbol: 'NOW', name: 'SERVICENOW INC'}, ford = {symbol: 'F', name: 'FORD MOTOR CO'};
  assert.ok(hit(apple, 'Apple unveils a phone') && hit(apple, 'Why AAPL fell') && hit(apple, 'Chips', ['AAPL']));
  assert.ok(!hit(apple, 'Pineapple prices jump') && !hit(apple, 'AAPLX fund closes'));
  assert.ok(!hit(now, 'What to buy NOW') && hit(now, 'ServiceNow beats') && hit(now, 'Software slips ($NOW)'));
  assert.ok(!hit(ford, 'Grade F for the economy') && hit(ford, 'Ford Motor recalls trucks') && hit(ford, 'Trucks (F) slide'));
  assert.ok(hit({symbol: 'SPY', name: 'S&P 500 ETF'}, 'S&P 500 closes higher') && hit({symbol: 'QQQ', name: 'Nasdaq-100 ETF'}, 'Nasdaq 100 slips'));
});

test('news address, cleaning and refresh', async t => {
  assert.equal(feedURL({hostname: 'me.github.io', pathname: '/stocks/'}), 'https://raw.githubusercontent.com/me/stocks/news-data/latest.json');
  assert.equal(feedURL({hostname: 'localhost', pathname: '/'}), 'news.json');
  assert.deepEqual(cleanNews([{t: 'A', u: 'javascript:alert(1)', at: 1}, {t: 'B', u: 'http://x', at: 1}, {t: '', u: 'https://x', at: 1}, null, {t: 'C', u: 'https://x', at: 1}]).map(n => n.t), ['C']);
  let time = 1e12, asked = [], down = false;
  t.mock.method(globalThis, 'fetch', async u => {
    asked.push(String(u));
    if (down) throw new TypeError('offline');
    return new Response(JSON.stringify(String(u).startsWith('news') ? {made: new Date(time).toISOString(), sources: ['a', 'b'], items: [{t: 'Hello', u: 'https://x/1', at: 5, k: 'news', s: 'BBC'}, {t: 'Gossip', u: 'https://x/9', at: 6, k: 'news', s: 'Some blog'}]}
      : [{headline: 'Hello!', url: 'https://x/2', source: 'Reuters', datetime: 9}, {headline: 'About SPY', url: 'https://x/3', source: 'Reuters', datetime: 1}]));
  });
  const store = createStore(memory()), news = createNews({store, url: 'news.json', onChange() {}, now: () => time});
  store.set({key: 'k', items: [{id: 'stock:SPY', type: 'stock', symbol: 'SPY', name: null, shares: null, cost: null}]});
  await news.run();
  assert.equal(asked.length, 2);
  assert.deepEqual(headlines(store).map(n => n.t), ['Hello!', 'About SPY'], 'the same headline twice shows once, and unchosen sources stay out');
  store.set({outlets: {other: true}});
  assert.ok(headlines(store).some(n => n.t === 'Gossip'));
  store.set({outlets: {}});
  await news.run();
  assert.equal(asked.length, 2, 'not again so soon');
  time += 11 * 60_000;
  down = true;
  await news.run();
  assert.ok(news.failed && headlines(store).length === 2, 'a failure keeps what was there');
});

test('feeds are read, tidied and merged', () => {
  const rss = `<rss><item><title><![CDATA[Fed &amp; markets <b>rise</b>]]></title><link>http://a.com/1?utm_source=x&amp;id=2</link><pubDate>Thu, 24 Dec 2026 00:39:29 GMT</pubDate></item>
    <item><title>Bad link</title><link>javascript:alert(1)</link><pubDate>Thu, 24 Dec 2026 00:39:29 GMT</pubDate></item></rss>`;
  const [a, b] = parseFeed(rss, 'BBC', 'news');
  assert.deepEqual([a.t, a.u, a.at], ['Fed & markets rise', 'https://a.com/1?id=2', Date.UTC(2026, 11, 24, 0, 39, 29)]);
  assert.equal(b.u, null);
  const [g] = parseFeed('<item><title>Oil slips - Reuters</title><link>https://g/1</link><source url="x">Reuters</source><pubDate>2026-12-24 00:36:58</pubDate></item>', 'Google News', 'news');
  assert.deepEqual([g.t, g.s, g.at], ['Oil slips', 'Reuters', Date.UTC(2026, 11, 24, 0, 36, 58)]);
  const [v] = parseFeed('<entry><title>Clip</title><link rel="alternate" href="https://y/1"/><published>2026-12-24T00:00:00+00:00</published></entry>', 'CNBC', 'video');
  assert.equal(v.u, 'https://y/1');
  const now = Date.UTC(2026, 11, 24, 1), batches = SOURCES.map(() => []);
  batches[0] = [{...a}, {...a, t: 'Old', at: 0}, b];
  batches[1] = [{...a, u: 'https://b.com'}];
  batches[2] = null;
  const out = merge(batches, [{...a, t: 'Kept from before', from: 2}, {...a, t: 'Replaced', from: 0}], now);
  assert.deepEqual(out.map(n => n.t).sort(), ['Fed & markets rise', 'Kept from before']);
});

test('a new install comes ready, and an untouched older one catches up', () => {
  const fresh = createStore(memory()).state;
  assert.equal(fresh.items.length, 21);
  assert.equal(new Set(fresh.items.map(i => i.id)).size, 21);
  assert.ok(fresh.items.every(i => i.name && cleanSymbol(i.type, i.symbol) === i.symbol && !i.shares));
  assert.deepEqual([fresh.key, fresh.chartKey], ['', ''], 'no key may ever ship with the app');
  const old = ['stock:SPY', 'stock:QQQ', 'crypto:BTC', 'crypto:ETH'].map(id => ({type: id.split(':')[0], symbol: id.split(':')[1]}));
  const from = state => createStore(memory({'pf:state': JSON.stringify({v: 1, key: 'mine', range: '1M', ...state})}));
  assert.deepEqual([from({items: old}).state.items.length, from({items: old}).state.key], [21, 'mine']);
  const owner = from({items: [{...old[0], shares: 3}, ...old.slice(1)]});
  assert.deepEqual([owner.state.items.length, owner.state.range, owner.state.items[0].shares], [4, '1M', 3], 'a list in use is left alone');
  owner.addStarters();
  assert.equal(owner.state.items.length, 22);
  assert.equal(owner.missingStarters(), 0);
  assert.equal(createStore(memory({'pf:state': JSON.stringify({v: 2, items: old})})).state.items.length, 4);
  const second = fresh.items.map(i => i.symbol === 'SPY' ? {type: 'stock', symbol: 'VTI'} : i);
  const at2 = items => createStore(memory({'pf:state': JSON.stringify({v: 2, items})})).state.items[0].symbol;
  assert.deepEqual([at2(second), at2([{...second[0], shares: 1}, ...second.slice(1)]), at2(second.slice(0, 5))], ['SPY', 'VTI', 'VTI']);
});

test('outlets are recognised by the names feeds use', () => {
  const names = {'Bloomberg.com': 'bloomberg', 'The Wall Street Journal': 'wsj', 'AP News': 'ap', 'Barron\u2019s': 'barrons', "Barron's": 'barrons', 'Yahoo! Finance Canada': 'yahoo', 'SEC': 'sec', 'Second Street News': 'other', 'Investing.com': 'investing', 'InvestorPlace': 'other', 'Reuters': 'reuters', 'New York Post': 'other', '': 'other'};
  for (const [name, id] of Object.entries(names)) assert.equal(outletOf(name), id, name);
  assert.ok(outletOn({}, 'reuters') && !outletOn({}, 'other') && !outletOn({reuters: false}, 'reuters'));
  for (const [name] of SOURCES) if (name !== 'Google News') assert.notEqual(outletOf(name), 'other', name);
  assert.equal(OUTLETS.filter(o => o.on).length, 21);
  const item = (symbol, name) => mentions({symbol, name});
  assert.ok(item('GOOGL', 'Alphabet')({t: 'Google wins appeal', tags: []}) && item('META', 'Meta Platforms')({t: 'Meta cuts jobs', tags: []}));
  assert.ok(!item('WELL', 'Welltower')({t: 'Stocks end the year WELL up', tags: []}));
});

test('only a refresh someone is waiting for shows progress', async () => {
  const store = createStore(memory()), seen = [];
  store.set({key: 'k'});
  const sync = createSync({store, isOnline: () => true, isVisible: () => true, onChange: () => seen.push(sync?.progress), getQuote: async () => ({price: 1, prev: 1, at: 1})});
  await sync.wake();
  assert.ok(seen.some(p => p > 0 && p < 1) && seen.filter(p => p !== null).every((p, i, a) => !i || p >= a[i - 1]));
  assert.equal(sync.progress, null);
  seen.length = 0;
  await sync.refresh();
  assert.ok(seen.length && seen.every(p => p === null));
  sync.offline();
});

test('amounts are read the way they were meant', () => {
  const read = Object.entries({'1,5': 1.5, '99,50': 99.5, '1,500': 1500, '0,125': .125, '1.234,56': 1234.56, '1,234.56': 1234.56, '12,345,678': 12345678, '1.125': 1.125, '$2 000': 2000, '1,2345': 1.2345});
  for (const [text, n] of read) assert.equal(cleanAmount(text, false), n, text);
  assert.equal(cleanAmount('1,500', true), 1.5);
  for (const bad of ['1,5,2', 'abc', '-1', '1.2.3', '12,34,567']) assert.equal(cleanAmount(bad, false), undefined, bad);
});

test('one new holding does not cut the portfolio chart short', () => {
  const D = 86_400_000, start = Date.UTC(2026, 0, 5), run = (n, from, p) => ({points: Array.from({length: n}, (_, i) => [start + (from + i) * D, p])});
  const items = ['OLD', 'NEW', 'BARE'].map(s => ({id: `stock:${s}`, type: 'stock', symbol: s, shares: 1})), quote = price => ({price, at: start + 200 * D});
  const sum = holdingsSeries(items, {'stock:OLD': run(200, 0, 10), 'stock:NEW': run(12, 188, 5)}, {'stock:OLD': quote(10), 'stock:NEW': quote(5), 'stock:BARE': quote(1)});
  assert.equal(sum[0][0], start);
  assert.ok(sum.every(p => p[1] === 16));
  assert.deepEqual(sum.flat, ['NEW', 'BARE']);
});

test('market hours, holidays and the last close', () => {
  const at = s => Date.parse(s), day = s => at(s + 'T00:00:00Z');
  assert.ok(isOpen(at('2026-12-23T14:30:00Z')) && !isOpen(at('2026-12-23T14:29:00Z')) && !isOpen(at('2026-12-23T21:00:00Z')));
  assert.ok(isOpen(at('2026-07-06T13:30:00Z')), 'summer time');
  const shut = ['2018-12-05', '2022-06-20', '2026-01-01', '2026-01-19', '2026-02-16', '2026-04-03', '2026-05-25', '2026-06-19', '2026-07-03', '2026-09-07', '2026-11-26', '2026-12-25', '2027-03-26', '2027-06-18', '2027-07-05', '2027-12-24'];
  for (const d of shut) assert.equal(tradingDay(day(d)), false, d);
  for (const d of ['2020-06-19', '2021-06-18', '2027-12-31', '2026-12-24', '2026-04-06']) assert.equal(tradingDay(day(d)), true, d);
  assert.equal(lastClosed(at('2026-12-27T15:00:00Z')), day('2026-12-24'));
  assert.equal(lastClosed(at('2026-12-23T21:30:00Z')), day('2026-12-23'));
  assert.deepEqual([closeOf(day('2026-12-23')), closeOf(day('2026-07-06'))], [at('2026-12-23T21:00:00Z'), at('2026-07-06T20:00:00Z')]);
});

test('something removed by mistake comes back as it was', () => {
  const store = createStore(memory()), id = store.state.items[3].id, order = store.state.items.map(i => i.id);
  store.saveQuote(id, {price: 5});
  store.saveHistory(id, [[1, 2], [3, 4]], 9);
  const undo = store.takeOut(id);
  assert.ok(!store.find(id) && !store.quotes[id]);
  undo();
  assert.deepEqual([store.state.items.map(i => i.id), store.quotes[id].price, store.history[id].points.length], [order, 5, 2]);
});

test('daily files give prices, history and facts without a key', async () => {
  const D = 86_400_000, day = Date.UTC(2026, 11, 21) / D, file = {n: 'Test Co', s: 'Energy', d: [day - 4, 1, 3], p: [10, 11, 12], q: [11, 13, 10], x: [[day - 3, 2]], v: [[day - 3, .5]], e: [day - 60], m: 1000, r: 2};
  const got = readDaily(file);
  assert.deepEqual(got.points, [[(day - 4) * D, 10], [(day - 3) * D, 11], [day * D, 12]]);
  assert.deepEqual(unpack(pack(got.points)), got.points);
  assert.deepEqual([got.quote.price, got.quote.prev, got.quote.at], [12, 11, Date.parse('2026-12-21T21:00:00Z')]);
  assert.deepEqual(join([[1, 1], [2, 2]], [[2, 9], [3, 3]]), [[1, 1], [2, 9], [3, 3]]);
  assert.match(dailyURL({hostname: 'me.github.io', pathname: '/portfolio/'}), /^https:\/\/raw\.githubusercontent\.com\/me\/portfolio\/market-data\/$/);

  const disk = memory(), store = createStore(disk), now = Date.parse('2026-12-23T12:00:00Z'), calls = [];
  store.replace([]);
  store.add('stock', 'TST', {});
  store.add('stock', 'NONE', {});
  let fail = false, revision = 'a';
  const daily = {latest: async () => { if (fail) throw new QuoteError('network'); return revision; }, symbols: async () => [['TST', 'Test Co']], stock: async s => { calls.push(s); if (s === 'NONE') throw new QuoteError('unknown'); return readDaily(file); }};
  let time = now;
  const fill = createBackfill({store, daily, onChange() {}, now: () => time, getHistory: async () => { throw new QuoteError('unknown'); }});
  await fill.run();
  assert.equal(store.quotes['stock:TST'].price, 12);
  assert.equal(store.nameOf(store.find('stock:TST')), 'Test Co');
  assert.ok(store.facts['stock:NONE'] && !store.quotes['stock:NONE']);
  assert.deepEqual(createStore(disk).history['stock:TST'].points, got.points, 'packed prices read back the same');
  await fill.run();
  assert.equal(calls.length, 3, 'nothing is fetched twice for the same revision'); // SPY is asked for as the market
  store.saveQuote('stock:TST', {price: 99, at: now});
  [time, revision] = [now + 4 * 3_600_000, 'b'];
  await fill.run();
  assert.equal(store.quotes['stock:TST'].price, 99, 'a newer live price is kept');
  [time, fail] = [time + 4 * 3_600_000, true];
  await fill.run();
  assert.ok(fill.unreachable && store.history['stock:TST'].points.length === 3 && store.quotes['stock:TST'].price === 99);
});

test('buys, sales, splits and dividends add up', () => {
  const day = n => Date.UTC(2026, 0, n), t = (k, d, n, p = null) => ({k, d: day(d), n, p});
  const plain = settle([t('buy', 1, 10, 100), t('buy', 2, 10, 200), t('sell', 3, 5, 250)]);
  assert.deepEqual([plain.shares, plain.cost, plain.realized, plain.short], [15, 150, 500, false]);
  // 2-for-1 on the 10th: the 10 shares bought before it are 20 now, at half the cost each.
  const split = settle([t('buy', 1, 10, 100), t('sell', 12, 4, 60)], {splits: [[day(10), 2]], dividends: [[day(5), .5], [day(20), 1]]});
  assert.deepEqual([split.shares, split.cost, split.realized], [16, 50, 40]);
  assert.equal(split.dividends, 20 * .5 + 16, 'dividends are per share of today, on what was held then');
  assert.equal(settle([t('buy', 1, 10, 1), {k: 'dividend', d: day(6), n: 7, p: null}], {dividends: [[day(5), .5]]}).dividends, 7, 'ones entered by hand replace the automatic ones');
  assert.equal(settle([t('buy', 5, 1, 1), t('sell', 6, 2, 1)]).short, true);
  assert.equal(settle([t('buy', 1, 1)]).cost, null);
  const again = settle([t('buy', 1, 2, 10), t('sell', 2, 2, 15), t('buy', 3, 1, 30)]);
  assert.deepEqual([again.shares, again.cost, again.realized], [1, 30, 10]);
  assert.equal(settle([]).shares, null);
});

test('a split that the daily files lack is noticed, and a crash is not', () => {
  const points = [[Date.UTC(2026, 0, 5), 400]], at = Date.UTC(2026, 0, 6, 18);
  assert.equal(looksSplit({price: 101, prev: 100, at}, points), '4-for-1');
  assert.equal(looksSplit({price: 4010, prev: 4000, at}, points), '1-for-10');
  assert.equal(looksSplit({price: 100, prev: 400, at}, points), null);
  assert.equal(looksSplit({price: 390, prev: 400, at}, points), null);
});

test('the same money in the market is only compared when every trade is dated and priced', () => {
  const market = [[0, 100], [10 * D, 200], [20 * D, 300]], buy = {k: 'buy', d: 0, n: 1, p: 100}, sell = {k: 'sell', d: 10 * D, n: 1, p: 100};
  assert.equal(sameMoney([[buy]], market).gain, 200);
  assert.equal(sameMoney([[buy, sell]], market).gain, 150, 'half was taken out at 200, and half grew to 150');
  assert.equal(sameMoney([[{...buy, open: true}]], market), null);
  assert.equal(sameMoney([[{...buy, p: null}]], market), null);
});

test('older prices are thinned and today keeps every day', () => {
  const long = Array.from({length: 4000}, (_, i) => [i * D, i]), thinned = thin(long);
  assert.ok(thinned.length < 760 && thinned.length > 600, String(thinned.length));
  assert.deepEqual(thinned.slice(-400), long.slice(-400));
  assert.deepEqual(thin(thinned), thinned);
});

test('a comparison line starts level and leaves out what reaches too short', () => {
  const mine = [[0, 50], [D, 60], [2 * D, 55]];
  assert.deepEqual(alongside(mine, [[0, 200], [D, 220], [2 * D, 180]]), [[0, 50], [D, 55], [2 * D, 45]]);
  assert.equal(alongside([[0, 1], [40 * D, 2]], [[30 * D, 1], [40 * D, 2]]), null);
});

test('slices and past swings of a portfolio', () => {
  const items = [{id: 'a', symbol: 'A', type: 'stock', shares: 3}, {id: 'b', symbol: 'B', type: 'stock', shares: 1}], q = {a: {price: 10}, b: {price: 10}};
  assert.deepEqual(slices(items, q, i => i.symbol, 10).map(s => [s.name, s.share]), [['A', .6], ['B', .2], ['Cash', .2]]);
  const walk = by => Array.from({length: 300}, (_, i) => [i * D, 100 * (1 + (i % 2 ? by : 0))]);
  const b = bumps(walk(.02), walk(.01));
  assert.ok(Math.abs(b.ratio - 2) < .02);
  assert.equal(bumps(walk(.02).slice(-50), walk(.01)), null);
});

test('past estimates are kept weekly and checked a month later', () => {
  const o = day => ({asOf: day * D, horizons: [{up: .6, fall10: .1, low: -.08, high: .1}]});
  let log = noteEstimate({}, 'a', o(10));
  assert.equal(noteEstimate(log, 'a', o(13)), null);
  log = noteEstimate(log, 'a', o(17));
  const r = review(log, {a: {points: Array.from({length: 45}, (_, i) => [i * D, i < 40 ? 100 : 105])}});
  assert.deepEqual([r.n, r.up, r.rose, r.fell, r.inside], [1, .6, 1, 0, 1]);
});

test('the same story from several outlets becomes one, led by a free one', () => {
  const n = (t, s, at) => ({t, s, k: 'news', at, u: t, tags: []});
  const out = bundle([n('Nvidia shares fall after new export rules on AI chips', 'Bloomberg', 3), n('Nvidia shares drop after US sets new export rules for AI chips', 'CNBC', 2), n('Oil rises as OPEC holds output', 'Reuters', 1)]);
  assert.deepEqual(out.map(x => [x.s, x.more.length]), [['CNBC', 1], ['Reuters', 0]]);
  assert.equal(isPaid(n('x', 'Bloomberg', 1)), true);
  assert.equal(isPaid({...n('x', 'Bloomberg', 1), k: 'video'}), false);
});

test('holdings from before trades existed carry over', () => {
  const s = createStore(memory({'pf:state': JSON.stringify({v: 3, key: 'k', sort: 'move', items: [{type: 'stock', symbol: 'MCD', shares: 3, cost: 100}, {type: 'crypto', symbol: 'BTC'}]})}));
  assert.deepEqual(s.state.items.map(i => [i.symbol, i.shares, i.cost, i.trades.length]), [['MCD', 3, 100, 1], ['BTC', null, null, 0]]);
  assert.deepEqual([s.state.key, s.state.sort], ['k', 'up']);
});

test('a late quote, broken file or missing daily entry cannot undo a newer price or split', () => {
  const disk = memory(), store = createStore(disk), id = 'stock:AAPL';
  const file = {d: [1, 1, 1], p: [9, 10, 11], x: [[2, 2]]};
  store.add('stock', 'AAPL', {shares: 5, day: D, cost: 20});
  assert.equal(store.state.items.filter(i => i.id === id).length, 1);
  store.saveDaily(id, readDaily(file), 'new', 4 * D);
  store.saveDaily(id, readDaily({d: [1, 1], p: [8, 9]}), 'old', 5 * D);
  assert.equal(store.saveQuote(id, {price: 100, at: D}), false);
  assert.equal(store.saveQuote(id, {price: NaN, at: 6 * D}), false);
  assert.throws(() => readDaily({...file, p: [9, 10, null]}));
  store.saveDaily(id, null, 'missing', 6 * D);
  store.takeOut(id)();
  const again = createStore(disk);
  assert.equal(again.quotes[id].price, 11);
  assert.equal(again.find(id).shares, 10);
  assert.equal(again.find(id).cost, 10);
});

test('an unrelated successful write does not clear an unsaved portfolio warning', () => {
  const disk = memory(), store = createStore(disk), write = disk.setItem;
  disk.setItem = (key, value) => { if (key === 'pf:state') throw new Error('full'); write(key, value); };
  store.set({cash: 500});
  store.saveQuote('stock:AAPL', {price: 25, at: D});
  assert.equal(store.saveFailed, true);
  disk.setItem = write;
  store.set({cash: 500});
  assert.equal(store.saveFailed, false);
  assert.equal(readBackup('{"app":"portfolio","v":3,"items":[],"settings":{"cash":"1,500.00"}}').settings.cash, 1500);
});

test('sales use all prior buys even for a filtered year, and estimates never duplicate manual dividends', () => {
  const jan = Date.UTC(2025, 0, 1);
  const item = {id: 'a', symbol: 'A', type: 'stock', note: 'private', trades: [
    {k: 'buy', n: 5, p: 20, d: jan - D}, {k: 'sell', n: 4, p: 12, d: jan + D},
  ]};
  const facts = {a: {splits: [[jan, 2]], dividends: [[jan, .5], [jan + 2 * D, 1]]}};
  const rows = activity([item], facts);
  assert.deepEqual(activityTotals(rows.filter(t => t.d >= jan)), {sell: 48, profit: 8, dividend: 11});
  assert.deepEqual(activityCSV(rows).split('\r\n').slice(1, 3), [
    '2025-01-03,A,stock,Dividend,,,6.00,,Estimated',
    '2025-01-02,A,stock,Sold,4,12,48.00,8.00,Entered']);
  assert.ok(!activityCSV(rows).includes('private'));
  item.trades.push({k: 'dividend', d: jan + 5 * D, n: 9, p: null});
  assert.equal(activityTotals(activity([item], facts)).dividend, 9);
  item.trades[0].p = null;
  assert.deepEqual(activityTotals(activity([item], facts)), {buy: null, sell: 48, profit: null, dividend: 9});
});

test('gain history follows trades, splits, weekends and dividends, including a full exit', () => {
  const a = {id: 'a', type: 'crypto', trades: [
    {k: 'buy', d: D, n: 5, p: 20}, {k: 'sell', d: 3 * D, n: 4, p: 12}, {k: 'sell', d: 5 * D, n: 6, p: 9},
  ]};
  const b = {id: 'b', type: 'crypto', trades: [{k: 'buy', d: 2 * D, n: 1, p: 10}]};
  const facts = {a: {splits: [[2 * D, 2]], dividends: [[3 * D, .5]]}};
  const history = {a: {points: [[D, 10], [2 * D, 11], [3 * D, 12], [5 * D, 9]]}, b: {points: [[2 * D, 10], [4 * D, 8]]}};
  const quotes = {b: {price: 16, at: 6 * D}};
  assert.deepEqual(gainSeries([a, b], history, quotes, facts), [[D, 0], [2 * D, 10], [3 * D, 25], [4 * D, 23], [5 * D, 5], [6 * D, 13]]);
  assert.equal(gainSeries([a, b], history, {}, facts), null);
  b.trades[0].open = true;
  assert.equal(gainSeries([a, b], history, quotes, facts), null);
});

test('zero basis, closed losses and incomplete gains are distinct', () => {
  const store = createStore(memory());
  store.replace([]);
  const {id} = store.add('stock', 'ABC', {shares: 1, cost: 0});
  assert.equal(totals(store.state.items, {}, 50).totalGain, null);
  const t = totals(store.state.items, {[id]: {price: 15}});
  assert.equal(t.totalGain, 15);
  assert.equal(gainText(t.gain, t.paid, false), '+$15.00');
  assert.equal(gainText(t.gain, t.paid, true), '$••••');
  const sale = p => store.edit(id, {trades: [{k: 'buy', n: 1, p: 10, d: D}, {k: 'sell', n: 1, p, d: 2 * D}]});
  sale(0);
  assert.equal(totals(store.state.items, {}).totalGain, -10);
  sale(null);
  assert.equal(totals(store.state.items, {}).totalGain, null);
  assert.equal(sameMoney([[{k: 'buy', n: 1, p: 10, d: 3 * D}]], [[D, 10], [2 * D, 11]]), null);
});

const snapshot = () => ({
  version: 1, days: Array.from({length: 22}, (_, i) => 20000 + i), spy: [...Array(21).fill(100), 101],
  stocks: [
    {symbol: 'ABC', name: 'Sample Motors', sector: 'Industrials', closes: [...Array(21).fill(100), 110], volume: 1.5,
      high: 109, level: 111, averages: [104, 103, 102], rsi: 70, lowRsi: 60, turnover: 8e6, swing: 2, eps: [19999, 11]},
    {symbol: 'DEF', name: 'Sample Energy', sector: 'Energy', closes: [...Array(21).fill(100), 99], volume: 2,
      high: 100, level: 100, averages: [101, 102, 103], rsi: 29, lowRsi: 19, turnover: 10e6, swing: 3, eps: null},
  ],
});

test('a breakout must clear the prior high and volume only scores on an up day', () => {
  const {stocks, benchmark} = readScan(snapshot());
  assert.equal(benchmark.toFixed(3), '0.010');
  assert.deepEqual(stocks.map(r => r.score), [5, 0]);
  assert.deepEqual(matches(stocks, {signal: 'unusual'}).map(r => r.symbol), ['ABC', 'DEF']);
  for (const signal of ['growth', 'leading', 'trend', 'breakout', 'volume', 'momentum']) {
    assert.deepEqual(matches(stocks, {signal}).map(r => r.symbol), ['ABC']);
  }
  assert.deepEqual(matches(stocks, {signal: 'near'}).map(r => r.symbol), ['DEF']);
  const raw = snapshot();
  Object.assign(raw.stocks[0], {high: 110, rsi: 71, lowRsi: 27, eps: null});
  const [first] = readScan(raw).stocks;
  assert.equal(first.reversal, true);
  assert.equal(first.checks.momentum, false);
  assert.equal(first.checks.breakout, false);
  assert.equal(first.score, 3);
});

test('screener filters combine, missing EPS sorts last, and bad feeds are rejected', () => {
  const {stocks} = readScan(snapshot());
  assert.deepEqual(matches(stocks, {query: 'SAMPLE', sector: 'Energy', watched: new Set(['ABC'])}), []);
  assert.equal(matches(stocks, {query: 'def, $ABC', sort: 'volume'})[0].symbol, 'DEF');
  assert.equal(matches(stocks, {query: 'Energy', watched: new Set(['DEF'])}).length, 1);
  assert.equal(matches(stocks, {sort: 'growth'}).at(-1).growth, null);
  const raw = snapshot();
  for (const bad of [{version: 2}, {days: [1, 2]}, {stocks: []}, {spy: []}, {stocks: [{...raw.stocks[0], high: null}]}]) {
    assert.throws(() => readScan({...raw, ...bad}));
  }
});

test('headline wording separates rumors, denials and announcements from ordinary coverage', () => {
  for (const [t, expected] of [
    ['Alpha reportedly agrees to buy Beta', 'rumor'], ['Alpha in early talks to acquire Beta', 'rumor'],
    ['Alpha denies rumors of a merger with Beta', 'denial'], ['Alpha is not in talks with Beta', 'denial'],
    ['Alpha confirms takeover talks with Beta', 'talks'], ['Alpha declines to comment on buyout rumor', 'comment'],
    ['Alpha calls off merger talks with Beta', 'ended'], ['Alpha agrees to acquire Beta', 'announcement'],
    ['Could Alpha announce a buyout?', 'news'], ['NFL transfer rumors in focus', 'news'],
  ]) assert.equal(phase(t), expected, t);
  const titles = ['Alpha reportedly in merger talks with Beta', 'Alpha denies merger talks with Beta'];
  const list = titles.map((t, i) => ({t, at: 222 + i, k: 'news', s: ['Reuters', 'CNBC'][i]}));
  assert.equal(bundle(list).length, 2);
  const store = {state: {outlets: {cnbc: false}}, news: {items: list}};
  assert.equal(headlines(store, 'rumors').length, 1);
  assert.equal(headlines(store, 'updates').length, 0);
});

test('ticker matching avoids common words and indexes each report once during the last week', () => {
  const index = companyIndex([{symbol: 'BILL', name: 'Bill Holdings, Inc.'}, {symbol: 'AAPL', name: 'Apple Inc.'}, {symbol: 'TM', name: 'Toyota Motor Corp.'}]);
  assert.equal(index({t: 'Trade bill reportedly moves ahead'}).size, 0);
  assert.deepEqual([...index({t: 'Shares of $BILL and Toyota rise'})], ['BILL', 'TM']);
  const now = 1000000000;
  const map = coverage(index, [
    {t: 'Apple denies merger rumors', at: now - 1}, {t: 'Apple (AAPL) reportedly in talks', tags: ['AAPL'], at: now - 2},
    {t: 'Apple takeover chatter', at: now - WEEK}, {t: 'Apple update', at: now + 10},
  ], now);
  assert.deepEqual([map.get('AAPL').all.length, map.get('AAPL').rumors.length, map.get('AAPL').updates.length], [2, 1, 1]);
});

test('an initial rumor survives a refreshed RSS feed and expires after seven days', () => {
  const now = 1e10, batches = SOURCES.map(() => []);
  const n = {u: 'https://example.com/a', t: 'Alpha reportedly explores sale', s: 'Reuters', from: 0, at: now - WEEK + 10};
  assert.equal(merge(batches, [n], now).length, 1);
  assert.equal(merge(batches, [n], now + 20).length, 0);
});

test('total spent counts original prices after splits, sales, and reopening a position', () => {
  const facts = {splits: [[2, 2], [4, 5], [6, .5]]};
  const trades = [{k: 'buy', d: 1, n: 5, p: 20}, {k: 'sell', d: 3, n: 10, p: 12},
    {k: 'buy', d: 5, n: 8, p: 10}, {k: 'dividend', d: 7, n: 9, p: null}];
  const {shares, cost, splits} = settle(trades, facts);
  assert.deepEqual([shares, cost, splits], [4, 20, [[2, 2], [6, .5]]]);
  const item = {id: 'a', symbol: 'ABC', type: 'stock', trades, shares, cost};
  assert.deepEqual(spending([item]), {buys: 2, missing: 0, gross: 180, net: 60, basis: 80});
  const rows = activity([item], {a: facts});
  assert.equal(rows.filter(t => t.k === 'split').length, 2);
  assert.match(activityCSV(rows), /1-for-2 split,,,,,Market data/);
  const {profit, ...amounts} = activityTotals(rows);
  assert.ok(Math.abs(profit - 20) < 1e-10);
  assert.deepEqual(amounts, {buy: 180, sell: 120, dividend: 9});
  trades[0].p = null;
  assert.deepEqual(spending([item]), {buys: 2, missing: 1, gross: 80, net: null, basis: 80});
});

test('bar data preserves extremes, rejects broken dates and stays compatible with close-only files', () => {
  const d = 86400000;
  const rows = [[4, 11, 9, 12, 8, 2], [5, 15, 11, 16, 10], [6, 10, 15, 15, 7]];
  const bars = readBars(rows);
  assert.deepEqual(aggregate(bars, 1), [[6*d, 10, 9, 16, 7, 2*d]]);
  assert.throws(() => readBars([...rows, [7, 10, 10, 9, 7]]));
  assert.throws(() => readBars(rows.toReversed()));
  const saved = [[5*d, 15], [6*d, 5]];
  assert.deepEqual(withHistory(saved, bars), saved);
  assert.deepEqual(withHistory([[6*d, 10], [7*d, 11]], bars), [...bars, [7*d, 11]]);
  assert.deepEqual(unpack(pack([bars[0].slice(0, 5), saved[1]])), [bars[0].slice(0, 5), saved[1]]);
  assert.deepEqual(unpack({d: [1, 1], p: [8, 9]}), [[d, 8], [2*d, 9]]);
});

test('allocation rectangles preserve weights without overlaps or gaps', async () => {
  const {allocationMap} = await import('../js/math.js');
  const tiles = allocationMap([47,25,13,10,3,2,0].map(share => ({share})));
  assert.equal(tiles.length,6);
  for (const [i,t] of tiles.entries()) {
    assert.ok(Math.abs(t.w*t.h - t.share*100) < 1e-8);
    assert.ok(t.x>=0 && t.y>=0 && t.x+t.w<=100.00001 && t.y+t.h<=100.00001);
    for (const u of tiles.slice(0,i)) assert.ok(t.x>=u.x+u.w || u.x>=t.x+t.w || t.y>=u.y+u.h || u.y>=t.y+t.h);
  }
});

import HOLDOUT from '../js/holdout.js';
import {holdoutFor} from '../js/outlook.js';
test('holdouts use disjoint dates, report missing prices and match the training snapshots', () => {
  for (const result of HOLDOUT.results) {
    assert.equal(holdoutFor(result.kind,result.days),result);
    assert.ok(result.lastFitOutcome < result.firstStart && result.firstStart < result.lastStart);
    assert.equal(result.observed.n + result.missing,result.missingAsTotalLoss.n);
    assert.ok(result.observed.n <= result.startDates*result.symbols);
    for (const section of [result.observed,result.missingAsTotalLoss]) {
      for (const {skill,baselineBrier,brier} of [section.rise, section.down10]) {
        assert.ok(Math.abs(skill - (1-brier/baselineBrier)) < 1e-10);
      }
    }
  }
  assert.ok(holdoutFor('fund',21).observed.down10.skill < 0);
});

import {pointIndex} from '../js/chart-tools.js';
test('chart lookup respects irregular sessions, ties and comparison cutoffs',()=>{
  const points=[[2],[4],[10],[12]];
  assert.equal(pointIndex([],0,true),-1);
  for (const [time,prior,nearest] of [[1,-1,0],[2,0,0],[4,1,1],[7,1,1],[8,1,2],[12,3,3],[99,3,3]]) {
    assert.equal(pointIndex(points,time),prior);
    assert.equal(pointIndex(points,time,true),nearest);
  }
  let reads=0;
  const long=new Proxy(Array.from({length:10000},(_,i)=>[i]),{get(a,k){reads++;return a[k];}});
  assert.equal(pointIndex(long,2345.6,true),2346);
  assert.ok(reads<24);
});
