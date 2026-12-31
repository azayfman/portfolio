import {strategyButton,strategyBoard} from './strategy-view.js';
import validation from './screen-results.js';
import {leadGroups,filteredThreads, sourceCount, readingOrder, researchList} from './attention.js';
import {journal,historicalReplay} from './outcomes.js';
// One daily file for the entire market. The cache is separate from portfolios
// and the versioned app shell, so upgrading the app keeps the last good scan.
import {app, button, chips, dateName, el, link, news, online, searchBox, soon, store, toast, wake} from './core.js';
import {dailyURL} from './daily.js';
import {closeOf, lastClosed} from './market.js';
import {getJSON} from './providers.js';
import {idOf} from './store.js';
import {sectorMoves, DAY, matches, readScan} from './signals.js';
import {percent, price, rough, tone, when} from './math.js';
import {lineChart, sparkline} from './chart.js';
import {citedPublisher,companyIndex, coverage, phase, wording} from './events.js';
import {lateBulletin, ago, headlines, officialSource} from './news.js';
import {eventBadge, timeline, followButton} from './stories.js';
import {loadRanges} from './history.js';
import {closeSheet, openSheet} from './sheet.js';

const url = dailyURL(location) + 's/_screen.json';
let scan, loading = false, failed = false, cache, checkedCache = false, nextCheck = 0;
export async function refreshScan(force = false) {
  if (loading || (checkedCache && (!online() || (!force && Date.now() < nextCheck)))) return;
  loading = true;
  let cached;
  soon();
  try {
    if (!checkedCache) {
      checkedCache = true;
      try {
        cache = await caches.open('pf-screener-v1');
        const saved = await cache.match(url);
        if (saved) {
          const text=await saved.text();
          const previous = readScan(JSON.parse(text));
          if (previous.at <= lastClosed()) { scan = previous; cached=text; soon(); }
        }
      } catch {} // private browsing or an unreadable cache
    }
    if (!online()) return;
    const raw = await getJSON(url), fresh = readScan(raw);
    if (fresh.at > lastClosed() || (scan && (fresh.at < scan.at || fresh.stocks.length < scan.stocks.length * .8))) throw new Error('Unexpected close');
    failed = false;
    nextCheck = Date.now() + 3_600_000;
    // Keep the validated scan and indexes when a warm fetch is unchanged.
    const text=cache && JSON.stringify(raw);
    if (cached && cached===text) return;
    scan=fresh;
    try { await cache?.put(url, new Response(text)); } catch {}
  } catch {
    failed = true;
    nextCheck = Date.now() + 60_000;
  } finally {
    loading = false;
    soon();
  }
}
addEventListener('online', () => { nextCheck = 0; });

export function scanStatus() {
  const state = !online() ? 'Offline' : loading ? 'Updating' : failed ? 'Refresh failed' : scan?.at < lastClosed() ? 'Delayed' : '';
  const text = scan ? `${dateName(scan.at)} close · ${scan.stocks.length.toLocaleString()} stocks` : 'Daily stock data';
  return {text: state ? `${state} · ${text}` : text, tone: !online() ? 'offline' : loading ? 'updating' : failed || scan?.at < lastClosed() ? 'unreachable' : 'live'};
}

const pct = n => percent(n, 1);
const multiple = r => r.volume.toFixed(2) + '×';
const swing = r => r.swing >= 3 ? 'High' : r.swing >= 1.5 ? 'Moderate' : 'Lower';
const points = (data, prices) => prices.map((p, i) => [data.days[i], p]);
const metric = (name, value) => el('div', {}, el('dt', {}, name), el('dd', {}, value));
const gain = n => el('span', {class: tone(n)}, pct(n));

function screenHistory() {
  const {groups,start,end,windows}=validation;
  return el('details',{id:'score-history',class:'card'},el('summary',{},'How the five checks performed'),
    el('div',{class:'inside stack'},
      el('p',{class:'fine'},start+' to '+end+' · '+windows+' evaluation dates. The score counts price and volume patterns. Higher scores did not consistently outperform SPY in this sample.'),
      groups.map(r=>el('div',{class:'reaction'},
        el('b',{},r.score+'/5 · '+r.count.toLocaleString()+' observations on '+r.dates+' dates'),
        el('p',{},'Mean ',gain(r.mean),' · Difference from SPY ',gain(r.difference)),
        el('p',{class:'fine'},(100*r.beat/r.count).toFixed(1)+'% beat SPY. '+r.missing+' missing. ',
          r.missing ? 'Counting missing trades as total losses gives a '+percent(r.stress,1)+' difference from SPY.' : ''))),
      el('p',{class:'fine'},'Every 21 sessions, rank current-list symbols by trailing 20-session dollar turnover. Test up to 500 above $5 million a day with 200 sessions of history. Buy at the following close and hold 21 sessions. SPY uses the same dates.'),
      el('p',{class:'fine'},'This retrospective sample uses DefeatBeta price data and current ticker coverage. Missing delisted firms, shared trading dates and small groups can distort the result. Excludes dividends, fees and slippage.')));
}

