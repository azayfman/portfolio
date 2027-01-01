// Runs the real app in a browser with made-up prices: load, lose the connection, reopen, reconnect.
// Needs Playwright. SHOTS=<folder> also saves screenshots.
import replay from '../js/rumor-replay.js';
import {lastClosed,closeOf} from '../js/market.js';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {cp, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
const {chromium} = createRequire(import.meta.url)('playwright');

const root = pathToFileURL(await mkdtemp(join(tmpdir(), 'portfolio-')) + '/'); // a copy, so the update check can change it
await cp(new URL('../', import.meta.url), root, {recursive: true, filter: path => !/\.git$|node_modules/.test(path)});
const types = {woff2: 'font/woff2', html: 'text/html', js: 'text/javascript', css: 'text/css', png: 'image/png', webmanifest: 'application/manifest+json'};
let heldDownload, releaseDownload, lead = 'Bitcoin steadies after a busy week';
let extraHeadlines = [];
const HOUR = 3_600_000, edition = () => ({made: new Date().toISOString(), sources: ['Reuters', 'BBC', 'CNBC', 'SEC'], items: [
  ...extraHeadlines,
  {t: lead, u: 'https://example.com/1', s: 'Reuters', k: 'news', at: Date.now() - HOUR / 4, tags: []},
  {t: 'Stocks edge higher as traders weigh the latest inflation figures', u: 'https://example.com/2', s: 'BBC', k: 'news', at: Date.now() - 2 * HOUR, tags: []},
  {t: 'What the bond market is telling investors about next year', u: 'https://example.com/3', s: 'CNBC', k: 'video', at: Date.now() - 5 * HOUR, tags: []},
  {t: 'SEC proposes simpler fund disclosures', u: 'https://example.com/4', s: 'SEC', k: 'official', at: Date.now() - 30 * HOUR, tags: []}]});
// The free daily files hold SPY but not QQQ or VOO.
const today = Math.floor(Date.now() / 86_400_000), dailyDays = Array.from({length: 1200}, (_, i) => today - 1201 + i);
const dailyFile = {n: 'S&P 500 ETF', d: dailyDays.map((d, i) => i ? 1 : d), p: dailyDays.map((d, i) => +(480 * (1 + Math.sin(i / 40) / 12)).toFixed(2)), q: [479, 482, 470], v: [[today - 40, 1.9]]};
const dailyFiles = {'market/latest.json': {revision: 'r1'}, 'market/index.json': {symbols: [['SPY', 'S&P 500 ETF'], ['AAPL', 'Apple Inc.'], ['MSFT', 'Microsoft Corp']]}, 'market/s/SPY.json': dailyFile};
// Served from a subfolder, as GitHub Pages does.
const refreshes = new Set(); // browsers can retry the same URL during a failed update
const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://x').pathname.replace('/portfolio/', '') || 'index.html';
  if (heldDownload && (req.url.includes('?v=') || /^(?:index\.html|js\/|css\/|fonts\/|icons\/|manifest\.)/.test(path))) refreshes.add(req.url);
  if (heldDownload && path === 'index.html' && req.url.includes('?v=')) {
    if (!await heldDownload) return res.writeHead(200, {'content-type': 'text/html'}).end('stale HTML');
  }
  if (dailyFiles[path]) return res.writeHead(200, {'content-type': 'application/json'}).end(JSON.stringify(dailyFiles[path]));
  if (path === 'news.json') return res.writeHead(200, {'content-type': 'application/json'}).end(JSON.stringify(edition()));
  try { const body = await readFile(new URL(path, root)); res.writeHead(200, {'content-type': types[path.split('.').pop()] ?? 'text/plain'}).end(body); }
  catch { res.writeHead(404).end(); }
});
await new Promise(r => server.listen(0, r));
const url = `http://localhost:${server.address().port}/portfolio/`;

const browser = await chromium.launch({channel: process.env.CI ? 'chromium' : undefined});
const context = await browser.newContext({viewport: {width: 393, height: 852}, deviceScaleFactor: 2, hasTouch: true, colorScheme: process.env.SCHEME ?? 'light'});
context.setDefaultTimeout(4000);
let vooPrice = 500, btc = 47000, calls = 0;
const cors = {'access-control-allow-origin': '*'};
const DAY = 86_400_000, days = n => Array.from({length: n}, (_, i) => Date.now() - i * DAY), wave = i => 1 + Math.sin(i / 19) / 12 - i / 1800;
await context.route('https://api.exchange.coinbase.com/**', r => {
  calls++;
  const {pathname} = new URL(r.request().url());
  if (pathname === '/products') return r.fulfill({headers: cors, json: ['BTC', 'SOL'].map(c => ({base_currency: c, quote_currency: 'USD', status: 'online'}))});
  if (pathname === '/currencies') return r.fulfill({headers: cors, json: [{id: 'BTC', name: 'Bitcoin'}, {id: 'SOL', name: 'Solana'}]});
  if (pathname.endsWith('/candles')) return r.fulfill({headers: cors, json: days(290).map((t, i) => [Math.floor(t / DAY) * 86400, 0, 0, 0, 47000 * wave(i)])});
  return r.fulfill({headers: cors, json: {open: '46000', high: '48000', low: '45000', last: String(btc)}});
});
await context.route('https://api.twelvedata.com/**', r => { calls++;
  if (new URL(r.request().url()).searchParams.get('interval') === '15min') return r.fulfill({headers: cors, json: {values: Array.from({length: 26}, (_, i) => ({datetime: new Date(closeOf(lastClosed()) - (i+1) * 900_000).toISOString().slice(0, 19).replace('T', ' '), close: String(500 + i % 5)}))}});
  return r.fulfill({headers: cors, json: new URL(r.request().url()).searchParams.get('apikey') === 'charts'
  ? {values: days(253).map((t, i) => ({datetime: new Date(t).toISOString().slice(0, 10), close: String(505 * wave(i + 9))}))} : {status: 'error', code: 401}}); });
