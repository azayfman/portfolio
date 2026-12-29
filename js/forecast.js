// The Outlook screen, and the estimate on each stock's page.
import {el, app, chips, listed, market, past, store, sync} from './core.js';
import {horizonName, isBondFund, outlook, review, trust, verdict} from './outlook.js';
import {bumps, holdingsSeries, isHeld, percent, position, totals} from './math.js';

export const outlookFor = item => outlook(item, past(item), market(item.type));
const whole = n => n < .01 ? 'Under 1%' : `${Math.round(n * 100)}%`, near = n => percent(n, 1).replace(/\.\d+/, '');
const HORIZONS = ['1 month', '3 months', '1 year'];
const pickHorizon = redraw => chips('How far ahead', HORIZONS.map((h, i) => [i, h]), store.state.horizon, i => { store.set({horizon: i}); redraw(); });
const RISKS = {low: 'Calmer than most', typical: 'Normal swings', high: 'Bigger swings than most'};

function noOutlook(item) {
  if (sync.problems[item.id] === 'unknown') return 'Symbol not found';
  if (isBondFund(item)) return 'Not made for bond funds';
  const points = past(item);
  if (points && market(item.type)) return 'Too new to judge';
  if (item.type === 'stock' && store.facts[item.id] && !points && !store.state.chartKey) return 'Needs a Twelve Data key';
  return sync.status === 'offline' ? 'Loads when you connect' : 'Collecting past prices';
}


const meaning = () => el('details', {}, el('summary', {}, 'What these numbers mean'), el('ul', {},
  ['Rise: out of 100 similar times in the past, how many ended higher than they started. 60% means 60 went up and 40 went down.',
    'Falls 10%: out of 100, how many ended at least 10% lower. This is the more useful number, because risk can be judged better than direction.',
    "Likely range: where the price should end up 8 times in 10. The other 2 times it lands outside, and that isn't a mistake.",
    'None of them know about news, earnings or whether a price is fair.'].map(t => el('li', {}, t))));

function yourMix() {
  if (store.state.hidden === 'all') return null;
  const held = store.state.items.filter(isHeld);
  if (!held.length) return null;
  const b = bumps(holdingsSeries(held, store.history, store.quotes), market('stock'));
  if (!b) return null;
  const calm = b.ratio < .85 ? 'calmer than' : b.ratio > 1.15 ? 'bumpier than' : 'about as bumpy as';
  return el('section', {class: 'card'}, el('h2', {}, 'Your portfolio'),
    el('p', {}, `What you hold now has been ${calm} the S&P 500 over the past year, with swings ${b.ratio.toFixed(1)} times the size.`),
    el('dl', {class: 'facts'}, el('div', {}, el('dt', {}, 'Usual move in a month'), el('dd', {}, `Up or down ${whole(b.month).toLowerCase()}`)),
      el('div', {}, el('dt', {}, 'Worst month in the past year'), el('dd', {}, b.worst < 0 ? near(b.worst) : 'None fell'))),
    el('p', {class: 'fine'}, 'This looks back at the past year. It is not a forecast.'));
}

function record() {
  const r = review(store.log, store.history), first = Object.values(store.log).flat().reduce((a, e) => Math.min(a, e[0]), Infinity);
  if (!Number.isFinite(first)) return null;
  return el('section', {class: 'card'}, el('h2', {}, 'How past estimates did'), r.n < 10
    ? el('p', {}, `The app started keeping its one-month estimates on ${new Date(first).toLocaleDateString([], {month: 'long', day: 'numeric', timeZone: 'UTC'})}. ${r.n ? `${r.n} can be checked so far.` : 'The first can be checked a month later.'} Results appear here once there are 10.`)
    : [el('dl', {class: 'facts'},
      el('div', {}, el('dt', {}, 'Rose'), el('dd', {}, `${whole(r.rose)}, expected ${whole(r.up)}`)),
      el('div', {}, el('dt', {}, 'Fell 10% or more'), el('dd', {}, `${whole(r.fell)}, expected ${whole(r.fall)}`)),
      el('div', {}, el('dt', {}, 'Landed in the likely range'), el('dd', {}, `${whole(r.inside)}, meant to be 80%`))),
    el('p', {class: 'fine'}, `From ${r.n} one-month estimates made on this device. ${r.n < 100 ? "That's still too few to judge by." : 'Stocks tend to move together, so one good or bad month can sway this.'}`)]);
}

