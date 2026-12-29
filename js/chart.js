// Price charts. Points are [time, value], oldest first. Daily ones are at midnight UTC of their day.
import {splitLabel} from './trades.js';
import {aggregate, validBar} from './bars.js';
import {alongside, percent, price, tone} from './math.js';
import {draw} from './motion.js';

const SVG = 'http://www.w3.org/2000/svg', W = 300, H = 120, PAD = 6, DAY = 86_400_000;
const svg = (tag, props) => { const n = document.createElementNS(SVG, tag); for (const [k, v] of Object.entries(props)) n.setAttribute(k, v); return n; };
const html = (tag, cls, text = '') => { const n = document.createElement(tag); n.className = cls; n.textContent = text; return n; };
const day = (ms, year = false) => new Date(ms).toLocaleDateString([], {month: 'short', day: 'numeric', ...(year && {year: 'numeric'}), timeZone: 'UTC'});
const clock = ms => new Date(ms).toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'});

export const RANGES = {'1W': 7, '1M': 31, '3M': 92, '6M': 183, YTD: 0, '1Y': 366, '5Y': 1827, All: Infinity};
export function inRange(points, range) {
  if (range === 'YTD') {
    // Include the last close before January, so the first trading day's move counts.
    const start = Date.UTC(new Date(points.at(-1)[0]).getUTCFullYear(), 0, 1);
    const i = points.findIndex(p => p[0] >= start);
    if (!i || start - points[i - 1][0] <= 7 * DAY) return points.slice(Math.max(0, i - 1));
    // A closed position can sit unchanged for years before the next purchase.
    return [[start - DAY, points[i - 1][1]], ...points.slice(i)];
  }
  const from = points.at(-1)[0] - (RANGES[range] ?? 366) * DAY, list = points.filter(p => p[0] >= from);
  return list.length > 1 ? list : points.slice(-2);
}

function plot(points, w, h, pad, more = []) {
  const values = [...points.map(p => p[1]), ...more], low = Math.min(...values), high = Math.max(...values), t0 = points[0][0], span = points.at(-1)[0] - t0 || 1;
  const x = p => (p[0] - t0) / span * w, y = p => high === low ? h / 2 : pad + (high - p[1]) / (high - low) * (h - 2 * pad);
  return {x, y, line: list => list.map((p, i) => `${i ? 'L' : 'M'}${x(p).toFixed(2)} ${y(p).toFixed(2)}`).join('')};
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
  const key = label + (hours ? '1D' : ''), total = history.length;
  let state = views.get(key);
  if (!state || state.range !== range) {
    state = {range, size: null, offset: 0, type: state?.type ?? 'line'};
    views.set(key, state);
    if (views.size > 32) views.delete(views.keys().next().value);
  }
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
  const hasBars = !portfolio && history.filter(validBar).length >= 2;
  const types = hasBars ? [['line', 'Line'], ['bars', 'Bars'], ['candles', 'Candles']] : [['line', 'Line'], ['changes', 'Changes']];
  for (const [id, name] of types) {
    const b = control(name, name, () => { state.type = id; paint(); });
    b.dataset.type = id;
    modes.append(b);
  }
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
  root.append(stage, tools, pan, caption, events);

  function paint() {
    state.offset = clamp(state.offset, total - size());
    const end = total - state.offset;
    const shown = state.size === null && !state.offset ? points : history.slice(end - size(), end);
    const type = types.some(([id]) => id === state.type) ? state.type : 'line';
    for (const b of modes.children) b.setAttribute('aria-pressed', String(b.dataset.type === type));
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
    caption.textContent = hint;
    caption.hidden = !hint;
    stage.replaceChildren(visible.length < 2 ? html('p', 'fine gap', 'No complete price ranges here. Switch to Line or zoom out.')
      : drawPlot(visible, {...options, type}));
    events.replaceChildren();
    const plot = stage.querySelector('.plot');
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
      if (dates.length) events.append(html('span', '', dates.join('  ·  ')));
    }
  }

  // Keep a stable gesture target while the SVG changes under the fingers.
  const pointers = new Map();
  let start;
  const pair = () => {
    const [a, b] = pointers.values(), box = stage.querySelector('.plot')?.getBoundingClientRect() ?? stage.getBoundingClientRect();
    return {span: Math.max(1, Math.abs(b - a)), anchor: Math.max(0, Math.min(1, ((a + b) / 2 - box.left) / box.width))};
  };
  stage.addEventListener('pointerdown', e => {
    if (!e.target.closest('.plot')) return;
    pointers.set(e.pointerId, e.clientX);
    if (pointers.size === 2) {
      start = {...pair(), size: size(), offset: state.offset};
      root.dataset.busy = '';
      for (const id of pointers.keys()) stage.setPointerCapture(id);
    }
  });
  stage.addEventListener('pointermove', e => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, e.clientX);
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
    if (start && pointers.size < 2) { start = null; delete root.dataset.busy; paint(); }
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
function drawColumns(points, {type, label, hours, short = price, format, onIdle}) {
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
  function show(i, active) {
    const [t, c, o, h, l, start = t] = points[i];
    hair.style.left = (i + .5) / points.length * 100 + '%';
    hair.hidden = !active;
    read.replaceChildren(html('b', '', start === t ? name(t) : name(start) + ' – ' + name(t)),
      ...(delta ? [html('span', tone(c), 'Change ' + format(c))] : [['O', o], ['H', h], ['L', l], ['C', c]].map(([k, v]) => html('span', k === 'C' ? tone(c - o) : '', k + ' ' + format(v)))));
    area.setAttribute('aria-valuetext', [...read.children].map(s => s.textContent).join(', '));
  }
  track(root, area, points.length, label, onIdle, show, ratio => Math.floor(ratio * points.length));
  return root;
}