await context.route('https://finnhub.io/**', r => { calls++; const u = new URL(r.request().url());
  if (u.pathname.endsWith('/search')) return r.fulfill({headers: cors, json: {result: [{symbol: 'VOO', description: 'VANGUARD S&P 500 ETF'}]}});
  return u.searchParams.get('token') === 'good'
  ? r.fulfill({headers: cors, json: {c: u.searchParams.get('symbol') === 'VOO' ? vooPrice : 500, pc: 505, o: 504, h: 506, l: 499, t: Math.floor(Date.now() / 1000) - 60}}) : r.fulfill({status: 401, headers: cors, json: {error: 'Invalid API key.'}}); });
// A small list of its own keeps these checks independent of the starter list.
await context.addInitScript(() => { if (!localStorage['pf:state']) localStorage['pf:state'] = JSON.stringify({v: 3, range: '3M', horizon: 1,
  items: [['stock', 'SPY', 'S&P 500 ETF'], ['stock', 'QQQ', 'Nasdaq-100 ETF'], ['crypto', 'BTC', 'Bitcoin'], ['crypto', 'ETH', 'Ethereum']].map(([type, symbol, name]) => ({type, symbol, name}))}); });
let page = await context.newPage();
const errors = [];
const watch = p => { p.on('pageerror', e => errors.push(String(e))); p.on('console', m => { if (m.type() === 'error' && !/401|status of 500|status of 404|ERR_INTERNET_DISCONNECTED/.test(m.text())) errors.push(m.text() + ' ' + new URL(m.location().url).pathname); }); };
watch(page);
const shot = name => process.env.SHOTS && page.screenshot({path: `${process.env.SHOTS}/${name}.png`});
const see = (text, timeout = 3000) => page.getByText(text).first().waitFor({timeout});
const status = () => page.locator('#status-text').textContent();

// Inject browser touch input so the native page scroller can actually take
// the gesture away from the chart. Synthetic DOM events cannot test that.
async function checkChartDrag(p) {
  const plot = p.locator('#view .plot');
  await p.locator('#sheet').waitFor({state: 'hidden'});
  // Price updates may replace the plot. Measure the visible element and
  // page scroll together in the same frame that verifies its position.
  const box = await p.waitForFunction(() => {
    const area = document.querySelector('#view .plot');
    if (!area) return false;
    const {x, y, width, height} = area.getBoundingClientRect();
    if (!width || !height) return false;
    if (Math.abs(y - 180) < 1) return {x, y, width, height, top:scrollY};
    scrollBy({top: y - 180, behavior: 'instant'});
  });
  const {x, y, width, height, top} = await box.jsonValue();
  assert.ok(top > 0, 'the page must be able to scroll down under the finger');
  const client = await p.context().newCDPSession(p);
  const touch = (type, x, y) => client.send('Input.dispatchTouchEvent', {
    type, touchPoints: type === 'touchEnd' ? [] : [{id: 1, x, y}],
  });
  const position = async () => Number(await plot.getAttribute('aria-valuenow'));
  const last = Number(await plot.getAttribute('aria-valuemax'));
  await touch('touchStart', x + width * .25, y + height * .5);
  const first = await position();
  for (let i = 1; i <= 6; i++) {
    await touch('touchMove', x + width * (.25 + i * .08), y + height * (.5 + i * .13));
  }
  assert.equal(await p.evaluate(() => scrollY), top, 'dragging below the plot must not scroll the page');
  assert.ok(await position() > first && await position() < last);
  await touch('touchMove', x + width * .15, y + height + 45);
  // The browser can coalesce the last few touchmoves into its next frame.
  await p.waitForFunction(start => Number(document.querySelector('#view .plot').getAttribute('aria-valuenow')) < start, first);
  assert.equal(await p.evaluate(() => scrollY), top);
  await touch('touchEnd');
  assert.equal(await position(), last);
  assert.equal(await p.locator('#view [data-busy]').count(), 0);
  // Starting beside the plot still scrolls normally.
  await touch('touchStart', 10, y + 40);
  for (let i = 1; i <= 6; i++) await touch('touchMove', 10, y + 40 + i * 12);
  await touch('touchEnd');
  await p.waitForFunction(start => scrollY < start, top);
  await client.detach();
  await p.evaluate(() => scrollTo(0, 0));
}

