// Classify the wording of a headline. A source can report a rumor, contradict
// an earlier report, or cover an entirely different deal involving the same firm.
export const WEEK = 7 * 86_400_000;
export const labels = {
  rumor: 'Rumor', denial: 'Denial', ended: 'Talks or deal off', talks: 'Talks acknowledged',
  announcement: 'Announcement', comment: 'No comment', news: 'News',
};
const subject = /\b(talks?|takeover|buyout|merg(?:e|er)|acquir\w*|acquisition|sale|stake|buy(?:ing)?|bid|offer|investment|deal|partnership|contract|agreement|ipo|rumou?rs?|speculation|reports?|plans?|launch\w*|product|results|dividend|buyback|earnings|guidance|approval|layoffs?|outlook)\b/i;
const denial = /\b(den(?:y|ies|ied)|refutes?|dismiss(?:es|ed)|debunks?|rules? out|ruled out|unfounded|baseless|no truth|no plans|no (?:such )?talks|not (?:currently )?(?:in talks|pursuing|considering|planning|for sale)|(?:will not|won['’]t) (?:buy|bid|acquire|merge))\b/i;
const stopped = /\b(talks? (?:have |are )?(?:off|end(?:s|ed)?|collaps\w*|break down|broke down|fall apart|fail\w*)|(?:ends?|ended|halts?|calls? off|called off|abandons?|terminated?|terminates?|scraps?|rejects?|withdraws?|drops?) (?:\w+ ){0,4}(?:offer|talks|deal|bid|merger|takeover|acquisition)|walks? away from|deal (?:falls through|collapses|called off))\b/i;
const report = /\b(rumou?rs?|rumou?red|rumblings|reportedly|unconfirmed|said to|sources? (?:say|says|said|tell|told)|according to (?:people|sources)|people familiar|report says|reports? suggest|(?:deal|takeover|merger|buyout|market) (?:chatter|speculation|buzz)|(?:merger|buyout|takeover) talk|(?:potential|possible) (?:takeover|buyout|merger|bid)|(?:in|holds?|held|enters?|opens?|resumes?) (?:early |preliminary |advanced |exclusive |merger |sale )*talks|(?:weighs?|explores?|consider(?:s|ing)?|nears?|mulls?) (?:\w+ ){0,4}(?:sale|bid|deal|offer|investment|acquisition|takeover|buyout|merger|ipo|selling|buying)|(?:leaked|leak reveals) (?:plans?|images?|details?|design|specs?))\b|^report:|[,–—-]\s*(?:sources?|report)$/i;
const announcement = /\b(announces?|announced|confirms?|confirmed|unveils?|agrees? to (?:buy|acquire|sell|merge|invest)|signs? (?:a |an )?(?:definitive |merger )?(?:agreement|deal|contract)|(?:completes?|closes?) (?:\w+ ){0,3}(?:acquisition|merger|deal|takeover)|receives? (?:\w+ ){0,3}(?:bid|offer)|launches?)\b/i;

// An attributed report about an announcement is still second-hand. Only
// recognize a named publisher in a citation, never the issuer in "X reports".
const publisher = "(Reuters|Bloomberg|Nikkei(?: Asia)?|Valor(?: Econômico)?|WSJ|(?:The )?Wall Street Journal|FT|Financial Times|CNBC|AP News|Associated Press|Axios|The Information|Semafor|The New York Times|NYT)";
const attribution = [
  new RegExp('(?:according to|citing|via|as reported by) (?:a report (?:from|by) )?' + publisher + '\\b', 'i'),
  new RegExp('(?:^|[,;:–—-]\\s*)' + publisher + '(?:\\s+(?:reports?|says|has reported)\\b|\\s*:|\\s*$)', 'i'),
];
export function citedPublisher(title) {
  for (const pattern of attribution) {
    const name = pattern.exec(title)?.[1];
    if (name) return /^(?:the )?wall street journal|^wsj$/i.test(name) ? 'WSJ'
      : /^FT$|^financial times$/i.test(name) ? 'Financial Times'
      : /^nyt$|^the new york times$/i.test(name) ? 'The New York Times'
      : /^nikkei/i.test(name) ? 'Nikkei' : /^valor/i.test(name) ? 'Valor' : name;
  }
  return null;
}

export function phase(title) {
  if (/\b(transfer rumou?rs?|nfl|nba|mlb|nhl|trade deadline|draft pick|free agency|peace talks|ceasefire|talks to (?:cnbc|bloomberg|reuters))\b/i.test(title)) return 'news';
  // Recommendations to retail readers are not corporate acquisitions.
  if (/\b(?:stocks?|shares?|etfs?|funds?|investments?)\s+(?:you\s+(?:should|could|might)|to)\s+(?:consider|think about)\s+buying\b/i.test(title) ||
      /\b(?:should you|why (?:i|you) (?:would|should)|why investors should) consider buying\b/i.test(title)) return 'news';
  const relevant = subject.test(title);
  if (relevant && citedPublisher(title) && (report.test(title) || announcement.test(title) || stopped.test(title) || /\b(?:to (?:acquire|merge|buy|sell)|plans?|deal|stake|takeover|bid)\b/i.test(title))) return 'rumor';
  // Qualifiers apply even when the headline also contains a definitive verb.
  const tentative = /\b(could|might|may|expected to|would|set to|to announce|to confirm)\b|\?/i.test(title);
  if (/\b(reportedly|unconfirmed|said to|sources? (say|says|said|tell|told)|according to (people|sources)|people familiar|report says)\b|^report:|[,–—-]\s*(sources?|report)$/i.test(title)) return 'rumor';
  if (tentative) return report.test(title) || stopped.test(title) ? 'rumor' : 'news';
  if (relevant && /\b(no comment|declin(?:es?|ed) to comment|refuses? to comment|neither confirms? nor denies?|won['’]t comment)\b/i.test(title)) return 'comment';
  if (relevant && (denial.test(title) || /\brejects? (?:\w+ ){0,3}(?:rumou?rs?|reports?)\b/i.test(title))) return 'denial';
  if (stopped.test(title)) return 'ended';
  if (/\b(?:acknowledges?|confirms?|confirmed) (?:\w+ ){0,3}talks\b/i.test(title)) return 'talks';
  if (relevant && /\b(?:announces?|confirms?|signs?) (?:a |an |the )?(?:definitive |binding )?(?:agreement|merger|acquisition|deal|takeover)\b/i.test(title)) return 'announcement';
  if (/\b(?:analysts?|investors?|traders?) (?:consider|considers|weigh|weighs) buying\b/i.test(title)) return 'news';
  if (report.test(title)) return 'rumor';
  if (relevant && (announcement.test(title) || /\bto (?:acquire|merge with)\b/i.test(title))) return 'announcement';
  return 'news';
}

// A report of a denial, failed negotiation or no comment may be worth
// reading. It is not a fresh lead for the paper entry rule.
export function rumorLead(title) {
  return phase(title)==='rumor' && !!eventKey(title) && !denial.test(title) && !stopped.test(title) &&
    !/\b(?:no comment|declin(?:es?|ed) to comment|refuses? to comment|won['’]t comment|neither confirms? nor denies?|rejects? (?:\w+ ){0,3}(?:rumou?rs?|reports?)|cools? (?:takeover|merger) talk|denials?|debunked|false rumou?rs?)\b/i.test(title);
}

export const aliases = {COIN: 'Coinbase', CBOE: 'Cboe', GOOGL: 'Google', GOOG: 'Google', XOM: 'Exxon', NEE: 'NextEra', 'BRK.B': 'Berkshire', LLY: 'Lilly',
  ETH: 'Ether', TM: 'Toyota', HMC: 'Honda', JD: 'JD', TSM: 'TSMC', DIS: 'Disney', SMFG: 'SMFG', F: 'Ford',
  IBM: 'IBM', AMD: 'AMD', JPM: 'JPMorgan', APO: 'Apollo', BAC: 'Bank of America', GS: 'Goldman Sachs', PEP: 'Pepsi', UNH: 'UnitedHealth'};
const words = s => (s ?? '').toLowerCase().match(/[a-z0-9]+/g) ?? [];
const suffixes = /(?:\s+(?:incorporated|inc|corp(?:oration)?|company|co|limited|ltd|plc|class [a-c]|cl [a-c]|holdings?|group|platforms|com|nv|sa|ag|adr|se|common stock))+$/;
const ambiguous = new Set(('target block gap snap arm united news international capital trade global first western china national service southern gold range core advance energy realty stocks digital toast rocket health champion popular shift wells state future spectrum right principal clean compass power bloom everest progressive best life crown ball summit square rally evergreen american public monday paramount ' +
  'match founder quantum bill nasdaq happen stride bullish trip bancorp strategy grab post liberty edge next choice standard car cases home stock earnings visa').split(' '));
const bare = new Set('AAPL GOOGL GOOG NVDA MSFT AMZN TSLA TSM AVGO META JPM UNH LLY WMT XOM ORCL NFLX PLTR INTC UBER DIS MSTR SBUX AMGN ADBE QCOM PYPL AMD IBM'.split(' '));

// Index names once per scan. Avoid matching arbitrary uppercase words as
// symbols (AI, NOW, LOW), or counting a ticker twice in the same story.
export function companyIndex(stocks) {
  const byName = new Map(), symbols = new Set();
  for (const {name, symbol} of stocks) {
    symbols.add(symbol);
    const full = words(name).join(' ').replace(/^the /, ''), short = full.replace(suffixes, '');
    const alias = Object.hasOwn(aliases, symbol) ? aliases[symbol].toLowerCase() : null;
    const names = [full, short, alias, short.replace(/ (?:etf|trust|technologies|technology)$/, '')];
    for (const key of new Set(names)) {
      if (!key || (key.length < 4 && key !== alias) || (ambiguous.has(key) && !['visa', 'target'].includes(key))) continue;
      const start = key.split(' ')[0];
      if (!byName.has(start)) byName.set(start, []);
      byName.get(start).push({key, symbol, length: key.split(' ').length});
    }
  }
  // Require a ticker for duplicate legal names, except known share classes.
  for (const [start, entries] of byName) {
    byName.set(start, entries.filter(a => !entries.some(b => a.key === b.key && a.symbol !== b.symbol &&
      !['GOOG', 'GOOGL'].includes(a.symbol))));
  }
  return n => {
    const hits = new Set((n.tags ?? []).filter(t => symbols.has(t)));
    for (const s of n.t.match(/\b[A-Z]{3,5}\b/g) ?? []) if (bare.has(s) && symbols.has(s)) hits.add(s);
    for (const [match, s] of n.t.matchAll(/(?:\$|\(|\b(?:NYSE|NASDAQ|AMEX):\s*)([A-Z]{1,5}(?:\.[A-Z])?)\b/g)) if (symbols.has(s) && !['(AI', '(GDP', '(EPS', '(IPO', '(ETF', '(US', '(CEO', '(EV'].includes(match)) hits.add(s);
    const tokens = words(n.t);
    tokens.forEach((word, i) => {
      for (const {key, symbol, length} of byName.get(word) ?? []) {
        if (symbol==='JD' && /^(?:vance|power|powers|degree)$/.test(tokens[i+1])) continue;
        if (symbol==='APO' && /^(?:mission|moon|lunar|[0-9]+)$/.test(tokens[i+1])) continue;
        if (ambiguous.has(key) && !new RegExp('\\b' + key + '\\s+(?:shares?|stock|announc\\w*|reports?|earnings|confirms?|denies|in talks|agrees?|weighs?|CEO|deal|reportedly|buyout|merger|launch\\w*)\\b','i').test(n.t)) continue;
        if (tokens.slice(i, i + length).join(' ') === key && (key.length > 3 || n.t.includes(symbol))) hits.add(symbol);
      }
    });
    return hits;
  };
}

// Separate events before measuring reaction or suggesting a follow-up.
// Explicit counterparties take precedence over a shared topic.
const topics = [
  ['Earnings', /\b(earnings|results|guidance|outlook|eps)\b/i],
  ['Dividend', /\bdividends?\b/i], ['Buyback', /\b(buybacks?|repurchase)\b/i],
  ['Job cuts', /\b(layoffs?|job cuts?)\b/i], ['IPO', /\bipo\b/i],
  ['Product', /\b(launch\w*|leak\w*|product\w*|unveils?)\b/i],
  ['Partnership', /\b(partnership|contract|cooperation|licensing)\b/i],
  ['Stake', /\b(stake|investment|invests?)\b/i],
  ['Regulatory', /\b(?:regulators?|antitrust|probe|approval|blocks?|lawsuit|investigation|injunction)\b/i],
  ['Financing', /\b(?:fundraising|raises? capital|loan|borrowing|funding round|refinancing)\b/i],
  ['Deal', /\b(talks?|takeover|buyout|merg\w*|acquir\w*|acquisition|sale|buy(?:ing)?|bid|offer|deal|agreement)\b/i],
];
// Keep the organization name after a possessive location. Stop before
// headline verbs, connectives and publisher credits. "India's Yes Bank"
// and "Yes Bank" can refer to one party, not every deal in India.
const locations = /^(?:(?:U\.S\.|UK|U\.K\.|[A-Z][\p{L}-]+|South Korea|United States|Hong Kong|New Zealand)['’]s\s+)(?=[A-Z])/u;
const partyLead = /\b(?:buy(?:ing)?|acquir(?:e|ing|es)|merge(?:r)? with|talks with|stake in|acquisition of|deal with|partnership with|bid for|offer for|takeover of|invest(?:s|ing)? in)\s+/ig;
const stop = /^(?:In|Of|With|By|For|As|To|On|At|And|From|Is|Amid|After|Before|Could|May|Will|Would|Over|Deal|Shares?|Stock|Rumors?|Reports?|Reportedly|Says|Confirms?|Talks?|Bid|Plans?|According|Inc|Ltd|Corp|PLC|LLC|A|An|The|More|Another|Major|New|Minority|Majority)$/i;
function counterparty(title) {
  for (const match of title.matchAll(partyLead)) {
    const tail=title.slice(match.index+match[0].length).replace(locations,'').replace(/^\$/,'');
    const words=[];
    for (const token of tail.split(/\s+/,4)) {
      const word=/^[\p{Lu}\d][\p{L}\d&.-]*/u.exec(token)?.[0]?.replace(/\.$/,'');
      if (!word || /^\d+$/.test(word) || stop.test(word)) break;
      words.push(word);
      if (word!==token) break;
    }
    if (words.length) return words.join(' ');
  }
  return null;
}
export function eventKey(title) {
  const supply = /\b(?:buy(?:ing)?|for|supply of)\s+([A-Z][\w.-]+)(?:['’]s)?\s+(?:[\p{L}\d-]+\s+){0,2}(?:chips?|servers?|processors?|vehicles?|equipment|aircraft)\b/u.exec(title);
  if (supply) return 'Supply · '+supply[1];
  const topic = topics.find(([, pattern]) => pattern.test(title))?.[0];
  if (!topic) return null;
  const party = counterparty(title);
  return party ? topic + ' · ' + party : topic;
}

export function coverage(index, list, now = Date.now()) {
  const map = new Map();
  for (const n of [...list].sort((a, b) => b.at - a.at)) {
    if (n.at <= now - WEEK || n.at > now) continue;
    const type = phase(n.t);
    // A feed tag can name a competitor. Never open or close a ticker's
    // event from a peer tag alone. General News still includes tagged items.
    for (const symbol of index(type === 'news' ? n : {t:n.t})) {
      if (!map.has(symbol)) map.set(symbol, {all: [], rumors: [], updates: []});
      const group = map.get(symbol);
      group.all.push(n);
      if (type === 'rumor') group.rumors.push(n);
      else if (type !== 'news') group.updates.push(n);
    }
  }
  for (const group of map.values()) group.threads = threads(group.all);
  return map;
}

// A headline can be a clue, never independent confirmation. Never join
// unrelated, unclassified headlines merely because they name the same stock.
export function threads(list) {
  const groups = new Map();
  for (const n of [...list].sort((a, b) => a.at - b.at)) {
    const type = phase(n.t);
    if (type === 'news') continue;
    const key = eventKey(n.t) ?? n.u ?? n.t;
    if (type === 'rumor' && !groups.has(key)) groups.set(key, {topic: eventKey(n.t), first: n, reports: [], updates: []});
    const g = groups.get(key);
    if (!g) continue;
    if (type === 'rumor') g.reports.unshift(n);
    else if (n.at > g.first.at) g.updates.unshift(n);
  }
  for (const thread of groups.values()) {
    const latest = thread.reports[0];
    thread.followUp = thread.updates.find(n => n.at > latest.at) ?? null;
  }
  return [...groups.values()].sort((a, b) => b.reports[0].at - a.reports[0].at);
}

// Describes the language of the headline, not an expected return for every
// ticker it mentions. A deal can be good for the target and costly to the buyer.
export function wording(title) {
  const up = /\b(surge\w*|rall(?:y|ies)|jumps?|gains?|soars?|upgrades?|beats?|raises? guidance|record profit)\b/i.test(title);
  const down = /\b(plunge\w*|slumps?|tumbles?|falls?|drops?|downgrades?|misses|cuts? guidance|warns?|losses)\b/i.test(title);
  return up === down ? 'Unclear' : up ? 'Bullish' : 'Bearish';
}

// Personal source checks stay separate from automated classifications.
export const checks = {supports:'Supports the report', contradicts:'Contradicts the report', uncertain:'Still unclear'};
export function validCheck(value) {
  if (!Object.hasOwn(checks,value?.result) || typeof value.url !== 'string' || value.url.length > 2048 ||
      !Number.isSafeInteger(value.at) || value.at < 1 || value.at > 8.64e15) return false;
  try {
    const link = new URL(value.url);
    return link.protocol === 'https:' && !!link.hostname && !link.username && !link.password;
  } catch { return false; }
}
