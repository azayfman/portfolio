import {onFirstOpen} from './dom.js';
import {actionFacts} from './corporate.js';
import {currencies, transfer} from './currency.js';
import {fundExposure, readStatement, statementComparison, statementHeader} from './statement.js';
import {app, button, dateName, el, own, store} from './core.js';
import {openSheet} from './sheet.js';
import {dividendReview, activity, today} from './trades.js';
import {portfolioHistory, marketValue, change, money, percent, totals} from './math.js';
import {buysOnly, goalScenarios, accountReturns, salesCSV, annualSales, blendPrices, gainTax, retirement, benchmarkRisk, longTerm, rebalance, reconcileCash, returns, risk, annualReturn, project, compareLots} from './reports.js';

const day = 86400000;
const units8 = new Intl.NumberFormat('en-US',{maximumFractionDigits:8}).format;
const units10 = new Intl.NumberFormat('en-US',{maximumFractionDigits:10}).format;
const units12 = new Intl.NumberFormat('en-US',{maximumFractionDigits:12}).format;
const note = text => el('p', {class:'fine'}, text);
const fact = (title, value) => el('div', {}, el('dt', {}, title), el('dd', {}, value));
const grid = (...children) => el('dl', {class:'facts'}, ...children);
const section = (name, ...nodes) => el('section', {class:'part stack'}, el('h3', {}, name), nodes);
const field = (name, value, min = 0, max = 1e12) => el('label', {}, name,
  el('input', {value, type:'number', min, max, step:'any', required:true, inputmode: min < 0 ? 'text' : 'decimal'}));

function compareBenchmark(series) {
  const candidates = new Map([['stock:SPY','SPY'],...store.state.items.map(i=>[i.id,i.symbol+' · '+i.type])]);
  const choose = el('select', {'aria-label':'Performance benchmark'},
    [...candidates].filter(([id])=>store.history[id]?.points?.length).map(([id,label])=>el('option',{value:id},label)));
  if (!choose.length) return null;
  const items = store.state.items;
  const fields = items.map(i=>field(i.symbol+' · '+i.type+' (%)',(i.benchmarkBps??0)/100,0,100));
  const status = el('p',{role:'status',class:'fine'});
  choose.append(el('option',{value:'blend'},'Custom benchmark'));
  if (items.some(i=>i.benchmarkBps)) choose.value='blend';
  function save(clear) {
    const values = fields.map(f=>Math.round(f.lastChild.valueAsNumber*100));
    if (!clear && (fields.some(f=>!f.lastChild.validity.valid) || values.reduce((a,b)=>a+b,0)!==10000)) {
      status.textContent='Set weights totaling 100% to two decimal places.';
      return;
    }
    const current=store.state.items;
    if (current.length!==items.length || current.some((i,j)=>i.id!==items[j].id)) {
      status.textContent='Symbols changed. Reopen this report before saving.';
      return;
    }
    if (!store.setItems(current.map((i,j)=>({...i,benchmarkBps:clear?undefined:values[j]})))) return;
    choose.selectedIndex=clear?0:choose.length-1;
    if (clear) fields.forEach(f=>f.lastChild.value=0);
    status.textContent=clear?'Benchmark cleared.':'Benchmark saved.';
    calculate();
    app.render();
  }
  const editor=el('details',{},el('summary',{},'Edit custom benchmark'),
    el('div',{class:'stack'},note('Choose initial percentages from tracked symbols. Shares stay fixed from the first shared historical close. Removing a symbol can invalidate the weights.'),
      fields,button('Save benchmark',()=>save(false)),button('Clear benchmark',()=>save(true),'quiet'),status));
  const output = el('div',{'aria-live':'polite'});
  function calculate() {
    const blend=choose.value==='blend';
    const points=blend?blendPrices(store.state.items,store.history):store.history[choose.value]?.points;
    if (blend && !points.length) return output.replaceChildren(note('Check that saved weights total 100% and all components have shared price history.'));
    const r = benchmarkRisk(series,points ?? [],today());
    if (!r) return output.replaceChildren(note('Requires 12 consecutive weekly returns with matching prices and no large gaps.'));
    output.replaceChildren(note(dateName(r.start)+' – '+dateName(r.end)+' · '+r.n+' weeks'),
      grid(fact('Portfolio',percent(r.portfolio,1)),fact('Benchmark',percent(r.benchmark,1)),
        fact('Annualized volatility',percent(r.volatility,1)),fact('Tracking error',percent(r.tracking,1)),
        fact('Downside deviation',percent(r.downside,1)),fact('Worst week',percent(r.worst,1)),
        fact('Weeks ahead',percent(r.winRate,1)),fact('Beta',r.beta?.toFixed(2) ?? '—'),fact('Correlation',r.correlation?.toFixed(2) ?? '—')));
  }
  calculate();
  choose.addEventListener('change',calculate);
  return el('details', {},el('summary',{},'Benchmark & risk'),
    el('div',{class:'inside stack'},choose,editor,output,
      note('Uses the last shared price date in each completed week, up to 52 weeks. Portfolio returns include recorded or estimated dividends. The benchmark excludes dividends. Trading hours can differ.'),
      note('Downside deviation measures annualized weekly losses relative to zero. Weeks ahead counts the share of weeks the portfolio beat the benchmark. Ties count as zero.'),
      note('Volatility and tracking error measure variation in weekly returns and differences from the benchmark, scaled to a year. Beta measures sensitivity to the benchmark. Correlation measures how closely they move together.')));
}

