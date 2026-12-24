// Gathers recent headlines into one file. Run by .github/workflows/news.yml every half hour.
//   node tools/publish_news.mjs <output.json> [previous.json]
// Only headlines, sources, times and links are kept. The reading happens on the publisher's own site.
// A source that fails keeps its earlier headlines, so one outage never empties the list.
import {readFileSync, writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {outletOf} from '../js/news.js';

const HOUR = 3_600_000;
const google = 'https://news.google.com/rss/';
const best = (...sites) => encodeURIComponent(`(${sites.map(s => `site:${s}`).join(' OR ')}) (stocks OR markets OR economy OR earnings) when:2d`);
const search = text => `${google}search?q=${encodeURIComponent(text)}&hl=en-US&gl=US&ceid=US:en`;
// Headlines naming the companies the app starts with. A public list, so it says nothing about anyone's own.
const about = (...names) => search(`(${names.map(n => `intitle:"${n}"`).join(' OR ')}) (stock OR shares OR earnings OR sales OR investors) when:3d`);
// Add new sources at the end: saved headlines remember their source by its place in this list.
export const SOURCES = [
  ['The Wall Street Journal', 'news', 'https://feeds.content.dowjones.io/public/rss/RSSMarketsMain'],
  ['MarketWatch', 'news', 'https://feeds.content.dowjones.io/public/rss/mw_topstories'],
  ['The New York Times', 'news', 'https://rss.nytimes.com/services/xml/rss/nyt/Business.xml'],
  ['BBC', 'news', 'https://feeds.bbci.co.uk/news/business/rss.xml'],
  ['The Guardian', 'news', 'https://www.theguardian.com/uk/business/rss'],
  ['Seeking Alpha', 'news', 'https://seekingalpha.com/market_currents.xml'],
  ['Investing.com', 'news', 'https://www.investing.com/rss/news_25.rss'],
  ['Google News', 'news', `${google}headlines/section/topic/BUSINESS?hl=en-US&gl=US&ceid=US:en`],
  ['Google News', 'news', `${google}search?q=stocks+when:1d&hl=en-US&gl=US&ceid=US:en`],
  ['Cointelegraph', 'news', 'https://cointelegraph.com/rss'],
  ['Decrypt', 'news', 'https://decrypt.co/feed'],
  // YouTube refuses GitHub's machines, so videos come from the broadcasters' own pages.
  ['Google News', 'video', search('site:cnbc.com/video (stocks OR markets OR Fed OR earnings OR economy) when:2d')],
  ['Google News', 'video', search('site:bloomberg.com/news/videos (stocks OR markets OR Fed OR earnings OR economy) when:2d')],
  ['Google News', 'video', search('site:finance.yahoo.com/video (stocks OR markets OR Fed OR earnings OR economy) when:2d')],
  ['Hacker News', 'community', `https://hn.algolia.com/api/v1/search_by_date?tags=story&hitsPerPage=300&attributesToRetrieve=title,created_at_i,objectID&attributesToHighlight=none&numericFilters=points%3E20,created_at_i%3E${Math.floor(Date.now() / 1000) - 7 * 86400}`],
  ['Stocktwits', 'community', 'https://api.stocktwits.com/api/2/trending/symbols.json'],
  ['Federal Reserve', 'official', 'https://www.federalreserve.gov/feeds/press_all.xml'],
  ['SEC', 'official', 'https://www.sec.gov/news/pressreleases.rss'],
  // Strong outlets with no open feed of their own, through Google News.
  ['Google News', 'news', `${google}search?q=${best('reuters.com', 'apnews.com', 'ft.com', 'theguardian.com/business')}&hl=en-US&gl=US&ceid=US:en`],
  ['Google News', 'news', `${google}search?q=${best('bloomberg.com', 'cnbc.com', 'barrons.com', 'economist.com')}&hl=en-US&gl=US&ceid=US:en`],
  ['Google News', 'news', about('Apple', 'Google', 'Alphabet', 'Microsoft')],
  ['Google News', 'news', about('Amazon', 'Meta', 'Tesla', 'Nvidia')],
  ['Google News', 'news', about('SpaceX', 'Broadcom', 'Berkshire', 'Walmart')],
  ['Google News', 'news', about('Eli Lilly', 'Exxon', 'NextEra', 'Welltower', 'Southern Copper')],
];
const COMPANY = 20; // from here on, only outlets the app knows by name are kept
const KEEP = {news: 72 * HOUR, video: 72 * HOUR, community: 7 * 24 * HOUR, official: 30 * 24 * HOUR}, MOST = {news: 40, video: 15, community: 20, official: 15};

const NAMED = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' '};
const decode = s => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, e) => {
  if (e[0] !== '#') return NAMED[e.toLowerCase()] ?? all;
  const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : +e.slice(1);
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
});
// Some feeds escape twice, so decode twice. The app shows titles as plain text either way.
const text = s => decode(decode((s ?? '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1'))).replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
const tag = (xml, name) => xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`))?.[1];

function link(raw) {
  try {
    const u = new URL(raw);
    if (u.protocol === 'http:') u.protocol = 'https:';
    if (u.protocol !== 'https:') return null;
    for (const k of [...u.searchParams.keys()]) if (/^(utm_|at_|feed_item)|^mod$/.test(k)) u.searchParams.delete(k);
    return u.href;
  } catch { return null; }
}
// A time with no zone, as Investing.com gives, is UTC.
const time = s => Date.parse(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(s) ? s.replace(' ', 'T') + 'Z' : s);

export function parseFeed(xml, source, kind) {
  return [...xml.matchAll(/<(item|entry)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/g)].map(([, , body]) => {
    let t = text(tag(body, 'title')), s = source;
    const from = source === 'Google News' ? text(tag(body, 'source')) : '';
    if (from) { s = from; if (t.endsWith(` - ${from}`)) t = t.slice(0, -from.length - 3); }
    const u = link(text(tag(body, 'link')) || decode(body.match(/<link[^>]*href="([^"]+)"/)?.[1] ?? ''));
    const tags = source === 'Seeking Alpha' ? [...body.matchAll(/seekingalpha\.com\/symbol\/([A-Z.]{1,6})"/g)].map(m => m[1]) : [];
    return {t, u, s, k: kind, at: time(text(tag(body, 'pubDate') ?? tag(body, 'published') ?? tag(body, 'updated'))), tags};
  });
}

// Hacker News covers everything, so only stories about money and markets are kept.
const MONEY = /\b(stocks?|shares|earnings|inflation|IPO|econom(y|ic|ics)|tariffs?|invest(ors?|ing|ment)|markets?|recession|layoffs|valuation|acqui(re|res|red|sition)|antitrust|interest rates?|Federal Reserve|Nvidia|Bitcoin|crypto|bank(s|ing)?|bonds?|revenue|profits?)\b/i;
const parseHN = json => json.hits.filter(h => MONEY.test(h.title)).map(h => ({t: text(h.title), u: `https://news.ycombinator.com/item?id=${+h.objectID}`, s: 'Hacker News', k: 'community', at: h.created_at_i * 1000, tags: []}));
// One entry for the lot: ten separate ones, always new, would bury the news.
function parseStocktwits(json, now) {
  const top = json.symbols.filter(x => /^[A-Z.]{1,8}$/.test(x.symbol)).slice(0, 8);
  return top.length ? [{t: `Most discussed on Stocktwits: ${top.map(x => `${text(x.title).slice(0, 26).trim()} (${x.symbol})`).join(', ')}`, u: 'https://stocktwits.com/', s: 'Stocktwits', k: 'community', at: now, tags: top.map(x => x.symbol)}] : [];
}

