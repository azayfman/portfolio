// Runs the real app in a browser with made-up prices: load, lose the connection, reopen, reconnect.
// Needs Playwright. SHOTS=<folder> also saves screenshots.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
const {chromium} = createRequire(import.meta.url)('playwright');

const root = new URL('../', import.meta.url), types = {html: 'text/html', js: 'text/javascript', css: 'text/css', png: 'image/png', webmanifest: 'application/manifest+json'};
let served = 0;
// Served from a subfolder, as GitHub Pages does.
const server = createServer(async (req, res) => {
  served++;
  const path = new URL(req.url, 'http://x').pathname.replace('/portfolio/', '') || 'index.html';
  try { const body = await readFile(new URL(path, root)); res.writeHead(200, {'content-type': types[path.split('.').pop()] ?? 'text/plain'}).end(body); }
  catch { res.writeHead(404).end(); }
});
await new Promise(r => server.listen(0, r));
const url = `http://localhost:${server.address().port}/portfolio/`;

const browser = await chromium.launch();
const context = await browser.newContext({viewport: {width: 393, height: 852}, deviceScaleFactor: 2, hasTouch: true, colorScheme: process.env.SCHEME ?? 'light'});
context.setDefaultTimeout(4000);
let btc = 47000, calls = 0;
const cors = {'access-control-allow-origin': '*'};
await context.route('https://api.exchange.coinbase.com/**', r => { calls++; return r.fulfill({headers: cors, json: {open: '46000', high: '48000', low: '45000', last: String(btc)}}); });
await context.route('https://finnhub.io/**', r => { calls++; return new URL(r.request().url()).searchParams.get('token') === 'good'
  ? r.fulfill({headers: cors, json: {c: 500, pc: 505, o: 504, h: 506, l: 499, t: 1700000000}}) : r.fulfill({status: 401, headers: cors, json: {error: 'Invalid API key.'}}); });
let page = await context.newPage();
const errors = [];
const watch = p => { p.on('pageerror', e => errors.push(String(e))); p.on('console', m => { if (m.type() === 'error' && !/401|ERR_INTERNET_DISCONNECTED/.test(m.text())) errors.push(m.text()); }); };
watch(page);
const shot = name => process.env.SHOTS && page.screenshot({path: `${process.env.SHOTS}/${name}.png`});
const see = (text, timeout = 3000) => page.getByText(text).first().waitFor({timeout});
const status = () => page.locator('#status-text').textContent();

await page.goto(url);
await see('$47,000.00');
await see('Needs a Finnhub key');
await shot('1-first-open');

await page.getByRole('button', {name: 'Add the key'}).click();
await page.getByLabel('Finnhub key').fill('bad');
await page.getByRole('button', {name: 'Save key'}).click();
await see('Finnhub refused this key');
await page.getByLabel('Finnhub key').fill('good');
await page.getByRole('button', {name: 'Save key'}).click();
await see('Saved. Stock prices are working.');
await shot('2-settings');

await page.getByRole('button', {name: 'Portfolio', exact: true}).click();
await page.getByRole('button', {name: 'Add a holding'}).click();
await page.getByRole('radio', {name: 'Crypto'}).check();
await page.getByLabel('Symbol').fill('btc');
await page.locator('#sheet .primary').click();
await see('BTC is already on your list');
await page.getByRole('radio', {name: 'Stock or ETF'}).check();
await page.getByLabel('Symbol').fill('voo');
await page.getByLabel('Amount you own').fill('10');
await page.getByLabel('Average cost').fill('400');
await shot('3-add');
await page.locator('#sheet .primary').click();
await see('$5,000.00');
await page.getByRole('button', {name: 'Watchlist'}).click();
await page.getByRole('button', {name: /^BTC/}).click();
await page.getByLabel('Amount you own').fill('0.5');
await shot('4-detail');
await page.getByRole('button', {name: 'Save', exact: true}).click();
await page.getByRole('button', {name: 'Portfolio', exact: true}).click();
await see('$28,500.00');
await see('+$1,000.00 (+25.00%)');
await shot('5-portfolio');

// Lose the connection, close the app, and open it again from nothing.
await page.evaluate(() => navigator.serviceWorker.ready);
await context.setOffline(true);
await see(/^Offline\. Prices from/);
await page.close();
const before = [served, calls];
page = await context.newPage();
watch(page);
await page.goto(url);
await see('$28,500.00');
await see(/^Offline\. Prices from/);
await shot('6-reopened-offline');
assert.deepEqual([served, calls], before, 'the offline app must not have needed the network');

btc = 50000;
const start = Date.now();
await context.setOffline(false);
await see('$30,000.00');
const took = Date.now() - start;
assert.match(await status(), /^Updated/);
await shot('7-reconnected');

const wide = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
assert.equal(wide, false, 'nothing may overflow sideways');
const keys = await page.evaluate(async () => [Object.keys(localStorage), await caches.keys()]);
assert.ok(keys[0].every(k => k.startsWith('pf:')) && keys[1].every(k => k.startsWith('pf-')), JSON.stringify(keys));
assert.deepEqual(errors, []);
console.log(`Passed. Prices were updated ${took} ms after reconnecting.`);
await browser.close();
server.close();
