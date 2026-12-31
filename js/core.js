// What every screen shares: the saved data, the things that keep it current, and small builders for the page.
import {createStore, MARKET} from './store.js';
import {alternateQuote, getQuote, getHistory} from './providers.js';
import {createSync} from './sync.js';
import {createBackfill} from './backfill.js';
import {createDaily, dailyURL} from './daily.js';
import {createNews, feedURL} from './news.js';
import {createLine, createNote} from './updates.js';
import {glide, spot, drawCharts} from './motion.js';
import {isOpen, closeOf, lastClosed} from './market.js';
import {lineChart, inRange, RANGES} from './chart.js';
import {maskedMoney, series, when} from './math.js';

export const $ = id => document.getElementById(id);
import {el,button} from './dom.js';
export {el,button};
const NS = 'http://www.w3.org/2000/svg';
export function icon(d) {
  const svg = document.createElementNS(NS, 'svg'), path = document.createElementNS(NS, 'path');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  path.setAttribute('d', d);
  svg.append(path);
  return svg;
}
export const ICONS = {pin: 'M9 4h6l-1 6 3 3H7l3-3zM12 13v7', keep: 'M7 4h10v16l-5-4-5 4z', plus: 'M12 6v12M6 12h12', minus: 'M6 12h12', grip: 'M5 8h14M5 12h14M5 16h14', back: 'M14.5 6l-6 6 6 6', next: 'M9.5 6l6 6-6 6'};
export const link = (href, text) => el('a', {href, target: '_blank', rel: 'noopener'}, text);

// Filled in by app.js and stock.js, so the screens can reach each other without importing each other.
export const app = {render() {}, go() {}, openItem() {}, openAdd() {}, order: []};

import {disk} from './accounts.js';
export const store = createStore(disk);
export const online = () => navigator.onLine !== false;
export const visible = () => document.visibilityState === 'visible';
export const sync = createSync({store, alternateQuote, getQuote, isOnline: online, isVisible: visible, onChange: soon, onLive: () => { backfill.run(); news.run(); }});
export const backfill = createBackfill({store, getHistory, daily: createDaily(dailyURL(location)), onChange: soon});
export const news = createNews({store, url: feedURL(location), onChange: soon});
export function wake() { if (online()) { news.run(true); backfill.run(true); } return sync.wake(); }
export const line = createLine($('load')), toast = createNote($('note'));

// Several prices can land together, so they share one redraw.
let waiting = false;
export function soon() {
  if (waiting) return;
  waiting = true;
  setTimeout(() => { waiting = false; app.render(); }, 30);
}