function accountPerformance(points) {
  if (!store.state.cashLedger) return null;
  const series=accountReturns(points,store.state.flows ?? []), stats=risk(series);
  if (!stats) return note('Account returns need linked cash and continuous dated balances.');
  const start=series[0], end=series.at(-1), annual=annualReturn(series);
  return section('Account return including cash',
    note(dateName(start.date)+' – '+dateName(end.date)+'. Starts at the first available end-of-day balance. Deposits count at the start of the day and withdrawals at the end. Includes recorded dividends only.'),
    grid(fact('Time-weighted return',percent(end.index-1,1)),
      fact('Maximum drawdown',percent(stats.drawdown,1)),
      annual===null?null:fact('Annual money-weighted return',percent(annual,1)),
      store.state.hidden ? null : fact('Gain excluding transfers',change(end.gain))));
}

function performance(rows, gains) {
  const series = returns(gains, rows), stats = risk(series);
  if (!stats) return note('Complete trade dates, costs and price history are needed to calculate returns.');
  const end = series.at(-1), year = new Date(end.date).getUTCFullYear(), annual = annualReturn(series);
  const cuts = [['Week', end.date-7*day], ['Month', end.date-30*day], ['Year to date', Date.UTC(year,0,1)-day], ['Year',end.date-365*day], ['Since first trade',null]];
  const groups = new Map();
  for (const row of series) {
    const month = new Date(row.date).toISOString().slice(0,7);
    groups.set(month, (groups.get(month) ?? 1) * (1+row.r));
  }
  return section('Investment returns', note('Through ' + dateName(end.date) + '. Estimated time-weighted returns with buys at the start of each day and sales and dividends at the end. Excludes separate cash.'),
    grid(cuts.map(([name, cutoff]) => {
      const start = cutoff && series.findLast(r => r.date <= cutoff);
      if (cutoff && (!start?.index || cutoff-start.date > 5*day)) return null;
      return fact(name, percent(end.index/(start?.index ?? 1)-1,1));
    }), annual === null ? null : fact('Annual money-weighted return', percent(annual,1)),
    fact('Max drawdown',percent(stats.drawdown,1)),
    stats.trough && fact('Recovery',stats.recovery ? dateName(stats.recovery) : 'Still below peak')),
    store.state.hidden ? null : compareBenchmark(series),
    note('Drawdown uses the deepest decline from a previous peak. Monthly values include partial months.'),
    el('details', {}, el('summary', {}, 'Monthly returns'), grid([...groups].reverse().map(([month, index]) => fact(month,percent(index-1,1))))),
    store.state.hidden ? null : grid([['Best',stats.best],['Worst',stats.worst]].map(([label,row]) => fact(label + ' interval ending ' + dateName(row.date), change(row.change)))));
}

function income(rows) {
  const reviews=store.state.hidden ? [] : store.state.items.flatMap(i=>
    dividendReview(i,actionFacts(i,store.facts[i.id])).map(r=>({...r,symbol:i.symbol}))).sort((a,b)=>b.date-a.date);
  const end = today(), years = new Map();
  let recent = 0, fees = 0;
  for (const r of rows) {
    fees += r.fee || 0;
    if (r.k === 'dividend' && r.d > end-365*day && r.d <= end) recent += r.amount;
    if (r.k !== 'dividend' && r.k !== 'sell') continue;
    const key = new Date(r.d).getUTCFullYear(), x = years.get(key) ?? {income:0, profit:0};
    if (r.k === 'dividend') x.income += r.amount;
    else if (x.profit !== null) x.profit = r.profit == null ? null : x.profit + r.profit;
    years.set(key,x);
  }
  return section('Dividends & sales', grid(fact('Trailing 12 months',own(money(recent))), fact('Monthly average',own(money(recent/12))),
    fact('Lifetime fees',own(money(fees)))),
    reviews.length ? el('details',{},el('summary',{},'Dividend payment review'),
      note('Latest 50 entries with estimate history. Checks the entered ex-date or a unique amount within 60 days of an ex-date. Taxes and rounding can cause differences. No balances change.'),
      reviews.slice(0,50).map(r=>el('p',{},r.symbol+' · '+dateName(r.date)+' · '+money(r.amount)+' · '+
        (r.ambiguous?'Multiple possible matches':r.estimate?'Ex-date '+dateName(r.estimate.d)+' · Estimate '+money(r.estimate.n):'No matching estimate')))) : null,
    note('Includes closed holdings and available estimates on ex-dividend dates. Realized gains use recorded lots where selected and average cost otherwise. Figures may differ from tax statements.'),
    [...years].map(([year, x]) => grid(fact(year + ' dividends', own(money(x.income))), fact(year + ' realized', x.profit == null ? 'Incomplete' : own(change(x.profit))))));
}

