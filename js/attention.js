import {phase,rumorLead} from './events.js';
import {reportingGroups} from './news.js';
const DAY=86400000;

// A transparent order for deciding what to read. Keep time, source breadth
// and trading activity separate from the price score and Outlook.
export function readingOrder(a,b) {
  return b.open-a.open || b.named-a.named || b.fresh-a.fresh ||
    Math.min(3,b.groups)-Math.min(3,a.groups) || b.unusual-a.unusual ||
    b.latest.at-a.latest.at;
}
export function contextFor(stock,thread,latestClose,now,index) {
  const latest=thread.reports[0];
  const open=!thread.followUp && rumorLead(latest.t);
  const groups=reportingGroups(thread.reports).length;
  const named=thread.reports.some(n=>index({t:n.t}).has(stock.symbol));
  const fresh=thread.first.at>now-DAY;
  const awaitingClose=latestClose<=thread.first.at;
  const unusual=!awaitingClose && stock.volume>=1.5;
  const status=thread.followUp ? phase(thread.followUp.t) : open ? 'open' : 'caution';
  return {thread,latest,open,groups,named,fresh,awaitingClose,unusual,status};
}

export function researchList(stocks,byStock,latestClose,now,index) {
  const result=new Map();
  for (const r of stocks) {
    const threads=byStock.get(r.symbol)?.threads;
    if (!threads?.length) continue;
    result.set(r.symbol,threads.map(t=>contextFor(r,t,latestClose,now,index)).sort(readingOrder));
  }
  return result;
}
