import test from 'node:test';
import assert from 'node:assert/strict';
import {longTerm,longTermStart} from '../js/lots.js';
import {taxSource,soldLots,lotTaxes} from '../js/tax-lots.js';

const rates={short:30,long:15};
const buy=(date,n,p,more)=>({d:Date.parse(date),k:'buy',n,p,...more});
const sale=(date,n,p,more)=>({...buy(date,n,p,more),k:'sell'});
const stock=(...trades)=>({id:'stock:XYZ',type:'stock',symbol:'XYZ',trades});
const preview=(date,price)=>({date:Date.parse(date),price});

test('long-term treatment begins the day after the anniversary, including leap-day purchases',()=>{
  for(const [bought,start] of [['2024-02-29','2025-03-01'],['2024-06-20','2025-06-21'],['2023-02-28','2024-02-29']]){
    const d=Date.parse(bought),s=Date.parse(start);
    assert.equal(longTermStart(d),s);
    assert.equal(longTerm(d,s-86400000),false);
    assert.equal(longTerm(d,s),true);
    const {open}=taxSource(stock(buy(bought,5,10)));
    assert.equal(lotTaxes(open,rates,{date:s-86400000,price:20}).tax,15);
    assert.equal(lotTaxes(open,rates,{date:s,price:20}).tax,7.5);
  }
});

test('assigned lots and FIFO use the right purchase date, fees and units before and after splits',()=>{
  const item=stock(buy('2023-01-01',4,10,{fee:2,lotId:'old'}),buy('2025-02-01',4,20,{lotId:'new'}),
    sale('2025-02-02',2,30,{lots:[{id:'new',n:2}],fee:1}),sale('2025-02-03',1,20));
  const facts={splits:[[Date.parse('2025-03-01'),2]]};
  const {open}=taxSource(item,facts);
  assert.deepEqual(open.map(l=>[l.units,l.basis]),[[6,31.5],[4,40]]);
  const result=lotTaxes(soldLots(item,facts,2025),rates);
  assert.deepEqual(result.rows.map(r=>[r.long,r.units,r.gain]),[[true,1,9.5],[false,2,19]]);
  assert.equal(result.short,19);
  assert.equal(result.long,9.5);
  assert.equal(result.tax,7.125);
});

test('standalone taxes and net estimates differ when losses offset gains, without assuming a tax refund',()=>{
  const item=stock(buy('2022-01-01',5,32),buy('2025-01-01',5,10));
  const {open}=taxSource(item);
  const result=lotTaxes(open,rates,preview('2025-02-02',25));
  assert.deepEqual(result.rows.map(r=>r.tax),[0,22.5]);
  assert.equal(result.shortTax,12);
  assert.equal(result.longTax,0);
  assert.equal(result.tax,12);
  assert.equal(lotTaxes(open,rates,preview('2025-02-02',9)).tax,0);
  assert.equal(lotTaxes(open,{short:0,long:0},preview('2025-02-02',99)).tax,0);
  assert.equal(lotTaxes(open,{short:null,long:15},preview('2025-02-02',99)).tax,null);
  assert.equal(lotTaxes(open,rates,preview('2025-02-02',null)).gain,null);
});

test('no invented acquisition dates, quote before a conversion, or hidden wash-sale reviews',()=>{
  const invalid=stock(buy('2023-02-01',2,null,{open:true}));
  assert.equal(taxSource(invalid).open,null);
  const item=stock(buy('2024-01-01',5,20),sale('2024-12-30',2,10),buy('2025-01-02',1,10));
  item.conversions=[{from:'OLD',d:Date.parse('2025-01-05'),ratio:2,priorSplits:[]}];
  item.sum={marketFrom:item.conversions[0].d};
  const src=taxSource(item,null,{at:Date.parse('2024-12-31'),price:33});
  assert.equal(src.price,null);
  assert.equal(src.open[0].from,'OLD');
  const [sold]=soldLots(item,null,2024);
  assert.equal(sold.symbol,'OLD');
  assert.equal(sold.units,2);
  assert.equal(sold.repurchased,Date.parse('2025-01-02'));
});
