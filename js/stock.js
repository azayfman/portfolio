import {companyIndex,phase,labels,WEEK} from './events.js';
import {researchLog} from './research.js';
import {logoEditor} from './logos.js';
import {upcomingEarnings,stockSession,marketDay} from './market.js';
import {actionForm} from './action-form.js';
import {actionFacts} from './corporate.js';
import {currencies, exchange, originalFill} from './currency.js';
// The page for one stock or coin, and the page that adds one.
import {$, ICONS, el, app, button, chartGap, count, icon, dateName, dayName, link, listed, online, own, past, priceLine, rangedChart, store, sync, backfill, toast, wake} from './core.js';
import {MARKET, cleanAmount, cleanSymbol, idOf} from './store.js';
import {closeSheet, field, openSheet} from './sheet.js';
import {insiderTrades, analystData, alternateQuote, getLong, getToday, intervals, listCoins, matchCoins, nextReport, searchOpen, searchStocks} from './providers.js';
import {lotPicker} from './lot-picker.js';
import {KINDS, reinvestment, looksSplit, splitLabel, settle, today, cleanTrades} from './trades.js';
import {filingURL, join} from './daily.js';
import {drawCharts, glow} from './motion.js';
import {withHistory} from './bars.js';
import {trimIntraday, loadRanges, updateIntraday} from './history.js';
import {lineChart} from './chart.js';
import {change, gainText, isHeld, large, maskedPercent, money, percent, position, price, rough, tone, totals, when} from './math.js';
import {headlines} from './news.js';
import {refreshOutlook} from './forecast.js';
import {timeline} from './stories.js';
import {purchaseFacts, removeSymbol, rowNote} from './portfolio.js';

const DAY = 86_400_000;
const fact = (name, value) => value === null || value === undefined ? null : el('div', {}, el('dt', {}, name), el('dd', {}, value));

// ---- charts ----
const daily = new Map(); // today's steps, kept while the app is open: id -> {points, at, problem}
async function loadToday(item, redraw, key, minutes, extended) {
  const saved = daily.get(key);
  if (saved) { daily.delete(key); daily.set(key,saved); }
  if (saved?.loading) { saved.redraw = redraw; return; }
  if (!online() || Date.now() - (saved?.at ?? 0) < (saved?.problem ? 30_000 : 120_000)) return;
  const pending = {...saved, loading:true, redraw};
  daily.set(key, pending);
  try {
    const incoming = await getToday(item, {chartKey: store.state.chartKey,minutes,extended});
    const points = updateIntraday(item.type,saved?.points,incoming);
    if (!points.length) throw Error('No current prices');
    daily.set(key, {points, at:Date.now()});
  } catch (error) {
    daily.set(key, {points:saved?.points, at:Date.now(), problem:error.kind ?? 'network'});
  }
  trimIntraday(daily,key);
  pending.redraw();
}
const fetching = new Set(), failedLong = new Set();
async function loadLong(item, redraw) {
  if (fetching.has(item.id) || failedLong.has(item.id) || !online() || !store.history[item.id]) return;
  fetching.add(item.id);
  try {
    const points = await getLong(item), h = store.history[item.id];
    if (h) store.saveHistory(item.id, join(points, h.points), h.fetchedAt, true);
  } catch { failedLong.add(item.id); } finally { fetching.delete(item.id); }
  redraw();
}

// Reuse matching and classification during zoom, comparison and range changes.
let chartCache;
function chartReports(item) {
  const now=Date.now(), minute=Math.floor(now/60000);
  const inputs=[item.id,store.nameOf(item),store.news,store.state.free,store.state.outlets,minute];
  if (chartCache && inputs.every((value,i)=>value===chartCache.inputs[i])) return chartCache.events;
  const named=companyIndex([{...item,name:store.nameOf(item)}]);
  const events=[];
  for (const n of headlines(store,'all',null,{free:store.state.free})) {
    if (n.at>now || n.at<=now-WEEK || !named({t:n.t}).has(item.symbol)) continue;
    const kind=phase(n.t);
    if (kind!=='news') events.push([marketDay(n.at),labels[kind]+' · '+n.t,kind==='rumor'?'R':'U']);
  }
  chartCache={inputs,events};
  return events;
}