function explainScan() {
  const section = (title, text) => el('div', {}, el('h3', {}, title), el('p', {}, text));
  openSheet('How it works', el('div', {class: 'stack method'},
    section('Daily closes', 'US-listed stocks with sector data and 200 complete sessions aligned with SPY. The scan updates with the daily feed, which can lag by a trading day or more. Live keys only affect individual quotes.'),
    section('Rumors & news', 'The last seven days of available headlines are matched to company names, tags and tickers from your selected sources. Company events require a name or ticker in the headline. Open rumors also require an identifiable topic. The wording can be misleading, and a mention can be incidental. Check the linked sources.'),
    section('Rumor reading order', 'Open reports come first, followed by direct headline matches, first reports under 24 hours old, more distinct reporting groups (up to three), then volume at least 1.5 times normal at a later close. Newer reports break ties. The 1h and 6h filters use the earliest report in current coverage. A repeated headline does not restart the clock. This prioritizes what to read. It does not forecast a rise.'),
    section('Ranking', 'Newest uses publication time. Most outlets counts distinct publishers in the selected category. Several outlets may repeat one report. Different sources and wording groups shared links, similar text and named citations. This cannot prove independent reporting. Neither affects the five price checks. Updates on the same stock can refer to different events.'),
    section('Following reports', 'Open a rumor and choose Follow in News. Saved reports stay on this device. Possible follow-ups appear under News for seven days. Topic and company matches can miss updates or connect different events. Bullish and bearish describe headline wording only.'),
    section('Compare a shortlist', 'Enter multiple tickers separated by commas. Choose My watchlist under All sectors to limit the results to stocks you follow.'),
    section('Five checks', 'Each match counts once. Ties favor higher average dollars traded over 20 sessions. The count describes past price action. It gives no probability of future gains.'),
    el('ul', {}, [
      'Breakout — close above the highest intraday price of the previous 20 sessions.',
      'Volume — a positive day on at least 1.5 times average volume over the previous 20 sessions.',
      'Trend — price above the 20-day average, which is above the 50-day, then the 200-day.',
      'Relative strength — a positive 21-session price return ahead of SPY, excluding dividends.',
      'Momentum — 14-day Wilder RSI between 50 and 70, inclusive.',
    ].map(s => el('li', {}, s))),
    section('Other filters', 'High volume includes down days. The 2× filter requires at least double both the mean and the median volume of the previous 20 sessions. Near highs means within 2% below the prior high. A possible rebound needs RSI below 30 during the previous five sessions, now at least 30, with positive one-day and five-day returns.'),
    section('Annual financials', 'Revenue growth compares fiscal years. Net margin and free cash flow margin divide those annual results by revenue. Only matched USD annual statements ending within 550 days are included. These measures do not affect the price score.'),
    section('Earnings', 'EPS growth compares trailing 12-month earnings per share with a year earlier. It is separate from the score. Missing or dated reports, a nonpositive base, currency differences and splits can prevent a comparison.'),
    section('Risk', 'Daily volatility is the standard deviation of the last 21 daily price changes in percent. Below 1.5% is lower, 1.5% to under 3% is moderate and 3% or more is high. Even a low reading can precede a loss.')));
}

function check(passed, name, detail) {
  return el('li', {}, el('b', {}, name), el('b', {class: passed ? 'up' : 'flat'}, passed ? 'Met' : 'Missed'), el('p', {class: 'fine'}, detail));
}

