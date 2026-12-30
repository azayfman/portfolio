// The files in the market-data branch: closing prices and facts for the most traded US stocks, prepared once a day by
// .github/workflows/market.yml. They need no key, and are usually a day or two old.
import {closeOf} from './market.js';
import {hasVolume, validBar} from './bars.js';
import {getJSON} from './providers.js';

const DAY = 86_400_000;
export function dailyURL({hostname, pathname}) {
  const owner = hostname.match(/^([a-z0-9-]+)\.github\.io$/i)?.[1];
  return owner ? `https://raw.githubusercontent.com/${owner}/${pathname.split('/')[1] || hostname}/market-data/` : 'market/';
}

// Day numbers are stored as steps from the one before, which keeps them short.
export function unpack({d, p, b}) {
  let day = 0;
  return d.map((step, i) => {
    const at = (day += step) * DAY, row = [at, p[i]];
    const range = b?.[i];
    if (!Array.isArray(range) || !validBar([...row,...range])) return row;
    row.push(...range.slice(0,3));
    if (range.length >= 4) {
      const from = range[3] ?? at;
      if (!Number.isSafeInteger(from) || from > at || from < -8.64e15) return row;
      row.push(from);
      if (Number.isFinite(range[4]) && range[4] > 0) row.push(range[4]);
    }
    return row;
  });
}
export function pack(points) {
  let day = 0;
  const d = points.map(([t]) => { const n = Math.round(t / DAY), step = n - day; day = n; return step; });
  const file = {d, p: points.map(x => x[1])};
  if (points.some(validBar)) file.b = points.map(x => {
    if (!validBar(x)) return null;
    const range = x.slice(2,5);
    // Null means the bar opens on the same date. Older three-field ranges
    // and close-only histories still unpack without creating fake volume.
    if (x.length >= 6) range.push(x[5] === x[0] ? null : x[5]);
    if (hasVolume(x)) range.push(x[6]);
    return range;
  });
  return file;
}

// Build links only from validated identifiers, including when reading an old cache.
export function filingURL(row) {
  if (!Array.isArray(row)) return null;
  const [form,day,cik,accession] = row;
  if (!['10-K','10-Q','8-K','4','4/A','SC 13G','SC 13G/A','SC 13D','SC 13D/A',
      'SCHEDULE 13G','SCHEDULE 13G/A','SCHEDULE 13D','SCHEDULE 13D/A'].includes(form) || !Number.isSafeInteger(day) || day < 0 || day > 100000 ||
      !Number.isSafeInteger(cik) || cik <= 0 || typeof accession !== 'string' || !/^\d{10}-\d{2}-\d{6}$/.test(accession)) return null;
  return 'https://www.sec.gov/Archives/edgar/data/'+cik+'/'+accession.replaceAll('-','')+'/'+accession+'-index.html';
}

export function readDaily(f) {
  if (!Array.isArray(f?.d) || !Array.isArray(f.p) || f.d.length !== f.p.length ||
      !f.d.every(Number.isSafeInteger) || ![f.n,f.s,f.i,f.c,f.a].every(v => v == null || typeof v === 'string') ||
      ![f.m,f.r].every(v => v == null || Number.isFinite(v)) ||
      !Array.isArray(f.e ?? []) || !(f.e ?? []).every(d => Number.isSafeInteger(d) && Math.abs(d) <= 100000)) {
    throw new Error('Invalid daily file');
  }
  const points = unpack(f), last = points.at(-1), [open, high, low] = f.q ?? [];
  if (!last || last[0] > Date.now() || points.some(([d, price], i) => !Number.isSafeInteger(d) || Math.abs(d) > 8.64e15 || !(price > 0) || !Number.isFinite(price) || (i && d <= points[i - 1][0]))) {
    throw new Error('Invalid daily prices');
  }
  const days = list => (list ?? []).map(([day, n], i) => {
    if (!Number.isSafeInteger(day) || day < -100000 || day * DAY > last[0] || !Number.isFinite(n) || n <= 0 ||
        (i && day <= list[i - 1][0])) throw new Error('Invalid corporate action');
    return [day * DAY, n];
  });
  const forms = Array.isArray(f.forms) ? f.forms.filter(r => filingURL(r) && !/^(4|SC)/.test(r[0]) && r[1]*DAY <= last[0]).slice(0,3) : [];
  const ownership = Array.isArray(f.ownership) ? f.ownership.filter(r=>filingURL(r) &&
    /^(4|SC)/.test(r[0]) && r[1]*DAY<=last[0]).slice(0,10) : [];
  const annual = f.annual;
  const verified = annual && Number.isSafeInteger(annual.end) && annual.end>0 && annual.end<=annual.filed &&
    Object.values(annual).every(Number.isFinite) && forms.some(([form,d]) => form==='10-K' && d===annual.filed);
  const valid = validBar([...last.slice(0, 2), open, high, low]);
  if (closeOf(last[0]) > Date.now() + 60_000) throw new Error('Future closing price');
  return {
    points,
    quote: {price: last[1], prev: points.at(-2)?.[1] ?? null, open: valid ? open : null, high: valid ? high : null, low: valid ? low : null, at: closeOf(last[0]), closing: true},
    facts: {...(ownership.length && {ownership}), ...(forms.length && {forms}), ...(verified && {annual}), name: f.n, sector: f.s ?? null, industry: f.i ?? null, country: f.c ?? null, about: f.a ?? null, splits: days(f.x), dividends: days(f.v), reports: (f.e ?? []).map(d => d * DAY), shares: f.m ?? null, earned: f.r ?? null},
  };
}

export function createDaily(base) {
  // Files can be cached independently. Don't mark yesterday's data as today's revision.
  const get = async (name, signal, revision) => {
    const data = await getJSON(base + name, signal);
    if (revision && (data.revision || /\.[0-9]+$/.test(revision)) && data.revision !== revision) {
      throw new Error('Mismatched market data revisions');
    }
    return data;
  };
  return {
    latest: async signal => {
      const {revision} = await get('latest.json', signal);
      if (typeof revision !== 'string' || !revision) throw new Error('Missing market revision');
      return revision;
    },
    symbols: async (signal, revision) => (await get('index.json', signal, revision)).symbols,
    stock: async (symbol, signal, revision) => readDaily(await get(`s/${encodeURIComponent(symbol)}.json`, signal, revision)),
  };
}

// Never lose newer closes to a stale or incomplete provider response.
export function join(older, newer) {
  if (!newer.length || !older.length) return newer.length ? newer : older;
  if (older.at(-1)[0] < newer[0][0]) return [...older, ...newer];
  const points = new Map(older.map(p => [p[0], p]));
  for (const p of newer) points.set(p[0], p);
  return [...points.values()].sort((a, b) => a[0] - b[0]);
}

// Every day for the past 400 days, one close a week for six years and one a month before that, as in the daily files.
export function thin(points) {
  if (points.length < 500) return points;
  const last = points.at(-1)[0], week = t => Math.floor((t / DAY + 3) / 7), month = t => new Date(t).getUTCMonth();
  return points.filter(([t], i) => {
    const age = (last - t) / DAY, next = points[i + 1]?.[0];
    return age <= 400 || next === undefined || (age <= 2190 ? week(t) !== week(next) : month(t) !== month(next));
  });
}