// Drag, or use the arrow keys, to read any point. onIdle runs when the finger lifts, so the page can catch up on redraws.
// other = {name, points} draws a second line. level = {name, value} draws a flat one, such as an average cost.
function drawPlot(points, options) {
  if (options.type !== 'line') return drawColumns(points, options);
  const {format, short = format, formatPercent = percent, label, onIdle, other, level, hours = false, cumulative = false} = options;
  const root = html('div', 'chart'), read = html('p', 'readout'), area = html('div', 'plot'), scale = html('div', 'scale'), ends = html('div', 'ends');
  const first = points[0], last = points.at(-1), values = points.map(p => p[1]), low = points[values.indexOf(Math.min(...values))], high = points[values.indexOf(Math.max(...values))];
  const beside = other ? alongside(points, other.points) : null, room = (high[1] - low[1]) * .6;
  const flat = level && level.value > low[1] - room && level.value < high[1] + room ? level : null; // left out when it would squash the line
  const {x, y, line} = plot(points, W, H, PAD, [...(beside ?? []).map(p => p[1]), ...(flat ? [flat.value] : [])]);
  const name = (ms, long) => hours ? clock(ms) : day(ms, long), long = last[0] - first[0] > 330 * DAY;
  const picture = svg('svg', {viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', 'aria-hidden': 'true'});
  root.dataset.move = tone(last[1] - first[1]);
  const path = line(points);
  shade(picture, path, W, H);
  if (flat) picture.append(svg('path', {class: 'level', d: `M0 ${y([0, flat.value]).toFixed(2)}H${W}`}));
  if (beside) picture.append(svg('path', {class: 'beside', d: line(beside)}));
  picture.append(svg('path', {class: 'line', d: path}));
  const hair = html('i', 'hair'), dot = html('i', 'dot');
  const place = (node, p) => { node.style.left = `${x(p) / W * 100}%`; node.style.top = `${y(p) / H * 100}%`; return node; };
  area.append(picture, place(html('i', 'mark'), high), place(html('i', 'mark'), low), hair, dot);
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

  const versus = move => { const n = html('span', 'versus', `${other.name} `); n.append(move); return n; };
  function show(at, active) {
    const p = points[at], gain = v => { const moved = v - first[1]; return html('span', tone(moved), formatPercent(moved, first[1])); };
    hair.style.left = `${x(p) / W * 100}%`;
    place(dot, p);
    hair.hidden = !active;
    const b = beside?.filter(q => q[0] <= p[0]).at(-1);
    if (cumulative) {
      // A dollar gain may start at zero or be negative. A percentage of it is meaningless.
      read.replaceChildren(`Gain on ${name(p[0], true)}: `, html('span', tone(p[1]), format(p[1])));
    } else read.replaceChildren(active ? `${name(p[0], true)}: ${format(p[1])} ` : `Since ${name(first[0], true)}: `, gain(p[1]), ...(b ? [versus(gain(b[1]))] : []));
    area.setAttribute('aria-valuetext', `${name(p[0], true)}, ${format(p[1])}`);
  }
  track(root, area, points.length, label, onIdle, show, ratio => {
    const t = first[0] + ratio * (last[0] - first[0]);
    let near = 0;
    points.forEach((p, i) => { if (Math.abs(p[0] - t) < Math.abs(points[near][0] - t)) near = i; });
    return near;
  });
  draw(picture, dot);
  return root;
}

function track(root, area, length, label, onIdle, read, locate) {
  let at = length - 1;
  for (const [k, v] of Object.entries({role: 'slider', tabindex: 0, 'aria-label': label, 'aria-valuemin': 0, 'aria-valuemax': length - 1})) area.setAttribute(k, v);
  function show(i, active) {
    at = Math.max(0, Math.min(length - 1, i));
    area.setAttribute('aria-valuenow', at);
    read(at, active);
  }
  function follow(e) {
    const box = area.getBoundingClientRect();
    show(locate((e.clientX - box.left) / box.width), true);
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
  area.addEventListener('pointermove', e => { root.dataset.busy = ''; follow(e); });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) area.addEventListener(type, rest);
  area.addEventListener('lostpointercapture', e => { if (e.target === area) rest(); });
  area.addEventListener('keydown', e => {
    const step = {ArrowLeft: at - 1, ArrowRight: at + 1, PageUp: at + 20, PageDown: at - 20, Home: 0, End: length - 1}[e.key];
    if (step === undefined) return;
    e.preventDefault();
    root.dataset.busy = '';
    show(step, true);
  });
  area.addEventListener('blur', rest);
  show(at, false);
}
