// Builds elements with text only, so nothing typed or downloaded can become markup.
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k === 'class') node.className = v;
    else node.setAttribute(k, v === true ? '' : v);
  }
  node.append(...children.flat(Infinity).filter(c => c !== null && c !== undefined && c !== false));
  return node;
}
export const button = (text, onclick, kind = 'secondary', more = {}) => el('button', {type: 'button', class: kind, onclick, ...more}, text);

// Fill a closed disclosure once, before the animation measures its height.
// The toggle listener also covers opening it programmatically.
export function onFirstOpen(details, populate) {
  const summary = details.querySelector('summary');
  const toggle = () => { if (details.open) fill(); };
  function fill() {
    summary.removeEventListener('click',fill);
    details.removeEventListener('toggle',toggle);
    populate(details);
  }
  summary.addEventListener('click',fill);
  details.addEventListener('toggle',toggle);
  return details;
}