// Buying something already on the watchlist, reviewing activity and closing the last position.
async function checkActivity() {
  const ctx = await browser.newContext({viewport: {width: 375, height: 812}, hasTouch: true, isMobile: true, colorScheme: 'dark', reducedMotion: 'reduce'});
  ctx.setDefaultTimeout(5000);
  await ctx.route(u => u.hostname !== 'localhost', r => {
    if (new URL(r.request().url()).pathname === '/symbol_search') return r.fulfill({headers: cors, json: {data: []}});
    return r.abort();
  });
  await ctx.addInitScript(() => {
    if (!localStorage['pf:state']) localStorage['pf:state'] = JSON.stringify({v: 3, tab: 'portfolio',
      items: [{type: 'stock', symbol: 'SPY', note: 'PRIVATE'}, {type: 'stock', symbol: 'QQQ', trades: [
        {k: 'buy', d: Date.UTC(2020, 0, 1), p: 10, n: 1}, {k: 'sell', d: Date.UTC(2020, 0, 2), p: 12, n: 1},
      ]}]});
  });
  const p = await ctx.newPage(), dialog = p.locator('#sheet');
  watch(p);
  const click = name => p.getByRole('button', {name, exact: true}).click();
  const capture = name => process.env.SHOTS && p.screenshot({path: `${process.env.SHOTS}/activity-${name}.png`});
  const date = n => new Date((today - n) * DAY).toISOString().slice(0, 10);
  await p.goto(url);
  await p.getByText('No open positions.', {exact: false}).waitFor();
  await p.locator('#add').click();
  await p.locator('#symbol').fill('SPY');
  await p.getByLabel('Amount you own').fill('2');
  await p.getByLabel('Price you paid').fill('400');
  await p.getByLabel('Date you bought').fill(date(100));
  await dialog.locator('.primary').click();
  assert.match(await p.locator('#view .purchases').innerText(), /\$810.00/);
  assert.equal(await p.locator('#view .beside').count(), 0);
  await checkChartDrag(p);
  await click('Changes');
  assert.ok(await p.locator('.columns rect').count());
  await click('Line');
  await click('Gain history');
  await click('YTD');
  await p.getByText(/^Gain on/).waitFor();
  assert.doesNotMatch(await p.locator('.ends').innerText(), /2020/);
  assert.ok((await p.locator('.readout').innerText()).includes((2 * (dailyFile.p.at(-1) - 400) + 2 + 3.8).toFixed(2)));
  await capture('gain');
  await click('Hide amounts');
  assert.equal(await p.locator('#sum').innerText(), '$••••');
  assert.match(await p.locator('#view .readout').innerText(), /\$••••/);
  await click('Activity');
  assert.match(await dialog.locator('.facts').innerText(), /\$••••/);
  assert.doesNotMatch(await dialog.innerText(), /\$\d|Export CSV|2 shares/);
  await dialog.getByRole('button', {name: 'Show amounts'}).click();
  await capture('all');
  await dialog.getByLabel('Activity symbol').selectOption('stock:SPY');
  await dialog.getByLabel('Activity year').selectOption(date(40).slice(0, 4));
  await dialog.getByRole('button', {name: 'Dividends'}).click();
  assert.equal(await dialog.locator('.trade').count(), 1);
  assert.match(await dialog.innerText(), /\$3.80/);
  const [download] = await Promise.all([p.waitForEvent('download'), click('Export CSV')]);
  const csv = await readFile(await download.path(), 'utf8');
  assert.equal(csv.trim().split('\n').length, 2);
  assert.match(csv, /SPY,stock,Dividend,,,3.80,,Estimated/);
  assert.doesNotMatch(csv, /PRIVATE|QQQ/);
  await p.setViewportSize({width: 320, height: 670});
  await p.evaluate(() => document.documentElement.style.fontSize = '23px');
  await capture('large');
  assert.ok(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth));
  await dialog.locator('.trade').click();
  await dialog.getByRole('button', {name:'Show amounts'}).click();
  await dialog.getByText('Buys and sales (1)').click();
  await click('Add another');
  await p.getByRole('radio', {name: 'Sold'}).check();
  await p.getByLabel('How many shares').fill('2');
  await p.getByLabel('Price for each').fill('450');
  await p.getByLabel('Date', {exact: true}).fill(date(3));
  await click('Save');
  await dialog.getByText('Past activity').waitFor();
  await click('Close');
  await p.getByText('No open positions.', {exact: false}).waitFor();
  assert.equal(await p.locator('#sum').innerText(), '$••••');
  await click('Show % & shares');
  await click('Show amounts');
  assert.match(await p.locator('.returns').innerText(), /\+\$105.80/);
  await p.evaluate(() => navigator.serviceWorker.ready);
  await ctx.setOffline(true);
  await p.reload();
  await click('Activity');
  await click('Sales');
  assert.equal(await dialog.locator('.trade').count(), 2);
  assert.match(await dialog.innerText(), /\+\$102.00/);
  await capture('sales');
  await ctx.close();
}
// Stocks outside the watchlist are available without a key, including offline.
async function checkScreener() {
  const ctx = await browser.newContext({viewport: {width: 390, height: 844}, reducedMotion: 'reduce'});
  ctx.setDefaultTimeout(5000);
  await ctx.addInitScript(() => {
    if (!localStorage['pf:state']) localStorage['pf:state'] = JSON.stringify({v: 3, items: []});
  });
  const file = 'market/s/_screen.json', row = {
    symbol: 'ABC', name: 'Alpha', sector: 'Technology', closes: [...Array(21).fill(100), 110],
    averages: [104, 103, 102], high: 109, level: 111, volume: 1.5, swing: 2, turnover: 8e6, rsi: 60, lowRsi: 50, eps: [today - 110, 25],
  };
  const data = {version: 1, days: dailyDays.slice(-30, -8), spy: [...Array(21).fill(100), 101],
    stocks: [row, {...row, symbol: 'DEF', name: 'Delta', sector: 'Energy', high: 111, volume: .5, eps: null}]};
  dailyFiles[file] = data;
  const barsFile = 'market/s/ABC.bars.json';
  dailyFiles[barsFile] = data.days.map((day, i) => [day, row.closes[i], 99, 112, 98, day, 1000+i]);
  extraHeadlines = [
    {t: 'Alpha reportedly in talks to buy a supplier', u: 'https://example.com/a', s: 'Reuters', k: 'news', at: Date.now() - HOUR * 3},
    {t: 'Alpha denies takeover talks', u: 'https://example.com/b', s: 'BBC', k: 'news', at: Date.now() - HOUR},
  ];
  const p = await ctx.newPage();
  watch(p);
  await p.goto(url + '#screener=ABC,DEF');
  const click = name => p.getByRole('button', {name, exact: true}).click();
  const results = p.locator('.scan-row');
  await results.first().waitFor();
  assert.equal(await results.count(), 2);
  assert.match(await results.first().innerText(), /5\/5/);
  await click('Rumors 1');
  const historical=p.locator('#historical-rumors');
  await historical.locator(':scope > summary').click();
  await historical.getByLabel('Historical cost per side').selectOption('0');
  assert.ok((await historical.innerText()).includes((100*replay.all.spy).toFixed(2)+'% gross'));
  assert.ok((await historical.innerText()).includes((100*replay.all.strategy).toFixed(2)+'%'));
  await historical.locator(':scope > summary').click();
  assert.equal(await results.count(), 1);
  assert.match(await results.first().innerText(), /Alpha denies/);
  const filters = p.locator('#scan-more > summary');
  await filters.click();
  const coverage = p.getByLabel('Event coverage');
  await coverage.selectOption('denial');
  assert.match(await results.first().innerText(), /Alpha denies/);
  await coverage.selectOption('sixHours');
  assert.equal(await results.count(), 0);
  await coverage.selectOption('');
  await filters.click();
  await click('All stocks');
  await p.locator('.shortcut').first().click();
  assert.equal(await results.count(), 1);
  await click('Reset');
  await click('Sector heatmap');
  await click('5 days');
  await p.locator('.sector-map button').filter({hasText:'Energy'}).click();
  assert.equal(await p.getByLabel('Sector or watchlist').inputValue(),'Energy');
  assert.equal(await p.getByLabel('Rank by').inputValue(),'week');
  await click('Reset');
  await p.getByLabel('Sector or watchlist').selectOption('Energy');
  assert.match(await results.first().innerText(), /DEF/);
  await click('Reset');
  await p.getByRole('searchbox').fill('Alpha');
  await results.first().click();
  const sheet = p.locator('#sheet');
  await sheet.locator('.plot').waitFor();
  assert.equal(await sheet.locator('.beside').count(), 0);
  await sheet.getByLabel('Compare with S&P 500').check();
  await sheet.locator('.beside').waitFor({state: 'attached'});
  await sheet.getByLabel('Compare with S&P 500').uncheck();
  assert.equal(await sheet.locator('.beside').count(), 0);
  assert.equal(await sheet.locator('.timeline .story').count(), 2);
  assert.match(await sheet.locator('.timeline').innerText(), /Earliest rumor/);
  await sheet.getByText("Source breakdown · 1 news group",{exact:true}).click();
  assert.match(await sheet.locator(".timeline .reaction details").first().innerText(), /Group 1/);
  assert.equal(await sheet.locator('.timeline .reaction a[href="https://example.com/b"]').count(), 1);
  await click('Bollinger Bands (20, 2)');
  await click('Logarithmic price scale');
  assert.equal(await sheet.locator('.band-edge').count(), 2);
  assert.doesNotMatch(await sheet.locator('.plot svg').first().innerHTML(), /NaN|Infinity/);
  await click('Logarithmic price scale');
  await click('Bollinger Bands (20, 2)');
  await click('Trading volume');
  await click('Volume-weighted average price');
  assert.equal(await sheet.locator('.volume-plot rect').count(),22);
  assert.equal(await sheet.locator('.vwap').count(),1);
  await click('Custom chart dates');
  await sheet.getByLabel('Chart start').fill(new Date(data.days.at(-5)*DAY).toISOString().slice(0,10));
  await click('Apply chart dates');
  assert.equal(await sheet.locator('.volume-plot rect').count(),5);
  await click('Reset chart zoom');
  await click('Volume-weighted average price');
  await click('Trading volume');
  await click('Candles');
  assert.match(await sheet.locator('.readout').innerText(), /H \$112.00/);
  await click('Zoom in');
  assert.ok(await sheet.locator('.columns rect').count() < 22);
  await sheet.getByLabel('Pan chart').press('Home');
  await click('Reset chart zoom');
  await click('Bars');
  assert.equal(await sheet.locator('.columns g').count(), 22);
  await click('Line');
  await p.getByText('5 of 5 checks met').waitFor();
  await click('Add to watchlist');
  await click('Close');
  await p.getByLabel('Sector or watchlist').selectOption('mine');
  await p.getByRole('searchbox').fill('');
  assert.equal(await results.count(), 1);
  await click('Watchlist');
  await p.getByText('$110.00').first().waitFor();
  await click('News');
  await click('Rumors');
  assert.equal(await p.locator('#view .story').count(), 1);
  await click('Updates');
  assert.match(await p.locator('#view .story').innerText(), /denies/);
  await click('Screener');
  dailyFiles[file] = {...data, stocks: []};
  await p.locator('#status').click();
  await p.getByText('Refresh failed. Showing').waitFor();
  assert.equal(await results.count(), 1);
  await p.evaluate(() => navigator.serviceWorker.ready);
  await ctx.setOffline(true);
  await p.locator('#status-text').filter({hasText:/Offline/}).waitFor();
  await p.reload();
  await p.locator('#status-text').filter({hasText:/Offline/}).waitFor();
  await results.first().waitFor();
  assert.equal(await results.count(), 2);
  assert.match(await p.locator('#status-text').innerText(), /Offline/);
  assert.deepEqual(await p.evaluate(() => JSON.parse(localStorage['pf:state']).items.map(i => i.symbol)), ['ABC']);
  await ctx.close();
  delete dailyFiles[file];
  delete dailyFiles[barsFile];
  extraHeadlines = [];
}
await checkScreener();

