// When US stock markets trade: 9:30 to 4 in New York, Monday to Friday, except holidays.
// US equities also have scheduled early closes at 1 PM Eastern.
const parts = new Intl.DateTimeFormat('en-US', {timeZone: 'America/New_York', year: 'numeric', month: 'numeric', day: 'numeric', weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23'});
// Trade prints, watchlist rows and quotes often share the same minute.
// Key by UTC minute so both sides of the fall DST transition stay distinct.
const minutes = new Map();
function eastern(ms) {
  const key = Math.floor((typeof ms==='number' ? Math.trunc(ms) : new Date(ms).getTime()) / 60000);
  let result = minutes.get(key);
  if (!result) {
    const p = Object.fromEntries(parts.formatToParts(ms instanceof Date ? ms : new Date(ms)).map(x => [x.type, x.value]));
    const y=+p.year, m=+p.month, d=+p.day;
    result={day:utc(y,m,d), clock:{y,m,d,week:'SunMonTueWedThuFriSat'.indexOf(p.weekday)/3, minutes:p.hour*60 + +p.minute}};
    if (minutes.size>=4096) minutes.clear();
    minutes.set(key,result);
  }
  return result;
}
export function newYork(ms) {
  return {...eastern(ms).clock};
}

const DAY = 86_400_000, utc = (y, m, d) => Date.UTC(y, m - 1, d), week = t => new Date(t).getUTCDay();
const nth = (y, m, day, n) => { const first = utc(y, m, 1); return first + ((day - week(first) + 7) % 7 + (n - 1) * 7) * DAY; };
function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - c % 4) % 7, n = h + l - 7 * Math.floor((a + 11 * h + 22 * l) / 451) + 114;
  return utc(y, Math.floor(n / 31), n % 31 + 1);
}
const years = new Map();
function holidays(y) {
  if (years.has(y)) return years.get(y);
  // A holiday on a Sunday is taken on Monday, and on a Saturday the Friday before, except that New Year's never moves back a year.
  const moved = t => week(t) === 0 ? t + DAY : week(t) === 6 ? t - DAY : t, newYear = utc(y, 1, 1), lastMay = utc(y, 5, 31);
  const list = [week(newYear) === 6 ? 0 : moved(newYear), nth(y, 1, 1, 3), nth(y, 2, 1, 3), easter(y) - 2 * DAY, lastMay - (week(lastMay) + 6) % 7 * DAY,
    moved(utc(y, 7, 4)), nth(y, 9, 1, 1), nth(y, 11, 4, 4), moved(utc(y, 12, 25))];
  if (y >= 2022) list.push(moved(utc(y, 6, 19))); // First exchange observance of Juneteenth
  if (y === 2018) list.push(utc(2018, 12, 5)); // National Day of Mourning
  if (y === 2025) list.push(utc(2025, 1, 9)); // National Day of Mourning
  years.set(y, new Set(list));
  return years.get(y);
}
export const tradingDay = t => week(t) > 0 && week(t) < 6 && !holidays(new Date(t).getUTCFullYear()).has(t);

export function marketDay(ms) {
  return eastern(ms).day;
}

function closingMinute(day) {
  const y = new Date(day).getUTCFullYear();
  // Only used for trading days. A July 3 or December 24 observed holiday is closed all day.
  return day === nth(y, 11, 4, 4) + DAY || day === utc(y, 7, 3) || day === utc(y, 12, 24) ? 780 : 960;
}

// Provider timestamps identify the beginning of a bar. Keep all three
// trading windows on the same New York date even after UTC midnight.
export function stockSession(ms) {
  const info=eastern(ms), {clock:n,day}=info;
  if (info.session===undefined) {
    info.session=n.minutes<240 || n.minutes>=1200 || !tradingDay(day) ? null :
      n.minutes<570 ? 'Premarket' : n.minutes<closingMinute(day) ? 'Regular' : 'After hours';
  }
  return info.session;
}
export function isOpen(ms = Date.now()) {
  return stockSession(ms)==='Regular';
}
// The most recent day whose closing price exists, as midnight UTC of that day.
export function lastClosed(ms = Date.now()) {
  const info=eastern(ms), n=info.clock;
  if (info.closed!==undefined) return info.closed;
  let t=info.day;
  if (n.minutes < closingMinute(t)) t -= DAY;
  while (!tradingDay(t)) t -= DAY;
  info.closed=t;
  return t;
}
// Session close in New York, including daylight saving time.
export function closeOf(day) {
  const guess = day + 20 * 3_600_000; // right in summer, an hour early in winter
  const info=eastern(guess);
  if (info.closeDay!==day) { info.closeDay=day; info.closeMinute=closingMinute(day); }
  return guess + (info.closeMinute - info.clock.minutes) * 60_000;
}

