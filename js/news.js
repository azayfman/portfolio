import {observations} from './journal.js';
// Headlines. Most news sites do not let another web page read their feeds, so tools/publish_news.mjs gathers them on
// GitHub every half hour. With a Finnhub key, the phone also asks for news about the stocks on the list. That request goes
// straight from the phone, so the list itself is never published.
import {companyIndex, citedPublisher, eventKey, phase, WEEK} from './events.js';
import {getJSON, companyNews} from './providers.js';

export const KINDS = [['all', 'All'], ['rumors', 'Rumors'], ['updates', 'Updates'], ['archive', 'Archive'], ['mine', 'My list'], ['news', 'News'], ['video', 'Video'], ['community', 'Community'], ['official', 'Official'], ['saved', 'Saved']];
// A successful download can still contain an old public feed.
export function lateBulletin(made, now=Date.now()) {
  return Number.isFinite(made) && now-made>=90*60_000;
}

const EVERY = 10 * 60_000, OWN_EVERY = 60 * 60_000, OWN_AT_ONCE = 5;

// https://name.github.io/repo/ -> that repository's news-data branch. Anywhere else, a news.json beside the page.
export function feedURL({hostname, pathname}) {
  const owner = hostname.match(/^([a-z0-9-]+)\.github\.io$/i)?.[1];
  return owner ? `https://raw.githubusercontent.com/${owner}/${pathname.split('/')[1] || hostname}/news-data/latest.json` : 'news.json';
}

