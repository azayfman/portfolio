// Estimates from price history alone. tools/train_outlook.py fits and tests the model, and explains the method.
// What testing showed: the direction of a price is close to a coin toss with a known tilt, while the size of its moves
// can be forecast fairly well. So the chance of a rise stays near the usual rate, and the useful part is the risk.
import HOLDOUT from './holdout.js';
import MODEL from './outlook-model.js';
import {tradingDay} from './market.js';

const std = v => { const m = v.reduce((a, b) => a + b, 0) / v.length; return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length); };
const clip = (v, low, high) => Math.max(low, Math.min(high, v));
const steps = closes => closes.slice(1).map((c, i) => Math.log(c / closes[i]));
const vol = (moves, n) => Math.log(clip(std(moves.slice(-n)) * Math.sqrt(252), .03, 3));

// Straight-line reading of a table, like numpy.interp.
function interp(x, xs, ys) {
  if (x <= xs[0]) return ys[0];
  for (let i = 1; i < xs.length; i++) if (x <= xs[i]) return ys[i - 1] + (ys[i] - ys[i - 1]) * (xs[i] === xs[i - 1] ? 1 : (x - xs[i - 1]) / (xs[i] - xs[i - 1]));
  return ys.at(-1);
}

const LEVELS = Array.from({length: 101}, (_, i) => i / 100);

// closes and market are daily prices, oldest first. kind is stock, fund or crypto.
export function estimate(kind, closes, market, model = MODEL[kind]) {
  if (closes.length < 64 || market.length < 64) return null; // too new to judge
  const own = steps(closes.slice(-253)), v21 = vol(own, 21), v63 = vol(own, 63), m21 = vol(steps(market.slice(-253)), 21);
  const log = n => Math.log(closes.at(-1 - n));
  // The lean needs a year of prices. Without one, the usual rate stands.
  const lean = closes.length >= 253 ? [v63 - m21, clip(log(21) - log(252), -1, 1.5), clip(log(0) - log(21), -.5, .5)] : null;
  return {
    risk: v63 < model.riskLevels[0] ? 'low' : v63 > model.riskLevels[1] ? 'high' : 'typical',
    horizons: model.horizons.map(h => {
      const size = Math.exp(h.risk[0] + h.risk[1] * v21 + h.risk[2] * v63 + h.risk[3] * m21) * h.scale;
      const fall = by => interp(Math.log(1 - by) / size, h.z, LEVELS);
      const up = h.lean && lean ? .5 * h.usual + .5 / (1 + Math.exp(-(h.lean[0] + lean.reduce((s, x, i) => s + x * h.lean[i + 1], 0)))) : h.usual;
      return {days: h.days, up, usual: h.usual, fall10: fall(.1), fall20: fall(.2), low: Math.exp(h.z[10] * size) - 1, high: Math.exp(h.z[90] * size) - 1, test: h.test};
    }),
  };
}

// Broad index funds behave differently from single companies. Any other fund, and one moving far more than an index
// fund does (such as a leveraged one), is treated like a stock.
const INDEX_FUNDS = new Set([...MODEL.funds, ...'VXUS VT VEA VWO EFA EEM ACWI SCHX SCHF IXUS IEMG IEFA ITOT'.split(' ')]);
export function kindOf(item, closes) {
  if (item.type === 'crypto') return 'crypto';
  return INDEX_FUNDS.has(item.symbol) && vol(steps(closes.slice(-64)), 63) <= MODEL.fund.riskLevels[2] ? 'fund' : 'stock';
}

// Bond funds behave like neither group the model learned from, so no estimate is honest for them.
const BONDS = new Set('BND AGG BNDX TLT IEF SHY GOVT LQD HYG JNK MUB TIP SCHP VCIT VCSH VGIT VGSH VGLT BSV BIV BLV SGOV BIL SHV SPAB SCHZ FBND BNDW EMB IGSB USFR JPST MINT USIG IUSB USHY FLOT SHYG MBB VTEB VCLT SCHI SCHO SCHR TLTW TFLO ICSH SPSB'.split(' '));
export const isBondFund = item => item.type === 'stock' && (BONDS.has(item.symbol) || /\b(?:bond|treasury|fixed income)\b.*\b(?:fund|etf)\b/i.test(item.name ?? ''));