function chartFor(item, redraw, compare) {
  const label = `Past price of ${item.symbol}${item.type === 'crypto' ? ' crypto' : ''}`, format = price, prices = past(item);
  const points = item.type === 'stock' && prices && store.state.range !== '1D'
    ? withHistory(prices, loadRanges(item.symbol, redraw)) : prices;
  const others = [...new Map([MARKET.stock, ...store.state.items].filter(i => i.id !== item.id && past(i)).map(i => [i.id, i])).values()];
  const comparisons = compare.ids.map(id=>others.find(i=>i.id===id)).filter(Boolean)
    .map(i=>({name:i.symbol === 'SPY' ? 'S&P 500' : i.symbol, points:past(i)}));
  const facts = store.facts[item.id];
  const filings = [facts?.forms,facts?.ownership].filter(Array.isArray).flat().filter(filingURL);
  const headlinesForChart=item.type==='stock' && store.state.range!=='1D' ? chartReports(item) : [];
  const events = [...headlinesForChart,...(facts?.reports ?? []).map(d=>[d,'Earnings']), ...(facts?.dividends ?? []).map(([d])=>[d,'Ex-dividend']),
    ...filings.map(([form,d])=>[d*DAY,'SEC '+form])].sort((a,b)=>a[0]-b[0]);
  const level = item.cost ? {name: 'Your average cost', value: item.cost} : null;
  const sketches = kind=>({
    ink:item.ink?.[kind],
    saveInk:strokes=>{
      const current=store.find(item.id);
      if (!current || !store.edit(item.id,{ink:{...current.ink,[kind]:strokes}}))
        toast('Could not save drawing changes. Check storage or reload.');
    }
  });
  const box = rangedChart(['1D'], range => {
    if (range === '1D') {
      const minutes=compare.minutes ?? 15;
      const extended=item.type==='stock' && !!compare.extended;
      const key=item.id+'|'+minutes+'|'+extended;
      const d = daily.get(key);
      const controls=el('div',{class:'filters'},el('label',{},'Sample interval',
        el('select',{onchange:e=>{compare.minutes=Number(e.target.value);redraw();}},
          intervals[item.type].map(v=>el('option',{value:v,selected:v===minutes},v+' min')))));
      if(item.type==='stock') controls.append(el('label',{class:'toggle'},'Extended hours',
        el('input',{type:'checkbox',checked:extended,onchange:e=>{compare.extended=e.target.checked;redraw();}})));
      const sessions = new Map();
      if (extended) for (const point of d?.points ?? []) sessions.set(stockSession(point[0]),point);
      const status = item.type==='stock' && d?.points?.length && marketDay(d.points.at(-1)[0])<marketDay(Date.now())
        ? ' · Prior session' : '';
      const summary = extended && sessions.size ? el('details',{class:'gap'},
        el('summary',{},'Session prices · '+[...sessions.keys()].join(' · ')),
        ['Premarket','Regular','After hours'].map(name=>{
          const point=sessions.get(name);
          return el('p',{class:'fine'},name+' · '+(point ? price(point[1])+' · '+when(point[0]) : 'No bars returned'));
        }),el('p',{class:'fine'},'Last available price per session. Times mark the start of each bar. Extended coverage depends on your plan.')) : null;
      const retry = d?.problem && (item.type === 'crypto' || store.state.chartKey) && online() && !d.loading ? button('Retry intraday prices', () => {
        d.at = 0;
        redraw();
      },'quiet') : null;
      loadToday(item, redraw,key,minutes,extended);
      if (d?.points?.length > 1) return [controls,lineChart(d.points, {...sketches('intraday'), haptics: store.state.haptics, format, short: rough, label, hours: true, onIdle: redraw}),
        el('p', {class: 'fine'}, `Chart through ${when(d.points.at(-1)[0])}${status}${d.problem ? ' · Refresh failed' : ''}`), summary, retry];
      if (d?.points && !d.loading) return [controls,el('p', {class: 'fine gap'}, 'Waiting for a second price to draw this chart.'),summary,retry];
      return [controls,el('p', {class: 'fine gap'}, item.type === 'stock' && !store.state.chartKey ? 'A one-day chart for a stock needs a free Twelve Data key, which you can add in Settings.'
        : !online() ? "Today's chart needs a connection." : d?.problem==='denied' && extended ? 'Your Twelve Data plan declined extended hours. Switch off Extended hours to see regular trading.' : d?.problem==='limit' ? 'Chart request limit reached. Try again later.' : d?.problem ? "Today's chart isn't available right now." : 'Loading today.'), retry];
    }
    if (!points) return el('p', {class: 'fine gap'}, sync.problems[item.id] === 'unknown' ? '' : chartGap([item]));
    const older = item.type === 'crypto' && (range === '5Y' || range === 'All') && !store.history[item.id]?.long;
    if (older) loadLong(item, redraw);
    return [priceLine(points, range, {...sketches('daily'),format, short: rough, label, trades: store.state.hidden === 'all' ? [] : item.trades, splits: actionFacts(item,store.facts[item.id])?.splits?.filter(([d])=>!item.conversions?.some(c=>c.d===d)), level: store.state.hidden ? null : level, comparisons, events, onIdle: redraw}),
      older && failedLong.has(item.id) ? button('Retry older prices', () => { failedLong.delete(item.id); redraw(); }, 'quiet')
        : older ? el('p', {class: 'fine'}, online() ? 'Loading older prices.' : 'Older prices need a connection.') : null];
  }, redraw);
  if (points && others.length && store.state.range !== '1D') {
    for (let at = 0; at < Math.min(3, others.length, compare.ids.length+1); at++) {
      const id = at ? 'versus-'+at : 'versus';
      const pick = el('select', {id, onchange: () => {
        compare.ids[at] = pick.value;
        compare.ids = compare.ids.filter(Boolean);
        redraw(true);
      }}, el('option', {value: ''}, 'Nothing'),
        others.filter(i=>!compare.ids.includes(i.id) || compare.ids[at]===i.id)
          .map(i => el('option', {value:i.id,selected:i.id===compare.ids[at]}, i.symbol === 'SPY' ? 'S&P 500 (SPY)' : i.symbol)));
      box.append(el('div',{class:'line compare'},el('label',{for:id},at ? 'Comparison '+(at+1) : 'Compare with'),pick));
    }
  }
  return box;
}

// ---- figures ----
const reports = new Map(); // announced earnings dates, asked for once while the app is open
function nextEarnings(item, f, redraw) {
  const key = store.state.key;
  if (key && online() && !reports.has(item.id)) {
    reports.set(item.id, null);
    nextReport(item.symbol, {key}).then(day => { reports.set(item.id, day); if (day) redraw(); }).catch(() => {});
  }
  const next=upcomingEarnings(f?.reports,marketDay(Date.now()),reports.get(item.id));
  return !next ? null : next.estimated ? 'Around '+dateName(next.at)+' · estimate' : dateName(next.at);
}
function research(symbol) {
  function panel(kind,label) {
    const output=el('div',{'aria-live':'polite'});
    const load=button(label,async()=>{
      const key=store.state.key;
      load.disabled=true;
      output.textContent='Checking Finnhub…';
      try {
        const data=kind==='insiders' ? await insiderTrades(symbol,key) : await analystData(symbol,key,kind);
        if (!output.isConnected || key!==store.state.key) return;
        const ratings=kind==='ratingHistory', r=ratings ? data[0] : data;
        if (kind==='insiders') return output.replaceChildren(
          el('p',{class:'fine'},r.length?'Latest reported purchases and sales with prices. Includes private transactions and planned sales. Check filings for amendments and context.':'No qualifying purchases or sales in the response.'),
          ...r.map(t=>el('div',{class:'part'},el('b',{},t.name),
            el('p',{},t.transactionDate+' · '+(t.change>0?'Bought ':'Sold ')+Math.abs(t.change).toLocaleString('en-US')+' at '+price(t.transactionPrice)),
            el('p',{class:'fine'},'Filed '+t.filingDate+' · Code '+t.transactionCode))));
        output.replaceChildren(el('p',{class:'fine'},ratings?'Rating period · '+r.period:'Updated · '+r.lastUpdated.slice(0,10)),
          el('dl',{class:'facts'},ratings?
            [fact('Strong buy',String(r.strongBuy)),fact('Buy',String(r.buy)),fact('Hold',String(r.hold)),fact('Sell',String(r.sell)),fact('Strong sell',String(r.strongSell))]:
            [fact('Low',price(r.targetLow)),fact('Median',price(r.targetMedian)),fact('Mean',price(r.targetMean)),fact('High',price(r.targetHigh))]));
        if (ratings && data.length>1) output.append(el('details',{},el('summary',{},'Consensus history'),
          el('p',{class:'fine'},'Strong and regular ratings are combined. The analysts contributing can change each month.'),
          data.map(row=>el('p',{},row.period+' · '+(row.buy+row.strongBuy)+' buy · '+row.hold+' hold · '+(row.sell+row.strongSell)+' sell'))));
        if (!ratings) {
          const q=store.quotes['stock:'+symbol];
          const updated=Date.parse(r.lastUpdated.slice(0,10));
          const split=actionFacts(store.find('stock:'+symbol),store.facts['stock:'+symbol])?.splits?.some(([day])=>day>=updated);
          if (split || Date.now()-updated>90*DAY) output.append(el('p',{class:'notice'},'Target may predate a split or be more than 90 days old. Check the report date.'));
          else if (q?.price && q.at>=updated) output.append(el('p',{},'Median target vs '+price(q.price)+' on '+when(q.at)+' · '+percent(r.targetMedian/q.price-1,1)));
        }
      } catch(e) {
        output.textContent=({denied:'This data needs a different Finnhub plan.',limit:'Request limit reached. Try later.',
          key:'Check your Finnhub key.',network:'Connection failed. Try again.'})[e.kind]??'No verified data for this symbol.';
      } finally {load.disabled=false;}
    });
    return [load,output];
  }
  const base='https://www.nasdaq.com/market-activity/stocks/'+encodeURIComponent(symbol.toLowerCase())+'/';
  return el('details',{class:'part'},el('summary',{},'Analysts, options & ownership'),
    el('div',{class:'inside stack'},el('p',{class:'fine'},'Finnhub consensus for US listings. Ratings and targets can lag major events and splits. They reflect analyst opinions.'),
      store.state.key?[panel('ratingHistory','Load ratings'),panel('targets','Load analyst targets'),panel('insiders','Load insider trades')]:
      el('p',{class:'fine'},'Add a Finnhub key in Settings to check ratings, targets and insider trades. Availability depends on your plan.'),
      el('h3',{},'Research on Nasdaq'),
      el('p',{class:'fine'},'Opens an external page for '+symbol+'. Coverage varies for ETFs and share classes. Check the ticker and reporting date.'),
      link(base+'option-chain','Option chain'),link(base+'short-interest','Short interest'),
      link(base+'institutional-holdings','Institutional holdings'),researchLog(store,symbol)));
}

