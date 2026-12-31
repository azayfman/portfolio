// Gathers recent headlines into one file. Run by .github/workflows/news.yml every half hour.
//   node tools/publish_news.mjs <output.json> [previous.json]
// Only headlines, sources, times and links are kept. The reading happens on the publisher's own site.
// A source that fails keeps its earlier headlines, so one outage never empties the list.
import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {trials} from './rumor_trials.mjs';
import {readScan} from '../js/signals.js';
import {citation} from '../js/journal.js';
import {companyIndex, phase, WEEK} from '../js/events.js';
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
// Separate searches for early reports and later developments. All are
// public, market-wide searches. No personal watchlist enters the workflow.
const EVENTS = SOURCES.length;
const press = '(site:reuters.com OR site:bloomberg.com OR site:wsj.com OR site:ft.com OR site:cnbc.com)';
const finance = '(site:finance.yahoo.com OR site:seekingalpha.com OR site:marketwatch.com OR site:investing.com OR site:barrons.com)';
for (const query of [
  `${press} ("in talks" OR "sources say" OR "is said to" OR "weighs" OR "considers" OR "nears") (deal OR shares OR takeover OR investment OR merger OR sale)`,
  `${press} (intitle:talks OR intitle:weighs OR intitle:explores OR intitle:considers OR intitle:nears OR intitle:reportedly OR intitle:sources)`,
  `${press} ("reportedly" OR "people familiar" OR "in talks" OR "said to" OR "report says") (AI OR chip OR partnership OR contract OR launch OR licensing OR investment)`,
  `${finance} ("reportedly" OR "rumors" OR "in talks" OR "speculation" OR "rumored" OR "takeover chatter") (shares OR deal OR acquisition OR merger OR buyout)`,
  '("in talks" OR "weighs sale" OR "explores sale" OR "considering bid" OR "takeover interest" OR "approached") (company OR takeover OR acquisition OR stock OR merger)',
  '(intitle:rumor OR intitle:rumors OR intitle:rumored OR intitle:reportedly OR intitle:leaked) (Apple OR Nvidia OR Tesla OR Microsoft OR Google OR Amazon OR Meta) -sports',
  '("denies" OR "calls off" OR "talks collapse" OR "ends talks" OR "not in talks") (deal OR talks OR merger OR takeover OR rumors)',
  '("agrees to buy" OR "signs definitive agreement" OR "to acquire" OR "confirms talks" OR "announces merger") (shares OR buyout OR acquisition OR deal)',
  `${press} ("denies" OR "talks end" OR "no plans" OR "announces" OR "agrees to buy" OR "to acquire" OR "confirms") (company OR shares OR acquisition OR merger OR investment OR takeover)`,
]) SOURCES.push(['Google News', 'news', search(query + ' when:7d')]);
const DIRECT = SOURCES.length;
SOURCES.push(
  ['The Wall Street Journal','news','https://feeds.content.dowjones.io/public/rss/WSJcomUSBusiness'],
  ['TechCrunch','news','https://techcrunch.com/category/startups/feed/']
);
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
    if (u.protocol !== 'https:' || u.username || u.password) return null;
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
  const keyOf = n => n.s.toLowerCase() + ':' + n.t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  const original = new Map(previous.map(n => [keyOf(n), n.at]));
  batches.forEach((batch, from) => {
    const [, kind] = SOURCES[from], prior = previous.filter(p => p.from === from);
    // Keep the initial report even if it rolls out of an RSS feed after an
    // update. Bound the extra history independently from ordinary stories.
    const event = n => kind === 'news' && phase(n.t) !== 'news';
    const list = (batch ? [...batch, ...prior.filter(event)] : prior)
      .filter(n => n.t && n.t.length <= 300 && n.u && n.at > now - (event(n) ? WEEK : KEEP[kind]) && n.at <= now + 300_000)
      .map(n => event(n) ? {...n, at: Math.min(n.at, original.get(keyOf(n)) ?? now)} : n)
      .filter(n => !event(n) || n.at > now - WEEK).sort((a, b) => b.at - a.at);
    let kept = 0, reports = 0;
    for (const n of list) {
      const key = keyOf(n);
      if (seen.has(key)) continue;
      if (event(n)) { if (reports++ >= 40) continue; }
      else if (kept++ >= MOST[kind]) continue;
      seen.add(key);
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
  if (place === DIRECT || GENERAL.has(source) || kind === 'video') list = list.filter(n => MATTERS.test(n.t));
  if (place >= COMPANY && place < DIRECT) list = list.filter(n => outletOf(n.s) !== 'other');
  if (place >= EVENTS && place < DIRECT) list = list.filter(n => phase(n.t) !== 'news' && (MATTERS.test(n.t) || /\b(stake|buy|bid|offer|partnership|contract|licensing|product|IPO|cooperation)\b/i.test(n.t)));
  if (!list.length && place < EVENTS) throw new Error('no headlines');
  return list;
}

// An optional read, separate from the much smaller routine news refresh.
// Retain only the public headline, link, publisher, date and ticker metadata.
export function eventArchive(previous, items, stocks, now=Date.now()) {
  if (!Array.isArray(previous)) throw Error('Invalid headline archive');
  const rows=new Map(), index=companyIndex(stocks);
  for (const n of [...previous,...items]) {
    const source=citation(n,now);
    if (!source || source.at<=now-180*86400000 || !['news','official'].includes(n.k) || phase(n.t)==='news') continue;
    const key=n.s.toLowerCase()+':'+n.t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu,'');
    const old=rows.get(key);
    // Keep repeats that are far apart, including periodic earnings reports.
    const id=old && Math.abs(old.at-source.at)>WEEK ? key+':'+Math.floor(source.at/WEEK) : key;
    const prior=rows.get(id);
    if (prior && prior.at<=source.at) continue;
    const tags=Array.isArray(n.tags) ? n.tags.filter(t=>typeof t==='string' && /^[A-Z0-9.-]{1,12}$/.test(t)) : [];
    rows.set(id,{...source,k:n.k,tags:[...new Set([...tags,...index({t:n.t})])].slice(0,50)});
  }
  return {made:new Date(now).toISOString(),limited:rows.size>6000,
    items:[...rows.values()].sort((a,b)=>b.at-a.at).slice(0,6000)};
}

// Keep feed slot numbers stable. Limit concurrent requests to each host,
// and avoid repeatedly hitting an endpoint that has already rate limited us.
export async function collect(sources, fetchFeed=load, pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))) {
  const queues=new Map(), results=[];
  for (const [i,source] of sources.entries()) {
    const host=new URL(source[2]).hostname;
    if (!queues.has(host)) queues.set(host,[]);
    queues.get(host).push(i);
  }
  await Promise.all([...queues.values()].map(async queue=>{
    let limited=false, retries=2;
    async function next(){
      while(queue.length) {
        const i=queue.shift();
        try {
          if (limited) throw Error('Rate limited');
          let value;
          try { value=await fetchFeed(sources[i],i); }
          catch(error) {
            // A transient connection failure on one search should not lose
            // all its new stories. Bound retry traffic per host, even on outages.
            if (limited || retries<=0 || !(error.name==='TimeoutError' ||
                /^(fetch failed|HTTP (408|500|502|503|504))$/.test(error.message))) throw error;
            retries--;
            await pause(1250);
            if (limited) throw error;
            value=await fetchFeed(sources[i],i);
          }
          results[i]={status:'fulfilled',value};
        } catch(reason) {
          if (reason.message==='HTTP 429') limited=true;
          results[i]={status:'rejected',reason};
        }
      }
    }
    await Promise.all([next(),next()]);
  }));
  return results;
}