function lotReport(items) {
  const traded = items.filter(item => item.trades.some(t => t.k === 'buy'));
  if (!traded.length) return null;
  const ticker = el('select', {'aria-label':'Tax lot symbol'}, traded.map(i => el('option',{value:i.id},i.symbol+' · '+i.type)));
  const method = el('select', {'aria-label':'Lot selection'}, ['FIFO · oldest first','LIFO · newest first','HIFO · highest cost first','Recorded lots · FIFO otherwise'].map(s=>el('option', {}, s)));
  const output = el('div', {class:'stack'});
  function draw() {
    const item = traded[ticker.selectedIndex];
    const r = compareLots(item.trades, actionFacts(item,store.facts[item.id])?.splits, [false,true,'highest','recorded'][method.selectedIndex]);
    if (!r) return output.replaceChildren(note('Check trade dates, costs and quantities.'));
    const years = new Map();
    for (const s of r.sales) {
      const year = new Date(s.sold).getUTCFullYear();
      const totals = years.get(year) ?? {short:0, long:0};
      totals[s.long ? 'long' : 'short'] += s.profit;
      years.set(year, totals);
    }
    output.replaceChildren(grid(fact('Realized', change(r.realized)),fact('Basis left',money(r.basis))),
      ...[...years].reverse().map(([year,v])=>grid(fact(year+' short-term',change(v.short)),fact(year+' long-term',change(v.long)))));
    if (!r.lots.length) return;
    const previewLots = el('details', {}, el('summary', {}, 'Preview selling specific lots'));
    output.append(onFirstOpen(previewLots, () => {
      const price = field('Sale price per unit ($)', store.quotes[item.id]?.price ?? '', .00000001);
      const inputs = r.lots.map(l => field(dateName(l.date)+' · '+units10(l.quantity)+' units at '+money(l.price),0,0,l.quantity));
      const preview = el('div', {'aria-live':'polite'});
      function calculate() {
        if ([price,...inputs].some(l=>!l.lastChild.validity.valid)) return preview.replaceChildren(note('Enter a price and stay within each lot’s quantity.'));
        let short = 0, long = 0, total = 0;
        const end = today();
        r.lots.forEach((l,i) => {
          const n = inputs[i].lastChild.valueAsNumber;
          const gain = n * (price.lastChild.valueAsNumber - l.price);
          if (longTerm(l.date,end)) long += gain;
          else short += gain;
          total += n * price.lastChild.valueAsNumber;
        });
        preview.replaceChildren(grid(fact('Proceeds',money(total)),fact('Total gain',change(long+short)),
          fact('Short-term',change(short)),fact('Long-term',change(long))));
      }
      previewLots.append(el('div',{class:'inside stack',oninput:calculate},note('Enter units to sell from each remaining lot today. Excludes new fees. Changing the method or symbol resets this preview.'),
        price, inputs, button('Estimate sale',calculate), preview));
    }));
  }
  if (traded[0].sum.usesLots) method.selectedIndex = 3;
  return onFirstOpen(el('details', {class:'part'}, el('summary', {}, 'Tax lots & sale preview'),
    el('div',{class:'inside stack',onchange:e=>{if (e.target === ticker || e.target === method) draw();}},
      note('Hypothetical US holding periods using available splits and recorded fees. Excludes wash sales and tax adjustments. Choose purchase lots when recording an actual sale to override average cost for a symbol. No orders or elections are sent.'),
      ticker,method,output)), draw);
}

