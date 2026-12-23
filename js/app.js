import {createStore, cleanSymbol, cleanAmount, idOf} from './store.js';
import {getQuote} from './providers.js';
import {createSync} from './sync.js';
import {isHeld, position, totals, money, price, change, percent, tone, when} from './math.js';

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
const sync = createSync({store, getQuote, isOnline: online, isVisible: visible, onChange: render});

const TITLES = {portfolio: 'Portfolio', watchlist: 'Watchlist', settings: 'Settings'};
let tab = TITLES[store.state.tab] ? store.state.tab : 'watchlist', drawn = null;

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

function row(item, {held}) {
  const quote = store.quotes[item.id], p = held && position(item, quote), note = rowNote(item, quote);
  const move = quote?.prev ? quote.price - quote.prev : null;
  const under = held ? count(item)
    : item.type === 'crypto' ? 'Crypto' : 'Stock or ETF';
  return el('li', {}, el('button', {type: 'button', class: 'row', onclick: () => openItem(item.id)},
    el('span', {class: 'who'}, el('b', {}, item.symbol), el('small', {}, note ?? under)),
    el('span', {class: 'figures'},
      el('b', {}, quote ? (held ? money(p.value) : price(quote.price)) : '\u2013'),
      move === null ? null : el('small', {class: tone(move)}, held ? `${change(p.day)} (${percent(move, quote.prev)})` : percent(move, quote.prev)))));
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
  return [keyNotice(),
    el('section', {class: 'total'},
      el('p', {class: 'label'}, 'Total value'),
      el('p', {class: 'sum'}, priced ? money(t.value) : '\u2013'),
      el('dl', {class: 'pair'},
        el('div', {}, el('dt', {}, 'Day change'), el('dd', {class: tone(t.day)}, t.dayBase ? `${change(t.day)} (${percent(t.day, t.dayBase)})` : '\u2013')),
        el('div', {}, el('dt', {}, 'Total gain'), el('dd', {class: tone(t.gain)}, t.paid ? `${change(t.gain)} (${percent(t.gain, t.paid)})` : '\u2013'))),
      gaps.length ? el('p', {class: 'fine'}, gaps.join(' ')) : null),
    el('ul', {class: 'list'}, [...items].sort((a, b) => value(b) - value(a)).map(i => row(i, {held: true})))];
}

function watchlistView() {
  if (!store.state.items.length) {
    return [el('section', {class: 'empty'}, el('h2', {}, 'Nothing here yet'),
      el('p', {}, 'Add a stock, ETF or coin to follow its price.'),
      el('button', {type: 'button', class: 'primary', onclick: () => openAdd()}, 'Add a symbol'))];
  }
  return [keyNotice(), el('ul', {class: 'list'}, store.state.items.map(i => row(i, {held: false})))];
}

// ---- settings ----
function settingsView() {
  const input = el('input', {id: 'key', type: 'text', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', placeholder: 'Paste your key'});
  input.value = store.state.key;
  const said = el('p', {class: 'fine', role: 'status'});
  async function save(event) {
    event.preventDefault();
    store.set({key: input.value.trim()});
    sync.problems = {};
    said.textContent = !store.state.key ? 'Key removed.' : online() ? 'Checking the key.' : 'Saved. It will be used when you connect.';
    await sync.wake();
    if (!store.state.key || !online()) return;
    const stocks = store.state.items.filter(i => i.type === 'stock');
    said.textContent = !stocks.length ? 'Saved.'
      : stocks.some(i => sync.problems[i.id] === 'key') ? 'Finnhub refused this key. Check that all of it was copied.'
      : stocks.some(i => sync.problems[i.id] === 'network') ? "Saved, but Finnhub can't be reached right now."
      : 'Saved. Stock prices are working.';
  }
  return [
    el('section', {class: 'card'}, el('h2', {}, 'Stock prices'),
      el('p', {}, 'Finnhub supplies US stock and ETF prices with a free personal key. ',
        el('a', {href: 'https://finnhub.io/register', target: '_blank', rel: 'noopener'}, 'Get a key from Finnhub'), ', then paste it here.'),
      el('form', {onsubmit: save}, el('label', {for: 'key'}, 'Finnhub key'), input, el('button', {class: 'primary'}, 'Save key')),
      said,
      el('p', {class: 'fine'}, 'The key stays on this device and is only sent to Finnhub. Mutual funds and most non-US listings are not covered.')),
    el('section', {class: 'card'}, el('h2', {}, 'Crypto prices'), el('p', {}, 'Coinbase supplies these. No key needed.')),
    el('section', {class: 'card'}, el('h2', {}, 'Your data'),
      el('p', {}, 'Your symbols, holdings and last prices are kept on this device only. Removing the app from your Home Screen deletes them.')),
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
    el('button', {type: 'button', onclick: () => sheet.close()}, 'Close')), ...content);
  if (!sheet.open) sheet.showModal();
}
sheet.addEventListener('input', () => sheet.querySelector('.error')?.replaceChildren());
sheet.addEventListener('click', e => { if (e.target === sheet) sheet.close(); });

function readAmounts(error) {
  const shares = cleanAmount($('shares').value), cost = cleanAmount($('cost').value);
  if (shares === undefined || cost === undefined) { error.textContent = 'Use plain numbers for the amount and cost, such as 12.5.'; return null; }
  return {shares: shares || null, cost};
}
const amountFields = item => [
  ...field('shares', 'Amount you own (optional)', {inputmode: 'decimal', placeholder: 'Leave blank to only watch it'}, item?.shares),
  ...field('cost', 'Average cost for each one, in US dollars (optional)', {inputmode: 'decimal'}, item?.cost)];

function openAdd() {
  const error = el('p', {class: 'error', role: 'alert'});
  const choice = (value, label, on) => el('label', {class: 'choice'}, el('input', {type: 'radio', name: 'type', value, checked: on}), el('span', {}, label));
  const form = el('form', {onsubmit: event => {
    event.preventDefault();
    const type = form.elements.type.value, symbol = cleanSymbol(type, $('symbol').value);
    if (!symbol) { error.textContent = 'Enter a ticker symbol, such as AAPL or BTC.'; return; }
    if (store.find(idOf(type, symbol))) { error.textContent = `${symbol} is already on your list. Tap it there to change it.`; return; }
    const amounts = readAmounts(error);
    if (!amounts) return;
    store.add(type, symbol, amounts.shares, amounts.cost);
    sheet.close();
    render();
    sync.wake();
  }},
  el('fieldset', {class: 'choices'}, el('legend', {}, 'Type'), choice('stock', 'Stock or ETF', true), choice('crypto', 'Crypto')),
  field('symbol', 'Symbol', {autocapitalize: 'characters', autocorrect: 'off', spellcheck: 'false', placeholder: 'AAPL'}),
  amountFields(), error, el('button', {class: 'primary'}, 'Add'));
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
  openSheet(item.symbol, facts,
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
addEventListener('offline', () => sync.offline());
// iOS freezes a web app in the background, so catch up when it is opened again.
const reopened = () => { if (visible() && !(sync.status === 'live' && Date.now() - store.state.syncedAt < 10_000)) sync.wake(); };
document.addEventListener('visibilitychange', reopened);
addEventListener('pageshow', e => { if (e.persisted) reopened(); });

render(); // saved prices first, before any network
sync.wake();
navigator.storage?.persist?.().catch(() => {});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
