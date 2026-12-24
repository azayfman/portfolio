// A one-line price chart. Points are [day, value], oldest first, where day is midnight UTC in ms.
import {tone, percent} from './math.js';
import {draw} from './motion.js';

const SVG = 'http://www.w3.org/2000/svg', W = 300, H = 120, PAD = 4;
const svg = (tag, props) => { const n = document.createElementNS(SVG, tag); for (const [k, v] of Object.entries(props)) n.setAttribute(k, v); return n; };
const html = (tag, cls, text = '') => { const n = document.createElement(tag); n.className = cls; n.textContent = text; return n; };
const day = (ms, year = false) => new Date(ms).toLocaleDateString([], {month: 'short', day: 'numeric', ...(year && {year: 'numeric'}), timeZone: 'UTC'});

export const RANGES = {'1M': 31, '3M': 92, '6M': 183, '1Y': 366};
export function inRange(points, range) {
  const from = points.at(-1)[0] - RANGES[range] * 86_400_000;
  return points.filter(p => p[0] >= from);
}

function plot(points, w, h, pad) {
  const values = points.map(p => p[1]), low = Math.min(...values), high = Math.max(...values), t0 = points[0][0], span = points.at(-1)[0] - t0 || 1;
  const x = p => (p[0] - t0) / span * w, y = p => high === low ? h / 2 : pad + (high - p[1]) / (high - low) * (h - 2 * pad);
  return {x, y, low, high, path: points.map((p, i) => `${i ? 'L' : 'M'}${x(p).toFixed(2)} ${y(p).toFixed(2)}`).join('')};
}

export function sparkline(points) {
  const s = svg('svg', {class: 'spark', viewBox: '0 0 64 28', 'aria-hidden': 'true'});
  s.append(svg('path', {d: plot(points, 64, 28, 2).path}));
  return s;
}

// Drag, or use the arrow keys, to read any day. onIdle runs when the finger lifts, so the page can catch up on redraws.
export function lineChart(points, {format, short = format, label, onIdle}) {
  const root = html('div', 'chart'), read = html('p', 'readout'), area = html('div', 'plot'), scale = html('div', 'scale'), ends = html('div', 'ends');
  const {x, y, low, high, path} = plot(points, W, H, PAD), first = points[0], last = points.at(-1);
  const picture = svg('svg', {viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', 'aria-hidden': 'true'});
  picture.append(svg('path', {class: 'line', d: path}));
  const hair = html('i', 'hair'), dot = html('i', 'dot');
  area.append(picture, hair, dot);
  scale.append(html('span', '', short(high)), html('span', '', short(low)));
  ends.append(html('span', '', day(first[0])), html('span', '', day(last[0])));
  root.append(read, area, scale, ends);

  let at = points.length - 1;
  function show(i, active) {
    at = Math.max(0, Math.min(points.length - 1, i));
    const p = points[at], moved = p[1] - first[1];
    hair.style.left = dot.style.left = `${x(p) / W * 100}%`;
    dot.style.top = `${y(p) / H * 100}%`;
    hair.hidden = !active;
    const move = html('span', tone(moved), percent(moved, first[1]));
    read.replaceChildren(active ? `${day(p[0], true)}: ${format(p[1])} ` : `Since ${day(first[0], true)}: `, move);
    area.setAttribute('aria-valuenow', at);
    area.setAttribute('aria-valuetext', `${day(p[0], true)}, ${format(p[1])}`);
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
