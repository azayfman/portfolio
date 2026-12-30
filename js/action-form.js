import {button, dateName, el, store} from './core.js';
import {actionFacts, validActions} from './corporate.js';
import {settle, splitLabel, today} from './trades.js';
import {cleanAmount} from './store.js';

export function actionForm(item, done) {
  if (item.type !== 'stock') return null;
  const error = el('p',{role:'alert',class:'error'});
  const date = el('input',{type:'date',max:new Date(today()).toISOString().slice(0,10),required:true});
  const after = el('input',{inputmode:'decimal',placeholder:'2',required:true});
  const before = el('input',{inputmode:'decimal',value:'1',required:true});
  const actions = item.actions ?? [];
  function apply(next) {
    const draft = {...item,actions:next};
    if (!validActions(draft,today())) {
      error.textContent = 'Enter a real split ratio and a unique effective date through today.';
      return;
    }
    const sum = settle(item.trades, actionFacts(draft,store.facts[item.id]));
    if (sum.short || sum.lotProblem || !Number.isFinite(sum.shares ?? 0) || !Number.isFinite(sum.cost ?? 0)) {
      error.textContent = 'This conflicts with recorded sales or lot assignments. Check dates and quantities.';
      return;
    }
    const current=store.find(item.id);
    if (current?.trades!==item.trades || current.actions!==item.actions) {
      error.textContent='The position changed. Reopen it before saving.';
      return;
    }
    if (!confirm('Recalculate this position from the original trades? Resulting shares · '+(sum.shares ?? 0))) return;
    if (store.edit(item.id,{actions:next})) done();
  }
  const submit = e => {
    e.preventDefault();
    const d=Date.parse(date.value), ratio=cleanAmount(after.value)/cleanAmount(before.value);
    if (store.facts[item.id]?.splits?.some(([at])=>at===d)) {
      error.textContent='A split on this date is already in the market feed.';
      return;
    }
    apply([...actions,{kind:'split',d,ratio}].sort((a,b)=>a.d-b.d));
  };
  return el('details',{},el('summary',{},'Corporate actions'),
    el('div',{class:'inside stack'},
      el('p',{class:'fine'},'Add a missing split from your statement. Use original trade quantities. Trades on the effective date already use the new units.'),
      actions.map(a=>el('div',{class:'line'},dateName(a.d)+' · '+splitLabel(a.ratio),
        button('Remove entry',()=>apply(actions.filter(x=>x!==a)),'quiet'))),
      el('form',{onsubmit:submit},el('label',{},'Split effective date',date),el('label',{},'New shares',after),
        el('label',{},'Old shares',before),el('button',{class:'secondary'},'Record split')),error));
}