function financials(f) {
  const annual = f?.annual;
  const forms = Array.isArray(f?.forms) ? f.forms.filter(filingURL) : [];
  const ownership = Array.isArray(f?.ownership) ? f.ownership.filter(filingURL) : [];
  if (!annual && !forms.length && !ownership.length) return null;
  const usd = value => !Number.isFinite(value) ? null : Math.abs(value)<1e6 ? money(value)
    : (value<0?'−':'')+large(Math.abs(value));
  const revenue = annual?.total_revenue;
  const margin = value => revenue > 0 && Number.isFinite(value) ? percent(value,revenue).replace(/^\+/,'') : null;
  return el('details', {class:'part'},el('summary',{},'Financials & SEC filings'),
    el('div',{class:'inside stack'},
      annual && Number.isInteger(annual.end) && revenue > 0 ? [
        el('p',{class:'fine'}, 'Fiscal year ended ',dateName(annual.end*DAY),' · USD · Annual figures may be restated.'),
        el('dl',{class:'facts'},
          fact('Revenue',usd(revenue)),fact('Revenue growth',annual.prior>0?percent(revenue-annual.prior,annual.prior):null),
          fact('Gross margin',margin(annual.gross_profit)),
          fact('Total assets',usd(annual.total_assets)),fact('Stockholders’ equity',usd(annual.stockholders_equity)),
          fact('Operating cash flow',usd(annual.operating_cash_flow)),fact('Capital spending',usd(annual.capital_expenditure)),
          fact('Current ratio',annual.current_liabilities>0 && annual.current_assets>=0 ?
            (annual.current_assets/annual.current_liabilities).toFixed(2)+'×':null),
          fact('Operating margin',margin(annual.operating_income)),fact('Net margin',margin(annual.net_income)),
          fact('Net income',usd(annual.net_income)),fact('Free cash flow',usd(annual.free_cash_flow)),
          fact('Total debt',usd(annual.total_debt)),fact('Cash & equivalents',usd(annual.cash_and_cash_equivalents)))
      ] : null,
      forms.map(row=>link(filingURL(row), row[0]+' · Filed '+dateName(row[1]*DAY))),
      el('p',{class:'fine'},'Latest available filings by form. Open the SEC index to check the report and any exhibits.'),
      ownership.length ? [el('h3',{},'Insiders & large shareholders'),
        el('p',{class:'fine'},'Form 4 can include awards, gifts and sales for taxes. Schedules 13D and 13G report major beneficial owners, including some institutions. Coverage is partial. Check amendments and transaction codes.'),
        ownership.map(row=>link(filingURL(row),row[0]+' · Filed '+dateName(row[1]*DAY)))] : null));
}

function figures(item, q, points, redraw) {
  const crypto = item.type === 'crypto', f = store.facts[item.id], year = points?.filter(p => p[0] > points.at(-1)[0] - 366 * DAY).map(p => p[1]);
  const paid = (f?.dividends ?? []).filter(([d]) => d > Date.now() - 366 * DAY).reduce((sum, [, n]) => sum + n, 0);
  return [el('dl', {class: 'facts'},
    q && !crypto ? fact('Open', q.open && price(q.open)) : null, q && fact(crypto ? '24 hours ago' : 'Previous close', q.prev && price(q.prev)),
    q && fact(crypto ? '24-hour high' : 'High', q.high && price(q.high)), q && fact(crypto ? '24-hour low' : 'Low', q.low && price(q.low)),
    year?.length > 200 ? [fact('Highest close in a year', price(Math.max(...year))), fact('Lowest close in a year', price(Math.min(...year)))] : null,
    q && f?.shares ? fact('Company value', large(f.shares * q.price)) : null,
    q && f?.earned ? fact('Price to earnings', f.earned > 0 ? (q.price / f.earned).toFixed(1) : 'Losing money') : null,
    q && paid ? fact('Dividends, past year', `${price(paid)} a share (${percent(paid, q.price).slice(1)})`) : null,
    crypto ? null : fact('Next earnings', nextEarnings(item, f, redraw)),
    f?.splits?.length ? fact('Latest split', splitLabel(f.splits.at(-1)[1]) + ' · ' + dateName(f.splits.at(-1)[0])) : null,
    f?.sector ? fact('Sector', f.sector) : null, f?.industry ? fact('Industry', f.industry.replace(/-/g, ', ')) : null),
  !crypto ? financials(f) : null, !crypto ? research(item.symbol) : null,
  q ? el('p', {class: 'fine'}, !q.at ? 'Price time unavailable' : q.closing ? `Closing price from ${dayName(q.at)}` : `Price as of ${when(q.at)}` + (q.provider==='Twelve Data' ? ' · Twelve Data' : '')) : null];
}

