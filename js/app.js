import {createStore, cleanSymbol, cleanAmount, idOf, MARKET, makeBackup, readBackup} from './store.js';
import {isOpen} from './market.js';
import {createDaily, dailyURL} from './daily.js';
import {getQuote, getHistory, searchStocks, searchOpen, listCoins, matchCoins} from './providers.js';
import {createSync} from './sync.js';
import {createBackfill} from './backfill.js';
import {lineChart, sparkline, inRange, RANGES} from './chart.js';
import {outlook, isBondFund, verdict, trust, horizonName} from './outlook.js';
import {createNews, feedURL, headlines, ago, KINDS, OUTLETS, outletOn} from './news.js';
import {createSheet, drawCharts, enter, glide, glow, roll, spot} from './motion.js';
import {createLine, createNote, followUpdates} from './updates.js';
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
  node.append(...children.flat(Infinity).filter(c => c !== null && c !== undefined));
  return node;
}

const store = createStore(localStorage);
const online = () => navigator.onLine !== false;
const visible = () => document.visibilityState === 'visible';
const sync = createSync({store, getQuote, isOnline: online, isVisible: visible, onChange: soon, onLive: () => { backfill.run(); news.run(); }});
const backfill = createBackfill({store, getHistory, daily: createDaily(dailyURL(location)), onChange: soon});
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

// A row of buttons where one is on. Choosing redraws the row, so the highlight is moved across afterwards.
function chips(label, options, current, pick) {
  const choose = (value, event) => {
    if (value === current) return;
    const group = event.currentTarget.parentElement, root = group.closest('#sheet, #view'), from = spot(group.querySelector('[aria-pressed=true]')), left = group.scrollLeft;
    pick(value);
    const next = [...root.querySelectorAll('.chips')].find(g => g.getAttribute('aria-label') === label), on = next?.querySelector('[aria-pressed=true]');
    if (!on) return;
    next.scrollLeft = left;
    next.scrollTo({left: on.offsetLeft - (next.clientWidth - on.offsetWidth) / 2, behavior: 'smooth'});
    glide(on, from);
  };
  return el('div', {class: 'chips', role: 'group', 'aria-label': label}, options.map(([value, text]) =>
    el('button', {type: 'button', 'aria-pressed': String(value === current), onclick: event => choose(value, event)}, value === current ? el('i', {class: 'thumb'}) : null, text)));
}
function chartWithRanges(points, format, short, label, redraw) {
  const {range} = store.state;
  return el('div', {class: 'chart-box'}, lineChart(inRange(points, range), {format, short, label, onIdle: soon}),
    chips('Chart range', Object.keys(RANGES).map(r => [r, r]), range, r => { store.set({range: r}); drawCharts(); redraw(); }));
}

// ---- status line ----
let updating = null, updated = false; // how much of a new version has arrived, and whether one is waiting to be used
const line = createLine($('load')), toast = createNote($('note'));
const noteReady = () => toast('New version ready', 'Reload', () => location.reload());
function showProgress(worked = sync.status === 'live') {
  if (updating !== null) line(updating, 'Downloading a new version of the app');
  else line(sync.progress, 'Updating prices', worked);
}

// How old the prices on screen are. Closing prices and prices from outside trading hours name their day.
const dayName = ms => new Date(ms).toLocaleDateString([], {month: 'short', day: 'numeric', timeZone: 'America/New_York'});
function priceAge() {
  const at = store.state.syncedAt, quotes = store.state.items.filter(i => store.quotes[i.id]).map(i => ({...store.quotes[i.id], type: i.type}));
  const stocks = quotes.filter(q => q.type === 'stock'), newest = Math.max(...stocks.map(q => q.at));
  if (stocks.length && stocks.find(q => q.at === newest).closing) return `${quotes.length > stocks.length && at ? `Crypto ${when(at)}, stocks` : 'Stocks'} at ${dayName(newest)} close`;
  if (stocks.length && !isOpen() && at) return `Market closed. Stocks from ${when(newest)}`;
  return at ? `Updated ${when(at)}` : null;
}
function statusText() {
  const from = priceAge()?.replace(/^Updated/, 'Prices from').replace(/^Market closed\. /, '');
  if (store.saveFailed) return "This device's storage is full, so changes aren't being saved";
  if (sync.status === 'offline') return from ? `Offline. ${from}` : 'Offline. Prices load when you connect';
  if (sync.status === 'unreachable') return from ? `Retrying. ${from}` : "Can't reach prices, retrying";
  if (sync.status === 'updating') return from ? `Updating. ${from}` : 'Updating';
  return priceAge() ?? 'Connected';
}

