// Consecutive 21-session periods. One fully invested, equally weighted
// long-only basket per strategy, or cash at zero when there are no entries.
export const fee=.001;
export const net=gross=>(1+gross)*(1-fee)/(1+fee)-1;
const mean=a=>a.reduce((sum,v)=>sum+v,0)/a.length;
export function metrics(periods){
  if(!periods.length) return null;
  const returns=periods.map(r=>r.positions?net(r.gross):0);
  const avg=mean(returns),sorted=returns.slice().sort((a,b)=>a-b);
  const n=periods.length;
  let capital=1,peak=1,drawdown=0;
  for(const r of returns){
    capital*=1+r;
    peak=Math.max(peak,capital);
    drawdown=Math.min(drawdown,capital/peak-1);
  }
  const variance=returns.reduce((v,r)=>v+(r-avg)**2,0)/(n-1);
  const gross=mean(periods.map(r=>r.gross)), spy=mean(periods.map(r=>r.spy));
  const active=periods.filter(r=>r.positions);
  if(!active.length) return null;
  return {n,active:active.length,win:active.filter(r=>net(r.gross)>0).length/active.length,
    avg,median:(sorted[Math.floor((n-1)/2)]+sorted[Math.floor(n/2)])/2,
    gross,spy,excess:avg-spy,drawdown,sharpe:n>=6 && variance>1e-14?avg*Math.sqrt(12/variance):null,
    total:capital-1,beat:returns.filter((r,i)=>r>periods[i].spy).length/n};
}
export function annualAt(reports,day){
  // Filings may be after market close. Use only earlier calendar dates.
  const latest=reports?.find(r=>r.filed<day);
  return latest && day-latest.end<=550?latest:null;
}
