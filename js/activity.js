// One view of activity across holdings, including positions sold in full.
import {app, button, chips, count, dateName, el, own, store} from './core.js';
import {change, money, price, tone} from './math.js';
import {activity, activityCSV, activityTotals, KINDS, splitLabel} from './trades.js';
import {openSheet} from './sheet.js';

const yearOf = t => t.open ? 'undated' : String(new Date(t.d).getUTCFullYear());

function summary(rows, hidden) {
  const totals = activityTotals(rows);
  const labels = {buy: 'Purchases', sell: 'Sale proceeds', profit: 'Realized gain', dividend: 'Dividends'};
  return el('dl', {class: 'facts'}, Object.entries(labels).map(([k, label]) => {
    const n = totals[k];
    if (n === undefined) return null;
    const profit = k === 'profit' && n !== null;
    return el('div', {}, el('dt', {}, label), el('dd', {class: profit ? tone(n) : null},
      n === null ? 'Missing price' : own(profit ? change(n) : money(n), hidden)));
  }));
}

function entry(t, back, hidden) {
  if (t.k === 'conversion') return el('li', {}, button([
    el('span', {}, el('b', {}, t.from+' → '+t.symbol), el('small', {},dateName(t.d))),
    el('span', {},el('b', {},t.ratio+' for 1'),el('small', {},'Basis carried over'))
  ],() => app.openItem(t.id,0,back),'trade split-entry'));
  if (t.k === 'split') return el('li', {}, button([
    el('span', {}, el('b', {}, t.symbol + (t.manual ? ' · Statement split' : ' · Stock split')), el('small', {}, dateName(t.d))),
    el('span', {}, el('b', {}, splitLabel(t.ratio)), el('small', {}, 'Cost unchanged')),
  ], () => app.openItem(t.id, 0, back), 'trade split-entry'));
  const title = t.open ? 'Opening balance' : t.automatic ? 'Est. dividend' : t.drip ? 'Reinvested' : KINDS[t.k];
  const detail = t.k !== 'dividend' && hidden !== 'all' && !(hidden && store.state.hideUnits)
    ? el('small', {}, count(t.n, t), hidden || t.p === null ? '' : ` at ${price(t.p)}`, t.fee && !hidden ? ` · fee ${money(t.fee)}` : '') : null;
  return el('li', {}, button([
    el('span', {}, el('b', {}, `${t.symbol} · ${title}`), el('small', {}, t.open ? 'No purchase date' : dateName(t.d)), t.fx && !hidden ? el('small',{},t.fx.value+' '+t.fx.code+(t.k==='dividend'?'':' per unit')+' · rate '+t.fx.rate+' USD') : null, detail),
    el('span', {}, el('b', {}, t.amount === null ? 'No price' : own(money(t.amount), hidden)),
      t.k === 'sell' ? el('small', {}, t.profit === null ? 'Gain unknown' : el('span', {class: tone(t.profit)}, own(change(t.profit), hidden), t.profit < 0 ? ' loss' : ' gain')) : null),
  ], () => app.openItem(t.id, 0, back), 'trade'));
}

function download(rows) {
  const url = URL.createObjectURL(new Blob([activityCSV(rows)], {type: 'text/csv;charset=utf-8'}));
  el('a', {href: url, download: `portfolio-activity-${new Date().toISOString().slice(0, 10)}.csv`}).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function openActivity() {
  const box = el('div', {class: 'stack activity'});
  let hidden = store.state.hidden;
  let kind = '', year = '', id = '', limit = 40, rows, previous, items, years;
  const pick = (name, options, value, change) => el('select', {'aria-label': name, onchange: e => {
    change(e.target.value);
    reset();
    box.querySelector(`[aria-label="${name}"]`).focus({preventScroll: true});
  }}, options.map(([v, label]) => el('option', {value: v, selected: v === value}, label)));
  function reset() { limit = 40; draw(); }
  function draw() {
    if (!years.includes(year)) year = '';
    if (!items.some(i => i.id === id)) id = '';
    const selected = rows.filter(t => (!kind || t.k === kind) && (!year || yearOf(t) === year) && (!id || t.id === id));
    const yearsList = years.filter(y => y !== 'undated').map(y => [y, y]);
    if (years.includes('undated')) yearsList.push(['undated', 'Undated']);
    const list = el('ul', {}, selected.slice(0, limit).map(t => entry(t, show, hidden)));
    const more = button('Show more', () => {
      list.append(...selected.slice(limit,limit+40).map(t => entry(t,show,hidden)));
      limit += 40;
      if (selected.length <= limit) more.remove();
    }, 'secondary');
    box.replaceChildren(
      el('div', {class: 'filters'},
        pick('Activity year', [['', 'All years'], ...yearsList], year, v => year = v),
        pick('Activity symbol', [['', 'All symbols'], ...items.map(i => [i.id, i.type === 'crypto' ? i.symbol + ' · Crypto' : i.symbol])], id, v => id = v)),
      chips('Activity type', [['', 'All'], ['buy', 'Buys'], ['sell', 'Sales'], ['dividend', 'Dividends'], ['split', 'Splits'],...(rows.some(r=>r.k==='conversion') ? [['conversion','Conversions']] : [])], kind, v => { kind = v; reset(); }),
      ...(!selected.length ? [el('p', {class: 'fine'}, 'No activity matches these filters.')] : [
        summary(selected, hidden),
        el('div', {class: 'line'}, el('b', {}, hidden === 'all' ? 'Entries' : `${selected.length} ${selected.length === 1 ? 'entry' : 'entries'}`),
          hidden ? button('Show amounts', () => { hidden = false; draw(); }, 'quiet')
            : button('Export CSV', () => download(selected), 'quiet')),
        list, ...(selected.length > limit ? [more] : []),
        el('p', {class: 'fine'}, 'Tap a row to open the symbol. Realized gains use average cost unless specific lots were recorded for a symbol. Use a JSON backup for all activity, including ticker changes and manual splits. Estimated dividends use the available ex-dividend dates and may be incomplete. Use a matching ex-dividend date to replace one estimate. Other manual dividends override all estimates for that symbol. Purchase and sale amounts include recorded fees.'),
      ]));
  }
  function refresh() {
    const current = store.state.items;
    if (previous === current) return;
    previous = current;
    rows = activity(current, store.facts);
    items = current.filter(i => i.trades.length).sort((a, b) => a.symbol.localeCompare(b.symbol));
    years = [...new Set(rows.map(yearOf))];
    draw();
  }
  function show() {
    previous = null;
    refresh();
    openSheet('Activity', box, {redraw: refresh});
  }
  show();
}
