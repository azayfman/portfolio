// Sums and wording for numbers. No page access, so it can be tested on its own.
export const isHeld = i => i.shares > 0;

export function position(item, quote) {
  if (!quote) return null;
  const value = item.shares * quote.price;
  return {
    value,
    day: quote.prev ? item.shares * (quote.price - quote.prev) : null,
    gain: item.cost === null ? null : value - item.shares * item.cost,
    paid: item.cost === null ? null : item.shares * item.cost,
  };
}

// Holdings without a price or a cost are left out of the sums they would distort, and counted so the page can say so.
export function totals(items, quotes) {
  const t = {value: 0, day: 0, dayBase: 0, gain: 0, paid: 0, held: 0, unpriced: 0, uncosted: 0, crypto: false};
  for (const item of items.filter(isHeld)) {
    t.held++;
    if (item.type === 'crypto') t.crypto = true;
    const p = position(item, quotes[item.id]);
    if (!p) { t.unpriced++; continue; }
    t.value += p.value;
    if (p.day !== null) { t.day += p.day; t.dayBase += p.value - p.day; }
    if (p.gain === null) t.uncosted++; else { t.gain += p.gain; t.paid += p.paid; }
  }
  return t;
}

const usd = (n, digits) => n.toLocaleString('en-US', {style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: digits});
export const money = n => usd(n, 2);
export const price = n => usd(n, Math.abs(n) < 1 ? 6 : 2);
const signed = (n, text) => (n > 0 ? '+' : n < 0 ? '\u2212' : '') + text;
// Decide the sign after rounding, so a hair below zero does not show as "-$0.00".
const settle = (n, digits) => +n.toFixed(digits) || 0;
export const change = (n, small = false) => { const d = small ? 6 : 2, r = settle(n, d); return signed(r, usd(Math.abs(r), d)); };
export const percent = (part, base) => { if (!base) return ''; const r = settle(part / base * 100, 2); return signed(r, Math.abs(r).toFixed(2) + '%'); };
export const tone = n => settle(n, 6) > 0 ? 'up' : settle(n, 6) < 0 ? 'down' : 'flat';

export function when(ms, now = Date.now()) {
  const d = new Date(ms), today = new Date(now).toDateString() === d.toDateString();
  const time = d.toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'});
  return today ? time : `${d.toLocaleDateString([], {month: 'short', day: 'numeric'})}, ${time}`;
}