// ---- your position ----
const inDay = day => new Date(day).toISOString().slice(0, 10);
function currencyFields(trade, changed) {
  const choose = el('select', {name:'currency'}, currencies.map(code => el('option',{value:code},code)));
  choose.value = trade?.fx?.code || 'USD';
  const rate = el('input',{name:'fxRate', inputmode:'decimal', autocomplete:'off', value:trade?.fx?.rate});
  const label = el('span'), fields = el('div',{class:'stack'}, el('label',{},label,rate),
    el('p',{class:'fine'},'Enter the statement rate for the transaction date. Price, dividend and fee use the selected currency. Quotes, cash and returns stay in USD. Changing currency reinterprets the numbers you entered.'));
  const summary = el('summary');
  function render() {
    fields.hidden = choose.value==='USD';
    rate.disabled = fields.hidden;
    summary.textContent = 'Currency · '+choose.value;
    label.textContent = 'USD per 1 '+choose.value;
  }
  choose.addEventListener('change',() => {rate.value=''; render(); changed(choose.value);});
  render();
  return el('details', {open:!!trade?.fx},summary,el('div',{class:'inside stack'},el('label',{},'Transaction currency',choose),fields));
}

function readTrade(root, error, original) {
  const get = name => root.querySelector(`[name=${name}]`), k = root.querySelector('[name=kind]:checked')?.value ?? 'buy';
  const n = cleanAmount(get('n').value), p = k === 'dividend' ? null : cleanAmount(get('p').value), d = get('d').value ? Date.parse(get('d').value) : null;
  const fee = k === 'dividend' ? null : cleanAmount(get('fee').value);
  if (n === undefined || p === undefined || fee === undefined) { error.textContent = 'Use plain numbers, such as 12.5.'; return null; }
  if (!n) { error.textContent = k === 'dividend' ? 'Enter how much you were paid.' : 'Enter how much you bought or sold.'; return null; }
  if (d !== null && (!Number.isFinite(d) || d > today())) { error.textContent = "That date hasn't happened yet."; return null; }
  if (d === null && k !== 'buy') { error.textContent = 'Enter the date.'; return null; }
  if (fee && p === null) { error.textContent = 'Enter the unit price to include a fee.'; return null; }
  if (p !== null && !Number.isFinite(n * p + (fee || 0))) { error.textContent = 'The trade amount is too large.'; return null; }
  if (k === 'sell' && fee > n * p) { error.textContent = 'The fee exceeds the sale proceeds.'; return null; }
  const matchDate = k === 'dividend' && get('matchDate').checked;
  const sameFill = original && k === original.k && n === original.n && p === original.p && d === original.d && (fee||0) === (original.fee||0);
  const draft = {k, n, p, ...(original?.drip && k === 'buy' && d!=null && p>0 && {drip:true}), ...(sameFill && original.net && {net:original.net}), ...(fee && {fee}), ...(matchDate && {matchDate}), d: d ?? (original?.open ? original.d : today()), ...(d === null && {open: true})};
  const code = get('currency').value;
  if (code !== 'USD') delete draft.net;
  const converted = exchange(draft,code,cleanAmount(get('fxRate').value));
  if (!converted) error.textContent = 'Enter the date, transaction price or dividend, and a positive USD exchange rate.';
  return converted;
}
const feeField = (id, fee) => field(id, 'Total fee in US dollars (optional)', {name: 'fee', inputmode: 'decimal'}, fee);
let serial = 0;
function tradeForm(item, trade, done) {
  const error = el('p', {class: 'error', role: 'alert'}), id = `t${++serial}`, unit = item.type === 'crypto' ? item.symbol : 'shares';
  const kind = (value, text) => el('label', {class: 'choice'}, el('input', {type: 'radio', name: 'kind', value, checked: (trade?.k ?? 'buy') === value, onchange: words}), el('span', {}, text));
  const entered = originalFill(trade);
  const amount = field(`${id}n`, '', {name: 'n', inputmode: 'decimal'}, entered?.n), each = field(`${id}p`, '', {name: 'p', inputmode: 'decimal'}, entered?.p), date = field(`${id}d`, '', {name: 'd', type: 'date', max: inDay(today())}, trade && !trade.open ? inDay(trade.d) : trade ? '' : inDay(today()));
  const lots = lotPicker(item,trade,date[1]);
  const fees = feeField(id + 'fee', entered?.fee);
  const byDate = el('input', {type: 'checkbox', name: 'matchDate', checked: trade?.matchDate});
  const reinvestFields = el('div', {class:'stack', hidden:true},
    field(id+'units', 'Shares received', {name:'units', inputmode:'decimal'}),
    field(id+'fill', 'Reinvestment date', {name:'fill', type:'date', max:inDay(today())}, inDay(today())),
    el('p', {class:'fine'}, 'Use the full dividend for a purchase. Enter the actual shares credited, including fractions. The dividend and purchase are saved together and edited separately.'));
  const reinvest = el('input', {type:'checkbox', onchange:()=>{ reinvestFields.hidden = !reinvest.checked; words(); }});
  const hint = el('div', {class: 'stack'},
    !trade && item.type === 'stock' ? [el('label', {class:'toggle'}, 'Reinvest full dividend', reinvest), reinvestFields] : null,
    el('label', {class: 'toggle'}, 'Replace just this ex-dividend date', byDate),
    el('p', {class: 'fine'}, 'Use the ex-dividend date from Activity to replace a single estimate. Any dividend saved without this option disables all estimates for this symbol.'));
  const form = el('form', {onsubmit: event => {
    event.preventDefault();
    const next = readTrade(form, error, trade);
    if (!next) return;
    if (store.find(item.id)?.trades !== item.trades) { error.textContent = 'Activity changed. Reopen this holding before saving.'; return; }
    const additions = [next];
    if (next.k === 'dividend' && reinvest.checked) {
      const buy = reinvestment(next, cleanAmount(form.elements.units.value), Date.parse(form.elements.fill.value));
      if (!buy) { error.textContent = 'Enter shares received and a reinvestment date from the dividend date through today.'; return; }
      additions.push(buy);
    }
    if (next.k === 'buy' && trade?.lotId) next.lotId = trade.lotId;
    const draft = (trade ? item.trades.map(t => t === trade ? next : t) : [...item.trades, ...additions]).sort((a,b)=>a.d-b.d);
    let assigned;
    try { assigned = lots.apply(draft,next); }
    catch (e) { error.textContent = e.message; return; }
    if (!assigned) return;
    const trades = cleanTrades(assigned);
    if (trades.length !== assigned.length || settle(trades,actionFacts(item,store.facts[item.id])).lotProblem) {
      error.textContent = 'Check lot quantities, prices and dates for this symbol. A later sale may already use those units.';
      return;
    }
    if (settle(trades,actionFacts(item,store.facts[item.id])).short) { error.textContent = `That sells more than you owned on ${dateName(next.d)}.`; return; }
    if (!store.edit(item.id, {trades})) { error.textContent = store.editError || 'Activity was not saved. Check device storage and retry.'; return; }
    done();
  }}, el('fieldset', {class: 'choices three'}, el('legend', {}, 'What happened'), kind('buy', 'Bought'), kind('sell', 'Sold'), kind('dividend', 'Dividend')),
  currencyFields(trade,words), hint, amount, each, fees, date, lots.element,
  trade?.net ? el('p',{class:'fine'},'Broker total ' + money(trade.net) + '. Editing the quantity, price, fee, type or date recalculates this amount.') : null,
  store.state.cashLedger ? el('p', {class:'fine'}, 'Automatic cash includes dated activity from ' + dateName(store.state.cashLedger.start) + '.') : null,
  el('p', {class: 'fine'}, 'Enter same-day trades in execution order. Fees increase purchase costs and reduce sale proceeds.'), error, el('div', {class: 'pair-buttons'}, trade ? button('Delete', () => {
    if (store.find(item.id)?.trades !== item.trades) { error.textContent = 'Activity changed. Reopen this holding before deleting.'; return; }
    if (!confirm('Delete this entry from your activity?')) return;
    const before = item.trades, trades = before.filter(t => t !== trade);
    if (settle(trades,actionFacts(item,store.facts[item.id])).lotProblem) { error.textContent = 'Another sale uses these lots. Edit the sale first.'; return; }
    if (settle(trades,actionFacts(item,store.facts[item.id])).short) { error.textContent = 'A later sale depends on this. Delete that first.'; return; }
    if (!store.edit(item.id, {trades})) { error.textContent = store.editError || 'Activity was not saved. Check device storage and retry.'; return; }
    done({before, trades, label: KINDS[trade.k]});
  }) : null, el('button', {class: 'primary'}, 'Save')));
  function words() {
    const k = form.querySelector('[name=kind]:checked').value;
    lots.element.hidden = k !== 'sell';
    hint.hidden = k !== 'dividend';
    if (form.elements.fill) form.elements.fill.disabled = hint.hidden || !reinvest.checked;
    const currency = form.elements.currency.value;
    const inUnit = currency === 'USD' ? 'US dollars' : currency;
    fees[0].textContent = 'Total fee in ' + inUnit + ' (optional)';
    amount[0].textContent = k === 'dividend' ? 'Total paid to you, in ' + inUnit : `How many ${unit}`;
    each[0].textContent = 'Price for each, in ' + inUnit + (currency === 'USD' ? ' (optional)' : '');
    for (const node of [...each, ...fees]) node.hidden = k === 'dividend';
    date[0].textContent = k === 'buy' && currency === 'USD' ? 'Date (optional)' : 'Date';
  }
  words();
  return form;
}
function ownSection(item, hidden, reveal, redraw) {
  const amount = text => own(text, hidden);
  const q = store.quotes[item.id], box = el('section', {class: 'part'}), held = isHeld(item), s = item.sum;
  if (!item.trades.length) {
    const details = el('details', {}, el('summary', {}, 'Add a purchase'));
    details.append(tradeForm(item, null, redraw));
    box.append(details);
    return box;
  }
  box.append(el('h3', {}, held ? 'Your position' : 'Past activity'));
  const p = held ? position(item, q) : null, t = totals(store.state.items, store.quotes, store.state.cash);
  const colored = (n, text) => { const node = el('span', {class: tone(n)}, text); return node; };
  box.append(el('dl', {class: 'facts'},
    p && fact('Worth now', amount(money(p.value))), p && t.value ? fact('Share of portfolio', hidden === 'all' ? maskedPercent : `${Math.round(p.value / t.value * 100)}%`) : null,
    held ? fact('You have', hidden === 'all' || (hidden && store.state.hideUnits) ? '••••' : count(item.shares, item)) : null, held ? fact('Average cost', item.cost === null ? 'Not given' : amount(price(item.cost))) : null,
    p && p.gain !== null ? fact('Gain so far', colored(p.gain, gainText(p.gain, p.paid, hidden))) : null,
    s.sales ? fact('Realized gain', s.missingSales ? 'Incomplete' : colored(s.realized, amount(change(s.realized)))) : null,
    s.dividends ? fact(item.trades.some(t => t.k === 'dividend') ? 'Dividends' : 'Dividends, before tax', amount(money(s.dividends))) : null));
  const paid = purchaseFacts([item], false, hidden);
  if (paid) box.append(paid);
  const split = looksSplit(q, store.history[item.id]?.points);
  if (s.converted != null) box.append(el('p',{class:'fine'},'Original purchase dates and total basis carried over. Chart prices and estimated dividends start with the latest ticker. Record earlier dividends from statements.'));
  if (s.adjustedFrom != null) box.append(el('p',{class:'notice'},(s.conflicting ? 'Split records differ. Check the date and ratio. ' : '') + 'Statement split applied. Earlier price history, dividend estimates and target checks are paused until market data confirms it.'));
  if (held && split && s.adjustedFrom==null) box.append(el('p', {class: 'notice'}, `This looks like a ${split} split. Your amount will adjust once the daily prices confirm it, usually within two days. Until then the value and gain here are wrong.`));
  for (const [day, ratio] of s.splits) box.append(el('p', {class: 'split-note'}, `Adjusted for the ${splitLabel(ratio)} split on ${dateName(day)}.`));
  if (item.trades.some(t => t.open)) box.append(el('p', {class: 'fine'}, 'Add the date you bought to count splits and dividends from then, and to compare with the S&P 500.'));
  if (s.usesLots) box.append(el('p',{class:s.lotProblem?'notice':'fine'},s.lotProblem
    ? 'Lot records are incomplete. Check split coverage, dates and purchase prices. Cost and gains are unavailable.'
    : 'Recorded lots determine cost and realized gains. Other sales use oldest purchases first (FIFO).'));
  if (hidden) { box.append(button('Show amounts', reveal)); return box; }
  const history = el('details', {}, el('summary', {}, `Buys and sales (${item.trades.length})`)), rows = el('div', {class: 'inside plain'});
  const show = editing => rows.replaceChildren(...item.trades.toReversed().map(trade => trade === editing ? tradeForm(item, trade, redraw)
    : el('button', {type: 'button', class: 'trade', onclick: () => show(trade)}, el('span', {}, el('b', {}, trade.k === 'dividend' ? `Dividend ${money(trade.n)}` : `${trade.open ? 'Owned' : trade.drip ? 'Reinvested' : trade.lots ? 'Sold · selected lots' : KINDS[trade.k]} ${count(trade.n, item)}`),
      el('small', {}, trade.open ? `No purchase date. Entered ${dateName(trade.d)}` : dateName(trade.d), trade.fx ? ' · ' + trade.fx.code : '')), el('span', {}, trade.p === null ? '' : `at ${price(trade.p)}${trade.fee ? ' · fee ' + money(trade.fee) : ''}`))),
    editing === 'new' ? tradeForm(item, null, redraw) : button('Add another', () => show('new')));
  show();
  history.append(rows);
  box.append(history);
  if (item.type==='stock') box.append(actionForm(item,redraw));
  return box;
}

