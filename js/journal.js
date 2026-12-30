// Keep only the fields needed to inspect a paper trade. Headlines on
// secondary sites can describe the same report as an earlier publication.
export function citation(n, end) {
  if (typeof n?.t!=='string' || !n.t.trim() || typeof n.s!=='string' || !n.s.trim() ||
      typeof n.u!=='string' || n.u.length>4096 || !Number.isFinite(n.at) || n.at<=0 || n.at>end) return null;
  try {
    const link = new URL(n.u);
    if (link.protocol!=='https:' || link.username || link.password) return null;
    return {t:n.t.slice(0,300),s:n.s.slice(0,80),u:link.href,at:n.at};
  } catch { return null; }
}

export function observations(input,end) {
  if (!Array.isArray(input) || !Number.isFinite(end)) return [];
  const list=[];
  for (const r of input.slice(-3000)) {
    if (!/^[A-Z]{1,5}(?:\.[A-Z])?$/.test(r?.symbol ?? '') || typeof r?.symbol!=='string' ||
        typeof r.topic!=='string' || typeof r.source!=='string' || !Number.isFinite(r.seen) ||
        r.seen<=0 || r.seen>end || r.seen<end-90*86400000) continue;
    const row={symbol:r.symbol,topic:r.topic.slice(0,120),source:r.source.slice(0,80),seen:r.seen};
    if (r.lead===15) row.lead=15;
    if (Number.isFinite(r.reported) && r.reported<=r.seen && r.reported>0) row.reported=r.reported;
    const first=citation(r.first,r.seen);
    if (first && first.at===row.reported && first.s===row.source) row.first=first;
    if (Number.isFinite(r.update) && r.update>=r.seen && r.update<=end) {
      row.update=r.update;
      const response=citation(r.response,r.update);
      if (response && response.at>row.reported) row.response=response;
    }
    if (r.done && !['skipped','missing'].includes(r.done)) {
      if (!['announcement','denial','ended','timeout'].includes(r.done) ||
          ![r.entry,r.exit,r.move,r.spy].every(Number.isFinite) || r.move < -1 || r.spy < -1 ||
          r.entry<=r.seen || r.exit<=r.entry || r.exit>end) continue;
      Object.assign(row,{entry:r.entry,exit:r.exit,move:r.move,spy:r.spy});
    }
    if (r.done) row.done=r.done;
    list.push(row);
  }
  return list;
}

// A cost of b basis points buys at (1+b) times the close and sells at
// (1-b) times the close. SPY remains gross to show a conservative hurdle.
export function netMove(move,bps=0) {
  if (!Number.isFinite(move) || move < -1 || !Number.isFinite(bps) || bps<0 || bps>1000) return null;
  if (!bps) return move;
  const rate=bps/10000;
  return (1+move)*(1-rate)/(1+rate)-1;
}

export function outcomes(rows,bps=0) {
  const finished=rows.filter(r=>Number.isFinite(r.move) && Number.isFinite(r.spy));
  const n=finished.length;
  if (!n || netMove(0,bps)==null) return null;
  const moves=finished.map(r=>netMove(r.move,bps));
  const higher=moves.filter((m,i)=>m>finished[i].spy).length;
  const positive=moves.filter(m=>m>0).length;
  const mean=moves.reduce((a,b)=>a+b,0)/n, spy=finished.reduce((s,r)=>s+r.spy,0)/n;
  const sorted=moves.slice().sort((a,b)=>a-b);
  const median=(sorted[Math.floor((n-1)/2)]+sorted[Math.floor(n/2)])/2;
  // Wilson score interval, descriptive only. Individual observations may
  // share a company, an event or a market session.
  const z=1.959964, p=higher/n;
  const mid=(p+z*z/(2*n))/(1+z*z/n);
  const radius=z*Math.sqrt((p*(1-p)+z*z/(4*n))/n)/(1+z*z/n);
  return {n,positive,higher,mean,spy,excess:mean-spy,median,worst:sorted[0],best:sorted.at(-1),
    low:Math.max(0,mid-radius),high:Math.min(1,mid+radius)};
}
