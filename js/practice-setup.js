import {el,button} from './dom.js';
import {openSheet,closeSheet} from './sheet.js';
import {store} from './core.js';
import {money} from './math.js';
import {newBook,settings} from './practice-engine.js';
import {exercise,archive} from './practice-account.js';
import {library,bundled,validateTape} from './practice-replay.js';
import {minuteBars} from './practice-feed.js';
import {row,pair,field,options,number,hint,errorBox,pnl} from './practice-ticket.js';

const types={stock:'US stock / ETF',crypto:'Crypto · USD'};
const symbol=()=>el('input',{type:'text',autocomplete:'off',autocapitalize:'characters',maxlength:15,placeholder:'Ticker'});
function id(type,input){
  const s=input.value.trim().toUpperCase();
  if(!/^[A-Z0-9][A-Z0-9.-]{0,14}$/.test(s)) throw Error('Enter a ticker such as NVDA or BTC.');
  return type.value+':'+s;
}
export function choose(ctx){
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
    el('h3',{},'Stocks & ETFs'),chips(['SPY','QQQ','AAPL','NVDA','TSLA','MSFT','AMD','META'].map(s=>'stock:'+s)),
    hint(store.state.key?'Regular US hours · Finnhub. Add Twelve Data for earlier minute bars.':'Add a Finnhub key in Settings for live US prices.'),
    el('h3',{},'Crypto'),chips(['BTC','ETH','SOL','XRP','DOGE','ADA'].map(s=>'crypto:'+s)),hint('Coinbase USD markets · 24/7 · no key needed.'),
    watch.length>0&&[el('h3',{},'From your tracker'),chips(watch)]));
}
const fields={leverage:'Leverage (×)',maintenance:'Maintenance (%)',commission:'Fee per fill ($)',spread:'Full spread (bps)',slip:'Slippage (bps)',borrow:'Loan APR (%)',shortRate:'Short APR (%)'};
export function setup(ctx){
  const {book:b}=ctx.run(),error=errorBox(),initial=number(b.initial),goal=options(Object.keys(exercise),b.challenge),
    info=hint(exercise[b.challenge]),controls=Object.fromEntries(Object.keys(fields).map(k=>[k,number(b[k])]));
  goal.onchange=()=>info.textContent=exercise[goal.value];
  const margin=hint('');
  const calc=()=>margin.textContent=controls.leverage.valueAsNumber>=1?'Initial margin '+(100/controls.leverage.valueAsNumber).toFixed(2)+'%. Keep maintenance at or below this level.':'Enter leverage from 1× to 10×.';
  controls.leverage.oninput=calc;calc();
  const history=ctx.state().history;
  function apply(reset){
    try{
      if(reset&&(b.orders.length||b.fills.length)&&!confirm('Reset this account and clear all trades, positions and orders? Only a summary will remain.')) return;
      ctx.edit((data,r)=>{
        if(goal.value==='Beat SPY'&&r.tape&&r.tape.source!=='Marilux') throw Error('Choose a built-in replay to compare against SPY.');
        const busy=r.book.fills.length||r.book.orders.length;
        if(reset||!busy){
          archive(data,data.mode);
          r.book=newBook(initial.valueAsNumber);
          if(reset&&r.tape) r.index=29;
        }else if(initial.valueAsNumber!==r.book.initial||goal.value!==r.book.challenge) throw Error('Reset this account to change starting capital or trading mode.');
        r.book.challenge=goal.value;
        settings(r.book,Object.fromEntries(Object.entries(controls).map(([k,v])=>[k,v.valueAsNumber])));
      });
      closeSheet();ctx.restart();
    }catch(e){error.textContent=e.message;}
  }
  openSheet(ctx.replay()?'Replay settings':'Trading settings',el('div',{class:'pt-form'},
    field('Starting capital ($)',initial),field('Trading mode',goal),info,
    pair(field(fields.leverage,controls.leverage),field(fields.maintenance,controls.maintenance)),margin,
    el('details',{},el('summary',{},'Fees, spread & interest'),
      el('div',{class:'pt-pair'},Object.keys(fields).slice(2).map(k=>field(fields[k],controls[k]))),
      hint('1 bp = 0.01%. Spread applies when bid and ask are missing. Slippage applies on every fill. Interest accrues overnight on loans and short positions.')),
    error,button('Apply settings',()=>apply(false),'primary'),el('details',{},el('summary',{},'Reset account'),
      hint('Reset to change starting capital or trading mode after placing orders. This clears all trades, positions and orders for '+(ctx.replay()?'this replay':'the live account')+'.'),
      button('Reset account',()=>apply(true),'secondary wide')),
    history.length>0&&el('details',{},el('summary',{},'Previous sessions'),history.map(h=>el('div',{class:'pt-record'},
      row(h.mode+' · '+new Date(h.at).toLocaleDateString(),pnl(h.value-h.initial)),
      hint(h.challenge+' · '+h.fills+' fills · '+h.positions+' open · '+money(h.value)+' equity'))))));
}
export function replaySetup(ctx){
  const error=errorBox(),method=options(['Blind draw','Built-in session','Load by date']),
    sample=options(library),built=field('Symbol & date',sample),ticker=symbol(),type=options(types,'crypto'),
    date=el('input',{type:'date',value:new Date(Date.now()-86400000).toISOString().slice(0,10)}),
    custom=el('div',{},pair(field('Market',type),field('Symbol',ticker)),field('Completed session',date),
      hint('Crypto uses 00:00–04:00 UTC on Coinbase. US stocks use regular hours and require your Twelve Data key. Missing minutes prevent replay.'));
  const last=ctx.state().replay?.book||ctx.run().book;
  const balance=number(last.initial);
  const start=button('Start replay',async()=>{
    const blind=method.selectedIndex===0;
    if(ctx.state().replay?.book.fills.length&&!confirm('Replace your previous replay? Only a summary will remain.')) return;
    start.disabled=true;error.textContent='';
    try{
      const b=newBook(balance.valueAsNumber);
      settings(b,last);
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
    finally{start.disabled=false;start.textContent='Start replay';}
  },'primary');
  method.onchange=()=>{custom.hidden=method.selectedIndex!==2;built.hidden=method.selectedIndex!==1;};
  method.onchange();
  openSheet('New replay',el('div',{class:'pt-form'},field('Replay source',method),built,custom,
    hint('Blind draw hides the ticker and date until the end. The first 30 minutes set the scene. Positions close on the last bar.'),
    field('Replay capital ($)',balance),hint(last.leverage+'× leverage · Current fees apply. Live orders pause during replay.'),
    error,start,hint(library.length+' built-in US sessions · Marilux, marilux.dev · adjusted prices.')));
}