// Use the last published close strictly before the first rumor, including
// for headlines after hours. No reaction can be measured without a later close.
function reports(data, r) {
  const group = byStock.get(r.symbol);
  if (!group) return null;
  const focus = cardContext(r.symbol)?.thread;
  const ordered = focus ? [focus, ...group.threads.filter(t => t !== focus)] : group.threads;
  const context = ordered.map(thread => {
    const {first, updates, reports, topic} = thread;
    const i = data.days.findLastIndex(day => closeOf(day) < first.at);
    const tagged = first.tags?.includes(r.symbol) || first.t.includes('$' + r.symbol);
    const context=priorities.get(r.symbol)?.find(p=>p.thread===thread);
    const outletCount = sourceCount(reports);
    const groups = leadGroups(reports);
    const all = [...new Set(reports.map(n => n.s))].join(', ');
    const last = thread.followUp;
    const before = last && data.days.findLastIndex(day => closeOf(day) < last.at);
    const after = last && data.days.findIndex(day => closeOf(day) > last.at);
    const reaction = i === data.days.length - 1 ? 'No later close in this scan yet.'
      : i < 0 ? 'No earlier close in this scan.'
      : ['Since ', dateName(data.days[i]), ' close · ', gain(r.close / r.closes[i] - 1), ' vs SPY ', gain(data.spy.at(-1) / data.spy[i] - 1),
        '. First session ', gain(r.closes[i + 1] / r.closes[i] - 1), '. Other events can affect price.'];
    return el('div', {class: 'reaction'},
      el('b', {}, topic ?? 'Unclassified report', ' · ', when(first.at)),
      el('p', {}, link(first.u, first.t)),
      el('p', {}, last ? [eventBadge(phase(last.t)), ' Possible follow-up · ', when(last.at), ' · ', link(last.u, last.t)] : updates.length ? 'Newer rumor after an earlier update. No later response here.' : 'No matching follow-up here.'),
      el('p', {class: 'fine'}, tagged ? 'Ticker match' : 'Name or text match', ' · ', wording(first.t), ' wording · ', officialSource(first) ? 'Agency release' : first.k === 'community' ? 'Community post' : 'Media coverage'),
      el('p', {class: 'fine'}, outletCount, outletCount === 1 ? ' outlet' : ' outlets', ' · ', all, '. ', outletCount > groups.length ? 'Similar or attributed coverage may be syndicated. ' : '', 'Independent verification unknown.'),
      el('details',{},el('summary',{},'Source breakdown · '+groups.length+(groups.length===1?' news group':' news groups')),
        el('p',{class:'fine'},'Grouped by publisher, cited outlet, shared links and similar headlines. Excludes community posts, press wires and reports without a clear lead. Separate groups may still share a source.'),
        groups.map((group,i)=>el('div',{class:'part'},el('b',{},'Group '+(i+1)),
          group.map(n=>el('p',{},link(n.u,n.s+' · '+when(n.at)), citedPublisher(n.t) ? ' · Cites '+citedPublisher(n.t) : ''))))),
      context ? el('p',{class:'fine'},
        context.awaitingClose ? 'Volume is from before this report.' : 'Latest session volume · '+multiple(r)+' the prior average. A volume change can have other causes.') : null,
      el('p', {}, reaction),
      last && before >= 0 ? [
        before > i && i >= 0 ? el('p', {}, 'Before follow-up · ',
          gain(r.closes[before] / r.closes[i] - 1), ' vs SPY ', gain(data.spy[before] / data.spy[i] - 1))
          : el('p', {class:'fine'}, 'No separate pre-update move available.'),
        after > before ? el('p', {}, 'Follow-up session · ',
          gain(r.closes[after] / r.closes[before] - 1), ' vs SPY ', gain(data.spy[after] / data.spy[before] - 1))
          : el('p', {class:'fine'}, 'Waiting for a close after the follow-up.'),
        el('p', {class:'fine'}, 'Uses the closes around the latest possible follow-up. Intraday timing and unrelated price moves are included.')
      ] : null,
      followButton(first, r.symbol, r.name));
  });
  return timeline(group.all, context.length ? context : null);
}

