// When US stock markets trade: 9:30 to 4 in New York, Monday to Friday, except holidays.
// A few days a year close at 1. Those are not listed, which only means a few extra checks for prices.
const parts = new Intl.DateTimeFormat('en-US', {timeZone: 'America/New_York', year: 'numeric', month: 'numeric', day: 'numeric', weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23'});
export function newYork(ms) {
  const p = Object.fromEntries(parts.formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return {y: +p.year, m: +p.month, d: +p.day, week: 'SunMonTueWedThuFriSat'.indexOf(p.weekday) / 3, minutes: p.hour * 60 + +p.minute};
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
    moved(utc(y, 6, 19)), moved(utc(y, 7, 4)), nth(y, 9, 1, 1), nth(y, 11, 4, 4), moved(utc(y, 12, 25))];
  years.set(y, new Set(list));
  return years.get(y);
}
export const tradingDay = t => week(t) > 0 && week(t) < 6 && !holidays(new Date(t).getUTCFullYear()).has(t);

export function isOpen(ms = Date.now()) {
  const n = newYork(ms);
  return n.minutes >= 570 && n.minutes < 960 && tradingDay(utc(n.y, n.m, n.d));
}
// The most recent day whose closing price exists, as midnight UTC of that day.
export function lastClosed(ms = Date.now()) {
  const n = newYork(ms);
  let t = utc(n.y, n.m, n.d);
  if (n.minutes < 960) t -= DAY;
  while (!tradingDay(t)) t -= DAY;
  return t;
}
// 4 PM in New York on a given day.
export function closeOf(day) {
  const guess = day + 20 * 3_600_000; // right in summer, an hour early in winter
  return guess + (960 - newYork(guess).minutes) * 60_000;
}