// from = which entry of SOURCES an item came from, so a failed source can keep what it had.
export function merge(batches, previous, now = Date.now()) {
  const seen = new Set(), out = [];
  batches.forEach((batch, from) => {
    const [, kind] = SOURCES[from], list = (batch ?? previous.filter(p => p.from === from))
      .filter(n => n.t && n.t.length <= 300 && n.u && n.at > now - KEEP[kind] && n.at < now + HOUR).sort((a, b) => b.at - a.at);
    let kept = 0;
    for (const n of list) {
      const key = n.t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
      if (kept >= MOST[kind] || seen.has(key)) continue;
      seen.add(key);
      kept++;
      out.push({...n, at: Math.min(n.at, now), from});
    }
  });
  return out.sort((a, b) => b.at - a.at);
}

// Business sections and video pages also carry films, food and football. This keeps what bears on money.
const GENERAL = new Set(['The New York Times', 'BBC', 'The Guardian']);
const MATTERS = /\b(stocks?|shares?|shareholders?|market|markets|earnings|profits?|revenue|sales|inflation|prices?|econom\w*|tariffs?|trade|trading|traders?|invest\w*|recession|layoffs?|jobs?|jobless|unemployment|wages?|merger|deal|acqui\w+|takeover|buyout|antitrust|regulat\w*|rates?|fed|federal reserve|central bank|bank\w*|bonds?|yields?|debt|deficit|budget|tax\w*|dollar|currenc\w+|oil|gas|energy|gold|chips?|semiconductors?|crypto|bitcoin|IPO|C\.?E\.?O\.?s?|billion|trillion|million|exports?|imports?|sanctions|housing|mortgages?|retail\w*|consumers?|growth|GDP|firms?|compan(y|ies)|startups?|supply|factor(y|ies)|manufactur\w*|bankruptcy|funds?|Nvidia|Apple|Google|Alphabet|Amazon|Microsoft|Meta|Tesla|SpaceX|OpenAI|Anthropic|Boeing|Intel|Walmart|Exxon|AI)\b/i;

async function load([source, kind, url], place) {
  const get = async u => {
    const res = await fetch(u, {headers: {'user-agent': 'Mozilla/5.0 (compatible; portfolio-news/1.0)'}, signal: AbortSignal.timeout(40_000)});
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.text();
  };
  let list;
  if (source === 'Hacker News') list = parseHN(JSON.parse(await get(url)));
  else if (source === 'Stocktwits') list = parseStocktwits(JSON.parse(await get(url)), Date.now());
  else list = parseFeed(await get(url), source, kind);
  if (GENERAL.has(source) || kind === 'video') list = list.filter(n => MATTERS.test(n.t));
  if (place >= COMPANY) list = list.filter(n => outletOf(n.s) !== 'other');
  if (!list.length) throw new Error('no headlines');
  return list;
}

async function main(output, previousFile) {
  let previous = [];
  try { previous = JSON.parse(readFileSync(previousFile, 'utf8')).items ?? []; } catch {}
  const results = await Promise.allSettled(SOURCES.map(load));
  results.forEach((r, i) => console.log(`${SOURCES[i][0]} (${SOURCES[i][1]}): ${r.status === 'fulfilled' ? r.value.length : 'FAILED ' + r.reason.message}`));
  const items = merge(results.map(r => r.status === 'fulfilled' ? r.value : null), previous);
  if (!items.length) throw new Error('Nothing to publish');
  const sources = [...new Set(items.map(n => SOURCES[n.from][0]))];
  writeFileSync(output, JSON.stringify({made: new Date().toISOString(), sources, items}));
  console.log(`${items.length} headlines from ${sources.length} sources`);
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) await main(...process.argv.slice(2));
