import {actionFacts} from './corporate.js';
import {el, dateName, store} from './core.js';
import {price} from './math.js';
import {assignLots, compareLots} from './lots.js';
import {cleanAmount} from './store.js';

// All quantities here use the sale date's units, including on split days.
// Rebuild the available lots when the owner changes the date.
export function lotPicker(item, original, date) {
  const toggle = el('input',{type:'checkbox',checked:!!original?.lots});
  const fields = el('div',{class:'stack'}), status = el('p',{role:'status',class:'fine'});
  const element = el('div',{class:'stack',hidden:true},
    el('label',{class:'toggle'},'Choose purchase lots',toggle), fields);
  let entries = [], splits;
  function draw() {
    fields.hidden = !toggle.checked;
    fields.replaceChildren();
    entries = [];
    if (!toggle.checked) return;
    const day = Date.parse(date.value);
    if (!Number.isFinite(day)) return fields.append('Enter the sale date first.');
    const before = item.trades.filter((t,i) => t !== original &&
      (t.d < day || (t.d === day && (!original || i < item.trades.indexOf(original)))));
    splits = actionFacts(item,store.facts[item.id])?.splits;
    const result = compareLots(before, splits?.filter(([d])=>d<=day), 'recorded');
    if (!result?.lots.length) return fields.append('No available lots. Check earlier purchases, sale dates, splits and costs.');
    fields.append(el('p',{class:'fine'},'Use the actual fills from your broker. Quantities use shares on the sale date. Selecting lots switches this symbol from average cost to specific lots, with FIFO for its other sales. No instructions go to your broker.'));
    for (const lot of result.lots) {
      const selected = original?.lots?.find(l=>l.id===lot.trade.lotId);
      const input = el('input',{inputmode:'decimal',autocomplete:'off',placeholder:'0',value:selected?.n ?? ''});
      entries.push({trade:lot.trade,input});
      const available = +lot.quantity.toPrecision(12);
      fields.append(el('label',{},'Lot '+entries.length+' · '+dateName(lot.date)+' · '+available+' available at '+price(lot.price),input));
    }
    fields.append(status);
    total();
  }
  function total() {
    const amount = entries.reduce((sum,{input})=>sum+Number(cleanAmount(input.value)),0);
    status.textContent = Number.isFinite(amount) ? 'Selected units · '+Number(amount.toPrecision(12)) : 'Enter valid units.';
  }
  toggle.addEventListener('change',draw);
  date.addEventListener('input',draw);
  fields.addEventListener('input',total);
  draw();
  return {element, apply(trades, sale) {
    if (!toggle.checked || sale.k !== 'sell') {
      if (original?.lots && !confirm('Clear the lot assignments for this sale? Clearing the last assignment restores average cost for this symbol.')) return null;
      return trades;
    }
    if (JSON.stringify(actionFacts(item,store.facts[item.id])?.splits) !== JSON.stringify(splits)) {
      draw();
      throw Error('Split information changed. Review the available lots and try again.');
    }
    const choices = entries.map(({trade,input})=>({trade,n:Number(cleanAmount(input.value))}));
    const next = assignLots(trades,sale,choices);
    if (!next) throw Error('The units chosen from lots must equal the quantity sold. Check your entries.');
    return next;
  }};
}
