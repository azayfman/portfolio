import {closingAlert} from './background.js';
// The Watchlist screen: search, groups, order, and notes about targets that were reached.
import {basket} from './reports.js';
import {dateName, ICONS, el, app, sync, wake, button, chips, icon, searchBox, store, toast, own} from './core.js';
import {closeSheet, openSheet, field} from './sheet.js';
import {cleanAmount} from './store.js';
import {breadth} from './pulse.js';
import {quoteHealth, lastClosed, advanceTrail, adjustTargets, crossedTargets} from './market.js';
import {looksSplit} from './trades.js';
import {percent, tone, price, sorted, when} from './math.js';
import {keyNotice, removeSymbol, row} from './portfolio.js';
import {play} from './motion.js';

const LONG = 8; // a shorter list needs no search box
let editing = false, subset='';
const search = searchBox('Search your list', () => app.render()), text = () => search.firstChild.value.trim().toLowerCase();

import {account,disk} from './accounts.js';
const ALERTS = 'pf:alerts';
function alertHistory() {
  try {
    return JSON.parse(disk.getItem(ALERTS) || '[]').filter(h =>
      typeof h?.id === 'string' && Number.isFinite(h.at) && Number.isFinite(h.price) && Number.isFinite(h.target)).slice(0, 100);
  } catch { return []; }
}

function recordAlerts(id, hits) {
  try {
    const rows = [...hits.map(({side, price, target, at}) => ({id, side, price, target, at})), ...alertHistory()];
    disk.setItem(ALERTS, JSON.stringify(rows.slice(0, 100)));
    return true;
  } catch { return false; }
}

function alertSheet() {
  const items = store.state.items.filter(i => store.quotes[i.id]?.price);
  const pick = el('select', {id: 'alert-symbol'}, items.map(i => el('option', {value: i.id}, i.symbol, i.type === 'crypto' && ' (crypto)')));
  const above = field('alert-up', 'Rise by (%)', {inputmode: 'decimal'});
  const trail = el('input',{type:'checkbox'});
  const below = field('alert-down', 'Fall by (%)', {inputmode: 'decimal'});
  const preview = el('p', {class: 'fine', role: 'status'}), result = el('p', {role: 'status'});
  let shown;
  function calculate(event) {
    event?.preventDefault();
    const item = store.find(pick.value), quote = store.quotes[pick.value];
    if (!item || !quote) return;
    const changed = event && shown?.price !== quote.price;
    shown = quote;
    const up = cleanAmount(above[1].value), down = cleanAmount(below[1].value);
    const high = up ? quote.price * (1 + up / 100) : null, low = down ? quote.price * (1 - down / 100) : null;
    preview.textContent = `${item.symbol} at ${price(quote.price)} · ${when(quote.at)}`;
    result.textContent = '';
    if (trail.checked && !down) { result.textContent = 'Enter a fall percentage for the trailing alert.'; return; }
    if (!up && !down && !event && up === null && down === null) return;
    if (up === undefined || down === undefined || up === 0 || down === 0 || down >= 100 ||
        (!high && !low) || high && (!Number.isFinite(high) || high <= quote.price) || low && low >= quote.price) {
      result.textContent = 'Enter a positive percentage for either side or both. A fall must be less than 100%.';
      return;
    }
    const text = [high && 'Above ' + price(high), low && (trail.checked ? 'Trailing below ' : 'Below ') + price(low)].filter(Boolean).join(' · ');
    result.textContent = text;
    if (!event) return;
    if (changed) { result.textContent = 'Price changed. Review the new targets and tap again. ' + text; return; }
    if ((item.above || item.below) && !confirm(`Replace existing targets for ${item.symbol} with these targets? ${text}`)) return;
    store.edit(item.id, {above: high, below: low, trail:trail.checked ? down : null, trailAt:null, targetAt: Date.now(), hit: null});
    result.textContent = store.saveFailed || store.conflict || store.damaged ? 'Could not save targets.' : 'Targets saved. ' + text;
    app.render();
  }
  const form = el('form', {onsubmit: calculate, oninput: () => calculate()},
    el('label', {for: pick.id}, 'Symbol'), pick, preview, above, below,
    el('label',{class:'toggle'},'Trail the fall alert',trail),
    el('p', {class: 'fine'}, 'Trailing raises the lower target as new quoted prices rise. It ignores unobserved intraday highs and lows. Other targets stay fixed. Saving replaces both targets. Alerts never place orders.'),
    result, el('button', {class: 'primary'}, 'Set targets'));
  const log = el('div', {class: 'stack'});
  function redraw() {
    const rows = alertHistory();
    log.replaceChildren(el('h3', {}, 'Alert history'),
      el('p', {class: 'fine'}, 'Up to 100 alerts on this device, separate from backups. Times refer to the quote, not the exact crossing.'),
      ...rows.map(h => el('p', {}, el('b', {}, h.id.split(':')[1]), h.side === 'above' ? ' rose to ' : ' fell to ',
        own(price(h.price)), ' · Target ', own(price(h.target)), el('br'), el('small', {}, new Date(h.at).toLocaleString()))),
      rows.length ? button('Clear history', () => {
        if (!confirm('Clear alert history on this device? Active targets stay in place.')) return;
        try { disk.removeItem(ALERTS); redraw(); } catch { toast('Could not clear history'); }
      }, 'secondary') : el('p', {class: 'fine'}, 'No alerts recorded yet.'));
  }
  calculate();
  redraw();
  openSheet('Price alerts', [el('p', {class: 'fine'}, 'The app checks available quotes while open. Delayed data and gaps can miss a crossing.'),
    store.state.hidden ? el('p', {}, 'Show amounts in Portfolio to set percentage targets.') : items.length ? form : el('p', {}, store.state.items.length?'Waiting for prices.':'Add a symbol to create new targets.'), account?.encrypted ? null : closingAlert(items,account,store.state.hidden), log].filter(Boolean),
    {redraw: () => { if (shown !== store.quotes[pick.value]) calculate(); redraw(); }});
}

