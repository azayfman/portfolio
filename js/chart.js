// Price charts. Points are [time, value], oldest first. Daily ones are at midnight UTC of their day.
import {splitLabel} from './trades.js';
import {aggregate, validBar, hasVolume, weightedPrices} from './bars.js';
import {alongside, percent, price, tone} from './math.js';
import {draw} from './motion.js';
import {indicators,pointIndex,pointStart} from './chart-tools.js';

const SVG = 'http://www.w3.org/2000/svg', W = 300, H = 120, PAD = 6, DAY = 86_400_000;
const svg = (tag, props) => { const n = document.createElementNS(SVG, tag); for (const [k, v] of Object.entries(props)) n.setAttribute(k, v); return n; };
const html = (tag, cls, text = '') => { const n = document.createElement(tag); n.className = cls; n.textContent = text; return n; };
const dateLabel = year => new Intl.DateTimeFormat([], {month:'short', day:'numeric', ...(year && {year:'numeric'}), timeZone:'UTC'}).format;
const fullDay=dateLabel(true), shortDay=dateLabel(false);
const day = (ms,year=false) => year ? fullDay(ms) : shortDay(ms);
const clock = new Intl.DateTimeFormat([], {hour:'numeric', minute:'2-digit'}).format;

export const RANGES = {'1W': 7, '1M': 31, '3M': 92, '6M': 183, YTD: 0, '1Y': 366, '5Y': 1827, All: Infinity};
export function inRange(points, range) {
  if (range === 'YTD') {
    // Include the last close before January, so the first trading day's move counts.
    const start = Date.UTC(new Date(points.at(-1)[0]).getUTCFullYear(), 0, 1);
    const i = pointStart(points,start);
    if (!i || start - points[i - 1][0] <= 7 * DAY) return points.slice(Math.max(0, i - 1));
    // A closed position can sit unchanged for years before the next purchase.
    return [[start - DAY, points[i - 1][1]], ...points.slice(i)];
  }
  const from = points.at(-1)[0] - (RANGES[range] ?? 366) * DAY;
  return points.slice(pointStart(points,from));
}

function plot(points, w, h, pad, more = [], log = false) {
  const transform = log ? Math.log : v => v;
  const values = [...points.map(p => p[1]), ...more].map(transform), low = Math.min(...values), high = Math.max(...values), t0 = points[0][0], span = points.at(-1)[0] - t0 || 1;
  const x = p => (p[0] - t0) / span * w, y = p => high === low ? h / 2 : pad + (high - transform(p[1])) / (high - low) * (h - 2 * pad);
  const inverse = (px,py) => {
    const v=high-(py-pad)*(high-low)/(h-2*pad);
    return [t0+px*span/w,log?Math.exp(v):v];
  };
  return {x, y, inverse, line: list => list.map((p, i) => `${i ? 'L' : 'M'}${x(p).toFixed(2)} ${y(p).toFixed(2)}`).join('')};
}

// Each SVG owns its gradient. Resolving fragment IDs against another
// chart would pick up that chart's direction and disappear when it closes.
let nextId = 0;
function shade(picture, line, w, h) {
  const id = 'shade-' + ++nextId, g = svg('linearGradient', {id, x1: 0, y1: 0, x2: 0, y2: 1});
  for (const [offset, opacity] of [[0, .2], [1, 0]]) g.append(svg('stop', {offset, 'stop-color': 'currentColor', 'stop-opacity': opacity}));
  picture.append(g, svg('path', {class: 'shade', fill: `url(#${id})`, d: `${line}L${w} ${h}H0Z`}));
}

export function sparkline(points) {
  const s = svg('svg', {class: 'spark', viewBox: '0 0 84 32', preserveAspectRatio: 'none', 'aria-hidden': 'true'});
  s.dataset.move = tone(points.at(-1)[1] - points[0][1]);
  if (points.length < 2) return s;
  const shape = plot(points, 84, 32, 3), line = shape.line(points);
  shade(s, line, 84, 32);
  s.append(svg('path', {d: line}));
  return s;
}