// ---- lists ----
// One line that leads to the setting it is about.
const nudge = (title, text, place) => el('button', {type: 'button', class: 'nudge', onclick: () => go('settings', place)},
  el('span', {}, el('b', {}, title), el('small', {}, text)));
function keyNotice() {
  const without = store.state.items.filter(i => i.type === 'stock' && sync.problems[i.id] === 'key');
  if (store.state.key) return without.length ? nudge('Check your Finnhub key', 'Finnhub refused it, so live stock prices are off', 'prices') : null;
  const bare = without.filter(i => !store.quotes[i.id] && store.facts[i.id]).map(i => i.symbol);
  return bare.length ? nudge(`Turn on prices for ${bare.length > 3 ? `${bare.length} stocks` : listed(bare)}`, 'Not in the free daily prices. Add a free Finnhub key', 'prices') : null;
}

const listed = words => words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
const count = i => `${i.shares.toLocaleString('en-US', {maximumFractionDigits: 8})} ${i.type === 'crypto' ? i.symbol : i.shares === 1 ? 'share' : 'shares'}`;

function rowNote(item, quote) {
  const problem = sync.problems[item.id];
  if (problem === 'unknown') return 'Symbol not found';
  if (!quote) return problem === 'key' && store.facts[item.id] ? null : 'No price yet'; // the notice above the list covers a missing key
  if (quote.closing) { // the status line names the day for most of them
    const newest = Math.max(...store.state.items.filter(i => i.type === 'stock').map(i => store.quotes[i.id]?.at ?? 0));
    return newest - quote.at > 20 * 3_600_000 ? `Price from ${dayName(quote.at)}` : null;
  }
  // The status line gives the time for the list. A row says so when its own price is older than that.
  if ((store.state.syncedAt ?? 0) - quote.fetchedAt > 120_000) return `Price from ${when(quote.fetchedAt)}`;
  return null;
}

function row(item, {held, total}) {
  const quote = store.quotes[item.id], p = held && position(item, quote), note = rowNote(item, quote);
  const move = quote?.prev ? quote.price - quote.prev : null;
  const share = held && p && total ? `${Math.round(p.value / total * 100)}% of total` : null;
  const under = held ? [store.state.hidden ? null : count(item), share].filter(Boolean).join(', ') || store.nameOf(item)
    : store.nameOf(item) ?? (item.type === 'crypto' ? 'Crypto' : 'Stock or ETF');
  const points = held ? null : series(item, store.history[item.id], quote);
  return el('li', {}, el('button', {type: 'button', class: 'row', onclick: () => openItem(item.id)},
    el('span', {class: 'who'}, el('b', {}, item.symbol), el('small', {}, note ?? under)),
    points ? sparkline(inRange(points, '1M')) : null,
    el('span', {class: 'figures'},
      quote ? glow(el('b', {}, held ? own(money(p.value)) : price(quote.price)), item.id, quote.price) : el('b', {}, '\u2013'),
      move === null ? null : el('small', {class: tone(move)}, held && !store.state.hidden ? `${change(p.day)} (${percent(move, quote.prev)})` : percent(move, quote.prev)))));
}

