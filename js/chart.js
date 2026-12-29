// Price charts. Points are [time, value], oldest first. Daily ones are at midnight UTC of their day.
import {alongside, percent, tone} from './math.js';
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

export function sparkline(points) {
  const s = svg('svg', {class: 'spark', viewBox: '0 0 64 28', 'aria-hidden': 'true'});
  s.append(svg('path', {d: plot(points, 64, 28, 2).line(points)}));
  return s;
}

// Drag, or use the arrow keys, to read any point. onIdle runs when the finger lifts, so the page can catch up on redraws.
// other = {name, points} draws a second line. level = {name, value} draws a flat one, such as an average cost.
export function lineChart(points, {format, short = format, label, onIdle, other, level, hours = false, cumulative = false}) {
  const root = html('div', 'chart'), read = html('p', 'readout'), area = html('div', 'plot'), scale = html('div', 'scale'), ends = html('div', 'ends');
  const first = points[0], last = points.at(-1), values = points.map(p => p[1]), low = points[values.indexOf(Math.min(...values))], high = points[values.indexOf(Math.max(...values))];
  const beside = other && alongside(points, other.points), room = (high[1] - low[1]) * .6;
  const flat = level && level.value > low[1] - room && level.value < high[1] + room ? level : null; // left out when it would squash the line
  const {x, y, line} = plot(points, W, H, PAD, [...(beside ?? []).map(p => p[1]), ...(flat ? [flat.value] : [])]);
  const name = (ms, long) => hours ? clock(ms) : day(ms, long), long = last[0] - first[0] > 330 * DAY;
  const picture = svg('svg', {viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', 'aria-hidden': 'true'});
  if (flat) picture.append(svg('path', {class: 'level', d: `M0 ${y([0, flat.value]).toFixed(2)}H${W}`}));
  if (beside) picture.append(svg('path', {class: 'beside', d: line(beside)}));
  picture.append(svg('path', {class: 'line', d: line(points)}));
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

  let at = points.length - 1;
  const versus = move => { const n = html('span', 'versus', `${other.name} `); n.append(move); return n; };
  function show(i, active) {
    at = Math.max(0, Math.min(points.length - 1, i));
    const p = points[at], gain = v => { const moved = v - first[1]; return html('span', tone(moved), percent(moved, first[1])); };
    hair.style.left = `${x(p) / W * 100}%`;
    place(dot, p);
    hair.hidden = !active;
    const b = beside?.filter(q => q[0] <= p[0]).at(-1);
    if (cumulative) {
      // A dollar gain may start at zero or be negative. A percentage of it is meaningless.
      read.replaceChildren(`Gain on ${name(p[0], true)}: `, html('span', tone(p[1]), format(p[1])));
    } else read.replaceChildren(active ? `${name(p[0], true)}: ${format(p[1])} ` : `Since ${name(first[0], true)}: `, gain(p[1]), ...(b ? [versus(gain(b[1]))] : []));
    area.setAttribute('aria-valuenow', at);
    area.setAttribute('aria-valuetext', `${name(p[0], true)}, ${format(p[1])}`);
  }
  for (const [k, v] of Object.entries({role: 'slider', tabindex: 0, 'aria-label': label, 'aria-valuemin': 0, 'aria-valuemax': points.length - 1})) area.setAttribute(k, v);
  function follow(e) {
    const box = area.getBoundingClientRect(), t = first[0] + (e.clientX - box.left) / box.width * (last[0] - first[0]);
    let near = 0;
    points.forEach((p, i) => { if (Math.abs(p[0] - t) < Math.abs(points[near][0] - t)) near = i; });
    show(near, true);
  }
  const rest = () => { if (!('busy' in root.dataset)) return; delete root.dataset.busy; show(points.length - 1, false); onIdle?.(); };
  area.addEventListener('pointerdown', e => { root.dataset.busy = ''; follow(e); });
  area.addEventListener('pointermove', e => { root.dataset.busy = ''; follow(e); });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave']) area.addEventListener(type, rest);
  area.addEventListener('keydown', e => {
    const step = {ArrowLeft: at - 1, ArrowRight: at + 1, PageUp: at + 20, PageDown: at - 20, Home: 0, End: points.length - 1}[e.key];
    if (step === undefined) return;
    e.preventDefault();
    root.dataset.busy = '';
    show(step, true);
  });
  area.addEventListener('blur', rest);
  show(at, false);
  draw(picture, dot);
  return root;
}