function openResult(data, list, index, side = 0) {
  const r = list[index], c = r.checks, id = idOf('stock', r.symbol);
  const chart = el('div', {class: 'result-chart'}), compare = el('input', {type: 'checkbox', onchange: drawChart});
  function drawChart() {
    if (chart.childNodes.length && !chart.isConnected) return;
    const ranges = new Map((loadRanges(r.symbol, drawChart) ?? []).map(p => [p[0], p]));
    const series = points(data, r.closes).map(p => {
      const bar = ranges.get(p[0]);
      return bar && bar[1] === p[1] ? bar : p;
    });
    chart.replaceChildren(lineChart(series, {haptics: store.state.haptics, label: r.symbol + ' over 21 sessions', format: price, short: rough,
      other: compare.checked && {name: 'SPY', points: points(data, data.spy)}, level: {name: 'Prior high', value: r.high},
      splits: store.facts[id]?.splits}));
  }
  drawChart();
  const actions = el('div', {class: 'stack'}), articles = el('div');
  let last, bookmarks;
  function drawNews() {
    if (data !== scan) {
      articles.hidden = false;
      articles.replaceChildren(el('p', {class: 'notice'}, 'Newer scan available. Reopen this stock for the updated price and ranking.'));
      return;
    }
    if (last === byStock && bookmarks === store.state.saved) return;
    bookmarks = store.state.saved;
    last = byStock;
    const content = reports(data, r);
    articles.hidden = !content;
    articles.replaceChildren(...(content ? [content] : []));
  }
  drawNews();
  function drawActions() {
    actions.replaceChildren(store.find(id)
      ? button('Open stock on watchlist', () => app.openItem(id), 'secondary')
      : button('Add to watchlist', () => {
        if (!store.find(id)) {
          if (!store.add('stock', r.symbol, {name: r.name})) return;
          store.saveQuote(id, {price: r.close, prev: r.closes.at(-2), at: closeOf(data.at), fetchedAt: Date.now(), closing: true});
          app.render();
          wake();
        }
        drawActions();
      }, 'primary'));
  }
  drawActions();
  const warnings = [
    r.swing >= 3 && 'Large daily swings can quickly erase gains.',
    r.rsi > 70 && 'RSI is above 70. Momentum may be stretched.',
    r.reversal && 'A rebound after a sell-off can stall before a trend changes.',
    c.breakout && !c.volume && 'The breakout lacks strong volume confirmation.',
    r.volume >= 1.5 && r.day < 0 && 'Heavy trading accompanied a down day.',
    r.close < r.averages[2] && 'The close is below the 200-day average.',
  ].filter(Boolean);
  const step = list.length > 1 ? by => openResult(data, list, (index + by + list.length) % list.length, by) : null;
  openSheet(r.symbol, el('div', {class: 'stack scan-detail'},
    el('div', {}, el('b', {}, r.name), el('p', {class: 'fine'}, `${r.sector} · ${dateName(data.at)} close`)),
    el('div', {class: 'line'}, el('b', {class: 'sum small'}, price(r.close)), el('span', {}, gain(r.day), ' day')),
    chart, el('label', {class: 'toggle compare'}, 'Compare with S&P 500', compare),
    strategyButton({symbol:r.symbol,type:'stock'},()=>openResult(data,list,index)), actions, articles,
    el('div', {class: warnings.length ? 'notice' : 'answer'},
      el('b', {}, `${swing(r)} volatility · ${r.swing.toFixed(2)}% daily`),
      el('p', {}, warnings.join(' ') || 'Past price stability can change. A strong score still carries downside risk.')),
    el('h3', {}, `${r.score} of 5 checks met`),
    el('ul', {class: 'checks'},
      check(c.breakout, 'Breakout', `Prior 20-session high ${price(r.high)}. Including the latest session, the 20-session high is ${price(r.level)}.`),
      check(c.volume, 'Up on high volume', `${multiple(r)} the previous 20-session average. Needs a gain on at least 1.5× volume.`),
      check(c.trend, 'Uptrend', `20 days ${price(r.averages[0])} · 50 days ${price(r.averages[1])} · 200 days ${price(r.averages[2])}. Each needs to sit below the preceding value, starting with the close.`),
      check(c.leading, 'Positive and ahead of SPY', `${pct(r.month)} vs ${pct(data.benchmark)} over 21 sessions.`),
      check(c.momentum, 'RSI between 50 and 70', `14-day RSI ${r.rsi.toFixed(1)}. Lowest in the prior five sessions ${r.lowRsi.toFixed(1)}.`)),
    el('h3', {}, 'Beyond the score'),
    el('dl', {class: 'facts'}, metric('5-session return', gain(r.week)), metric('21-session drawdown', gain(r.drawdown)),
      metric('21-session lead over SPY', (r.excess * 100).toFixed(2) + ' pp'), metric('Average daily turnover', rough(r.turnover)),
      metric('Volume vs 20-session median',Number.isFinite(r.medianVolumeRatio)?r.medianVolumeRatio.toFixed(2)+'×':'Unavailable'),
      metric('EPS growth, year over year', r.eps ? gain(r.growth / 100) : 'Unavailable'),
      r.fiscal ? [metric('Annual revenue growth',r.revenueGrowth===null ? 'Unavailable' : gain(r.revenueGrowth)),
        metric('Net margin',r.netMargin===null ? 'Unavailable' : gain(r.netMargin)),
        metric('Free cash flow margin',r.cashMargin===null ? 'Unavailable' : gain(r.cashMargin)),
        metric('Fiscal year ended',dateName(r.fiscal))] : null,
      metric('Possible rebound', r.reversal ? 'Yes' : 'No')),
    el('p', {class: 'fine'}, r.eps ? `Trailing earnings per share through ${dateName(r.eps[0] * DAY)}. ` : '', 'The checks describe historical data and cannot predict returns.')),
  {step, side, redraw: drawNews});
}

const filters = [
  ['', 'All signals'], ['breakout', 'Breakouts'], ['near', 'Near highs'], ['unusual', 'High volume'], ['surge','2× average and median volume'],
  ['volume', 'Up on volume'], ['reversal', 'Rebounds'], ['trend', 'Uptrends'],
  ['leading', 'Ahead of SPY'], ['momentum', 'RSI 50–70'], ['growth', 'EPS up 10%+'], ['revenueGrowth','Revenue up 10%+'], ['positiveCash','Positive income & free cash flow'],
];
const sorts = [['score', 'Most checks'], ['month', '21-day gain'], ['week', '5-day gain'], ['turnover', 'Dollar volume'], ['drawdown', 'Smallest drawdown'], ['day', 'Day gain'], ['volume', 'Volume ratio'], ['growth', 'EPS growth'], ['revenueGrowth','Revenue growth'], ['netMargin','Net margin'], ['cashMargin','Free cash flow margin'], ['swing', 'Lowest volatility']];
const option = ([value, name]) => el('option', {value}, name);
const select = (label, options) => el('select', {'aria-label': label, onchange: resetPage}, options.map(option));
const query = searchBox('Search names or tickers, e.g. V, DIS', resetPage);
const signal = select('Signal', filters), group = select('Sector or watchlist', []), order = select('Rank by', sorts);
const filtersBox = el('div', {class: 'scan-filters'}, signal, group);
const minimum = select('Minimum checks met', [['', 'Any score'], ...[1, 2, 3, 4, 5].map(i => [i, i + '+ checks'])]);
const riskFilter = select('Volatility', [['', 'Any volatility'], ['low', 'Lower'], ['moderate', 'Moderate'], ['high', 'High']]);
const liquidity = select('Average daily dollar turnover', [['', 'Any turnover'], ['1000000', '$1M+ traded'], ['10000000', '$10M+ traded'], ['100000000', '$100M+ traded']]);
const eventFilter = select('Event coverage', [['', 'Any coverage'], ['multi', 'Multiple rumor outlets'], ['distinct', 'Different sources and wording'],
  ['hour','Open · first reported in 1h'], ['sixHours','Open · first reported in 6h'],
  ['priority', 'Fresh, open & multiple reports'], ['beforeClose','No close since first report'], ['volumeNews','Open with unusual volume'], ['named','Named in rumor headline'], ['pending', 'Rumor without update'],
  ['updated', 'Rumor with follow-up'], ['fresh', 'New rumor in 24h without update'], ['responded', 'Announcement after rumor'], ['denial', 'Denials'], ['ended', 'Talks off'], ['announcement', 'Announcements'],
  ['day', 'Reported in 24h'], ['Bullish', 'Bullish wording'], ['Bearish', 'Bearish wording']]);
