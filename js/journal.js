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
