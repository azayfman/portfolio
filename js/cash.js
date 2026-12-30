import {tradeAmount} from './lots.js';

// Original fills are in trade-date units, so splits never change dollars.
// Start with the given opening balance. Current cash already includes transfers.
const cents = amount => Number.isSafeInteger(Math.round(amount * 100)) ? Math.round(amount * 100) / 100 : null;
export function reconcileCash({items, flows}, start, opening, end) {
  const sums = {transfers: 0, buy: 0, sell: 0, dividend: 0};
  let missing = 0, undated = 0;
  const days = new Map();
  function add(d, kind, amount) {
    if (d < start || d > end) return;
    const entry = days.get(d) ?? {d, net:0, incomplete:false};
    if (!Number.isFinite(amount)) {
      missing++;
      entry.incomplete = true;
    } else {
      sums[kind] += amount;
      entry.net += kind === 'buy' ? -amount : amount;
    }
    days.set(d, entry);
  }
  for (const f of flows) add(f.d, 'transfers', f.amount);
  for (const item of items) for (const t of item.trades) {
    if (t.open) { undated++; continue; }
    add(t.d, t.k, tradeAmount(t));
  }
  const history = [...days.values()].sort((a,b) => a.d-b.d);
  // Fractional fills can cost fractions of a cent. Round balances only for
  // display and saving, and stop once any necessary price is missing.
  let total = opening;
  for (const row of history) {
    total = row.incomplete ? NaN : total + row.net;
    row.balance = cents(total);
    if (row.incomplete) row.net = null;
  }
  return {...sums, missing, undated, history, balance: cents(total)};
}