const priceBox = label => el('input', {type: 'number', min: 0, step: 'any', placeholder: label, 'aria-label': label, oninput: resetPage});
const min = priceBox('Min price ($)'), max = priceBox('Max price ($)');
const additional = [minimum, riskFilter, liquidity, eventFilter, min, max];
const presets = el('div', {class: 'stack'});
const screenName = el('input', {placeholder: 'Name this screen', 'aria-label': 'Screen name', maxlength: 35});
const fields = [query.firstChild, signal, group, order, ...additional];
const savedScreens = () => Array.isArray(store.state.screens) ? store.state.screens.filter(s =>
  typeof s?.name === 'string' && ['stocks', 'rumors', 'all'].includes(s.mode) &&
  Array.isArray(s.values) && s.values.length === fields.length && s.values.every(v => typeof v === 'string')) : [];
function drawPresets() {
  const save = () => {
    const name = screenName.value.trim(), existing = savedScreens();
    if (!name) { screenName.focus(); return; }
    if (existing.some(s => s.name === name) && !confirm('Replace the saved screen “' + name + '”?')) return;
    const screens = existing.filter(s => s.name !== name);
    if (screens.length >= 20) { toast('Remove a saved screen to make space.'); return; }
    if (!store.set({screens: [...screens, {name, mode, values: fields.map(f => f.value)}]})) return;
    screenName.value = '';
    drawPresets();
  };
  presets.replaceChildren(screenName, button('Save screen', save), ...savedScreens().map(s =>
    el('div', {class: 'line'}, button(s.name, () => {
      chooseMode(s.mode);
      fields.forEach((field, i) => { field.value = s.values[i]; });
      resetPage();
    }), button('Remove', () => {
      if (!confirm('Remove saved screen “' + s.name + '”?')) return;
      store.set({screens: savedScreens().filter(x => x.name !== s.name)});
      drawPresets();
    }, 'quiet', {'aria-label': 'Remove ' + s.name}))));
}
const advanced = el('details', {class: 'card slim', id: 'scan-more', ontoggle: e => { if (e.target.open) drawPresets(); }},
  el('summary', {}, 'More filters & saved screens'),
  el('div', {class: 'stack'}, el('div', {class: 'scan-filters'}, ...additional), presets));
function matchingStories(group,choice) {
  const list=inMode(group);
  if (choice==='day') return list.filter(n=>n.at>Date.now()-DAY);
  return list.filter(n=>phase(n.t)===choice || wording(n.t)===choice);
}
function compareResults(list) {
  const data = scan;
  const rows = list.slice(0, 8);
  openSheet('Compare stocks', el('div', {class: 'stack'},
    el('p', {class: 'fine'}, 'First ' + rows.length + ' matches · ' + dateName(data.at) + ' close. Search comma-separated symbols to make your own shortlist.'),
    rows.map((r, i) => el('section', {class: 'card'},
      button(r.symbol + ' · ' + r.name, () => openResult(data, rows, i), 'quiet'),
      el('dl', {class: 'facts'}, metric('Price', price(r.close)), metric('Checks', r.score + '/5'),
        metric('5 sessions', gain(r.week)), metric('21 sessions', gain(r.month)),
        metric('Volatility', r.swing.toFixed(2) + '%'), metric('Drawdown', gain(r.drawdown)),
        metric('Volume', multiple(r)), metric('EPS growth', r.growth === null ? 'Unavailable' : gain(r.growth / 100)))))));
}

