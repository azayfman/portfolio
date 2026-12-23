import {createStore, cleanSymbol, cleanAmount, idOf, makeBackup, readBackup} from './store.js';
import {getQuote, getHistory, searchStocks, listCoins, matchCoins} from './providers.js';
import {createSync} from './sync.js';
import {createBackfill} from './backfill.js';
import {lineChart, sparkline, inRange, RANGES} from './chart.js';
import {isHeld, position, totals, series, holdingsSeries, sorted, money, price, rough, change, percent, tone, when} from './math.js';

const $ = id => document.getElementById(id);
// Builds elements with text only, so nothing typed or downloaded can become markup.
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k === 'class') node.className = v;
    else node.setAttribute(k, v === true ? '' : v);
  }
  node.append(...children.flat().filter(c => c !== null && c !== undefined));
  return node;
}

const store = createStore(localStorage);
const online = () => navigator.onLine !== false;
const visible = () => document.visibilityState === 'visible';
const sync = createSync({store, getQuote, isOnline: online, isVisible: visible, onChange: soon, onLive: () => backfill.run()});
const backfill = createBackfill({store, getHistory, onChange: soon});

const TITLES = {portfolio: 'Portfolio', watchlist: 'Watchlist', settings: 'Settings'};
let tab = TITLES[store.state.tab] ? store.state.tab : 'watchlist', drawn = null;

// Several prices can land together, so they share one redraw.
let waiting = false;
function soon() {
  if (waiting) return;
  waiting = true;
  setTimeout(() => { waiting = false; render(); }, 30);
}
// With amounts hidden, anything that reveals how much is owned shows as dots. Prices and percentages stay.
const own = text => store.state.hidden ? '\u2022\u2022\u2022\u2022' : text;

// A row of buttons where one is on.
function chips(label, options, current, pick) {
  return el('div', {class: 'chips', role: 'group', 'aria-label': label}, options.map(([value, text]) =>
    el('button', {type: 'button', 'aria-pressed': String(value === current), onclick: () => pick(value)}, text)));
}
function chartWithRanges(points, format, short, label, redraw) {
  const {range} = store.state;
  return el('div', {class: 'chart-box'}, lineChart(inRange(points, range), {format, short, label, onIdle: soon}),
    chips('Chart range', Object.keys(RANGES).map(r => [r, r]), range, r => { store.set({range: r}); redraw(); }));
}

// ---- status line ----
function statusText() {
  const at = store.state.syncedAt, from = at ? when(at) : null;
  if (store.saveFailed) return "This device's storage is full, so changes aren't being saved";
  if (sync.status === 'offline') return from ? `Offline. Prices from ${from}` : 'Offline. Prices load when you connect';
  if (sync.status === 'unreachable') return from ? `Can't reach prices, retrying. Showing ${from}` : "Can't reach prices, retrying";
  if (sync.status === 'updating') return from ? `Updating. Last update ${from}` : 'Updating';
  return from ? `Updated ${from}` : 'Connected';
}

// ---- lists ----
function keyNotice() {
  if (!store.state.items.some(i => i.type === 'stock' && sync.problems[i.id] === 'key')) return null;
  return el('section', {class: 'notice'},
    el('p', {}, store.state.key ? 'Finnhub refused your key, so stock prices are not updating.' : 'Stock prices need a free Finnhub key. Crypto works without one.'),
    el('button', {type: 'button', class: 'primary', onclick: () => go('settings')}, store.state.key ? 'Check the key' : 'Add the key'));
}

const count = i => `${i.shares.toLocaleString('en-US', {maximumFractionDigits: 8})} ${i.type === 'crypto' ? i.symbol : i.shares === 1 ? 'share' : 'shares'}`;

function rowNote(item, quote) {
  const problem = sync.problems[item.id];
  if (problem === 'unknown') return 'Symbol not found';
  if (!quote) return problem === 'key' ? 'Needs a Finnhub key' : 'No price yet';
  // The status line gives the time for the list. A row says so when its own price is older than that.
  if ((store.state.syncedAt ?? 0) - quote.fetchedAt > 120_000) return `Price from ${when(quote.fetchedAt)}`;
  return null;
}