// Rebase targets once for each confirmed split. Existing hit records retain the
// price and threshold that were in effect when they were triggered.
export function adjustTargets(item, splits = []) {
  if (item.type !== 'stock' || !item.targetAt || !splits.length) return null;
  const day = marketDay(item.targetAt);
  const later = splits.filter(([d]) => d > day);
  if (!later.length) return null;
  const factor = later.reduce((ratio, [, n]) => ratio * n, 1);
  if (!Number.isFinite(factor) || factor <= 0) return null;
  return {
    above: item.above ? item.above / factor : null,
    below: item.below ? item.below / factor : null,
    targetAt: closeOf(later.at(-1)[0]) - (closingMinute(later.at(-1)[0]) - 570) * 60_000,
  };
}

// A daily high/low can only establish a crossing when its entire time window
// follows creation of the target. Both sides may have crossed between checks.
export function crossedTargets(item, quote) {
  const since = item.targetAt ?? 0;
  if (!quote?.at || quote.at < since && (quote.closing || quote.fetchedAt < since || since - quote.at > 120_000)) return [];
  const stock = item.type === 'stock';
  const day = stock ? marketDay(quote.at) : null;
  const start = stock ? closeOf(day) - (closingMinute(day) - 570) * 60_000 : quote.at - DAY;
  const range = since && start >= since;
  const hits = [];
  for (const side of ['above', 'below']) {
    if (!item[side] || item.hit?.side === side || item.hit?.other?.side === side) continue;
    if (side === 'below' && item.trail && quote.at < Math.max(since,item.trailAt || 0)) continue;
    const above = side === 'above', target = item[side];
    const crossed = price => price > 0 && (above ? price >= target : price <= target);
    const price = crossed(quote.price) ? quote.price : range && (above || !item.trail) && (above ? quote.high : quote.low);
    if (crossed(price)) hits.push({side, target, price, at: quote.at});
  }
  return hits;
}

// Move only on a newer observed price. A daily high/low cannot tell us which
// came first, so neither is used to raise or trigger a trailing threshold.
export function advanceTrail(item, quote) {
  if (!item.trail || !item.below || item.hit?.side === 'below' || item.hit?.other?.side === 'below' ||
      !Number.isFinite(quote?.price) || !(quote.price > 0) ||
      !(quote.at > Math.max(item.targetAt || 0,item.trailAt || 0))) return null;
  return {below:Math.max(item.below,quote.price*(1-item.trail/100)),trailAt:quote.at};
}

// Compare each observation with its own market clock. A whole delayed
// watchlist should not make all of its entries appear current.
export function quoteHealth(type, q, now = Date.now()) {
  if (!q) return 'No price';
  if (!(q.at > 0) || !Number.isFinite(q.at)) return 'Unknown time';
  const age = now - q.at;
  if (age < -60000) return 'Check clock';
  if (type === 'crypto') return age > 180000 ? 'Delayed' : 'Recent';
  if (q.at < closeOf(lastClosed(now)) - 60000) return 'Older session';
  if (isOpen(now) && age > 15 * 60000) return 'Delayed';
  return q.closing ? 'Daily close' : 'Recent';
}

// A supplied future date takes precedence over a prior-year estimate.
export function upcomingEarnings(dates=[],now=marketDay(Date.now()),live=null) {
  const valid=dates.filter(d=>Number.isSafeInteger(d) && d%DAY===0 && d>0);
  if (Number.isSafeInteger(live) && live%DAY===0 && live>=now && live<=now+120*DAY)
    return {at:live,estimated:false};
  const future=valid.filter(d=>d>=now && d<=now+120*DAY);
  if (future.length) return {at:Math.min(...future),estimated:false};
  const past=valid.filter(d=>d<now);
  if (!past.length || Math.max(...past)<now-130*DAY) return null;
  const at=Math.min(...past.map(d=>d+364*DAY).filter(d=>d>=now));
  return at<=now+90*DAY ? {at,estimated:true} : null;
}

const BONDS = new Set('BND AGG BNDX TLT IEF SHY GOVT LQD HYG JNK MUB TIP SCHP VCIT VCSH VGIT VGSH VGLT BSV BIV BLV SGOV BIL SHV SPAB SCHZ FBND BNDW EMB IGSB USFR JPST MINT USIG IUSB USHY FLOT SHYG MBB VTEB VCLT SCHI SCHO SCHR TLTW TFLO ICSH SPSB'.split(' '));
export const isBondFund = item => item.type === 'stock' && (BONDS.has(item.symbol) || /\b(?:bond|treasury|fixed income)\b.*\b(?:fund|etf)\b/i.test(item.name ?? ''));