// The view survives a quote redraw. It stores distances from the latest
// sample so a chart following the right edge still follows new prices.
const views = new Map();
export function lineChart(points, options) {
  const {label, history = points, range = '', hours, portfolio} = options;
  const key = (options.saveInk?'saved:':'') + label + (hours ? '1D' : ''), total = history.length;
  let state = views.get(key);
  if (!state || state.range !== range) {
    state = {...state, range, size: null, offset: 0, type: state?.type ?? 'line', marks: state?.marks ?? false};
    views.set(key, state);
    if (views.size > 32) views.delete(views.keys().next().value);
  }
  if (options.saveInk) state.strokes=[...(options.ink ?? [])];
  const save=()=>options.saveInk?.([...(state.strokes ?? [])]);
  const root = html('div', 'viewer'), stage = html('div', 'stage'), tools = html('div', 'plot-tools');
  const modes = html('div', 'plot-modes'), zoom = html('div', 'zoom');
  const control = (text, name, action) => {
    const button = html('button', '', text);
    button.type = 'button';
    button.title = name;
    button.setAttribute('aria-label', name);
    button.addEventListener('click', action);
    return button;
  };
  let completeBars = 0;
  const hasBars = !portfolio && history.some(p=>validBar(p) && ++completeBars===2);
  const types = hasBars ? [['line', 'Line'], ['bars', 'Bars'], ['candles', 'Candles']] : [['line', 'Line'], ['changes', 'Changes']];
  for (const [id, name] of types) {
    const b = control(name, name, () => { state.type = id; paint(); });
    b.dataset.type = id;
    modes.append(b);
  }
  const trades = (options.trades ?? []).filter(t => !t.open && (t.k === 'buy' || t.k === 'sell'));
  const markers = control('Trades', 'Show trade dates', () => { state.marks = !state.marks; paint(); });
  if (trades.length) modes.append(markers);
  const size = () => Math.min(total, state.size ?? points.length);
  const clamp = (n, max) => Math.max(0, Math.min(max, Math.round(n)));
  const move = offset => {
    state.offset = clamp(offset, total - size());
    paint();
  };
  const resize = (width, anchor = 1, oldSize = size(), offset = state.offset) => {
    state.size = Math.max(2, clamp(width, total));
    move(offset + (oldSize - size()) * (1 - anchor));
  };
  const out = control('−', 'Zoom out', () => resize(Math.ceil(size() * 1.6)));
  const fit = control('Fit', 'Reset chart zoom', () => { state.size = null; move(0); });
  const into = control('+', 'Zoom in', () => resize(Math.floor(size() / 1.6)));
  zoom.append(out, fit, into);
  tools.append(modes, zoom);
  const pan = html('input', 'pan');
  pan.type = 'range';
  pan.min = 0;
  pan.setAttribute('aria-label', 'Pan chart');
  pan.addEventListener('input', () => move(total - size() - Number(pan.value)));
  const caption = html('div', 'chart-caption');
  const events = html('div', 'chart-events');
  const analysis = html('div', 'chart-indicators plot-tools');
  const selectors = [];
  const choice = (key, label, name) => {
    const b = control(label, name, () => {
      state[key] = !state[key];
      if (state[key] && key === 'rsi') state.macd = false;
      if (state[key] && key === 'macd') state.rsi = false;
      paint();
    });
    selectors.push([key, b]);
    analysis.append(b);
  };
  if (!options.cumulative && !options.invested) choice('relative', '% axis', 'Percentage axis');
  if (!portfolio) {
    if (history.some(hasVolume)) {
      choice('volume', 'Vol', 'Trading volume');
      choice('vwap', 'VWAP', 'Volume-weighted average price');
    }
    if (options.events?.length) choice('events', 'Events', 'Earnings, dividends, filings and reported events');
    choice('averages', 'MA', 'Moving averages (20 and 50)');
    choice('bands', 'Bands', 'Bollinger Bands (20, 2)');
    choice('log', 'Log', 'Logarithmic price scale');
    choice('rsi', 'RSI', 'RSI (14)');
    choice('macd', 'MACD', 'MACD (12, 26, 9)');
  }
  const undo=control('Undo','Undo last drawing',()=>{state.strokes?.pop();save();paint();});
  const refreshDrawing=(changed=false)=>{if(changed) save();undo.hidden=!state.strokes?.length || root.dataset.type!=='line';};
  if (!portfolio) {
    choice('drawing','Draw','Draw on price chart');
    analysis.append(undo);
  }
  let studies;
  const title = html('div', 'line');
  title.append(html('p', 'label', label));
  title.hidden = true;
  const expand = control('Expand', 'Expand chart', () => fullscreen(!root.classList.contains('expanded')));
  function fullscreen(open) {
    root.classList.toggle('expanded', open);
    title.hidden = !open;
    expand.textContent = open ? 'Done' : 'Expand';
    expand.setAttribute('aria-label', expand.title = open ? 'Exit expanded chart' : 'Expand chart');
    if (open) {
      title.append(expand);
      expand.className = 'quiet';
      root.dataset.busy = '';
      if (root.showPopover) { root.popover = 'manual'; root.showPopover(); }
      root.scrollTop = 0;
    } else {
      analysis.append(expand);
      expand.className = '';
      if (root.hidePopover) { root.hidePopover(); root.removeAttribute('popover'); }
      delete root.dataset.busy;
      options.onIdle?.();
    }
    expand.focus({preventScroll: true});
  }
  root.addEventListener('keydown', e => {
    if (!root.classList.contains('expanded')) return;
    if (e.key === 'Tab') {
      const elements = [...root.querySelectorAll('button:not(:disabled), input, [tabindex="0"]')].filter(el => el.getClientRects().length);
      const [first] = elements, last = elements.at(-1);
      if ((e.shiftKey && e.target === first) || (!e.shiftKey && e.target === last)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      fullscreen(false);
    }
  });
  let measure = null;
  const dates = html('div','chart-dates');
  dates.hidden = true;
  if (!hours && total >= 2) {
    const iso = p => new Date(p[0]).toISOString().slice(0,10);
    const input = (name,p) => {
      const label = html('label','',name), field = html('input','');
      field.type = 'date';
      field.min = iso(history[0]);
      field.max = iso(history.at(-1));
      field.value = iso(p);
      field.required = true;
      label.append(field);
      dates.append(label);
      return field;
    };
    const from = input('Chart start',points[0]), to = input('Chart end',points.at(-1));
    const issue = html('span','error');
    issue.setAttribute('role','alert');
    const toggle = control('Dates','Custom chart dates', () => {
      dates.hidden = !dates.hidden;
      toggle.setAttribute('aria-expanded',String(!dates.hidden));
      if (!dates.hidden) from.focus();
    });
    toggle.setAttribute('aria-expanded','false');
    analysis.append(toggle);
    const applyDates = drawLine => {
      if (!from.reportValidity() || !to.reportValidity()) return;
      const start = history.findIndex(p => p[0] >= from.valueAsNumber);
      const end = history.findLastIndex(p => p[0] <= to.valueAsNumber);
      if (start < 0 || end <= start) { issue.textContent = 'Choose at least two available prices.'; return; }
      issue.textContent = '';
      if (drawLine) {
        measure = [history[start],history[end]];
        state.type = 'line';
        clearLine.hidden = false;
      }
      state.size = end-start+1;
      move(total-end-1);
      toggle.click();
      toggle.focus();
    };
    const clearLine = control('Clear line','Clear measurement', () => {
      measure = null;
      clearLine.hidden = true;
      toggle.focus();
      paint();
    });
    clearLine.hidden = true;
    dates.append(control('Apply','Apply chart dates', () => applyDates(false)));
    if (!portfolio) {
      dates.append(control('Measure','Measure between chart dates', () => applyDates(true)));
      analysis.append(clearLine);
    }
    dates.append(issue);
  }
  analysis.append(expand);
  root.append(title, stage, tools, pan, analysis, dates, caption, events);

  function paint() {
    state.offset = clamp(state.offset, total - size());
    const end = total - state.offset;
    const shown = state.size === null && !state.offset ? points : history.slice(end - size(), end);
    const type = types.some(([id]) => id === state.type) ? state.type : 'line';
    root.dataset.type = type;
    refreshDrawing();
    for (const [name, b] of selectors) {
      b.hidden = type !== 'line' && !(name === 'volume' && type !== 'changes');
      b.setAttribute('aria-pressed', String(!!state[name]));
    }
    for (const b of modes.children) b.setAttribute('aria-pressed', String(b.dataset.type === type));
    markers.hidden = type !== 'line';
    markers.setAttribute('aria-pressed', String(state.marks));
    out.disabled = size() >= total;
    into.disabled = size() <= 2;
    fit.disabled = state.size === null && !state.offset;
    pan.hidden = total === size() || state.size === null;
    pan.max = total - size();
    pan.value = end - size();
    const bars = type === 'bars' || type === 'candles';
    const complete = bars ? shown.filter(validBar) : shown;
    const visible = bars ? aggregate(complete) : shown;
    const hint = bars ? [type === 'bars' ? 'Left tick opens, right tick closes.' : 'Body shows open to close. Wick shows high and low.',
      visible.length < complete.length ? 'Grouped by time. Zoom in for detail.' : hours ? '15-minute intervals.' : 'Daily sessions, monthly for older data.',
      complete.length < shown.length ? 'Missing ranges omitted.' : ''].filter(Boolean).join(' ')
      : type === 'changes' ? 'Change between displayed values. Zoom in for detail.' : '';
    const notes = [hint];
    if (state.drawing && type==='line') notes.push('Draw with one finger. Turn Draw off to scrub. '+(options.saveInk?'Saves up to 20 strokes with this symbol.':'Keeps the last 20 strokes in this session.'));
    let segment = null;
    if (measure && type === 'line') {
      const [a,b] = measure;
      if (visible.length >= 2 && visible[0][0] <= a[0] && visible.at(-1)[0] >= b[0]) {
        segment = measure;
        const move = (options.formatPercent ?? percent)(b[1]-a[1],a[1]);
        notes.push('Dashed line · '+day(a[0],true)+' to '+day(b[0],true)+' · '+move+' over '+Math.round((b[0]-a[0])/DAY)+(b[0]-a[0]===DAY?' day.':' days.'));
      } else notes.push('Measurement outside this window. Zoom out to see both dates.');
    }
    const weighted = state.vwap && type === 'line' ? weightedPrices(visible) : [];
    if (state.vwap && type === 'line') notes.push(weighted.length ? 'Teal VWAP uses typical bar prices weighted by volume from the left edge.' : 'VWAP unavailable · Missing ranges or volume in this window.');
    if (state.volume && type !== 'changes' && !visible.every(hasVolume)) notes.push('Some volumes are unavailable.');
    const technical = type === 'line' && !portfolio && (state.averages || state.bands || state.rsi || state.macd || state.volume || state.vwap);
    if (technical) {
      if (state.averages || state.macd) notes.push('Blue shows MA20 or MACD. Amber shows MA50 or signal.');
      if (state.bands) notes.push('Purple bands show two standard deviations above and below the 20-period average.');
      studies ??= indicators(history);
      notes.push('Periods use available closes before zooming. Older history may use weekly or monthly samples.');
    }
    const relative = type === 'line' && state.relative && visible[0]?.[1] > 0;
    const short = relative ? value => (options.formatPercent ?? percent)(value - visible[0][1], visible[0][1]) : options.short;
    const comparisons = type !== 'line' ? [] : (options.comparisons ?? (options.other ? [options.other] : []))
      .map(({name,points},index)=>({name,index,values:alongside(shown,points)}));
    for (const c of comparisons) {
      if (!c.values) notes.push(c.name + ' unavailable for this window.');
      else if (c.values.at(-1)[0] < shown.at(-1)[0]) notes.push(c.name+' ends '+day(c.values.at(-1)[0],true)+'.');
    }
    if (state.size !== null) notes.push('Custom window · Fit resets the range.');
    caption.textContent = notes.filter(Boolean).join(' ');
    caption.hidden = !caption.textContent;
    stage.replaceChildren(visible.length < 2 ? html('p', 'fine gap', bars ? 'No complete price ranges here. Switch to Line or zoom out.' : 'Too few samples. Select a longer range or zoom out.')
      : drawPlot(visible, {...options, refreshDrawing, segment, type, short, weighted, comparisons:comparisons.filter(c=>c.values), study: technical ? studies : null, state}));
    events.replaceChildren();
    const plot = stage.querySelector('.plot');
    if (plot && type === 'line' && trades.length && state.marks) {
      // Mark execution dates on the time axis. The close is not the execution price.
      const first = visible[0][0], last = visible.at(-1)[0], shown = new Set();
      for (const t of trades) {
        const key = t.d + t.k;
        if (t.d < first || t.d > last || shown.has(key)) continue;
        shown.add(key);
        const buy = t.k === 'buy', x = (t.d - first) / (last - first) * W;
        const marker = svg('polygon', {class: buy ? 'up' : 'down', fill: 'currentColor', transform: `translate(${x} ${buy ? H - 1 : 1})`,
          points: buy ? '-4,0 4,0 0,-6' : '-4,0 4,0 0,6'});
        const tip = svg('title', {});
        tip.textContent = (buy ? 'Bought' : 'Sold') + ' · ' + day(t.d, true);
        marker.append(tip);
        plot.querySelector('svg').append(marker);
      }
      events.append(html('span', '', shown.size ? '▲ Buy date · ▼ Sale date' : 'No trades in this window.'));
    }
    if (plot && type === 'line' && state.events && options.events?.length) {
      const start = visible[0][0], end = visible.at(-1)[0];
      const dates = options.events.filter(([d])=>d>=start && d<=end);
      const byDay=new Map();
      for (const [d,label,code] of dates) byDay.set(d,[...(byDay.get(d)??[]),{label,code}]);
      for (const [d,labels] of byDay) {
        const label=labels.map(l=>l.label).join(', ');
        const marker = html('i','chart-event',labels.length>1 ? '+' : labels[0].code ?? (label==='Earnings'?'E':label==='Ex-dividend'?'D':'F'));
        marker.style.left = 100*(d-start)/(end-start || 1)+'%';
        marker.title = label+' · '+day(d,true);
        plot.append(marker);
      }
      const summary = html('details','event-dates');
      summary.append(html('summary','',byDay.size+' dates · E earnings · D ex-dividend · F filing · R rumor · U other report · + multiple'));
      for (const [d,label] of dates.reverse()) summary.append(html('div','',day(d,true)+' · '+label));
      events.append(summary);
    }
    if (plot && type !== 'changes' && options.splits?.length) {
      const start = visible[0][5] ?? visible[0][0], end = visible.at(-1)[0];
      const dates = [];
      for (const [t, ratio] of options.splits) {
        if (t < start || t > end) continue;
        const text = splitLabel(ratio) + ' split · ' + day(t, true);
        const marker = html('i', 'split-marker');
        const fraction = bars ? (visible.findIndex(p => p[0] >= t) + .5) / visible.length : (t - start) / (end - start || 1);
        marker.style.left = fraction * 100 + '%';
        marker.title = text;
        marker.setAttribute('aria-hidden', 'true');
        plot.append(marker);
        dates.unshift(text);
      }
      if (dates.length) events.append(html('div', '', dates.join('  ·  ')));
    }
  }

  // Keep a stable gesture target while the SVG changes under the fingers.
  const pointers = new Map();
  let start;
  const pair = () => {
    const [a, b] = pointers.values(), box = stage.querySelector('.plot')?.getBoundingClientRect() ?? stage.getBoundingClientRect();
    return {span: Math.max(1, Math.hypot(b.x-a.x,b.y-a.y)), anchor: Math.max(0, Math.min(1, ((a.x + b.x) / 2 - box.left) / box.width))};
  };
  stage.addEventListener('pointerdown', e => {
    if (!e.target.closest('.plot')) return;
    pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if (pointers.size === 2) {
      start = {...pair(), size: size(), offset: state.offset};
      root.dataset.busy = '';
      for (const id of pointers.keys()) stage.setPointerCapture(id);
    }
  });
  stage.addEventListener('pointermove', e => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if (!start || pointers.size !== 2) return;
    e.stopPropagation();
    const {span, anchor} = pair();
    resize(start.size * start.span / span, anchor, start.size, start.offset + (anchor - start.anchor) * start.size);
  }, true);
  const stop = e => {
    // Touch starts with implicit capture on the SVG. Its capture loss
    // while transferring both fingers to the stage is not a finger lift.
    if (e.type === 'lostpointercapture' && e.target !== stage) return;
    pointers.delete(e.pointerId);
    if (start && pointers.size < 2) { start = null; paint(); }
    if (!pointers.size && 'busy' in root.dataset && !root.classList.contains('expanded')) { delete root.dataset.busy; options.onIdle?.(); }
  };
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture', 'pointerleave']) stage.addEventListener(event, stop);
  stage.addEventListener('wheel', e => {
    const plot = e.target.closest('.plot');
    if (!plot || !(e.ctrlKey || e.metaKey || Math.abs(e.deltaX) > Math.abs(e.deltaY))) return;
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) {
      const rect = plot.getBoundingClientRect();
      resize(size() * Math.exp(e.deltaY * .012), (e.clientX - rect.left) / rect.width);
    } else {
      state.size = size();
      move(state.offset - Math.sign(e.deltaX) * Math.max(1, size() / 12));
    }
  }, {passive: false});
  paint();
  return root;
}

