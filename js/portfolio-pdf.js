import {price} from './math.js';
import {splitLabel} from './trades.js';
import {reportLayout,ink,muted,rule,pale,green,red,left,right,width,bottom,stamp,date,quantity,cash,gain,unit,pct,color} from './report-layout.js';

// Average costs are derived ratios. Keep precise original unit prices in the ledger.
const average = n=>n==null ? 'N/A' : n>0 && n<.000001 ? unit(n) : price(n);
function period({rows,transfers,cashLedger}) {
  const dates = [rows.find(t=>!t.open)?.d,rows.findLast(t=>!t.open)?.d,
    transfers[0]?.d,transfers.at(-1)?.d,cashLedger?.start].filter(Number.isFinite);
  if (!dates.length) return 'All saved records';
  const first = Math.min(...dates), last = Math.max(...dates);
  return first===last ? 'Activity on '+date(first) : 'Activity from '+date(first)+' to '+date(last);
}

function overview(page,r) {
  const {t} = r;
  const partial = t.unpriced>0;
  const value = t.held===t.unpriced && r.cash==null ? null : t.value;
  const estimate = r.estimates ? ' incl. estimates' : '';
  const summary = [
    ['Invested value'+(partial?' (partial)':''),cash(partial && t.held===t.unpriced ? null : t.invested)],
    ['Cash'+(r.cashLedger?' (automatic)':''),r.cash==null ? 'Untracked' : cash(r.cash)],
    ['Open cost basis',cash(r.basis)],
    ['Unrealized gain',gain(t.unpriced || t.uncosted ? null : t.gain)],
    ['Realized gain',gain(r.profit)],
    ['Dividends'+estimate,cash(t.dividends)],
    ['Purchases',cash(r.buy)],['Net sale proceeds',cash(r.sell)],['Fees included',cash(r.fees)]
  ];
  page.text(left,83,'Portfolio overview',23,ink,{bold:true});
  page.text(right,82,period(r),10,muted,{right:true,max:288});
  page.box(left,99,width,68,pale);
  page.box(left,99,3,68,green);
  page.text(left+15,119,partial?'PARTIAL VALUE':r.provisional?'PROVISIONAL VALUE':'TOTAL VALUE',9,green,{bold:true});
  page.text(left+15,151,cash(value),27,ink,{bold:true,max:280});
  page.text(right-14,119,'ALL-TIME GAIN'+(r.estimates?' WITH ESTIMATES':''),9,green,{bold:true,right:true});
  const result = gain(t.totalGain);
  page.text(right-14,150,result,22,color(result),{right:true,bold:true,max:209});
  summary.forEach(([label,amount],i)=>{
    const x=left+(i%3)*184, y=189+Math.floor(i/3)*40;
    page.text(x,y,label,9.5,muted);
    page.text(x,y+16,amount,13,color(amount),{bold:true,max:168});
  });
  return 300;
}

function chart(page,y,points) {
  const [start] = points[0], [end,last] = points.at(-1);
  let high=0, low=0;
  for (const [,n] of points) { high=Math.max(high,n); low=Math.min(low,n); }
  if (!(end>start && high>low && Number.isFinite(high-low))) return y;
  const x0=left+80, top=y+25, height=66, scale=n=>top+(high-n)/(high-low)*height;
  page.text(left,y+8,'Cumulative gain',13,ink,{bold:true});
  page.text(right,y+8,'Available price history, including dividends',9,muted,{right:true});
  for (const n of [high,low]) {
    page.text(x0-10,scale(n)+3,cash(n),8.5,muted,{max:70,right:true});
    page.box(x0,scale(n),right-x0,.6,rule);
  }
  if (low<0 && high>0) page.box(x0,scale(0),right-x0,.6,muted);
  page.line(points.map(([d,n])=>[x0+(d-start)/(end-start)*(right-x0),scale(n)]),last<0?red:green,1.4);
  page.text(x0,y+106,date(start),8.5,muted);
  page.text(right,y+106,date(end),8.5,muted,{right:true});
  return y+124;
}

function fxNote(fx,trade) {
  return fx.code+' '+quantity(fx.value)+(trade?' per unit':'')+
    (fx.fee?', fee '+quantity(fx.fee):'')+' at '+quantity(fx.rate)+' USD per '+fx.code;
}