await checkActivity();

await page.goto(url);
await see('$47,000.00');
await see('Turn on prices for QQQ'); // SPY shows its latest close without a key
await page.getByRole('button', {name: /^SPY/}).getByText(`$${dailyFile.p.at(-1).toFixed(2)}`).waitFor();
assert.match(await status(), /stocks at \w+ \d+ close/);
await shot('1-first-open');

await page.getByRole('button', {name: /Turn on prices for QQQ/}).click();
await page.getByLabel('Finnhub key').fill('bad');
await page.locator('#set-prices').getByRole('button', {name: 'Save key'}).click();
await see('Finnhub refused this key');
await page.getByLabel('Finnhub key').fill('good');
await page.locator('#set-prices').getByRole('button', {name: 'Save key'}).click();
await see('Saved. Stock prices are working.');
await page.getByText('Up-to-date stock charts').click();
await page.getByLabel('Twelve Data key').fill('wrong');
await page.locator('#set-charts').getByRole('button', {name: 'Save key'}).click();
await see('Twelve Data refused this key');
await page.getByLabel('Twelve Data key').fill('charts');
await page.locator('#set-charts').getByRole('button', {name: 'Save key'}).click();
await see('Saved. Charts load');
await shot('2-settings');

await page.getByRole('button', {name: 'Portfolio', exact: true}).click();
await page.getByRole('button', {name: 'Add a holding'}).click();
await page.getByRole('radio', {name: 'Crypto'}).check();
await page.locator('#symbol').fill('bitco');
await page.getByRole('button', {name: 'BTC Bitcoin', exact: true}).click();
await page.locator('#sheet .primary').click();
await see('BTC is already on your list');
await page.getByRole('radio', {name: 'Stock or ETF'}).check();
await page.locator('#symbol').fill('APPLE'); // not a real symbol, so it must not get in
await page.locator('#sheet .primary').click();
await see('There is no US stock or ETF called APPLE');
await page.locator('#symbol').fill('vanguard');
await page.getByRole('button', {name: /^VOO/}).click();
await page.getByLabel('Amount you own (optional)').fill('10');
await page.getByLabel('Price you paid').fill('400');
await page.getByLabel('Date you bought it').fill(new Date(Date.now() - 100 * DAY).toISOString().slice(0, 10));
await shot('3-add');
await page.locator('#sheet .primary').click();
await see('$5,000.00');
await page.getByRole('button', {name: 'Watchlist'}).click();
await page.getByRole('button', {name: /^BTC/}).click();
await page.getByText('Add a purchase').click();
await page.getByLabel('How many BTC').fill('0,5');
await page.getByLabel('Date (optional)').fill('');
await page.getByRole('button', {name: 'Save', exact: true}).click();
await see('Your position');
await see('$23,500.00');
// Selling more than is owned is refused, and a sale's profit is counted.
await page.getByText('Buys and sales (1)').click();
await page.getByRole('button', {name: 'Add another'}).click();
await page.getByRole('radio', {name: 'Sold'}).check();
await page.getByLabel('How many BTC').fill('2');
await page.getByRole('button', {name: 'Save', exact: true}).click();
await see('That sells more than you owned');
await page.getByRole('button', {name: /^Owned 0.5 BTC/}).waitFor();
await page.evaluate(() => document.querySelector('#sheet').scrollTo(0, 0));
await page.locator('#sheet .plot svg').waitFor();
await shot('4-detail');
await see('Outlook for 1 month');
await see('Bitcoin steadies');
await page.locator('#sheet .outlook').scrollIntoViewIfNeeded();
await page.getByText('How far to trust this').click();
await see('longer forecasts for coins failed testing');
await page.locator('#sheet .news').scrollIntoViewIfNeeded();
await shot('4b-outlook');
await page.getByRole('button', {name: 'Close', exact: true}).click();
await page.locator('#sheet').waitFor({state: 'hidden'});
await page.getByRole('button', {name: 'Portfolio', exact: true}).click();
await see('$28,500.00');
await see('+$1,000.00 (+25.00%)');
await see('BTC is 82% of everything here');
await page.locator('#view .plot svg').waitFor();
await shot('5-portfolio');
const plot = await page.locator('#view .plot').boundingBox();
await page.mouse.move(plot.x + plot.width / 2, plot.y + 50);
await page.waitForTimeout(100);
assert.match(await page.locator('.readout').textContent(), /\d{4}: \$[\d,.]+ /);
await shot('5b-reading');
await page.mouse.move(5, 5);
await page.getByRole('button', {name: 'Hide amounts'}).click();
assert.doesNotMatch(await page.locator('#view').innerText(), /\$\d|\d%|0\.5 BTC|\d shares/);
assert.match(await page.locator('#view .readout').innerText(), /••••%/);
assert.equal(await page.locator('#sum').innerText(), '$••••');
assert.equal(await page.locator('.position .figures b').first().innerText(), '$••••');
await shot('5c-hidden');
await page.getByRole('button', {name: 'Show % & shares'}).click();
assert.equal(await page.locator('#sum').innerText(), '$••••');
assert.doesNotMatch(await page.locator('#view').innerText(), /\$\d/);
for (const part of ['.hero', '.position', '.slices', '.readout', '.returns']) {
  assert.match(await page.locator('#view ' + part).first().innerText(), /\d%/, part);
}
await see('0.5 BTC, 82% of total');
await shot('5d-dollars-hidden');
await page.getByRole('button', {name: 'Show amounts'}).click();
await see('$28,500.00');
await see('+$1,000.00 (+25.00%)');

