// The News screen.
import {ICONS, dateName, el, app, button, chips, icon, news, online, searchBox, store, toast} from './core.js';
import {KINDS, ago, bundle, headlines, isPaid, officialSource} from './news.js';
import {citedPublisher, eventKey, labels, phase, wording, WEEK} from './events.js';
import {when} from './math.js';
import {marketDay} from './market.js';

let shown = 40, previousArticles, previousBundle;
function grouped(articles) {
  if (previousArticles?.length === articles.length && articles.every((n, i) => n === previousArticles[i])) return previousBundle;
  previousArticles = articles;
  return previousBundle = bundle(articles);
}
function bookmark(n) {
  const {saved} = store.state;
  const remove = saved.some(s => s.u === n.u);
  if (!remove && saved.length >= 100) {
    toast('100 stories saved. Remove a bookmark to make space.');
    return;
  }
  store.set({saved: remove ? saved.filter(s => s.u !== n.u) : [...saved, n]});
  app.render();
}

export function followButton(n, symbol, name) {
  const kept = store.state.saved.some(s => s.u === n.u);
  const tagged = {...n, tags: [...new Set([symbol, ...(n.tags ?? [])])], follow: symbol, followName: name};
  const label = eventKey(n.t) ? 'Follow in News' : 'Save report';
  return button(kept ? 'Remove from saved' : label, () => bookmark(tagged), 'secondary', {'aria-pressed': String(kept)});
}

// Followed reports are stored as bookmarks. Only show newer reports from
// selected sources sharing both a company and a topic. No background push.
function alerts() {
  const tracked = store.state.saved.filter(n => typeof n.follow === 'string' && typeof n.followName === 'string' && eventKey(n.t));
  if (!tracked.length) return null;
  const updates = new Map(), now = Date.now();
  for (const original of tracked) {
    if (original.at < now - WEEK) continue;
    const only = {symbol: original.follow, name: original.followName || store.find('stock:' + original.follow)?.name};
    for (const n of headlines(store, 'all', only, {free: store.state.free})) {
      if (n.at <= original.at || n.at > now || n.u === original.u || phase(n.t) === 'news' || eventKey(n.t) !== eventKey(original.t)) continue;
      if (!store.seen.includes(n.u)) updates.set(n.u, n);
    }
  }
  const list = [...updates.values()].sort((a, b) => b.at - a.at);
  return el('details', {id: 'news-alerts', class: 'card'},
    el('summary', {}, list.length + ' unread possible follow-ups'),
    el('p', {class: 'fine'}, 'Followed for seven days while the app is open. Same ticker and topic can still mean a different event. Saved originals remain bookmarked.'),
    el('ul', {}, list.map(n => story(n))));
}

function calendar() {
  const day = marketDay(Date.now()), DAY = 86_400_000;
  const upcoming = [];
  for (const item of store.state.items) {
    if (item.type !== 'stock') continue;
    const data = store.facts[item.id];
    if (!data) continue;
    const add = (at, label) => {
      if (at >= day && at <= day + 90 * DAY) upcoming.push({at, item, label});
    };
    const dates = data.reports ?? [];
    const future = dates.filter(d => d >= day).sort((a,b) => a - b)[0];
    if (future) add(future, 'Earnings');
    else if (dates.length && Math.max(...dates) >= day - 130 * DAY) {
      const guess = dates.map(d => d + 364 * DAY).filter(d => d >= day).sort((a,b) => a - b)[0];
      if (guess) add(guess, 'Estimated earnings');
    }
    for (const [d] of data.dividends ?? []) add(d, 'Ex-dividend');
    for (const [d] of data.splits ?? []) add(d, 'Split');
  }
  if (!upcoming.length) return null;
  return el('details', {class: 'card', id: 'news-calendar'},
    el('summary', {}, 'Watchlist calendar · next 90 days'),
    el('p', {class: 'fine'}, 'Available dates only. Estimates use last year’s timing. Confirm with the company before trading.'),
    el('ul', {}, upcoming.sort((a,b) => a.at - b.at).map(({at, item, label}) => el('li', {},
      button(dateName(at) + ' · ' + item.symbol + ' · ' + label, () => app.openItem(item.id), 'row')))));
}

const search = searchBox('Search headlines', () => { shown = 40; app.render(); });

export const eventBadge = type => el('span', {class: 'event-badge ' + type}, labels[type]);
const byline = (n, exact) => [n.s, n.k === 'video' ? ' video' : '', ' · ', el('time', {datetime: new Date(n.at).toISOString(), title: when(n.at)}, exact ? when(n.at) : ago(n.at)), isPaid(n) ? el('i', {class: 'paid'}, 'Subscription') : null];
function open(n, exact = false) {
  const type = phase(n.t), cited = citedPublisher(n.t);
  return el('a', {class: `story${store.seen.includes(n.u) ? ' seen' : ''}`, href: n.u, target: '_blank', rel: 'noopener', onclick: e => { store.markSeen(n.u); e.currentTarget.classList.add('seen'); }},
    el('small', {}, type !== 'news' ? [eventBadge(type), ' ', eventKey(n.t) ?? '', ' · ', wording(n.t), ' wording · '] : null, byline(n, exact), officialSource(n) ? ' · Agency source' : cited && cited.toLowerCase() !== n.s.toLowerCase() ? ' · Cites ' + cited : null), el('b', {}, n.t));
}