async function main(output, previousFile, scanFile, archiveFile, archiveOutput) {
  const prior = previousFile && existsSync(previousFile) ? JSON.parse(readFileSync(previousFile, 'utf8')) : {};
  const previous = prior.items ?? [];
  const results = await collect(SOURCES);
  results.forEach((r, i) => console.log(`${SOURCES[i][0]} (${SOURCES[i][1]}): ${r.status === 'fulfilled' ? r.value.length : 'FAILED ' + r.reason.message}`));
  const failedFeeds = results.filter(r => r.status === 'rejected').length;
  if (failedFeeds === results.length) throw new Error('Every feed failed. Keeping the prior publication.');
  const failures=results.flatMap((r,i)=>r.status==='rejected' ? [SOURCES[i][0]] : []);
  const items = merge(results.map(r => r.status === 'fulfilled' && r.value.length ? r.value : null), previous);
  if (!items.length) throw new Error('Nothing to publish');
  const sources = [...new Set(items.map(n => SOURCES[n.from][0]))];
  let journal = prior.journal ?? [], stocks=[], journalCurrent=false;
  if (scanFile && existsSync(scanFile)) {
    try {
      const scan = readScan(JSON.parse(readFileSync(scanFile, 'utf8')));
      stocks=scan.stocks;
      journal = trials(journal, items, scan, Date.now());
      journalCurrent=true;
    } catch (err) { console.warn('Keeping previous rumor journal', err.message); }
  }
  if (archiveOutput) {
    const existing=archiveFile && existsSync(archiveFile) ? JSON.parse(readFileSync(archiveFile,'utf8')).items : previous;
    const archive=eventArchive(existing,items,stocks);
    writeFileSync(archiveOutput,JSON.stringify(archive));
    console.log(archive.items.length+' archived event headlines');
  }
  const made=new Date().toISOString();
  const journalMade=journalCurrent ? made : prior.journalMade ?? prior.made ?? null;
  if (!journalCurrent) console.warn('::warning::Rumor journal did not refresh. Retaining earlier observations.');
  writeFileSync(output, JSON.stringify({journal,journalMade,journalCurrent,made,sources,failedFeeds,failures,items}));
  console.log(`${items.length} headlines from ${sources.length} sources`);
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) await main(...process.argv.slice(2));
