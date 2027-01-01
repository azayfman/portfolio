import {el,button,chips,dateName,store} from './core.js';
import {openSheet} from './sheet.js';
import {today,tradeAmount} from './trades.js';
import {money,change,price,tone} from './math.js';
import {taxSource,taxYear,soldLots,lotTaxes,validRate} from './tax-lots.js';

const fine=text=>el('p',{class:'fine'},text);
const notice=text=>el('p',{class:'notice'},text);
const grid=(...rows)=>el('dl',{class:'facts'},rows.map(([label,value])=>
  el('div',{},el('dt',{},label),el('dd',{},value))));
const usd=value=>Number.isFinite(value)?money(value):'Unavailable';
const pnl=value=>Number.isFinite(value)?el('span',{class:tone(value)},change(value)):'Unavailable';
const units=new Intl.NumberFormat('en-US',{maximumFractionDigits:12}).format;
const shares=n=>units(n)+(n===1?' share':' shares');
const perShare=n=>n>0&&n<1e-8?'$'+units(n):Math.abs(+n.toFixed(2)-n)<1e-9?money(n):'$'+units(+n.toFixed(8));
const iso=d=>new Date(d).toISOString().slice(0,10);
const number=(value,max)=>el('input',{type:'number',min:0,step:'any',inputmode:'decimal',max,value,placeholder:'Enter rate'});
const field=(name,control)=>el('label',{},name,control);
const line=(...content)=>el('div',{class:'tax-line'},content);

function lotCard(row,preview,now,longRate){
  const term=row.long?'Long term':'Short term';
  const after=row.tax!=null?row.gain-row.tax:null;
  const futureTax=preview&&!row.long&&row.gain>0&&row.tax!=null&&validRate(longRate)?row.gain*longRate/100:null;
  const warning=row.prior||row.repurchased||row.reviewUntil>now;
  const events=[row.prior&&'Recently purchased shares remained after this sale.',
    row.repurchased&&'Bought again on '+dateName(row.repurchased)+'.',
    row.reviewUntil>now&&'Watch for purchases through '+dateName(row.reviewUntil)+'.'];
  return el('section',{class:'tax-lot'},
    line(el('b',{},dateName(row.bought)),el('span',{class:row.long?'tax-term long':'tax-term'},term)),
    fine([row.from,shares(row.units),row.held+(row.held===1?' day held':' days held'),row.trade?.drip?'Reinvested':''].filter(Boolean).join(' · ')),
    preview?fine('Long term from '+dateName(row.qualifies)):
      fine('Sold '+dateName(row.sold)+' · '+row.symbol),
    grid(['Cost basis',usd(row.basis)],[preview?'Sale value':'Net proceeds',usd(row.proceeds)],
      ['Gain or loss',pnl(row.gain)],[validRate(row.rate)?'Tax at '+row.rate+'%':'Estimated tax',row.tax==null?'—':usd(row.tax)],
      ['Basis per share',perShare(row.basis/row.units)],['After-tax gain',after==null?'—':pnl(after)]),
    futureTax!=null?fine('At the same price, long-term tax would be '+money(futureTax)+
      (Math.abs(futureTax-row.tax)<.005?'.':' ('+money(Math.abs(futureTax-row.tax))+(futureTax<row.tax?' less).':' more).'))):null,
    preview&&row.trade?fine('Originally '+shares(row.trade.n)+' at '+perShare(row.trade.p)+
      (row.trade.fee?' plus '+price(row.trade.fee)+' in fees.':'.')):null,
    warning?notice('Wash-sale review. '+events.filter(Boolean).join(' ')):null);
}

function taxSummary(result,preview,year){
  const {tax,gain,rows,short,long,shortTax,longTax}=result;
  const after=tax==null?null:gain-tax;
  const longUnits=rows.reduce((s,r)=>s+(r.long?r.units:0),0);
  return el('section',{class:'tax-summary'},
    fine(preview?'Estimated tax if sold together':'Estimated tax on '+year+' sales'),
    el('div',{class:'tax-amount'},tax==null?'—':money(tax)),
    line(fine('After-tax gain'),el('b',{},after==null?'—':pnl(after))),
    grid(['Short-term gain',pnl(short)],['Short-term tax',shortTax==null?'—':money(shortTax)],
      ['Long-term gain',pnl(long)],['Long-term tax',longTax==null?'—':money(longTax)]),
    preview?fine(shares(longUnits)+' long term out of '+units(rows.reduce((s,r)=>s+r.units,0))+'.'):
      fine(usd(result.proceeds)+' in proceeds on '+usd(result.basis)+' of basis.'));
}

