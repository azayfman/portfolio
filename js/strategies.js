// One implementation for published scans and local daily bars. All rules
// see only data through the evaluation close. State is descriptive, not a bet.
export const rules = [
  ['Trend • 20 / 50','20-session simple average above or below the 50.'],
  ['Golden / death cross regime','50-session average above or below the 200. Measures the regime, not just the crossover day.'],
  ['EMA ribbon','8, 13 and 21-session exponential averages in rising or falling order.'],
  ['MACD','12 minus 26 EMA above or below its 9-session signal line.'],
  ['RSI momentum','Wilder RSI (14) above 55 or below 45.'],
  ['RSI reversal','Wilder RSI (14) below 30 or above 70, looking for a reversal.'],
  ['Bollinger reversion','Close below or above the 20-session mean by two standard deviations.'],
  ['Donchian breakout','Close beyond the previous 20-session closing high or low.'],
  ['Rate of change','Positive or negative 10-session price change.'],
  ['Triple momentum','Returns over 5, 21 and 63 sessions all have the same sign.'],
  ['Three-day reversal','Three consecutive declines or advances, looking for a reversal.'],
  ['Williams %R','14-session high–low oscillator below −80 or above −20, looking for a reversal.'],
  ['Engulfing candle','Opposite-color candle whose real body covers the prior body.'],
  ['Volume breakout','Up or down close on at least twice the previous 20-session mean volume.'],
  ['OBV trend','On-balance volume rose or fell over 10 sessions.']
];
export const minimum=20;
const day=86400000;
const sign=Math.sign;
// Decimal closes can produce a tiny residual even when two averages tie.
// Scale tolerance with price so sub-cent coins retain meaningful moves.
const compare=(a,b)=>Math.abs(a-b)<=1e-12*Math.max(Math.abs(a),Math.abs(b))?0:sign(a-b);
const align=(a,b,c)=>a>b && b>c ? 1 : a<b && b<c ? -1 : 0;
const ema=(last,value,n)=>last+(value-last)*2/(n+1);
export function states(bars) {
  const p=bars.map(b=>b[1]);
  let a=p[0],b=a,c=a,x=a,y=a,signal=0,gain=0,loss=0;
  return p.map((v,i)=>{
    // Sum the window directly to avoid cancellation after large price shifts.
    const mean=n=>{
      if(i+1<n) return NaN;
      let sum=0;
      for(let j=i+1-n;j<=i;j++) sum+=p[j];
      return sum/n;
    };
    a=ema(a,v,8); b=ema(b,v,13); c=ema(c,v,21);
    x=ema(x,v,12); y=ema(y,v,26); signal=ema(signal,x-y,9);
    const diff=i?v-p[i-1]:0;
    gain=(i<=14?gain:gain*13/14)+Math.max(diff,0);
    loss=(i<=14?loss:loss*13/14)+Math.max(-diff,0);
    const rsi=gain+loss?100*gain/(gain+loss):50;
    const m=mean(20), middle=mean(50);
    let variance=0,high=-Infinity,low=Infinity,volume=0,obv=0;
    let priorHigh=-Infinity,priorLow=Infinity;
    for(let j=i;j>i-20 && j>=0;j--){
      variance+=(p[j]-m)**2;
      // Donchian uses the preceding closes. Reuse the volume window.
      if(j>0) {
        priorHigh=Math.max(priorHigh,p[j-1]);
        priorLow=Math.min(priorLow,p[j-1]);
      }
      if(j>i-14){ high=Math.max(high,bars[j][3]); low=Math.min(low,bars[j][4]); }
      volume+=bars[j-1]?.[6] ?? NaN;
      if(j>i-10) obv+=sign(p[j]-p[j-1])*bars[j][6];
    }
    const range=high>low?(v-low)/(high-low):NaN;
    const o=bars[i][2], prev=p[i-1], prior=bars[i-1]?.[2];
    const engulf=prior>prev && o<=prev && v>=prior ? 1 : prior<prev && o>=prev && v<=prior ? -1 : 0;
    const three=align(v,prev,p[i-2]);
    return [
      i>=49?compare(m,middle):null, i>=199?compare(middle,mean(200)):null,
      i>=41?align(a,b,c):null, i>=51?sign(x-y-signal):null,
      i>=14?(rsi>55?1:rsi<45?-1:0):null, i>=14?(rsi<30?1:rsi>70?-1:0):null,
      i>=19?(compare(v,m) && Math.abs(v-m)>2*Math.sqrt(variance/20)?sign(m-v):0):null,
      i>=20?(v>priorHigh?1:v<priorLow?-1:0):null,
      i>=10?sign(v-p[i-10]):null,
      i>=63?(v>p[i-5]&&v>p[i-21]&&v>p[i-63]?1:v<p[i-5]&&v<p[i-21]&&v<p[i-63]?-1:0):null,
      i>=3?(three===sign(p[i-2]-p[i-3])?-three:0):null,
      i>=13 && Number.isFinite(range)?(range<.2?1:range>.8?-1:0):null,
      o>0 && prior>0?engulf:null,
      volume>0 && bars[i][6]>0?(bars[i][6]>=volume/10?sign(diff):0):null,
      i>=10 && Number.isFinite(obv)?sign(obv):null
    ];
  });
}