function row(item, {held, total}) {
  const quote = store.quotes[item.id], p = held && position(item, quote), note = rowNote(item, quote);
  const move = quote?.prev ? quote.price - quote.prev : null;
  const share = held && p && total ? `${Math.round(p.value / total * 100)}% of total` : null;
  const under = held ? [store.state.hidden ? null : count(item), share].filter(Boolean).join(', ') || item.name
    : item.name ?? (item.type === 'crypto' ? 'Crypto' : 'Stock or ETF');
  const points = held ? null : series(item, store.history[item.id], quote);
  return el('li', {}, el('button', {type: 'button', class: 'row', onclick: () => openItem(item.id)},
    el('span', {class: 'who'}, el('b', {}, item.symbol), el('small', {}, note ?? under)),
    points ? sparkline(inRange(points, '1M')) : null,
    el('span', {class: 'figures'},
      el('b', {}, quote ? (held ? own(money(p.value)) : price(quote.price)) : '\u2013'),
      move === null ? null : el('small', {class: tone(move)}, held && !store.state.hidden ? `${change(p.day)} (${percent(move, quote.prev)})` : percent(move, quote.prev)))));
}

// Why a chart is missing, in the order worth fixing.
function chartGap(items) {
  if (items.some(i => i.type === 'stock' && !store.history[i.id])) {
    if (!store.state.chartKey) return 'Stock charts need a free Twelve Data key, which you can add in Settings.';
    if (backfill.problem === 'key') return 'Twelve Data refused your key. Check it in Settings.';
    if (backfill.problem === 'limit') return "Twelve Data's free limit was reached. The rest will load shortly.";
  }
  return sync.status === 'offline' ? 'The chart will load when you connect.' : 'Collecting past prices.';
}

function portfolioView() {
  const items = store.state.items.filter(isHeld);
  if (!items.length) {
    return [el('section', {class: 'empty'}, el('h2', {}, 'No holdings yet'),
      el('p', {}, 'Add something you own, with how much of it you have, to see its value here.'),
      el('button', {type: 'button', class: 'primary', onclick: () => openAdd()}, 'Add a holding'))];
  }
  const t = totals(items, store.quotes), priced = t.held - t.unpriced, value = i => position(i, store.quotes[i.id])?.value ?? -1;
  const gaps = [];
  if (t.unpriced && priced) gaps.push(`${t.unpriced} of ${t.held} holdings have no price yet and are not in the total.`);
  if (t.uncosted && t.paid) gaps.push('Total gain only counts holdings with a cost.');
  if (t.crypto && t.dayBase) gaps.push('Day change covers the last 24 hours for crypto.');
  const both = (amount, base) => store.state.hidden ? percent(amount, base) : `${change(amount)} (${percent(amount, base)})`;
  const past = holdingsSeries(items, store.history, store.quotes);
  return [keyNotice(),
    el('section', {class: 'total'},
      el('div', {class: 'line'}, el('p', {class: 'label'}, 'Total value'),
        el('button', {type: 'button', class: 'quiet', onclick: () => { store.set({hidden: !store.state.hidden}); render(); }}, store.state.hidden ? 'Show amounts' : 'Hide amounts')),
      el('p', {class: 'sum'}, priced ? own(money(t.value)) : '\u2013'),
      el('dl', {class: 'pair'},
        el('div', {}, el('dt', {}, 'Day change'), el('dd', {class: tone(t.day)}, t.dayBase ? both(t.day, t.dayBase) : '\u2013')),
        el('div', {}, el('dt', {}, 'Total gain'), el('dd', {class: tone(t.gain)}, t.paid ? both(t.gain, t.paid) : '\u2013'))),
      gaps.length ? el('p', {class: 'fine'}, gaps.join(' ')) : null),
    el('section', {class: 'card'}, el('h2', {}, 'What you hold now, over time'),
      past ? chartWithRanges(past, v => own(money(v)), v => own(rough(v)), 'Past value of your current holdings', render) : el('p', {class: 'fine'}, chartGap(items)),
      past ? el('p', {class: 'fine'}, "Today's amounts at past prices. It doesn't know when you bought or sold.") : null),
    el('ul', {class: 'list'}, [...items].sort((a, b) => value(b) - value(a)).map(i => row(i, {held: true, total: t.value})))];
}

function watchlistView() {
  if (!store.state.items.length) {
    return [el('section', {class: 'empty'}, el('h2', {}, 'Nothing here yet'),
      el('p', {}, 'Add a stock, ETF or coin to follow its price.'),
      el('button', {type: 'button', class: 'primary', onclick: () => openAdd()}, 'Add a symbol'))];
  }
  const {items, sort} = store.state;
  return [keyNotice(),
    items.length > 2 ? chips('Order', [['added', 'As added'], ['move', 'Biggest move'], ['name', 'A to Z']], sort, how => { store.set({sort: how}); render(); }) : null,
    el('ul', {class: 'list'}, sorted(items, store.quotes, sort).map(i => row(i, {held: false})))];
}

