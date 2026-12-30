import {phase,rumorLead,validCheck,citedPublisher} from './events.js';
import {reportingGroups,outletOf} from './news.js';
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

// Summarize the owner's reference checks, never infer truth from price moves.
// Reusing an evidence URL at the same publisher counts only once. A later
// review of the same evidence supersedes the earlier one.
export function reviewHistory(saved) {
  const names=new Map();
  for (const n of [...saved].sort((a,b)=>(b.check?.at??0)-(a.check?.at??0))) {
    if (!validCheck(n.check) || phase(n.t)!=='rumor') continue;
    const name=citedPublisher(n.t) || n.s;
    const publisher=outletOf(name);
    const key=publisher==='other' ? name.toLowerCase().trim() : publisher;
    const url=new URL(n.check.url);
    url.hash='';
    for (const field of [...url.searchParams.keys()]) if (/^(utm_|fbclid|gclid)/i.test(field)) url.searchParams.delete(field);
    url.searchParams.sort();
    if (!names.has(key)) names.set(key,{name,seen:new Set(),supports:0,contradicts:0,uncertain:0});
    const group=names.get(key);
    if (group.seen.has(url.href)) continue;
    group.seen.add(url.href);
    group[n.check.result]++;
  }
  return [...names.values()].map(({seen,...g})=>({...g,n:seen.size})).sort((a,b)=>b.n-a.n || a.name.localeCompare(b.name));
}
