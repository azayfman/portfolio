import {actions} from './practice-engine.js';
import {ruleNames} from './artificial.js';
import {reportLayout,ink,muted,pale,green,left,right,width,stamp,quantity,cash,gain,unit,pct,color} from './report-layout.js';

const modes={live:'Live',replay:'Replay',historical:'Historical'};
const timestamp=at=>Number.isFinite(at)?new Date(at).toISOString().replace('T',' ').replace(/(\.000)?Z$/,''):'N/A';
const join=parts=>parts.filter(Boolean).join('   /   ');
const text=value=>String(value??'').replace(/ · /g,' / ').replaceAll('−','-').replaceAll('’',"'");
const symbol=id=>id?.startsWith('crypto:')?id.slice(7)+' (crypto)':id?.split(':')[1]||'N/A';
const dollars=n=>Number.isFinite(n)&&n!==0&&Math.abs(n)<.01?(n<0?'-':'')+unit(Math.abs(n)):cash(n);
const signed=n=>Number.isFinite(n)&&n!==0&&Math.abs(n)<.01?(n>0?'+':'')+dollars(n):gain(n);
const owner=s=>{
  // The built-in PDF faces cover Latin names after transliteration.
  const name=s.owner.normalize('NFKD').replace(/\p{M}/gu,'').replace(/\s+/g,' ').trim();
  return /^[ -~]+$/.test(name)?name:'Account '+(s.index+1);
};
const plan=rule=>rule==='filtered'?'Agreement / Staged / Rising only':
  rule==='retest'?'Agreement / Staged / Rising only / Retest':text(ruleNames[rule]);
const guards=g=>g&&join([g.stop&&'Stop '+unit(g.stop),g.take&&'Target '+unit(g.take),g.trail&&'Trail '+g.trail+'%']);

function overview(pdf,{groups,bot,legacy,blind}){
  const p=pdf.page;
  p.text(left,84,bot?'Bot trading history':'Your trading history',23,ink,{bold:true});
  p.text(right,82,bot?'Artificial mode':'All trading accounts',10,muted,{right:true});
  let y=102;
  for(const g of groups){
    p.box(left,y,width,53,pale);
    p.box(left,y,3,53,green);
    const metrics=[
      [modes[g.mode].toUpperCase()+' NET P&L',signed(g.net),13,122],
      ['Fills',String(g.fills),149,50],['Closed',String(g.closed),214,52],
      ['Win rate',pct(g.wins,g.closed),282,60],['Fees',dollars(g.fees),360,76],
      ['Financing',dollars(g.financing),450,80]
    ];
    for(const [label,value,offset,max] of metrics){
      p.text(left+offset,y+17,label,9,muted,{bold:true,max});
      p.text(left+offset,y+39,value,offset===13?16:13,color(value),{bold:true,max});
    }
    y+=60;
  }
  pdf.y=y+2;
  if(groups.length) pdf.paragraph('Net P&L adds the change in equity across separate sessions, including open gains, fees and financing. Win rate counts closed trades only. '+(bot?'L marks live trades and H marks historical runs.':'L marks live sessions and R marks replays.'));
  if(legacy.length) pdf.paragraph('Older sessions saved only as summaries appear separately. They are excluded from fill counts and performance totals.',true);
  if(blind) pdf.paragraph('Unfinished blind replays are excluded. Finish those sessions and export again for their fills.',true);
  pdf.y+=5;
}

function sessionRow(s,bot){
  const d=s.details,history=s.mode==='historical';
  const name=bot?(history?s.date:'Live bot'):owner(s);
  const info=history?[plan(s.rule),s.complete?'Complete':'Partial run',s.delay+' min delay',s.extra+' bps extra slippage']:
    [!bot&&s.challenge,s.date,!s.current&&'Archived '+stamp(s.at)];
  return {cells:[s.ref,name,cash(s.initial),cash(s.value),signed(d.realized),signed(d.open),dollars(s.fees),signed(s.net)],
    note:join([...info,d.leverage+'x limit','Cash '+cash(d.cash),'Financing '+dollars(d.financing),
      'Drawdown '+pct(s.drawdown,1),s.fills+(s.fills===1?' fill':' fills')])};
}

function tradeRow(s,t){
  const mins=(t.at-t.since)/60000;
  return {cells:[s.ref,symbol(t.id),timestamp(t.since),timestamp(t.at),quantity(t.qty),dollars(t.fee),signed(t.profit)],
    note:join([t.side==='cover'?'Short':'Long',t.tradeId!=null&&'Trade #'+t.tradeId,
      t.entries+' in, '+t.exits+' out',mins<1?Math.round(mins*60)+' sec':+mins.toFixed(1)+' min',
      text(t.reason),t.mfe!=null&&'Best open '+signed(t.mfe),t.mae!=null&&'Worst open '+signed(t.mae)])};
}

