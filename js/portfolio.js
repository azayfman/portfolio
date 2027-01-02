import {logo} from './logos.js';
// The Portfolio screen, and the row both lists are made of.
import {ICONS, el, app, button, chartGap, chips, count, dateName, dayName, icon, listed, market, nudge, own, past, priceLine, rangedChart, store, sync} from './core.js';
import {glow, roll} from './motion.js';
import {isBondFund, quoteHealth} from './market.js';
import {MARKET} from './store.js';
import {sparkline, inRange} from './chart.js';
import {openActivity} from './activity.js';
import {tradeAmount, today, looksSplit, sameMoney, spending} from './trades.js';
import MODEL from './outlook-model.js';
import {portfolioHistory, change, dayOf, dayReturn, marketValue, gainText, holdingsSeries, isHeld, maskedPercent, money, moved, percent, portfolioQuotes, position, price, rough, allocationMap, slices, sortHeld, tone, totals, when} from './math.js';

export function removeSymbol(item) {
  if (item.trades.length && !confirm(`Remove ${item.symbol} and all its activity from your portfolio and watchlist? To keep your history, record a sale instead.`)) return null;
  return store.takeOut(item.id);
}

export function keyNotice(items = store.state.items) {
  const without = items.filter(i => i.type === 'stock' && sync.problems[i.id] === 'key');
  if (store.state.key) return without.length ? nudge('Check your Finnhub key', 'Finnhub refused it, so live stock prices are off', 'prices') : null;
  const bare = without.filter(i => !store.quotes[i.id] && store.facts[i.id]).map(i => i.symbol);
  return bare.length ? nudge(`Turn on prices for ${bare.length > 3 ? `${bare.length} stocks` : listed(bare)}`, 'Not in the free daily prices. Add a free Finnhub key', 'prices') : null;
}

export function rowNote(item, quote) {
  const problem = sync.problems[item.id];
  if (item.sum?.marketFrom != null && marketValue(item,quote) === null) return 'Waiting for a post-action price';
  if (problem === 'unknown' && !quote) return 'Symbol not found';
  if (!quote) return problem === 'key' && store.facts[item.id] ? null : 'No price yet'; // the notice above the list covers a missing key
  if (!quote.at) return 'Price time unavailable';
  const health = quoteHealth(item.type,quote);
  if (health === 'Older session' || health === 'Delayed') return 'Price from ' + (quote.closing ? dayName(quote.at) : when(quote.at));
  return null;
}