// Always include the earliest rumor still in the feed, even for a busy ticker.
export function timeline(list, context = null) {
  if (!list.length) return null;
  const events = list.filter(n => phase(n.t) !== 'news'), first = events.findLast(n => phase(n.t) === 'rumor');
  const visible = new Set([...list.slice(0, 2), ...events.slice(0, 2), first]);
  const section = el('section', {class: 'part news timeline'});
  const draw = expanded => {
    const shown = expanded ? list : list.filter(n => visible.has(n));
    section.replaceChildren(el('h3', {}, first ? 'Rumors & news' : 'In the news'),
      ...(first ? [el('p', {class: 'fine'}, 'Earliest rumor here · ', when(first.at), '. Headlines may concern different events. Verify claims with the source.')] : []),
      ...(context ?? []),
      el('ul', {}, shown.map(n => el('li', {}, open(n, true)))),
      ...(list.length > shown.length ? [button(`All ${list.length} headlines`, () => draw(true), 'quiet')] : []));
  };
  draw(false);
  return section;
}

// full adds the save button and the same story from other outlets.
export function story(n, full = false) {
  if (!full) return el('li', {}, open(n));
  const {more, ...plain} = n, kept = store.state.saved.some(s => s.u === n.u);
  const save = button(icon(ICONS.keep), () => bookmark(plain), 'keep',
    {'aria-label': kept ? 'Remove from saved' : 'Save this story', 'aria-pressed': String(kept)});
  return el('li', {}, el('div', {class: 'story-row'}, open(n), save),
    more?.length ? el('details', {class: 'more', id: `more-${n.u}`}, el('summary', {}, `Also from ${more.length === 1 ? more[0].s : `${more.length} others`}`), el('ul', {}, more.map(m => story(m)))) : null);
}

export function newsView() {
  const {newsKind, free} = store.state, query = search.firstChild.value.trim().toLowerCase(), saved = store.news?.items?.length;
  const events = newsKind === 'rumors' || newsKind === 'updates';
  const articles = headlines(store, newsKind, null, {query, free: free && newsKind !== 'saved'});
  const list = events || newsKind === 'saved' ? articles : grouped(articles), age = Date.now() - (store.news?.made ?? 0);
  const note = saved ? `Gathered ${when(store.news.made)}${age > 4 * 3_600_000 && online() ? ', later than usual. New ones will appear once the source catches up.' : '. Full stories need a connection.'}` : null;
  const none = newsKind === 'saved' ? (query ? 'No saved story matches.' : 'Tap the bookmark next to a story to keep it here.')
    : !saved ? (online() ? (news.failed ? "Headlines can't be reached right now. The app will keep trying." : 'Loading headlines.') : 'Headlines will load when you connect.')
      : query ? 'No headline matches.' : newsKind === 'mine' ? 'No recent headlines mention anything on your list.' : free ? 'Nothing free to read here right now.' : 'Nothing recent from your sources. You can turn on more in Settings.';
  const has = k => k === 'rumors' || k === 'updates' || k === 'all' || k === 'mine' || k === 'saved' || k === newsKind || store.news?.items?.some(n => n.k === k);
  return [search,
    !query && (newsKind === 'all' || newsKind === 'mine') ? calendar() : null,
    newsKind === 'saved' || newsKind === 'all' ? alerts() : null,
    newsKind === 'saved' ? el('p', {class: 'fine'}, store.state.saved.length + ' of 100 saved. Search by headline, source or date (YYYY-MM-DD).') : null,
    newsKind !== 'saved' && (news.failed || news.personalFailed || store.news?.failedFeeds) ? el('p', {class: 'notice'},
      news.failed ? 'Refresh failed. Showing saved headlines. ' : '',
      news.personalFailed ? 'Some company news could not refresh. ' : '',
      store.news?.failedFeeds ? store.news.failedFeeds + ' feeds unavailable at last collection.' : '') : null,
    chips('Kind of news', KINDS.filter(([k]) => has(k)), newsKind, k => { store.set({newsKind: k}); shown = 40; scrollTo(0, 0); app.render(); }),
    newsKind === 'saved' ? null : el('label', {class: 'toggle bare'}, el('span', {}, 'Free to read only'), el('input', {type: 'checkbox', checked: free, onchange: e => { store.set({free: e.target.checked}); app.render(); }})),
    events ? el('p', {class: 'fine'}, newsKind === 'rumors' ? 'Unverified reports and speculation flagged by headline wording. Check Updates for announcements or denials.' : 'Announcements, responses and canceled deals flagged by headline wording. Check the source for details.', note ? ' ' + note : '') : null,
    list.length ? el('ul', {class: 'list'}, list.slice(0, shown).map(n => story(n, true))) : el('section', {class: 'empty low'}, el('p', {}, none)),
    list.length > shown ? button('Show more', () => { shown += 40; app.render(); }) : null,
    note && !events && newsKind !== 'saved' ? el('p', {class: 'fine'}, note) : null];
}