// Work backwards so the newest fully observed, non-overlapping matches win.
// [current state, rises, falls, sample size] includes unchanged closes.
export function study(points,crypto=false) {
  const bars=[];
  for(const row of points.slice(-1260)){
    const [t,p,,,,start=t]=row, gap=t-bars.at(-1)?.[0];
    if(!Number.isSafeInteger(t)||!Number.isFinite(p)||p<=0||start!==t||gap>(crypto?1:5)*day||gap<=0) bars.length=0;
    if(Number.isSafeInteger(t)&&Number.isFinite(p)&&p>0&&start===t) bars.push(row);
  }
  if(bars.length<2) return null;
  const history=states(bars);
  const sample=(k,h)=>{
    const state=k<0?1:history.at(-1)[k];
    if(!state) return [state,0,0,0];
    let up=0,down=0,n=0;
    for(let i=bars.length-1-h;i>=0;i--){
      if(k>=0 && history[i][k]!==state) continue;
      const change=bars[i+h][1]-bars[i][1];
      up+=change>0; down+=change<0; n++; i-=h-1;
    }
    return [state,up,down,n];
  };
  const result=h=>[sample(-1,h),...rules.map((_,k)=>sample(k,h))];
  return {at:bars.at(-1)[0],days:bars.length,1:result(1),5:result(5)};
}

export function rating(rows,index=0){
  let up=0,down=0,count=0;
  const end=index?index+1:rows.length;
  for(let i=index||1;i<end;i++){
    const r=rows[i];
    if(r[0] && r[3]>=minimum){
      up+=r[1]/r[3]; down+=r[2]/r[3]; count++;
    }
  }
  return count?{up:up/count,down:down/count,count}:null;
}

export function readStudies(data,latestStock,latestCoin){
  if(data?.version!==1 || JSON.stringify(data.labels)!==JSON.stringify(rules.map(r=>r[0]))) throw Error('Update the market file');
  const result=new Map();
  for(const type of ['stock','crypto']){
    const isCoin=type==='crypto', end=isCoin?latestCoin:latestStock;
    for(const [symbol,s] of Object.entries(isCoin?data.crypto:data.stocks)){
      if(!/^[A-Z0-9.-]{1,20}$/.test(symbol) || !Number.isSafeInteger(s?.at) || s.at%day || s.at>end ||
        !Number.isInteger(s.days) || s.days<2 || s.days>1260) continue;
      const valid=h=>Array.isArray(s[h]) && s[h].length===rules.length+1 && s[h].every((r,i)=>
        Array.isArray(r) && r.length===4 && [null,-1,0,1].includes(r[0]) &&
        r.slice(1).every(v=>Number.isInteger(v) && v>=0) && r[1]+r[2]<=r[3] &&
        r[3]<=Math.floor((s.days-1)/h) && (r[0] || !r[3]) &&
        (i || r[0]===1 && r[3]===Math.floor((s.days-1)/h)));
      if(valid(1) && valid(5)) result.set(type+':'+symbol,{symbol,type,s});
    }
  }
  if(!result.size) throw Error('No usable daily samples');
  return result;
}