function taxEstimate(items) {
  const yearOf=t=>new Date(t.d).getUTCFullYear();
  const years=[...new Set(items.flatMap(i=>i.trades.filter(t=>t.k==='sell').map(yearOf)))].sort((a,b)=>b-a);
  if (!years.length) return null;
  const year=el('select',{},years.map(y=>el('option',{value:y},String(y))));
  const shortAdjustment=field('Short-term adjustment ($)',0,-1e12);
  const longAdjustment=field('Long-term adjustment ($)',0,-1e12);
  year.addEventListener('input',()=>{
    shortAdjustment.lastChild.value=longAdjustment.lastChild.value='0';
  });
  const shortRate=field('Short-term rate (%)','',0,100), longRate=field('Long-term rate (%)','',0,100);
  const out=el('div',{class:'stack','aria-live':'polite'});
  const adjustments=[shortAdjustment,longAdjustment].map(label=>label.lastChild);
  let report;
  function update() {
    // Rate and adjustment typing changes tax only. Keep the selected year's
    // lots unless a corporate action changed, or the review day advanced.
    const reportYear=year.value, end=today();
    if (report?.year===reportYear && report.end===end && items.every((i,j)=>report.facts[j]===store.facts[i.id])) {
      report.refresh();
      return;
    }
    report=null;
    const {rows,missing,short,long}=annualSales(items,store.facts,+year.value);
    if (missing.length) return out.replaceChildren(note('Review dates, costs and lots for '+missing.join(', ')+'. No partial estimate shown.'));
    const flagged=rows.filter(r=>r.prior || r.repurchased);
    const pending=rows.filter(r=>r.reviewUntil>end);
    let estimate=el('p');
    function refresh() {
      const tax=adjustments.every(input=>input.validity.valid) && gainTax(
        short+adjustments[0].valueAsNumber,long+adjustments[1].valueAsNumber,shortRate.lastChild.valueAsNumber,longRate.lastChild.valueAsNumber);
      const line=tax ? grid(fact('Estimated tax',money(tax.estimate)),fact('After-tax gain',change(short+long-tax.estimate))) : note('Enter both rates from 0 to 100 and valid adjustments.');
      estimate.replaceWith(line);
      estimate=line;
    }
    report={year:reportYear,end,facts:items.map(i=>store.facts[i.id]),refresh};
    const lots=el('details',{},el('summary',{},'Review sold lots ('+rows.length+')'),
      note('Sale-date units. Fees are included. The CSV contains readable private records.'),
      button('Export sold lots CSV',()=>{
        if (store.state.hidden || !confirm('Save an unencrypted CSV of '+reportYear+' sales, dates and costs?')) return;
        const url=URL.createObjectURL(new Blob([salesCSV(rows)],{type:'text/csv;charset=utf-8'}));
        el('a',{href:url,download:'portfolio-sales-'+reportYear+'.csv'}).click();
        setTimeout(()=>URL.revokeObjectURL(url),60000);
      },'quiet'));
    let at=0;
    const more=button('Show more lots',append,'quiet');
    function append() {
      more.remove();
      for (const r of rows.slice(at,at+20)) {
        lots.append(el('div',{class:'stack part'},
          el('b',{},r.symbol+' · '+Number(r.saleUnits.toPrecision(12))+' units · '+(r.long?'Long term':'Short term')),
          note('Bought '+dateName(r.bought)+' · Sold '+dateName(r.sold)),
          r.prior ? note('Review for wash sale · Recent purchase still held after sale.') : null,
          r.repurchased ? note('Review for wash sale · Bought again '+dateName(r.repurchased)+'.') : null,
          r.reviewUntil>today() ? note('Watch for replacement purchases through '+dateName(r.reviewUntil)+'.') : null,
          grid(fact('Net proceeds',money(r.proceeds)),fact('Basis',money(r.basis)),fact('Gain',change(r.profit)))));
      }
      at+=20;
      if (at<rows.length) lots.append(more);
    }
    onFirstOpen(lots,append);
    out.replaceChildren(flagged.length || pending.length ? note('Wash-sale review · '+flagged.length+' loss lots with nearby purchases · '+pending.length+' still within 30 days. See sold lots below.') : null,
      grid(fact('Short-term gain',change(short)),fact('Long-term gain',change(long))),estimate,lots);
    refresh();
  }
  return onFirstOpen(el('details',{},el('summary',{},'Capital gains tax estimate'),el('div',{class:'stack inside',oninput:update},
    note('US planning estimate for all recorded sales in this portfolio, including crypto. Uses selected lots and FIFO otherwise. This can differ from average-cost gains.'),
    el('label',{},'Sale year',year),shortRate,longRate,
    el('details',{},el('summary',{},'Broker tax adjustments'),
      note('Enter the net adjustment to each gain from your broker records. Use a positive amount for a disallowed loss. These adjustments affect estimated tax only and reset on year change or close. They do not update basis or the CSV.'),
      shortAdjustment,longAdjustment),out,
    note('Offsets short and long losses within the year. Flags possible wash sales for this stock in this portfolio only. Check other accounts and substantially identical securities. Excludes automatic basis adjustments, tax brackets, carryovers, dividend taxes, surtaxes and loss deductions. Check your broker tax forms before filing.'))), update);
}

function allocation(items, cash) {
  const held = items.filter(i => i.shares > 0);
  if (!held.length) return null;
  const prices = held.map(i => marketValue(i,store.quotes[i.id]) !== null ? store.quotes[i.id].price : null);
  const title = el('summary', {}, 'Rebalance holdings');
  if (prices.some(p => !(p > 0))) return el('details', {class:'part'}, title, note('Prices are needed for every holding.'));
  const values = held.map((i,j) => i.shares * prices[j]);
  const total = values.reduce((s,v) => s + v, cash || 0);
  const noSales=el('input',{type:'checkbox'});
  const deposit = field('Additional cash ($)', 0);
  deposit.lastChild.step = '.01';
  const saved=held.some(i=>i.targetBps!=null);
  const targets = held.map((i,j) => {
    const weight = 100 * values[j] / total;
    const label = field(i.symbol + ' · now ' + weight.toFixed(2) + '% · target (%)', saved ? (i.targetBps ?? 0)/100 : Math.floor(weight*100)/100, 0, 100);
    label.lastChild.step = '.01';
    return label;
  });
  const result = el('div', {'aria-live':'polite'});
  function update() {
    if ([deposit,...targets].some(l => !l.lastChild.validity.valid)) return result.replaceChildren(note('Enter positive amounts or zero with up to two decimals.'));
    const positions = held.map((i,j) => ({price:prices[j], shares:i.shares, weight:Math.round(targets[j].lastChild.valueAsNumber * 100)}));
    let rows = rebalance(positions, cash || 0, deposit.lastChild.valueAsNumber);
    if (!rows) return result.replaceChildren(note('Check that your targets add up to 100% or less.'));
    if (noSales.checked) rows=buysOnly(rows,cash||0,deposit.lastChild.valueAsNumber);
    result.replaceChildren(grid(fact(noSales.checked?'Cash remaining':'Cash target', money(rows.at(-1).target)), fact('Cash change after deposit', change(rows.at(-1).delta))),
      ...held.map((item,j) => {
        const {target, delta} = rows[j];
        const units = target === 0 ? item.shares : Math.abs(delta) / prices[j];
        return grid(fact(item.symbol + (noSales.checked?' projected':' target'), money(target)), fact(delta ? delta > 0 ? 'Buy' : 'Sell' : 'Hold',
          delta ? money(Math.abs(delta)) + ' · ≈ ' + units8(units) + ' units' : '—'));
      }));
  }
  const status=el('p',{class:'fine',role:'status'});
  function save(clear) {
    const weights=targets.map(t=>Math.round(100*t.lastChild.valueAsNumber));
    if (!clear && (targets.some(t=>!t.lastChild.validity.valid) || weights.reduce((s,v)=>s+v,0)>10000)) {
      status.textContent='Check that weights are valid and total at most 100%.';
      return;
    }
    const current=store.state.items;
    if (current.filter(i=>i.shares>0).some((i,j)=>i.id!==held[j]?.id || i.shares!==held[j].shares) ||
        current.filter(i=>i.shares>0).length!==held.length) {
      status.textContent='Holdings changed. Reopen the planner before saving.';
      return;
    }
    const values=new Map(held.map((i,j)=>[i.id,weights[j]]));
    if (!store.setItems(current.map(i=>({...i,targetBps:clear ? undefined : values.get(i.id)})))) return;
    status.textContent=clear?'Saved targets cleared.':'Targets saved. The proposal updates each time you open the planner.';
    app.render();
    update();
  }
  if (saved) update();
  return el('details', {class:'part'}, title, el('div', {class:'stack', oninput:update},
    note('Set targets for current holdings. Any remaining percentage stays in cash. Uses prices when opened, fractional units and no fees or taxes. This preview does not change holdings or place orders.'),
    deposit, el('label',{class:'toggle'},'Buy only · no sales',noSales),
    note('Buy only distributes available cash above the reserve across underweight positions. Some targets may remain unmet.'),
    el('div', {class:'plan'}, targets), button('Equal weights', () => {
      targets.forEach((t,i) => { t.lastChild.value = (Math.floor(10000/held.length) + Number(i < 10000 % held.length))/100; });
      update();
    }), button('Preview allocation', update), result,
    note('Saved targets apply to open positions. New positions start at 0%. Any unused weight stays in cash. Additional cash is temporary.'),
    button('Save allocation targets',()=>save(false)),button('Clear saved targets',()=>save(true),'quiet'),status));
}

