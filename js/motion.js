// Movement. All of it is skipped when the device asks for reduced motion.
// Prices redraw the screen often, so anything longer than a blink picks up from its start time instead of starting over.
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const GLIDE = 'cubic-bezier(.32, .72, 0, 1)';

export function play(node, frames, duration, options = {}) {
  if (!node || calm.matches || document.hidden) return null;
  return node.animate(frames, {duration, easing: GLIDE, ...options});
}

// A screen arrives from the side it sits on in the tab bar.
export function enter(view, title, side) {
  play(view, [{opacity: 0, transform: `translateX(${side * 36}px)`}, {opacity: 1, transform: 'none'}], 380);
  play(title, [{opacity: 0, transform: `translateX(${side * 14}px)`}, {opacity: 1, transform: 'none'}], 380);
}

// The highlight behind the chosen button glides over from the last one.
export const spot = button => button && {left: button.offsetLeft, width: button.offsetWidth};
export function glide(button, from) {
  if (!button || !from) return;
  play(button.querySelector('.thumb'), [{transform: `translateX(${from.left - button.offsetLeft}px) scaleX(${from.width / button.offsetWidth})`}, {transform: 'none'}], 360);
}

// Counts a number to its new value. Returns what to show now, and keeps the element with this id up to date.
const rolls = new Map();
export function roll(id, value, format) {
  const r = rolls.get(id);
  if (!r || calm.matches || document.hidden) {
    if (r?.frame) cancelAnimationFrame(r.frame);
    rolls.set(id, {now: value, to: value});
    return format(value);
  }
  r.format = format;
  if (r.to !== value) {
    Object.assign(r, {from: r.now, to: value, start: performance.now()});
    r.frame ??= requestAnimationFrame(function step(time) {
      const k = Math.min(1, Math.max(0, time - r.start) / 700);
      r.now = k === 1 ? r.to : r.from + (r.to - r.from) * (1 - (1 - k) ** 3);
      const node = document.getElementById(id);
      if (node) node.replaceChildren(r.format(r.now));
      r.frame = k < 1 ? requestAnimationFrame(step) : null;
    });
  }
  return format(r.now);
}

// A price that just changed glows for a moment.
const last = new Map(), GLOW = 1100;
export function glow(node, id, price) {
  const was = last.get(id), now = performance.now();
  if (!was || was.price !== price) last.set(id, {price, at: was ? now : -GLOW, up: price > was?.price});
  const {at, up} = last.get(id);
  if (now - at < GLOW && !calm.matches) {
    node.classList.add('glow', up ? 'up' : 'down');
    node.style.animationDelay = `${at - now}ms`;
  }
  return node;
}

// A chart line draws itself from left to right after a tap that brought it up.
let drawFrom = -Infinity;
export const drawCharts = () => { drawFrom = performance.now(); };
export function draw(line, dot) {
  const gone = performance.now() - drawFrom, DRAW = 800;
  if (gone > DRAW) return;
  const a = play(line, [{clipPath: 'inset(-10% 100% -10% 0)'}, {clipPath: 'inset(-10% 0 -10% 0)'}], DRAW, {easing: 'cubic-bezier(.5, 0, .2, 1)'});
  const b = play(dot, [{opacity: 0, transform: 'scale(.2)', offset: 0}, {opacity: 0, transform: 'scale(.2)', offset: .75}, {opacity: 1, transform: 'none', offset: 1}], DRAW, {easing: 'linear'});
  for (const x of [a, b]) if (x) x.currentTime = gone;
}

// Opening and closing a fold moves the rest of the page along with it.
document.addEventListener('click', event => {
  const summary = event.target.closest?.('summary'), box = summary?.parentElement;
  if (!box || calm.matches) return;
  event.preventDefault();
  const closing = box.open && !box.classList.contains('closing'), from = box.offsetHeight;
  box.folding?.cancel(); // measured first, so a second tap turns around from where it is
  box.classList.toggle('closing', closing);
  box.open = !closing;
  const to = box.offsetHeight;
  box.open = true;
  box.style.overflow = 'hidden';
  const move = box.folding = play(box, [{height: `${from}px`}, {height: `${to}px`}], 320);
  const finish = () => { if (closing) box.open = false; box.classList.remove('closing'); box.style.overflow = ''; box.folding = null; };
  if (move) move.onfinish = finish; else finish();
});

