import test from 'node:test';
import assert from 'node:assert/strict';
import {createStore} from '../js/store.js';
import {portfolioReport} from '../js/portfolio-report.js';

const day = n=>Date.UTC(2025,0,n);
const buy = (d,n,p,extra)=>({d:day(d),k:'buy',n,p,...extra});
const sell = (d,n,p,extra)=>({d:day(d),k:'sell',n,p,...extra});
const stock = (symbol,...trades)=>({symbol,type:'stock',trades});
function portfolio(items,state={},quotes={},facts={}) {
  const data = {'pf:state':{v:3,items,flows:[],...state},'pf:quotes':quotes,'pf:facts':facts};
  return createStore({getItem:k=>JSON.stringify(data[k])??null});
}
const price = {price:20,at:day(8)+18*3600000,closing:true};

test('statement reconciles split-adjusted holdings, original fills, sold positions, transfers and dividends',()=>{
  const store = portfolio([
    stock('ABC',buy(0,5,20,{fee:1}),sell(3,4,15,{fee:1})),
    stock('ZZZ',buy(1,1,80),sell(2,1,60)),
    {...stock('ABC',buy(3,.125,16)),type:'crypto'},stock('UNOWNED')
  ],{cash:150,flows:[{d:day(6),amount:-10},{d:day(1),amount:250}]},
  {'stock:ABC':price,'crypto:ABC':price},{'stock:ABC':{splits:[[day(3),2]],dividends:[[day(2),.5]]}});
  const before = JSON.stringify(store.state);
  const r = portfolioReport(store);
  assert.deepEqual(r.rows.filter(t=>t.d===day(3)).map(t=>t.k),['split','sell','buy']);
  assert.deepEqual(r.years.map(y=>y.year),['2024','2025']);
  assert.equal(r.symbols.length,3);
  assert.equal(r.symbols.find(s=>s.label==='ZZZ').total,-20);
  assert.equal(r.positions[0].shares,6);
  assert.equal(r.positions[1].label,'ABC (crypto)');
  assert.equal(r.t.value,272.5);
  assert.equal(r.fees,2);
  assert.equal(r.netTransfers,240);
  assert.equal(r.transfers[0].amount,250);
  assert.equal(r.estimates,5);
  assert.equal(r.stockSpend.gross,181);
  assert.equal(r.buy,183);
  assert.equal(r.sell,119);
  assert.ok(Math.abs(r.profit+1.4)<1e-8);
  assert.ok(Math.abs(r.t.totalGain-63.5)<1e-8);
  assert.equal(JSON.stringify(store.state),before);
});

test('recorded purchase lots govern reported realized and open gains',()=>{
  const r = portfolioReport(portfolio([stock('ABC',buy(1,2,10,{lotId:'first'}),buy(2,2,30,{lotId:'second'}),
    sell(3,2,21,{lots:[{id:'second',n:2}]}))],{}, {'stock:ABC':price}));
  assert.equal(r.positions[0].unrealized,20);
  assert.equal(r.profit,-18);
  assert.equal(r.symbols[0].total,2);
  assert.equal(r.basis,20);
});

test('a missing basis or post-action quote stays unknown, opening positions stay undated',()=>{
  const store = portfolio([stock('XYZ',buy(2,2,null,{open:true})),
    {...stock('ABC',buy(1,2,5)),actions:[{kind:'split',d:day(10),ratio:2}]}],{},
    {'stock:XYZ':price,'stock:ABC':price});
  const r = portfolioReport(store);
  assert.equal(r.t.value,40);
  assert.equal(r.t.unpriced,1);
  assert.equal(r.t.totalGain,null);
  assert.equal(r.positions[1].price,null);
  assert.equal(r.buy,null);
  assert.equal(r.basis,null);
  assert.equal(r.years.at(-1).year,'Undated');
  assert.equal(r.gains,null);
});

test('cash, transfers or closed trades alone are reportable, an empty watchlist is not',()=>{
  assert.equal(portfolioReport(portfolio([stock('ABC')])),null);
  assert.equal(portfolioReport(portfolio([],{cash:35})).t.value,35);
  assert.equal(portfolioReport(portfolio([],{flows:[{d:day(2),amount:22}]})).cash,null);
  const sale = portfolioReport(portfolio([stock('ABC',buy(1,2,8),sell(4,2,null))]));
  assert.equal(sale.positions.length,0);
  assert.equal(sale.profit,null);
  assert.equal(sale.sell,null);
  assert.equal(sale.t.totalGain,null);
});

import {pdfPage,pdfBlob} from '../js/pdf.js';

function checkPDF(text) {
  assert.ok(text.startsWith('%PDF-1.4'));
  const xref = Number(text.match(/startxref\n(\d+)\n%%EOF/)[1]);
  const lines = text.slice(xref).split('\n');
  assert.equal(lines[0],'xref');
  const count = Number(lines[1].split(' ')[1]);
  for (let i=1;i<count;i++) {
    const offset = Number(lines[2+i].slice(0,10));
    assert.ok(text.startsWith(i+' 0 obj\n',offset));
  }
  const pages = Number(text.match(/\/Type \/Pages \/Count (\d+)/)[1]);
  const streams = [...text.matchAll(/\/Length (\d+) >>\nstream\n([\s\S]*?)endstream/g)];
  assert.equal(streams.length,pages);
  for (const [,length,body] of streams) assert.equal(body.length,Number(length));
  return pages;
}

test('PDF bytes have valid offsets and escape delimiters and controls inside text',async()=>{
  const page = pdfPage();
  page.text(36,30,'ABC (crypto)\\\n',10,'0 0 0');
  const file = pdfBlob([page,page]);
  assert.equal(file.type,'application/pdf');
  const text = await file.text();
  assert.equal(checkPDF(text),2);
  assert.ok(text.includes(String.raw`(ABC \(crypto\)\\?) Tj`));
});
