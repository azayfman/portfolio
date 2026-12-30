// Overview from prices already on the device. No extra quote requests.
import {app, button, dateName, el, icon, market, store} from './core.js';
import {inRange, sparkline} from './chart.js';
import {moved, percent, price, tone, when} from './math.js';
import {headlines} from './news.js';
import {story} from './stories.js';

export function breadth(items) {
  const moves = items.map(i => moved(store.quotes[i.id])).filter(n => n !== null);
  if (moves.length < 2) return null;
  const up = moves.filter(n => n > 0).length, down = moves.filter(n => n < 0).length;
  const flat = moves.length - up - down;
  const segment = (name, size) => {
    if (!size) return null;
    const node = el('i', {class: name});
    node.style.flex = String(size);
    return node;
  };
  const stat = (name, count, label, path) => el('span', {class: name}, path ? icon(path) : null, el('b', {}, count), label);
  return el('section', {class: 'breadth', 'aria-label': 'Daily moves on your watchlist'},
    el('div', {class: 'line'}, stat('up', up, 'up', 'M4 17l6-6 4 4 7-9M14 6h7v7'),
      flat ? stat('flat', flat, 'flat') : el('small', {}, 'Past day'), stat('down', down, 'down', 'M4 7l6 6 4-4 7 9M14 18h7v-7')),
    el('div', {class: 'distribution', 'aria-hidden': 'true'}, segment('up', up), segment('flat', flat), segment('down', down)));
}

function benchmark(points) {
  const month = inRange(points, '1M'), last = month.at(-1), move = last[1] / month[0][1] - 1;
  return el('section', {class: 'market-plot'}, el('div', {class: 'line'}, el('h2', {}, 'S&P 500 ETF'), el('small', {}, 'SPY')),
    el('div', {class: 'line'}, el('b', {class: 'sum small'}, price(last[1])), el('b', {class: tone(move)}, percent(move, 1))),
    sparkline(month), el('div', {class: 'line fine'}, 'Past month', el('span', {}, dateName(last[0]))));
}

function movers() {
  const top = store.state.items.map(i => ({item: i, value: moved(store.quotes[i.id])})).filter(r => r.value !== null)
    .sort((a, b) => Math.abs(b.value) - Math.abs(a.value)).slice(0, 4);
  if (!top.length) return null;
  return el('section', {}, el('div', {class: 'line'}, el('h2', {}, 'Biggest moves'), el('small', {}, 'My list · day')),
    top.map(({item, value}) => button([el('b', {}, item.symbol), el('small', {}, when(store.quotes[item.id].at)), el('b', {class: tone(value)}, percent(value, 1))],
      () => app.openItem(item.id), 'mover')));
}

let lastFeed, lastOutlets, lastFree, rumors;
export function pulse(tab) {
  if (lastFeed !== store.news || lastOutlets !== store.state.outlets || lastFree !== store.state.free) {
    lastFeed = store.news;
    lastOutlets = store.state.outlets;
    lastFree = store.state.free;
    rumors = headlines(store, 'rumors', null, {free: lastFree}).slice(0, 2);
  }
  const spy = market('stock');
  const reports = tab !== 'news' && rumors?.length ? el('section', {class: 'news part'},
    el('div', {class: 'line'}, el('h2', {}, 'Rumor watch'), button('View all', () => { store.set({newsKind: 'rumors'}); app.go('news'); }, 'quiet')),
    el('ul', {}, rumors.map(n => story(n)))) : null;
  return [!store.state.hideSpy && spy && benchmark(spy), !store.state.hideMovers && movers(), !store.state.hideRumors && reports].filter(Boolean);
}
