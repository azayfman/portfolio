// The Portfolio screen, and the row both lists are made of.
import {ICONS, el, app, button, chartGap, chips, count, dayName, icon, listed, market, nudge, own, past, priceLine, rangedChart, store, sync} from './core.js';
import {glow, roll} from './motion.js';
import {MARKET} from './store.js';
import {sparkline, inRange} from './chart.js';
import {sameMoney} from './trades.js';
import MODEL from './outlook-model.js';
import {isBondFund} from './outlook.js';
import {change, holdingsSeries, isHeld, money, moved, percent, position, price, rough, slices, sortHeld, tone, totals, when} from './math.js';

export function keyNotice() {
  const without = store.state.items.filter(i => i.type === 'stock' && sync.problems[i.id] === 'key');
  if (store.state.key) return without.length ? nudge('Check your Finnhub key', 'Finnhub refused it, so live stock prices are off', 'prices') : null;
  const bare = without.filter(i => !store.quotes[i.id] && store.facts[i.id]).map(i => i.symbol);
  return bare.length ? nudge(`Turn on prices for ${bare.length > 3 ? `${bare.length} stocks` : listed(bare)}`, 'Not in the free daily prices. Add a free Finnhub key', 'prices') : null;
}

export function rowNote(item, quote) {
  const problem = sync.problems[item.id];
  if (problem === 'unknown') return 'Symbol not found';
  if (!quote) return problem === 'key' && store.facts[item.id] ? null : 'No price yet'; // the notice above the list covers a missing key
  if (quote.closing) { // the status line names the day for most of them
    const newest = Math.max(...store.state.items.filter(i => i.type === 'stock').map(i => store.quotes[i.id]?.at ?? 0));
    return newest - quote.at > 20 * 3_600_000 ? `Price from ${dayName(quote.at)}` : null;
  }
  // The status line gives the time for the list. A row says so when its own price is older than that. Stocks rest while the market is closed.
  if (item.type === 'crypto' && (store.state.syncedAt ?? 0) - quote.fetchedAt > 120_000 || item.type === 'stock' && Date.now() - quote.fetchedAt > 86_400_000 * 4) return `Price from ${when(quote.fetchedAt)}`;
  return null;
}

// held is null on the watchlist, or {total, show} where show picks the change to print: today's or the gain so far.
export function row(item, held = null) {
  const quote = store.quotes[item.id], p = held && position(item, quote), note = rowNote(item, quote), move = moved(quote);
  const share = p && held.total ? `${Math.round(p.value / held.total * 100)}% of total` : null;
  const under = held ? [store.state.hidden ? null : count(item.shares, item), share].filter(Boolean).join(', ') || store.nameOf(item)
    : store.nameOf(item) ?? (item.type === 'crypto' ? 'Crypto' : 'Stock or ETF');
  const points = held ? null : past(item), gain = held?.show === 'gain';
  const [amount, base] = gain ? [p?.gain, p?.paid] : held ? [p?.day, p && p.value - p.day] : [move, 1];
  const said = amount === null || amount === undefined ? (gain && p ? 'No cost given' : null) : held && !store.state.hidden ? `${change(amount)} (${percent(amount, base)})` : percent(amount, base);
  return el('li', {'data-id': item.id}, el('button', {type: 'button', class: 'row', onclick: () => app.openItem(item.id)},
    el('span', {class: 'who'}, el('b', {}, item.symbol, item.pinned && !held ? el('i', {class: 'pin', role: 'img', 'aria-label': 'Pinned'}, icon(ICONS.pin)) : null), el('small', {}, note ?? under)),
    points ? sparkline(inRange(points, '1M')) : null,
    el('span', {class: 'figures'},
      quote ? glow(el('b', {}, held ? own(money(p.value)) : price(quote.price)), item.id, quote.price) : el('b', {}, '\u2013'),
      said && el('small', {class: amount === null || amount === undefined ? 'flat' : tone(amount)}, said))));
}

const FUND = /\b(etf|fund|trust|index)\b/i;
export function kindName(item) {
  if (item.type === 'crypto') return 'Crypto';
  if (isBondFund(item)) return 'Bond funds';
  const f = store.facts[item.id];
  return f?.sector ? 'Companies' : MODEL.funds.includes(item.symbol) || FUND.test(store.nameOf(item) ?? '') ? 'Funds' : 'Companies';
}
const sectorName = item => { const kind = kindName(item); return kind === 'Companies' ? store.facts[item.id]?.sector ?? 'Sector not known' : kind; };