// Lot numbers are local to the report. They connect sales to their purchases
// without printing private import identifiers or relying on dates alone.
function transactionRows(rows) {
  const ids = new Map();
  const lot = (row,id)=>{
    const key=row.id+'/'+id;
    if (!ids.has(key)) ids.set(key,ids.size+1);
    return '#'+ids.get(key);
  };
  return rows.map(t=>{
    const symbol=t.symbol+(t.type==='crypto'?' (crypto)':'');
    const day=t.open?'Undated':date(t.d);
    if (t.k==='split' || t.k==='conversion') {
      const conversion=t.k==='conversion';
      return {cells:[day,symbol,conversion?'Conversion':'Split','','','','',''],
        note:(conversion?t.from+' to '+t.symbol+', '+quantity(t.ratio)+' for 1':
          splitLabel(t.ratio)+(t.manual?' (statement)':' (market data)'))+'. Cost basis carried forward.'};
    }
    const dividend=t.k==='dividend', sale=t.k==='sell';
    const label=t.open?'Opening':t.automatic?'Est. dividend':t.drip?'Reinvested':dividend?'Dividend':sale?'Sell':'Buy';
    const notes=[];
    if (t.fx) notes.push(fxNote(t.fx,!dividend));
    if (t.matchDate) notes.push('Entered for this ex-dividend date');
    if (t.lotId) notes.push('Purchase lot '+lot(t,t.lotId));
    if (t.lots) notes.push('Sold from '+t.lots.map(a=>'lot '+lot(t,a.id)+' ('+quantity(a.n)+' units)').join(', '));
    return {cells:[day,symbol,label,dividend?'':quantity(t.n),dividend?'':unit(t.p),
      t.fee?unit(t.fee):'',cash(t.amount),sale?gain(t.profit):''],note:notes.join('  /  ')};
  });
}

export function portfolioPDF(r,now=Date.now()) {
  const report=reportLayout('PORTFOLIO   /   ALL ACTIVITY','Portfolio report',now);
  const {paragraph,table}=report;
  report.y=overview(report.page,r);
  for (const warning of r.warnings) paragraph(warning,true);
  if (r.estimates) paragraph('Dividends include '+cash(r.dividend-r.estimates)+' in recorded payments and '+cash(r.estimates)+' estimated from available ex-dividend dates.');
  if (r.reinvested) paragraph('Purchases include '+cash(r.reinvested)+' of reinvested dividends.');
  if (r.stockSpend) paragraph(r.stockSpend.missing ? 'Some stock or ETF purchases have no recorded price.' :
    'Stock and ETF purchases totaled '+cash(r.stockSpend.gross)+'.');
  if (report.y>300) report.y+=10;
  if (r.gains?.length>=3 && report.y+124<=bottom) report.y=chart(report.page,report.y,r.gains);
  if (!r.positions.length) paragraph('No open positions are recorded.');
  table('Current holdings','Units reflect splits and conversions. Weight uses priced investments and recorded cash. Return uses open cost basis.',
    ['Symbol','Units','Avg. cost','Price','Cost basis','Value','Unrealized','Weight'],
    [78,66,59,59,76,76,76,50],1,
    r.positions.map(s=>({cells:[s.label,quantity(s.shares),average(s.cost),unit(s.price),cash(s.basis),cash(s.value),
      gain(s.unrealized),pct(s.value,r.t.value)],
      note:(s.price==null?'No usable quote':s.at==null?'Quote time unknown':'Quote '+stamp(s.at))+
        '   /   Return '+pct(s.unrealized,s.basis)})));

  const methods=r.symbols.some(s=>s.lots);
  const performance = s=>[cash(s.buy),cash(s.sell),cash(s.fees),gain(s.profit),cash(s.dividend)];
  const columns=['Purchases','Net sales','Fees','Realized','Dividends'];
  table('Lifetime results by symbol','Total gain combines realized gain, unrealized gain and dividends. Purchases and net sales already include recorded fees.',
    ['Symbol','Status',...columns,'Total gain'],[80,48,76,73,50,69,65,79],2,
    r.symbols.map(s=>({cells:[s.label,s.held?'Open':'Closed',...performance(s),gain(s.total)],
      note:s.lots?'Specific lots with FIFO for other sales':''})));
  if (r.years.length>1) table('Activity by year','Sales use the cost of the original purchases, even when those purchases fall in an earlier year.',
    ['Year',...columns],[75,100,100,70,95,100],1,
    r.years.map(s=>({cells:[s.year,...performance(s)]})));

  if (r.cashLedger || r.transfers.length) {
    const {cashLedger:ledger}=r;
    const caption = (ledger ? 'Automatic cash starts at '+cash(ledger.opening)+' on '+date(ledger.start)+'. It includes dated trades, recorded dividends and transfers since that date. ' :
      'Cash is tracked separately from transfers. ')+'Net transfers across all dates came to '+cash(r.netTransfers)+'.';
    if (!r.transfers.length) paragraph(caption);
    table('Cash transfers',caption,['Date','Transfer','Original amount','USD per unit','Amount (USD)'],[87,106,124,111,112],2,
      r.transfers.map(f=>({cells:[date(f.d),f.amount<0?'Withdrawal':'Deposit',
        f.fx?f.fx.code+' '+quantity(f.fx.value):'',f.fx?quantity(f.fx.rate):'',cash(f.amount)]})));
  }
  const basis = methods?'Symbols marked for specific lots use recorded allocations and FIFO for other sales. Other symbols use average cost.':'Realized gains use average cost.';
  const notes = 'Quantities and prices use trade-date units. Fees are included in purchase costs and deducted from sale proceeds. '+basis+
    (r.rows.some(t=>t.open)?' Opening balances have no purchase date.':'');
  table('Transaction history',notes,
    ['Date','Symbol','Activity','Units','Unit price','Fee','Amount','Realized'],
    [66,73,69,63,64,46,80,79],3,transactionRows(r.rows));
  return report.finish();
}