// ---- wording ----
// Both privacy modes mask personal dollar values. Public market prices stay visible.
export const own = (text, hidden = store.state.hidden) => hidden ? maskedMoney : text;
export const listed = words => words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
const units = new Intl.NumberFormat('en-US', {maximumFractionDigits: 8});
const monthDay = new Intl.DateTimeFormat([], {month: 'short', day: 'numeric', timeZone: 'America/New_York'});
const fullDate = new Intl.DateTimeFormat([], {month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC'});
export const count = (n, item) => `${units.format(n)} ${item.type === 'crypto' ? item.symbol : n === 1 ? 'share' : 'shares'}`;
const formatDate = (format,value) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Invalid Date' : format.format(date);
};
export const dayName = ms => formatDate(monthDay,ms);
export const dateName = day => formatDate(fullDate,day);

// How old the prices on screen are. Closing prices and prices from outside trading hours name their day.
export function priceAge() {
  let newest=-Infinity, oldest=Infinity, crypto=-Infinity, closing=false;
  for (const item of store.state.items) {
    const q=store.quotes[item.id];
    if (!q?.at) continue;
    if (item.type==='crypto') crypto=Math.max(crypto,q.at);
    else if (item.type==='stock') {
      if (q.at>newest) {newest=q.at;closing=q.closing;}
      oldest=Math.min(oldest,q.at);
    }
  }
  if (newest===-Infinity) return crypto>0 ? `Updated ${when(crypto)}` : null;
  const late = oldest < closeOf(lastClosed()) - 60000 || newest - oldest > 1800000;
  const warning = late ? ' · Older prices from ' + dayName(oldest) : '';
  const coins = crypto > 0 ? `, crypto ${when(crypto)}` : '';
  if (closing) return `${crypto > 0 ? `Crypto ${when(crypto)}, stocks` : 'Stocks'} at ${dayName(newest)} close${warning}`;
  if (!isOpen()) return `Market closed. Stocks from ${when(newest)}${coins}${warning}`;
  return `Updated ${when(newest)}${coins}${warning}`;
}
export function statusText() {
  const age = priceAge();
  const from = age?.replace(/^Updated/, 'Prices from').replace(/^Market closed\. /, '');
  if (store.damaged) return 'Saved data unreadable. Restore a backup in Settings.';
  if (store.conflict) return 'Changed in another tab. Reload before editing.';
  if (store.saveFailed) return "This device's storage is full, so changes aren't being saved";
  if (store.archiveFailed) return 'Local snapshot failed. Export a backup in Settings.';
  if (sync.status === 'offline') return from ? `Offline. ${from}` : 'Offline. Prices load when you connect';
  if (backfill.unreachable && !store.state.key && sync.status === 'live') return from ? `Stock update failed. ${from}` : 'Could not load stock prices';
  if (sync.status === 'unreachable') return from ? `Retrying. ${from}` : "Can't reach prices, retrying";
  if (sync.status === 'partial') return (from || 'Partial update') + ' · Some quotes unavailable';
  if (sync.status === 'updating') return from ? `Updating. ${from}` : 'Updating';
  return age ?? 'Connected';
}

// ---- shared pieces ----
export const past = item => series(item, store.history[item.id]?.points && store.history[item.id], store.quotes[item.id]);
export const market = type => past(MARKET[type]);

// A row of buttons where one is on. Choosing redraws the row, so the highlight is moved across afterwards.
export function chips(label, options, current, pick) {
  const choose = (value, event) => {
    if (value === current) return;
    const group = event.currentTarget.parentElement, root = group.closest('#sheet, #view'), from = spot(group.querySelector('[aria-pressed=true]')), left = group.scrollLeft;
    pick(value);
    const next = [...root.querySelectorAll('.chips')].find(g => g.getAttribute('aria-label') === label), on = next?.querySelector('[aria-pressed=true]');
    if (!on) return;
    if (event.detail===0) on.focus({preventScroll:true});
    next.scrollLeft = left;
    next.scrollTo({left: on.offsetLeft - (next.clientWidth - on.offsetWidth) / 2, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});
    glide(on, from);
  };
  return el('div', {class: 'chips', role: 'group', 'aria-label': label}, options.map(([value, text]) =>
    el('button', {type: 'button', 'aria-pressed': String(value === current), onclick: event => choose(value, event)}, value === current ? el('i', {class: 'thumb'}) : null, text)));
}

// ranges adds choices the plain list doesn't have. draw makes the chart for a choice, or a note when there is none.
export function rangedChart(ranges, draw, redraw) {
  const all = [...ranges, ...Object.keys(RANGES)], range = all.includes(store.state.range) ? store.state.range : '1W';
  return el('div', {class: 'chart-box'}, draw(range), chips('Chart range', all.map(r => [r, r]), range, r => { store.set({range: r}); drawCharts(); redraw(); }));
}
export const priceLine = (points, range, options) => lineChart(inRange(points, range), {haptics: store.state.haptics, onIdle: soon, history: points, range, ...options});

// One line that leads to the setting it is about.
export const nudge = (title, text, place) => el('button', {type: 'button', class: 'nudge', onclick: () => app.go('settings', place)},
  el('span', {}, el('b', {}, title), el('small', {}, text)));

// Why a chart is missing, in the order worth fixing.
export function chartGap(items) {
  if (items.some(i => i.type === 'stock' && !store.history[i.id])) {
    const uncovered = items.every(i => i.type !== 'stock' || store.history[i.id] || store.facts[i.id]);
    if (uncovered && !store.state.chartKey) return "This isn't in the free daily prices, so its chart needs a free Twelve Data key, which you can add in Settings.";
    if (uncovered && backfill.problem === 'key') return 'Twelve Data refused your key. Check it in Settings.';
    if (uncovered && backfill.problem === 'limit') return "Twelve Data's free limit was reached. The rest will load shortly.";
  }
  return sync.status === 'offline' ? 'The chart will load when you connect.' : 'Collecting past prices.';
}

// A search box that stays put while the list under it is redrawn.
export function searchBox(label, onChange) {
  const input = el('input', {type: 'search', placeholder: label, 'aria-label': label, autocomplete: 'off', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'search', oninput: onChange});
  input.addEventListener('keydown', e => { if (e.key === 'Enter') input.blur(); });
  return el('div', {class: 'search'}, input, icon('M17 17l4 4M18.5 10.5a8 8 0 1 1-16 0 8 8 0 1 1 16 0'));
}

// auto follows the device.
export function applyTheme() {
  const {theme} = store.state, root = document.documentElement;
  root.classList.toggle('compact', !!store.state.compact);
  if (theme === 'auto') delete root.dataset.theme; else root.dataset.theme = theme;
  for (const m of document.querySelectorAll('meta[name=theme-color]')) m.content = (theme === 'auto' ? m.media.includes('dark') : theme === 'dark') ? '#080a09' : '#ffffff';
}
