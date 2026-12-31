import {compareLots, splitRatio} from './lots.js';
const DAY = 86400000;

export function validActions(item, today) {
  if (item?.actions === undefined) return true;
  let factor = 1;
  return item.type === 'stock' && Array.isArray(item.actions) && item.actions.length <= 300 &&
    item.actions.every((a,i) => a?.kind === 'split' && Number.isSafeInteger(a.d) && a.d % DAY === 0 &&
      a.d >= -8.64e15 && a.d <= today && (!i || item.actions[i-1].d < a.d) &&
      Number.isFinite(a.ratio) && a.ratio >= 1e-6 && a.ratio <= 1e6 && a.ratio !== 1 && (factor *= a.ratio) >= 1e-24 && factor <= 1e24);
}

const same = (a,b) => Math.abs(splitRatio(a)-splitRatio(b)) <= Math.max(a,b)*1e-6;
// A manual record supplements the public feed. Never multiply two versions
// of a split together. Retain the local record when the feed disappears.
export function actionFacts(item, facts) {
  const converted = item?.conversions?.at(-1)?.d;
  if (converted != null) {
    const old=item.conversions.flatMap(c=>[...c.priorSplits,[c.d,c.ratio]]);
    facts={...facts,converted,splits:[...old,...(facts?.splits ?? []).filter(([d])=>d>converted)],
      dividends:facts?.dividends?.filter(([d])=>d>converted)};
  }
  if (!item?.actions?.length) return facts;
  const splits = new Map(facts?.splits ?? []);
  let adjustedFrom, conflicting = false;
  for (const a of item.actions) {
    const reported = splits.get(a.d);
    if (reported && same(reported,a.ratio)) continue;
    // A provider can use an announcement or payment date a few days away
    // from the effective date. Suspend older charts until this is resolved.
    for (const [d,ratio] of facts?.splits ?? []) {
      if (!item.conversions?.some(c=>c.d===d) && d!==a.d && Math.abs(a.d-d)<=3*DAY && same(ratio,a.ratio)) {
        splits.delete(d);
        conflicting = true;
      }
    }
    if (reported) conflicting = true;
    splits.set(a.d, a.ratio);
    adjustedFrom = a.d;
  }
  return {...facts,splits:[...splits].sort((a,b)=>a[0]-b[0]), adjustedFrom,conflicting,
    dividends:adjustedFrom == null ? facts?.dividends : facts?.dividends?.filter(([d])=>d>=adjustedFrom)};
}

// Conversions are tax-neutral, all-share exchanges affecting the entire
// position. Keep old trade units and dated split factors, never invent a
// sale, a dividend or a gain. The successor has its own market history.
export const symbolOn = (item,d) => item.conversions?.find(c=>d<c.d)?.from ?? item.symbol;

export function validConversions(item,today) {
  const history = item?.conversions;
  if (history===undefined) return true;
  if (item.type!=='stock' || !Array.isArray(history) || history.length>40) return false;
  return history.every((c,i)=>{
    const start=i ? history[i-1].d : -8.64e15;
    return c && typeof c.from==='string' && /^[A-Z0-9][A-Z0-9.-]{0,11}$/.test(c.from) &&
      c.from !== (history[i+1]?.from ?? item.symbol) && Number.isSafeInteger(c.d) &&
      c.d > start && c.d <= today && c.d%DAY===0 && Number.isFinite(c.ratio) &&
      c.ratio>=1e-6 && c.ratio<=1e6 && !item.actions?.some(a=>a.d===c.d) &&
      Array.isArray(c.priorSplits) && c.priorSplits.length<=300 && c.priorSplits.every((p,j)=>
        Array.isArray(p) && p.length===2 && Number.isSafeInteger(p[0]) && p[0]%DAY===0 &&
        p[0]<c.d && p[0]>(j ? c.priorSplits[j-1][0] : start) &&
        Number.isFinite(p[1]) && p[1]>=1e-6 && p[1]<=1e6);
  });
}