function simulation(items) {
  const available = items.filter(i => marketValue(i,store.quotes[i.id]) !== null);
  if (!available.length) return null;
  const symbol = el('select', {'aria-label':'Simulated investment'}, available.map(i => el('option',{value:i.id},i.symbol+' · '+i.type)));
  const spend = field('Hypothetical purchase ($)', 1000, .01), move = field('Price change (%)',0,-100,10000);
  const output = el('div',{'aria-live':'polite'});
  function preview() {
    const q = store.quotes[symbol.value], n = +spend.lastChild.value, r = +move.lastChild.value / 100;
    if (!q || !spend.lastChild.validity.valid || !move.lastChild.validity.valid) return output.replaceChildren();
    output.replaceChildren(grid(fact('Units at last quote',units8(n/q.price)),
      fact('Scenario value',money(n*(1+r))), fact('Gain or loss',change(n*r))));
  }
  preview();
  return el('details', {class:'part',oninput:preview},el('summary',{},'Simulate a purchase'),
    el('div',{class:'stack'},note('Uses the last available quote and fractional units. No fees, taxes or orders. Does not change your holdings.'),symbol,spend,move,output));
}

function retirementPlan(t) {
  const fields = [field('Current savings ($)',t.unpriced ? '' : t.value.toFixed(2)),
    field('Monthly contribution ($)',0),field('Years until retirement',20,0,80),
    field('Years in retirement',30,1,80),field('Monthly spending in today’s dollars ($)',0),
    field('Annual return (%)',4,-50,40),field('Annual inflation (%)',2,0,25)];
  for (const i of [2,3]) fields[i].lastChild.step = '1';
  const result = el('div',{'aria-live':'polite'});
  const preview = () => {
    if (fields.some(f=>!f.lastChild.validity.valid)) return result.replaceChildren(note('Check the highlighted inputs and use whole years.'));
    const r = retirement(...fields.map(f=>f.lastChild.valueAsNumber));
    if (!r) return result.replaceChildren(note('Check the assumptions.'));
    result.replaceChildren(grid(fact('At retirement',money(r.atRetirement)),fact('Needed at retirement',money(r.required)),
      fact('Surplus or shortfall',change(r.atRetirement-r.required)),fact('Final balance today’s dollars',money(r.realEnd))),
      note(r.exhausted ? 'First unfunded payment in month '+r.exhausted+' of retirement.' : 'This scenario covers the selected spending period.'));
  };
  preview();
  return el('details',{class:'part',oninput:preview},el('summary',{},'Retirement scenario'),
    el('div',{class:'inside stack'},note('Illustration using a constant annual return and fixed monthly contributions until retirement. Spending increases with inflation. Excludes taxes, fees, market fluctuations and outside income.'),el('div',{class:'plan'},fields),result));
}