function fillRow(s,f,bot){
  // net is this execution's contribution. profit on a sale also allocates
  // its share of the original entry fee. Never sum both or charge it twice.
  const note=join([f.tradeId!=null&&'Trade #'+f.tradeId,f.orderNum!=null&&'Order #'+f.orderNum,
    text(f.reason),f.liquidity,f.leverage&&f.leverage+'x limit',bot?text(f.botSetup)||'Earlier rules':f.tag,
    !bot&&f.emotion!=='Unspecified'&&f.emotion,f.partial&&'Partial fill',f.closed&&'Closed',
    f.ambiguous&&'Ambiguous bar',f.catchUp&&'1 min candle estimate',
    'Notional '+dollars(f.price*f.qty),f.reference!=null&&'Reference '+unit(+f.reference.toFixed(8)),
    'Gross '+signed(f.gross),f.profit!=null&&'Realized '+signed(f.profit),
    f.liquidationFee&&'Includes liquidation fee '+dollars(f.liquidationFee),
    f.submittedAt!=null&&f.submittedAt!==f.at&&'Submitted '+timestamp(f.submittedAt),
    f.quoteAt!=null&&f.quoteAt!==f.at&&'Quote '+timestamp(f.quoteAt),bot&&text(f.botReason)]);
  return {cells:[s.ref,timestamp(f.at),symbol(f.id),actions[f.side]||'N/A',quantity(f.qty),unit(f.price),dollars(f.fee),signed(f.net)],note};
}

export function tradingPDF(report,now=Date.now()){
  const {bot,groups,legacy}=report;
  const title=bot?'Bot trading history':'Personal trading history';
  const pdf=reportLayout('TRADE   /   '+title.toUpperCase(),title,now);
  const sessions=groups.flatMap(g=>g.records);
  overview(pdf,report);
  pdf.table('Sessions','Each session starts with its own balance. Equity uses the last marked prices. Drawdown is the largest decline from peak equity.',
    ['Ref','Account or day','Start','Equity','Realized','Open P&L','Fees','Net P&L'],[33,94,63,70,70,69,74,67],2,
    sessions.map(s=>sessionRow(s,bot)));
  pdf.table('Closed trades','A trade runs from opening a position to closing it fully. Realized P&L includes entry and exit fees. All times are UTC.',
    ['Ref','Symbol','Opened','Closed','Units','Fees','Realized'],[32,68,113,113,61,69,84],4,
    sessions.flatMap(s=>s.trips.map(t=>tradeRow(s,t))));
  pdf.table('Open positions','Positions at the last observation for each session. Average price includes entry fees. Negative units indicate a short.',
    ['Ref','Symbol','Opened (UTC)','Units','Average','Last mark','Open P&L'],[32,78,111,74,79,79,87],3,
    sessions.flatMap(s=>Object.entries(s.details.positions).map(([id,p])=>({
      cells:[s.ref,symbol(id),timestamp(p.at),quantity(p.qty),unit(+p.avg.toFixed(8)),unit(p.mark),signed((p.mark-p.avg)*p.qty)],
      note:join(['Mark '+timestamp(p.asOf)+' UTC',p.tradeId!=null&&'Trade #'+p.tradeId,guards(p.guard),text(p.pendingExit)])
    }))));
  pdf.table('Orders awaiting execution','Snapshot at export or archive time. Unfilled quantities are excluded from P&L.',
    ['Ref','Symbol','Submitted (UTC)','Side','Order type','Units left','Trigger'],[32,75,117,54,98,80,84],5,
    sessions.flatMap(s=>s.details.orders.map(o=>({
      cells:[s.ref,symbol(o.id),timestamp(o.submittedAt??o.placed),actions[o.side],o.kind,quantity(o.qty),o.target?unit(o.target):''],
      note:join(['Order #'+o.num,o.partial&&'Partly filled',o.expires&&'Expires '+timestamp(o.expires)+' UTC',guards(o.bracket)])
    }))));
  pdf.table('Execution history','Fills appear in execution order within each session. Fill net deducts the fee on this fill from gross P&L. Realized P&L also includes the allocated entry fee. N/A means a field was unavailable.',
    ['Ref','Filled (UTC)','Symbol','Side','Units','Fill price','Fee','Fill net'],[32,110,70,39,62,77,68,82],4,
    sessions.flatMap(s=>s.details.fills.map(f=>fillRow(s,f,bot))));
  pdf.table('Older session summaries','The app saved these totals before detailed archives were available. Dates show when each session was archived.',
    ['Account','Mode','Archived (UTC)','Fills','Open','Start','Equity','Net P&L'],[88,53,114,39,39,69,69,69],3,
    legacy.map(s=>({cells:[owner(s),modes[s.mode]||'N/A',timestamp(s.at),String(s.fills??'N/A'),String(s.positions??'N/A'),
      cash(s.initial),cash(s.value),gain(s.value-s.initial)],note:join([s.challenge,'Drawdown '+pct(s.drawdown,1)])})));
  return pdf.finish();
}