const pageSize = 25;
let priorities = new Map(), selectedThreads=null, selectedStories=null;
const leading=symbol=>selectedThreads?.get(symbol) ?? priorities.get(symbol)?.[0];
let mode = 'stocks', byStock = new Map(), indexNews, lastNews, lastOutlets, lastFree, lastItems, minute;
const newsSorts = [['newest', 'Newest'], ['sources', 'Most outlets']];
function chooseMode(value) {
  const prior = order.value;
  mode = value;
  const ranked=mode==='rumors' ? [['attention','Open reports first']] : [];
  order.replaceChildren(...(mode === 'stocks' ? sorts : [...ranked,...newsSorts, ...sorts]).map(option));
  if (prior !== 'score' && [...order.options].some(o => o.value === prior)) order.value = prior;
}
const inMode = group => mode === 'rumors' ? group.rumors : group.all;
const cardContext = symbol => selectedThreads || (!selectedStories && mode==='rumors' && order.value==='attention') ? leading(symbol) : null;
function about(r) {
  const group = byStock.get(r.symbol);
  if (!group || (!selectedStories && mode === 'stocks' && !group.rumors.length)) return null;
  const context=cardContext(r.symbol);
  const list = selectedStories?.get(r.symbol) ?? context?.thread.reports ?? (mode === 'stocks' ? group.rumors : inMode(group)), n = list[0], count = sourceCount(list);
  const update = group.threads.find(t => t.reports.includes(n))?.followUp;
  const later = (mode !== 'all' || context) && update?.at > n.at;
  return el('span', {class: 'scan-news'},
    el('span', {class: 'byline'}, eventBadge(phase(n.t)), n.s, ' · ', ago(n.at), count > 1 ? ` · ${count} outlets` : null),
    el('span', {class: 'headline'}, n.t),
    context ? el('span',{class:'byline'},context.open ? context.fresh ? 'New · No update found here' : 'No update found here' : context.status==='caution' ? context.thread.topic ? 'Check for a denial or nonresponse' : 'Topic unclear' : 'Follow-up found',
      context.named?'':' · Tag only', ' · ',context.groups>1 ? context.groups+' news groups' : context.groups ? 'One news group' : 'No qualifying news group',
      context.awaitingClose ? ' · No later close' : context.unusual ? ' · High volume' : '') : null,
    later ? el('span', {class: 'follow-up'}, eventBadge(phase(update.t)), 'Possible follow-up · ', update.t) : null);
}
function feedStatus() {
  if (!store.news?.made) return online() ? news.failed ? 'Headlines unavailable. Tap the status above to retry.' : 'Loading headlines…' : 'No offline headlines saved.';
  return `${!online() ? 'Offline · ' : news.failed ? 'Refresh failed · ' : ''}Gathered ${when(store.news.made)} · Up to 7 days of coverage. ` +
    (lateBulletin(store.news.made) ? 'Public feed delayed by at least 90 minutes. New reports, confirmations or denials may be missing. ' : '') +
    (news.personalFailed ? 'Some company news could not refresh. ' : '') +
    (store.news.failedFeeds ? store.news.failedFeeds + ' feeds unavailable. ' + (store.news.failures?.length?'Affected sources include '+store.news.failures.join(', ')+'. ':'') : '') +
    (mode === 'rumors' ? 'Unverified mentions. Check each timeline for updates.' : 'Headlines can be delayed. Verify details at the source.');
}