function plan(t) {
  const start = field('Starting balance ($)', t.unpriced ? '' : t.value.toFixed(2)), monthly = field('Monthly deposit ($)', 0),
    rate = field('Assumed annual return (%)', 0,-99,100), years = field('Years',10,1,80), goal = field('Target balance ($)', store.state.goal ?? '');
  years.lastChild.step = '1';
  goal.lastChild.required = false;
  const result = el('div', {'aria-live':'polite'});
  const update = () => {
    const inputs = [start,monthly,rate,years,goal].map(l => l.lastChild);
    if (inputs.some(i => !i.validity.valid)) return result.replaceChildren();
    const [a,b,c,d,g] = inputs.map(i => Number(i.value));
    const projected = project(a,b,c,d*12);
    result.replaceChildren(grid(fact('Projected value',money(projected)),fact('Growth',change(projected-a-b*d*12)),
      g ? fact('Projected goal coverage', (100*projected/g).toFixed(1)+'%') : null),
      el('details',{},el('summary',{},'Compare return scenarios'),
        note('Changes the annual assumption by up to five percentage points. Required deposits are the total monthly contribution for your goal.'),
        goalScenarios(a,b,c,d*12,g).map(r=>el('div',{class:'part'},
          el('b',{},Number(r.assumption.toFixed(3))+'% per year · '+money(r.value)),
          g ? note('Required monthly deposit · '+money(r.needed)) : null))));
  };
  update();
  return section('Plan a goal', note('Hypothetical monthly compounding with deposits at month end. Excludes taxes, fees and inflation.'),
    el('div',{class:'plan',oninput:update},start,monthly,rate,years,goal),result,
    button('Save target', () => {
      if (!goal.lastChild.reportValidity()) return;
      if (store.set({goal:Number(goal.lastChild.value)||null,changed:store.state.changed+1})) {app.render(); openInsights();}
    }), store.state.goal && !t.unpriced ? note('Current progress · '+(100*t.value/store.state.goal).toFixed(1)+'%') : null);
}

function exposureReport() {
  const result=el('div',{class:'stack','aria-live':'polite'});
  const input=el('input',{type:'file',accept:'.csv,text/csv',hidden:true,onchange:async()=>{
    const file=input.files[0];
    input.value='';
    if (!file) return;
    try {
      if (file.size>2_000_000) throw Error('Use a CSV under 2 MB.');
      const text=await file.text();
      if (!input.isConnected || store.state.hidden) return;
      const held=store.state.items.filter(i=>i.type==='stock' && i.shares>0);
      const positions=held.map(i=>({symbol:i.symbol,value:i.shares*store.quotes[i.id]?.price}));
      const {list,total,remainder,pairs}=fundExposure(text,positions);
      const overlap=list.filter(r=>r.sources.length>1);
      result.replaceChildren(grid(fact('Stocks & funds',money(total)),fact('Unassigned in funds',money(remainder))),
        note(overlap.length+' symbols held through multiple positions. Based on saved prices at import.'));
      function display(title,rows) {
        if (!rows.length) return;
        const block=el('details',{},el('summary',{},title));
        const more=button('Show more',append,'quiet');
        function append() {
          more.remove();
          for (const r of rows.splice(0,25)) block.append(el('div',{class:'line'},
            el('span',{},r.symbol,el('small',{},r.sources.join(' · '))),
            el('span',{},money(r.value),el('small',{},(100*r.value/total).toFixed(2)+'%'))));
          if (rows.length) block.append(more);
        }
        append();
        result.append(block);
      }
      if (pairs.length) result.append(el('details',{},el('summary',{},'Fund pairs by shared weight'),
        note('Sums the smaller weight for each shared ticker. Partial files give a lower bound. Showing up to 25 pairs.'),
        pairs.slice(0,25).map(p=>el('p',{},p.left+' / '+p.right+' · '+p.weight.toFixed(2)+'% overlap · '+p.shared+' shared tickers'))));
      display('Overlapping positions',overlap);
      display('All identified exposures',list);
    } catch(e) {result.replaceChildren(note(e.message));}
  }});
  return el('details',{},el('summary',{},'ETF holdings & overlap'),el('div',{class:'inside stack'},
    note('Combine fund holdings with stocks you own directly. Use fund issuer weights from the same date. This local report clears when closed.'),
    el('code',{class:'csv-example'},'fund,symbol,weight_percent'),
    el('code',{class:'csv-example'},'EXAMPLE,AAPL,4.25'),
    note('Replace EXAMPLE with a held fund ticker. One level only. Unlisted funds count as direct holdings. Cash and crypto are excluded.'),
    input,button('Check fund weights CSV',()=>input.click()),result));
}