function breakdown(items) {
  const ways = {company: i => i.symbol, sector: sectorName, type: kindName}, way = ways[store.state.split] ? store.state.split : 'company', cash = store.state.cash ?? 0;
  const list = slices(items, store.quotes, ways[way], cash);
  if (list.length < 1) return null;
  const top = list.slice(0, 8), rest = list.slice(8), other = rest.reduce((s, x) => s + x.share, 0);
  const one = slices(items.filter(i => kindName(i) === 'Companies' || i.type === 'crypto'), store.quotes, i => i.symbol), whole = slices(items, store.quotes, i => i.symbol, cash), big = whole.find(w => w.share >= .25 && one.some(o => o.name === w.name));
  const field = slices(items, store.quotes, sectorName, cash).find(s => s.share >= .4 && !['Funds', 'Bond funds', 'Cash', 'Sector not known'].includes(s.name));
  const warning = big ? `${big.name} is ${Math.round(big.share * 100)}% of everything here. If it falls by half, so does ${Math.round(big.share * 50)}% of your total.`
    : field ? `${Math.round(field.share * 100)}% is in ${field.name === 'Crypto' ? 'crypto' : field.name.toLowerCase()}, so one bad stretch there would be felt across your portfolio.` : null;
  return el('section', {class: 'card'}, el('h2', {}, 'What you own'),
    chips('Split by', [['company', 'Holding'], ['sector', 'Sector'], ['type', 'Type']], way, v => { store.set({split: v}); app.render(); }),
    el('ul', {class: 'slices'}, [...top, ...(rest.length ? [{name: `${rest.length} more`, share: other}] : [])].map(s => {
      const bar = el('i', {});
      bar.style.width = `${Math.max(1, s.share / list[0].share * 100)}%`;
      return el('li', {}, el('span', {}, s.name), el('b', {}, s.share < .01 ? 'Under 1%' : `${Math.round(s.share * 100)}%`), el('span', {class: 'track'}, bar));
    })),
    warning ? el('p', {class: 'notice'}, warning) : null);
}

function backupNudge() {
  const {changed, backedUp} = store.state, last = backedUp?.at ?? 0;
  if (!store.state.items.some(i => i.trades.length) || changed - (backedUp?.changed ?? 0) < 1 || Date.now() - last < 30 * 86_400_000) return null;
  return nudge(last ? 'Time for a new backup' : 'Back up your portfolio', last ? `Your last one was ${dayName(last)}` : 'It is only stored on this device', 'backup');
}