await page.getByRole('button', {name: 'Outlook', exact: true}).click();
await page.getByRole('button', {name: '3 months'}).click();
await page.getByRole('button', {name: /^VOO: \d+% chance of a rise/}).waitFor();
await see('1-month estimate');
await shot('5e-outlook');
await page.getByRole('button', {name: /^VOO/}).click();
await see('Usual for index funds');
vooPrice = 510; // a price that changes while its page is open shows up there
await page.evaluate(() => dispatchEvent(new Event('online')));
await page.locator('#sheet .sum').getByText('$510.00').waitFor();
vooPrice = 500;
assert.equal(await page.evaluate(() => document.activeElement.id), 'sheet-title', 'opening a sheet must not outline its close button');
await page.waitForTimeout(500);
await shot('5f-stock');
// The sheet stays for a tap or a small drag on its top, and goes when pulled down.
const grip = await page.locator('#sheet-title').boundingBox();
const pull = async by => { await page.mouse.move(grip.x + 5, grip.y + 5); await page.mouse.down(); await page.mouse.move(grip.x + 5, grip.y + 5 + by, {steps: 4}); await page.waitForTimeout(100); await page.mouse.up(); await page.waitForTimeout(400); };
for (const by of [0, 25]) { await pull(by); assert.ok(await page.locator('#sheet').isVisible(), `closed after a ${by}px drag`); }
await pull(200);
await page.locator('#sheet').waitFor({state: 'hidden'});
await page.getByRole('button', {name: 'News', exact: true}).click();
await see(/^Gathered /);
await shot('5g-news');
await page.getByRole('button', {name: 'Save this story'}).first().click();
await page.getByRole('button', {name: 'Saved', exact: true}).click();
await see('Bitcoin steadies');
await page.getByRole('button', {name: 'All', exact: true}).click();
await page.getByRole('searchbox').fill('inflation');
await page.getByText('Bitcoin steadies').waitFor({state: 'detached'});
await see('Stocks edge higher');
assert.equal(await page.evaluate(() => document.activeElement.type), 'search', 'typing must not lose the search box');
await page.getByRole('searchbox').fill('');
await page.getByRole('button', {name: 'My list'}).click();
await see('Bitcoin steadies');
assert.equal(await page.getByText('SEC proposes').count(), 0);
await page.getByRole('button', {name: 'All', exact: true}).click();

