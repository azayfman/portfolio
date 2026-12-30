import {citation} from '../js/journal.js';
// Public, prospective paper observations. Use the time we first saw a report,
// never backdate an entry to an earlier publication timestamp.
import {companyIndex, eventKey, phase, WEEK} from '../js/events.js';
import {closeOf} from '../js/market.js';

const day = 86400000;
export function trials(previous, items, scan, now) {
  const index = companyIndex(scan.stocks);
  const records = previous.filter(r => r.seen > now - 90*day).map(r => ({...r}));
  const reports = items.filter(n => n.k === 'news' && n.at <= now && n.at > now-WEEK)
    .sort((a,b) => a.at-b.at);
  // Attach pre-upgrade reports only when every saved identifier matches.
  // Never re-date a detection or rewrite a completed return.
  for (const r of records) {
    if (r.first || r.done) continue;
    const found=reports.filter(n=>n.s===r.source && n.at===r.reported && phase(n.t)==='rumor' && index(n).has(r.symbol));
    if (found.length===1) {
      r.first=citation(found[0],r.seen);
      r.topic=eventKey(found[0].t) ?? r.topic;
    }
  }
  const current = new Map(records.map(r => [r.symbol+'|'+r.topic, r]));
  for (const n of reports) {
    const type = phase(n.t), topic = eventKey(n.t);
    if (!topic || !['rumor','announcement','ended','denial'].includes(type)) continue;
    for (const symbol of index(n)) {
      const key = symbol+'|'+topic, prior = current.get(key);
      if (type === 'rumor') {
        if (n.at < now-day || (prior && (now-prior.seen < WEEK || !prior.done))) continue;
        const row = {symbol,topic,source:n.s,reported:n.at,seen:now,first:citation(n,now)};
        records.push(row);
        current.set(key,row);
      } else if (prior && !prior.done && !prior.update && n.at > prior.reported && now-prior.seen <= WEEK) {
        prior.update = now;
        prior.reason = type;
        prior.response = citation(n,now);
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