// Compares prices with targets. Each is reported once, and stays on the list until it is cleared.
export function checkTargets() {
  for (const i of store.state.items) {
    if (i.sum?.adjustedFrom != null || !i.above && !i.below || store.conflict || store.damaged) continue;
    const q = store.quotes[i.id];
    if (!q) continue;
    // Old saves lack a target date. Start tracking splits at their last known quote.
    const fix = !i.targetAt ? {targetAt: q.at} : adjustTargets(i, store.facts[i.id]?.splits);
    if (fix) {
      if (!store.edit(i.id, fix)) continue;
      if (i.targetAt) toast(`${i.symbol} targets adjusted for a split`);
    }
    if (i.type === 'stock' && looksSplit(q, store.history[i.id]?.points)) continue;
    const current = fix ? {...i,...fix} : i;
    const trail = advanceTrail(current,q);
    if (trail) {
      if (!store.set({items:store.state.items.map(item=>item.id === i.id ? {...item,...trail} : item)})) continue;
    }
    const hits = crossedTargets(trail ? {...current,...trail} : current, q);
    if (!hits.length) continue;
    const [first, other] = i.hit ? [i.hit, hits[0]] : hits;
    if (!store.mark(i.id, other ? {...first, other} : first)) continue;
    const logged = !store.conflict && !store.damaged && recordAlerts(i.id, hits);
    const {side, target} = hits[0];
    const message = hits.length > 1 ? 'crossed both targets' :
      `${side === 'above' ? 'rose to' : 'fell to'} your ${own(price(target))} target`;
    toast(`${i.symbol} ${message}` + (logged ? '' : ' · History not saved'), 'Open', () => app.openItem(i.id));
  }
}

function reached(items) {
  return items.filter(i => i.hit).flatMap(i => [i.hit, i.hit.other].filter(Boolean).map(hit =>
    el('section', {class: 'notice line'},
      el('p', {}, el('b', {}, i.symbol), ` ${hit.side === 'above' ? 'rose to' : 'fell to'} ${own(price(hit.price))}, reaching your ${own(price(hit.target))} target. Quote from ${when(hit.at)}.`),
      button('Clear', () => {
        const keep = hit === i.hit ? i.hit.other : {...i.hit, other: null};
        store.edit(i.id, {hit: keep ?? null, [hit.side]: null, ...(hit.side === 'below' && {trail:null,trailAt:null})});
        app.render();
      }, 'quiet'))));
}