export function cleanNews(list) {
  if (!Array.isArray(list)) return [];
  return list.filter(n => typeof n?.t === 'string' && n.t.trim() && typeof n.u === 'string' &&
    /^https:\/\//.test(n.u) && URL.canParse(n.u) && Number.isFinite(n.at) && Number.isFinite(new Date(n.at).getTime()) && n.at > 0)
    .map(n => ({t: n.t.slice(0, 300).replace(/^Watch (?=[A-Z])/, ''), u: n.u, s: String(n.s ?? '').slice(0, 60), k: String(n.k), at: n.at, tags: Array.isArray(n.tags) ? n.tags.slice(0, 50).filter(s => typeof s === 'string' && /^[A-Z0-9.-]{1,12}$/.test(s)) : []}));
}

export function createNews({store, url, onChange, now = Date.now}) {
  const news = {failed: false, personalFailed: false, run, stop};
  const retries = new Map();
  let going = null;
  function stop() { going?.abort(); going = null; }
  async function run(force = false) {
    if (going || now() - (store.news?.fetchedAt ?? 0) < (force ? 60_000 : EVERY)) return;
    const mine = going = new AbortController(), old = store.news ?? {items: [], own: {}, fetchedAt: 0}, {key, items} = store.state;
    let next = null;
    try {
      const feed = await getJSON(url, mine.signal);
      if (going !== mine) return;
      const list = cleanNews(feed.items);
      const made = Date.parse(feed.made);
      if (!Number.isFinite(made) || made > now() + 300_000 || made < (old.made ?? 0) ||
          !list.length || list.length !== feed.items.length || list.some(n => n.at > made + 300_000)) throw new Error('Invalid or older news');
      const journal = observations(feed.journal,made);
      const journalMade=Date.parse(feed.journalMade ?? feed.made);
      next = {...old, journal, journalMade:Number.isFinite(journalMade) && journalMade<=made ? journalMade : null,
        journalDelayed:feed.journalCurrent===false || !Number.isFinite(journalMade) || journalMade>made,
        items: list, sources: Array.isArray(feed.sources) ? feed.sources.length : 0,
        failures:Array.isArray(feed.failures) ? [...new Set(feed.failures.filter(n=>typeof n==='string' && n.length<80))].slice(0,50) : [],
        failedFeeds: Number.isInteger(feed.failedFeeds) ? feed.failedFeeds : 0, made};
      news.failed = false;
    } catch { if (going !== mine) return; news.failed = true; }
    if (going !== mine) return;
    const own = {}, age = i => old.own?.[i.id]?.fetchedAt ?? 0;
    for (const i of items) if (key && old.own?.[i.id]) own[i.id] = old.own[i.id];
    const due = key ? items.filter(i => i.type === 'stock' && now() - age(i) > OWN_EVERY && now() >= (retries.get(i.id) ?? 0)).sort((a, b) => age(a) - age(b)).slice(0, OWN_AT_ONCE) : [];
    // Publish validated public news immediately, even when a company
    // endpoint is slow. Keep the old refresh clock until the whole batch
    // commits once, so an interrupted refresh can resume on reconnect.
    if (next && due.length && key === store.state.key) {
      store.news = {...next, own: {...own}};
      onChange();
      if (going !== mine) return;
    }
    for (const i of due) {
      if (store.state.key !== key || !store.state.items.some(x => x.id === i.id)) break;
      try {
        const rows = await companyNews(i.symbol, {key, signal: mine.signal});
        if (going !== mine) return;
        const articles = cleanNews(rows).filter(n => n.at <= now() + 300_000);
        if (articles.length !== rows.length) throw new Error('Invalid company news');
        own[i.id] = {items: articles, fetchedAt: now()};
        retries.delete(i.id);
      } catch (error) {
        if (going !== mine) return;
        retries.set(i.id, now() + 2 * EVERY);
        if (['key', 'limit'].includes(error.kind)) break;
      }
    }
    const current = new Set(store.state.items.map(i => i.id));
    for (const id of Object.keys(own)) if (!current.has(id) || key !== store.state.key) delete own[id];
    for (const id of retries.keys()) if (!key || !current.has(id)) retries.delete(id);
    news.personalFailed = retries.size > 0;
    if (next || due.length || Object.keys(own).length !== Object.keys(old.own ?? {}).length)
      store.saveNews({...(next ?? old), own, fetchedAt: next ? now() : old.fetchedAt});
    going = null;
    onChange();
  }
  return news;
}

// [id, name in Settings, on from the start, names it appears under]. The ones that start on do their own reporting or are
// the official source. The rest mix in opinion, personal finance, reposts or chatter.
export const OUTLETS = [
  ['reuters', 'Reuters', true], ['ap', 'AP News', true, /^(ap news|associated press)/i], ['bloomberg', 'Bloomberg', true], ['wsj', 'The Wall Street Journal', true, /^(the )?wall street journal|^wsj/i],
  ['ft', 'Financial Times', true], ['cnbc', 'CNBC', true], ['nyt', 'The New York Times', true, /^(the )?new york times/i], ['barrons', "Barron's", true], ['economist', 'The Economist', true, /^(the )?economist/i],
  ['bbc', 'BBC', true], ['guardian', 'The Guardian', true, /^(the )?guardian/i], ['fed', 'Federal Reserve', true], ['sec', 'SEC', true, /^sec$/i],
  ['decrypt', 'Decrypt (crypto)', true, /^decrypt/i], ['hn', 'Hacker News (money stories)', true, /^hacker news/i],
  ['nikkei','Nikkei Asia',true,/^nikkei(?: asia)?$/i], ['axios','Axios',true], ['semafor','Semafor',true],
  ['information','The Information',true], ['techcrunch','TechCrunch',true], ['morningstar','Morningstar',true],
  ['prnewswire','PR Newswire',false], ['businesswire','Business Wire',false], ['globe','GlobeNewswire',false],
  ['cointelegraph', 'Cointelegraph (crypto)', false, /^cointelegraph/i], ['marketwatch', 'MarketWatch', false], ['yahoo', 'Yahoo Finance', false, /^yahoo/i], ['investing', 'Investing.com', false],
  ['seekingalpha', 'Seeking Alpha', false], ['stocktwits', 'Stocktwits', false], ['other', 'Everyone else on Google News', false, /^$/],
].map(([id, name, on, test]) => ({id, name, on, test: test ?? new RegExp(`^${name.replace(/[.]/g, '\\.').replace("'", "['\u2019]")}`, 'i')}));
export const outletOf = source => (OUTLETS.find(o => o.test.test(source)) ?? OUTLETS.at(-1)).id;
// Only choices that differ from the starting ones are saved, so later improvements to those still arrive.
const defaults = new Map(OUTLETS.map(o=>[o.id,o.on]));
export const outletOn = (chosen, id) => chosen?.[id] ?? defaults.get(id);

// These usually ask for a subscription. Their videos are mostly free.
const PAID = new Set(['nikkei','information','bloomberg', 'wsj', 'ft', 'nyt', 'barrons', 'economist']);
// Cache only derived article fields, never a user's filters, bookmarks
// or matches. Records become collectible with the feed that owns them.
const metadata = new WeakMap();
function info(n) {
  let data = metadata.get(n);
  if (!data || data.title !== n.t || data.source !== n.s || data.at !== n.at) {
    data = {title:n.t, source:n.s, at:n.at, outlet:outletOf(n.s)};
    metadata.set(n,data);
  }
  return data;
}
export const isPaid = n => n.k !== 'video' && PAID.has(info(n).outlet);
export function articlePhase(n) {
  return info(n).type ??= phase(n.t);
}
export function articleFilter(outlets,free,query='') {
  const terms = query ? query.split(/\s+/) : [];
  return n => {
    const data = info(n);
    if (!outletOn(outlets,data.outlet) || (free && n.k!=='video' && PAID.has(data.outlet))) return false;
    return !terms.length || searchable(n,terms);
  };
}

export function mentions(item) {
  const index = companyIndex([item]);
  return n => index(n).has(item.symbol);
}

const plain = t => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
function searchable(n,terms) {
  const data=info(n), tags=(n.tags ?? []).join(' ');
  if (data.tags !== tags) {
    data.tags=tags;
    data.text=(n.t + ' ' + n.s + ' ' + tags + ' ' + new Date(n.at).toISOString().slice(0,10)).toLowerCase();
  }
  return terms.every(w=>data.text.includes(w));
}

function feedItems(store,free,query) {
  const own = [];
  if (store.state.key && store.news?.own) {
    const current=new Set(store.state.items.map(i=>i.id));
    for (const [id,batch] of Object.entries(store.news.own)) {
      if (current.has(id)) for (const n of batch.items) own.push(n);
    }
  }
  return own.concat(store.news?.items ?? []).filter(articleFilter(store.state.outlets,free,query));
}
const normalized = n => info(n).plain ??= plain(n.t);
export function headlines(store, kind = 'all', only = null, {query = '', free = false, sources = false} = {}) {
  if (kind === 'saved') {
    const terms=query.split(/\s+/);
    return cleanNews(store.state.saved).filter(n => !query || searchable(n, terms)).sort((a,b) => b.at-a.at);
  }
  let list = feedItems(store,free,query);
  if (only) { const about = mentions(only); list = list.filter(about); }
  else if (kind === 'mine') {
    const index = companyIndex(store.state.items.map(i => ({...i, name: store.nameOf(i)})));
    list = list.filter(n => index(n).size);
  }
  else if (kind === 'rumors') list = list.filter(n => articlePhase(n) === 'rumor');
  else if (kind === 'updates') list = list.filter(n => !['news', 'rumor'].includes(articlePhase(n)));
  else if (kind !== 'all') list = list.filter(n => n.k === kind);
  const seen = new Set();
  return list.sort((a, b) => b.at - a.at).filter(n => {
    const k = (sources ? n.s.toLowerCase() + ':' : '') + normalized(n);
    return !seen.has(k) && seen.add(k);
  });
}

// Classify the feed once, then check only the requested topics against
// each saved company. Retain earlier duplicates because per-company title
// deduplication precedes the named-company and event checks in headlines.
export function followedUpdates(store,tracked,now=Date.now()) {
  const active=tracked.filter(n=>n.at>=now-WEEK).map(n=>({original:n, topic:eventKey(n.t)}));
  if (!active.length) return [];
  const byTopic=new Map(active.map(a=>[a.topic,[]])), copies=new Map();
  const updates=new Map(), read=new Set(store.seen);
  for (const n of feedItems(store,store.state.free).sort((a,b)=>b.at-a.at)) {
    if (n.at<=now-WEEK) break;
    const key=normalized(n);
    if (!copies.has(key)) copies.set(key,[]);
    const prior=copies.get(key);
    if (n.at<=now && !read.has(n.u) && articlePhase(n)!=='news') {
      byTopic.get(eventKey(n.t))?.push({n,prior,count:prior.length});
    }
    prior.push(n);
  }
  for (const {original,topic} of active) {
    const list=byTopic.get(topic);
    if (!list.length) continue;
    const symbol=original.follow, name=original.followName||store.find('stock:'+symbol)?.name;
    const named=mentions({symbol,name});
    for (const {n,prior,count} of list) {
      if (n.at<=original.at) break;
      if (n.u===original.u || !named({t:n.t})) continue;
      if (!count || !prior.slice(0,count).some(named)) updates.set(n.u,n);
    }
  }
  return [...updates.values()].sort((a,b)=>b.at-a.at);
}

// The same story from several outlets becomes one entry, led by one that is free to read, with the others under "more".
const COMMON = new Set('about after again against amid and are but can could from has have here how into its more new not now off over says than that the their them these they this top what when where why will with year'.split(' '));
const gist = t => new Set((t.toLowerCase().replace(/\bu\.s\./g, 'us').match(/[a-z0-9]{2,}/g) ?? []).filter(w => !COMMON.has(w)).map(w => w.length > 4 ? w.replace(/(ing|ed|es|s)$/, '') : w));
const windowMs = 36 * 3_600_000;
const overlap = (shared, a, b) => shared >= 4 && shared / Math.min(a.size, b.size) >= .6;
export function bundle(list) {
  const out = [], byType = new Map();
  for (const n of list) {
    const words = gist(n.t);
    if (n.k === 'community' || words.size < 4) {
      out.push({all:[n]});
      continue;
    }
    const type = articlePhase(n);
    if (!byType.has(type)) byType.set(type, new Map());
    const index = byType.get(type);
    // Count shared terms only for plausible matches. Index just the first
    // article of each bundle, and prefer the earliest qualifying bundle
    // regardless of the order in which the words occur.
    let same;
    const counts = new Map();
    for (const word of words) {
      const groups = index.get(word);
      if (!groups) continue;
      for (const g of groups) {
        if (same && same.order <= g.order) break;
        if (!(Math.abs(g.at - n.at) < windowMs)) continue;
        const shared = (counts.get(g) ?? 0) + 1;
        counts.set(g, shared);
        if (overlap(shared, words, g.words) && !g.all.some(x => x.s === n.s)) same = g;
      }
    }
    if (same) same.all.push(n);
    else {
      const group = {words, order:out.length, at:n.at, all:[n]};
      out.push(group);
      for (const word of words) {
        if (!index.has(word)) index.set(word, []);
        index.get(word).push(group);
      }
    }
  }
  return out.map(({all}) => { const lead = all.find(n => !isPaid(n)) ?? all[0]; return {...lead, more: all.filter(n => n !== lead)}; });
}

// Preserve article IDs and other meaningful parameters. Referral tags,
// fragments and query ordering do not establish a second piece of evidence.
export function evidenceKey(raw) {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:') return null;
    url.hash = '';
    for (const key of [...url.searchParams.keys()])
      if (/^(?:utm_.*|fbclid|gclid|mc_cid|mc_eid|msclkid)$/i.test(key)) url.searchParams.delete(key);
    url.searchParams.sort();
    return url.href;
  } catch { return null; }
}

