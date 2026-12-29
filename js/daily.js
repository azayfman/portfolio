// The files in the market-data branch: closing prices and facts for the most traded US stocks, prepared once a day by
// .github/workflows/market.yml. They need no key, and are usually a day or two old.
import {closeOf} from './market.js';
import {getJSON} from './providers.js';

const DAY = 86_400_000;
export function dailyURL({hostname, pathname}) {
  const owner = hostname.match(/^([a-z0-9-]+)\.github\.io$/i)?.[1];
  return owner ? `https://raw.githubusercontent.com/${owner}/${pathname.split('/')[1] || hostname}/market-data/` : 'market/';
}

// Day numbers are stored as steps from the one before, which keeps them short.
export const unpack = ({d, p, b}) => { let day = 0; return d.map((step, i) => [(day += step) * DAY, p[i], ...(b?.[i] ?? [])]); };
export function pack(points) {
  let day = 0;
  const d = points.map(([t]) => { const n = Math.round(t / DAY), step = n - day; day = n; return step; });
  const file = {d, p: points.map(x => x[1])};
  if (points.some(x => x.length >= 5)) file.b = points.map(x => x.length >= 5 ? x.slice(2, 5) : null);
  return file;
}

export function readDaily(f) {
  const points = unpack(f), last = points.at(-1), [open, high, low] = f.q ?? [];
  if (!last || points.some(([d, price], i) => !Number.isFinite(d) || !(price > 0) || !Number.isFinite(price) || (i && d <= points[i - 1][0]))) {
    throw new Error('Invalid daily prices');
  }
  const days = list => (list ?? []).map(([day, n]) => [day * DAY, n]);
  return {
    points,
    quote: {price: last[1], prev: points.at(-2)?.[1] ?? null, open: open ?? null, high: high ?? null, low: low ?? null, at: closeOf(last[0]), closing: true},
    facts: {name: f.n, sector: f.s ?? null, industry: f.i ?? null, country: f.c ?? null, about: f.a ?? null, splits: days(f.x), dividends: days(f.v), reports: (f.e ?? []).map(d => d * DAY), shares: f.m ?? null, earned: f.r ?? null},
  };
}

export function createDaily(base) {
  const get = (name, signal) => getJSON(base + name, signal);
  return {
    latest: async signal => String((await get('latest.json', signal)).revision),
    symbols: async signal => (await get('index.json', signal)).symbols,
    stock: async (symbol, signal) => readDaily(await get(`s/${encodeURIComponent(symbol)}.json`, signal)),
  };
}

// Two runs of prices as one. Where they overlap, the second is used.
export const join = (older, newer) => newer.length ? [...older.filter(p => p[0] < newer[0][0]), ...newer] : older;

// Every day for the past 400 days, one close a week for six years and one a month before that, as in the daily files.
export function thin(points) {
  if (points.length < 500) return points;
  const last = points.at(-1)[0], week = t => Math.floor((t / DAY + 3) / 7), month = t => new Date(t).getUTCMonth();
  return points.filter(([t], i) => {
    const age = (last - t) / DAY, next = points[i + 1]?.[0];
    return age <= 400 || next === undefined || (age <= 2190 ? week(t) !== week(next) : month(t) !== month(next));
  });
}