function dividendsView(rows,rates){
  const payments=rows.filter(t=>!t.automatic),sum=payments.reduce((n,t)=>n+t.amount,0);
  const taxed=(n,r)=>validRate(r)?money(n*r/100):'—';
  return [el('section',{class:'tax-summary'},fine('Recorded dividends'),el('div',{class:'tax-amount'},money(sum)),
    grid(['If ordinary',taxed(sum,rates.short)],['If qualified',taxed(sum,rates.long)])),
    fine('These are alternative federal tax estimates using your ordinary and long-term rates. Check Form 1099-DIV for the actual classification. Estimated dividends are excluded.'),
    ...rows.map(t=>el('section',{class:'tax-lot'},line(el('b',{},dateName(t.d)),el('b',{},money(t.amount))),
      t.automatic?fine('Estimate on ex-dividend date'):grid(['If ordinary',taxed(t.amount,rates.short)],['If qualified',taxed(t.amount,rates.long)])))];
}

export function openTaxHub(id,back,hidden){
  const item=store.find(id);
  if(!item) return;
  const title=item.symbol+' · Tax hub',returnTo=button('Back to '+item.symbol,back,'quiet');
  if(hidden) return openSheet(title,el('div',{class:'stack'},returnTo,
    fine('Show amounts in this view to review purchase lots and tax estimates.'),
    button('Show amounts',()=>openTaxHub(id,back,false),'primary')));
  const facts=store.facts[id],q=store.quotes[id],now=today();
  const data=taxSource(item,facts,q,store.history[id]);
  const tabs=el('div'),options=el('div'),output=el('div',{class:'stack'});
  const rates=store.state.taxRates;
  const short=number(rates?.short,100),long=number(rates?.long,100);
  const saveText=el('p',{class:'fine',role:'status'});
  const read=()=>({short:short.valueAsNumber,long:long.valueAsNumber});
  const save=button('Save rates',()=>{
    const values=read();
    if(!Object.values(values).every(validRate)){
      saveText.textContent='Enter both rates from 0% to 100%.';
      return;
    }
    saveText.textContent=store.set({taxRates:values})?'Saved for all stocks in this portfolio.':'Unable to save. Check device storage or reload.';
  },'quiet');
  const clear=button('Clear',()=>{
    if(!store.set({taxRates:null})){saveText.textContent='Could not clear rates.';return;}
    short.value=long.value='';saveText.textContent='Rates cleared.';draw();
  },'quiet');
  const priceInput=number(data.price);
  priceInput.placeholder='Enter price';
  const date=el('input',{type:'date',value:iso(now),min:iso(now),max:'9999-12-31'});
  const previewLabel=el('summary');
  const quote=data.price==null?'Enter a sale price to estimate gains.':
    'Saved quote '+perShare(data.price)+(q.at?' · '+new Date(q.at).toLocaleString():' · Time unknown');
  const assumptions=el('details',{class:'tax-preview'},previewLabel,
    el('div',{class:'stack'},field('Sale date',date),field('Sale price per share ($)',priceInput),
      button('Reset preview',()=>{date.value=iso(now);priceInput.value=data.price??'';draw();},'secondary')));
  const sales=item.trades.filter(t=>t.k==='sell');
  const views=[['open','Open lots'],['sold','Sold lots'],...(data.dividends.length?[['income','Dividends']]:[])];
  let mode=item.shares?'open':sales.length?'sold':data.dividends.length?'income':'open';
  let year,sold,shown=20;
  const yearSelect=el('select',{'aria-label':'Tax year',onchange:()=>{shown=20;selectYear();}});
  function selectYear(){
    year=Number(yearSelect.value);
    if(mode==='sold') sold=soldLots(item,facts,year);
    draw();
  }
  function select(value){
    mode=value;shown=20;
    tabs.replaceChildren(chips('Tax activity',views,mode,select));
    if(mode==='open'){options.replaceChildren(assumptions,...(data.open?.length?[fine(quote)]:[]));draw();return;}
    const source=mode==='sold'?sales:data.dividends;
    const years=[...new Set(source.map(t=>taxYear(t.d)))].sort((a,b)=>b-a);
    yearSelect.replaceChildren(...years.map(y=>el('option',{value:y},String(y))));
    options.replaceChildren(...(years.length?[field('Tax year',yearSelect)]:[]));
    selectYear();
  }
  function draw(){
    const rates=read();
    const invalid=[short,long].some(input=>!input.validity.valid);
    const hint=invalid?notice('Rates must be between 0% and 100%.'):
      !Object.values(rates).every(validRate)?fine('Enter both federal rates above to see the combined estimate.'):null;
    const show=(...nodes)=>output.replaceChildren(...[hint,...nodes].filter(Boolean));
    if(mode==='income') return show(...dividendsView(data.dividends.filter(t=>taxYear(t.d)===year),rates));
    const open=mode==='open',lots=open?data.open:sold;
    const d=date.valueAsNumber;
    if(open){
      previewLabel.textContent=(d===now?'Sell today':date.validity.valid&&date.value?'Sell '+dateName(d):'Sale preview')+
        (priceInput.validity.valid&&priceInput.value?' at '+perShare(priceInput.valueAsNumber):' · Set price');
      if(!date.validity.valid||!date.value||!priceInput.validity.valid) return show(notice('Choose today or a future date and a nonnegative price.'));
    }
    if(!lots){
      const records=item.trades.filter(t=>t.k==='buy');
      return show(notice(data.conflict?'Split records conflict. Reconcile them before estimating taxes.':
        'Check the dates, prices and quantities under Buys and sales. Incomplete records prevent a reliable lot calculation.'),
        el('h3',{},'Original purchases'),...records.map(t=>
          line(fine(t.open?'Undated':dateName(t.d)),el('b',{},shares(t.n)+' · '+usd(tradeAmount(t))))));
    }
    if(!lots.length) return show(fine(open?'No shares remain.':'No sales recorded.'));
    if(open&&data.pending) return show(notice('A possible split could change share counts. Check the split before estimating a sale.'));
    const result=lotTaxes(lots,rates,open?{price:priceInput.valueAsNumber,date:d}:null);
    const list=el('div',{class:'stack'}),more=button('Show more lots',()=>{shown+=20;append();},'secondary');
    let start=0;
    function append(){
      list.append(...result.rows.slice(start,shown).map(r=>lotCard(r,open,now,rates.long)));
      start=shown;more.hidden=start>=lots.length;
    }
    append();
    show(taxSummary(result,open,year),
      el('h3',{},'By acquisition date'),fine('Each lot shows tax on its gain alone. The total above offsets losses across the displayed lots.'),
      list,more);
  }
  for(const input of [short,long,priceInput,date]) input.oninput=()=>{saveText.textContent='';draw();};
  select(mode);
  const body=el('div',{class:'tax-hub stack'},
    line(returnTo,fine('US federal estimate')),tabs,
    el('div',{class:'tax-fields'},field('Short-term (%)',short),field('Long-term (%)',long)),
    line(save,clear),saveText,options,output,
    el('details',{},el('summary',{},'How estimates work'),
      fine('This view uses the recorded lots you selected, then oldest shares first (FIFO). This can differ from the average cost on your position screen. Basis includes purchase fees and adjusts for recorded splits and conversions.'),
      fine('A holding becomes long term after its first anniversary. Open lots model a separate sale at your chosen price with no exit fees. Completed sales use recorded net proceeds.'),
      fine('Use your ordinary and long-term federal rates for the relevant year. Estimates cover this stock and selection only. They exclude other gains, carryovers, wash-sale adjustments, state taxes and surtaxes. Check your broker tax forms.')));
  function refresh(){
    const current=store.find(id);
    if(!current) return body.replaceChildren(notice('This symbol is no longer available.'));
    if(current.trades!==item.trades||current.actions!==item.actions||current.conversions!==item.conversions||store.facts[id]!==facts||today()!==now){
      body.replaceChildren(returnTo,notice('Records or dates changed. Refresh the calculation before using these estimates.'),
        button('Refresh tax hub',()=>openTaxHub(id,back,store.state.hidden),'primary'));
    }
  }
  openSheet(title,body,{redraw:refresh});
}