// ---- settings ----
function keyForm(id, label, value, save) {
  const input = el('input', {id, type: 'text', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', placeholder: 'Paste your key'});
  input.value = value;
  const said = el('p', {class: 'fine', role: 'status'});
  return [el('form', {onsubmit: async event => {
    event.preventDefault();
    const key = input.value.trim();
    said.textContent = !key ? 'Key removed.' : online() ? 'Checking the key.' : 'Saved. It will be used when you connect.';
    const result = await save(key);
    if (key && online()) said.textContent = result;
  }}, el('label', {for: id}, label), input, el('button', {class: 'primary'}, 'Save key')), said];
}

async function saveQuoteKey(key) {
  store.set({key});
  sync.problems = {};
  await sync.wake();
  const stocks = store.state.items.filter(i => i.type === 'stock').map(i => sync.problems[i.id]);
  if (stocks.includes('key')) return 'Finnhub refused this key. Check that all of it was copied.';
  if (stocks.includes('network')) return "Saved, but Finnhub can't be reached right now.";
  return stocks.length ? 'Saved. Stock prices are working.' : 'Saved.';
}

async function saveChartKey(chartKey) {
  store.set({chartKey});
  backfill.reset();
  await backfill.run();
  if (backfill.problem === 'key') return 'Twelve Data refused this key. Check that all of it was copied.';
  if (backfill.problem === 'network') return "Saved, but Twelve Data can't be reached right now.";
  return 'Saved. Charts load a few at a time.';
}

const link = (href, text) => el('a', {href, target: '_blank', rel: 'noopener'}, text);

async function saveBackup(said) {
  const name = `portfolio-${new Date().toLocaleDateString('en-CA')}.json`, file = new File([makeBackup(store.state.items)], name, {type: 'application/json'});
  try {
    // On a phone the share sheet offers "Save to Files".
    if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({files: [file]})) return await navigator.share({files: [file]});
  } catch (error) {
    if (error.name === 'AbortError') return; // closed the share sheet
  }
  const url = URL.createObjectURL(file);
  el('a', {href: url, download: name}).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  said.textContent = `Saved as ${name}.`;
}

async function loadBackup(input, said) {
  const file = input.files[0];
  if (!file) return;
  const items = readBackup(await file.text());
  input.value = '';
  if (!items) { said.textContent = "That file isn't a backup from this app. Nothing was changed."; return; }
  const list = n => `${n} ${n === 1 ? 'symbol' : 'symbols'}`;
  if (!confirm(`Replace the ${list(store.state.items.length)} here with the ${list(items.length)} in this backup?`)) return;
  store.replace(items);
  said.textContent = `Restored ${list(items.length)}.`;
  sync.wake();
}

function settingsView() {
  const said = el('p', {class: 'fine', role: 'status'});
  const picker = el('input', {type: 'file', accept: '.json,application/json', hidden: true, onchange: () => loadBackup(picker, said)});
  return [
    el('section', {class: 'card'}, el('h2', {}, 'Stock prices'),
      el('p', {}, 'Finnhub supplies US stock and ETF prices with a free personal key. ', link('https://finnhub.io/register', 'Get a key from Finnhub'), ', then paste it here.'),
      keyForm('key', 'Finnhub key', store.state.key, saveQuoteKey),
      el('p', {class: 'fine'}, 'Mutual funds and most non-US listings are not covered.')),
    el('section', {class: 'card'}, el('h2', {}, 'Stock charts (optional)'),
      el('p', {}, 'Finnhub charges for past prices, so stock charts come from Twelve Data, with its own free key. ', link('https://twelvedata.com/register', 'Get a key from Twelve Data'), '.'),
      keyForm('chart-key', 'Twelve Data key', store.state.chartKey, saveChartKey)),
    el('section', {class: 'card'}, el('h2', {}, 'Crypto'), el('p', {}, 'Coinbase supplies crypto prices and charts. No key needed.')),
    el('section', {class: 'card'}, el('h2', {}, 'Your data'),
      el('p', {}, 'Your symbols, amounts and keys are kept on this device. Each key is only sent to the service it belongs to. Removing the app from your Home Screen deletes everything, so keep a backup.'),
      el('div', {class: 'pair-buttons'},
        el('button', {type: 'button', class: 'secondary', onclick: () => saveBackup(said)}, 'Save a backup'),
        el('button', {type: 'button', class: 'secondary', onclick: () => picker.click()}, 'Restore a backup')),
      picker, said,
      el('p', {class: 'fine'}, 'Backups hold your symbols and amounts, not your keys.')),
  ];
}

// ---- add and edit sheet ----
const sheet = $('sheet');
function field(id, label, props = {}, value = '') {
  const input = el('input', {id, type: 'text', autocomplete: 'off', ...props});
  input.value = value ?? '';
  return [el('label', {for: id}, label), input];
}
function openSheet(title, ...content) {
  sheet.replaceChildren(el('div', {class: 'sheet-top'}, el('h2', {id: 'sheet-title'}, title),
    el('button', {type: 'button', onclick: () => sheet.close()}, 'Close')), ...content.filter(Boolean));
  if (!sheet.open) sheet.showModal();
}
sheet.addEventListener('input', () => sheet.querySelector('.error')?.replaceChildren());
sheet.addEventListener('close', () => sheet.replaceChildren());
sheet.addEventListener('click', e => { if (e.target === sheet) sheet.close(); });

function readAmounts(error) {
  const shares = cleanAmount($('shares').value), cost = cleanAmount($('cost').value);
  if (shares === undefined || cost === undefined) { error.textContent = 'Use plain numbers for the amount and cost, such as 12.5.'; return null; }
  return {shares: shares || null, cost};
}
const amountFields = item => [
  ...field('shares', 'Amount you own (optional)', {inputmode: 'decimal', placeholder: 'Leave blank to only watch it'}, item?.shares),
  ...field('cost', 'Average cost for each one, in US dollars (optional)', {inputmode: 'decimal'}, item?.cost)];

// Suggestions while typing. Coins come from a list saved on the device; stocks are looked up by Finnhub.
async function suggest(type, text, signal) {
  if (type === 'stock') return store.state.key && online() ? searchStocks(text, {key: store.state.key, signal}) : [];
  if (online() && Date.now() - (store.coins?.fetchedAt ?? 0) > 7 * 86_400_000) {
    try { store.saveCoins(await listCoins(signal), Date.now()); } catch (error) { if (!store.coins) throw error; }
  }
  return matchCoins(store.coins?.list ?? [], text);
}

function openAdd() {
  const error = el('p', {class: 'error', role: 'alert'}), found = el('ul', {class: 'found', 'aria-label': 'Matches'});
  const choice = (value, label, on) => el('label', {class: 'choice'}, el('input', {type: 'radio', name: 'type', value, checked: on, onchange: search}), el('span', {}, label));
  let matches = [], timer, looking;
  function search() {
    clearTimeout(timer);
    looking?.abort();
    found.replaceChildren();
    matches = [];
    const text = $('symbol').value.trim(), type = form.elements.type.value, mine = looking = new AbortController();
    if (!text) return;
    timer = setTimeout(async () => {
      const results = await suggest(type, text, mine.signal).catch(() => []);
      if (looking !== mine || mine.signal.aborted) return;
      matches = results.filter(m => cleanSymbol(type, m.symbol));
      found.replaceChildren(...matches.slice(0, 5).map(m => el('li', {}, el('button', {type: 'button', onclick: () => {
        $('symbol').value = m.symbol;
        matches = [m];
        found.replaceChildren();
        $('shares').focus();
      }}, el('b', {}, m.symbol), el('small', {}, m.name)))));
    }, type === 'stock' ? 300 : 50);
  }
  const form = el('form', {onsubmit: event => {
    event.preventDefault();
    const type = form.elements.type.value, symbol = cleanSymbol(type, $('symbol').value);
    if (!symbol) { error.textContent = 'Enter a ticker symbol, such as AAPL or BTC.'; return; }
    if (store.find(idOf(type, symbol))) { error.textContent = `${symbol} is already on your list. Tap it there to change it.`; return; }
    const amounts = readAmounts(error);
    if (!amounts) return;
    const name = matches.find(m => m.symbol === symbol)?.name ?? (type === 'crypto' ? store.coins?.list.find(c => c.symbol === symbol)?.name : null);
    store.add(type, symbol, {...amounts, name});
    sheet.close();
    render();
    sync.wake();
  }},
  el('fieldset', {class: 'choices'}, el('legend', {}, 'Type'), choice('stock', 'Stock or ETF', true), choice('crypto', 'Crypto')),
  field('symbol', store.state.key ? 'Name or symbol' : 'Symbol', {autocapitalize: 'characters', autocorrect: 'off', spellcheck: 'false', placeholder: 'AAPL', oninput: search}),
  found, amountFields(), error, el('button', {class: 'primary'}, 'Add'));
  openSheet('Add', form);
}

function openItem(id) {
  const item = store.find(id), q = store.quotes[id], crypto = item.type === 'crypto';
  const error = el('p', {class: 'error', role: 'alert'});
  const fact = (name, value) => el('div', {}, el('dt', {}, name), el('dd', {}, value === null || value === undefined ? '\u2013' : price(value)));
  const facts = !q ? el('p', {}, rowNote(item, q)) : el('div', {},
    el('p', {class: 'sum small'}, price(q.price)),
    q.prev ? el('p', {class: tone(q.price - q.prev)}, `${change(q.price - q.prev, q.price < 1)} (${percent(q.price - q.prev, q.prev)}) ${crypto ? 'in 24 hours' : 'since the previous close'}`) : null,
    el('dl', {class: 'facts'}, crypto ? null : fact('Open', q.open), fact(crypto ? '24-hour high' : 'High', q.high), fact(crypto ? '24-hour low' : 'Low', q.low),
      fact(crypto ? '24 hours ago' : 'Previous close', q.prev)),
    el('p', {class: 'fine'}, `Price as of ${when(q.at)}`));
  const past = series(item, store.history[id], q), chart = el('div', {class: 'past'});
  function draw() {
    chart.replaceChildren(past ? chartWithRanges(past, price, rough, `Past price of ${item.symbol}`, draw)
      : el('p', {class: 'fine'}, sync.problems[id] === 'unknown' ? '' : chartGap([item])));
  }
  draw();
  openSheet(item.symbol, item.name ? el('p', {class: 'fine'}, item.name) : null, facts, chart,
    el('form', {onsubmit: event => {
      event.preventDefault();
      const amounts = readAmounts(error);
      if (!amounts) return;
      store.edit(id, amounts);
      sheet.close();
      render();
    }}, amountFields(item), error, el('button', {class: 'primary'}, 'Save')),
    el('button', {type: 'button', class: 'danger', onclick: () => {
      if (isHeld(item) && !confirm(`Remove ${item.symbol} and the amount you own?`)) return;
      store.remove(id);
      sheet.close();
      render();
    }}, `Remove ${item.symbol}`));
}

// ---- page ----
const VIEWS = {portfolio: portfolioView, watchlist: watchlistView, settings: settingsView};
function render() {
  $('status').dataset.tone = store.saveFailed ? 'unreachable' : sync.status;
  if ($('status-text').textContent !== statusText()) $('status-text').textContent = statusText();
  // Settings holds a text box, so a price arriving must not redraw it.
  if (tab === 'settings' && drawn === 'settings') return;
  if ($('view').querySelector('[data-busy]')) return; // a chart is being read; it asks for a redraw when done
  const focus = drawn === tab ? [...$('view').querySelectorAll('button')].indexOf(document.activeElement) : -1;
  $('title').textContent = TITLES[tab];
  $('add').hidden = tab === 'settings';
  for (const b of $('tabs').children) b.toggleAttribute('aria-current', b.dataset.tab === tab);
  $('view').replaceChildren(...VIEWS[tab]().filter(Boolean));
  if (focus >= 0) $('view').querySelectorAll('button')[focus]?.focus({preventScroll: true});
  if (drawn !== tab) scrollTo(0, 0);
  drawn = tab;
}
function go(next) { tab = next; store.set({tab}); render(); }

$('add').addEventListener('click', openAdd);
$('status').addEventListener('click', () => sync.wake());
$('tabs').addEventListener('click', e => { const b = e.target.closest('button'); if (b) go(b.dataset.tab); });

addEventListener('online', () => sync.wake());
addEventListener('offline', () => { backfill.stop(); sync.offline(); });
// iOS freezes a web app in the background, so catch up when it is opened again.
const reopened = () => { if (visible() && !(sync.status === 'live' && Date.now() - store.state.syncedAt < 10_000)) sync.wake(); };
document.addEventListener('visibilitychange', reopened);
addEventListener('pageshow', e => { if (e.persisted) reopened(); });

render(); // saved prices first, before any network
sync.wake();
navigator.storage?.persist?.().catch(() => {});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