// ---- targets, notes and groups ----
function tidySection(item, redraw) {
  const error = el('p', {class: 'error', role: 'alert'}), said = el('p', {class: 'fine', role: 'status'});
  const groups = [...new Set(store.state.items.map(i => i.group).filter(Boolean))];
  const targets = el('form', {onsubmit: event => {
    event.preventDefault();
    const above = cleanAmount($('above').value), below = cleanAmount($('below').value);
    if (above === undefined || below === undefined) { error.textContent = 'Use plain numbers, such as 150.'; return; }
    if (above && below && below >= above) { error.textContent = 'The lower target must be below the upper target.'; return; }
    const q = store.quotes[item.id];
    if (q && above && above <= q.price) { error.textContent = `It is already above ${price(above)}.`; return; }
    if (q && below && below >= q.price) { error.textContent = `It is already below ${price(below)}.`; return; }
    if (store.find(item.id)?.trail && !confirm('Replace the trailing alert with these fixed targets?')) return;
    if (!store.edit(item.id, {above: above || null, below: below || null, trail:null, trailAt:null, targetAt: Date.now(), hit: null})) {
      said.textContent = 'Targets were not saved.';
      return;
    }
    targets.parentElement.querySelector('summary').textContent = targetLabel(above, below);
    said.textContent = above || below ? 'Saved. The app checks this whenever it is open.' : 'Targets cleared.';
    app.render();
  }}, field('above', 'Tell me when it rises to, in US dollars', {inputmode: 'decimal'}, item.above), field('below', 'Tell me when it falls to, in US dollars', {inputmode: 'decimal'}, item.below), error,
  el('button', {class: 'primary'}, 'Save targets'), said, el('p', {class: 'fine'}, "A web app can't watch prices while it is closed. You'll see the note the next time you open it."));
  const note = field('jot', 'Notes', {rows: 4, placeholder: 'Why you follow it, what would change your mind'}, item.note), group = field('group', 'Group', {list: 'groups', maxlength: 24, placeholder: 'For example, Long term', autocapitalize: 'words'}, item.group);
  // Saved as they are typed, without redrawing the page under the keyboard.
  note[1].addEventListener('input', () => store.edit(item.id, {note: note[1].value}));
  group[1].addEventListener('input', () => store.edit(item.id, {group: group[1].value.trim()}));
  function targetLabel(above, below) {
    const set = [above && `above ${price(above)}`, below && `below ${price(below)}`].filter(Boolean).join(', ');
    return set ? `Price targets: ${set}` : 'Price targets';
  }
  return el('section', {class: 'part'},
    el('details', {}, el('summary', {}, targetLabel(item.above, item.below) + (item.trail ? ' · trailing ' + item.trail + '%' : '')), targets),
    el('details', {open: !!item.note}, el('summary', {}, 'Notes and group'), el('div', {class: 'inside plain'}, note, group, el('datalist', {id: 'groups'}, groups.map(g => el('option', {value: g}))),
      el('label', {class: 'toggle'}, el('span', {}, 'Keep at the top of the watchlist'), el('input', {type: 'checkbox', checked: item.pinned, onchange: e => { store.edit(item.id, {pinned: e.target.checked}); app.render(); }})))));
}

