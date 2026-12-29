// Classify the wording of a headline. A source can report a rumor, contradict
// an earlier report, or cover an entirely different deal involving the same firm.
export const WEEK = 7 * 86_400_000;
export const labels = {
  rumor: 'Rumor', denial: 'Denial', ended: 'Talks or deal off', talks: 'Talks acknowledged',
  announcement: 'Announcement', comment: 'No comment', news: 'News',
};
const subject = /\b(talks?|takeover|buyout|merg(?:e|er)|acquir\w*|acquisition|sale|stake|buy|bid|offer|investment|deal|partnership|contract|agreement|ipo|rumou?rs?|speculation|reports?|plans?|launch|product|dividend|buyback|earnings|guidance|approval|layoffs?|outlook)\b/i;
const denial = /\b(den(?:y|ies|ied)|refutes?|dismiss(?:es|ed)|debunks?|rules? out|ruled out|unfounded|baseless|no truth|no plans|no (?:such )?talks|not (?:currently )?(?:in talks|pursuing|considering|planning|for sale)|won['’]t (?:buy|bid|acquire|merge))\b/i;
const stopped = /\b(talks? (?:have |are )?(?:off|end(?:s|ed)?|collaps\w*|break down|broke down|fall apart|fail\w*)|(?:ends?|ended|halts?|calls? off|called off|abandons?|terminated?|terminates?|scraps?|rejects?|withdraws?|drops?) (?:\w+ ){0,4}(?:offer|talks|deal|bid|merger|takeover|acquisition)|walks? away from|deal (?:falls through|collapses|called off))\b/i;
const report = /\b(rumou?rs?|rumou?red|rumblings|reportedly|unconfirmed|said to|sources? (?:say|says|said|tell|told)|according to (?:people|sources)|people familiar|report says|reports? suggest|(?:deal|takeover|merger|buyout|market) (?:chatter|speculation|buzz)|(?:merger|buyout|takeover) talk|(?:potential|possible) (?:takeover|buyout|merger|bid)|(?:in|holds?|held|enters?|opens?|resumes?) (?:early |preliminary |advanced |exclusive |merger |sale )*talks|(?:weighs?|explores?|consider(?:s|ing)?|nears?|mulls?) (?:\w+ ){0,4}(?:sale|bid|deal|offer|investment|acquisition|takeover|buyout|merger|ipo|selling|buying)|(?:leaked|leak reveals) (?:plans?|images?|details?|design|specs?))\b|^report:|[,–—-]\s*(?:sources?|report)$/i;
const announcement = /\b(announces?|announced|confirms?|confirmed|unveils?|agrees? to (?:buy|acquire|sell|merge|invest)|signs? (?:a |an )?(?:definitive |merger )?(?:agreement|deal|contract)|(?:completes?|closes?) (?:\w+ ){0,3}(?:acquisition|merger|deal|takeover)|receives? (?:\w+ ){0,3}(?:bid|offer)|launches?)\b/i;

export function phase(title) {
  if (/\b(transfer rumou?rs?|nfl|nba|mlb|nhl|trade deadline|draft pick|free agency|peace talks|ceasefire|talks to (?:cnbc|bloomberg|reuters))\b/i.test(title)) return 'news';
  const relevant = subject.test(title);
  if (stopped.test(title)) return 'ended';
  if (relevant && /\b(no comment|declin(?:es?|ed) to comment|refuses? to comment|neither confirms? nor denies?|won['’]t comment)\b/i.test(title)) return 'comment';
  if (relevant && denial.test(title)) return 'denial';
  if (/\b(?:acknowledges?|confirms?|confirmed) (?:\w+ ){0,3}talks\b/i.test(title) && !/reportedly|sources? say/i.test(title)) return 'talks';
  if (relevant && /\b(?:announces?|confirms?|signs?) (?:a |an |the )?(?:definitive |binding )?(?:agreement|merger|acquisition|deal|takeover)\b/i.test(title) &&
      !/\b(?:reportedly|unconfirmed|said to|sources? say|could|might|may)\b|\?/i.test(title)) return 'announcement';
  if (report.test(title)) return 'rumor';
  if (relevant && announcement.test(title) && !/\b(could|might|may|expected to|would|set to|to announce|to confirm)\b|\?/i.test(title)) return 'announcement';
  return 'news';
}

export const aliases = {GOOGL: 'Google', GOOG: 'Google', XOM: 'Exxon', NEE: 'NextEra', 'BRK.B': 'Berkshire', LLY: 'Lilly',
  ETH: 'Ether', TM: 'Toyota', HMC: 'Honda', JD: 'JD', TSM: 'TSMC', DIS: 'Disney', SMFG: 'SMFG', F: 'Ford',
  IBM: 'IBM', AMD: 'AMD', JPM: 'JPMorgan', APO: 'Apollo', BAC: 'Bank of America', GS: 'Goldman Sachs', PEP: 'Pepsi', UNH: 'UnitedHealth'};
const words = s => s.toLowerCase().match(/[a-z0-9]+/g) ?? [];
const suffixes = /(?:\s+(?:incorporated|inc|corp(?:oration)?|company|co|limited|ltd|plc|class [a-c]|cl [a-c]|holdings?|group|platforms|com|nv|sa|ag|adr|se|common stock))+$/;
const ambiguous = new Set(('target block gap snap arm united news international capital trade global first western china national service southern gold range core advance energy realty stocks digital toast rocket health champion popular shift wells state future spectrum right principal clean compass power bloom everest progressive best life crown ball summit square rally evergreen american public monday paramount ' +
  'bill quantum nasdaq happen stride bullish trip bancorp strategy grab post liberty edge next choice standard car cases home stock earnings visa').split(' '));
const bare = new Set('AAPL GOOGL GOOG NVDA MSFT AMZN TSLA TSM AVGO META JPM UNH LLY WMT XOM ORCL NFLX PLTR INTC UBER DIS MSTR SBUX AMGN ADBE QCOM PYPL AMD IBM'.split(' '));

// Index names once per scan. Avoid matching arbitrary uppercase words as
// symbols (AI, NOW, LOW), or counting a ticker twice in the same story.
export function companyIndex(stocks) {
  const byName = new Map(), symbols = new Set();
  for (const {name, symbol} of stocks) {
    symbols.add(symbol);
    const full = words(name).join(' ').replace(/^the /, ''), short = full.replace(suffixes, '');
    const alias = Object.hasOwn(aliases, symbol) ? aliases[symbol].toLowerCase() : null;
    const names = [full, short, alias];
    for (const key of new Set(names)) {
      if (!key || (key.length < 4 && key !== alias) || ambiguous.has(key)) continue;
      const start = key.split(' ')[0];
      if (!byName.has(start)) byName.set(start, []);
      byName.get(start).push({key, symbol, length: key.split(' ').length});
    }
  }
  return n => {
    const hits = new Set((n.tags ?? []).filter(t => symbols.has(t)));
    for (const s of n.t.match(/\b[A-Z]{3,5}\b/g) ?? []) if (bare.has(s) && symbols.has(s)) hits.add(s);
    for (const [match, s] of n.t.matchAll(/(?:\$|\(|\b(?:NYSE|NASDAQ|AMEX):\s*)([A-Z]{1,5}(?:\.[A-Z])?)\b/g)) if (symbols.has(s) && !['(AI', '(GDP', '(EPS', '(IPO', '(ETF', '(US', '(CEO', '(EV'].includes(match)) hits.add(s);
    const tokens = words(n.t);
    tokens.forEach((word, i) => {
      for (const {key, symbol, length} of byName.get(word) ?? []) {
        if (tokens.slice(i, i + length).join(' ') === key && (key.length > 3 || n.t.includes(symbol))) hits.add(symbol);
      }
    });
    return hits;
  };
}

export function coverage(index, list, now = Date.now()) {
  const map = new Map();
  for (const n of list) {
    if (n.at <= now - WEEK || n.at > now) continue;
    const type = phase(n.t);
    for (const symbol of index(n)) {
      if (!map.has(symbol)) map.set(symbol, {all: [], rumors: [], updates: []});
      const group = map.get(symbol);
      group.all.push(n);
      if (type === 'rumor') group.rumors.push(n);
      else if (type !== 'news') group.updates.push(n);
    }
  }
  return map; // lists follow the feed's newest-first order
}