function editor(items) {
  const list = el('ul', {class: 'list editing'}, items.map(item => {
    const grip = el('button', {type: 'button', class: 'grip', 'aria-label': `Move ${item.symbol}. Use the up and down arrow keys`}, icon(ICONS.grip)), li = el('li', {'data-id': item.id}, grip,
      el('span', {class: 'who'}, el('b', {}, item.symbol), el('small', {}, store.nameOf(item) ?? '')),
      button(icon(ICONS.pin), () => { store.edit(item.id, {pinned: !item.pinned}); app.render(); }, 'star', {'aria-label': `Pin ${item.symbol} to the top`, 'aria-pressed': String(item.pinned)}),
      button(icon(ICONS.minus), () => { const undo = removeSymbol(item); if (!undo) return; app.render(); toast(`${item.symbol} removed`, 'Undo', () => { undo(); app.render(); }); }, 'minus', {'aria-label': `Remove ${item.symbol}`}));
    grip.addEventListener('keydown', e => {
      const to = e.key === 'ArrowUp' ? li.previousElementSibling : e.key === 'ArrowDown' ? li.nextElementSibling?.nextElementSibling ?? null : undefined;
      if (to === undefined || e.key === 'ArrowUp' && !to || e.key === 'ArrowDown' && !li.nextElementSibling) return;
      e.preventDefault();
      store.move(item.id, to?.dataset.id);
      app.render();
      document.querySelector(`[data-id="${CSS.escape(item.id)}"] .grip`)?.focus();
    });
    grip.addEventListener('pointerdown', e => {
      if (!e.isPrimary || e.button !== 0) return;
      grip.setPointerCapture(e.pointerId);
      list.dataset.busy = ''; // holds off redraws until the row is dropped
      li.classList.add('lifted');
      let from = e.clientY, latest = e, frame;
      const drag = m => {
        latest = m;
        cancelAnimationFrame(frame);
        const shift = m.clientY < 90 ? -8 : m.clientY > innerHeight - 100 ? 8 : 0;
        if (shift) frame = requestAnimationFrame(() => {
          if (!grip.isConnected || !grip.hasPointerCapture(e.pointerId)) return;
          const before = scrollY;
          scrollBy(0, shift);
          if (before !== scrollY) {
            from -= scrollY - before;
            drag(latest);
          }
        });
        li.style.transform = `translateY(${m.clientY - from}px)`;
        for (const other of [li.previousElementSibling, li.nextElementSibling]) {
          if (!other) continue;
          const box = other.getBoundingClientRect(), up = other === li.previousElementSibling, middle = box.top + box.height / 2;
          if (up ? m.clientY > middle : m.clientY < middle) continue;
          if (up) other.before(li); else other.after(li);
          grip.setPointerCapture(m.pointerId); // moving the row in the page lets go of the finger
          from += up ? -box.height : box.height;
          li.style.transform = `translateY(${m.clientY - from}px)`;
          play(other, [{transform: `translateY(${up ? -box.height : box.height}px)`}, {transform: 'none'}], 200);
          break;
        }
      };
      const drop = event => {
        cancelAnimationFrame(frame);
        grip.removeEventListener('pointermove', drag);
        delete list.dataset.busy;
        li.classList.remove('lifted');
        li.style.transform = '';
        if (event.type === 'pointerup') store.move(item.id, li.nextElementSibling?.dataset.id);
        app.render();
      };
      grip.addEventListener('pointermove', drag);
      grip.addEventListener('pointerup', drop, {once: true});
      grip.addEventListener('pointercancel', drop, {once: true});
    });
    return li;
  }));
  return list;
}

