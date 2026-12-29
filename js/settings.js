// The Settings screen.
import {$, el, app, backfill, chips, dayName, link, online, store, sync, wake} from './core.js';
import {makeBackup, readBackup} from './store.js';
import {OUTLETS, outletOn} from './news.js';

function keyForm(id, label, value, save) {
  const input = el('input', {id, type: 'text', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', placeholder: 'Paste your key'});
  input.value = value;
  const said = el('p', {class: 'fine', role: 'status'});
  const form = el('form', {onsubmit: async event => {
    event.preventDefault();
    const key = input.value.trim();
    said.textContent = !key ? 'Key removed.' : online() ? 'Checking the key.' : 'Saved. It will be used when you connect.';
    const result = await save(key);
    if (key && online()) said.textContent = result;
    const state = form.closest('.setting').querySelector('summary small');
    state.textContent = !key ? 'Off' : /refused/.test(result) ? 'Key refused' : 'Key added';
  }}, el('label', {for: id}, label), input, el('button', {class: 'primary'}, 'Save key'));
  return [form, said];
}

async function saveQuoteKey(key) {
  store.set({key});
  sync.problems = {};
  await wake();
  const stocks = store.state.items.filter(i => i.type === 'stock').map(i => sync.problems[i.id]);
  if (stocks.includes('key')) return 'Finnhub refused this key. Check that all of it was copied.';
  if (stocks.includes('network')) return "Saved, but Finnhub can't be reached right now.";
  return stocks.length ? 'Saved. Stock prices are working.' : 'Saved.';
}

async function saveChartKey(chartKey) {
  store.set({chartKey});
  backfill.reset();
  await backfill.run();
  if (backfill.problem === 'key') return 'Twelve Data refused this key. Check that all of it was copied.';
  if (backfill.problem === 'network') return "Saved, but Twelve Data can't be reached right now.";
  return 'Saved. Charts load a few at a time.';
}

async function saveBackup(said) {
  const name = `portfolio-${new Date().toLocaleDateString('en-CA')}.json`, file = new File([makeBackup(store.state)], name, {type: 'application/json'});
  const kept = () => store.set({backedUp: {at: Date.now(), changed: store.state.changed}});
  try {
    // On a phone the share sheet offers "Save to Files".
    if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({files: [file]})) { await navigator.share({files: [file]}); return kept(); }
  } catch (error) {
    if (error.name === 'AbortError') return; // closed the share sheet
  }
  const url = URL.createObjectURL(file);
  el('a', {href: url, download: name}).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  kept();
  said.textContent = `Saved as ${name}.`;
}

async function loadBackup(input, said) {
  const file = input.files[0];
  if (!file) return;
  const found = readBackup(await file.text()), items = found?.items;
  input.value = '';
  if (!found) { said.textContent = "That file isn't a backup from this app. Nothing was changed."; return; }
  const list = n => `${n} ${n === 1 ? 'symbol' : 'symbols'}`;
  if (!confirm(`Replace the ${list(store.state.items.length)} here with the ${list(items.length)} in this backup?`)) return;
  store.replace(items);
  store.set({...found.settings, backedUp: {at: Date.now(), changed: store.state.changed}});
  applyTheme();
  said.textContent = `Restored ${list(items.length)}.`;
  sync.wake();
}

function themePicker() {
  const box = el('div', {class: 'stack'});
  const draw = () => box.replaceChildren(el('b', {}, 'Light or dark'), chips('Light or dark', [['auto', 'Automatic'], ['light', 'Light'], ['dark', 'Dark']], store.state.theme, t => { store.set({theme: t}); applyTheme(); draw(); }));
  draw();
  return box;
}

function outletPicker() {
  const box = el('div', {}), count = () => OUTLETS.filter(o => outletOn(store.state.outlets, o.id)).length;
  const label = () => { $('outlets-on').textContent = `${count()} of ${OUTLETS.length} on`; };
  function draw() {
    box.replaceChildren(el('div', {class: 'switches'}, OUTLETS.map(o => el('label', {}, el('span', {}, o.name),
      el('input', {type: 'checkbox', checked: outletOn(store.state.outlets, o.id), onchange: event => {
        const outlets = {...store.state.outlets};
        if (event.target.checked === o.on) delete outlets[o.id]; else outlets[o.id] = event.target.checked;
        store.set({outlets});
        label();
      }})))),
    el('button', {type: 'button', class: 'secondary', onclick: () => { store.set({outlets: {}}); draw(); label(); }}, 'Use the recommended sources'));
  }
  draw();
  return box;
}

// auto follows the device.
export function applyTheme() {
  const {theme} = store.state, root = document.documentElement;
  if (theme === 'auto') delete root.dataset.theme; else root.dataset.theme = theme;
  for (const m of document.querySelectorAll('meta[name=theme-color]')) m.content = (theme === 'auto' ? m.media.includes('dark') : theme === 'dark') ? '#0b0f14' : '#f4f5f7';
}

const outletsOn = () => `${OUTLETS.filter(o => outletOn(store.state.outlets, o.id)).length} of ${OUTLETS.length} on`;

function starterList() {
  const missing = store.missingStarters();
  return [el('p', {}, 'Three broad funds, the ten largest US companies, the largest in each other sector, and the two largest coins. They were picked by size, not as a forecast of what will do best.'),
    missing ? el('button', {type: 'button', class: 'secondary', onclick: event => {
      store.addStarters();
      event.target.replaceWith(el('p', {class: 'fine', role: 'status'}, `Added ${missing} to your list.`));
      wake();
    }}, `Add the ${missing} you don't have`) : null];
}

let openSetting = null; // which one to unfold, when another screen leads here
export const unfold = id => { openSetting = id; };
function setting(id, title, state, ...content) {
  return el('details', {class: 'setting', id: `set-${id}`, open: openSetting === id},
    el('summary', {}, el('b', {}, title), el('small', {id: `${id}-on`}, state)), el('div', {class: 'inside'}, content));
}

export function settingsView() {
  const said = el('p', {class: 'fine', role: 'status'});
  const picker = el('input', {type: 'file', accept: '.json,application/json', hidden: true, onchange: () => loadBackup(picker, said)});
  const missing = store.missingStarters(), group = (title, ...settings) => el('section', {}, el('h2', {class: 'over'}, title), el('div', {class: 'list'}, settings));
  const view = [
    group('Prices',
      setting('prices', 'Live stock prices', store.state.key ? 'Key added' : 'Off',
        el('p', {}, 'Without a key, most US stocks show their latest daily close, which is usually a day or two old. A free personal Finnhub key adds prices through the day, and covers more ETFs. ', link('https://finnhub.io/register', 'Get a key from Finnhub'), ', then paste it here.'),
        keyForm('key', 'Finnhub key', store.state.key, saveQuoteKey),
        el('p', {class: 'fine'}, 'Mutual funds and most non-US listings are not covered.')),
      setting('charts', 'Up-to-date stock charts', store.state.chartKey ? 'Key added' : 'Off',
        el('p', {}, 'Without a key, charts and estimates run up to the latest daily close. A free Twelve Data key keeps them current, and covers more ETFs. ', link('https://twelvedata.com/register', 'Get a key from Twelve Data'), '.'),
        keyForm('chart-key', 'Twelve Data key', store.state.chartKey, saveChartKey)),
      setting('coins', 'Crypto', 'On', el('p', {}, 'Coinbase supplies crypto prices and charts. No key needed.'))),
    group('Content',
      setting('outlets', 'News sources', outletsOn(),
        el('p', {}, 'The sources known for their own reporting start switched on. With a Finnhub key, news about your own stocks is added too.'), outletPicker()),
      setting('starters', 'Starter list', missing ? `${missing} not on your list` : 'All on your list', starterList())),
    group('Look',
      el('div', {class: 'setting pad', id: 'set-look'}, themePicker())),
    group('Your data',
      setting('backup', 'Backup', store.state.backedUp ? `Last one ${dayName(store.state.backedUp.at)}` : 'Save or restore',
        el('p', {}, 'Removing the app from your Home Screen deletes everything, so keep a backup. It holds your list, amounts, notes and settings, not your keys. The app reminds you once a month if anything has changed.'),
        el('div', {class: 'pair-buttons'},
          el('button', {type: 'button', class: 'secondary', onclick: () => saveBackup(said)}, 'Save a backup'),
          el('button', {type: 'button', class: 'secondary', onclick: () => picker.click()}, 'Restore a backup')),
        picker, said)),
    el('p', {class: 'fine'}, 'Your amounts and notes stay on this device. Price, search and news services receive symbols or search terms. Each key goes only to its own service.'),
    el('p', {class: 'fine'}, 'Daily prices and company facts: ', link('https://huggingface.co/datasets/defeatbeta/yahoo-finance-data', 'defeatbeta/yahoo-finance-data'), ', under ODC-By 1.0.')];
  openSetting = null;
  return view;
}
