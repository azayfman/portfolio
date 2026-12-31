// Price tuples always start [time, close]. Historical records can also have
// [open, high, low, period start, volume]. Older installations have only closes.
const DAY = 86_400_000;
export const validBar = ([t, c, o, h, l]) => [t, c, o, h, l].every(Number.isFinite) &&
  l > 0 && l <= Math.min(o, c) && h >= Math.max(o, c);
export const hasVolume = p => Number.isFinite(p[6]) && p[6] > 0;
export function candle(t, c, o, h, l, volume) {
  const row = [t,c,o,h,l,t,volume];
  return !validBar(row) ? [t,c] : hasVolume(row) ? row : row.slice(0,5);
}

export function readBars(rows) {
  if (!Array.isArray(rows) || rows.length < 2) throw new Error('Missing bars');
  let last = -Infinity;
  return rows.map(row => {
    if (!Array.isArray(row) || !validBar(row)) throw new Error('Invalid range');
    const [end, c, o, h, l, start = end] = row;
    if (![start, end].every(day => Number.isSafeInteger(day) && Math.abs(day) <= 100_000_000) || start > end || start <= last) throw new Error('Invalid dates');
    last = end;
    return [end * DAY, c, o, h, l, start * DAY, ...(hasVolume(row) ? [row[6]] : [])];
  });
}

// Avoid hundreds of overlapping candles. Each aggregate starts at the
// first open and ends at the final close, preserving both extrema.
export function aggregate(points, max = 55) {
  const bars = [], chunk = Math.ceil(points.length / max);
  for (let i = 0; i < points.length; i += chunk) {
    const group = points.slice(i, i + chunk), first = group[0], last = group.at(-1);
    bars.push([last[0], last[1], first[2], Math.max(...group.map(p => p[3])),
      Math.min(...group.map(p => p[4])), first[5] ?? first[0],
      ...(group.every(hasVolume) ? [group.reduce((sum,p)=>sum+p[6],0)] : [])]);
  }
  return bars;
}

// Closing prices that have already been saved take priority if feeds
// disagree (e.g. a recent split). Never attach a range to a different price.
export function withHistory(points, bars) {
  if (!bars?.length || !points?.length) return points;
  const last = points.at(-1)[0], daily = bars.filter(p => p[0] <= last);
  const edge = daily.at(-1);
  if (!edge) return points;
  const prefix = points.filter(p => p[0] < (daily[0][5] ?? daily[0][0]));
  const overlap = points.findLast(p => p[0] <= edge[0]);
  const match = overlap && daily.findLast(p => p[0] === overlap[0]);
  if (!match) return points;
  if (Math.abs(match[1] / overlap[1] - 1) > .00001) {
    // Today's live quote may differ from a published close. Retain it,
    // but only join earlier ranges when the previous session agrees.
    const prior = points.at(-2), earlier = daily.at(-2);
    if (edge[0] !== last || !prior || !earlier || prior[0] !== earlier[0] ||
        Math.abs(prior[1] / earlier[1] - 1) > .00001 || points.at(-1).length < 5) return points;
    return [...prefix, ...daily.slice(0, -1), points.at(-1)];
  }
  return [...prefix, ...daily, ...points.filter(p => p[0] > edge[0])];
}

// Anchored to the visible window. HLC3 is a bar-level approximation.
export function weightedPrices(points) {
  if (!points.every(p => validBar(p) && hasVolume(p))) return [];
  let total = 0, value = 0;
  return points.map(([t,c,,h,l,,v]) => {
    total += v;
    value += v * ((h + l + c) / 3);
    return [t,value / total];
  });
}

// Rebucket only within real time boundaries. A missing interval must not
// shift later bars or invent an open, range or trading volume.
export function bucketBars(points,minutes,step) {
  const width=minutes*60000;
  const out=[];
  for (let i=0;i<points.length;) {
    const start=Math.floor(points[i][0]/width)*width;
    let end=i+1;
    while (end<points.length && points[end][0]<start+width) end++;
    const rows=points.slice(i,end), last=rows.at(-1);
    const complete=rows.every((p,j)=>validBar(p) && p[0]===start+j*step*60000) &&
      (rows.length===minutes/step || end===points.length);
    out.push(complete ? candle(start,last[1],rows[0][2],Math.max(...rows.map(p=>p[3])),
      Math.min(...rows.map(p=>p[4])),rows.every(hasVolume)?rows.reduce((v,p)=>v+p[6],0):null) : [last[0],last[1]]);
    i=end;
  }
  return out;
}