function refreshAlternate(item) {
  if (item.type!=='stock' || !store.state.chartKey) return null;
  const status=el('p',{role:'status',class:'fine'});
  const request=button('Check Twelve Data price',async()=>{
    if (request.disabled) return;
    const key=store.state.chartKey;
    request.disabled=true;
    status.textContent='Checking quote…';
    try {
      const q=await alternateQuote(item.symbol,key);
      if (!status.isConnected || key!==store.state.chartKey) return;
      const saved=store.saveQuote(item.id,q);
      status.textContent='Twelve Data · '+price(q.price)+' · '+when(q.at)+(saved?'':' · Kept the existing quote.');
      if (saved) app.render();
    } catch (e) {
      status.textContent=({limit:'Request limit reached. Try later.',denied:'Your plan does not cover this quote.',key:'Check your Twelve Data key.'})[e.kind] ?? 'Could not verify a USD quote for this symbol.';
    } finally { request.disabled=false; }
  },'quiet');
  return el('div',{},request,status);
}

export function openItem(id, side = 0, back = null) {
  drawCharts();
  const compare = {ids: []}; // comparisons belong to this opening of this stock
  const first = store.find(id), crypto = first.type === 'crypto', about = el('div'), f = store.facts[id];
  const undoArea = el('div'), extras = el('div'), top = el('div'), chart = el('div', {class: 'past'}), mine = el('div'), numbers = el('section', {class: 'part'}), view = el('div');
  let shown = null, trades = null, lastNews, hidden = store.state.hidden;
  function drawChart() {
    const item = store.find(id);
    if (!item || (chart.childNodes.length && !chart.isConnected) || chart.querySelector('[data-busy]')) return;
    chart.replaceChildren(chartFor(item, drawChart, compare));
  }
  function drawNumbers() {
    const item = store.find(id);
    if (item) numbers.replaceChildren(el('h3', {}, 'Key figures'), ...figures(item, store.quotes[id], past(item), drawNumbers).filter(Boolean));
  }
  function draw() {
    const item = store.find(id);
    if (!item || chart.querySelector('[data-busy]') || chart.querySelector('.compare select:focus, .chart-dates input:focus')) return;
    if (!hidden && !extras.childElementCount) extras.append(tidySection(item, draw));
    if (hidden) extras.replaceChildren();
    if (lastNews !== store.news) {
      lastNews = store.news;
      const stories = timeline(headlines(store, 'all', {...item, name: store.nameOf(item)}));
      about.replaceChildren(...(stories ? [stories] : []));
    }
    const q = store.quotes[id], now = JSON.stringify([q, store.history[id]?.points.length, store.history[id]?.points.at(-1), sync.problems[id], backfill.problem, sync.status === 'offline', store.state.hidden, store.facts[id]?.revision, store.news?.fetchedAt, item.cost, totals(store.state.items, store.quotes, store.state.cash).value, item.shares]);
    if (now !== shown) {
      shown = now;
      top.replaceChildren(...(!q ? [el('p', {}, rowNote(item, q) ?? 'This one is not in the free daily prices. The price needs a free Finnhub key, which you can add in Settings.')] : [
        glow(el('p', {class: 'sum small'}, price(q.price)), id, q.price),
        q.prev ? el('p', {class: tone(q.price - q.prev)}, `${change(q.price - q.prev, q.price < 1)} (${percent(q.price - q.prev, q.prev)}) ${crypto ? 'in 24 hours' : 'since the previous close'}`) : '']));
      drawChart();
      drawNumbers();
      refreshOutlook(view, item);
      trades = null;
    }
    // Left alone while someone is typing in it.
    if (trades !== item.trades && !mine.querySelector('details[open] form')) {
      trades = item.trades;
      mine.replaceChildren(ownSection(item, hidden, () => { hidden = false; trades = null; draw(); }, deleted => {
        undoArea.replaceChildren();
        if (deleted) undoArea.append(el('div', {class: 'notice line'}, deleted.label + ' deleted',
          button('Undo', () => {
            if (store.find(id)?.trades !== deleted.trades) {
              undoArea.textContent = 'Activity changed. No entries were overwritten.';
              return;
            }
            if (!store.edit(id, {trades: deleted.before})) return;
            undoArea.replaceChildren();
            mine.replaceChildren();
            app.render();
          }, 'quiet')));
        trades = null;
        mine.replaceChildren();
        draw();
        app.render();
      }));
    }
  }
  draw();
  const order = app.order.includes(id) ? app.order.filter(i => store.find(i)) : store.state.items.map(i => i.id), at = order.indexOf(id);
  const step = order.length > 1 ? by => openItem(order[(at + by + order.length) % order.length], by, back) : null;
  openSheet(first.symbol, [back ? button('Back to activity', back, 'quiet') : null, store.nameOf(first) ? el('p', {class: 'fine'}, store.nameOf(first)) : null, top, chart, undoArea, mine, numbers, refreshAlternate(first),
    f?.about ? el('details', {class: 'about'}, el('summary', {}, `About ${store.nameOf(first) ?? first.symbol}`), el('p', {}, f.about)) : null,
    view,
    about,
    extras,logoEditor(id),
    el('button', {type: 'button', class: 'danger', onclick: () => {
      const undo = removeSymbol(store.find(id));
      if (!undo) return;
      closeSheet();
      app.render();
      toast(`${first.symbol} removed`, 'Undo', () => { undo(); app.render(); });
    }}, `Remove ${first.symbol}`)], {redraw: draw, step, side, itemId: id});
}

