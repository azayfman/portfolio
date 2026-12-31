import {money} from './math.js';
import {app, button, dateName, el, store, wake} from './core.js';
import {fractionalSettlement, mergerPreview, spinOffPreview, actionFacts, validActions, validConversions, symbolOn} from './corporate.js';
import {settle, splitLabel, today} from './trades.js';
import {cleanAmount, cleanSymbol} from './store.js';

export function actionForm(item, done) {
  if (item.type !== 'stock') return null;
  const error = el('p',{role:'alert',class:'error'});
  const date = el('input',{type:'date',max:new Date(today()).toISOString().slice(0,10),required:true});
  const after = el('input',{inputmode:'decimal',placeholder:'2',required:true});
  const before = el('input',{inputmode:'decimal',value:'1',required:true});
  const actions = item.actions ?? [];
  function apply(next) {
    const draft = {...item,actions:next};
    if (!validActions(draft,today()) || !validConversions(draft,today())) {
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
        el('label',{},'Old shares',before),el('button',{class:'secondary'},'Record split')),error, conversionForm(item), spinOffForm(item), mixedOfferForm(item)));
}

function conversionForm(item) {
  const symbol=el('input',{required:true,autocapitalize:'characters',maxLength:12,autocomplete:'off'});
  const date=el('input',{required:true,type:'date',max:new Date(today()).toISOString().slice(0,10)});
  const rate=el('input',{required:true,inputmode:'decimal',value:'1'});
  const error=el('p',{class:'error',role:'alert'});
  const previous=item.conversions?.at(-1);
  function save(undo) {
    const to=undo ? previous.from : cleanSymbol('stock',symbol.value);
    const d=undo ? previous.d : Date.parse(date.value);
    const ratio=undo ? 1/previous.ratio : cleanAmount(rate.value);
    if (!to || !(ratio>0) || ratio>1e6 || ratio<1e-6) {
      error.textContent='Check the new symbol and exchange ratio.';
      return;
    }
    if (store.find('stock:'+to)) {
      error.textContent=to+' is already on your list. Two records cannot be combined here.';
      return;
    }
    if (!item.shares || item.trades.some(t=>t.open || t.d>=d) || item.actions?.some(a=>a.d>=d) || (!undo && d<=previous?.d)) {
      error.textContent='This needs an open position with dated trades and no entries on or after the conversion date.';
      return;
    }
    if (!confirm((undo?'Reverse the latest conversion and return':'Move the full position')+' to '+to+'? Each '+item.symbol+' share becomes '+ratio+' '+to+' shares. Existing alerts for this position will be cleared.')) return;
    const next=store.convert(item,to,d,ratio,undo);
    if (!next) { error.textContent='No changes saved. Review dates, splits and sale quantities or reopen this position.'; return; }
    app.render();
    app.openItem(next.id);
    wake();
  }
  return el('div',{class:'stack'},
    item.conversions?.map(c=>el('p',{class:'fine'},dateName(c.d)+' · '+c.from+' → '+symbolOn(item,c.d)+' · '+c.ratio+' for 1')) ?? [],
    previous ? button('Reverse latest conversion',()=>save(true),'quiet') : null,
    el('details',{},el('summary',{},'Ticker change or stock merger'),
      el('form',{onsubmit:e=>{e.preventDefault();save(false);}},
        el('p',{class:'fine'},'For the entire position with unchanged total cost basis. Use 1 for a rename. Do not use for cash payments, spin-offs, taxable exchanges or cash in lieu of fractions.'),
        el('label',{},'Successor ticker',symbol),el('label',{},'Conversion date',date),el('label',{},'New shares per old share',rate),
        el('button',{class:'secondary'},'Review conversion'))),error);

}