export function outlookView() {
  const {items, horizon, oddsSort} = store.state;
  if (!items.length) return [el('section', {class: 'empty'}, el('h2', {}, 'Nothing here yet'), el('p', {}, 'Add a stock, ETF or coin to see its estimate.'), el('button', {type: 'button', class: 'primary', onclick: () => app.openAdd()}, 'Add a symbol'))];
  const rows = items.map(item => { const o = outlookFor(item); return {item, o, h: o?.horizons[horizon] ?? o?.horizons[0]}; }); // coins only have one month
  if (oddsSort !== 'added') rows.sort((a, b) => !a.h ? (b.h ? 1 : 0) : !b.h ? -1 : (a.h.fall10 - b.h.fall10) * (oddsSort === 'calm' ? 1 : -1));
  app.order = rows.map(r => r.item.id);
  return [
    pickHorizon(app.render),
    items.length > 2 ? chips('Order', [['added', 'My order'], ['calm', 'Calmest'], ['risky', 'Riskiest']], oddsSort, s => { store.set({oddsSort: s}); app.render(); }) : null,
    el('ul', {class: 'list odds'},
      el('li', {class: 'head', 'aria-hidden': 'true'}, el('span', {}, ''), el('span', {}, 'Rise'), el('span', {}, 'Falls 10%')),
      rows.map(({item, o, h}) => {
        const note = !o ? noOutlook(item) : o.horizons.length === 1 && horizon ? '1-month estimate' : RISKS[o.risk];
        return el('li', {}, el('button', {type: 'button', class: 'row', onclick: () => app.openItem(item.id),
          'aria-label': h ? `${item.symbol}: ${whole(h.up)} chance of a rise, ${whole(h.fall10)} chance of falling 10% or more. ${note}` : `${item.symbol}: ${note}`},
        el('span', {class: 'who'}, el('b', {}, item.symbol), el('small', {}, note)),
        el('b', {}, h ? whole(h.up) : '\u2013'), el('b', {}, h ? whole(h.fall10).replace('Under ', '<') : '\u2013')));
      })),
    yourMix(), record(),
    el('section', {class: 'card slim'}, meaning()),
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

export function outlookSection(item) {
  const box = el('section', {class: 'part outlook'});
  function draw() {
    const o = outlookFor(item);
    if (!o) { box.replaceChildren(el('h3', {}, 'Outlook'), el('p', {class: 'fine'}, `${noOutlook(item)}.`)); return; }
    // Coins only have a one-month estimate.
    const h = o.horizons[store.state.horizon] ?? o.horizons[0], t = totals(store.state.items, store.quotes, store.state.cash), mine = position(item, store.quotes[item.id]);
    const v = verdict(o, h, store.state.hidden !== 'all' && isHeld(item) && mine && t.value ? mine.value / t.value : 0), fact = (name, value) => el('div', {}, el('dt', {}, name), el('dd', {}, value));
    const kinds = {stock: 'stocks', fund: 'index funds', crypto: 'coins'}[o.kind];
    box.replaceChildren(el('h3', {}, `Outlook for ${horizonName(h.days)}`),
      ...(o.horizons.length > 1 ? [pickHorizon(draw)] : []),
      el('dl', {class: 'facts'},
        fact('Chance of ending higher', whole(h.up)), fact(`Usual for ${kinds}`, whole(h.usual)),
        fact('Chance of ending down 10% or more', whole(h.fall10)), fact('Chance of ending down 20% or more', whole(h.fall20))),
      rangeBar(h.low, h.high),
      el('div', {class: 'answer'}, el('p', {class: 'label'}, 'Good time to buy?'), el('h4', {}, v.title), el('p', {}, v.text)),
      el('details', {}, el('summary', {}, 'How far to trust this'), el('ul', {}, trust(o, h).map(line => el('li', {}, line)))),
      meaning(),
      el('p', {class: 'fine'}, `From prices up to ${new Date(o.asOf).toLocaleDateString([], {month: 'short', day: 'numeric', timeZone: 'UTC'})}. An estimate, not financial advice.`));
  }
  draw();
  return box;
}

