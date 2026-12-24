import {createStore, cleanSymbol, cleanAmount, idOf, MARKET, makeBackup, readBackup} from './store.js';
import {getQuote, getHistory, searchStocks, listCoins, matchCoins} from './providers.js';
import {createSync} from './sync.js';
import {createBackfill} from './backfill.js';
import {lineChart, sparkline, inRange, RANGES} from './chart.js';
import {outlook, isBondFund, verdict, trust, horizonName} from './outlook.js';
import {createNews, feedURL, headlines, ago, KINDS, OUTLETS, outletOn} from './news.js';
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
const sync = createSync({store, getQuote, isOnline: online, isVisible: visible, onChange: soon, onLive: () => { backfill.run(); news.run(); }});
const backfill = createBackfill({store, getHistory, onChange: soon});
const news = createNews({store, url: feedURL(location), onChange: soon});
function wake() { if (online()) news.run(true); return sync.wake(); }

const TITLES = {portfolio: 'Portfolio', watchlist: 'Watchlist', outlook: 'Outlook', news: 'News', settings: 'Settings'};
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
  if (!quote) return problem === 'key' ? null : 'No price yet'; // the notice above the list covers a missing key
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
  const worth = holdingsSeries(items, store.history, store.quotes);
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
      worth ? chartWithRanges(worth, v => own(money(v)), v => own(rough(v)), 'Past value of your current holdings', render) : el('p', {class: 'fine'}, chartGap(items)),
      worth ? el('p', {class: 'fine'}, "Today's amounts at past prices. It doesn't know when you bought or sold.") : null),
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

// ---- outlook ----
const past = item => series(item, store.history[item.id], store.quotes[item.id]);
const outlookFor = item => outlook(item, past(item), past(MARKET[item.type]));
const whole = n => n < .01 ? 'Under 1%' : `${Math.round(n * 100)}%`;
const HORIZONS = ['1 month', '3 months', '1 year'];
const pickHorizon = redraw => chips('How far ahead', HORIZONS.map((h, i) => [i, h]), store.state.horizon, i => { store.set({horizon: i}); redraw(); });
const RISKS = {low: 'Calmer than most', typical: 'Normal swings', high: 'Bigger swings than most'};

function noOutlook(item) {
  if (sync.problems[item.id] === 'unknown') return 'Symbol not found';
  if (isBondFund(item)) return 'Not made for bond funds';
  const points = past(item);
  if (points && past(MARKET[item.type])) return 'Too new to judge';
  if (item.type === 'stock' && !store.state.chartKey) return 'Needs a key';
  return sync.status === 'offline' ? 'Loads when you connect' : 'Collecting past prices';
}

function outlookView() {
  const {items, horizon} = store.state;
  if (!items.length) return watchlistView();
  const needsKey = !store.state.chartKey && items.some(i => i.type === 'stock');
  return [
    el('p', {class: 'fine'}, 'Estimates learned from up to 30 years of prices. They are good at judging risk and poor at calling direction, which is why most chances of a rise sit close together.'),
    needsKey ? el('section', {class: 'notice'}, el('p', {}, 'Stock estimates need past prices, which come with a free Twelve Data key.'),
      el('button', {type: 'button', class: 'primary', onclick: () => go('settings')}, 'Add the key')) : null,
    pickHorizon(render),
    el('ul', {class: 'list odds'},
      el('li', {class: 'head', 'aria-hidden': 'true'}, el('span', {}, ''), el('span', {}, 'Rise'), el('span', {}, 'Falls 10%')),
      items.map(item => {
        const o = outlookFor(item), h = o?.horizons[horizon] ?? o?.horizons[0]; // coins only have one month
        const note = !o ? noOutlook(item) : o.horizons.length === 1 && horizon ? '1-month estimate' : RISKS[o.risk];
        return el('li', {}, el('button', {type: 'button', class: 'row', onclick: () => openItem(item.id),
          'aria-label': h ? `${item.symbol}: ${whole(h.up)} chance of a rise, ${whole(h.fall10)} chance of falling 10% or more. ${note}` : `${item.symbol}: ${note}`},
        el('span', {class: 'who'}, el('b', {}, item.symbol), el('small', {}, note)),
        el('b', {}, h ? whole(h.up) : '\u2013'), el('b', {}, h ? whole(h.fall10).replace('Under ', '<') : '\u2013')));
      })),
    el('p', {class: 'fine'}, 'Tap one for the full picture and how well the estimate has tested. These are estimates, not financial advice.')];
}

