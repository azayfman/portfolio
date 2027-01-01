import {money,price} from './math.js';
import {splitLabel} from './trades.js';
import {pdfBlob,pdfPage,wrap} from './pdf.js';

const ink='0.07 0.15 0.18', muted='0.30 0.38 0.41', rule='0.83 0.88 0.88';
const green='0.00 0.41 0.29', red='0.69 0.17 0.16', pale='0.92 0.97 0.95';
const left=36, right=576, width=right-left, bottom=740;
const date = d=>new Date(d).toISOString().split('T')[0];
const stamp = ms=>new Date(ms).toISOString().slice(0,16).replace('T',' ')+' UTC';
const decimal = new Intl.NumberFormat('en-US',{maximumFractionDigits:12}).format;
// Average costs are derived ratios. Keep precise original unit prices in the ledger.
const average = n=>n==null ? 'N/A' : n>0 && n<.000001 ? unit(n) : price(n);
const quantity = n=>n>0 && n<1e-12 ? String(n) : decimal(n);
const cash = n=>Number.isFinite(n) ? money(Math.abs(n)<.005 ? 0 : n) : 'N/A';
const gain = n=>(n>=.005 && Number.isFinite(n)?'+':'')+cash(n);
const unit = n=>!Number.isFinite(n) ? 'N/A' : Math.abs(n*100-Math.round(n*100))<1e-8 && n>=.01 ? money(n) : '$'+quantity(n);
const pct = (n,base)=>n==null || !base ? 'N/A' : (n/base*100).toFixed(2)+'%';
const color = text=>text.startsWith('+$') ? green : text.startsWith('-$') ? red : ink;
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
  const pages=[];
  let page,y;
  function next() {
    page=pdfPage();
    pages.push(page);
    for (let i=0;i<3;i++) page.box(left+i*5,37-i*4,3,6+i*4,green);
    page.text(left+22,42,'PORTFOLIO   /   ALL ACTIVITY',10,ink,{bold:true});
    page.text(right,42,'Generated '+stamp(now),9,muted,{right:true});
    page.box(left,52,width,.8,rule);
    y=76;
  }
  function paragraph(text,warning=false) {
    for (const line of wrap(text,9.5,width-4)) {
      if (y+13>bottom) next();
      page.text(left,y+9,line,9.5,warning?red:muted);
      y+=13;
    }
    y+=5;
  }
  // All tables use the same page boundary. Keep captions and at least two
  // entries together when possible. Only very long lot lists can split a row.
  function table(title,caption,names,widths,aligned,rows) {
    if (!rows.length) return;
    function cells(values,header) {
      let x=left;
      values.forEach((value,i)=>{
        const size=widths[i], end=i>=aligned;
        page.text(end?x+size-5:x+5,y+13,value,header?8.5:9.5,header?muted:color(value),
          {max:size-10,right:end,bold:header || i===0});
        x+=size;
      });
    }
    function heading(continued) {
      const info=continued?[]:wrap(caption,9,width);
      const need=50+info.length*12+Math.min(rows.length,2)*32;
      if (continued || y+need>bottom) next();
      page.text(left,y+13,title+(continued?' (continued)':''),15,ink,{bold:true});
      page.text(right,y+12,rows.length+(rows.length===1?' entry':' entries'),9,muted,{right:true});
      y+=21;
      for (const line of info) {
        page.text(left,y+7,line,9,muted);
        y+=12;
      }
      y+=4;
      page.box(left,y,width,20,pale);
      cells(names,true);
      y+=20;
    }
    heading(false);
    rows.forEach(({cells:values,note})=>{
      const lines=note?wrap(note,8.5,width-12):[];
      if (y+Math.min(560,21+lines.length*11)>bottom) heading(true);
      cells(values,false);
      y+=20;
      for (const line of lines) {
        if (y+11>bottom) heading(true);
        page.text(left+5,y+6,line,8.5,muted);
        y+=11;
      }
      page.box(left,y,width,.5,rule);
    });
    y+=17;
  }
  next();
  y=overview(page,r);
  for (const warning of r.warnings) paragraph(warning,true);
  if (r.estimates) paragraph('Dividends include '+cash(r.dividend-r.estimates)+' in recorded payments and '+cash(r.estimates)+' estimated from available ex-dividend dates.');
  if (r.reinvested) paragraph('Purchases include '+cash(r.reinvested)+' of reinvested dividends.');
  if (r.stockSpend) paragraph(r.stockSpend.missing ? 'Some stock or ETF purchases have no recorded price.' :
    'Stock and ETF purchases totaled '+cash(r.stockSpend.gross)+'.');
  if (y>300) y+=10;
  if (r.gains?.length>=3 && y+124<=bottom) y=chart(page,y,r.gains);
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
  pages.forEach((p,i)=>{
    p.box(left,752,width,.7,rule);
    p.text(left,770,'USD unless noted   /   Personal records only   /   Figures rounded for display',8.5,muted);
    p.text(right,770,'Page '+(i+1)+' of '+pages.length,9,ink,{right:true,bold:true});
  });
  return pdfBlob(pages);
}