export function convertItem(item,to,d,ratio,facts,end,undo=false) {
  const prior = item.conversions ?? [];
  if (undo) {
    const latest=prior.at(-1);
    if (!latest || item.trades.some(t=>t.d>=latest.d) || item.actions?.some(a=>a.d>=latest.d)) return null;
    to=latest.from;
  } else if (!(item.shares>0) || item.trades.some(t=>t.open || t.d>=d) ||
      item.actions?.some(a=>a.d>=d) || !/^[A-Z0-9][A-Z0-9.-]{0,11}$/.test(to)) return null;
  const priorSplits = (facts?.splits ?? []).filter(([day])=>day<d && (!prior.length || day>prior.at(-1).d));
  const conversions = undo ? prior.slice(0,-1) : [...prior,{from:item.symbol,d,ratio,priorSplits}];
  const result = {...item,id:'stock:'+to,symbol:to,conversions,name:null,above:null,below:null,
    trail:null,hit:null,trailAt:null,targetAt:null};
  return validConversions(result,end) ? result : null;
}

function eligibleLots(item,facts,date,ratio) {
  if (!Number.isSafeInteger(date) || date%DAY || !Number.isFinite(ratio) || ratio<1e-6 ||
      ratio>1e6 || item.trades.some(t=>t.open)) return null;
  const adjusted=actionFacts(item,facts);
  if (adjusted?.conflicting) return null;
  const result=compareLots(item.trades.filter(t=>t.d<=date),
    adjusted?.splits?.filter(([d])=>d<=date),'recorded');
  return result?.lots.length?result:null;
}

// Apply the issuer's basis allocation per eligible purchase lot. Do not
// turn a distribution into a cash purchase or assume fractional liquidation.
export function spinOffPreview(item,facts,date,ratio,percent) {
  if (!Number.isFinite(percent) || !(percent>0 && percent<100)) return null;
  const result=eligibleLots(item,facts,date,ratio);
  if (!result) return null;
  const lots=result.lots.map(({quantity,price,date})=>{
    const basis=price*quantity, child=basis*percent/100;
    return {date,shares:quantity*ratio,child,parent:basis-child};
  });
  return {lots,basis:result.basis};
}

// Compare a mixed offer with the statement. The tax treatment depends on
// the transaction documents, so this computes consideration only.
export function mergerPreview(item,facts,date,ratio,cash,price,details=false) {
  if (![cash,price].every(n=>Number.isFinite(n) && n>0)) return null;
  const result=eligibleLots(item,facts,date,ratio);
  if (!result) return null;
  const shares=result.lots.reduce((s,l)=>s+l.quantity,0);
  const received=shares*ratio, payment=shares*cash, value=received*price+payment;
  if (![received,payment,value,result.basis].every(Number.isFinite)) return null;
  const summary={shares,received,payment,value,basis:result.basis};
  if (details) summary.lots=result.lots.map(l=>({date:l.date,shares:l.quantity*ratio,
    payment:l.quantity*cash,basis:l.quantity*l.price}));
  return summary;
}

// Some agents pool fractions across eligible lots, others pay per lot.
// Never round whole shares up or assign tax treatment to the cash.
export function fractionalSettlement(units, price, pooled) {
  if (!units.length || !units.every(n=>Number.isFinite(n) && n>0) ||
      !Number.isFinite(price) || price<=0) return null;
  const total=units.reduce((a,b)=>a+b,0);
  if (!(total<Number.MAX_SAFE_INTEGER)) return null;
  const whole=(pooled?[total]:units).reduce((sum,n)=>{
    const nearest=Math.round(n);
    return sum+(Math.abs(n-nearest)<1e-10 ? nearest : Math.floor(n));
  },0);
  const fraction=Math.max(0,total-whole);
  const payment=fraction*price;
  return Number.isFinite(payment)?{whole,fraction,payment}:null;
}
