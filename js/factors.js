// Factor scores are screening points, never percentages of successful trades.
export const models=[
  {title:'Relative strength momentum',period:'1–6 months',parts:[
    ['Relative strength',30,'Six-month return percentile among peers. The top tenth earns 30 points.'],
    ['Trend',20,'Five points each for price above the 50 and 200 averages, the 50 above the 200, and a positive market trend.'],
    ['Volume',15,'An up day on twice normal volume earns full credit. A high-volume decline earns zero.'],
    ['Breakout',15,'Full credit above the prior 20-session closing high, half within 3%.'],
    ['Earnings',10,'Annual diluted EPS growth of 10% earns full credit. Missing earnings are neutral.'],
    ['News & rumors',10,'Recent named deal coverage reinforces price direction only with unusual volume. Unverified or missing evidence stays neutral.']
  ]},
  {title:'Quality value',period:'3–10+ years',parts:[
    ['Profitability',25,'Operating income after an assumed 21% tax divided by equity plus debt less cash. Full credit at 15%, half at 8%.'],
    ['Valuation',20,'Annual diluted earnings divided by price. Full credit at 5% yield, half at 3%.'],
    ['Financial health',20,'Debt divided by positive equity. Full credit below 1, half below 2.'],
    ['Earnings',15,'Annual diluted EPS growth of 10% earns full credit. Positive flat or slower-growing earnings earn half.'],
    ['Free cash flow',10,'Five points for positive cash flow and five more for growth.'],
    ['Consistency',10,'Five points for 8% revenue growth and five for a positive, stable or rising net margin.']
  ]}
];
export function earnings(a){
  if(!a || !Number.isFinite(a.eps)||!Number.isFinite(a.prevEPS)) return null;
  return a.eps<=0?0:a.prevEPS<=0?.5:a.eps>=1.1*a.prevEPS?1:a.eps>=a.prevEPS?.5:0;
}
export function quality(a,price){
  if(!a || !(price>0) || ![a.op,a.debt,a.equity,a.cash,a.fcf,a.prevFCF,a.sales,a.prevSales,a.net,a.prevNet,earnings(a)].every(Number.isFinite) ||
      a.debt<0 || a.cash<0 || a.sales<=0 || a.prevSales<=0) return null;
  const capital=a.equity+a.debt-a.cash;
  if(capital<=0) return null;
  const roi=.79*a.op/capital, yieldRate=a.eps/price;
  return [roi>=.15?25:roi>=.08?12.5:0,yieldRate>=.05?20:yieldRate>=.03?10:0,
    a.equity>0?(a.debt<a.equity?20:a.debt<2*a.equity?10:0):0,15*earnings(a),
    a.fcf>0?(a.fcf>a.prevFCF?10:5):0,
    (a.sales>=1.08*a.prevSales?5:0)+(a.net>0 && a.net/a.sales>=a.prevNet/a.prevSales?5:0)];
}
export function momentum(bars,i,a,market,crypto=false){
  const lookback=crypto?180:126;
  if(i<199 || market==null) return null;
  const close=bars[i][1], delta=Math.sign(close-bars[i-1][1]);
  let fast=0,slow=0,vol=0,high=0;
  for(let j=0;j<200;j++){
    const p=bars[i-j][1];
    slow+=p;
    if(j<50) fast+=p;
    if(j>0 && j<=20){vol+=bars[i-j][6];high=Math.max(high,p);}
  }
  const ratio=bars[i][6]*20/vol;
  if(!(ratio>0 && Number.isFinite(ratio))) return null;
  const parts=[0,5*((close>fast/50)+(close>slow/200)+(fast/50>slow/200)+Number(market)),
    7.5*(1+delta*Math.min(1,Math.max(0,ratio-1))),close>high?15:close>=high*.97?7.5:0,
    10*(earnings(a)??.5),5];
  return {parts,change:close/bars[i-lookback][1]-1,delta,ratio,market,hasEPS:earnings(a)!=null};
}
// Equal returns receive the same midpoint rank. Never mix stocks with coins.
export function rankPeers(peers){
  peers.sort((a,b)=>a.change-b.change);
  for(let i=0,j;i<peers.length;i=j){
    j=i+1;
    while(j<peers.length && peers[j].change===peers[i].change) j++;
    const rank=peers.length===1?.5:(i+j-1)/2/(peers.length-1);
    for(let k=i;k<j;k++){
      peers[k].rank=rank;
      peers[k].parts[0]=rank>=.9?30:rank*30;
    }
  }
}
export function score(parts,kind,context){
  if(!Array.isArray(parts)||parts.length!==6||!parts.every((n,i)=>Number.isFinite(n)&&n>=0&&n<=models[kind].parts[i][1])) return null;
  const total=parts.reduce((a,b)=>a+b,0);
  const gate=kind===1 || (context?.market===true && context.rank>=.9 && context.parts[1]===20);
  const label=total>=75 && gate?'Buy':total<=35?'Sell':'Hold';
  return {total,label,parts};
}