// Targets, notes, groups and pins. Stepping to the next stock, and comparing two.
await page.getByRole('button', {name: 'Watchlist'}).click();
await page.getByRole('button', {name: /^VOO/}).click();
await page.locator('#sheet').getByText('Price targets').click();
await page.getByLabel('Tell me when it rises to').fill('515');
await page.getByRole('button', {name: 'Save targets'}).click();
await see('Saved. The app checks this');
await page.getByText('Notes and group').click();
await page.getByLabel('Notes', {exact: true}).fill('Bought for the long run');
await page.getByLabel('Group').fill('Core');
await page.getByLabel('Keep at the top').check();
await page.locator('#versus').selectOption('stock:SPY');
await page.locator('#sheet .plot .beside').waitFor({state: 'attached'});
await page.evaluate(() => document.querySelector('#sheet').scrollTo(0, 0));
await page.waitForTimeout(300);
await shot('5h-compare');
await page.getByRole('button', {name: 'Next', exact: true}).click();
assert.equal(await page.locator('#sheet .beside').count(), 0, 'the comparison must not follow to the next ticker');
await page.getByRole('button', {name: 'Previous', exact: true}).click();
assert.equal(await page.locator('#versus').inputValue(), '');
assert.equal(await page.locator('#sheet .beside').count(), 0);
await page.locator('#sheet').getByRole('button', {name: '1D'}).click();
await page.locator('#sheet .plot svg').waitFor();
await page.locator('#sheet').getByRole('button', {name: '3M'}).click();
await page.getByRole('button', {name: 'Next', exact: true}).click();
assert.notEqual(await page.locator('#sheet-title').textContent(), 'VOO');
await page.getByRole('button', {name: 'Close', exact: true}).click();
await page.locator('#sheet').waitFor({state: 'hidden'});
vooPrice = 516;
await page.evaluate(() => dispatchEvent(new Event('online')));
await see('VOO rose to your $515.00 target');
await see('reaching your $515.00 target');
vooPrice = 500;
await page.waitForTimeout(400);
await shot('5i-target');
await page.getByRole('button', {name: 'Clear'}).click();
await page.evaluate(() => dispatchEvent(new Event('online')));
assert.match(await page.locator('#view .list .row').first().textContent(), /^VOO/, 'a pinned stock comes first');
await page.getByRole('button', {name: 'Core', exact: true}).click();
assert.equal(await page.locator('#view .list .row').count(), 1);
await page.getByRole('button', {name: 'All', exact: true}).click();
await page.getByRole('button', {name: 'Reorder or remove'}).click();
const symbols = () => page.locator('.editing .who b').allTextContents(), order = await symbols();
const lift = async (from, by) => { const b = await page.locator('.grip').nth(from).boundingBox(), x = b.x + 20, y = b.y + 25; await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x, y + by, {steps: 12}); await page.waitForTimeout(150); await shot('5j-reorder'); await page.mouse.up(); };
await lift(0, 125);
await page.waitForTimeout(300);
assert.deepEqual(await symbols(), [order[1], order[2], order[0], ...order.slice(3)]);
await page.locator('.grip').nth(2).press('ArrowUp');
await page.locator('.grip').nth(1).press('ArrowUp');
assert.deepEqual(await symbols(), order);
await page.getByRole('button', {name: 'Done'}).click();
// Cash counts toward the total, and a choice of dark holds.
await page.getByRole('button', {name: 'Portfolio', exact: true}).click();
await page.getByRole('button', {name: 'Add cash'}).click();
await page.getByLabel('Cash in your account').fill('1500');
await page.getByRole('button', {name: 'Save', exact: true}).click();
await see('$30,000.00');
await page.getByRole('button', {name: /^Cash/}).click();
await page.getByLabel('Cash in your account').fill('');
await page.getByRole('button', {name: 'Save', exact: true}).click();
await see('$28,500.00');
await page.waitForTimeout(400);
if (process.env.SHOTS) await page.screenshot({path: `${process.env.SHOTS}/5k-portfolio-full.png`, fullPage: true});
await page.getByRole('button', {name: 'Settings'}).click();
await page.getByRole('button', {name: 'Dark', exact: true}).click();
assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(8, 10, 9)');
await page.getByRole('button', {name: 'Automatic'}).click();
await page.getByRole('button', {name: 'Watchlist'}).click();