// ---- adding ----
// Suggestions while typing. Coins and the most traded US stocks come from lists saved on the device. Other stocks are looked up.
async function suggest(type, text, signal) {
  if (type === 'stock') {
    const near = matchCoins((store.index?.symbols ?? []).map(([symbol, name]) => ({symbol, name})), text);
    if (near.length >= 5 || near[0]?.symbol === text.trim().toUpperCase() || !online()) return near;
    const open = () => searchOpen(text, {signal});
    const search = store.state.key ? searchStocks(text, {key: store.state.key, signal}).catch(open) : open();
    const more = await search.catch(error => { if (near.length) return []; throw error; });
    return [...near, ...more.filter(m => !near.some(n => n.symbol === m.symbol))];
  }
  if (online() && Date.now() - (store.coins?.fetchedAt ?? 0) > 7 * DAY) {
    try { store.saveCoins(await listCoins(signal), Date.now()); } catch (error) { if (!store.coins) throw error; }
  }
  return matchCoins(store.coins?.list ?? [], text);
}
// Names arrive in capitals from some sources.
const tidyName = name => name && name === name.toUpperCase() && name.length > 5 ? name.toLowerCase().replace(/(^|[\s(/-])([a-z])/g, (all, a, b) => a + b.toUpperCase()).replace(/\b(Etf|Us|Usa|Uk|Ai|Ii|Iii|Plc|Adr|Reit|S&p|Spdr|Ishares|Msci)\b/g, w => ({Ishares: 'iShares'})[w] ?? w.toUpperCase()) : name;

export function openAdd() {
  const error = el('p', {class: 'error', role: 'alert'}), found = el('ul', {class: 'found', 'aria-label': 'Matches'}), done = el('p', {class: 'fine', role: 'status'});
  const choice = (value, label, on) => el('label', {class: 'choice'}, el('input', {type: 'radio', name: 'type', value, checked: on, onchange: search}), el('span', {}, label));
  const added = [];
  let matches = [], timer, looking, sure = null; // sure: a symbol that could not be checked goes in on a second tap
  const type = () => form.elements.type.value, bare = () => !form.elements.n.value.trim();
  function search() {
    clearTimeout(timer);
    looking?.abort();
    found.replaceChildren();
    matches = [];
    const text = $('symbol').value.trim(), kind = type(), mine = looking = new AbortController();
    if (!text || text.includes(',')) return;
    timer = setTimeout(async () => {
      const results = await suggest(kind, text, mine.signal).catch(() => []);
      if (looking === mine && !mine.signal.aborted) offer(results);
    }, kind === 'stock' ? 300 : 50);
  }
  function offer(results) {
    matches = results.filter(m => cleanSymbol(type(), m.symbol));
    found.replaceChildren(...matches.slice(0, 6).map(m => {
      const has = store.find(idOf(type(), m.symbol));
      return el('li', {}, el('button', {type: 'button', class: 'pick', onclick: () => {
        $('symbol').value = m.symbol;
        matches = [m];
        found.replaceChildren();
        form.elements.n.focus();
      }}, el('b', {}, m.symbol), el('small', {}, tidyName(m.name))),
      el('button', {type: 'button', class: 'plus', disabled: !!has, 'aria-label': has ? `${m.symbol} is on your list` : `Add ${m.symbol}`, onclick: e => { e.currentTarget.disabled = put(m.symbol, m.name); }}, icon(ICONS.plus)));
    }));
  }
  function put(symbol, name, more = {}) {
    if (!store.add(type(), symbol, {name: tidyName(name), ...more})) {
      error.textContent = 'Could not save this symbol. Check device storage and retry.';
      return false;
    }
    added.push(symbol);
    done.textContent = `Added ${listed(added)}.`;
    app.render();
    wake();
    return true;
  }
  // Finds what a symbol belongs to. Null means it couldn't be checked. {near} means there is no such thing, with what comes close.
  async function check(symbol) {
    const known = matches.find(m => m.symbol === symbol);
    if (known) return known;
    const results = await suggest(type(), symbol, new AbortController().signal).catch(() => null);
    return results?.find(m => m.symbol === symbol) ?? (results && online() ? {near: results} : null);
  }
  let checking = false;
  const form = el('form', {onsubmit: async event => {
    event.preventDefault();
    if (checking) return;
    checking = true;
    try { await submit(); } finally { checking = false; }
  }}, el('fieldset', {class: 'choices'}, el('legend', {}, 'Type'), choice('stock', 'Stock or ETF', true), choice('crypto', 'Crypto')),
  field('symbol', 'Name or symbol', {autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', placeholder: 'Apple, or several: AAPL, MSFT', oninput: search}),
  found, done, currencyFields(null,code => {
    const unit = code==='USD' ? 'US dollars' : code;
    form.querySelector('label[for=p]').textContent = 'Price you paid for each, in '+unit+(code==='USD'?' (optional)':'');
    form.querySelector('label[for=new-fee]').textContent = 'Total fee in '+unit+' (optional)';
    form.querySelector('label[for=d]').textContent = 'Date you bought it'+(code==='USD'?' (optional)':'');
  }), field('n', 'Amount you own (optional)', {name: 'n', inputmode: 'decimal', placeholder: 'Leave blank to only watch it'}), field('p', 'Price you paid for each, in US dollars (optional)', {name: 'p', inputmode: 'decimal'}),
  feeField('new-fee'), field('d', 'Date you bought it (optional)', {name: 'd', type: 'date', max: inDay(today())}), error, el('button', {class: 'primary'}, 'Add'));
  async function submit() {
    clearTimeout(timer);
    looking?.abort();
    const names = $('symbol').value.split(',').map(s => s.trim()).filter(Boolean), kind = type();
    if (names.length > 1) return several(names);
    const symbol = cleanSymbol(kind, names[0]);
    if (!symbol) {
      if (added.length && !names.length) { closeSheet(); return; }
      error.textContent = names.length && matches.length ? 'Pick one of the matches above.' : 'Enter a ticker symbol, such as AAPL or BTC.';
      return;
    }
    const existing = store.find(idOf(kind, symbol));
    if (bare() && (form.elements.p.value.trim() || form.elements.fee.value.trim() || form.elements.d.value)) { error.textContent = 'Enter the amount you bought to save this purchase.'; return; }
    if (existing && bare()) { error.textContent = `${symbol} is already on your list. Enter an amount to add a purchase.`; return; }
    const trade = bare() ? null : readTrade(form, error);
    if (!bare() && !trade) return;
    if (existing) {
      if (existing.trades.length && !confirm(`Record ${count(trade.n, existing)} as an additional purchase of ${symbol}?`)) return;
      if (!store.add(kind, symbol, {shares: trade.n, cost: trade.p, fee: trade.fee, fx:trade.fx, day: trade.open ? null : trade.d})) {
        error.textContent = store.editError || 'Purchase was not saved. Check device storage and retry.';
        return;
      }
      closeSheet();
      app.render();
      return;
    }
    const values = () => JSON.stringify([...new FormData(form)]);
    const submitted = values();
    error.textContent = 'Checking the symbol.';
    const match = await check(symbol);
    if (!form.isConnected || type() !== kind || store.find(idOf(kind, symbol)) || cleanSymbol(kind, $('symbol').value) !== symbol) return;
    if (submitted !== values()) { error.textContent = 'Purchase details changed. Review and tap Add again.'; return; }
    if (match?.near) {
      error.textContent = match.near.length ? `There is no ${kind === 'crypto' ? 'coin' : 'US stock or ETF'} called ${symbol}. Pick one of the matches above.` : `${symbol} wasn't found. Check the spelling, or search by name.`;
      offer(match.near);
      return;
    }
    if (!match && sure !== symbol) { error.textContent = `${symbol} can't be checked right now. Tap Add again to add it anyway.`; sure = symbol; return; }
    if (!put(symbol, match?.name, trade ? {shares: trade.n, cost: trade.p, fee: trade.fee, fx:trade.fx, day: trade.open ? null : trade.d} : {})) return;
    closeSheet();
  }
  async function several(names) {
    const kind = type(), input = $('symbol').value;
    if (names.length > 30) { error.textContent = 'Add up to 30 symbols at a time.'; return; }
    if (!bare() || form.elements.p.value.trim() || form.elements.fee.value.trim() || form.elements.d.value) { error.textContent = 'Purchases can only be added one symbol at a time.'; return; }
    const symbols = [...new Set(names.map(n => cleanSymbol(kind, n)))], missed = [];
    if (symbols.includes(null)) { error.textContent = 'Check the symbols. Use commas between tickers.'; return; }
    error.textContent = 'Checking the symbols.';
    for (const symbol of symbols) {
      if (store.find(idOf(type(), symbol))) continue;
      matches = [];
      const match = await check(symbol);
      if (!form.isConnected || kind !== type() || input !== $('symbol').value) return;
      if (match && !match.near) { if (!put(symbol, match.name)) return; } else missed.push(symbol);
    }
    error.textContent = missed.length ? `${listed(missed)} couldn't be found.` : '';
    $('symbol').value = missed.join(', ');
    if (!missed.length) closeSheet();
  }
  openSheet('Add', form);
}

export function openCash(reveal = false) {
  if (!reveal && store.state.hidden && store.state.cash) {
    openSheet('Cash', button('Show amounts', () => openCash(true), 'primary wide'));
    return;
  }
  const error = el('p', {class: 'error', role: 'alert'});
  openSheet('Cash', el('form', {onsubmit: event => {
    event.preventDefault();
    const cash = cleanAmount($('cash').value);
    if (cash === undefined) { error.textContent = 'Use a plain number, such as 2500.'; return; }
    if (store.state.cashLedger && !confirm('Switch to manual cash and stop adjusting it when you edit trades?')) return;
    if (!store.set({cashLedger: null, cash: cash || null, changed: store.state.changed + 1})) {
      error.textContent = 'Cash was not saved. Check device storage and retry.';
      return;
    }
    closeSheet();
    app.render();
  }}, store.state.cashLedger ? el('p', {class:'fine'}, 'Automatic cash is on. Use Performance, cash & goals for transfers or to change the opening balance. Saving here switches to manual cash.') : null,
  field('cash', 'Cash in your account, in US dollars', {inputmode: 'decimal', placeholder: '0'}, store.state.cash), error, el('button', {class: 'primary'}, 'Save')));
}
Object.assign(app, {openItem, openAdd, openCash});