// Combine all overlapping groups, including a repost bridging two clusters.
function similar(a,b) {
  if (a.n.k === 'community' || b.n.k === 'community' || !(Math.abs(a.n.at-b.n.at) < windowMs)) return false;
  if ((a.type ??= phase(a.n.t)) !== (b.type ??= phase(b.n.t))) return false;
  const left = a.words ??= gist(a.n.t), right = b.words ??= gist(b.n.t);
  let shared=0;
  for (const word of left) if (right.has(word)) shared++;
  return overlap(shared,left,right);
}
export function reportingGroups(list) {
  const groups = [];
  const source = s => {
    const id=outletOf(s);
    return id==='other' ? String(s ?? '').toLowerCase().trim() : id;
  };
  for (const n of list) {
    const row = {n, url:evidenceKey(n.u), from:source(citedPublisher(n.t) ?? n.s),
      outlet:source(n.s), text:plain(n.t)};
    const matches = groups.filter(g => g.some(other =>
      (row.url && other.url === row.url) || other.from === row.from ||
      other.outlet === row.outlet || row.text === other.text || similar(row, other)));
    for (const group of matches) groups.splice(groups.indexOf(group),1);
    groups.push([row,...matches.flat()]);
  }
  return groups.map(g => g.map(row => row.n));
}

export function officialSource(n) {
  if (n.k !== 'official') return false;
  try {
    const url = new URL(n.u);
    return url.protocol === 'https:' && !url.username && !url.password &&
      /^(?:www\.)?(?:sec|federalreserve)\.gov$/.test(url.hostname);
  } catch { return false; }
}

export function ago(ms, now = Date.now()) {
  const m = Math.max(0, Math.round((now - ms) / 60_000));
  return m < 1 ? 'Just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} hr ago` : `${Math.round(m / 1440)} ${m < 2160 ? 'day' : 'days'} ago`;
}