// A backup restores what was removed.
await page.getByRole('button', {name: 'Settings'}).click();
await page.locator('#set-backup > summary').click();
await page.evaluate(() => { navigator.canShare = () => false; });
const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', {name: 'Save a backup'}).click()]);
const backup = await download.path();
page.on('dialog', d => d.accept());
await page.getByRole('button', {name: 'Watchlist'}).click();
await page.getByRole('button', {name: /^VOO/}).click();
await page.getByRole('button', {name: 'Remove VOO'}).click();
await page.getByRole('button', {name: /^VOO/}).waitFor({state: 'detached'});
await page.getByRole('button', {name: 'Undo'}).click();
await page.getByRole('button', {name: /^VOO/}).click();
await page.getByRole('button', {name: 'Remove VOO'}).click();
await page.getByRole('button', {name: /^VOO/}).waitFor({state: 'detached'});
await page.getByRole('button', {name: 'Settings'}).click();
await page.locator('#set-backup > summary').click();
await page.locator('input[type=file]').setInputFiles({name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{}')});
await see("That file isn't a backup");
await page.locator('input[type=file]').setInputFiles({name: 'b.json', mimeType: 'application/json', buffer: await readFile(backup)});
await see('Restored 5 symbols');
assert.equal(await page.evaluate(() => JSON.parse(localStorage['pf:state']).items.find(i => i.symbol === 'VOO').note), 'Bought for the long run');
await page.getByRole('button', {name: 'Watchlist'}).click();
await see('$500.00');
await shot('5d-watchlist');
await page.reload();
await page.getByRole('button', {name: 'Portfolio', exact: true}).click();
await page.locator('#view .plot svg').waitFor();

// Lose the connection, close the app, and open it again from nothing.
await page.evaluate(() => navigator.serviceWorker.ready);
await page.evaluate(()=>{
  localStorage['pf:premarket']=JSON.stringify({version:1,at:Date.parse('2025-02-03T13:56:12Z'),
    active:2000,days:8,compared:220,missing:0,pending:[],
    picks:[{symbol:'AMD',samples:7,volume:1500000,average:7000000,total:3500000,atr:4.1}]});
});
await context.setOffline(true);
await see(/^Offline\. (Prices|Stocks) from/);
await page.close();
// Stop the origin too. Browser-managed requests (e.g. favicon and worker
// updates) can bypass network emulation. No HTTP response can help this load.
const port = server.address().port;
await new Promise(resolve => {
  server.close(resolve);
  server.closeAllConnections(); // Include speculative connections without an HTTP request.
});
const before = calls;
page = await context.newPage();
watch(page);
await page.goto(url);
await see('$28,500.00');
await see(/^Offline\. (Prices|Stocks) from/);
await page.locator('#view .plot svg').waitFor();
await shot('6-reopened-offline');
// Even after a cold start offline, the complete report should download locally
// without exporting credentials, personal notes or marking a new backup.
await page.locator('#tabs [data-tab=settings]').click();
await page.locator('#set-report > summary').click();
const priorBackup = await page.evaluate(()=>JSON.parse(localStorage['pf:state']).backedUp);
await page.evaluate(()=>Object.defineProperty(navigator,'canShare',{value:()=>false}));
const [statement] = await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Export PDF'}).click()]);
assert.match(statement.suggestedFilename(),/^portfolio-report-\d{4}-\d{2}-\d{2}\.pdf$/);
const documentText = await readFile(await statement.path(),'utf8');
assert.ok(documentText.startsWith('%PDF-1.4'));
assert.match(documentText,/\(\$28,500\.00\) Tj/);
assert.match(documentText,/Transaction history/);
assert.match(documentText,/VOO/);
assert.doesNotMatch(documentText,/Bought for the long run/);
assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage['pf:state']).backedUp),priorBackup);
// This is the first time the simulator module is requested by this page.
// Neither a server nor a previously loaded practice session is available.
await page.locator('#tabs [data-tab=trade]').click();
const report=page.locator('.am-report');
await report.locator(':scope > summary').click();
await report.getByText(/Offline/).waitFor();
assert.match(await report.innerText(),/AMD/);
assert.equal(await report.getByRole('button',{name:'Refresh'}).isDisabled(),true);
await page.locator('#bar').getByRole('button',{name:'Replay',exact:true}).click();
await page.locator('#sheet').getByRole('button',{name:'Start replay'}).click();
await page.locator('#view').getByRole('button',{name:'+5m',exact:true}).click();
await page.locator('canvas[aria-valuemax="35"]').waitFor();
assert.equal(await report.isVisible(),false);
assert.doesNotMatch(await report.textContent(),/AMD/);
assert.equal(await page.evaluate(()=>JSON.parse(localStorage['pf:practice']).replay.index),34);
await page.getByRole('button', {name: 'Outlook', exact: true}).click();
await page.getByRole('button', {name: /^VOO: \d+% chance of a rise/}).waitFor();
await page.getByRole('button', {name: 'News', exact: true}).click();
await see('Bitcoin steadies');
assert.equal(calls, before, 'the offline app must not have needed the network');

