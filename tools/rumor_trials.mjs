import {citation} from '../js/journal.js';
// Public, prospective paper observations. Use the time we first saw a report,
// never backdate an entry to an earlier publication timestamp.
import {companyIndex, eventKey, phase, rumorLead, WEEK} from '../js/events.js';
import {closeOf, marketDay, tradingDay} from '../js/market.js';

const day = 86400000;
// Do not pick a later available quote when the intended session is missing.
// A lead time prevents entries being priced at the very instant of detection.
export function nextClose(at, lead=15) {
  const cutoff=at+lead*60000;
  let d=marketDay(cutoff);
  while (!tradingDay(d) || closeOf(d)<=cutoff) d+=day;
  return d;
}
export function laterSession(d,n) {
  while (n>0) { d+=day; if (tradingDay(d)) n--; }
  return d;
}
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
    // Publisher tags can include peers or an entire industry.
    for (const symbol of index({t:n.t})) {
      const key = symbol+'|'+topic, prior = current.get(key);
      if (type === 'rumor') {
        if (!rumorLead(n.t) || n.at < now-day || (prior && (now-prior.seen < WEEK || !prior.done))) continue;
        const row = {symbol,topic,source:n.s,reported:n.at,seen:now,lead:15,first:citation(n,now)};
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
  const calendar = new Map(scan.days.map((d,i)=>[d,i]));
  for (const r of records) {
    if (r.done) continue;
    if (now-r.seen > 21*day) { r.done='missing'; continue; }
    const entryDay = nextClose(r.seen, r.lead ?? 0);
    if (closeOf(entryDay)>now) continue;
    if (r.update && r.update<=closeOf(entryDay)) { r.done='skipped'; continue; }
    const responseDay = r.update ? nextClose(r.update, r.lead ?? 0) : Infinity;
    const exitDay = Math.min(responseDay,laterSession(entryDay,5));
    if (closeOf(exitDay)>now) continue;
    const start = calendar.get(entryDay), exit=calendar.get(exitDay);
    const p=bySymbol.get(r.symbol)?.closes;
    if (!p || start==null || exit==null ||
        ![p[start],p[exit],scan.spy[start],scan.spy[exit]].every(v=>Number.isFinite(v) && v>0)) continue;
    r.done = exitDay===responseDay ? r.reason : 'timeout';
    r.entry = closeOf(entryDay);
    r.exit = closeOf(exitDay);
    r.move = p[exit]/p[start]-1;
    r.spy = scan.spy[exit]/scan.spy[start]-1;
  }
  return records;
}