// Why a chart is missing, in the order worth fixing.
function chartGap(items) {
  if (items.some(i => i.type === 'stock' && !store.history[i.id])) {
    const uncovered = items.every(i => i.type !== 'stock' || store.history[i.id] || store.facts[i.id]);
    if (uncovered && !store.state.chartKey) return "This isn't in the free daily prices, so its chart needs a free Twelve Data key, which you can add in Settings.";
    if (uncovered && backfill.problem === 'key') return 'Twelve Data refused your key. Check it in Settings.';
    if (uncovered && backfill.problem === 'limit') return "Twelve Data's free limit was reached. The rest will load shortly.";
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
  const notes = [];
  if (t.unpriced && priced) notes.push(`${t.unpriced} of ${t.held} holdings have no price yet and are not in the total.`);
  if (t.uncosted && t.paid) notes.push('Total gain only counts holdings with a cost.');
  if (t.crypto && t.dayBase) notes.push('For crypto, the past day is the last 24 hours.');
  const both = (amount, base) => store.state.hidden ? percent(amount, base) : `${change(amount)} (${percent(amount, base)})`;
  const worth = holdingsSeries(items, store.history, store.quotes), {hidden} = store.state;
  if (worth) notes.push("The chart shows today's amounts at past prices. It doesn't know when you bought or sold.");
  if (worth?.flat.length) notes.push(`${listed(worth.flat)} ${worth.flat.length === 1 ? 'has' : 'have'} a shorter price history, so the chart holds the first known price before that.`);
  return [keyNotice(),
    el('section', {class: 'hero'},
      el('div', {class: 'line'}, el('p', {class: 'label'}, 'Total value'),
        el('button', {type: 'button', class: 'quiet', onclick: () => { store.set({hidden: !hidden}); render(); }}, hidden ? 'Show amounts' : 'Hide amounts')),
      el('p', {class: 'sum', id: 'sum'}, priced ? roll('sum', t.value, v => own(money(v))) : '\u2013'),
      t.dayBase ? el('p', {}, el('b', {class: tone(t.day)}, both(t.day, t.dayBase)), el('span', {class: 'label'}, ' past day')) : null),
    worth ? chartWithRanges(worth, v => own(money(v)), v => own(rough(v)), 'Past value of your current holdings', render) : el('p', {class: 'fine'}, chartGap(items)),
    t.paid ? el('dl', {class: 'pair'},
      el('div', {}, el('dt', {}, 'Total gain'), el('dd', {class: tone(t.gain)}, both(t.gain, t.paid))),
      el('div', {}, el('dt', {}, 'You paid'), el('dd', {}, own(money(t.paid))))) : null,
    el('ul', {class: 'list'}, [...items].sort((a, b) => value(b) - value(a)).map(i => row(i, {held: true, total: t.value}))),
    notes.length ? el('p', {class: 'fine'}, notes.join(' ')) : null];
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
  if (item.type === 'stock' && store.facts[item.id] && !points && !store.state.chartKey) return 'Needs a Twelve Data key';
  return sync.status === 'offline' ? 'Loads when you connect' : 'Collecting past prices';
}

function outlookView() {
  const {items, horizon} = store.state;
  if (!items.length) return watchlistView();
  return [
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
    el('p', {class: 'fine'}, 'Learned from up to 30 years of prices. Good at judging risk, poor at calling direction, so most chances of a rise sit close together. Tap one to see how well it tested. Estimates, not financial advice.')];
}

// The likely range drawn around today's price, which sits in the middle.
function rangeBar(low, high) {
  const far = Math.max(-low, high), at = v => 50 + v / far * 50, short = v => percent(v, 1).replace(/\.\d+/, '');
  const bar = el('i', {class: 'bar'});
  bar.style.left = `${at(low)}%`;
  bar.style.right = `${100 - at(high)}%`;
  return el('div', {class: 'range', role: 'img', 'aria-label': `Likely range: ${short(low)} to ${short(high)}`},
    el('div', {class: 'track'}, bar, el('i', {class: 'now'})),
    el('div', {class: 'line'}, el('b', {}, short(low)), el('small', {}, 'Likely range from today'), el('b', {}, short(high))));
}

function outlookSection(item) {
  const box = el('section', {class: 'outlook'});
  function draw() {
    const o = outlookFor(item);
    if (!o) { box.replaceChildren(el('h3', {}, 'Outlook'), el('p', {class: 'fine'}, `${noOutlook(item)}.`)); return; }
    // Coins only have a one-month estimate.
    const h = o.horizons[store.state.horizon] ?? o.horizons[0], t = totals(store.state.items, store.quotes), mine = position(item, store.quotes[item.id]);
    const v = verdict(o, h, isHeld(item) && mine && t.value ? mine.value / t.value : 0), fact = (name, value) => el('div', {}, el('dt', {}, name), el('dd', {}, value));
    const kinds = {stock: 'stocks', fund: 'index funds', crypto: 'coins'}[o.kind];
    box.replaceChildren(el('h3', {}, `Outlook for ${horizonName(h.days)}`),
      ...(o.horizons.length > 1 ? [pickHorizon(draw)] : []),
      el('dl', {class: 'facts'},
        fact('Chance of ending higher', whole(h.up)), fact(`Usual for ${kinds}`, whole(h.usual)),
        fact('Chance of ending down 10% or more', whole(h.fall10)), fact('Chance of ending down 20% or more', whole(h.fall20))),
      rangeBar(h.low, h.high),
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
  const note = saved ? `Gathered ${when(store.news.made)}. Full stories need a connection.` : null;
  const none = !saved ? (online() ? (news.failed ? "Headlines can't be reached right now. The app will keep trying." : 'Loading headlines.') : 'Headlines will load when you connect.')
    : newsKind === 'mine' ? 'No recent headlines mention anything on your list.' : 'Nothing recent from your sources. You can turn on more in Settings.';
  return [
    chips('Kind of news', KINDS, newsKind, k => { store.set({newsKind: k}); shown = 40; scrollTo(0, 0); render(); }),
    note ? el('p', {class: 'fine'}, note) : null,
    list.length ? el('ul', {class: 'list'}, list.slice(0, shown).map(story)) : el('section', {class: 'empty'}, el('p', {}, none)),
    list.length > shown ? el('button', {type: 'button', class: 'secondary', onclick: () => { shown += 40; render(); }}, 'Show more') : null];
}

// ---- settings ----
function keyForm(id, label, value, save) {
  const input = el('input', {id, type: 'text', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', placeholder: 'Paste your key'});
  input.value = value;
  const said = el('p', {class: 'fine', role: 'status'});
  const form = el('form', {onsubmit: async event => {
    event.preventDefault();
    const key = input.value.trim();
    said.textContent = !key ? 'Key removed.' : online() ? 'Checking the key.' : 'Saved. It will be used when you connect.';
    const result = await save(key);
    if (key && online()) said.textContent = result;
    const state = form.closest('.setting').querySelector('summary small');
    state.textContent = !key ? 'Off' : /refused/.test(result) ? 'Key refused' : 'Key added';
  }}, el('label', {for: id}, label), input, el('button', {class: 'primary'}, 'Save key'));
  return [form, said];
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
  const box = el('div', {}), count = () => OUTLETS.filter(o => outletOn(store.state.outlets, o.id)).length;
  const label = () => { $('outlets-on').textContent = `${count()} of ${OUTLETS.length} on`; };
  function draw() {
    box.replaceChildren(el('div', {class: 'switches'}, OUTLETS.map(o => el('label', {}, el('span', {}, o.name),
      el('input', {type: 'checkbox', checked: outletOn(store.state.outlets, o.id), onchange: event => {
        const outlets = {...store.state.outlets};
        if (event.target.checked === o.on) delete outlets[o.id]; else outlets[o.id] = event.target.checked;
        store.set({outlets});
        label();
      }})))),
    el('button', {type: 'button', class: 'secondary', onclick: () => { store.set({outlets: {}}); draw(); label(); }}, 'Use the recommended sources'));
  }
  draw();
  return box;
}

const outletsOn = () => `${OUTLETS.filter(o => outletOn(store.state.outlets, o.id)).length} of ${OUTLETS.length} on`;

function starterList() {
  const missing = store.missingStarters();
  return [el('p', {}, 'Three broad funds, the ten largest US companies, the largest in each other sector, and the two largest coins. They were picked by size, not as a forecast of what will do best.'),
    missing ? el('button', {type: 'button', class: 'secondary', onclick: event => {
      store.addStarters();
      event.target.replaceWith(el('p', {class: 'fine', role: 'status'}, `Added ${missing} to your list.`));
      wake();
    }}, `Add the ${missing} you don't have`) : null];
}

let openSetting = null; // which one to unfold, when another screen leads here
function setting(id, title, state, ...content) {
  return el('details', {class: 'setting', id: `set-${id}`, open: openSetting === id},
    el('summary', {}, el('b', {}, title), el('small', {id: `${id}-on`}, state)), el('div', {class: 'inside'}, content));
}

function settingsView() {
  const said = el('p', {class: 'fine', role: 'status'});
  const picker = el('input', {type: 'file', accept: '.json,application/json', hidden: true, onchange: () => loadBackup(picker, said)});
  const missing = store.missingStarters(), group = (title, ...settings) => el('section', {}, el('h2', {class: 'over'}, title), el('div', {class: 'list'}, settings));
  const view = [
    group('Prices',
      setting('prices', 'Live stock prices', store.state.key ? 'Key added' : 'Off',
        el('p', {}, 'Without a key, most US stocks show their latest daily close, which is usually a day or two old. A free personal Finnhub key adds prices through the day, and covers more ETFs. ', link('https://finnhub.io/register', 'Get a key from Finnhub'), ', then paste it here.'),
        keyForm('key', 'Finnhub key', store.state.key, saveQuoteKey),
        el('p', {class: 'fine'}, 'Mutual funds and most non-US listings are not covered.')),
      setting('charts', 'Up-to-date stock charts', store.state.chartKey ? 'Key added' : 'Off',
        el('p', {}, 'Without a key, charts and estimates run up to the latest daily close. A free Twelve Data key keeps them current, and covers more ETFs. ', link('https://twelvedata.com/register', 'Get a key from Twelve Data'), '.'),
        keyForm('chart-key', 'Twelve Data key', store.state.chartKey, saveChartKey)),
      setting('coins', 'Crypto', 'On', el('p', {}, 'Coinbase supplies crypto prices and charts. No key needed.'))),
    group('Content',
      setting('outlets', 'News sources', outletsOn(),
        el('p', {}, 'The sources known for their own reporting start switched on. With a Finnhub key, news about your own stocks is added too.'), outletPicker()),
      setting('starters', 'Starter list', missing ? `${missing} not on your list` : 'All on your list', starterList())),
    group('Your data',
      setting('backup', 'Backup', 'Save or restore',
        el('p', {}, 'Removing the app from your Home Screen deletes everything, so keep a backup. It holds your symbols and amounts, not your keys.'),
        el('div', {class: 'pair-buttons'},
          el('button', {type: 'button', class: 'secondary', onclick: () => saveBackup(said)}, 'Save a backup'),
          el('button', {type: 'button', class: 'secondary', onclick: () => picker.click()}, 'Restore a backup')),
        picker, said)),
    el('p', {class: 'fine'}, 'Your symbols, amounts and keys stay on this device. Each key is only sent to the service it belongs to.'),
    el('p', {class: 'fine'}, 'Daily prices and company facts: ', link('https://huggingface.co/datasets/defeatbeta/yahoo-finance-data', 'defeatbeta/yahoo-finance-data'), ', under ODC-By 1.0.')];
  openSetting = null;
  return view;
}

// ---- add and edit sheet ----
const sheet = $('sheet'), {open: raiseSheet, close: closeSheet} = createSheet(sheet);
function field(id, label, props = {}, value = '') {
  const input = el('input', {id, type: 'text', autocomplete: 'off', ...props});
  input.value = value ?? '';
  return [el('label', {for: id}, label), input];
}
function openSheet(title, ...content) {
  live = null;
  sheet.replaceChildren(el('div', {class: 'sheet-top'}, el('h2', {id: 'sheet-title', tabindex: -1}, title),
    el('button', {type: 'button', class: 'close', 'aria-label': 'Close', onclick: closeSheet})), ...content.filter(Boolean));
  raiseSheet();
  $('sheet-title').focus({preventScroll: true}); // otherwise the browser picks the close button and outlines it
}
sheet.addEventListener('input', () => sheet.querySelector('.error')?.replaceChildren());
sheet.addEventListener('close', () => { live = null; sheet.replaceChildren(); });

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
  if (type === 'stock') {
    const near = matchCoins((store.index?.symbols ?? []).map(([symbol, name]) => ({symbol, name})), text);
    if (near.length >= 5 || !online()) return near;
    const more = await (store.state.key ? searchStocks(text, {key: store.state.key, signal}).catch(() => searchOpen(text, {signal})) : searchOpen(text, {signal}));
    return [...near, ...more.filter(m => !near.some(n => n.symbol === m.symbol))];
  }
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
      offer(results);
    }, type === 'stock' ? 300 : 50);
  }
  function offer(results) {
      matches = results.filter(m => cleanSymbol(form.elements.type.value, m.symbol));
      found.replaceChildren(...matches.slice(0, 5).map(m => el('li', {}, el('button', {type: 'button', onclick: () => {
        $('symbol').value = m.symbol;
        matches = [m];
        found.replaceChildren();
        $('shares').focus();
      }}, el('b', {}, m.symbol), el('small', {}, m.name)))));
  }
  let sure = null; // a symbol that could not be checked goes in on a second tap
  const form = el('form', {onsubmit: async event => {
    event.preventDefault();
    const type = form.elements.type.value, symbol = cleanSymbol(type, $('symbol').value);
    if (!symbol) { error.textContent = 'Enter a ticker symbol, such as AAPL or BTC.'; return; }
    if (store.find(idOf(type, symbol))) { error.textContent = `${symbol} is already on your list. Tap it there to change it.`; return; }
    const amounts = readAmounts(error);
    if (!amounts) return;
    let match = matches.find(m => m.symbol === symbol);
    if (!match && sure !== symbol) {
      error.textContent = 'Checking the symbol.';
      const results = await suggest(type, symbol, new AbortController().signal).catch(() => null);
      if (!sheet.open || $('symbol') === null || cleanSymbol(type, $('symbol').value) !== symbol) return;
      match = results?.find(m => m.symbol === symbol);
      if (!match) {
        if (results?.length) {
          error.textContent = `There is no ${type === 'crypto' ? 'coin' : 'US stock or ETF'} called ${symbol}. Pick one of the matches above.`;
          offer(results);
        } else if (results && online()) error.textContent = `${symbol} wasn't found. Check the spelling, or search by name.`;
        else { error.textContent = `${symbol} can't be checked right now. Tap Add again to add it anyway.`; sure = symbol; }
        return;
      }
    }
    const name = match?.name ?? (type === 'crypto' ? store.coins?.list.find(c => c.symbol === symbol)?.name : null);
    store.add(type, symbol, {...amounts, name});
    closeSheet();
    render();
    sync.wake();
  }},
  el('fieldset', {class: 'choices'}, el('legend', {}, 'Type'), choice('stock', 'Stock or ETF', true), choice('crypto', 'Crypto')),
  field('symbol', 'Name or symbol', {autocapitalize: 'characters', autocorrect: 'off', spellcheck: 'false', placeholder: 'AAPL', oninput: search}),
  found, amountFields(), error, el('button', {class: 'primary'}, 'Add'));
  openSheet('Add', form);
}

let live = null; // redraws the prices of the stock page that is open
function openItem(id) {
  drawCharts();
  const item = store.find(id), crypto = item.type === 'crypto', about = headlines(store, 'all', item).slice(0, 3);
  const error = el('p', {class: 'error', role: 'alert'}), top = el('div'), facts = el('div'), chart = el('div', {class: 'past'}), view = el('div');
  const fact = (name, value) => el('div', {}, el('dt', {}, name), el('dd', {}, value === null || value === undefined ? '\u2013' : price(value)));
  let shown = null;
  function drawChart() {
    const points = past(item);
    chart.replaceChildren(points ? chartWithRanges(points, price, rough, `Past price of ${item.symbol}`, drawChart)
      : el('p', {class: 'fine'}, sync.problems[id] === 'unknown' ? '' : chartGap([item])));
  }
  function draw() {
    const q = store.quotes[id], now = JSON.stringify([q, store.history[id]?.fetchedAt, sync.problems[id], backfill.problem, sync.status === 'offline']);
    if (now === shown || chart.querySelector('[data-busy]')) return;
    const first = shown === null;
    shown = now;
    top.replaceChildren(...(!q ? [el('p', {}, rowNote(item, q) ?? 'This one is not in the free daily prices. The price needs a free Finnhub key, which you can add in Settings.')] : [
      glow(el('p', {class: 'sum small'}, price(q.price)), id, q.price),
      q.prev ? el('p', {class: tone(q.price - q.prev)}, `${change(q.price - q.prev, q.price < 1)} (${percent(q.price - q.prev, q.prev)}) ${crypto ? 'in 24 hours' : 'since the previous close'}`) : '']));
    facts.replaceChildren(...(!q ? [] : [
      el('dl', {class: 'facts'}, crypto ? null : fact('Open', q.open), fact(crypto ? '24-hour high' : 'High', q.high), fact(crypto ? '24-hour low' : 'Low', q.low),
        fact(crypto ? '24 hours ago' : 'Previous close', q.prev)),
      el('p', {class: 'fine'}, q.closing ? `Closing price from ${dayName(q.at)}` : `Price as of ${when(q.at)}`)]));
    drawChart();
    if (first || !view.querySelector('.range')) view.replaceChildren(outlookSection(item));
  }
  draw();
  openSheet(item.symbol, store.nameOf(item) ? el('p', {class: 'fine'}, store.nameOf(item)) : null, top, chart, facts, view,
    about.length ? el('section', {class: 'about'}, el('h3', {}, 'In the news'), el('ul', {}, about.map(story))) : null,
    el('details', {class: 'mine'}, el('summary', {}, isHeld(item) ? (store.state.hidden ? 'Change the amount you own' : `You own ${count(item)}. Change this`) : 'Add an amount you own'),
      el('form', {onsubmit: event => {
        event.preventDefault();
        const amounts = readAmounts(error);
        if (!amounts) return;
        store.edit(id, amounts);
        closeSheet();
        render();
      }}, amountFields(item), error, el('button', {class: 'primary'}, 'Save'))),
    el('button', {type: 'button', class: 'danger', onclick: () => {
      const undo = store.takeOut(id);
      closeSheet();
      render();
      toast(`${item.symbol} removed`, 'Undo', () => { undo(); render(); });
    }}, `Remove ${item.symbol}`));
  live = draw;
}

// ---- page ----
const bar = $('tabs').firstElementChild, tabButton = name => bar.querySelector(`[data-tab=${name}]`);
const VIEWS = {portfolio: portfolioView, watchlist: watchlistView, outlook: outlookView, news: newsView, settings: settingsView};
function render() {
  showProgress();
  $('status').dataset.tone = store.saveFailed ? 'unreachable' : sync.status;
  if ($('status-text').textContent !== statusText()) $('status-text').textContent = statusText();
  live?.();
  // Settings holds a text box, so a price arriving must not redraw it.
  if (tab === 'settings' && drawn === 'settings') return;
  if ($('view').querySelector('[data-busy]')) return; // a chart is being read; it asks for a redraw when done
  const focus = drawn === tab ? [...$('view').querySelectorAll('button, a')].indexOf(document.activeElement) : -1;
  const slid = new Map([...$('view').querySelectorAll('.chips')].map(g => [g.getAttribute('aria-label'), g.scrollLeft]));
  $('title').textContent = TITLES[tab];
  $('add').hidden = tab === 'settings' || tab === 'news';
  for (const b of bar.children) b.toggleAttribute('aria-current', b.dataset.tab === tab);
  $('view').replaceChildren(...VIEWS[tab]().filter(Boolean));
  if (focus >= 0) $('view').querySelectorAll('button, a')[focus]?.focus({preventScroll: true});
  if (drawn === tab) for (const g of $('view').querySelectorAll('.chips')) g.scrollLeft = slid.get(g.getAttribute('aria-label')) ?? 0;
  else scrollTo(0, 0);
  drawn = tab;
}
function markTab() { tabButton(tab).prepend($('tab-thumb')); }
function go(next, place = null) {
  if (next === tab) { scrollTo({top: 0, behavior: 'smooth'}); return; }
  const order = Object.keys(TITLES), side = Math.sign(order.indexOf(next) - order.indexOf(tab)), from = spot(tabButton(tab));
  tab = next;
  openSetting = place;
  store.set({tab});
  drawCharts();
  render();
  markTab();
  glide(tabButton(tab), from);
  enter($('view'), $('title'), side);
}

$('add').addEventListener('click', openAdd);
$('status').addEventListener('click', wake);
$('tabs').addEventListener('click', e => { const b = e.target.closest('button'); if (b) go(b.dataset.tab); });

addEventListener('online', wake);
addEventListener('offline', () => { backfill.stop(); news.stop(); sync.offline(); });
// iOS freezes a web app in the background, so catch up when it is opened again.
const reopened = () => {
  if (!visible()) return;
  if (updated) noteReady(); else checkForUpdate();
  if (!(sync.status === 'live' && Date.now() - store.state.syncedAt < 10_000)) wake();
};
document.addEventListener('visibilitychange', reopened);
addEventListener('pageshow', e => { if (e.persisted) reopened(); });

// The header only takes on an edge once something is under it.
addEventListener('scroll', () => $('bar').toggleAttribute('data-over', scrollY > 6), {passive: true});

drawCharts();
render(); // saved prices first, before any network
markTab();
wake();
navigator.storage?.persist?.().catch(() => {});
const checkForUpdate = followUpdates({
  onProgress(part, worked) { updating = part; showProgress(worked); },
  onReady() { updated = true; noteReady(); },
});
