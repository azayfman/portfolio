import {phase,rumorLead,validCheck,citedPublisher} from './events.js';
import {evidenceKey,reportingGroups,outletOf} from './news.js';
const DAY=86400000;

// A transparent order for deciding what to read. Keep time, source breadth
// and trading activity separate from the price score and Outlook.
export function readingOrder(a,b) {
  return b.open-a.open || b.named-a.named || b.fresh-a.fresh ||
    Math.min(3,b.groups)-Math.min(3,a.groups) || b.unusual-a.unusual ||
    b.latest.at-a.latest.at;
}
// This measures breadth of coverage, never the probability of a claim.
// A denial, press release, unnamed feed or social post adds no news source.
const wires = new Set(['prnewswire','businesswire','globe','hn','stocktwits']);
export function leadGroups(reports) {
  return reportingGroups(reports.filter(n => n.k==='news' && n.s?.trim() &&
    !wires.has(outletOf(n.s)) && rumorLead(n.t)));
}
export function contextFor(stock,thread,latestClose,now,index) {
  const latest=thread.reports[0];
  const open=!thread.followUp && rumorLead(latest.t);
  const groups=leadGroups(thread.reports).length;
  const named=thread.reports.some(n=>index({t:n.t}).has(stock.symbol));
  const age=now-thread.first.at;
  const fresh=age>=0 && age<DAY;
  const awaitingClose=latestClose<=thread.first.at;
  const unusual=!awaitingClose && stock.volume>=1.5;
  const status=thread.followUp ? phase(thread.followUp.t) : open ? 'open' : 'caution';
  return {thread,latest,open,groups,named,fresh,age,awaitingClose,unusual,status};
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
    const url=evidenceKey(n.check.url);
    if (!url || url===evidenceKey(n.u)) continue;
    if (!names.has(key)) names.set(key,{name,seen:new Set(),supports:0,contradicts:0,uncertain:0});
    const group=names.get(key);
    if (group.seen.has(url)) continue;
    group.seen.add(url);
    group[n.check.result]++;
  }
  return [...names.values()].map(({seen,...g})=>({...g,n:seen.size})).sort((a,b)=>b.n-a.n || a.name.localeCompare(b.name));
}

export const sourceCount=list=>new Set(list.map(n=>outletOf(n.s)==='other'?n.s.toLowerCase():outletOf(n.s))).size;
const threadFilters={
  hour:t=>t.open && t.fresh && t.age<3600000,
  sixHours:t=>t.open && t.fresh && t.age<6*3600000,
  priority:t=>t.open && t.named && t.fresh && t.groups>1,
  beforeClose:t=>t.open && t.awaitingClose,
  volumeNews:t=>t.open && t.unusual,
  named:t=>t.named,
  distinct:t=>t.groups>1,
  multi:t=>sourceCount(t.thread.reports)>1,
  pending:t=>t.open,
  updated:t=>!!t.thread.followUp,
  fresh:t=>t.open && t.fresh,
  responded:t=>t.status==='announcement'
};

// Rank and display the same topic that passed the filter. A single company
// may simultaneously have an open deal rumor and a denial on another topic.
export function filteredThreads(priorities,choice,order,rumorsOnly=false) {
  const statusFilter=rumorsOnly && ['denial','ended','announcement'].includes(choice);
  if (!statusFilter && !Object.hasOwn(threadFilters,choice)) return null;
  const matches=new Map();
  for (const [symbol,list] of priorities) {
    const eligible=list.filter(statusFilter?t=>t.status===choice:threadFilters[choice]);
    if (!eligible.length) continue;
    if (order==='newest' || order==='sources') eligible.sort((a,b)=>
      (order==='sources' ? sourceCount(b.thread.reports)-sourceCount(a.thread.reports) : 0) ||
      b.latest.at-a.latest.at);
    matches.set(symbol,eligible[0]);
  }
  return matches;
}
