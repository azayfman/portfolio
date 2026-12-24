// The News screen.
import {ICONS, el, app, button, chips, icon, news, online, searchBox, store} from './core.js';
import {KINDS, ago, bundle, headlines, isPaid} from './news.js';
import {when} from './math.js';

let shown = 40;
const search = searchBox('Search headlines', () => { shown = 40; app.render(); });

const byline = n => [`${n.s}${n.k === 'video' ? ' video' : ''}, ${ago(n.at)}`, isPaid(n) ? el('i', {class: 'paid'}, 'Subscription') : null];
const open = n => el('a', {class: `story${store.seen.includes(n.u) ? ' seen' : ''}`, href: n.u, target: '_blank', rel: 'noopener', onclick: e => { store.markSeen(n.u); e.currentTarget.classList.add('seen'); }}, el('b', {}, n.t), el('small', {}, byline(n)));

// full adds the save button and the same story from other outlets.
export function story(n, full = false) {
  if (!full) return el('li', {}, open(n));
  const {more, ...plain} = n, kept = store.state.saved.some(s => s.u === n.u);
  const save = button(icon(ICONS.keep), () => {
    const {saved} = store.state;
    store.set({saved: saved.some(s => s.u === n.u) ? saved.filter(s => s.u !== n.u) : [...saved, plain].slice(-100)});
    app.render();
  }, 'keep', {'aria-label': kept ? 'Remove from saved' : 'Save this story', 'aria-pressed': String(kept)});
  return el('li', {}, el('div', {class: 'story-row'}, open(n), save),
    more?.length ? el('details', {class: 'more', id: `more-${n.u}`}, el('summary', {}, `Also from ${more.length === 1 ? more[0].s : `${more.length} others`}`), el('ul', {}, more.map(m => story(m)))) : null);
}

export function newsView() {
  const {newsKind, free} = store.state, query = search.firstChild.value.trim().toLowerCase(), saved = store.news?.items?.length;
  const list = bundle(headlines(store, newsKind, null, {query, free: free && newsKind !== 'saved'})), age = Date.now() - (store.news?.made ?? 0);
  const note = saved ? `Gathered ${when(store.news.made)}${age > 4 * 3_600_000 && online() ? ', later than usual. New ones will appear once the source catches up.' : '. Full stories need a connection.'}` : null;
  const none = newsKind === 'saved' ? (query ? 'No saved story matches.' : 'Tap the bookmark next to a story to keep it here.')
    : !saved ? (online() ? (news.failed ? "Headlines can't be reached right now. The app will keep trying." : 'Loading headlines.') : 'Headlines will load when you connect.')
      : query ? 'No headline matches.' : newsKind === 'mine' ? 'No recent headlines mention anything on your list.' : free ? 'Nothing free to read here right now.' : 'Nothing recent from your sources. You can turn on more in Settings.';
  const has = k => k === 'all' || k === 'mine' || k === 'saved' || k === newsKind || store.news?.items?.some(n => n.k === k);
  return [search,
    chips('Kind of news', KINDS.filter(([k]) => has(k)), newsKind, k => { store.set({newsKind: k}); shown = 40; scrollTo(0, 0); app.render(); }),
    newsKind === 'saved' ? null : el('label', {class: 'toggle bare'}, el('span', {}, 'Free to read only'), el('input', {type: 'checkbox', checked: free, onchange: e => { store.set({free: e.target.checked}); app.render(); }})),
    list.length ? el('ul', {class: 'list'}, list.slice(0, shown).map(n => story(n, true))) : el('section', {class: 'empty low'}, el('p', {}, none)),
    list.length > shown ? button('Show more', () => { shown += 40; app.render(); }) : null,
    note && newsKind !== 'saved' ? el('p', {class: 'fine'}, note) : null];
}