function mapSheet(items) {
  const output = el('div',{class:'stack'});
  let period = 30;
  function show(days) {
    period = days;
    const yesterday = (Math.floor(Date.now()/86400000)-1)*86400000;
    const end = items.every(i=>i.type === "crypto") ? yesterday : items.some(i=>i.type === "crypto") ? Math.min(lastClosed(), yesterday) : lastClosed();
    const {start, rows, mean} = basket(items, store.history, end, days);
    output.replaceChildren(chips('Return period',[[7,'1W'],[30,'1M'],[90,'3M'],[365,'1Y']],period,show),
      el('p',{class:'fine'},dateName(start),' – ',dateName(end),' · ',rows.length,' of ',items.length,' priced'),
      el('p',{class:'sum small'},mean == null ? 'No matching prices' : percent(mean,1)),
      el('p',{class:'fine'},'Equal starting dollars in each priced symbol on the filtered list. Uses saved closes up to four days before each date. Excludes dividends, fees and missing histories. Darker tiles indicate larger absolute moves.'),
      el('div',{class:'heat-grid'},rows.map(({item,move})=>{
        const tile = button([el('b',{},item.symbol),el('span',{},percent(move,1))],()=>app.openItem(item.id),'heat-cell '+tone(move));
        tile.style.setProperty('--intensity',Math.min(28,5+Math.abs(move)*135)+'%');
        return tile;
      })));
  }
  show(period);
  openSheet('Watchlist returns',output);
}

function bulkSheet(items) {
  const boxes = items.map(i=>el('input',{type:'checkbox',value:i.id}));
  const [label,group] = field('batch-group','Group name',{maxlength:24});
  const error = el('p',{class:'error',role:'alert'});
  const apply = patch => {
    const ids = new Set(boxes.filter(b=>b.checked).map(b=>b.value));
    if (!ids.size) {error.textContent='Select at least one symbol.';return;}
    const updated = store.state.items.map(i=>ids.has(i.id)?{...i,...patch}:i);
    if (!store.set({items:updated,changed:store.state.changed+1})) {error.textContent='Could not save changes.';return;}
    closeSheet();
    app.render();
    toast('Updated '+ids.size+' symbols');
  };
  openSheet('Edit multiple symbols',el('div',{class:'stack'},
    el('div',{class:'pair-buttons'},button('Select all',()=>boxes.forEach(b=>b.checked=true)),button('Select none',()=>boxes.forEach(b=>b.checked=false))),
    el('div',{class:'bulk-items'},items.map((i,index)=>el('label',{class:'toggle'},i.symbol+' · '+i.type,boxes[index]))),
    label,group,error,
    el('div',{class:'pair-buttons'},button('Set group',()=>{
      if (!group.value.trim()) {error.textContent='Enter a group name.';return;}
      apply({group:group.value.trim()});
    }),button('Clear group',()=>apply({group:''}))),
    el('div',{class:'pair-buttons'},button('Pin selected',()=>apply({pinned:true})),button('Unpin selected',()=>apply({pinned:false})))));
}

function coverageSheet() {
  const rows = el('div',{class:'stack'});
  const reasons = {network:'Connection failed', denied:'Plan does not cover this quote', key:'No working live key',
    limit:'Provider limit reached', unknown:'Symbol unavailable', stale:'New quote was older than the saved one'};
  const retry = button('Refresh prices', () => wake());
  function draw() {
    retry.disabled = sync.status === 'updating';
    const now = Date.now();
    const items = store.state.items.map(i => {
      const q = store.quotes[i.id], issue = sync.problems[i.id], prices = store.history[i.id]?.points;
      const health = quoteHealth(i.type,q,now);
      const alert = !['Recent','Daily close'].includes(health);
      const source = !q ? '' : i.type === 'crypto' ? 'Coinbase' : q.closing ? 'Daily feed' : q.provider==='Twelve Data' ? 'Twelve Data' : 'Finnhub';
      return {alert, row:el('li',{},button([
        el('span',{class:'who'},el('b',{},i.symbol,' · ',health),
          el('small',{},q?.at ? source+' · '+when(q.at) : 'Price date unavailable'),
          issue && reasons[issue] ? el('small',{},reasons[issue]) : null,
          el('small',{},prices?.length ? 'History through '+dateName(prices.at(-1)[0]) : 'No saved chart history'))
      ],()=>app.openItem(i.id),'row'))};
    });
    const late = items.filter(i=>i.alert).length;
    rows.replaceChildren(el('p',{class:'fine',role:'status'}, late+' of '+items.length+' missing or delayed. Stock quotes older than 15 minutes during trading or behind the last completed session are flagged. Crypto uses three minutes.'),
      el('ul',{class:'list'},items.sort((a,b)=>b.alert-a.alert).map(i=>i.row)));
  }
  draw();
  openSheet('Price coverage',el('div',{class:'stack'},retry,rows),{redraw:draw});
}

