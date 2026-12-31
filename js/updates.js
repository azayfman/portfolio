// The thin line under the header, and the note that a new version of the app is ready.
import {play} from './motion.js';

// Only shows for a download that takes long enough to notice. It fills up at the end only if the download worked.
export function createLine(node, wait = 350) {
  const fill = node.firstElementChild;
  let timer = null, on = false;
  function start() {
    on = true;
    fill.style.transition = 'none';
    fill.style.transform = 'scaleX(.04)';
    fill.offsetWidth; // applies the jump back to the start before movement is switched on again
    fill.style.transition = '';
    timer = setTimeout(() => {
      node.removeAttribute('aria-hidden');
      node.setAttribute('data-on', '');
    }, wait);
  }
  return (part, label, worked) => {
    if (part === null) {
      if (!on) return;
      on = false;
      clearTimeout(timer);
      if (worked) fill.style.transform = 'none';
      node.setAttribute('aria-hidden','true');
      node.removeAttribute('data-on');
      return;
    }
    if (!on) start();
    fill.style.transform = `scaleX(${Math.max(.04, part)})`;
    node.setAttribute('aria-label', label);
    node.setAttribute('aria-valuenow', Math.round(part * 100));
  };
}

// Follows the service worker as it downloads a new version. onProgress gets 0 to 1, or null when it stops.
export function followUpdates({onProgress, onReady}) {
  const workers = navigator.serviceWorker;
  if (!workers) return () => {};
  let started = Boolean(workers.controller), loading = null, registration = null, asked = Date.now();
  function track(worker) {
    if (!worker || !started || worker === loading) return; // the very first install is not an update
    loading = worker;
    onProgress(0);
    worker.addEventListener('statechange', () => {
      if (worker.state !== 'redundant' || loading !== worker) return;
      loading = null;
      onProgress(null, false); // it failed, so the version on the device carries on
    });
  }
  workers.addEventListener('message', e => { if (loading && e.source===loading && typeof e.data?.loaded === 'number') onProgress(e.data.loaded); });
  workers.addEventListener('controllerchange', () => {
    if (started) { loading = null; onProgress(null, true); onReady(); }
    started = true;
  });
  workers.startMessages();
  workers.register('sw.js').then(r => {
    registration = r;
    r.addEventListener('updatefound', () => track(r.installing));
    track(r.installing);
  }).catch(() => {});
  // An app kept open never loads its page again, which is when a browser would look for a new version.
  return () => {
    if (!registration || Date.now() - asked < 1_800_000) return;
    asked = Date.now();
    registration.update().catch(() => {});
  };
}

// A small note above the tabs with one thing to tap. It leaves by itself.
export function createNote(node, stay = 10_000) {
  const [words, button] = node.children;
  let timer = null, act = null;
  const hide = () => {
    clearTimeout(timer);
    act = null;
    const move = play(node, [{opacity: 1, transform: 'none'}, {opacity: 0, transform: 'translateY(12px)'}], 220);
    if (move) move.onfinish = () => { node.hidden = !act; }; else node.hidden = true;
  };
  button.addEventListener('click', () => { const run = act; hide(); run?.(); });
  return (text, label, action, duration = stay) => {
    clearTimeout(timer);
    act = action;
    words.textContent = text;
    button.textContent = label;
    node.hidden = false;
    play(node, [{opacity: 0, transform: 'translateY(16px)'}, {opacity: 1, transform: 'none'}], 380);
    timer = setTimeout(hide, duration);
  };
}