// News asks at most once a minute, so make the saved copy look older.
await page.evaluate(() => { const n = JSON.parse(localStorage['pf:news']); n.fetchedAt -= 3_600_000; localStorage['pf:news'] = JSON.stringify(n); });
await page.reload();
lead = 'Bitcoin jumps while you were away';
btc = 50000;
await new Promise(resolve => server.listen(port, resolve));
const start = Date.now();
await context.setOffline(false);
await see('Bitcoin jumps while you were away');
const took = Date.now() - start;
await page.getByRole('button', {name: 'Portfolio', exact: true}).click();
await see('$30,000.00');
assert.match(await status(), /^(Updated|Market closed)/);
await shot('7-reconnected');

// A new version arrives in the background and is there the next time the app opens. Saved data stays.
const html = new URL('index.html', root), stamp = () => execFileSync('node', [fileURLToPath(new URL('tools/stamp.mjs', root))]);
await writeFile(html, (await readFile(html, 'utf8')).replace('<title>Portfolio<', '<title>Newer<'));
stamp();
const look = () => page.evaluate(async () => { (await navigator.serviceWorker.ready).update().catch(() => {}); });
const bar = page.locator('#load');
// Hold one real app file until progress is visible. Exercise both failure
// and recovery independently of request order and runner speed.
heldDownload = new Promise(resolve=>{releaseDownload=resolve;});
await look();
await page.locator('#load[data-on]:not([aria-hidden=true])[aria-label^="Downloading"]').waitFor();
releaseDownload(false);
await page.locator('#load:not([data-on])').waitFor({state: 'attached'});
await page.waitForTimeout(1000);
assert.equal(await page.locator('#note').isVisible(), false);
heldDownload = new Promise(resolve=>{releaseDownload=resolve;});
await writeFile(html, (await readFile(html, 'utf8')) + '\n');
stamp();
await look();
await page.locator('#load[data-on]:not([aria-hidden=true])[aria-label^="Downloading"]').waitFor();
await page.waitForFunction(() => Number(document.querySelector('#load').ariaValueNow) >= 40);
await shot('7b-updating');
assert.ok(Number(await bar.getAttribute('aria-valuenow')) < 100);
assert.match(await status(), /^(Updated|Market closed)/, 'the age of the prices must stay on screen');
releaseDownload(true);
await see('New version ready', 10_000);
assert.deepEqual([...refreshes].map(u=>u.split('?')[0]),['/portfolio/index.html','/portfolio/index.html'],'only the edited HTML is fetched for each attempted release');
await page.waitForTimeout(500);
await shot('7c-ready');
heldDownload = null;
await page.getByRole('button', {name: 'Reload'}).click();
await page.waitForFunction(() => document.title === 'Newer');
assert.equal(await page.title(), 'Newer');
await see('$30,000.00');
assert.equal((await page.evaluate(() => caches.keys())).length, 1, 'the old version must be cleared away');

// What someone installing it today sees.
const clean = await browser.newContext({viewport: {width: 393, height: 852}, deviceScaleFactor: 2, colorScheme: process.env.SCHEME ?? 'light'});
await clean.route(u => u.hostname !== 'localhost', r => r.abort());
clean.setDefaultTimeout(4000);
const first = await clean.newPage();
first.on('pageerror', e => errors.push(String(e)));
await first.goto(url);
await first.getByRole('button', {name: /^SCCO/}).waitFor();
if (process.env.SHOTS) await first.screenshot({path: `${process.env.SHOTS}/8-new.png`});
await first.getByRole('button', {name: 'Settings'}).click();
await first.getByText('21 of 31 on').click();
const marketWatch = first.getByRole('checkbox', {name: 'MarketWatch'});
await first.evaluate(() => document.fonts.ready);
await marketWatch.evaluate(el => el.scrollIntoView({block:'center',behavior:'instant'}));
await marketWatch.check();
await first.getByText('22 of 31 on').waitFor();
if (process.env.SHOTS) { await first.evaluate(() => scrollBy(0, 200)); await first.screenshot({path: `${process.env.SHOTS}/9-sources.png`}); }
await first.getByRole('button', {name: 'Use the recommended sources'}).click();
await first.getByText('21 of 31 on').waitFor();
await clean.close();

const wide = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
assert.equal(wide, false, 'nothing may overflow sideways');
const keys = await page.evaluate(async () => [Object.keys(localStorage), await caches.keys()]);
assert.ok(keys[0].every(k => k.startsWith('pf:')) && keys[1].every(k => k.startsWith('pf-')), JSON.stringify(keys));
assert.deepEqual(errors, []);
console.log(`Passed. News and prices were updated ${took} ms after reconnecting.`);
await browser.close();
server.close();
await rm(root, {recursive: true});
