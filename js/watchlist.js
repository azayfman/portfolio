// The Watchlist screen: search, groups, order, and notes about targets that were reached.
import {ICONS, el, app, button, chips, icon, searchBox, store, toast} from './core.js';
import {breadth} from './pulse.js';
import {price, sorted} from './math.js';
import {keyNotice, removeSymbol, row} from './portfolio.js';
import {play} from './motion.js';

const LONG = 8; // a shorter list needs no search box
let editing = false;
const search = searchBox('Search your list', () => app.render()), text = () => search.firstChild.value.trim().toLowerCase();

// Compares prices with targets. Each is reported once, and stays on the list until it is cleared.
export function checkTargets() {
  for (const i of store.state.items) {
    const q = store.quotes[i.id];
    if (!q || i.hit) continue;
    const side = i.above && q.price >= i.above ? 'above' : i.below && q.price <= i.below ? 'below' : null;
    if (!side) continue;
    store.mark(i.id, {side, target: i[side], price: q.price, at: q.at});
    toast(`${i.symbol} ${side === 'above' ? 'rose to' : 'fell to'} your ${price(i[side])} target`, 'Open', () => app.openItem(i.id));
  }
}
function reached() {
  return store.state.items.filter(i => i.hit).map(i => el('section', {class: 'notice line'},
    el('p', {}, el('b', {}, i.symbol), ` ${i.hit.side === 'above' ? 'rose to' : 'fell to'} ${price(i.hit.price)}, reaching your ${price(i.hit.target)} target.`),
    button('Clear', () => { store.edit(i.id, {hit: null, [i.hit.side]: null}); app.render(); }, 'quiet')));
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
      grip.setPointerCapture(e.pointerId);
      list.dataset.busy = ''; // holds off redraws until the row is dropped
      li.classList.add('lifted');
      let from = e.clientY;
      const drag = m => {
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
      const drop = () => {
        grip.removeEventListener('pointermove', drag);
        delete list.dataset.busy;
        li.classList.remove('lifted');
        li.style.transform = '';
        store.move(item.id, li.nextElementSibling?.dataset.id);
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

export function watchlistView() {
  const {items, sort} = store.state;
  if (!items.length) {
    editing = false;
    return [el('section', {class: 'empty'}, el('h2', {}, 'Nothing here yet'), el('p', {}, 'Add a stock, ETF or coin to follow its price.'), button('Add a symbol', () => app.openAdd(), 'primary'))];
  }
  if (editing) return [el('div', {class: 'line'}, el('p', {class: 'fine'}, 'Drag to reorder. Pinned ones stay at the top.'), button('Done', () => { editing = false; app.render(); }, 'quiet')), editor(items)];
  const groups = [...new Set(items.map(i => i.group).filter(Boolean))].sort(), group = groups.includes(store.state.group) ? store.state.group : '', q = items.length > LONG ? text() : '';
  const found = items.filter(i => (!group || i.group === group) && (!q || i.symbol.toLowerCase().includes(q) || (store.nameOf(i) ?? '').toLowerCase().includes(q)));
  const list = sorted(found, store.quotes, sort), shown = [...list.filter(i => i.pinned), ...list.filter(i => !i.pinned)];
  app.order = shown.map(i => i.id);
  return [...reached(), keyNotice(), breadth(items),
    items.length > LONG ? search : null,
    groups.length ? chips('Group', [['', 'All'], ...groups.map(g => [g, g])], group, g => { store.set({group: g}); app.render(); }) : null,
    items.length > 2 ? chips('Order', [['added', 'My order'], ['up', 'Gainers'], ['down', 'Losers'], ['name', 'A to Z']], sort, how => { store.set({sort: how}); app.render(); }) : null,
    shown.length ? el('ul', {class: 'list watch-prices'},
      el('li', {class: 'price-head'}, el('span', {}, 'Symbol'), el('span', {}, '1 month'), el('span', {}, 'Price · day')),
      shown.map(i => row(i))) : el('p', {class: 'fine'}, 'Nothing on your list matches.'),
    items.length > 1 && !q && !group ? button('Reorder or remove', () => { editing = true; app.render(); }, 'quiet wide') : null];
}
