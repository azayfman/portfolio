// The same five price and volume tests for every stock. EPS coverage varies by
// company, so earnings and possible reversals are separate filters.
export const DAY = 86_400_000;
const positive = x => Number.isFinite(x) && x > 0;
const series = (a, size) => Array.isArray(a) && a.length === size && a.every(positive);
const validStock = r => r && typeof r.symbol === 'string' && /^[A-Z]{1,5}(\.[A-Z])?$/.test(r.symbol) &&
  typeof r.name === 'string' && typeof r.sector === 'string' &&
  series(r.closes, 22) && series(r.averages, 3) && positive(r.high) && positive(r.level) &&
  [r.volume, r.swing, r.turnover, r.rsi, r.lowRsi].every(n => Number.isFinite(n) && n >= 0) &&
  r.rsi <= 100 && r.lowRsi <= 100 &&
  (r.eps === null || (Array.isArray(r.eps) && r.eps.length === 2 && Number.isInteger(r.eps[0]) && Number.isFinite(r.eps[1])));

export function fiscalMetrics(a, last) {
  const missing = {fiscal:null, revenueGrowth:null, netMargin:null, cashMargin:null};
  if (!Array.isArray(a) || a.length !== 5 || !Number.isInteger(a[0]) || !Number.isInteger(a[1]) ||
      !(last-550 <= a[0] && a[0] <= a[1] && a[1] <= last) ||
      !a.slice(2).every(n=>n === null || Number.isFinite(n))) return missing;
  return {fiscal:a[0]*DAY, revenueGrowth:a[2], netMargin:a[3], cashMargin:a[4]};
}

export function signals(r, benchmark, last) {
  const p = r.closes, close = p.at(-1), [fast, mid, slow] = r.averages;
  const month = close / p[0] - 1, day = close / p.at(-2) - 1;
  const checks = {
    breakout: close > r.high,
    volume: r.volume >= 1.5 && day > 0,
    trend: close > fast && fast > mid && mid > slow,
    leading: month > 0 && month > benchmark,
    momentum: r.rsi >= 50 && r.rsi <= 70,
  };
  const score = Object.values(checks).filter(Boolean).length;
  const reversal = r.lowRsi < 30 && r.rsi >= 30 && day > 0 && close > p.at(-6);
  const growth = r.eps?.[1] ?? null;
  const week = close / p.at(-6) - 1;
  const excess = month - benchmark;
  let peak = p[0], drawdown = 0;
  for (const value of p) {
    peak = Math.max(value, peak);
    drawdown = Math.min(drawdown, value / peak - 1);
  }
  return {...r, ...fiscalMetrics(r.annual,last), close, month, week, excess, drawdown, day, checks, score, reversal, growth};
}

export function readScan(data) {
  if (data?.version !== 1 || !series(data.days, 22) || !series(data.spy, 22) ||
      !data.days.every((d, i, a) => Number.isInteger(d) && (!i || d > a[i - 1])) ||
      !Array.isArray(data.stocks) || !data.stocks.length || !data.stocks.every(validStock) ||
      new Set(data.stocks.map(r => r.symbol)).size !== data.stocks.length ||
      data.days.some(d => d > 100_000_000) || data.stocks.some(r => r.eps && (r.eps[0] > data.days.at(-1) || r.eps[0] < 0))) throw new Error('Invalid screen');
  const benchmark = data.spy.at(-1) / data.spy[0] - 1;
  const days = data.days.map(day => day * DAY);
  return {days, at: days.at(-1), spy: data.spy, benchmark, stocks: data.stocks.map(r => signals(r, benchmark,data.days.at(-1)))};
}

export function matches(stocks, {query = '', signal = '', sector = '', sort = 'score', watched = null, minScore = 0, risk = '', liquidity = 0, priceMin = 0, priceMax = Infinity} = {}) {
  const q = query.trim().toLowerCase().replace(/^\$/, '');
  const symbols = q.includes(',') ? new Set(q.split(',').map(s => s.trim().replace(/^\$/, ''))) : null;
  const selected = stocks.filter(r => {
    if (r.score < minScore || r.turnover < liquidity || r.close < priceMin || r.close > priceMax) return false;
    if (risk && risk !== (r.swing >= 3 ? 'high' : r.swing >= 1.5 ? 'moderate' : 'low')) return false;
    if (watched && !watched.has(r.symbol)) return false;
    if (sector && r.sector !== sector) return false;
    if (symbols) {
      if (!symbols.has(r.symbol.toLowerCase())) return false;
    } else if (q && !r.symbol.toLowerCase().includes(q) && !r.name.toLowerCase().includes(q)) return false;
    if (signal === 'reversal') return r.reversal;
    if (signal === 'revenueGrowth') return r.revenueGrowth >= .1;
    if (signal === 'positiveCash') return r.cashMargin > 0 && r.netMargin > 0;
    if (signal === 'growth') return r.growth >= 10;
    if (signal === 'surge') return r.volume>=2 && Number.isFinite(r.medianVolumeRatio) && r.medianVolumeRatio>=2;
    if (signal === 'unusual') return r.volume >= 1.5;
    if (signal === 'near') return !r.checks.breakout && r.close >= .98 * r.high;
    return !signal || r.checks[signal];
  });
  // Dollar turnover breaks ties, keeping more liquid companies near the top.
  return selected.sort((a, b) => {
    if (q) {
      const exact = Number(b.symbol.toLowerCase() === q) - Number(a.symbol.toLowerCase() === q);
      if (exact) return exact;
    }
    const diff = sort === 'swing' ? a.swing - b.swing : (b[sort] ?? -Infinity) - (a[sort] ?? -Infinity);
    return diff || b.score - a.score || b.turnover - a.turnover || a.symbol.localeCompare(b.symbol);
  });
}

export function sectorMoves(stocks, period) {
  const groups = new Map();
  for (const stock of stocks) {
    const v = stock[period];
    if (!Number.isFinite(v) || !stock.sector) continue;
    const g = groups.get(stock.sector) ?? {sector:stock.sector, count:0, sum:0, up:0};
    g.count++;
    g.sum += v;
    if (v>0) g.up++;
    groups.set(g.sector,g);
  }
  return [...groups.values()].map(g=>({...g,move:g.sum/g.count})).sort((a,b)=>b.move-a.move || a.sector.localeCompare(b.sector));
}