function statementCheck() {
  const result = el('div',{class:'stack','aria-live':'polite'});
  const show = (v,type) => v == null ? '—' : type==='cash' ? money(v) : units12(v);
  let linked=null, request=0;
  const input = el('input',{type:'file',accept:'.csv,text/csv',hidden:true,onchange:()=>{
    const file=input.files[0];
    input.value='';
    if (!file) return;
    disconnect();
    check(file,++request);
  }});
  function disconnect() {
    request++;
    linked=null;
    linkedControls.hidden=true;
    result.replaceChildren();
  }
  async function refresh() {
    const id=++request;
    try {
      const file=await linked.getFile();
      if (id===request) await check(file,id);
    } catch {
      if (id===request) {
        disconnect();
        result.replaceChildren(note('File access ended. Select the statement again.'));
      }
    }
  }
  const linkedControls=el('div',{class:'stack',hidden:true},
    note('Read-only file selected. Recheck after your export changes. Closing this report releases the file.'),
    button('Recheck selected file',refresh),button('Disconnect file',disconnect,'quiet'));
  const connect=typeof window.showOpenFilePicker==='function' ? button('Link positions file',async()=>{
    const id=++request;
    try {
      const [handle]=await window.showOpenFilePicker({multiple:false,types:[{description:'Positions CSV',accept:{'text/csv':['.csv']}}]});
      if (id!==request || !input.isConnected || store.state.hidden) return;
      linked=handle;
      linkedControls.hidden=false;
      await refresh();
    } catch(e) {
      if (id===request && e.name!=='AbortError') result.replaceChildren(note('Use Check positions CSV to select a file instead.'));
    }
  }):null;
  async function check(file,id) {
    if (!file) return;
    try {
      if (file.size > 4_000_000) throw Error('Use a positions CSV under 4 MB.');
      const parsed = readStatement(await file.text());
      if (id!==request || !input.isConnected || store.state.hidden) return;
      const {matching,differences} = statementComparison(parsed,store.state,store.facts);
      result.replaceChildren(note(dateName(parsed.date) + ' · ' + matching.length + ' matched · ' + differences.length + ' to check'));
      const more = button('Show more differences',append,'quiet');
      function append() {
        more.remove();
        for (const row of differences.splice(0,25)) {
          const {type,symbol,issue,n,cost,reported} = row;
          result.append(el('div',{class:'stack part'},el('b',{},symbol+' · '+type),note(issue),
            grid(fact('Portfolio',show(n,type)),fact('Statement',show(reported?.n,type)),
              reported?.cost != null ? [fact('Basis here',show(cost,'cash')),fact('Reported basis',money(reported.cost))] : null)));
        }
        if (differences.length) result.append(more);
      }
      append();
    } catch (e) { if (id===request) result.replaceChildren(note(e.message)); }
  }
  return el('details',{ontoggle:e=>{if (!e.target.open) disconnect();}},el('summary',{},'Compare a broker statement'),el('div',{class:'inside stack'},
    note('Check all positions on one closing date. This reads a CSV on this device and leaves your records unchanged.'),
    el('code',{class:'csv-example'},statementHeader),el('code',{class:'csv-example'},'2025-12-31,AAPL,stock,2,400'),el('code',{class:'csv-example'},'2025-12-31,USD,cash,750,'),
    note('Use stock, crypto or cash. Combine lots into one row per symbol. Total cost basis in USD and cash are optional. Use plain decimals. Earlier balances require automatic cash.'),
    note('Verify differences against your fills. Split coverage and how your broker assigns lots or adjusts tax basis can affect the result.'),
    input,button('Check positions CSV',()=>input.click()),connect,linkedControls,result));
}

function cashHistory(history) {
  if (!history.length) return note('No dated cash movements in this period.');
  const rows = history.slice().reverse(), list = el('div', {class:'stack'});
  const more = button('Show older dates', append, 'quiet');
  function append() {
    for (const {d, net, balance} of rows.splice(0, 31)) {
      list.append(el('div', {class:'line'}, dateName(d),
        el('span', {}, net == null ? 'Incomplete' : change(net)),
        el('b', {}, balance == null ? '—' : money(balance))));
    }
    more.hidden = !rows.length;
  }
  append();
  return el('details', {}, el('summary', {}, 'Cash history'),
    el('div', {class:'inside stack'}, note('Date · net change · closing balance. Dates without cash movements are omitted.'), list, more));
}

function reconciliation() {
  const ledger = store.state.cashLedger;
  const opening = field('Opening cash ($)', ledger?.opening ?? '');
  const date = el('input', {type:'date', required:true, max:new Date(today()).toISOString().slice(0,10)});
  if (ledger) date.value = new Date(ledger.start).toISOString().slice(0,10);
  const through = el('input', {type:'date', required:true, max:date.max, value:date.max});
  const preview = el('div', {class:'stack', 'aria-live':'polite'});
  function calculate() {
    through.min = date.value;
    if (!date.reportValidity() || !through.reportValidity() || !opening.lastChild.reportValidity()) return;
    const {changed, cash} = store.state;
    const r = reconcileCash(store.state, Date.parse(date.value), opening.lastChild.valueAsNumber, Date.parse(through.value));
    const apply = automatic => {
      if (changed !== store.state.changed || cash !== store.state.cash) {
        preview.replaceChildren(note('Your records changed. Preview again.'));
        return;
      }
      const message = automatic ? 'Set cash to ' + money(r.balance) + ' and recalculate it after every dated trade, dividend and transfer? Changes to earlier records will also affect cash.' :
        'Replace your current cash balance with ' + money(r.balance) + '?';
      if (!confirm(message)) return;
      const cashLedger = automatic ? {start:Date.parse(date.value),opening:opening.lastChild.valueAsNumber} : null;
      if (store.set({cashLedger, cash:r.balance || null, changed:changed+1})) { app.render(); openInsights(); }
      else preview.replaceChildren(note('Could not save. Check storage and reopen your portfolio.'));
    };
    preview.replaceChildren(grid(fact('Transfers', change(r.transfers)), fact('Purchases', money(r.buy)),
      fact('Net sales', money(r.sell)), fact('Dividends', money(r.dividend))));
    preview.append(cashHistory(r.history));
    if (r.undated) preview.append(note('Undated purchases excluded. Include their effect in opening cash or enter dates first.'));
    if (r.balance == null) preview.append(note(r.missing ? 'Add missing trade prices to finish.' : 'Balance exceeds the supported range.'));
    else {
      if (Date.parse(through.value) !== today()) {
        preview.append(grid(fact('Closing cash on ' + dateName(Date.parse(through.value)), money(r.balance))));
        return;
      }
      preview.append(grid(fact('Calculated cash', money(r.balance)), fact('Adjustment', change(r.balance - (cash || 0)))));
      if (r.balance < 0) preview.append(note('Check opening cash and missing deposits. Negative balances cannot be applied.'));
      else {
        if (r.history.some(row=>row.balance < 0)) preview.append(note('Cash went below zero on a past date. Check transfer dates and the opening amount.'));
        if (r.balance === (cash || 0)) preview.append(note('Your cash balance matches.'));
        else if (!ledger) preview.append(button('Apply calculated cash', () => apply(false), 'primary'));
        preview.append(button(ledger ? 'Update automatic cash' : 'Turn on automatic cash', () => apply(true)));
      }
    }
  }
  return el('details', {}, el('summary', {}, 'Reconcile cash'), el('div', {class:'inside stack', oninput:()=>preview.replaceChildren()},
    note('Enter cash before the first day below. Preview includes transfers, trades with fees and recorded dividends through the selected date. It excludes estimated dividends and manual cash adjustments. Check statement dates, especially ex-dividend dates, before applying.'),
    el('label', {}, 'First day to include', date), el('label', {}, 'Through date', through), opening, button('Preview balance', calculate), preview));
}