function outlookSection(item) {
  const box = el('section', {class: 'outlook'});
  function draw() {
    const o = outlookFor(item);
    if (!o) { box.replaceChildren(el('h3', {}, 'Outlook'), el('p', {class: 'fine'}, item.type === 'stock' && !store.state.chartKey && !isBondFund(item) ? 'Needs a free Twelve Data key, which you can add in Settings.' : `${noOutlook(item)}.`)); return; }
    // Coins only have a one-month estimate.
    const h = o.horizons[store.state.horizon] ?? o.horizons[0], t = totals(store.state.items, store.quotes), mine = position(item, store.quotes[item.id]);
    const v = verdict(o, h, isHeld(item) && mine && t.value ? mine.value / t.value : 0), fact = (name, value) => el('div', {}, el('dt', {}, name), el('dd', {}, value));
    const kinds = {stock: 'stocks', fund: 'index funds', crypto: 'coins'}[o.kind];
    box.replaceChildren(el('h3', {}, `Outlook for ${horizonName(h.days)}`),
      ...(o.horizons.length > 1 ? [pickHorizon(draw)] : []),
      el('dl', {class: 'facts'},
        fact('Chance of ending higher', whole(h.up)), fact(`Usual for ${kinds}`, whole(h.usual)),
        fact('Chance of ending down 10% or more', whole(h.fall10)), fact('Chance of ending down 20% or more', whole(h.fall20)),
        fact('Likely range', `${percent(h.low, 1).replace(/\.\d+/, '')} to ${percent(h.high, 1).replace(/\.\d+/, '')}`)),
      el('div', {class: 'answer'}, el('p', {class: 'label'}, 'Good time to buy?'), el('h4', {}, v.title), el('p', {}, v.text)),
      el('details', {}, el('summary', {}, 'How far to trust this'), el('ul', {}, trust(o, h).map(line => el('li', {}, line)))),
      el('p', {class: 'fine'}, `From prices up to ${new Date(o.asOf).toLocaleDateString([], {month: 'short', day: 'numeric', timeZone: 'UTC'})}. An estimate, not financial advice.`));
  }
  draw();
  return box;
}

// ---- news ----
let shown = 40;
const story = n => el('li', {}, el('a', {class: 'story', href: n.u, target: '_blank', rel: 'noopener'}, el('b', {}, n.t),
  el('small', {}, `${n.s}${n.k === 'video' ? ' video' : ''}, ${ago(n.at)}`)));

