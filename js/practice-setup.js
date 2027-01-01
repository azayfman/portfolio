import {tradingExport} from './trading-export.js';
import {el,button} from './dom.js';
import {openSheet,closeSheet} from './sheet.js';
import {store} from './core.js';
import {money} from './math.js';
import {newBook,settings,totals} from './practice-engine.js';
import {exercise,archive,switchAccount,accountName,validateOneTap} from './practice-account.js';
import {validateTape} from './practice-replay.js';
import {minuteBars} from './practice-feed.js';
import {row,pair,field,options,number,hint,errorBox,pnl} from './practice-ticket.js';

const types={stock:'US stock / ETF',crypto:'Crypto · USD'};
const symbol=()=>el('input',{type:'text',autocomplete:'off',autocapitalize:'characters',maxlength:15,placeholder:'Ticker'});
function id(type,input){
  const s=input.value.trim().toUpperCase();
  if(!/^[A-Z0-9][A-Z0-9.-]{0,14}$/.test(s)) throw Error('Enter a ticker such as NVDA or BTC.');
  return type.value+':'+s;
}
export function choose(ctx,morning){
  const type=options(types,ctx.run().id.split(':')[0]),ticker=symbol(),error=errorBox();
  function select(key){
    try{
      const next=key||id(type,ticker);
      ctx.edit((data,r)=>{r.id=next;});
      closeSheet();ctx.restart();
    }catch(e){error.textContent=e.message;}
  }
  const chips=ids=>el('div',{class:'pt-wrap'},[...new Set(ids)].map(s=>button(s.split(':')[1],()=>select(s),'pt-chip')));
  const watch=store.state.items.filter(i=>['crypto','stock'].includes(i.type)).map(i=>i.type+':'+i.symbol);
  openSheet('Choose market',el('form',{class:'pt-form',onsubmit:e=>{e.preventDefault();select();}},
    pair(field('Market',type),field('Symbol',ticker)),error,el('button',{type:'submit',class:'primary'},'Load ticker'),
    morning?.picker(select),
    el('h3',{},'Stocks & ETFs'),chips(['SPY','QQQ','AAPL','NVDA','TSLA','MSFT','AMD','META'].map(s=>'stock:'+s)),
    hint(store.state.key?'Regular US hours · Finnhub. Add Twelve Data for earlier minute bars.':'Add a Finnhub key in Settings for live US prices.'),
    el('h3',{},'Crypto'),chips(['BTC','ETH','SOL','XRP','DOGE','ADA'].map(s=>'crypto:'+s)),hint('Coinbase USD markets · 24/7 · no key needed.'),
    watch.length>0&&[el('h3',{},'From your tracker'),chips(watch)]));
}
const fields={leverage:'Leverage (×)',maintenance:'Maintenance (%)',makerFee:'Maker (%)',takerFee:'Taker (%)',commission:'Extra fee per fill ($)',spread:'Full spread (bps)',
  slip:'Slippage (bps)',impact:'Size impact (bps)',borrow:'Loan APR (%)',shortRate:'Short APR (%)',
  latency:'Order delay (ms)',participation:'Volume cap (%)',maxAge:'Max price age (s)',buffer:'Max buffer (%)',
  maxTradeLoss:'Position loss ($)',maxDayLoss:'Daily loss ($)',maxDrawdown:'Drawdown (%)',
  defaultDollars:'Default order ($)',goal:'Profit target ($)',maxDrift:'Recheck move (bps)'};
const checks={cashOnly:'Cash only · 1×, long only',noShort:'Disable short selling',wholeShares:'Whole US shares only',
  extended:'Extended hours · stock limits',compactTicket:'Compact market ticket',confirmClose:'Confirm quick exits',sounds:'Sound on fills and alerts',shortcuts:'Keyboard shortcuts'};
