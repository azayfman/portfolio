import {rules,states} from '../js/strategies.js';
import {quality,momentum,rankPeers,score} from '../js/factors.js';
import {annualAt,metrics,net} from '../js/replay.js';

const DAY=86400000;
const trend=(bars,i)=>i<199?null:bars[i][1]>bars.slice(i-199,i+1).reduce((n,b)=>n+b[1],0)/200;
// Use contemporaneous turnover, not the latest market cap or future results.
export function liquid(bars,i){
  const dollars=bars.slice(i-19,i+1).map(b=>b[1]*b[6]).filter(Number.isFinite).sort((a,b)=>a-b);
  return dollars.length===20 && (dollars[9]+dollars[10])/2>=5e6;
}
export function discontinuity(previous,current){
  return current>=5*previous || previous>=5*current;
}
const windows=[21,126,756];
export function replay(spy,accounts){
  const dates=spy.map(b=>b[0]), end=dates.length-1;
  const periods=[];
  // Signal before the entry close. Adjacent 21-session windows share only the boundary price.
  for(let i=end-22;i>=199 && periods.length<48;i-=21){
    periods.unshift({i,at:dates[i],market:trend(spy,i),picks:[]});
  }
  const live={i:end,at:dates[end],market:trend(spy,end),picks:[]};
  const all=[...periods,live],coins=[];
  function stock(symbol,bars,record){
    if(bars.length<200) return;
    const index=new Map(bars.map(([t],i)=>[t,i]));
    const signals=states(bars);
    const breaks=[];
    for(let j=0;j<bars.length;j++) breaks.push(j?breaks[j-1]+Number(discontinuity(bars[j-1][1],bars[j][1])):0);
    for(const group of all){
      const i=index.get(group.at);
      if(!(i>=199) || bars[i-199][0]!==dates[group.i-199] || bars[i-199][5]!==bars[i-199][0]) continue;
      if(breaks[i]!==breaks[i-199] || !liquid(bars,i)) continue;
      const a=annualAt(accounts[symbol],group.at/DAY);
      const m=momentum(bars,i,a,group.market);
      const q=quality(a,bars[i][1]);
      const moves=windows.map(n=>{
        const first=index.get(dates[group.i+1]), last=index.get(dates[group.i+1+n]);
        return first!=null && last!=null && breaks[last]===breaks[i] ? bars[last][1]/bars[first][1]-1:null;
      });
      group.picks.push({m,q,moves,signal:signals[i],record:group===live?record:null,filing:a?.filed});
    }
  }
  function coin(bars,record){
    if(!record || record.days<200) return;
    coins.push({bars,record});
  }
  function finish(btc){
    const cryptoMarket=btc && trend(btc,btc.length-1);
    const ranked=[];
    for(const {bars,record} of coins){
      const m=momentum(bars,bars.length-1,null,cryptoMarket,true);
      if(m){record.factor={m};ranked.push(m);}
    }
    rankPeers(ranked);
    const names=['Momentum · neutral news','Quality value',...rules.map(r=>r[0])];
    const series=names.map(()=>[]);
    for(const group of all){
      const {picks,market,i,at}=group;
      const peers=picks.map(p=>p.m).filter(Boolean);
      rankPeers(peers);
      if(group===live){
        for(const {record,m,q,filing} of picks) if(record) record.factor={m,q,filing};
        continue;
      }
      const selections=names.map(()=>[]);
      for(const {m,q,moves,signal} of picks){
        if(m && score(m.parts,0,m).label==='Buy') selections[0].push(moves);
        if(q && score(q,1)?.label==='Buy') selections[1].push(moves);
        signal.forEach((s,k)=>{if(s===1) selections[k+2].push(moves);});
      }
      selections.forEach((trades,k)=>{
        const results=windows.map((n,j)=>{
          if(i+1+n>end) return null;
          const returns=trades.map(t=>t[j]).filter(Number.isFinite);
          return {positions:returns.length,missing:trades.length-returns.length,
            gross:returns.length?returns.reduce((a,b)=>a+b,0)/returns.length:0,
            spy:spy[i+1+n][1]/spy[i+1][1]-1};
        });
        series[k].push({...results[0],at,market,long:results.slice(1)});
      });
    }
    const entries=series.map((rows,k)=>{
      const stats=list=>({...metrics(list),missing:list.reduce((s,r)=>s+r.missing,0)});
      const long=[0,1].map(j=>{
        const active=rows.map(r=>r.long[j]).filter(r=>r?.positions);
        const avg=f=>active.reduce((sum,r)=>sum+f(r),0)/active.length;
        return active.length?{missing:rows.reduce((sum,r)=>sum+(r.long[j]?.missing||0),0),n:active.length,avg:avg(r=>net(r.gross)),spy:avg(r=>r.spy)}:null;
      });
      return {name:names[k],all:stats(rows),early:stats(rows.slice(0,-12)),recent:stats(rows.slice(-12)),
        bull:stats(rows.filter(r=>r.market)),bear:stats(rows.filter(r=>!r.market)),long};
    });
    return {version:2,start:periods[0].at,split:periods.at(-12).at,end:live.at,entries};
  }
  return {stock,coin,finish};
}
