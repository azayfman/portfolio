// The page that slides up over the screen.
import {$, ICONS, el, icon, soon} from './core.js';
import {createSheet, play} from './motion.js';

export const sheet = $('sheet');
const {open: raise, close} = createSheet(sheet);
export const closeSheet = close;
let live = null;
// Keeps an open page current. Called on every redraw.
export const refreshSheet = () => live?.();

// step(-1 or 1) moves to the neighbour in the list, by button or by swiping.
export function openSheet(title, content, {redraw = null, step = null, side = 0, itemId = null} = {}) {
  const body = el('div', {class: 'sheet-body'}, content);
  live = redraw;
  sheet.step = step;
  sheet.itemId = itemId;
  sheet.replaceChildren(el('div', {class: 'sheet-top'}, el('h2', {id: 'sheet-title', tabindex: -1}, title),
    step && el('span', {class: 'steps'}, el('button', {type: 'button', class: 'step', 'aria-label': 'Previous', onclick: () => step(-1)}, icon(ICONS.back)), el('button', {type: 'button', class: 'step', 'aria-label': 'Next', onclick: () => step(1)}, icon(ICONS.next))),
    el('button', {type: 'button', class: 'close', 'aria-label': 'Close', onclick: close})), body);
  if (sheet.open) sheet.scrollTop = 0;
  raise();
  if (side) play(body, [{opacity: 0, transform: `translateX(${side * 60}px)`}, {opacity: 1, transform: 'none'}], 320);
  $('sheet-title').focus({preventScroll: true}); // otherwise the browser picks the close button and outlines it
}
sheet.addEventListener('input', () => sheet.querySelector('.error')?.replaceChildren());
// Leave the arrows to charts, form controls and menus when they have focus.
sheet.addEventListener('keydown',event=>{
  if(!sheet.step||event.defaultPrevented||event.isComposing||event.repeat||
     event.ctrlKey||event.altKey||event.shiftKey||event.metaKey||
     !event.target.closest('.sheet-top')||sheet.querySelector('.expanded')) return;
  if(event.key!=='ArrowLeft'&&event.key!=='ArrowRight') return;
  event.preventDefault();
  sheet.step(event.key==='ArrowLeft'?-1:1);
});
sheet.addEventListener('close', () => {
  // Native close events are queued. A new sheet may already occupy the dialog.
  if (sheet.open) return;
  live = sheet.step = null;
  sheet.replaceChildren();
  soon();
});

let from = null;
sheet.addEventListener('touchstart', e => {
  const t = e.touches[0];
  from = sheet.step && e.touches.length === 1 && !e.target.closest('.plot, .chips, input, textarea, select, .sheet-top') ? {x: t.clientX, y: t.clientY, at: e.timeStamp} : null;
}, {passive: true});
sheet.addEventListener('touchend', e => {
  if (!from) return;
  const t = e.changedTouches[0], x = t.clientX - from.x, y = Math.abs(t.clientY - from.y), quick = e.timeStamp - from.at < 600;
  from = null;
  if (quick && Math.abs(x) > 70 && y < Math.abs(x) / 2) sheet.step?.(x < 0 ? 1 : -1);
}, {passive: true});

export function field(id, label, props = {}, value = '') {
  const input = el(props.rows ? 'textarea' : 'input', {id, type: props.rows ? null : 'text', autocomplete: 'off', ...props});
  input.value = value ?? '';
  return [el('label', {for: id}, label), input];
}