// held is null on the watchlist, or {total, show} where show picks the change to print: today's or the gain so far.
export function row(item, held = null) {
  const quote = store.quotes[item.id], p = held && position(item, held.quotes?.[item.id] ?? quote), note = rowNote(item, quote), move = moved(quote);
  const {hidden} = store.state;
  const share = hidden !== 'all' && p && held.total ? `${Math.round(p.value / held.total * 100)}% of total` : null;
  const under = held ? [hidden === 'all' || (hidden && store.state.hideUnits) ? null : count(item.shares, item), share].filter(Boolean).join(', ') || store.nameOf(item)
    : store.nameOf(item) ?? (item.type === 'crypto' ? 'Crypto' : 'Stock or ETF');
  const points = held ? null : past(item), gain = held?.show === 'gain';
  const [amount, base] = gain ? [p?.gain, p?.paid] : held ? [p?.day, p?.dayBase] : [move, 1];
  const said = amount === null || amount === undefined ? (gain && p ? 'No cost given' : null) : held ? gainText(amount, base, hidden) : percent(amount, base);
  return el('li', {'data-id': item.id}, el('button', {type: 'button', class: held ? 'row position' : 'row quote', onclick: () => app.openItem(item.id)},
    logo(item.id),
    el('span', {class: 'who'}, el('b', {}, item.symbol, item.pinned && !held ? el('i', {class: 'pin', role: 'img', 'aria-label': 'Pinned'}, icon(ICONS.pin)) : null), el('small', {}, note ?? under)),
    points ? sparkline(inRange(points, '1M')) : held ? null : el('span',{class:'month-gap'},'–'),
    held ? [
      el('span',{class:'position-extra'},el('small',{},'Average cost'),Number.isFinite(item.cost)?own(price(item.cost)):'–'),
      el('span',{class:'position-extra'},el('small',{},'Price'),quote?price(quote.price):'–')
    ] : [
      el('span',{class:'quote-time'},quote?.at?when(quote.at):'–'),
      el('span',{class:'quote-change '+tone(move??0)},move===null?'–':change(quote.price-quote.prev,quote.price<1))
    ],
    el('span', {class: 'figures'},
      quote && (!held || p) ? glow(el('b', {}, held ? own(money(p.value)) : price(quote.price)), item.id, quote.price) : el('b', {}, '\u2013'),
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
  const symbols = new Set(items.filter(i => i.type === 'stock').map(i => i.symbol));
  const holding = i => i.type === 'crypto' && symbols.has(i.symbol) ? i.symbol + ' (crypto)' : i.symbol;
  const ways = {company: holding, sector: sectorName, type: kindName}, way = ways[store.state.split] ? store.state.split : 'company', cash = store.state.cash ?? 0;
  const list = slices(items, store.quotes, ways[way], cash);
  if (list.length < 1) return null;
  const top = list.slice(0, 8), rest = list.slice(8), other = rest.reduce((s, x) => s + x.share, 0);
  const companies = new Set(items.filter(i => (kindName(i) === 'Companies' || i.type === 'crypto') && marketValue(i,store.quotes[i.id]) !== null).map(holding));
  const whole = way === 'company' ? list : slices(items, store.quotes, holding, cash);
  const big = whole.find(w => w.share >= .25 && companies.has(w.name));
  const field = !big && (way === 'sector' ? list : slices(items, store.quotes, sectorName, cash)).find(s => s.share >= .4 && !['Funds', 'Bond funds', 'Cash', 'Sector not known'].includes(s.name));
  const warning = big ? `${big.name} is ${Math.round(big.share * 100)}% of everything here. If it falls by half, so does ${Math.round(big.share * 50)}% of your total.`
    : field ? `${Math.round(field.share * 100)}% is in ${field.name === 'Crypto' ? 'crypto' : field.name.toLowerCase()}, so one bad stretch there would be felt across your portfolio.` : null;
  const rows = [...top, ...(rest.length ? [{name: rest.length + ' more', share: other}] : [])];
  const weight = s => s.share < .01 ? 'Under 1%' : Math.round(s.share * 100) + '%';
  const map = store.state.treemap === true;
  const missing = items.some(i => isHeld(i) && marketValue(i, store.quotes[i.id]) === null);
  const tiles = map && el('div', {class:'allocation-map', 'aria-hidden':'true'}, allocationMap(rows).map(s => {
    const tile = el('div', {}, el('span', {}, s.name), el('b', {}, weight(s)));
    Object.assign(tile.style, {left:s.x+'%', top:s.y+'%', width:s.w+'%', height:s.h+'%'});
    return tile;
  }));
  return el('section', {class: 'card'}, el('h2', {}, 'Your position'),
    chips('Split by', [['company', 'Holding'], ['sector', 'Sector'], ['type', 'Type']], way, v => { store.set({split: v}); app.render(); }),
    chips('Allocation layout', [['bars','Bars'],['map','Treemap']], map ? 'map' : 'bars', v => { store.set({treemap:v === 'map'}); app.render(); }),
    missing ? el('p', {class:'fine'}, 'Weights exclude holdings with missing prices.') : null,
    tiles || null,
    el('ul', {class: map ? 'slices legend' : 'slices'}, rows.map(s => {
      const bar = el('i', {});
      bar.style.width = `${Math.max(1, s.share * 100)}%`;
      return el('li', {}, el('span', {}, s.name), el('b', {}, weight(s)), map ? null : el('span', {class: 'track'}, bar));
    })),
    warning && !missing ? el('p', {class: 'notice'}, warning) : null);
}

function backupNudge() {
  const {changed, backedUp} = store.state, last = backedUp?.at ?? 0;
  if ((!store.state.cash && !store.state.items.some(i => i.trades.length)) || changed - (backedUp?.changed ?? 0) < 1 || Date.now() - last < 30 * 86_400_000) return null;
  return nudge(last ? 'Time for a new backup' : 'Back up your portfolio', last ? `Your last one was ${dayName(last)}` : 'It is only stored on this device', 'backup');
}

// Keep only the last valuation. Store edits replace item, history, facts and
// flow records. Quotes may tick within a session, so compare price and day.
let lastCharts;
function chartValues(active, items) {
  const {state,history,quotes,facts} = store, end = today();
  const inputs = [state.flows,state.cashLedger?.start,state.cashLedger?.opening,end];
  for (const item of active) {
    const {id,type} = item, q = quotes[id];
    inputs.push(item,history[id]?.points,facts[id],dayOf(type,q?.at),q?.price);
  }
  if (lastCharts && inputs.length === lastCharts.inputs.length && inputs.every((v,i) => v === lastCharts.inputs[i])) return lastCharts;
  const worth = holdingsSeries(items.filter(i => marketValue(i,quotes[i.id]) !== null), history, quotes);
  lastCharts = {inputs,worth,...portfolioHistory(state,history,quotes,facts,end)};
  return lastCharts;
}

let compareMarket = false;
function portfolioChart(items, active, {worth,series:history,account}, sp, complete) {
  const gains = complete && history?.gains, invested = history?.invested;
  if (!worth && !invested && !account) return items.length ? el('p', {class: 'fine'}, chartGap(items)) : null;
  const modes = [];
  if (account) modes.push(['account','Account value']);
  if (worth) modes.push(['mix', 'Current mix']);
  if (invested) modes.push(['invested', 'Invested value']);
  if (gains) modes.push(['gain', 'Gain history']);
  const mode = modes.some(([id]) => id === store.state.chartMode) ? store.state.chartMode : modes[0][0];
  const points = {account, mix: worth, gain: gains, invested}[mode];
  const options = mode === 'gain'
    ? {format: v => own(change(v)), label: 'Cumulative gain including dividends', cumulative: true, level: {name: 'Break even', value: 0}}
    : mode === 'account' ? {format: v => own(money(v)), label: 'Account value with cash', invested:true, account:true}
    : mode === 'invested' ? {format: v => own(money(v)), label: 'Historical invested value', invested: true}
      : {format: v => own(money(v)), label: 'Past value of your current holdings', other: compareMarket && sp && {name: 'S&P 500', points: sp}};
  const caption = {account: 'Holdings at available prices plus cash. Includes deposits and withdrawals. Excludes estimated dividends.',
    gain: 'Cumulative gain from trades and recorded or estimated dividends.',
    invested: 'Market value of the shares held on each date. Buys and sales change this value. Cash is excluded.',
    mix: 'Current holdings at past prices, excluding cash. This is a hypothetical mix.'};
  const trades = mode !== 'mix' && store.state.hidden !== 'all' ? active.flatMap(i => i.trades) : [];
  return el('div', {class: 'stack portfolio-plot'},
    modes.length > 1 ? chips('Portfolio chart', modes, mode, next => { store.set({chartMode:next}); app.render(); }) : null,
    el('p', {class: 'fine'}, caption[mode]),
    rangedChart([], range => priceLine(points, range, {...options, portfolio: true, trades,
      short: v => own(rough(v)), formatPercent: store.state.hidden === 'all' ? () => maskedPercent : percent}), app.render),
    mode === 'mix' && sp ? el('label', {class: 'toggle compare'}, 'Compare with S&P 500',
      el('input', {type: 'checkbox', checked: compareMarket, onchange: e => { compareMarket = e.target.checked; app.render(); }})) : null,
    store.state.cashLedger && !account ? el('p', {class:'fine'}, 'Account value needs two or more dates with automatic cash, dated trades and sufficient price history.') : null,
    !invested && active.some(i => i.trades.some(t => t.open)) ? el('p', {class: 'fine'}, 'Add missing purchase dates to unlock invested value history.') : null);
}

// Gross purchases include closed positions. The cash balance, crypto
// purchases and dividends are kept out of the stock and ETF total.
export function purchaseFacts(items, portfolio = false, hidden = store.state.hidden) {
  const {buys, gross, missing, net, basis} = spending(items);
  if (!buys) return null;
  const field = (label, value) => el('div', {}, el('dt', {}, label),
    el('dd', {}, value === null ? 'Incomplete' : own(money(value), hidden)));
  const title = portfolio ? 'Total spent on stocks & ETFs' : 'Total spent';
  const sales = items.some(i => i.sum.sales);
  const reinvested = items.reduce((sum,i) => sum + i.trades.reduce((v,t) => v + (t.drip ? tradeAmount(t) : 0),0),0);
  const fees = items.reduce((sum, i) => sum + i.trades.reduce((v, t) => v + (t.fee || 0), 0), 0);
  const noun = items[0].type === 'crypto' ? 'units' : 'shares';
  const hideCounts = hidden === 'all';
  const splitCount = items.reduce((n, i) => n + i.sum.splits.length, 0);
  const splitText = hideCounts ? 'Splits' : `${splitCount} split${splitCount === 1 ? '' : 's'}`;
  return el('section', {class: 'purchases'},
    el('dl', {class: 'facts'},
      field(missing ? 'Known purchases' + (portfolio ? ' · Stocks & ETFs' : '') : title, buys === missing ? null : gross),
      sales ? [field('After sales', net), field('Remaining cost basis', basis)] : null,
      reinvested ? field('Of which reinvested', reinvested) : null,
      fees ? field('Fees included (buys & sales)', fees) : null),
    missing ? el('p', {class: 'fine'}, hideCounts ? 'Add missing purchase prices for an exact total.' : `${missing} purchase${missing === 1 ? ' needs a price' : 's need prices'} for an exact total.`) : null,
    sales || splitCount ? el('p', {class: 'fine'},
      sales ? `Total includes ${noun} sold. After sales deducts proceeds and excludes dividends. ` : '',
      splitCount ? `${splitText} applied. Spending is unchanged by splits.` : '') : null);
}

function privacyButton(hidden) {
  const [label, next] = !hidden ? ['Hide amounts', 'all']
    : hidden === 'all' ? [store.state.hideUnits ? 'Show percentages' : 'Show % & shares', 'dollars'] : ['Show amounts', false];
  return button(label, () => { store.set({hidden: next}); app.render(); }, 'quiet');
}

function portfolioAmount(value) {
  const text = own(money(value));
  const decimal = text.lastIndexOf('.');
  if (decimal < 0) return text; // Masked balances remain a single string.
  const size = decimal > 14 ? ' extended' : decimal > 10 ? ' long' : '';
  return el('span', {class: 'balance'+size}, text.slice(0, decimal),
    el('span', {class: 'cents'}, text.slice(decimal)));
}

export function portfolioView() {
  const items = store.state.items.filter(isHeld), {hidden, holdSort, cash} = store.state;
  const active = store.state.items.filter(i => i.trades.length);
  if (!active.length && !cash && !store.state.cashLedger) {
    lastCharts = null;
    return [el('section', {class: 'empty'}, el('h2', {}, 'No holdings yet'),
      el('p', {}, 'Add something you own, with how much of it you have, to see its value here.'),
      button('Add a holding', () => app.openAdd(), 'primary'), button('Add cash', () => app.openCash(), 'quiet'))];
  }
  const quotes = portfolioQuotes(active, store.quotes, store.history);
  const t = totals(store.state.items, quotes, cash), priced = t.held - t.unpriced, notes = [];
  const hasCost = priced > t.uncosted;
  const pendingSplits = items.filter(i => i.type === 'stock' && looksSplit(store.quotes[i.id], store.history[i.id]?.points)).map(i => i.symbol);
  const missing = items.filter(i => marketValue(i,store.quotes[i.id]) === null).map(i => i.symbol);
  const unpriced = hidden === 'all' ? 'unpriced holdings' : missing.length > 3 ? `${missing.length} holdings` : listed(missing);
  if (hasCost && t.uncosted) notes.push('Unrealized gain only includes holdings with a cost.');
  if (t.missingSales) notes.push('Enter missing trade prices or check sale quantities to see realized gain.');
  if (t.crypto) notes.push('Crypto gains use dated trades since midnight UTC. Watchlist quotes show rolling 24-hour moves.');
  if (t.noChange) notes.push('Daily change excludes stale sessions and trades or holdings without enough price information.');
  if (t.dividends && active.some(i => i.sum.dividends && !i.trades.some(t => t.k === 'dividend' && !t.matchDate))) {
    notes.push('Dividend estimates use available ex-dividend dates, before tax. Historical coverage may be incomplete.');
  }
  if (active.some(i => i.sum.short)) notes.push('Some sales exceed the shares on record. Check the trade order, quantities and splits in Activity.');
  const charts = chartValues(active, items), {worth} = charts, sp = market('stock') ?? store.history[MARKET.stock.id]?.points;
  if (store.state.chartMode === 'mix' && worth?.flat.length) notes.push(`${listed(worth.flat)} ${worth.flat.length === 1 ? 'has' : 'have'} a shorter price history, so the chart holds the first known price before that.`);
  const ways = items.length > 1 ? chips('Holdings show', [['value', 'By size'], ['today', 'Past day'], ['gain', 'Gain so far']], holdSort, v => { store.set({holdSort: v}); app.render(); }) : null;
  const list = sortHeld(items, quotes, holdSort);
  app.order = list.map(i => i.id);
  // The fair test: the same money on the same days in the index.
  const aligned = !store.state.hideIndexCard && sp?.length && items.every(i => {
    const quote = store.quotes[i.id];
    return quote && dayOf(i.type, quote.at) === sp.at(-1)[0];
  });
  const same = aligned && !pendingSplits.length && t.paid && t.totalGain !== null ? sameMoney(active.map(i => i.trades), sp) : null, gained = t.gain + t.realized;
  const score = holdSort === 'gain' ? i => { const p = position(i, quotes[i.id]); return p?.paid ? p.gain / p.paid : null; } : i => dayReturn(position(i, quotes[i.id]));
  const scored = hidden === 'all' ? [] : items.map(i => [i, score(i)]).filter(x => x[1] !== null).sort((a, b) => b[1] - a[1]), best = scored[0], worst = scored.at(-1);
  const one = (name, x) => el('div', {}, el('dt', {}, name), el('dd', {}, `${x[0].symbol} `, el('span', {class: tone(x[1])}, percent(x[1], 1)))), span = holdSort === 'gain' ? 'so far' : 'in the past day';
  const holdings = el('div', {class: 'stack positions'}, el('h2', {}, 'Holdings'), ways,
      el('ul', {class: 'list'}, list.map(i => row(i, {total: t.value, show: holdSort, quotes})),
        el('li', {}, el('button', {type: 'button', class: 'row', onclick: () => app.openCash()}, el('span', {class: 'who'}, el('b', {}, store.state.cashLedger ? 'Cash · automatic' : cash ? 'Cash' : 'Add cash')), el('span', {class: 'figures'}, el('b', {}, cash ? own(money(cash)) : ''))))));
  const spent = purchaseFacts(active.filter(i => i.type === 'stock'), true);
  const chart = portfolioChart(items, active, charts, sp, t.totalGain !== null);
  const stat = (label, value, base) => el('div', {}, el('dt', {}, label), el('dd', {class: tone(value)}, gainText(value, base, hidden)));
  return [
    el('section', {class: 'hero'},
      el('div', {class: 'line'}, el('p', {class: 'label'}, pendingSplits.length ? 'Provisional value' : t.unpriced ? 'Partial value' : 'Total value'),
        privacyButton(hidden)),
      el('p', {class: 'sum', id: 'sum'}, !items.length || priced || cash ? roll('sum', t.value, portfolioAmount) : '\u2013'),
      t.dayBase || t.day ? el('p', {}, el('b', {class: tone(t.day)}, gainText(t.day, t.dayBase, hidden)), el('span', {class: 'label'}, t.crypto && !active.some(i => i.type === 'stock') ? ' since midnight UTC' : ' past day', cash ? ' · invested only' : '')) : null),
    pendingSplits.length ? el('p', {class: 'notice'}, `Possible split for ${listed(pendingSplits)}. Values and returns may be wrong until the daily update confirms the new share count.`) : null,
    t.unpriced ? el('p', {class: 'notice'}, `Totals and weights exclude ${unpriced} until prices are available.`) : null,
    keyNotice(items),
    store.state.holdingsFirst ? holdings : null,
    ...(store.state.chartFirst ? [chart,spent] : [spent,chart]),
    active.length ? el('section', {class: 'card returns'},
      el('div', {class: 'line'}, el('h2', {}, 'Gains & income'), button('Activity', openActivity, 'quiet')),
      el('dl', {class: 'facts'},
        hasCost ? stat('Unrealized gain', t.gain, t.paid) : null,
        hasCost ? el('div', {}, el('dt', {}, 'Cost basis'), el('dd', {}, own(money(t.paid)))) : null,
        t.sales ? t.missingSales ? el('div', {}, el('dt', {}, 'Realized gain'), el('dd', {}, 'Incomplete')) : stat('Realized gain', t.realized) : null,
        t.dividends ? el('div', {}, el('dt', {}, 'Dividends'), el('dd', {}, own(money(t.dividends)))) : null,
        t.totalGain !== null && (t.sales || t.dividends) ? stat('Total gain incl. dividends', t.totalGain) : null),
      t.dayBase ? el('details', {id: 'daily-calculation'}, el('summary', {}, 'How daily change works'),
        el('p', {class: 'fine'}, 'Stock gains include sales and fees for the latest quoted session. The percentage uses the previous value plus new purchases, excluding cash and dividends. Undated balances count as held overnight. Crypto uses the last completed UTC close plus dated purchases and net sales.')) : null,
      !hasCost && t.uncosted ? el('p', {class: 'fine'}, 'Add purchase costs to see unrealized gain.') : null,
      !items.length ? el('p', {class: 'fine'}, store.state.cashLedger ? 'No open positions. Automatic cash is on.' : 'No open positions. Update cash separately to include sale proceeds.') : null) : null,
    notes.length ? el('p', {class: 'fine'}, notes.join(' ')) : null,
    store.state.hideIndexCard ? null : same ? el('section', {class: 'card'}, el('h2', {}, 'Against the S&P 500'),
      el('p', {}, Math.abs(gained - same.gain) <= Math.abs(same.gain) * .01 ? 'Your picks and the index are about level.' : gained > same.gain ? 'Your picks are ahead of the index.' : 'The index is ahead of your picks.'),
      el('dl', {class: 'facts'}, el('div', {}, el('dt', {}, 'Your gain'), el('dd', {class: tone(gained)}, own(change(gained)))), el('div', {}, el('dt', {}, 'Same money in the index'), el('dd', {class: tone(same.gain)}, own(change(same.gain))))),
      el('p', {class: 'fine'}, `Through ${dateName(sp.at(-1)[0])}. SPY uses the latest available price on or up to five days before each trade. Both sides exclude dividends.`))
      : t.paid && sp ? el('p', {class: 'fine'}, active.some(i => i.trades.some(x => x.open))
        ? 'Add purchase dates to your holdings to see whether they beat the S&P 500.'
        : !aligned ? 'SPY comparison paused until valuation dates match.'
          : 'SPY comparison needs complete trade and market prices, confirmed splits and enough proceeds to cover each sale.') : null,
    store.state.holdingsFirst ? null : holdings,
    active.some(i => !isHeld(i)) ? el('details', {id: 'closed-positions'}, el('summary', {}, 'Closed positions & other activity'),
      el('ul', {class: 'list'}, active.filter(i => !isHeld(i)).map(i => el('li', {}, button([
        el('b', {}, i.symbol), el('span', {}, i.sum.missingSales ? 'Incomplete' : own(change(i.sum.realized + i.sum.dividends))),
      ], () => app.openItem(i.id), 'row')))), el('p', {class: 'fine'}, 'Realized gains plus recorded or estimated dividends.')) : null,
    hidden !== 'all' && scored.length > 1 ? el('dl', {class: 'pair'}, one(`Best ${span}`, best), one(`Worst ${span}`, worst)) : null,
    hidden === 'all' || store.state.hideBreakdown ? null : breakdown(items), backupNudge()];
}