const extra={defaultDollars:0,quickDollars:[],maxDrift:10,goal:0,sounds:false,shortcuts:false,compactTicket:false,confirmClose:true};
const group=(title,...nodes)=>el('details',{},el('summary',{},title),el('div',{class:'pt-stack'},nodes));
function accounts(ctx){
  const data=ctx.state(),name=el('input',{maxlength:32,placeholder:'Account name'}),initial=number(10000),error=errorBox();
  function change(index){
    try{
      ctx.edit(d=>switchAccount(d,index,name.value,initial.valueAsNumber));
      closeSheet();ctx.restart();
    }catch(e){error.textContent=e.message;}
  }
  return group('Account · '+accountName(data),
    hint('Each account has its own cash, orders, replay and results. Live positions stay monitored across accounts while the app is visible.'),
    (data.others||[]).map((a,i)=>row(el('b',{},accountName(a)),money(totals(a.live.book).value),
      button('Switch',()=>change(i),'pt-link',{'aria-label':'Switch to '+accountName(a)}))),
    pair(field('New account',name),field('Capital ($)',initial)),error,button('Create account',()=>change(-1)));
}
// Live and replay books keep separate opt-ins. A fixed coin or share count
// never carries across symbols, even if the account switches markets.
function oneTapFields(ctx){
  const {book:b,id}=ctx.run(),p=b.oneTap,other=p?.mode==='units'&&p.id!==id;
  const enabled=el('input',{type:'checkbox',checked:p?.enabled===true});
  const modes={dollars:'Dollars',power:'% of buying power',units:ctx.label(id)+(id.startsWith('stock:')?' shares':' coins')};
  if(other) modes.saved=p.id.split(':')[1]+' only';
  const mode=options(modes,other?'saved':p?.mode??'dollars');
  const buy=number(p?.amount??(b.defaultDollars||''),'Enter amount'),sell=number(p?.sell??100);
  const title=el('span'),detail=hint(''),chips=el('div',{class:'pt-wrap'});
  const controls=el('div',{class:'pt-stack'},
    pair(field('Buy by',mode),field(title,buy)),chips,detail,
    field('Sell (% of position)',sell),
    el('div',{class:'pt-wrap'},[25,50,75,100].map(n=>button(n+'%',()=>{sell.value=n;},'pt-chip'))),
    hint('100% sells your entire position. Partial sales round down to the allowed quantity.'));
  function refresh(){
    controls.hidden=!enabled.checked;
    const units=mode.value==='units'||mode.value==='saved';
    title.textContent=units?'Buy quantity':mode.value==='power'?'Buy amount (%)':'Buy amount ($)';
    const sizes=units?[]:mode.value==='power'?[25,50,75,100]:b.quickDollars??[];
    chips.replaceChildren(...sizes.map(n=>button(mode.value==='power'?n+'%':'$'+n,()=>{buy.value=n;},'pt-chip')));
    chips.hidden=!sizes.length;
    detail.textContent=units?'One-tap applies only to '+(mode.value==='saved'?modes.saved.split(' ')[0]:ctx.label(id))+'. Other symbols use the order ticket.':
      mode.value==='power'?'Uses available buying power, including leverage, after the '+(b.buffer??5)+'% Max buffer and estimated costs.':
      'Applies to every symbol in this account. Order value excludes fees.';
  }
  mode.onchange=()=>{
    buy.value=mode.value===(other?'saved':p?.mode)?p.amount:mode.value==='dollars'?b.defaultDollars||'':'';
    refresh();
  };
  enabled.onchange=refresh;refresh();
  function read(wholeShares){
    if(!enabled.checked) return p?{...p,enabled:false}:undefined;
    const preset={enabled:true,mode:mode.value==='saved'?'units':mode.value,amount:buy.valueAsNumber,sell:sell.valueAsNumber};
    if(preset.mode==='units') preset.id=mode.value==='saved'?p.id:id;
    return validateOneTap(preset,wholeShares);
  }
  return {read,nodes:[el('label',{class:'pt-check'},enabled,'Enable one-tap trading'),
    hint('Buy and Sell submit market orders immediately, without confirmation. Short, Cover and extended-hours orders still open a ticket.'),controls]};
}
export function oneTapSetup(ctx){
  const fields=oneTapFields(ctx),error=errorBox();
  function apply(){
    try{
      const preset=fields.read(ctx.run().book.wholeShares);
      ctx.transact(r=>{r.book.oneTap=preset;});
      closeSheet();
    }catch(e){error.textContent=e.message;}
  }
  openSheet('One-tap trading',el('div',{class:'pt-form'},
    hint(accountName(ctx.state())+' · '+(ctx.replay()?'Replay':'Live')),fields.nodes,
    error,button('Save settings',apply,'primary')));
}
export function setup(ctx){
  const tap=oneTapFields(ctx);
  const {book:b}=ctx.run(),error=errorBox(),initial=number(b.initial),goal=options(Object.keys(exercise),b.challenge),
    values={...newBook(),...extra,...b},info=hint(exercise[b.challenge]),
    controls=Object.fromEntries(Object.keys(fields).map(k=>[k,number(values[k])])),
    toggles=Object.fromEntries(Object.keys(checks).map(k=>[k,el('input',{type:'checkbox',checked:values[k]})])),
    path=options({adverse:'Lower ending equity',favorable:'Higher ending equity'},values.replayPath),
    quick=el('input',{value:values.quickDollars.join(', '),placeholder:'100, 500, 1000',maxlength:64});
  const toggle=k=>el('label',{class:'pt-check'},toggles[k],checks[k]);
  const inputs=(...keys)=>pair(...keys.map(k=>field(fields[k],controls[k])));
  const fees={standard:[.02,.05],low:[.01,.03],zero:[0,0]};
  const selected=Object.keys(fees).find(k=>fees[k][0]===values.makerFee&&fees[k][1]===values.takerFee);
  const presetFees=options({standard:'Standard · 0.02 / 0.05%',low:'Low · 0.01 / 0.03%',zero:'No percentage fees',custom:'Custom rates'},selected||'custom');
  presetFees.onchange=()=>{
    const pair=fees[presetFees.value];
    if(pair) [controls.makerFee.value,controls.takerFee.value]=pair;
  };
  controls.makerFee.oninput=controls.takerFee.oninput=()=>{presetFees.value='custom';};
  function restrictions(){
    info.textContent=exercise[goal.value];
    controls.leverage.disabled=toggles.cashOnly.checked;
    if(toggles.cashOnly.checked) controls.leverage.value='1';
    toggles.extended.disabled=goal.value==='Day trading';
    calc();
  }
  const margin=hint('');
  const calc=()=>margin.textContent=controls.leverage.valueAsNumber>=1?'Initial margin '+(100/controls.leverage.valueAsNumber).toFixed(2)+'%. Maintenance starts at 0.5%. Below maintenance, all positions close with a 0.5% liquidation fee plus taker fees.':'Enter leverage from 1× to 10×.';
  controls.leverage.oninput=calc;goal.onchange=toggles.cashOnly.onchange=restrictions;restrictions();
  const history=ctx.state().history;
  function apply(reset){
    try{
      if(reset&&(b.orders.length||b.fills.length||b.alerts?.length)&&!confirm('Reset positions, alerts and orders? Past fills will remain in the trading history PDF.')) return;
      const opts={replayPath:path.value};
      for(const [k,v] of Object.entries(controls)) opts[k]=v.valueAsNumber;
      for(const [k,v] of Object.entries(toggles)) opts[k]=v.checked;
      for(const k of ['defaultDollars','goal','maxDrift']){
        if(!(opts[k]>=0&&opts[k]<=1e10)) throw Error('Check '+fields[k]+'.');
      }
      const preset=tap.read(opts.wholeShares);
      const sizes=quick.value.trim()?quick.value.trim().split(/[, ]+/).map(Number):[];
      if(sizes.length>5||sizes.some(n=>!(n>=.01&&n<=1e10))) throw Error('Enter up to five positive amounts, separated by commas.');
      ctx.edit((data,r)=>{
        if(goal.value==='Beat SPY'&&r.tape&&r.tape.source!=='Marilux') throw Error('Choose a built-in replay to compare against SPY.');
        const busy=r.book.fills.length||r.book.orders.length;
        if(reset||!busy&&initial.valueAsNumber!==r.book.initial){
          const alerts=r.book.alerts;
          archive(data,data.mode);
          r.book=newBook(initial.valueAsNumber);
          if(!reset&&alerts) r.book.alerts=alerts;
          if(reset&&r.tape) r.index=29;
        }else if(busy&&(initial.valueAsNumber!==r.book.initial||goal.value!==r.book.challenge)) throw Error('Reset this account to change starting capital or trading mode.');
        if(!opts.extended&&r.book.orders.some(o=>o.extended)) throw Error('Cancel extended-hours orders first.');
        r.book.challenge=goal.value;
        settings(r.book,opts);
        r.book.oneTap=preset;
        for(const key of Object.keys(extra)) r.book[key]=key==='quickDollars'?[...new Set(sizes)]:opts[key];
      });
      if(opts.sounds){ctx.enableSounds();ctx.ping();}
      closeSheet();ctx.restart();
    }catch(e){error.textContent=e.message;}
  }
  openSheet(ctx.replay()?'Replay settings':'Trading settings',el('div',{class:'pt-form'},
    accounts(ctx),group('Trading history PDFs',
      hint('Each file shows all amounts without a password. Saved on this device. Personal journal text stays private.'),
      tradingExport(ctx,'manual'),tradingExport(ctx,'bot')),
    field('Starting capital ($)',initial),field('Trading mode',goal),info,
    inputs('leverage','maintenance'),margin,
    group('Risk limits & goals',inputs('maxTradeLoss','maxDayLoss','maxDrawdown','goal'),
      hint('Set zero to disable. Position limits close that position. A daily or peak drawdown breach blocks entries and closes positions on eligible prices. Daily limits reset on the next New York date in Live. A drawdown lock lasts until reset or disabled. Gaps can increase losses. Profit targets track progress only.')),
    group('Execution & liquidity',inputs(...(ctx.replay()?[]:['maxAge','latency']),'participation','impact'),
      !ctx.replay()&&hint('Price age from 1 to 15 seconds. Delay from 0 to 10,000 ms. Delayed orders wait for a subsequent eligible trade.'),
      hint('A volume cap splits orders across prints or replay bars and waits when volume is missing. Impact adds up to 500 bps of slippage at one full print of size. Zero disables either model. Protective and quick exits bypass delay and volume caps.'),
      ctx.replay()&&[field('Ambiguous bars',path),hint('Compare high-first and low-first price paths for each bar. Results flag affected fills.')]),
    group('Account rules',toggle('cashOnly'),toggle('noShort'),toggle('wholeShares'),
      !ctx.replay()&&[toggle('extended'),hint('US stock limits only outside regular hours, from 4 a.m. to four hours after close ET. Requires fresh provider data. Linked exits wait for the regular session. Day trading uses regular hours only.')]),
    group('One-tap trading',tap.nodes),
    group('Ticket & shortcuts',inputs('buffer','defaultDollars','maxDrift'),field('Quick amounts ($)',quick),
      hint('Use commas for up to five presets. Max leaves a percentage unused. Market orders ask for a second review if the estimated fill moves beyond your threshold since the last displayed estimate. Zero disables each setting.'),
      toggle('compactTicket'),toggle('confirmClose'),toggle('sounds'),toggle('shortcuts'),
      hint('B buys, S sells, Shift+S shorts and C covers. X closes the current position. Order shortcuts open the ticket.')),
    group('Fees, spread & interest',field('Fee preset',presetFees),inputs('makerFee','takerFee'),
      hint('Both rates apply to the full trade value on entry and exit. Limits and take-profits pay maker fees. Market orders and stop exits pay taker fees.'),
      inputs('commission','spread','slip','borrow','shortRate'),
      hint('1 bp = 0.01%. Live crypto market orders walk Coinbase depth. Spread, slippage and impact estimates apply to other markets and historical bars. Interest accrues overnight on loans and short positions.')),
    error,button('Apply settings',()=>apply(false),'primary'),group('Reset account',
      hint('Reset to change starting capital or trading mode after placing orders. Fills stay in your PDF history. This clears positions, alerts and orders for '+(ctx.replay()?'this replay':'the live account')+'.'),
      button('Reset account',()=>apply(true),'secondary wide')),
    history.length>0&&group('Previous sessions',history.length>50&&hint('Showing the latest 50. Export your trading history for all saved sessions.'),history.slice(0,50).map(h=>el('div',{class:'pt-record'},
      row(h.mode+' · '+new Date(h.at).toLocaleDateString(),pnl(h.value-h.initial)),
      hint(h.challenge+' · '+h.fills+' fills · '+h.positions+' open · '+money(h.value)+' equity'))))));
}
export function replaySetup(ctx){
  const error=errorBox(),method=options(['Blind draw','Built-in session','Load by date']),
    sample=options([]),built=field('Symbol & date',sample),ticker=symbol(),type=options(types,'crypto'),
    date=el('input',{type:'date',value:new Date(Date.now()-86400000).toISOString().slice(0,10)}),
    custom=el('div',{},pair(field('Market',type),field('Symbol',ticker)),field('Completed session',date),
      hint('Crypto uses 00:00–04:00 UTC on Coinbase. US stocks use regular hours and require your Twelve Data key. Missing minutes prevent replay.'));
  let library,bundled;
  const status=hint('Loading built-in sessions…');
  const last=ctx.state().replay?.book||ctx.run().book;
  const balance=number(last.initial);
  const start=button('Start replay',async()=>{
    const blind=method.selectedIndex===0;
    if(ctx.state().replay?.book.fills.length&&!confirm('Replace your previous replay? Past fills will remain in the trading history PDF.')) return;
    start.disabled=method.disabled=true;error.textContent='';
    try{
      const b=newBook(balance.valueAsNumber);
      settings(b,last);
      const preset=ctx.state().replay?.book.oneTap;
      if(preset&&preset.mode!=='units') b.oneTap={...preset};
      for(const [k,defaultValue] of Object.entries(extra)) b[k]=last[k]??defaultValue;
      let tape;
      if(method.selectedIndex!==2){
        const key=blind?library[Math.floor(Math.random()*library.length)]:sample.value;
        tape=bundled(key);
      }else{
        const key=id(type,ticker),day=date.value;
        if(!day) throw Error('Choose a date.');
        start.textContent='Loading session…';
        const bars=await minuteBars(key,{chartKey:store.state.chartKey,date:day,signal:AbortSignal.timeout(20000)});
        tape={id:key,date:day,bars,source:key.startsWith('crypto:')?'Coinbase':'Twelve Data'};
      }
      validateTape(tape);
      if(!start.isConnected||!start.closest('dialog[open]')) return;
      ctx.edit(data=>{
        archive(data,'replay');
        data.replay={book:b,id:tape.id,index:29,speed:10,blind,tape};
        data.mode='replay';
      });
      closeSheet();ctx.restart();
    }catch(e){error.textContent=e.message;}
    finally{method.disabled=false;start.disabled=!library&&method.selectedIndex!==2;start.textContent='Start replay';}
  },'primary');
  method.onchange=()=>{
    custom.hidden=method.selectedIndex!==2;
    built.hidden=method.selectedIndex!==1;
    status.hidden=!custom.hidden;
    start.disabled=custom.hidden&&!library;
  };
  method.onchange();
  openSheet('New replay',el('div',{class:'pt-form'},field('Replay source',method),built,custom,
    hint('Blind draw hides the ticker and date until the end. The first 30 minutes set the scene. Positions close on the last bar.'),
    field('Replay capital ($)',balance),hint(last.leverage+'× leverage · Current fees apply. Live positions stay monitored while the app is visible.'),
    error,start,status));
  import('./practice-library.js').then(pack=>{
    ({library,bundled}=pack);
    sample.replaceChildren(...library.map(key=>el('option',{},key)));
    status.textContent=library.length+' built-in US sessions · Marilux, marilux.dev · adjusted prices.';
    if(method.selectedIndex!==2) start.disabled=false;
  }).catch(()=>{status.textContent='Built-in sessions unavailable. Reconnect and reload or choose Load by date.';});
}