export function watchlistView() {
  const {items, sort} = store.state;
  if (!items.length) {
    editing = false;
    return [el('section', {class: 'empty'}, el('h2', {}, 'Nothing here yet'), el('p', {}, 'Add a stock, ETF or coin to follow its price.'), button('Add a symbol', () => app.openAdd(), 'primary'),
      button('Price alerts',alertSheet,'quiet'))];
  }
  if (editing) return [el('div', {class: 'line'}, el('p', {class: 'fine'}, 'Drag to set My order. Pins take priority on the watchlist.'), button('Done', () => { editing = false; app.render(); }, 'quiet')), editor(items)];
  const groups = [...new Set(items.map(i => i.group).filter(Boolean))].sort(), group = groups.includes(store.state.group) ? store.state.group : '', q = items.length > LONG ? text() : '';
  const selections=[['','Everything'],['pinned','Pinned'],['stock','Stocks'],['crypto','Crypto'],['alerts','Targets'],['ungrouped','Ungrouped']];
  const includes=i=>!subset || (subset==='pinned'?i.pinned:subset==='alerts'?i.above||i.below:subset==='ungrouped'?!i.group:i.type===subset);
  const found = items.filter(i => includes(i) && (!group || i.group === group) && (!q || i.symbol.toLowerCase().includes(q) || (store.nameOf(i) ?? '').toLowerCase().includes(q)));
  const list = sorted(found, store.quotes, sort), shown = [...list.filter(i => i.pinned), ...list.filter(i => !i.pinned)];
  app.order = shown.map(i => i.id);
  return [...reached(found), keyNotice(found), store.state.hideBreadth ? null : breadth(found),
    el('div',{class:'line watch-tools'},button('Price alerts', alertSheet, 'quiet'),
      found.length && store.state.hidden !== 'all' ? button('Heatmap',()=>mapSheet(found),'quiet') : null,
      found.length ? button('Bulk edit',()=>bulkSheet(found),'quiet') : null),
    button('Strategy ratings',()=>app.strategyBoard('mine'),'secondary wide'),
    items.length > LONG ? search : null,
    items.length>2 || subset ? chips('Watchlist filter',selections,subset,value=>{subset=value;app.render();}) : null,
    groups.length ? chips('Group', [['', 'All'], ...groups.map(g => [g, g])], group, g => { store.set({group: g}); app.render(); }) : null,
    items.length > 2 ? chips('Order', [['added', 'My order'], ['up', 'Gainers'], ['down', 'Losers'], ['name', 'A to Z']], sort, how => { store.set({sort: how}); app.render(); }) : null,
    shown.length ? el('ul', {class: 'list watch-prices'},
      el('li', {class: 'price-head'}, el('span', {}, 'Symbol'), el('span', {}, '1 month'),
        el('span',{class:'quote-time'},'As of'), el('span',{class:'quote-change'},'Day change'), el('span', {}, 'Price · day')),
      shown.map(i => row(i))) : el('div', {class:'stack'},'Nothing on your list matches.',
      button('Clear watchlist filters',()=>{subset='';search.firstChild.value='';store.set({group:''});app.render();},'quiet')),
    button('Price coverage',coverageSheet,'quiet wide'),
    items.length > 1 && !q && !group && !subset ? button('Reorder or remove', () => { editing = true; store.set({sort: 'added'}); app.render(); }, 'quiet wide') : null];
}