// The sheet rises from the bottom, sinks when closed, and follows a finger that drags its top.
export function createSheet(sheet) {
  let sinking = null;
  const wide = matchMedia('(min-width: 700px)');
  const away = () => wide.matches ? {opacity: 0, transform: 'translateY(24px) scale(.98)'} : {transform: 'translateY(100%)'};
  function open() {
    if (sinking) { sinking.cancel(); sinking = null; }
    sheet.classList.remove('sinking');
    if (sheet.open) return;
    sheet.showModal();
    sheet.scrollTop = 0;
    play(sheet, [away(), {opacity: 1, transform: 'none'}], sheet.querySelector('.pt-form') ? 130 : 440);
  }
  function close(from = 0) {
    if (!sheet.open || sinking) return;
    const move = sinking = play(sheet, [{opacity: 1, transform: `translateY(${from}px)`}, away()], sheet.querySelector('.pt-form') ? 90 : 280, {easing: 'cubic-bezier(.4, 0, .7, 1)', fill: 'forwards'});
    if (!move) { sinking = null; sheet.close(); return; }
    sheet.classList.add('sinking');
    move.onfinish = () => { if (sinking !== move) return; sinking = null; sheet.close(); sheet.classList.remove('sinking'); move.cancel(); };
  }
  let drag = null;
  sheet.addEventListener('pointerdown', e => {
    if (wide.matches || !e.target.closest('.sheet-top') || e.target.closest('button')) return;
    drag = {y: e.clientY, at: e.timeStamp, by: 0};
    sheet.setPointerCapture(e.pointerId);
  });
  sheet.addEventListener('pointermove', e => {
    if (!drag) return;
    drag.by = Math.max(0, e.clientY - drag.y);
    sheet.style.transform = `translateY(${drag.by}px)`;
  });
  const release = e => {
    if (!drag) return;
    const {by, at} = drag, quick = by > 30 && by / (e.timeStamp - at) > .6;
    drag = null;
    sheet.style.transform = '';
    if (e.type === 'pointerup' && (by > 120 || quick)) close(by);
    else if (by) play(sheet, [{transform: `translateY(${by}px)`}, {transform: 'none'}], 300);
  };
  sheet.addEventListener('pointerup', release);
  sheet.addEventListener('pointercancel', release);
  sheet.addEventListener('cancel', e => { e.preventDefault(); close(); });
  // Judged by position, because a tap on the sheet's own edge or top also names the sheet as its target.
  sheet.addEventListener('click', e => {
    const box = sheet.getBoundingClientRect();
    if (e.target === sheet && (e.clientY < box.top || e.clientY > box.bottom || e.clientX < box.left || e.clientX > box.right)) close();
  });
  return {open, close: () => close()};
}

// Pulling the page down past its top asks for fresh prices. iOS stretches the page by itself, so this only watches.
export function pullToRefresh(sign, refresh) {
  const FAR = 90;
  let start = null, ready = false;
  const show = by => {
    ready = by > FAR;
    sign.hidden = by < 24;
    sign.textContent = ready ? 'Release to update' : 'Pull to update';
    sign.style.opacity = Math.min(1, by / FAR);
  };
  addEventListener('touchstart', e => { start = scrollY <= 0 && e.touches.length === 1 && !e.target.closest('dialog, #tabs, .plot, .practice-chart, .grip') ? {x: e.touches[0].clientX, y: e.touches[0].clientY} : null; }, {passive: true});
  addEventListener('touchmove', e => {
    if (!start) return;
    const by = e.touches[0].clientY - start.y;
    if (scrollY > 0 || Math.abs(e.touches[0].clientX - start.x) > Math.max(30, by)) { start = null; show(0); } else show(by);
  }, {passive: true});
  const end = e => { if (!start) return; const go = ready && e.type === 'touchend'; start = null; show(0); if (go) refresh(); };
  addEventListener('touchend', end, {passive: true});
  addEventListener('touchcancel', end, {passive: true});
}