export function readScanLink() {
  if (location.hash === '#screener-rumors') { chooseMode('rumors'); return true; }
  const link = location.hash.match(/^#screener(?:=([a-z.,]{1,200}))?$/i);
  if (!link) return false;
  query.firstChild.value = link[1]?.toUpperCase() ?? '';
  return true;
}
let limit = pageSize, lastData, view, previous;

function resetPage() { limit = pageSize; app.render(); }
function clear() {
  query.firstChild.value = signal.value = group.value = '';
  chooseMode('stocks');
  order.value = 'score';
  for (const field of additional) field.value = '';
  resetPage();
}

function row(data, list, index, watched) {
  const r = list[index];
  const label = r.reversal ? 'Possible rebound' : r.checks.breakout ? 'Breakout' : r.volume >= 1.5 ? 'High volume'
    : r.checks.trend ? 'Uptrend' : r.checks.leading ? 'Ahead of SPY' : r.rsi > 70 ? 'RSI above 70' : 'RSI ' + r.rsi.toFixed(1);
  const metric = {revenueGrowth:'Revenue', netMargin:'Net margin', cashMargin:'FCF margin'};
  const field = Object.hasOwn(metric, order.value) ? order.value : signal.value === 'revenueGrowth' ? signal.value : signal.value === 'positiveCash' ? 'cashMargin' : null;
  const note = field ? (r[field] === null ? 'Unavailable' : metric[field]+' '+pct(r[field]))
    : order.value === 'growth' || signal.value === 'growth' ? (r.eps ? 'EPS ' + pct(r.growth / 100) : 'No EPS data')
    : order.value === 'volume' || signal.value === 'unusual' ? multiple(r) + ' volume'
    : order.value === 'swing' ? r.swing.toFixed(2) + '% volatility' : label;
  const move = order.value === 'day' ? r.day : order.value === 'week' ? r.week : r.month;
  return el('li', {}, button([
    el('span', {class: 'who'}, el('b', {}, r.symbol, watched ? el('span', {class: 'watch-mark', role: 'img', 'aria-label': 'On watchlist'}, ' ✓') : null), el('small', {}, r.name)),
    sparkline(points(data, r.closes)),
    el('span', {class: 'figures'}, el('b', {}, price(r.close)), el('small', {class: tone(move)}, pct(move))),
    el('span', {class: 'scan-foot'},
      el('span', {class: 'score'}, el('span', {'aria-hidden': 'true'}, Array.from({length: 5}, (_, i) => el('i', {class: i < r.score ? 'met' : null}))), `${r.score}/5`),
      el('span', {}, note), r.swing >= 3 ? el('b', {class: 'caution'}, 'High volatility') : null),
    about(r),
  ], () => openResult(data, list, index), 'scan-row'));
}

function marketMap(data) {
  const box = el('div',{class:'stack'});
  let period = 'day';
  function draw(next) {
    period = next;
    const tiles = sectorMoves(data.stocks,period).map(({sector,move,count,up})=>{
      const tile = button([el('b',{},sector),el('strong',{},pct(move)),el('small',{},up+' of '+count+' up')],()=>{
        clear();
        group.value = sector;
        order.value = period;
        resetPage();
        closeSheet();
      },'heat-cell '+tone(move));
      tile.style.setProperty('--intensity',Math.min(30,5+Math.abs(move)*(period==='day'?800:200))+'%');
      return tile;
    });
    box.replaceChildren(chips('Market map period',[['day','1 day'],['week','5 days'],['month','21 days']],period,draw),
      el('p',{class:'fine'},'Equal-weight price moves across the full scan through '+dateName(data.at)+'. Choose a sector to replace your filters and see its stocks.'),
      el('div',{class:'heat-grid sector-map'},tiles));
  }
  draw(period);
  openSheet('Sector heatmap',box);
}

function summary(data, scope) {
  const shortcut = (id, label, test) => button([
    el('b', {}, scope.filter(test).length.toLocaleString()), el('small', {}, label),
  ], () => { signal.value = signal.value === id ? '' : id; resetPage(); }, 'shortcut', {'aria-pressed': String(signal.value === id)});
  return el('section', {class: 'card scan-summary'},
    el('div', {class: 'line'}, el('span', {class: 'label'}, 'SPY · 21 sessions ', gain(data.benchmark)), button('How it works', explainScan, 'quiet')),
    el('div', {class: 'scan-stats'},
      shortcut('breakout', 'Breakouts', r => r.checks.breakout),
      shortcut('unusual', 'High volume', r => r.volume >= 1.5),
      shortcut('reversal', 'Rebounds', r => r.reversal)),
    button('Sector heatmap',()=>marketMap(data),'quiet wide'));
}

function missingSymbols(text, stocks) {
  const symbols = new Set(stocks.map(r => r.symbol));
  const missing = text.toUpperCase().split(',').map(s => s.trim().replace(/^\$/, '')).filter(s => s && !symbols.has(s));
  return missing.length ? el('p', {class: 'fine'}, `Outside this scan — ${missing.join(', ')}`) : null;
}

export function screenerView() {
  app.order = [];
  refreshScan();
  if (!scan) return [button("Strategy ratings",()=>strategyBoard(),"secondary wide"),el('section', {class: 'empty'},
    el('h2', {}, loading ? 'Loading the daily scan…' : online() ? 'Scan unavailable' : 'No saved scan yet'),
    el('p', {}, loading ? 'Checking the latest market close.' : online() ? 'The daily market file could not be loaded.' : 'Open Screener online once to save the results for offline use.'),
    online() && !loading ? button('Try again', () => refreshScan(true)) : null), ...(mode==='rumors' ? [journal(),historicalReplay()] : [])];
  // Keep filters, keyboard focus and results stable as unrelated watchlist quotes arrive.
  if (scan !== lastData) {
    const before = group.value;
    const sectors = [...new Set(scan.stocks.map(r => r.sector))].sort();
    group.replaceChildren(...[['', 'All sectors'], ['mine', 'My watchlist'], ...sectors.map(s => [s, s])].map(option));
    group.value = before === 'mine' || sectors.includes(before) ? before : '';
    previous = null;
    lastData = scan;
    indexNews = companyIndex(scan.stocks);
    lastNews = null;
  }
  const clock = Math.floor(Date.now() / 60_000);
  if (store.news !== lastNews || store.state.outlets !== lastOutlets || lastFree !== store.state.free || lastItems !== store.state.items || minute !== clock) {
    byStock = coverage(indexNews, headlines(store, 'all', null, {sources: true, free: store.state.free}));
    priorities=researchList(scan.stocks,byStock,closeOf(scan.at),Date.now(),indexNews);
    lastNews = store.news;
    lastOutlets = store.state.outlets;
    lastFree = store.state.free;
    lastItems = store.state.items;
    minute = clock;
    previous = null;
  }
  const watched = new Set(store.state.items.filter(i => i.type === 'stock').map(i => i.symbol));
  const mine = group.value === 'mine';
  const options = {query: query.firstChild.value, signal: signal.value, sector: mine ? '' : group.value, sort: order.value, watched: mine ? watched : null,
    minScore: +minimum.value, risk: riskFilter.value, liquidity: +liquidity.value,
    priceMin: +min.value, priceMax: max.value === '' ? Infinity : +max.value, coverage: eventFilter.value};
  const state = JSON.stringify([options, news.personalFailed, mine, [...watched], limit, failed, mode, online(), news.failed]);
  if (previous === state) return view;
  previous = state;
  selectedThreads=filteredThreads(priorities,options.coverage,options.sort,mode==='rumors');
  selectedStories=null;
  if (options.coverage && !selectedThreads) {
    selectedStories=new Map();
    for (const [symbol,group] of byStock) {
      const hits=matchingStories(group,options.coverage);
      if (hits.length) selectedStories.set(symbol,hits);
    }
  }
  const selection=selectedThreads ?? selectedStories;
  const universe=selection?scan.stocks.filter(r=>selection.has(r.symbol)):scan.stocks;
  let list = matches(universe, options);
  const covered = list.filter(r => byStock.has(r.symbol));
  const rumors = covered.filter(r => byStock.get(r.symbol).rumors.length);
  if (mode !== 'stocks') {
    list = mode === 'rumors' ? rumors : covered;
    const stories = r => selectedStories?.get(r.symbol) ?? selectedThreads?.get(r.symbol)?.thread.reports ?? inMode(byStock.get(r.symbol));
    if (options.sort === 'attention') list.sort((a,b)=>readingOrder(leading(a.symbol),leading(b.symbol)));
    if (options.sort === 'newest' || options.sort === 'sources') {
      const sources=options.sort==='sources' ? new Map(list.map(r=>[r,sourceCount(stories(r))])) : null;
      list.sort((a,b)=>(sources && sources.get(b)-sources.get(a)) || stories(b)[0].at-stories(a)[0].at);
    }
  }
  const active = additional.some(field => field.value) || options.query || options.signal || group.value || order.value !== 'score';
  view = [chips('Screen', [['stocks', 'All stocks'], ['rumors', `Rumors ${rumors.length}`], ['all', `News ${covered.length}`]], mode, value => { chooseMode(value); resetPage(); }),
    mode === 'stocks' ? summary(scan, options.signal ? matches(universe, {...options, signal: ''}) : list) : el('p', {class: (lateBulletin(store.news?.made)?'notice':'fine')+' feed-status'}, feedStatus()),
    failed ? el('p', {class: 'notice'}, 'Refresh failed. Showing the last saved scan.') : null,
    mode==='stocks' ? button('Strategy ratings',()=>strategyBoard(),'secondary wide') : null,
    mode==='stocks' ? screenHistory() : null,
    ...(mode === 'rumors' ? [journal(),historicalReplay()] : []),
    query, filtersBox, advanced,
    options.signal==='surge' && !scan.stocks.some(r=>Number.isFinite(r.medianVolumeRatio)) ? el('p',{class:'notice'},'Median volume unavailable in this scan. Check after the next market update.') : null,
    options.priceMin > options.priceMax ? el('p', {class: 'notice'}, 'Minimum price is above maximum price.') : null,
    list.length > 1 ? button('Compare top ' + Math.min(8, list.length), () => compareResults(list)) : null,
    order.value === 'growth' || signal.value === 'growth' ? el('p', {class: 'fine'}, 'EPS available for ' + scan.stocks.filter(s => s.eps).length + ' of ' + scan.stocks.length + ' stocks in this scan.') : null,
    el('div', {class: 'line scan-order'}, el('span', {class: 'fine', role: 'status'}, `${list.length.toLocaleString()} ${list.length === 1 ? 'stock' : 'stocks'}`),
      active ? button('Reset', clear, 'quiet') : null, order),
    options.query.includes(',') ? missingSymbols(options.query, scan.stocks) : null,
    list.length ? el('ul', {class: 'list scan-list'},
      el('li', {class: 'scan-head'}, el('span', {}, 'Stock · checks met'), el('span', {}, order.value === 'day' ? 'Close · 1 day' : order.value === 'week' ? 'Close · 5 days' : 'Close · 21 days')),
      list.slice(0, limit).map((r, i) => row(scan, list, i, watched.has(r.symbol))))
      : el('p', {class: 'fine'}, mode !== 'stocks' ? 'No matching headlines. Try another filter or check News for coverage beyond this stock universe.' : mine ? 'No watched stocks match. The scan needs 200 trading sessions and excludes ETFs and crypto.' : 'No matching stocks. Try another symbol or reset the filters.'),
    list.length > limit ? button('Show more', () => { limit += pageSize; app.render(); }) : null,
    el('p', {class: 'fine'}, 'Daily prices may be delayed. Matches describe past market activity. They do not predict a rise.')];
  return view;
}
