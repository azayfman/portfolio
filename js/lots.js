// Net proceeds or all-in purchase cost, in the units entered before splits.
export function tradeAmount(t) {
  if (t.k === 'dividend') return t.n;
  return t.net ?? (t.p == null ? null : t.n * t.p + (t.k === 'buy' ? 1 : -1) * (t.fee || 0));
}

// A broker can round the total of a fractional fill to the nearest cent.
// Only accept this override within half a cent of the independently priced fill.
export function validNet(t) {
  if (t.net === undefined) return true;
  if (t.k === 'dividend' || !Number.isFinite(t.p) || t.p < 0 ||
      !Number.isFinite(t.net) || t.net <= 0 || t.open) return false;
  const expected = tradeAmount({...t,net:undefined});
  return Math.abs(t.net - expected) <= .005001;
}

// Older feeds rounded reverse splits to six decimals. Recover simple
// reciprocals so a 1:3 split of three shares can be closed out in full.
export function splitRatio(ratio) {
  const denominator = Math.round(1 / ratio);
  return ratio > 0 && ratio < 1 && denominator <= 1000 && +(1 / denominator).toFixed(6) === ratio ? 1 / denominator : ratio;
}

// How many of today's shares one share from that day has become.
export const splitSince = (day, splits = []) => splits.reduce((n, [d, ratio]) => d > day ? n * splitRatio(ratio) : n, 1);

// A US long-term holding must be held beyond its first anniversary.
export function longTermStart(bought) {
  const date = new Date(bought);
  const month = date.getUTCMonth();
  date.setUTCFullYear(date.getUTCFullYear()+1);
  if (date.getUTCMonth() !== month) date.setUTCDate(0);
  return date.getTime()+86400000;
}
export function longTerm(bought,sold){
  return sold >= longTermStart(bought);
}

const validId = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(id);
const close = (a,b) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a-b) <= 1e-10 * Math.max(Math.abs(a),Math.abs(b));

// References identify a purchase, never just its date or row index.
// Sale allocations are expressed in units on the sale date.
export function validLotFields(t) {
  if (t.lotId != null && (t.k !== 'buy' || !validId(t.lotId))) return false;
  if (t.lots == null) return true;
  return t.k === 'sell' && Array.isArray(t.lots) && t.lots.length > 0 &&
    t.lots.every(a => validId(a?.id) && a.n > 0 && Number.isFinite(a.n)) &&
    new Set(t.lots.map(a => a.id)).size === t.lots.length &&
    close(t.lots.reduce((n,a) => n+a.n, 0), t.n);
}

export function validLotReferences(trades) {
  const ids = new Set();
  for (const t of trades) {
    if (!validLotFields(t)) return false;
    if (t.lotId) {
      if (ids.has(t.lotId)) return false;
      ids.add(t.lotId);
    }
    if (t.lots?.some(a=>!ids.has(a.id))) return false;
  }
  return true;
}

// "recorded" applies explicit instructions to individual sales with FIFO
// elsewhere. Other methods are independent what-if comparisons.
export function compareLots(trades, splits = [], method = false) {
  if (method === 'recorded' && !validLotReferences(trades)) return null;
  const lots = [], sales = [], bySale = new Map();
  const byId = method==='recorded' ? new Map() : null;
  let realized = 0, first = 0, needsSort = false;
  for (const trade of trades) {
    if (trade.k === 'dividend') continue;
    if (trade.p == null || trade.open) return null;
    const factor = splitSince(trade.d,splits), quantity = trade.n * factor;
    const net = tradeAmount(trade);
    if (!(quantity > 0) || !Number.isFinite(quantity) || !Number.isFinite(net/quantity)) return null;
    if (trade.k === 'buy') {
      const lot = {trade,date:trade.d,quantity,price:net/quantity};
      lots.push(lot);
      if (byId && trade.lotId) byId.set(trade.lotId,lot);
      if (method==='highest') needsSort = true;
      continue;
    }
    const firstSale=sales.length;
    let remaining = quantity, gain = 0;
    function consume(lot, amount) {
      const sold = Math.min(lot.quantity, amount);
      const profit = sold * (net/quantity - lot.price);
      sales.push({bought:lot.date,sold:trade.d,units:sold,saleUnits:sold/factor,profit,long:longTerm(lot.date,trade.d),
        proceeds:sold*net/quantity,basis:sold*lot.price,lotId:lot.trade.lotId});
      gain += profit;
      remaining -= sold;
      lot.quantity -= sold;
      if (lot.quantity <= sold * Number.EPSILON * 8) {
        if (byId && lot.trade.lotId) byId.delete(lot.trade.lotId);
        // A sale can exhaust many lots. Skip depleted entries at either
        // edge and compact the list only when needed for display or sorting.
        lot.quantity = 0;
        while (lots.length && !lots.at(-1).quantity) lots.pop();
        while (first<lots.length && !lots[first].quantity) first++;
        if (!lots.length) first = 0;
      }
    }
    if (method === 'recorded' && trade.lots) {
      for (const {id,n} of trade.lots) {
        const selected = byId.get(id), amount = n*factor;
        if (!selected || (amount > selected.quantity && !close(amount,selected.quantity))) return null;
        consume(selected,amount);
      }
    } else {
      // Partial sales do not change prices or the ordering of equal-cost lots.
      if (method === 'highest' && needsSort) {
        if (first) { lots.splice(0,first); first = 0; }
        lots.sort((a,b)=>b.price-a.price);
        needsSort = false;
      }
      while (remaining > quantity*1e-10 && lots.length) {
        consume(method === true ? lots.at(-1) : lots[first],remaining);
      }
    }
    if (Math.abs(remaining) > quantity*1e-10) return null;
    if (method==='recorded') {
      // Only lots remaining after this fill can be earlier replacements.
      // Recorded lots remain chronological and the tail is always open.
      const recent=lots.at(-1)?.date >= trade.d-30*86400000;
      for (let i=firstSale;i<sales.length;i++) if (sales[i].profit<0) {
        sales[i].recentHolding=recent;
        sales[i].saleTrade=trade;
      }
    }
    realized += gain;
    bySale.set(trade,gain);
  }
  const open = byId ? lots.filter(l=>l.quantity>0) : first ? lots.slice(first) : lots;
  return {realized,lots:open,sales,bySale,basis:open.reduce((v,l)=>v+l.quantity*l.price,0)};
}

// Assign stable purchase IDs only when the owner selects specific lots.
// Return new records so cancelling never mutates the existing ledger.
export function assignLots(trades, sale, choices, idFor = () => crypto.randomUUID()) {
  const ids = new Map(), lots = [], known = new Set(trades);
  for (const {trade,n} of choices) {
    if (n === 0) continue;
    if (!trade || trade.k !== 'buy' || !known.has(trade) || ids.has(trade)) return null;
    const id = trade.lotId || idFor();
    ids.set(trade,id);
    lots.push({id,n});
  }
  const result = trades.map(t => t === sale ? {...t,lots} : ids.has(t) ? {...t,lotId:ids.get(t)} : t);
  return known.has(sale) && validLotReferences(result) ? result : null;
}
