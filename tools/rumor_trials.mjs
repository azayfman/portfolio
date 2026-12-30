// Public, prospective paper observations. Use the time we first saw a report,
// never backdate an entry to an earlier publication timestamp.
import {companyIndex, eventKey, phase, WEEK} from '../js/events.js';
import {closeOf} from '../js/market.js';

const day = 86400000;
export function trials(previous, items, scan, now) {
  const index = companyIndex(scan.stocks);
  const records = previous.filter(r => r.seen > now - 90*day).map(r => ({...r}));
  const current = new Map(records.map(r => [r.symbol+'|'+r.topic, r]));
  const reports = items.filter(n => n.k === 'news' && n.at <= now && n.at > now-WEEK)
    .sort((a,b) => a.at-b.at);
  for (const n of reports) {
    const type = phase(n.t), topic = eventKey(n.t);
    if (!topic || !['rumor','announcement','ended','denial'].includes(type)) continue;
    for (const symbol of index(n)) {
      const key = symbol+'|'+topic, prior = current.get(key);
      if (type === 'rumor') {
        if (n.at < now-day || (prior && (now-prior.seen < WEEK || !prior.done))) continue;
        const row = {symbol,topic,source:n.s,reported:n.at,seen:now};
        records.push(row);
        current.set(key,row);
      } else if (prior && !prior.done && !prior.update && n.at > prior.reported && now-prior.seen <= WEEK) {
        prior.update = now;
        prior.reason = type;
      }
    }
  }
  const bySymbol = new Map(scan.stocks.map(s => [s.symbol,s]));
  const closes = scan.days.map(closeOf);
  for (const r of records) {
    if (r.done) continue;
    if (now-r.seen > 21*day) { r.done='missing'; continue; }
    const start = closes.findIndex(t => t > r.seen);
    if (start <= 0 || closes[start] > now) continue;
    if (r.update && r.update <= closes[start]) { r.done='skipped'; continue; }
    const response = r.update ? closes.findIndex(t => t > r.update) : -1;
    const exit = response < 0 ? start+5 : Math.min(response,start+5);
    if (exit >= closes.length || closes[exit] > now) continue;
    const p = bySymbol.get(r.symbol)?.closes;
    if (!p) continue;
    r.done = exit === response ? r.reason : 'timeout';
    r.entry = closes[start];
    r.exit = closes[exit];
    r.move = p[exit]/p[start]-1;
    r.spy = scan.spy[exit]/scan.spy[start]-1;
  }
  return records;
}