function ledger() {
  const {cash, flows, cashLedger} = store.state;
  const amount = field('Amount ($)', '',.01), date = el('input',{type:'date',required:true,max:new Date(today()).toISOString().slice(0,10)});
  date.value = date.max;
  const rate = field('USD per unit', '',0,1e9);
  const preview = note('');
  function convert() {
    const row = transfer(Date.parse(date.value),amount.lastChild.valueAsNumber,1,code.value,rate.lastChild.valueAsNumber);
    preview.textContent = row?.fx ? 'Cash impact · '+money(row.amount) : '';
  }
  const code = el('select',{onchange:()=>{
    rate.hidden = code.value==='USD';
    rate.firstChild.textContent = 'USD per 1 '+code.value;
    amount.firstChild.textContent = code.value==='USD' ? 'Amount ($)' : 'Amount ('+code.value+')';
    rate.lastChild.value = '';
    convert();
  }},currencies.map(c=>el('option',{value:c},c)));
  rate.hidden = true;
  for (const f of [rate,amount,date]) f.addEventListener('input',convert);
  const error = el('p',{role:'alert',class:'error'});
  function adjust(delta, next) {
    const balance = Math.round(((cash || 0)+delta)*100)/100;
    if (!cashLedger && balance<0) {error.textContent='This would make cash negative.';return;}
    if (store.set({cash: balance || null,flows:next,changed:store.state.changed+1})) {app.render(); openInsights();}
  }
  const apply = sign => {
    if (!amount.lastChild.reportValidity() || !date.reportValidity()) return;
    if (cashLedger && Date.parse(date.value) < cashLedger.start) {
      error.textContent = 'This date is before the opening cash balance. Change the starting date in Reconcile cash.';
      return;
    }
    const row=transfer(Date.parse(date.value),amount.lastChild.valueAsNumber,sign,code.value,rate.lastChild.valueAsNumber);
    if (!row) { error.textContent='Enter a valid rate and amount worth at least one US cent.'; return; }
    adjust(row.amount,[...flows,row]);
  };
  return section('Cash transfers',grid(fact('Cash',money(cash||0)),fact('Net transfers',change(flows.reduce((s,f)=>s+f.amount,0)))),
    cashLedger ? [note('Automatic cash is on from ' + dateName(cashLedger.start) + '. Dated trades, recorded dividends and transfers update cash. Earlier transfers are already part of the opening balance.'),
      button('Switch to manual cash', () => {
        if (confirm('Keep current cash and stop adjusting it for trades and dividends?') &&
            store.set({cashLedger:null,changed:store.state.changed+1})) { app.render(); openInsights(); }
      }, 'quiet')] : note('Transfers update cash immediately. Manual cash edits, trades and dividends are separate. Only transfers entered here count toward net deposits.'),
    el('label',{},'Transfer currency',code),amount,rate,el('label',{},'Transfer date',date),preview,error,
    el('div',{class:'pair-buttons'},button('Deposit',()=>apply(1)),button('Withdraw',()=>apply(-1))),
    [...flows].reverse().map(f=>el('div',{class:'line'},el('span',{},dateName(f.d),f.fx ? el('small',{},f.fx.value+' '+f.fx.code+' at '+f.fx.rate+' USD') : null),change(f.amount),button('Undo transfer',()=>{
      if (confirm('Reverse this cash transfer?')) adjust(-f.amount,flows.filter(x=>x!==f));
    },'quiet'))));
}
export function openInsights() {
  const {items, hidden, cash} = store.state;
  const t = !hidden && totals(items, store.quotes, cash);
  let summary;
  if (hidden !== 'all') {
    const rows = activity(items, store.facts);
    const {account,series} = portfolioHistory(store.state,store.history,store.quotes,store.facts,today());
    summary = [accountPerformance(account),performance(rows,series?.gains),income(rows)];
  } else summary = note('Show percentages on Portfolio to view performance.');
  openSheet('Performance & planning',el('div',{class:'stack'},
    summary,
    hidden ? note('Show amounts on Portfolio to plan goals and record cash transfers.') : [lotReport(items),taxEstimate(items),ledger(),reconciliation(),statementCheck(),exposureReport(),allocation(items,cash),simulation(items),plan(t),retirementPlan(t)]));
}