export function portfolioView() {
  const items = store.state.items.filter(isHeld), {hidden, holdSort, cash} = store.state;
  if (!items.length && !cash) {
    return [el('section', {class: 'empty'}, el('h2', {}, 'No holdings yet'),
      el('p', {}, 'Add something you own, with how much of it you have, to see its value here.'),
      button('Add a holding', () => app.openAdd(), 'primary'), button('Add cash', () => app.openCash(), 'quiet'))];
  }
  const t = totals(store.state.items, store.quotes, cash), priced = t.held - t.unpriced, notes = [];
  if (t.unpriced && priced) notes.push(`${t.unpriced} of ${t.held} holdings have no price yet and are not in the total.`);
  if (t.uncosted && t.paid) notes.push('Gain only counts holdings with a cost.');
  if (t.crypto && t.dayBase) notes.push('For crypto, the past day is the last 24 hours.');
  const both = (amount, base) => hidden ? percent(amount, base) : `${change(amount)} (${percent(amount, base)})`;
  const worth = holdingsSeries(items, store.history, store.quotes), sp = market('stock') ?? (store.history[MARKET.stock.id]?.points);
  if (worth) notes.push("The chart shows what you hold now at past prices. It doesn't know what you held then, so it isn't a fair test of your picks.");
  if (worth?.flat.length) notes.push(`${listed(worth.flat)} ${worth.flat.length === 1 ? 'has' : 'have'} a shorter price history, so the chart holds the first known price before that.`);
  const ways = items.length > 1 ? chips('Holdings show', [['value', 'By size'], ['today', 'Past day'], ['gain', 'Gain so far']], holdSort, v => { store.set({holdSort: v}); app.render(); }) : null;
  const list = sortHeld(items, store.quotes, holdSort);
  app.order = list.map(i => i.id);
  // The fair test: the same money on the same days in the index.
  const same = sp && t.paid ? sameMoney(store.state.items.filter(i => i.trades.length).map(i => i.trades), sp) : null, gained = t.gain + t.realized;
  const score = holdSort === 'gain' ? i => { const p = position(i, store.quotes[i.id]); return p?.paid ? p.gain / p.paid : null; } : i => moved(store.quotes[i.id]);
  const scored = items.map(i => [i, score(i)]).filter(x => x[1] !== null).sort((a, b) => b[1] - a[1]), best = scored[0], worst = scored.at(-1);
  const one = (name, x) => el('div', {}, el('dt', {}, name), el('dd', {}, `${x[0].symbol} `, el('span', {class: tone(x[1])}, percent(x[1], 1)))), span = holdSort === 'gain' ? 'so far' : 'in the past day';
  return [backupNudge(), keyNotice(),
    el('section', {class: 'hero'},
      el('div', {class: 'line'}, el('p', {class: 'label'}, 'Total value'),
        button(hidden ? 'Show amounts' : 'Hide amounts', () => { store.set({hidden: !hidden}); app.render(); }, 'quiet')),
      el('p', {class: 'sum', id: 'sum'}, priced || cash ? roll('sum', t.value, v => own(money(v))) : '\u2013'),
      t.dayBase ? el('p', {}, el('b', {class: tone(t.day)}, both(t.day, t.dayBase)), el('span', {class: 'label'}, ' past day')) : null),
    items.length ? worth ? rangedChart([], range => priceLine(worth, range, {format: v => own(money(v)), short: v => own(rough(v)), label: 'Past value of your current holdings', other: sp && {name: 'S&P 500', points: sp}}), app.render)
      : el('p', {class: 'fine'}, chartGap(items)) : null,
    t.paid || t.realized || t.dividends ? el('dl', {class: 'pair'},
      t.paid ? el('div', {}, el('dt', {}, 'Gain so far'), el('dd', {class: tone(t.gain)}, both(t.gain, t.paid))) : null,
      t.paid ? el('div', {}, el('dt', {}, 'You paid'), el('dd', {}, own(money(t.paid)))) : null,
      t.realized ? el('div', {}, el('dt', {}, 'Profit on sales'), el('dd', {class: tone(t.realized)}, own(change(t.realized)))) : null,
      t.dividends ? el('div', {}, el('dt', {}, 'Dividends, before tax'), el('dd', {}, own(money(t.dividends)))) : null) : null,
    same ? el('section', {class: 'card'}, el('h2', {}, 'Against the S&P 500'),
      el('p', {}, Math.abs(gained - same.gain) < Math.abs(same.gain) * .01 ? 'Your picks and the index are about level.' : gained > same.gain ? 'Your picks are ahead of the index.' : 'The index is ahead of your picks.'),
      el('dl', {class: 'facts'}, el('div', {}, el('dt', {}, 'Your gain'), el('dd', {class: tone(gained)}, own(change(gained)))), el('div', {}, el('dt', {}, 'Same money in the index'), el('dd', {class: tone(same.gain)}, own(change(same.gain))))),
      el('p', {class: 'fine'}, 'As if you had bought and sold an S&P 500 fund with the same money on the same days. Dividends are left out of both.'))
      : t.paid && sp && store.state.items.some(i => i.trades.some(x => x.open)) ? el('p', {class: 'fine'}, 'Add purchase dates to your holdings to see whether they beat the S&P 500.') : null,
    items.length || cash ? el('div', {class: 'stack'}, ways,
      el('ul', {class: 'list'}, list.map(i => row(i, {total: t.value, show: holdSort})),
        el('li', {}, el('button', {type: 'button', class: 'row', onclick: () => app.openCash()}, el('span', {class: 'who'}, el('b', {}, cash ? 'Cash' : 'Add cash')), el('span', {class: 'figures'}, el('b', {}, cash ? own(money(cash)) : '')))))) : null,
    scored.length > 1 ? el('dl', {class: 'pair'}, one(`Best ${span}`, best), one(`Worst ${span}`, worst)) : null,
    breakdown(items),
    notes.length ? el('p', {class: 'fine'}, notes.join(' ')) : null];
}