// For a portfolio there are no market highs or lows. The vertical bars
// show the change from one sampled value to the next, always around zero.
function changes(points) {
  const step = Math.ceil((points.length - 1) / 55), out = [];
  for (let i = 0; i < points.length - 1; i += step) {
    const from = points[i], to = points[Math.min(i + step, points.length - 1)];
    out.push([to[0], to[1] - from[1], 0, 0, 0, from[0]]);
  }
  return out;
}
function volumePlot(points, x) {
  const bars = svg('svg', {class:'volume-plot', viewBox:'0 0 300 50', preserveAspectRatio:'none', 'aria-hidden':'true'});
  const max = Math.max(...points.map(p => p[6] || 0));
  if (!max) return bars;
  const width = Math.max(.3, Math.min(14, W / points.length * .68));
  points.forEach((p,i) => {
    if (!hasVolume(p)) return;
    const height = p[6]/max * 49;
    bars.append(svg('rect', {class:tone(p[1]-p[2]), x:x(p,i)-width/2, y:50-height, height, width}));
  });
  return bars;
}
const volumeNumber = new Intl.NumberFormat('en-US',{maximumFractionDigits:4}).format;
const volumeLabel = p => 'Volume ' + (hasVolume(p) ? volumeNumber(p[6]) : 'unavailable');

