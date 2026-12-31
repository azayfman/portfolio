// The Outlook screen, and the estimate on each stock's page.
import {el, app, chips, listed, market, past, store, sync} from './core.js';
import {holdoutFor, horizonName, isBondFund, noteEstimate, outlook, review, trust, verdict} from './outlook.js';
import {bumps, holdingsSeries, isHeld, percent, position, totals} from './math.js';

import {lastClosed} from './market.js';
import {MARKET} from './store.js';
import MODEL from './outlook-model.js';

const DAY = 86_400_000;
const latest = type => type === 'crypto' ? (Math.floor(Date.now() / DAY) - 1) * DAY : lastClosed();
// Use completed sessions, never append a live quote or compare two different dates.
// Histories are replaced on refresh. Share a completed estimate across
// quote-only redraws until a history, symbol, classification or session changes.
const estimates=new WeakMap();
export function outlookFor(item) {
  const own = store.history[item.id]?.points, index = store.history[MARKET[item.type].id]?.points;
  if (!own || !index) return null;
  const through = latest(item.type);
  const hit=estimates.get(own);
  if (hit && hit.index===index && hit.through===through && hit.symbol===item.symbol &&
      hit.name===item.name && hit.type===item.type) return hit.result;
  const result=alignedOutlook(item,own,index,through);
  estimates.set(own,{index,through,symbol:item.symbol,name:item.name,type:item.type,result});
  return result;
}
// Keeps this week's estimates, so the Outlook screen can show later how they did.
export function keepEstimates() {
  let log = store.log;
  for (const item of store.state.items) { const o = outlookFor(item); if (o) log = noteEstimate(log, item.id, o) ?? log; }
  if (log !== store.log) store.saveLog(log);
}

function alignedOutlook(item,own,index,through) {
  const prices = new Map(own.slice(-400).filter(([day]) => day >= through - 400 * DAY));
  const aligned = index.slice(-400).filter(([day]) => day <= through && prices.has(day));
  const end = aligned.at(-1)?.[0];
  if (!end || through - end > 7 * DAY || aligned.length < 64 || end - aligned.at(-64)[0] > 110 * DAY) return null;
  return outlook(item, aligned.map(([day]) => [day, prices.get(day)]), aligned);
}
const whole = n => n < .01 ? 'Under 1%' : `${Math.round(n * 100)}%`, near = n => percent(n, 1).replace(/\.\d+/, '');
const HORIZONS = ['1 month', '3 months', '1 year'];
const pickHorizon = redraw => chips('How far ahead', HORIZONS.map((h, i) => [i, h]), store.state.horizon, i => { store.set({horizon: i}); redraw(); });
const RISKS = {low: 'Calmer than most', typical: 'Normal swings', high: 'Bigger swings than most'};

function noOutlook(item) {
  if (sync.problems[item.id] === 'unknown') return 'Symbol not found';
  if (isBondFund(item)) return 'Not made for bond funds';
  const points = past(item);
  if (points && market(item.type)) return 'Need recent, aligned prices';
  if (item.type === 'stock' && store.facts[item.id] && !points && !store.state.chartKey) return 'Needs a Twelve Data key';
  return sync.status === 'offline' ? 'Loads when you connect' : 'Collecting past prices';
}


