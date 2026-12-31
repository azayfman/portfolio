// Indicators use closes in observation order. Compute before zooming, so
// the first visible sample can still use the previous periods as warmup.
function sma(values, size) {
  let sum = 0;
  return values.map((value, i) => {
    sum += value;
    if (i >= size) sum -= values[i - size];
    return i + 1 < size ? null : sum / size;
  });
}

// Seed with the first full average. A signal line starts only after
// there are enough MACD values to seed its own average.
function ema(values, size) {
  let count = 0, average = 0;
  return values.map(v => {
    if (v === null) return null;
    if (++count <= size) average += v / size;
    else average += 2 / (size + 1) * (v - average);
    return count < size ? null : average;
  });
}

function rsi(values, size = 14) {
  let up = 0, down = 0;
  return values.map((v, i) => {
    if (!i) return null;
    const delta = v - values[i - 1];
    up = ((i > size ? size - 1 : size) * up + Math.max(0, delta)) / size;
    down = ((i > size ? size - 1 : size) * down + Math.max(0, -delta)) / size;
    return i < size ? null : up + down ? 100 * up / (up + down) : 50;
  });
}

export function indicators(points) {
  const values = points.map(p => p[1]);
  const fast = sma(values, 20), slow = sma(values, 50), strength = rsi(values);
  const a = ema(values, 12), b = ema(values, 26);
  const macd = a.map((v, i) => b[i] === null ? null : v - b[i]), signal = ema(macd, 9);
  const bands = fast.map((mean, i) => {
    if (mean === null) return {upper:null, lower:null};
    let sum = 0;
    for (let j = i - 19; j <= i; j++) sum += (values[j] - mean) ** 2;
    const width = 2 * Math.sqrt(sum / 20);
    return {upper:mean + width, lower:mean - width};
  });
  return new Map(points.map(([t], i) => [t, {
    ...bands[i], fast: fast[i], slow: slow[i], rsi: strength[i], macd: macd[i], signal: signal[i],
  }]));
}

// Points are chronological. Comparison series must never use a later quote.
export function pointIndex(points,time,nearest=false) {
  let lo=0, hi=points.length;
  while (lo<hi) {
    const mid=Math.floor((lo+hi)/2);
    if (points[mid][0]<=time) lo=mid+1;
    else hi=mid;
  }
  if (nearest && lo<points.length && (!lo || points[lo][0]-time<time-points[lo-1][0])) return lo;
  return lo-1;
}

// First observation at or after a date, or the length for an empty window.
export function pointStart(points,time) {
  let lo=0, hi=points.length;
  while (lo<hi) {
    const mid=Math.floor((lo+hi)/2);
    if (points[mid][0]<time) lo=mid+1;
    else hi=mid;
  }
  return lo;
}