function drawColumns(points, {type, label, hours, short = price, format, onIdle, state, haptics}) {
  const delta = type === 'changes';
  if (delta) points = changes(points);
  const root = html('div', 'chart columns'), read = html('p', 'readout'), area = html('div', 'plot'), scale = html('div', 'scale'), ends = html('div', 'ends');
  const name = t => hours ? clock(t) : day(t, true);
  const high = Math.max(...points.map(p => delta ? Math.max(0, p[1]) : p[3]));
  const low = Math.min(...points.map(p => delta ? Math.min(0, p[1]) : p[4]));
  const y = value => high === low ? H / 2 : PAD + (high - value) / (high - low) * (H - 2 * PAD);
  const spacing = W / points.length, half = Math.min(11, spacing * .34);
  const picture = svg('svg', {viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', 'aria-hidden': 'true'});
  if (delta) picture.append(svg('path', {class: 'level', d: `M0 ${y(0)}H${W}`}));
  points.forEach(([, c, o, h, l], i) => {
    const x = spacing * (i + .5), color = tone(c - o);
    const group = svg('g', {class: color});
    const wick = delta ? '' : `M${x} ${y(h)}V${y(l)}`;
    if (type === 'bars') {
      group.append(svg('path', {d: wick + `M${x - half} ${y(o)}H${x}M${x} ${y(c)}H${x + half}`}));
    } else {
      if (wick) group.append(svg('path', {d: wick}));
      group.append(svg('rect', {x: x - half, y: Math.min(y(c), y(o)), width: half * 2, height: Math.max(.75, Math.abs(y(c) - y(o))), fill: 'currentColor', stroke: 'none'}));
    }
    picture.append(group);
  });
  const hair = html('i', 'hair');
  area.append(picture, hair);
  for (const value of high === low ? [high] : [high, low]) {
    const tag = html('span', '', short(value));
    tag.style.top = y(value) / H * 100 + '%';
    scale.append(tag);
  }
  ends.append(html('span', '', name(points[0][5] ?? points[0][0])), html('span', '', name(points.at(-1)[0])));
  root.append(read, area, scale, ends);
  if (!delta && state.volume) root.append(volumePlot(points, (_,i) => spacing*(i+.5)));
  function show(i, active) {
    const [t, c, o, h, l, start = t] = points[i];
    hair.style.left = (i + .5) / points.length * 100 + '%';
    hair.hidden = !active;
    read.replaceChildren(html('b', '', start === t ? name(t) : name(start) + ' – ' + name(t)),
      ...(delta ? [html('span', tone(c), 'Change ' + format(c))] : [['O', o], ['H', h], ['L', l], ['C', c]].map(([k, v]) => html('span', k === 'C' ? tone(c - o) : '', k + ' ' + format(v)))));
    if (!delta && state.volume) read.append(html('span','',volumeLabel(points[i])));
    area.setAttribute('aria-valuetext', [...read.children].map(s => s.textContent).join(', '));
  }
  track(root, area, points.length, label, onIdle, show, ratio => Math.floor(ratio * points.length), haptics);
  return root;
}

// Drag, or use the arrow keys, to read any point. onIdle runs when the finger lifts, so the page can catch up on redraws.
// other = {name, points} draws a second line. level = {name, value} draws a flat one, such as an average cost.
// Keep marks in data coordinates so zoom and axis changes preserve their meaning.
function annotate(area,picture,state,line,inverse,onIdle,refresh) {
  const layer=svg('svg',{viewBox:'0 0 300 120',preserveAspectRatio:'none','aria-hidden':'true'});
  layer.style.overflow='hidden';
  layer.style.pointerEvents='none';
  picture.after(layer);
  function path() {
    const node=svg('path',{class:'sketch',fill:'none','stroke-linecap':'round','stroke-linejoin':'round'});
    node.style.stroke='var(--ink, #738aff)';
    layer.append(node);
    return node;
  }
  for (const stroke of state.strokes??[]) path().setAttribute('d',line(stroke));
  if (!state.drawing) return;
  let pointer,stroke,node;
  const sample=e=>{
    const box=picture.getBoundingClientRect();
    const x=Math.max(0,Math.min(W,W*(e.clientX-box.left)/box.width));
    const y=Math.max(PAD,Math.min(H-PAD,H*(e.clientY-box.top)/box.height));
    const point=inverse(x,y);
    if (stroke.length>=800) return;
    stroke.push(point);
    node.setAttribute('d',line(stroke));
  };
  const handle=e=>{
    e.stopImmediatePropagation();
    if (e.type==='pointerdown' && pointer==null && e.button===0) {
      pointer=e.pointerId;
      area.setPointerCapture(pointer);
      area.closest('.chart').dataset.busy='';
      stroke=[];
      node=path();
      sample(e);
    } else if (pointer===e.pointerId) {
      if (e.type==='pointermove') return sample(e);
      if (e.type==='pointerup') {
        sample(e);
        state.strokes??=[];
        state.strokes.push(stroke);
        if (state.strokes.length>20) {state.strokes.shift(); layer.firstChild.remove();}
        refresh(true);
      } else node.remove();
      pointer=null;
      delete area.closest('.chart').dataset.busy;
      onIdle?.();
    }
  };
  for (const event of ['pointerdown','pointermove','pointerup','pointercancel','lostpointercapture'])
    area.addEventListener(event,handle,true);
}

function drawPlot(points, options) {
  if (options.type !== 'line') return drawColumns(points, options);
  const {format, short = format, formatPercent = percent, label, onIdle, comparisons, level, hours = false, cumulative = false} = options;
  const root = html('div', 'chart'), read = html('p', 'readout'), area = html('div', 'plot'), scale = html('div', 'scale'), ends = html('div', 'ends');
  const first = points[0], last = points.at(-1), values = points.map(p => p[1]), low = points[values.indexOf(Math.min(...values))], high = points[values.indexOf(Math.max(...values))];
  const room = (high[1] - low[1]) * .6;
  const flat = level && level.value > low[1] - room && level.value < high[1] + room ? level : null; // left out when it would squash the line
  const {study, state, weighted} = options;
  const data = key => points.map(([t]) => [t, study.get(t)?.[key]]).filter(p => Number.isFinite(p[1]));
  const averages = study && state.averages ? [data('fast'), data('slow')] : [];
  const bands = study && state.bands ? [data('upper'), data('lower')] : [];
  if (bands.length && !state.averages) averages.push(data('fast'));
  const overlays = [...weighted.map(p=>p[1]),...comparisons.flatMap(c=>c.values.map(p=>p[1])), ...(flat ? [flat.value] : []),
    ...averages.flat().map(p => p[1]), ...bands.flat().map(p => p[1])];
  const logarithmic = state.log && [...values, ...overlays].every(v => v > 0);
  const {x, y, line, inverse} = plot(points, W, H, PAD, overlays, logarithmic);
  const name = (ms, long) => hours ? clock(ms) : day(ms, long), long = last[0] - first[0] > 330 * DAY;
  const picture = svg('svg', {viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', 'aria-hidden': 'true'});
  root.dataset.move = tone(last[1] - first[1]);
  const path = line(points);
  shade(picture, path, W, H);
  if (flat) picture.append(svg('path', {class: 'level', d: `M0 ${y([0, flat.value]).toFixed(2)}H${W}`}));
  if (weighted.length) picture.append(svg('path',{class:'vwap',d:line(weighted)}));
  for (const values of bands) {
    if (values.length > 1) picture.append(svg('path', {class:'band-edge', d:line(values)}));
  }
  averages.forEach((values, i) => {
    if (values.length > 1) picture.append(svg('path', {class: i ? 'ma-slow' : 'ma-fast', d: line(values)}));
  });
  for (const c of comparisons) picture.append(svg('path', {class:'beside comparison-'+c.index, d:line(c.values)}));
  picture.append(svg('path', {class: 'line', d: path}));
  if (options.segment) picture.append(svg('path',{class:'measurement',d:line(options.segment)}));
  const hair = html('i', 'hair'), dot = html('i', 'dot');
  const place = (node, p) => { node.style.left = `${x(p) / W * 100}%`; node.style.top = `${y(p) / H * 100}%`; return node; };
  area.append(picture, place(html('i', 'mark'), high), place(html('i', 'mark'), low), hair, dot);
  if (state.drawing || state.strokes?.length) annotate(area,picture,state,line,inverse,onIdle,options.refreshDrawing);
  if (flat) { const tag = html('span', y([0, flat.value]) > H * .75 ? 'tag over-line' : 'tag', flat.name); tag.style.top = `${y([0, flat.value]) / H * 100}%`; area.append(tag); }
  for (const p of high[1] === low[1] ? [high] : [high, low]) {
    const tag = html('span', '', short(p[1]));
    tag.append(html('small', '', name(p[0], long)));
    tag.style.top = `${y(p) / H * 100}%`;
    scale.append(tag);
  }
  if (Math.abs(y(high) - y(low)) < 40) scale.lastChild.hidden = scale.children.length > 1; // two labels would overlap
  ends.append(html('span', '', name(first[0], long)), html('span', '', name(last[0], long)));
  root.append(read, area, scale, ends);
  if (state.log) root.append(html('p', 'chart-caption', logarithmic ? 'Log scale · Equal distances show equal percentage moves.' : 'Linear scale · Log requires positive prices and overlays.'));

  const extra = html('div', 'chart-caption');
  extra.style.gridColumn = '1 / -1';
  if (study) {
    if (state.volume) root.append(volumePlot(points,x));
    root.append(extra);
    if (state.rsi || state.macd) {
      const curves = state.rsi ? [data('rsi')] : [data('macd'), data('signal')];
      const values = curves.flat().map(p => p[1]);
      const min = state.rsi ? 0 : Math.min(0, ...values), max = state.rsi ? 100 : Math.max(0, ...values);
      const chart = svg('svg', {class: 'oscillator', viewBox: '0 0 300 80', preserveAspectRatio: 'none', 'aria-hidden': 'true'});
      const position = n => max === min ? 40 : 4 + (max - n) / (max - min) * 72;
      for (const ref of state.rsi ? [30, 70] : [0]) chart.append(svg('path', {class: 'level', d: `M0 ${position(ref)}H300`}));
      curves.forEach((list, i) => {
        if (list.length > 1) chart.append(svg('path', {class: i ? 'ma-slow' : 'ma-fast',
          d: list.map((p, j) => (j ? 'L' : 'M') + x(p).toFixed(2) + ' ' + position(p[1]).toFixed(2)).join('')}));
      });
      if (values.length > 1) root.append(chart);
    }
  }

  function show(at, active) {
    const p = points[at], gain = v => { const moved = v - first[1]; return html('span', tone(moved), formatPercent(moved, first[1])); };
    hair.style.left = `${x(p) / W * 100}%`;
    place(dot, p);
    hair.hidden = !active;
    const labels = comparisons.map(c => {
      const b = c.values[pointIndex(c.values,p[0])];
      const tag = html('span','versus comparison-'+c.index,c.name+' ');
      if (b && p[0]-b[0] <= 5*DAY) tag.append(gain(b[1]));
      else tag.append('—');
      return tag;
    });
    if (options.invested) {
      read.replaceChildren((options.account ? 'Account value' : 'Invested') + ` on ${name(p[0], true)}: `, html('span', '', format(p[1])));
    } else if (cumulative) {
      // A dollar gain may start at zero or be negative. A percentage of it is meaningless.
      read.replaceChildren(`Gain on ${name(p[0], true)}: `, html('span', tone(p[1]), format(p[1])));
    } else read.replaceChildren(active ? `${name(p[0], true)}: ${format(p[1])} ` : `Since ${name(first[0], true)}: `, gain(p[1]), ...labels);
    if (study) {
      const row = study.get(p[0]);
      const number = v => Number.isFinite(v) ? v.toFixed(2) : '–';
      const notes = [];
      if (state.volume) notes.push(volumeLabel(p));
      if (weighted.length) notes.push('VWAP ' + format(weighted[at][1]));
      if (state.averages) notes.push('MA20 ' + number(row?.fast) + ' · MA50 ' + number(row?.slow));
      if (state.bands) notes.push('Bands ' + number(row?.lower) + ' · ' + number(row?.fast) + ' · ' + number(row?.upper));
      if (state.rsi) notes.push('RSI14 ' + number(row?.rsi) + ' · guides 30 and 70');
      if (state.macd) notes.push('MACD ' + number(row?.macd) + ' · Signal ' + number(row?.signal));
      extra.textContent = notes.join(' / ') + (notes.some(n => n.includes('–')) ? ' · More history needed' : '');
    }
    const description=active ? read.textContent : name(p[0], true)+', '+format(p[1]);
    area.setAttribute('aria-valuetext', study && extra.textContent ? description+', '+extra.textContent : description);
  }
  track(root, area, points.length, label, onIdle, show, ratio => {
    const t = first[0] + ratio * (last[0] - first[0]);
    return pointIndex(points,t,true);
  }, options.haptics);
  draw(picture, dot);
  return root;
}

function track(root, area, length, label, onIdle, read, locate, haptics) {
  let lastPulse = -Infinity;
  let at = length - 1, reading;
  for (const [k, v] of Object.entries({role: 'slider', tabindex: 0, 'aria-label': label, 'aria-valuemin': 0, 'aria-valuemax': length - 1})) area.setAttribute(k, v);
  function show(i, active) {
    const next = Math.max(0, Math.min(length - 1, i));
    if (next===at && reading===active) return;
    at = next;
    reading = active;
    area.setAttribute('aria-valuenow', at);
    read(at, active);
  }
  function follow(e) {
    const box = area.getBoundingClientRect();
    const before = at;
    show(locate((e.clientX - box.left) / box.width), true);
    if (haptics && before !== at && e.pointerType === 'touch' && e.isPrimary &&
        e.timeStamp - lastPulse >= 80 && navigator.vibrate && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      lastPulse = e.timeStamp;
      navigator.vibrate(6);
    }
  }
  const rest = () => {
    if (!('busy' in root.dataset)) return;
    delete root.dataset.busy;
    show(length - 1, false);
    if (!root.closest('.viewer[data-busy]')) onIdle?.();
  };
  area.addEventListener('pointerdown', e => {
    // Only a drag that starts inside the plot belongs to the chart. Keep
    // reading its x position even when the finger drifts off the graph.
    area.setPointerCapture(e.pointerId);
    root.dataset.busy = '';
    follow(e);
  });
  area.addEventListener('pointermove', e => { if (!('busy' in root.dataset)) root.dataset.busy = ''; follow(e); });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) area.addEventListener(type, rest);
  area.addEventListener('lostpointercapture', e => { if (e.target === area) rest(); });
  area.addEventListener('keydown', e => {
    const step = {ArrowLeft: at - 1, ArrowRight: at + 1, ArrowDown: at - 1, ArrowUp: at + 1, PageUp: at + 20, PageDown: at - 20, Home: 0, End: length - 1}[e.key];
    if (step === undefined) return;
    e.preventDefault();
    root.dataset.busy = '';
    show(step, true);
  });
  area.addEventListener('blur', rest);
  show(at, false);
}