const meaning = () => el('details', {}, el('summary', {}, 'What these numbers mean'), el('ul', {},
  ['Rise: out of 100 similar times in the past, how many ended higher than they started. 60% means 60 went up and 40 went down.',
    'Falls 10%: out of 100, how many ended at least 10% lower. This measures the final change, not the largest drop along the way.',
    "Likely range targets 80% of final outcomes. Actual coverage varies by year and investment type.",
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
  let first=Infinity;
  const complete=Object.create(null);
  for (const [id,list] of Object.entries(store.log)) {
    if (!list.length) continue;
    for (const [date] of list) first=Math.min(first,date);
    const points=store.history[id]?.points;
    if (!points) continue;
    const through=latest(id.startsWith('crypto:')?'crypto':'stock');
    complete[id]={points:points.filter(([day])=>day<=through)};
  }
  if (!Number.isFinite(first)) return null;
  const r = review(store.log, complete);
  return el('section', {class: 'card'}, el('h2', {}, 'How past estimates did'), r.n < 10
    ? el('p', {}, `The app started keeping its one-month estimates on ${new Date(first).toLocaleDateString([], {month: 'long', day: 'numeric', timeZone: 'UTC'})}. ${r.n ? `${r.n} can be checked so far.` : 'The first can be checked a month later.'} Results appear here once there are 10.`)
    : [el('dl', {class: 'facts'},
      el('div', {}, el('dt', {}, 'Rose'), el('dd', {}, `${whole(r.rose)}, expected ${whole(r.up)}`)),
      el('div', {}, el('dt', {}, 'Fell 10% or more'), el('dd', {}, `${whole(r.fell)}, expected ${whole(r.fall)}`)),
      el('div', {}, el('dt', {}, 'Landed in the likely range'), el('dd', {}, `${whole(r.inside)}, meant to be 80%`))),
    r.paired.n >= 10 ? el('details', {}, el('summary', {}, 'Forecast accuracy vs usual odds'),
      el('p', {}, 'Rise probability · Brier score'),
      el('dl', {class:'facts'}, ...[['Model', r.paired.model], ['Usual odds', r.paired.baseline]].map(([name,value]) =>
        el('div', {}, el('dt', {}, name), el('dd', {}, value.toFixed(4))))),
      el('p',{},'Equal weight per start date · Model '+r.paired.dailyModel.toFixed(4)+' vs usual '+r.paired.dailyBaseline.toFixed(4)),
      el('p',{class:'fine'},'This gives a busy day with many saved forecasts the same weight as a day with just one.'),
      el('p', {class:'fine'}, `Lower is better. Mean squared probability error over ${r.paired.n} non-overlapping windows per instrument combined, across ${r.paired.symbols} symbols and ${r.paired.dates} start dates. Only saved forecasts with their original baseline and both prices qualify. Shared market moves and missing histories can bias results.`)) : null,
    el('p', {class: 'fine'}, `From ${r.n} one-month estimates made on this device. ${r.n < 100 ? "That's still too few to judge by." : 'Stocks tend to move together, so one good or bad month can sway this.'}`)]);
}

export function outlookView() {
  const {items, horizon, oddsSort} = store.state;
  if (!items.length) return [el('section', {class: 'empty'}, el('h2', {}, 'Nothing here yet'), el('p', {}, 'Add a stock, ETF or coin to see its estimate.'), el('button', {type: 'button', class: 'primary', onclick: () => app.openAdd()}, 'Add a symbol'))];
  const rows = items.map(item => { const o = outlookFor(item); return {item, o, h: o?.horizons[horizon] ?? o?.horizons[0]}; }); // coins only have one month
  for (const row of rows) {
    if (row.h && row.h.test.inRangeWorst < .5) row.h = null;
  }
  if (oddsSort !== 'added') rows.sort((a, b) =>
    horizon && a.h && b.h && a.h.days !== b.h.days ? b.h.days - a.h.days : !a.h ? (b.h ? 1 : 0) : !b.h ? -1 : (a.h.fall10 - b.h.fall10) * (oddsSort === 'calm' ? 1 : -1));
  app.order = rows.map(r => r.item.id);
  return [
    pickHorizon(app.render),
    horizon && rows.some(r => r.h?.days === 30) ? el('p', {class: 'fine'}, 'Crypto has one-month estimates only. Risk sorting groups it separately.') : null,
    rows.some(r => r.h && unreliable(r.h, r.o.kind)) ? el('p', {class: 'notice'}, 'Some estimates performed poorly in testing. Open a flagged symbol to review the evidence.') : null,
    items.length > 2 ? chips('Order', [['added', 'My order'], ['calm', 'Calmest'], ['risky', 'Riskiest']], oddsSort, s => { store.set({oddsSort: s}); app.render(); }) : null,
    el('ul', {class: 'list odds'},
      el('li', {class: 'head', 'aria-hidden': 'true'}, el('span', {}, ''), el('span', {}, 'Rise'), el('span', {}, 'Falls 10%')),
      rows.map(({item, o, h}) => {
        const note = !o ? noOutlook(item) : !h ? 'Withheld after poor test results' : o.horizons.length === 1 && horizon ? '1-month estimate' : unreliable(h, o.kind) ? 'Weak calibration' : o.asOf < latest(item.type) ? 'Delayed prices' : RISKS[o.risk];
        return el('li', {}, el('button', {type: 'button', class: 'row', onclick: () => app.openItem(item.id),
          'aria-label': h ? `${item.symbol}: ${whole(h.up)} chance of a rise, ${whole(h.fall10)} chance of falling 10% or more. ${note}` : `${item.symbol}: ${note}`},
        el('span', {class: 'who'}, el('b', {}, item.symbol), el('small', {}, note)),
        el('b', {}, h ? whole(h.up) : '\u2013'), el('b', {}, h ? whole(h.fall10).replace('Under ', '<') : '\u2013')));
      })),
    yourMix(), record(),
    el('section', {class: 'card slim'}, meaning()),
    el('p', {class: 'fine'}, 'Model trained through ' + MODEL.trainedTo + '. Risk estimates vary in quality. Direction is barely predictable. Tap one to see how well it tested. Estimates, not financial advice.')];
}

// The likely range drawn around today's price, which sits in the middle.
function rangeBar(low, high) {
  const far = Math.max(-low, high), at = v => 50 + v / far * 50, short = v => percent(v, 1).replace(/\.\d+/, '');
  const bar = el('i', {class: 'bar'});
  bar.style.left = `${at(low)}%`;
  bar.style.right = `${100 - at(high)}%`;
  return el('div', {class: 'range', role: 'img', 'aria-label': `Likely range: ${short(low)} to ${short(high)}`},
    el('div', {class: 'track'}, bar, el('i', {class: 'now'})),
    el('div', {class: 'line'}, el('b', {}, short(low)), el('small', {}, 'Range from last aligned close'), el('b', {}, short(high))));
}

const weakHoldout = (h, kind) => holdoutFor(kind, h.days)?.observed.down10.skill < 0;
const unreliable = (h, kind) => weakHoldout(h, kind) || h.test.inRangeWorst < .5 || Math.abs(h.test.riskiestSaid - h.test.riskiestWas) > .08;
export function refreshOutlook(view, item) {
  const opened = [...view.querySelectorAll('details')].map(d => d.open);
  const fresh = outlookSection(item);
  fresh.querySelectorAll('details').forEach((d, i) => { d.open = !!opened[i]; });
  if (!view.firstChild?.isEqualNode(fresh)) view.replaceChildren(fresh);
}

export function outlookSection(item) {
  const box = el('section', {class: 'part outlook'});
  function draw() {
    const o = outlookFor(item);
    if (!o) { box.replaceChildren(el('h3', {}, 'Outlook'), el('p', {class: 'fine'}, `${noOutlook(item)}.`)); return; }
    // Coins only have a one-month estimate.
    const h = o.horizons[store.state.horizon] ?? o.horizons[0], t = totals(store.state.items, store.quotes, store.state.cash), mine = position(item, store.quotes[item.id]);
    if (h.test.inRangeWorst < .5) {
      box.replaceChildren(el('h3', {}, 'Outlook for ' + horizonName(h.days)), pickHorizon(draw),
        el('p', {class:'notice'}, 'Estimate withheld. In the weakest test year only ' + whole(h.test.inRangeWorst) +
          ' of outcomes fell inside the intended 80% range. Select a shorter period to review other results.'));
      return;
    }
    const v = verdict(o, h, !t.unpriced && store.state.hidden !== 'all' && isHeld(item) && mine && t.value ? mine.value / t.value : 0), fact = (name, value) => el('div', {}, el('dt', {}, name), el('dd', {}, value));
    const kinds = {stock: 'stocks', fund: 'index funds', crypto: 'coins'}[o.kind];
    box.replaceChildren(el('h3', {}, `Outlook for ${horizonName(h.days)}`),
      ...(o.horizons.length > 1 ? [pickHorizon(draw)] : []),
      el('dl', {class: 'facts'},
        fact('Chance of ending higher', whole(h.up)), fact(`Usual for ${kinds}`, whole(h.usual)),
        fact('Chance of ending down 10% or more', whole(h.fall10)), fact('Chance of ending down 20% or more', whole(h.fall20))),
      weakHoldout(h, o.kind) ? el('p', {class:'notice'}, 'In a separate historical test on ' + holdoutFor(o.kind, h.days).symbols + ' symbols, the usual odds predicted a 10% fall more accurately than the model. Treat this risk estimate with caution.')
        : unreliable(h, o.kind) ? el('p', {class: 'notice'}, 'Weak calibration. In the worst test year the 80% range held only ' + whole(h.test.inRangeWorst) + ' of outcomes.') : null,
      rangeBar(h.low, h.high),
      el('div', {class: 'answer'}, el('p', {class: 'label'}, 'Historical context'), el('h4', {}, v.title), el('p', {}, v.text)),
      el('details', {}, el('summary', {}, 'How far to trust this'), el('ul', {}, trust(o, h).map(line => el('li', {}, line)))),
      meaning(),
      el('p', {class: 'fine'}, `From prices up to ${new Date(o.asOf).toLocaleDateString([], {month: 'short', day: 'numeric', timeZone: 'UTC'})}. An estimate, not financial advice.`));
  }
  draw();
  return box;
}

