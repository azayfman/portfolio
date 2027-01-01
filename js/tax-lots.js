// US taxable-account scenarios. All days are UTC calendar dates, like the
// activity ledger. Keep sold units at sale and open units after splits.
import {actionFacts,symbolOn} from './corporate.js';
import {compareLots,longTermStart} from './lots.js';
import {annualSales,gainTax} from './reports.js';
import {activity,looksSplit} from './trades.js';
import {marketValue} from './math.js';

const day=86400000;
export const taxYear=d=>new Date(d).getUTCFullYear();
export const validRate=r=>Number.isFinite(r)&&r>=0&&r<=100;

export function taxSource(item,facts,quote,history){
  const adjusted=actionFacts(item,facts);
  const conflict=adjusted?.conflicting;
  const result=conflict?null:compareLots(item.trades,adjusted?.splits,'recorded');
  const pending=item.type==='stock'&&adjusted?.adjustedFrom==null&&looksSplit(quote,history?.points);
  const priced=!pending&&!conflict&&marketValue(item,quote)!=null;
  const open=result?.lots.map(l=>({
    bought:l.date,from:symbolOn(item,l.date),units:l.quantity,basis:l.quantity*l.price,
    trade:l.trade,unitCost:l.price
  }))??null;
  const dividends=activity([item],{[item.id]:facts}).filter(row=>row.k==='dividend');
  return {open,dividends,price:priced?quote.price:null,pending,conflict};
}

export function soldLots(item,facts,year){
  const result=annualSales([item],{[item.id]:facts},year);
  if(result.missing.length) return null;
  return result.rows.map(row=>({...row,units:row.saleUnits,from:symbolOn(item,row.bought)})).reverse();
}

// Per-lot estimates show a sale in isolation. For the whole selection,
// offset losses across terms first, as in the portfolio-wide tax estimate.
export function lotTaxes(lots,rates,preview=null){
  let short=0,long=0,basis=0,proceeds=0;
  const rows=lots.map(lot=>{
    const until=preview?preview.date:lot.sold;
    const qualifies=longTermStart(lot.bought);
    const isLong=until>=qualifies;
    const value=preview?(Number.isFinite(preview.price)&&preview.price>=0?preview.price*lot.units:null):lot.proceeds;
    const gain=preview?(value==null?null:value-lot.basis):lot.profit;
    const rate=isLong?rates.long:rates.short;
    const tax=gain==null||!validRate(rate)?null:Math.max(0,gain)*rate/100;
    basis+=lot.basis;
    if(value==null) proceeds=null;
    else if(proceeds!=null) proceeds+=value;
    if(isLong) long+=gain??0;else short+=gain??0;
    return {...lot,qualifies,long:isLong,held:(until-lot.bought)/day,proceeds:value,gain,rate,tax};
  });
  const priced=proceeds!=null;
  const calculation=priced?gainTax(short,long,rates.short,rates.long):null;
  return {rows,basis,proceeds,gain:priced?short+long:null,short:priced?short:null,long:priced?long:null,
    tax:calculation?.estimate??null,
    shortTax:calculation?calculation.taxableShort*rates.short/100:null,
    longTax:calculation?calculation.taxableLong*rates.long/100:null};
}