function newsView() {
  const {newsKind} = store.state, list = headlines(store, newsKind), saved = store.news?.items?.length;
  const note = saved ? `Gathered ${when(store.news.made)} from the sources chosen in Settings. Headlines work offline. Full stories need a connection.` : null;
  const none = !saved ? (online() ? (news.failed ? "Headlines can't be reached right now. The app will keep trying." : 'Loading headlines.') : 'Headlines will load when you connect.')
    : newsKind === 'mine' ? 'No recent headlines mention anything on your list.' : 'Nothing recent from your sources. You can turn on more in Settings.';
  return [
    chips('Kind of news', KINDS, newsKind, k => { store.set({newsKind: k}); shown = 40; render(); scrollTo(0, 0); }),
    note ? el('p', {class: 'fine'}, note) : null,
    list.length ? el('ul', {class: 'list'}, list.slice(0, shown).map(story)) : el('section', {class: 'empty'}, el('p', {}, none)),
    list.length > shown ? el('button', {type: 'button', class: 'secondary', onclick: () => { shown += 40; render(); }}, 'Show more') : null];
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
  await wake();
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

function outletPicker() {
  const box = el('details', {}), count = () => OUTLETS.filter(o => outletOn(store.state.outlets, o.id)).length;
  const summary = el('summary', {}), label = () => { summary.textContent = `Choose sources: ${count()} of ${OUTLETS.length} on`; };
  function draw() {
    label();
    box.replaceChildren(summary, el('div', {class: 'switches'}, OUTLETS.map(o => el('label', {}, el('span', {}, o.name),
      el('input', {type: 'checkbox', checked: outletOn(store.state.outlets, o.id), onchange: event => {
        const outlets = {...store.state.outlets};
        if (event.target.checked === o.on) delete outlets[o.id]; else outlets[o.id] = event.target.checked;
        store.set({outlets});
        label();
      }})))),
    el('button', {type: 'button', class: 'secondary', onclick: () => { store.set({outlets: {}}); draw(); }}, 'Use the recommended sources'));
  }
  draw();
  return box;
}

function listCard() {
  const card = el('section', {class: 'card'}, el('h2', {}, 'Starter list'),
    el('p', {}, 'Three broad funds, the ten largest US companies, the largest in each other sector, and the two largest coins. They were picked by size, not as a forecast of what will do best.'));
  const missing = store.missingStarters();
  card.append(missing ? el('button', {type: 'button', class: 'secondary', onclick: event => {
    store.addStarters();
    event.target.replaceWith(el('p', {class: 'fine', role: 'status'}, `Added ${missing} to your list.`));
    wake();
  }}, `Add the ${missing} you don't have`) : el('p', {class: 'fine'}, 'All of them are on your list.'));
  return card;
}

function settingsView() {
  const said = el('p', {class: 'fine', role: 'status'});
  const picker = el('input', {type: 'file', accept: '.json,application/json', hidden: true, onchange: () => loadBackup(picker, said)});
  return [
    el('section', {class: 'card'}, el('h2', {}, 'Stock prices'),
      el('p', {}, 'Finnhub supplies US stock and ETF prices with a free personal key. ', link('https://finnhub.io/register', 'Get a key from Finnhub'), ', then paste it here.'),
      keyForm('key', 'Finnhub key', store.state.key, saveQuoteKey),
      el('p', {class: 'fine'}, 'Mutual funds and most non-US listings are not covered.')),
    el('section', {class: 'card'}, el('h2', {}, 'Stock charts and outlook'),
      el('p', {}, 'Finnhub charges for past prices, so stock charts and estimates come from Twelve Data, with its own free key. ', link('https://twelvedata.com/register', 'Get a key from Twelve Data'), '.'),
      keyForm('chart-key', 'Twelve Data key', store.state.chartKey, saveChartKey)),
    el('section', {class: 'card'}, el('h2', {}, 'Crypto'), el('p', {}, 'Coinbase supplies crypto prices and charts. No key needed.')),
    el('section', {class: 'card'}, el('h2', {}, 'News'), el('p', {}, 'The sources known for their own reporting start switched on. With a Finnhub key, news about your own stocks is added too.'), outletPicker()),
    listCard(),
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
  const about = headlines(store, 'all', store.find(id)).slice(0, 3);
  const item = store.find(id), q = store.quotes[id], crypto = item.type === 'crypto';
  const error = el('p', {class: 'error', role: 'alert'});
  const fact = (name, value) => el('div', {}, el('dt', {}, name), el('dd', {}, value === null || value === undefined ? '\u2013' : price(value)));
  const facts = !q ? el('p', {}, rowNote(item, q) ?? 'The price needs a free Finnhub key, which you can add in Settings.') : el('div', {},
    el('p', {class: 'sum small'}, price(q.price)),
    q.prev ? el('p', {class: tone(q.price - q.prev)}, `${change(q.price - q.prev, q.price < 1)} (${percent(q.price - q.prev, q.prev)}) ${crypto ? 'in 24 hours' : 'since the previous close'}`) : null,
    el('dl', {class: 'facts'}, crypto ? null : fact('Open', q.open), fact(crypto ? '24-hour high' : 'High', q.high), fact(crypto ? '24-hour low' : 'Low', q.low),
      fact(crypto ? '24 hours ago' : 'Previous close', q.prev)),
    el('p', {class: 'fine'}, `Price as of ${when(q.at)}`));
  const points = past(item), chart = el('div', {class: 'past'});
  function draw() {
    chart.replaceChildren(points ? chartWithRanges(points, price, rough, `Past price of ${item.symbol}`, draw)
      : el('p', {class: 'fine'}, sync.problems[id] === 'unknown' ? '' : chartGap([item])));
  }
  draw();
  openSheet(item.symbol, item.name ? el('p', {class: 'fine'}, item.name) : null, facts, chart, outlookSection(item),
    about.length ? el('section', {class: 'about'}, el('h3', {}, 'In the news'), el('ul', {}, about.map(story))) : null,
    el('details', {class: 'mine'}, el('summary', {}, isHeld(item) ? (store.state.hidden ? 'Change the amount you own' : `You own ${count(item)}. Change this`) : 'Add an amount you own'),
      el('form', {onsubmit: event => {
        event.preventDefault();
        const amounts = readAmounts(error);
        if (!amounts) return;
        store.edit(id, amounts);
        sheet.close();
        render();
      }}, amountFields(item), error, el('button', {class: 'primary'}, 'Save'))),
    el('button', {type: 'button', class: 'danger', onclick: () => {
      if (isHeld(item) && !confirm(`Remove ${item.symbol} and the amount you own?`)) return;
      store.remove(id);
      sheet.close();
      render();
    }}, `Remove ${item.symbol}`));
}

// ---- page ----
const VIEWS = {portfolio: portfolioView, watchlist: watchlistView, outlook: outlookView, news: newsView, settings: settingsView};
function render() {
  $('status').dataset.tone = store.saveFailed ? 'unreachable' : sync.status;
  if ($('status-text').textContent !== statusText()) $('status-text').textContent = statusText();
  // Settings holds a text box, so a price arriving must not redraw it.
  if (tab === 'settings' && drawn === 'settings') return;
  if ($('view').querySelector('[data-busy]')) return; // a chart is being read; it asks for a redraw when done
  const focus = drawn === tab ? [...$('view').querySelectorAll('button, a')].indexOf(document.activeElement) : -1;
  $('title').textContent = TITLES[tab];
  $('add').hidden = tab === 'settings' || tab === 'news';
  for (const b of $('tabs').children) b.toggleAttribute('aria-current', b.dataset.tab === tab);
  $('view').replaceChildren(...VIEWS[tab]().filter(Boolean));
  if (focus >= 0) $('view').querySelectorAll('button, a')[focus]?.focus({preventScroll: true});
  if (drawn !== tab) scrollTo(0, 0);
  drawn = tab;
}
function go(next) { tab = next; store.set({tab}); render(); }

$('add').addEventListener('click', openAdd);
$('status').addEventListener('click', wake);
$('tabs').addEventListener('click', e => { const b = e.target.closest('button'); if (b) go(b.dataset.tab); });

addEventListener('online', wake);
addEventListener('offline', () => { backfill.stop(); news.stop(); sync.offline(); });
// iOS freezes a web app in the background, so catch up when it is opened again.
const reopened = () => { if (visible() && !(sync.status === 'live' && Date.now() - store.state.syncedAt < 10_000)) wake(); };
document.addEventListener('visibilitychange', reopened);
addEventListener('pageshow', e => { if (e.persisted) reopened(); });

render(); // saved prices first, before any network
wake();
navigator.storage?.persist?.().catch(() => {});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
