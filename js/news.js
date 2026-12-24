// Headlines. Most news sites do not let another web page read their feeds, so tools/publish_news.mjs gathers them on
// GitHub every half hour. With a Finnhub key, the phone also asks for news about the stocks on the list. That request goes
// straight from the phone, so the list itself is never published.
import {getJSON, companyNews} from './providers.js';

export const KINDS = [['all', 'All'], ['mine', 'My list'], ['news', 'News'], ['video', 'Video'], ['community', 'Community'], ['official', 'Official']];
const EVERY = 10 * 60_000, OWN_EVERY = 60 * 60_000, OWN_AT_ONCE = 5;

// https://name.github.io/repo/ -> that repository's news-data branch. Anywhere else, a news.json beside the page.
export function feedURL({hostname, pathname}) {
  const owner = hostname.match(/^([a-z0-9-]+)\.github\.io$/i)?.[1];
  return owner ? `https://raw.githubusercontent.com/${owner}/${pathname.split('/')[1] || hostname}/news-data/latest.json` : 'news.json';
}

export function cleanNews(list) {
  if (!Array.isArray(list)) return [];
  return list.filter(n => typeof n?.t === 'string' && n.t && /^https:\/\//.test(n.u) && Number.isFinite(n.at))
    .map(n => ({t: n.t.slice(0, 300), u: n.u, s: String(n.s ?? '').slice(0, 60), k: String(n.k), at: n.at, tags: Array.isArray(n.tags) ? n.tags.map(String) : []}));
}

export function createNews({store, url, onChange, now = Date.now}) {
  const news = {failed: false, run, stop};
  let going = null;
  function stop() { going?.abort(); going = null; }
  async function run(force = false) {
    if (going || now() - (store.news?.fetchedAt ?? 0) < (force ? 60_000 : EVERY)) return;
    const mine = going = new AbortController(), old = store.news ?? {items: [], own: {}, fetchedAt: 0}, {key, items} = store.state;
    let next = null;
    try {
      const feed = await getJSON(url, mine.signal), list = cleanNews(feed.items);
      if (list.length) next = {...old, items: list, sources: Array.isArray(feed.sources) ? feed.sources.length : 0, made: Date.parse(feed.made) || now()};
      news.failed = !list.length;
    } catch { news.failed = true; }
    if (going !== mine) return;
    const own = {}, age = i => old.own?.[i.id]?.fetchedAt ?? 0;
    for (const i of items) if (old.own?.[i.id]) own[i.id] = old.own[i.id];
    const due = key ? items.filter(i => i.type === 'stock' && now() - age(i) > OWN_EVERY).sort((a, b) => age(a) - age(b)).slice(0, OWN_AT_ONCE) : [];
    for (const i of due) {
      try { own[i.id] = {items: cleanNews(await companyNews(i.symbol, {key, signal: mine.signal})), fetchedAt: now()}; } catch { break; }
      if (going !== mine) return;
    }
    if (next || due.length) store.saveNews({...(next ?? old), own, fetchedAt: next ? now() : old.fetchedAt});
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
  ['cointelegraph', 'Cointelegraph (crypto)', false, /^cointelegraph/i], ['marketwatch', 'MarketWatch', false], ['yahoo', 'Yahoo Finance', false, /^yahoo/i], ['investing', 'Investing.com', false],
  ['seekingalpha', 'Seeking Alpha', false], ['stocktwits', 'Stocktwits', false], ['other', 'Everyone else on Google News', false, /^$/],
].map(([id, name, on, test]) => ({id, name, on, test: test ?? new RegExp(`^${name.replace(/[.]/g, '\\.').replace("'", "['\u2019]")}`, 'i')}));
export const outletOf = source => (OUTLETS.find(o => o.test.test(source)) ?? OUTLETS.at(-1)).id;
// Only choices that differ from the starting ones are saved, so later improvements to those still arrive.
export const outletOn = (chosen, id) => chosen?.[id] ?? OUTLETS.find(o => o.id === id).on;

// Names a company is better known by in headlines.
const ALSO = {GOOGL: 'Google', GOOG: 'Google', XOM: 'Exxon', NEE: 'NextEra', 'BRK.B': 'Berkshire', LLY: 'Lilly', ETH: 'Ether'};

const FILLER = /\b(incorporated|inc|corporation|corp|company|co|limited|ltd|plc|class [a-c]|cl [a-c]|holdings?|group|platforms|technolog(y|ies)|the|etf|trust|fund|index|common stock|com|nv|sa|ag|adr)\b\.?/gi;
const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Symbols that are also everyday words in a headline. They still match as $NOW or (NOW).
const WORDS = new Set('AI ALL ANY ARE BIG CAN CEO CFO DAY EPS ETF EV FED FOR FUN GDP HAS HE IPO IT KEY LOW MAIN NEW NOW ON ONE OPEN OUT PLAY REAL SEC SEE SO TWO UK US USA WELL YOU'.split(' '));

export function mentions(item) {
  const {symbol} = item, s = escape(symbol), name = (item.name ?? '').replace(FILLER, ' ').replace(/[\s,.-]+$/, '').replace(/\s+/g, ' ').trim();
  const tests = [new RegExp(`(\\$|\\()${s}\\b`)];
  if (symbol.length > 2 && !WORDS.has(symbol)) tests.push(new RegExp(`(^|[^\\w$])${s}(?!\\w)`));
  if (name.length > 3) tests.push(new RegExp(`(^|[^\\w])${escape(name).replace(/[ -]/g, '[ -]')}(?!\\w)`, 'i'));
  if (Object.hasOwn(ALSO, symbol)) tests.push(new RegExp(`(^|[^\\w])${ALSO[symbol]}(?!\\w)`));
  return n => n.tags.includes(symbol) || tests.some(t => t.test(n.t));
}

const plain = t => t.toLowerCase().replace(/[^a-z0-9]+/g, '');
export function headlines(store, kind = 'all', only = null) {
  const own = Object.values(store.news?.own ?? {}).flatMap(o => o.items), seen = new Set();
  const wanted = (store.news?.items ?? []).filter(n => outletOn(store.state.outlets, outletOf(n.s)));
  // Finnhub's news about someone's own stocks is shown whoever wrote it.
  let list = [...own, ...wanted].filter(n => { const k = plain(n.t); return !seen.has(k) && seen.add(k); });
  if (only) { const about = mentions(only); list = list.filter(about); }
  else if (kind === 'mine') { const tests = store.state.items.map(mentions); list = list.filter(n => tests.some(t => t(n))); }
  else if (kind !== 'all') list = list.filter(n => n.k === kind);
  return list.sort((a, b) => b.at - a.at);
}

export function ago(ms, now = Date.now()) {
  const m = Math.max(0, Math.round((now - ms) / 60_000));
  return m < 1 ? 'Just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} hr ago` : `${Math.round(m / 1440)} ${m < 2160 ? 'day' : 'days'} ago`;
}