export function outlook(item, points, marketPoints) {
  if (isBondFund(item)) return null;
  if (!points || !marketPoints) return null;
  const closes = points.map(p => p[1]), kind = kindOf(item, closes), result = estimate(kind, closes, marketPoints.map(p => p[1]));
  if (!result) return null;
  const year = closes.slice(kind === 'crypto' ? -365 : -253), high = Math.max(...year);
  return {...result, kind, asOf: points.at(-1)[0], belowHigh: 1 - closes.at(-1) / high, fullYear: closes.length >= (kind === 'crypto' ? 365 : 253)};
}

export const horizonName = days => days < 45 ? '1 month' : days < 150 ? '3 months' : '1 year';
// Two points either way is about as far as the tested lean goes, so anything less is called level.
export const leaning = h => h.up - h.usual >= .015 ? 'better' : h.up - h.usual <= -.015 ? 'worse' : 'level';

// A log of the one-month estimates, one a week for each symbol: [day, up, fall10, low, high, horizon, usual]. Looking back at it later shows how they did.
const DAY = 86_400_000;
export function noteEstimate(log, id, o) {
  const h = o.horizons[0], list = log[id] ?? [], last = list.at(-1)?.[0] ?? 0, short = n => +n.toFixed(4);
  if (h.days && h.days !== 21 && h.days !== 30) return null;
  if (o.asOf - last < 7 * DAY) return null;
  return {...log, [id]: [...list, [o.asOf, short(h.up), short(h.fall10), short(h.low), short(h.high), h.days ?? null, Number.isFinite(h.usual) ? short(h.usual) : null]].slice(-104)};
}
// Prices come from the saved history, which is adjusted for splits.
export function review(log, history) {
  const r = {n: 0, up: 0, rose: 0, fall: 0, fell: 0, inside: 0};
  const paired = {n:0, model:0, baseline:0, symbols:0, dates:0};
  const dates = new Map(), dueDates = new Map();
  for (const [id, list] of Object.entries(log)) {
    let next = -Infinity;
    const points = history[id]?.points;
    if (!points) continue;
    const prices = new Map(points);
    for (const [day, up, fall, low, high, horizon, usual] of list) {
      if (!Number.isSafeInteger(day) || Math.abs(day) > 8e15 || !prices.has(day)) continue;
      let due = day + 30 * DAY;
      if (horizon === 21) {
        // Weekly forecasts across the portfolio share the same trading calendar.
        due = dueDates.get(day);
        if (due === undefined) {
          due = day;
          for (let count = 0; count < 21;) {
            due += DAY;
            if (tradingDay(due)) count++;
          }
          dueDates.set(day,due);
        }
      }
      // Legacy records used the first available close after 30 calendar days.
      const start = prices.get(day), end = horizon ? prices.get(due) : points.find(p => p[0] >= due && p[0] <= due + 7 * DAY)?.[1];
      if (!start || !end) continue;
      const move = end / start - 1;
      // Compare only forecasts whose baseline was stored at prediction time.
      // Avoid overlapping outcomes for a single instrument.
      if (day >= next && [21,30].includes(horizon) &&
          [usual,up].every(v => Number.isFinite(v) && v >= 0 && v <= 1)) {
        if (next === -Infinity) paired.symbols++;
        next = due;
        const daily = dates.get(day) ?? {n:0,error:0,baseline:0};
        daily.n++;
        daily.error += (up-Number(end>start))**2;
        daily.baseline += (usual-Number(end>start))**2;
        dates.set(day,daily);
        paired.n++;
        paired.model += (up - Number(end > start)) ** 2;
        paired.baseline += (usual - Number(end > start)) ** 2;
      }
      r.n++; r.up += up; r.fall += fall; r.rose += move > 0; r.fell += end <= start * .9; r.inside += move >= low && move <= high;
    }
  }
  for (const k of ['up', 'rose', 'fall', 'fell', 'inside']) r[k] /= r.n || 1;
  paired.dates = dates.size;
  paired.dailyModel=0;
  paired.dailyBaseline=0;
  for (const d of dates.values()) {
    paired.dailyModel+=d.error/d.n/dates.size;
    paired.dailyBaseline+=d.baseline/d.n/dates.size;
  }
  paired.model /= paired.n || 1;
  paired.baseline /= paired.n || 1;
  r.paired = paired;
  return r;
}