function fractions(lots) {
  const price=el('input',{inputmode:'decimal',placeholder:'USD'});
  const pool=el('input',{type:'checkbox',checked:true});
  const output=el('p',{'aria-live':'polite'});
  const update=()=>{
    const r=fractionalSettlement(lots.map(l=>l.shares),cleanAmount(price.value),pool.checked);
    output.textContent=r ? r.whole+' whole shares · '+Number(r.fraction.toPrecision(10))+
      ' shares paid out · '+money(r.payment)+' cash in lieu' : 'Enter a positive cash-in-lieu price.';
  };
  return el('details',{oninput:e=>{e.stopPropagation();update();}},el('summary',{},'Cash in lieu of fractions'),
    el('label',{},'Broker payment per whole share',price),
    el('label',{class:'toggle'},'Pool lots before rounding',pool),
    el('p',{class:'fine'},'Turn off for per-lot rounding. Based on the broker’s price before fees and taxes.'),output);
}

function spinOffForm(item) {
  const asOf=el('input',{type:'date',max:new Date(today()).toISOString().slice(0,10),required:true});
  const ratio=el('input',{inputmode:'decimal',required:true});
  const percent=el('input',{inputmode:'decimal',required:true});
  const output=el('div',{'aria-live':'polite',class:'stack'});
  function preview(e) {
    e.preventDefault();
    const r=spinOffPreview(item,store.facts[item.id],Date.parse(asOf.value),cleanAmount(ratio.value),cleanAmount(percent.value));
    if (!r) {
      output.textContent='Check the terms, splits and eligible lots. Purchases need dates and prices.';
      return;
    }
    output.replaceChildren(el('b',{},'Original basis · '+money(r.basis)),
      ...r.lots.map(l=>el('div',{},dateName(l.date)+' · '+Number(l.shares.toPrecision(10))+' new shares',
        el('p',{class:'fine'},'New basis '+money(l.child)+' · Retained basis '+money(l.parent)))),fractions(r.lots));
  }
  return el('details',{},el('summary',{},'Spin-off worksheet'),
    el('form',{onsubmit:preview,oninput:()=>output.replaceChildren()},
      el('p',{class:'fine'},'Use the issuer’s allocation for a tax-free spin-off and your last eligible trade date. Includes trades through that date and uses recorded lots or FIFO. Verify fractional shares and any cash separately. This preview leaves holdings unchanged.'),
      el('label',{},'Last eligible trade date',asOf),el('label',{},'New shares per parent share',ratio),
      el('label',{},'Basis allocated to new company (%)',percent),
      el('button',{class:'secondary'},'Preview spin-off lots'),output));
}

function mixedOfferForm(item) {
  const input=()=>el('input',{required:true,inputmode:'decimal'});
  const date=el('input',{type:'date',required:true,max:new Date(today()).toISOString().slice(0,10)});
  const ratio=input(),cash=input(),price=input();
  const result=el('div',{class:'stack','aria-live':'polite'});
  const shares=n=>n.toLocaleString('en-US',{maximumFractionDigits:10});
  function preview(e) {
    e.preventDefault();
    const r=mergerPreview(item,store.facts[item.id],Date.parse(date.value),
      cleanAmount(ratio.value),cleanAmount(cash.value),cleanAmount(price.value),true);
    if (!r) {
      result.textContent='Check positive terms, eligibility date, trade costs and split history.';
      return;
    }
    result.replaceChildren(el('b',{},'Total offer value · '+money(r.value)),
      el('p',{},shares(r.shares)+' eligible shares → '+shares(r.received)+' new shares plus '+money(r.payment)),
      el('p',{class:'fine'},'Original basis · '+money(r.basis)+' · Recorded lots or FIFO'),
      ...r.lots.map(l=>el('p',{},dateName(l.date)+' · '+shares(l.shares)+' new shares · '+money(l.payment)+' cash · '+money(l.basis)+' original basis')),
      fractions(r.lots));
  }
  return el('details',{},el('summary',{},'Cash and stock merger worksheet'),
    el('form',{onsubmit:preview,oninput:()=>result.replaceChildren()},
      el('p',{class:'fine'},'Check a mixed offer using the issuer’s exchange terms. Includes fractional shares before cash in lieu. This preview leaves holdings, cash and tax estimates unchanged.'),
      el('label',{},'Last eligible trade date',date),el('label',{},'New shares per old share',ratio),
      el('label',{},'Cash per old share ($)',cash),el('label',{},'Value per new share ($)',price),
      el('button',{class:'secondary'},'Preview mixed offer'),result));
}
