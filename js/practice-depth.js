// Advanced Trade sends absolute size at a price, including zero for a removal.
// Keep best prices first. Sort only on snapshot, then binary-search insertions.
const side=sign=>({sign,prices:[],sizes:new Map()});
export function depthBook(){
  return {bids:side(-1),asks:side(1),at:0,version:0};
}
function change({sign,prices,sizes},price,size,snapshot){
  if((size>0)===sizes.has(price)){
    if(size>0) sizes.set(price,size);
    return;
  }
  if(snapshot&&size>0) prices.push(price);
  else{
    let lo=0,hi=prices.length;
    while(lo<hi){
      const mid=(lo+hi)>>>1;
      if((prices[mid]-price)*sign<0) lo=mid+1;
      else hi=mid;
    }
    if(size) prices.splice(lo,0,price);
    else prices.splice(lo,1);
  }
  if(size) sizes.set(price,size);
  else sizes.delete(price);
}
export function applyDepth(book,event,at){
  const snapshot=event.type==='snapshot';
  if(!Number.isFinite(at)||!Array.isArray(event.updates)||!snapshot&&(!book.at||event.type!=='update')) return false;
  if(snapshot){book.bids=side(-1);book.asks=side(1);}
  for(const u of event.updates){
    const lane=u?.side==='bid'?book.bids:u?.side==='offer'||u?.side==='ask'?book.asks:null;
    const price=+u?.price_level,size=+u?.new_quantity;
    if(!lane||!Number.isFinite(price)||price<=0||!Number.isFinite(size)||size<0||u.new_quantity==null||u.new_quantity===''){
      book.at=0;return false;
    }
    change(lane,price,size,snapshot);
  }
  if(snapshot) for(const {prices,sign} of [book.bids,book.asks]) prices.sort((a,b)=>sign*(a-b));
  book.version++;
  book.at=at;
  return true;
}
export function readyDepth(book,now,seconds=5){
  return !!book?.at&&book.at<=now+2000&&now-book.at<=seconds*1000&&book.bids.prices[0]<book.asks.prices[0];
}
export function topDepth(book,n=5){
  const rows=lane=>lane.prices.slice(0,n).map(p=>[p,lane.sizes.get(p)]);
  return {bids:rows(book.bids),asks:rows(book.asks)};
}
// Read-only so previews, rejected orders and independent accounts cannot
// corrupt the exchange's book. No extrapolation beyond displayed liquidity.
export function walkDepth(book,side,qty){
  const {prices,sizes}=side==='buy'||side==='cover'?book.asks:book.bids;
  if(!qty) return prices[0];
  let remaining=qty,cost=0;
  for(const price of prices){
    const take=Math.min(remaining,sizes.get(price));
    cost+=price*take;
    remaining-=take;
    if(remaining<=1e-10) return cost/qty;
  }
  return NaN;
}

// Solve the dollar or margin budget one price level at a time. Power must
// cover marked exposure plus any adverse slippage and notional fees.
export function depthSize(book,side,budget,mid=0,leverage=1,rate=0){
  const buy=side==='buy'||side==='cover',d=buy?1:-1;
  const {prices,sizes}=buy?book.asks:book.bids;
  let qty=0,spent=0;
  for(const price of prices){
    const size=sizes.get(price);
    let take=(budget-spent)/price;
    if(mid){
      const base=mid*qty+rate*spent*leverage;
      const slope=mid+rate*price*leverage;
      const adverse=slope+d*(price-mid)*leverage;
      take=(budget-base)/slope;
      if(adverse>0) take=Math.min(take,(budget-base-d*(spent-mid*qty)*leverage)/adverse);
    }
    if(take<=size) return qty+Math.max(0,take);
    qty+=size;spent+=size*price;
  }
  return mid||spent+1e-8>=budget?qty:NaN;
}