const pct = n => `${Math.round(n * 100)}%`;
const PLURAL = {stock: 'stocks', fund: 'index funds', crypto: 'coins'};

// The plain answer to "is this a good time?". It never says yes, because no tested signal earned that.
export function verdict(o, h, share = 0) {
  const lean = leaning(h), points = Math.round(Math.abs(h.up - h.usual) * 100), kinds = PLURAL[o.kind];
  const lines = [lean === 'level' ? "Past prices don't show that now is a better or worse time to buy than any other."
    : `The odds are ${points} points ${lean} than usual. In testing, a tilt like this was only just better than guessing.`];
  if (o.kind === 'crypto') lines.push('Over a typical month, more coins fell than rose.');
  lines.push({high: `It has been moving more than most ${kinds}, so expect a rougher ride.`, low: `It has been calmer than most ${kinds}.`, typical: `Its swings are about normal for ${kinds}.`}[o.risk]);
  if (o.belowHigh >= .2) lines.push(`It's ${pct(o.belowHigh)} below its highest close ${o.fullYear ? 'of the past year' : 'in the available history'}. That alone doesn't make it a bargain.`);
  if (share >= .25) lines.push(`It's already ${pct(share)} of your portfolio, so buying more would lean further on one thing.`);
  return {title: {level: 'No clear signal either way', better: 'Slightly better odds than usual', worse: 'Slightly worse odds than usual'}[lean], text: lines.join(' ')};
}

export const holdoutFor = (kind, days) => HOLDOUT.prices === MODEL.provenance?.prices &&
  HOLDOUT.coins === MODEL.provenance?.coins && HOLDOUT.results.find(r => r.kind === kind && r.days === days);

export function trust(o, h) {
  const t = h.test, lines = [
    `Tested on ${t.tested.toLocaleString('en-US')} past cases from ${t.from} to ${t.to}, using overlapping samples. These are not independent observations.`,
    o.kind === 'stock' ? 'Chance of a rise: barely better than quoting the average every time.' : "Chance of a rise: this is the historical average. Nothing tested beat it.",
    `Chance of a fall: for the riskiest tenth it said ${pct(t.riskiestSaid)} on average, and ${pct(t.riskiestWas)} did fall that far.`,
    `Likely range: meant to hold 8 times in 10. It held ${pct(t.inRange)} of the time, and ${pct(t.inRangeWorst)} in its worst year.`,
    "It only knows past prices. It can't see news, earnings, debt or whether the price is fair."];
  if (t.inRangeWorst < .5 || Math.abs(t.riskiestSaid - t.riskiestWas) > .08)
    lines.unshift('Poor calibration for this horizon. The model missed risk substantially in testing.');
  const check = holdoutFor(o.kind, h.days);
  if (check) {
    const {observed, startDates, symbols, missing, missingAsTotalLoss} = check;
    const skill = s => (Math.abs(s) * 100).toFixed(2) + '% ' + (s > 0 ? 'lower' : 'higher');
    lines.push(`Separate historical test on ${symbols} excluded symbols and ${startDates} non-overlapping start dates from ${check.firstStart}. We froze an earlier fit before these dates. Its 80% range covered ${pct(observed.coverage)} of ${observed.n.toLocaleString('en-US')} known outcomes.`);
    if (observed.rise.skill) lines.push('Probability error for a rise was ' + skill(observed.rise.skill) + ' than the historical average baseline.');
    if (observed.down10.skill) lines.push('Probability error for a 10% fall was ' + skill(observed.down10.skill) + ' than the baseline. Error uses mean squared probability differences.');
    if (missing) lines.push(`${missing} end prices were unavailable. Assuming total loss for each gives ${pct(missingAsTotalLoss.coverage)} range coverage. Entirely absent companies remain unmeasured.`);
  }
  lines.push('Overlapping dates and missing or discontinued investments can bias results.');
  if (o.kind === 'stock') lines.push('Companies that failed are mostly missing from the test data, so real risk is somewhat higher.');
  if (o.kind === 'crypto') lines.push("Only one month is shown, because longer forecasts for coins failed testing.");
  return lines;
}
