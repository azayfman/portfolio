import {el,button} from './dom.js';
import {openSheet,closeSheet} from './sheet.js';
import {money,price,tone,change} from './math.js';
import {actions,tags,priceFor,fillFee,exitProfit,totals,orderSizing,movedBeyondLimit,protect,preview,liquidation,trailing} from './practice-engine.js';
import {submitOrder,sessionEnd,extendedHours,isExtended} from './practice-account.js';
import {emotions} from './practice-performance.js';

// Keep the text node under a pointer stable. WebKit can dispatch a field
// change on blur between pressing a button and releasing it.
const labelText=(node,value)=>{if(node.textContent!==value) node.textContent=value;};
export const row=(...nodes)=>el('div',{class:'pt-row'},nodes);
export const pair=(...nodes)=>el('div',{class:'pt-pair'},nodes);
export const hint=text=>el('p',{class:'pt-hint'},text);
export const field=(name,node)=>el('label',{},name,node);
export const number=(value='',placeholder='0')=>el('input',{type:'number',inputmode:'decimal',step:'any',value,placeholder});
export function options(entries,value){
  const pairs=Array.isArray(entries)?entries.map(s=>[s,s]):Object.entries(entries);
  return el('select',{},pairs.map(([key,label])=>el('option',{value:key,selected:key===value},label)));
}
export const pnl=n=>el('b',{class:tone(n)},change(n));
export const errorBox=()=>el('p',{class:'error',role:'alert'});
export function exitPlan(g){
  if(g?.take) return g.stop||g.trail?'oco':'take';
  return g?.stop||g?.trail?'stop':'none';
}
export function exitSummary(g){
  return [g?.stop&&'Stop '+price(g.stop),g?.take&&'Take profit '+price(g.take),g?.trail&&'Trail '+g.trail+'%'].filter(Boolean).join(' · ');
}
function guards(g,entry,initial,change){
  const stop=number(g?.stop),take=number(g?.take),trail=number(g?.trail,'Optional');
  const loss=field('Stop-loss ($)',stop),profit=field('Take-profit ($)',take);
  const levels=pair(loss,profit);
  const trailingOption=el('details',{open:!!g?.trail},el('summary',{},'Trailing stop'),
    field('Trailing distance (%)',trail),hint('Use a trailing stop alone or with a fixed stop. The first stop reached wins. Changing the distance resets the reference.'));
  const info=hint(''),title=el('b'),note=el('div',{class:'pt-plan-info'},title,info);
  const plans={...(entry?{none:'None'}:{}),stop:'Stop loss',take:'Take profit',oco:entry?'Bracket':'OCO'};
  const buttons=Object.entries(plans).map(([value,label])=>button(label,()=>{select(value);change();},'pt-chip'));
  const tabs=el('div',{class:'pt-quick pt-plan',role:'group','aria-label':'Exit plan'},buttons);
  let mode;
  function select(value){
    mode=value;
    buttons.forEach((btn,i)=>btn.setAttribute('aria-pressed',String(Object.keys(plans)[i]===mode)));
    note.hidden=levels.hidden=mode==='none';
    loss.hidden=trailingOption.hidden=mode==='take'||mode==='none';
    profit.hidden=mode==='stop'||mode==='none';
    levels.classList.toggle('pt-single',mode!=='oco');
    title.textContent=mode==='oco'?(entry?'Bracket order · OCO':'OCO · One cancels the other'):
      mode==='stop'?'Stop market':'Take-profit limit';
    info.textContent=mode==='oco'?'The first exit to fill cancels the other. The target is a limit. The stop becomes a market order and can fill past the stop price.':
      mode==='stop'?'The stop triggers a market order. Gaps can move the fill past your stop.':
      'Closes only at the target price or better. A fill is not guaranteed.';
  }
  select(initial);
  function read(required=false){
    const values={};
    for(const [key,input] of Object.entries({stop,take,trail})){
      if(key==='take'?profit.hidden:loss.hidden) continue;
      if(input.validity.badInput) throw Error('Enter valid exit prices.');
      if(input.value!=='') values[key]=input.valueAsNumber;
    }
    if(required){
      if(!loss.hidden&&values.stop==null&&values.trail==null) throw Error('Enter a stop-loss price or trailing distance.');
      if(!profit.hidden&&values.take==null) throw Error('Enter a take-profit limit price.');
    }
    return values;
  }
  return {nodes:[tabs,levels,note,trailingOption],read,mode:()=>mode};
}
export function protection(ctx,id,link=false){
  const original=ctx.run().book.positions[id];
  if(!original) return;
  // Fills can reduce a position in place while this sheet is open.
  const {qty,tradeId,at}=original;
  const error=errorBox(),saveButton=button('Save linked exits',()=>save(false),'primary');
  const removeButton=original.guard&&button('Remove all exits',()=>save(true));
  const g=guards(original.guard,false,link?'oco':original.guard?exitPlan(original.guard):'stop',refresh);
  const marker=el('b'),summary=row((original.qty>0?'Sell ':'Cover ')+Math.abs(original.qty)+' '+ctx.label(id),marker);
  function current(book){
    const p=book.positions[id];
    return p&&p.qty===qty&&(p.tradeId??p.at)===(tradeId??at)?p:null;
  }
  function refresh(){
    const p=current(ctx.run().book);
    if(!p){
      error.textContent='Position changed. Reopen exits to review.';
      saveButton.disabled=true;
      if(removeButton) removeButton.disabled=true;
      return;
    }
    labelText(marker,price(p.mark)+(ctx.block(id)?' · last mark':''));
    labelText(saveButton,g.mode()==='oco'?'Save OCO exits':'Save linked exits');
  }
  function save(remove){
    try{
      const value=remove?{}:g.read(true);
      ctx.transact(r=>{
        if(!current(r.book)) throw Error('Position changed. Reopen exits to review.');
        protect(r.book,id,value);
      });
      closeSheet();
    }catch(e){error.textContent=e.message;}
  }
  const form=el('div',{class:'pt-form',oninput:()=>{if(!saveButton.disabled) error.textContent='';}},summary,g.nodes,
    hint('Applies to the full remaining position until closed or removed.'+(id.startsWith('stock:')&&!ctx.replay()?' Exits wait for regular hours.':'')),
    error,saveButton,removeButton);
  refresh();
  openSheet(ctx.label(id)+' exits',form);
  ctx.watch(()=>{if(!form.closest('dialog[open]')) return false;refresh();return true;});
}

export function quoteInfo(b,q){
  if(!q) return '';
  const bid=q.bid??q.price*(1-b.spread/20000),ask=q.ask??q.price*(1+b.spread/20000);
  return (q.bid?'':'Est. ')+'Bid '+price(bid)+' · Ask '+price(ask)+' · '+(10000*(ask-bid)/q.price).toFixed(1)+' bps';
}
// Replacing a resting order must release its reservation only on a successful commit.
function without(b,existing){
  if(!existing) return b;
  const o=b.orders.find(o=>o.num===existing.num);
  if(!o||o.partial||o.activated||o.qty!==existing.qty) throw Error('Order changed. Review open orders.');
  return {...b,orders:b.orders.filter(x=>x!==o)};
}
function riskRows(b,id,open){
  const v=totals(b),p=b.positions[id],liq=liquidation(b,id,v),cushion=v.value-v.required;
  const ratio=v.value>0?v.exposure/v.value:0,stress=p?Math.abs(p.qty)*p.mark*.01:0;
  const warning=open&&cushion<=Math.max(stress*(p?.qty>0?1-b.maintenance/100:1+b.maintenance/100),.01);
  const items=[row('Power after fill',el('b',{},money(v.available))),
    row('Cushion · leverage',el('b',{class:warning?'down':''},money(cushion)+' · '+ratio.toFixed(2)+'×'))];
  if(p){
    items.push(row('1% adverse move',pnl(-stress)));
    if(liq) items.push(row('Margin call near',el('b',{},price(liq))));
    const g=p.guard,side=p.qty>0?'sell':'cover',sign=Math.sign(p.qty);
    if(g){
      const stop=[g.stop,g.trail&&trailing(p)].filter(Boolean).sort((a,b)=>sign*(b-a))[0];
      const units=Math.abs(p.qty);
      const profitAt=(x,kind)=>exitProfit(p,units,x,fillFee(b,kind,units*x));
      const loss=stop&&-profitAt(priceFor(b,side,stop),'Market'),gain=g.take&&profitAt(g.take,'Limit');
      if(stop) items.push(row('At stop',pnl(-loss)));
      if(g.take) items.push(row('At target',pnl(gain)));
      if(loss>0&&gain>0) items.push(row('Risk / reward',el('b',{},'1 to '+(gain/loss).toFixed(2))));
    }
  }
  if(open&&b.maxTradeLoss>0) items.push(row('Position loss limit',el('b',{},money(b.maxTradeLoss))));
  if(open&&(b.maxDayLoss>0||b.maxDrawdown>0)){
    const floor=Math.max(b.maxDayLoss>0?(b.dayBase??b.initial)-b.maxDayLoss:0,b.maxDrawdown>0?b.peak*(1-b.maxDrawdown/100):0);
    items.push(row('Until loss lock',el('b',{},money(v.value-floor))));
  }
  if(warning) items.push(el('b',{class:'down'},'Margin warning · A 1% move or less could force a sale. Reduce size.'));
  return items;
}
// A chart press selects a price, never an executable market order. Keep
// the level fixed across fresh quotes and recheck the position on review.
export function chartOrder(ctx,id,level){
  const {id:active,book}=ctx.run();
  if(active!==id||!(level>0)||!Number.isFinite(level)||ctx.done()) return;
  const decimals=id.startsWith('stock:')&&level>=1?2:Math.min(8,Math.max(2,4-Math.floor(Math.log10(level))));
  const selected=Number(level.toFixed(decimals));
  if(!selected) return;
  const formatted=selected.toLocaleString('en-US',{style:'currency',currency:'USD',maximumFractionDigits:decimals});
  const p=book.positions[id],long=p?.qty>0,short=p?.qty<0;
  const buy=short?'cover':'buy',sell=long?'sell':'short';
  const allowShort=!book.noShort&&!book.cashOnly;
  const quote=ctx.quote(id)?.price;
  const replay=ctx.replay(),trade=p?.tradeId??p?.at,qty=p?.qty;
  const warning=errorBox();
  function valid(){
    const current=ctx.run(),pos=current.book.positions[id];
    return current.id===id&&ctx.replay()===replay&&(pos?.tradeId??pos?.at)===trade&&pos?.qty===qty;
  }
  const pick=(side,kind)=>{
    const label=actions[side]+(kind==='Limit'?' limit':' stop market');
    const up=side==='buy'||side==='cover';
    return button(label,()=>{
      if(!valid()){
        warning.textContent='Position changed. Close this menu and select a price again.';
        return;
      }
      ticket(ctx,side,id,null,kind,{selected,valid});
    },kind==='Stop'?'secondary':up?'primary':'secondary pt-sell',{'aria-haspopup':'dialog'});
  };
  const stopSide=selected>quote?buy:selected<quote?sell:null;
  const showStop=stopSide&&(stopSide!=='short'||allowShort)&&(replay||!isExtended(id,Date.now()));
  openSheet('Trade '+ctx.label(id),el('div',{class:'pt-form pt-chart-order'},
    row(el('span',{},'Selected price'),el('strong',{class:'pt-price'},formatted)),
    pair(pick(buy,'Limit'),long||allowShort?pick(sell,'Limit'):button('Sell limit',()=>{},'secondary pt-sell',{disabled:true})),
    hint('Buy at this price or lower. Sell at this price or higher. A marketable limit can fill immediately.'),
    !p&&hint(allowShort?'Short opens a new short position.':'You need a position to sell in this account.'),
    showStop&&pick(stopSide,'Stop'),
    showStop&&hint('A stop triggers a market order when the price reaches this level. The fill can differ.'),
    warning));
}
export function ticket(ctx,side,id,existing,shortcut='',chart=null){
  const open=side==='buy'||side==='short',name=actions[side],stock=id.startsWith('stock:'),units=stock?'Shares':'Coins';
  const current=()=>ctx.run().book,held=()=>Math.abs(current().positions[id]?.qty??0);
  const defaults=current(),dollars=!existing&&open&&defaults.defaultDollars;
  const outside=()=>!ctx.replay()&&isExtended(id,Date.now());
  const size=number(existing?.qty??(open?dollars||'':held())),method=options([units,'Dollars'],dollars?'Dollars':units);
  const initial=shortcut==='Limit'||shortcut==='Stop'?shortcut:outside()?'Limit':'Market';
  const kind=options({Market:'Market',Limit:name+' limit',Stop:'Stop market'},existing?.kind??initial),target=number(existing?.target??chart?.selected);
  const heading=el('span'),guidance=hint(''),planNote=hint('');
  const g=open?guards(existing?.bracket,true,shortcut==='Bracket'?'oco':exitPlan(existing?.bracket),revise):null;
  const duration=options(['Day','Good till canceled'],existing&&!existing.expires?'Good till canceled':'Day');
  const suggested=defaults.challenge==='Buy the rumor'?'Rumor':defaults.challenge;
  const tag=options(tags,existing?.tag??suggested),emotion=options(emotions,existing?.emotion),
    note=el('input',{maxlength:160,placeholder:'What’s your thesis?',value:existing?.note}),
    alert=errorBox(),estimate=el('div',{class:'pt-receipt'}),
    trigger=el('span'),conditions=pair(field(trigger,target),field('Duration',duration));
  const submit=button(existing?'Replace order':'Place '+side+' order',place,'primary');
  let submitted=false,shown;
  const compact=defaults.compactTicket&&!existing&&!shortcut&&!outside();
  const typeFields=pair(field('Order type',kind),field('Size by',method));
  const orderOptions=el('details',{},el('summary',{},'Market order · '+method.value),typeFields,conditions);
  const summary=orderOptions.firstChild;
  const quick=[.25,.5,.75,1].map(f=>button(f===1?'Max':f*100+'%',()=>{
    try{
      const {max,cut}=read();
      method.value=units;size.value=!open&&f===1?held():cut(max*f);
      revise();
    }catch(e){alert.textContent=e.message;}
  },'pt-chip'));
  const presets=open&&(defaults.quickDollars||[]).map(n=>button('$'+n,()=>{
    method.value='Dollars';size.value=n;revise();
  },'pt-chip'));
  function read(required=false){
    if(chart&&!chart.valid()) throw Error('Position changed. Close the ticket and select a price again.');
    const b=without(current(),existing),raw=ctx.quote(id),v=totals(b),pending=kind.value!=='Market';
    const q=raw&&outside()?{...raw,extended:true}:raw;
    const now=ctx.replay()?q.at:Date.now(),extended=stock&&!ctx.replay()&&extendedHours(b)&&kind.value==='Limit';
    const mid=pending?target.valueAsNumber:q?.price;
    if(required&&pending&&!(mid>0)) throw Error('Enter a positive '+kind.value.toLowerCase()+' price.');
    const {cut,unit,max,dollars}=orderSizing(b,id,side,kind.value,mid,q,v);
    const qty=method.value===units?size.valueAsNumber:dollars(size.valueAsNumber);
    if(q?.depth&&method.value!==units&&size.valueAsNumber>0&&!Number.isFinite(qty)) throw Error('Insufficient Coinbase depth for this size.');
    const bracket=g?.read(required);
    const spec={id,side,qty,kind:kind.value,target:pending?mid:undefined,live:!ctx.replay(),extended,
      expires:pending&&duration.value==='Day'?sessionEnd(id,now,extended):!pending&&stock&&!ctx.replay()?sessionEnd(id,now):undefined,
      tag:tag.value,note:note.value,emotion:emotion.value,bracket:open&&Object.keys(bracket).length?bracket:undefined};
    return {b,q,now,spec,max,cut,v,px:unit(qty)};
  }
  function refresh(){
    if(submitted) return;
    try{
      const {b,q,now,spec,v,px}=read(),block=ctx.block(id),{qty}=spec;
      const age=q?Math.max(0,(now-q.at)/1000):0,limit=b.maxAge??5;
      conditions.hidden=kind.value==='Market';
      const isLimit=kind.value==='Limit',stop=kind.value==='Stop',buy=side==='buy'||side==='cover';
      const type=isLimit?name+' limit':stop?name+' stop market':name;
      const linked=g?.mode()==='oco';
      labelText(heading,(existing?'Edit · ':'')+(linked?'Bracket · '+name:type)+' '+ctx.label(id));
      labelText(submit,existing?'Replace order':linked?'Place bracket order':conditions.hidden?'Place '+side+' order':'Place '+type.toLowerCase());
      labelText(guidance,isLimit?(open?'':'Take profit · ')+(buy?'Buy at your limit or lower.':'Sell at your limit or higher.')+(!stock&&!ctx.replay()?' Fills at your limit only after a Coinbase trade '+(buy?'below':'above')+' it.':' A marketable limit can fill now.'):
        stop?(open?'':'Stop loss · ')+'Triggers '+(buy?'at or above':'at or below')+' your stop, then fills at market. The fill can differ from the stop.':'');
      labelText(planNote,open&&g.mode()!=='none'?'Exits activate on the first fill and cover the whole position.'+(b.positions[id]?.guard?' Replaces existing exits.':''):'');
      if(compact) labelText(summary,kind.value+' order · '+method.value+(!conditions.hidden&&target.value?' at '+price(target.valueAsNumber):''));
      if(!conditions.hidden) labelText(trigger,kind.value+' price ($)');
      const feed=ctx.replay()?'Replay':q?q.source+' · '+age.toFixed(1)+'s / '+limit+'s':'';
      const lines=[row('Last price',el('b',{},q?price(q.price):'—')),hint(feed),
        hint(quoteInfo(b,q)),row(open?'Buying power':'Position',el('b',{},open?money(v.available):held()+' '+units.toLowerCase()))];
      if(block) lines.push(el('b',{class:'down'},block));
      else if(!ctx.replay()&&(age>=limit*.6||!q.depth&&!q.source.includes('stream'))) lines.push(el('b',{class:'down'},'Delayed or polling · prices may skip trades.'));
      if(outside()&&!spec.extended) lines.push(el('b',{class:'down'},'Only limit orders outside regular hours.'));
      if(spec.extended) lines.push(hint('Includes extended hours. Linked exits operate during regular hours.'));
      submit.disabled=!!block||outside()&&!spec.extended;
      if(!block&&qty>0&&q?.depth&&!Number.isFinite(px)){
        lines.push(el('b',{class:'down'},'Insufficient Coinbase depth for this size.'));submit.disabled=true;
      }
      if(!block&&qty>0&&px>0){
        try{
          const after=preview(b,spec,q,now),f=after.fills.at(-1),sell=side==='short'||side==='sell';
          lines.push(row('Est. '+(sell?'credit':'debit'),el('b',{},money(qty*f.price+(sell?-1:1)*f.fee))),
            hint(qty+' × '+price(f.price)+(q.depth&&spec.kind==='Market'?' VWAP':'')+' · '+f.liquidity+' fee '+price(f.fee)));
          if(f.profit!=null) lines.push(row('Est. realized P&L',pnl(f.profit)));
          lines.push(...riskRows(after,id,open));
        }catch(e){lines.push(el('b',{class:'down'},e.message));}
      }
      if(open) lines.push(hint('Max leaves '+(b.buffer??5)+'% of available power unused.'));
      if(!ctx.replay()&&open&&!b.fills.length) lines.push(hint('Keep the app visible and online for order monitoring.'));
      if((!ctx.replay()&&b.latency)||b.participation) lines.push(hint([
        !ctx.replay()&&b.latency?b.latency+' ms order delay':'',b.participation?b.participation+'% of trade size per print':'',
        'Full-fill estimate · actual costs can vary'].filter(Boolean).join(' · ')));
      shown=px;
      estimate.replaceChildren(...lines);
    }catch(e){alert.textContent=e.message;submit.disabled=true;}
  }
  function place(){
    if(submitted) return;
    try{
      const {q,now,spec,b,px}=read(true),block=ctx.block(id);
      if(block) throw Error(block);
      if(kind.value==='Market'&&movedBeyondLimit(b,shown,px)){
        refresh();throw Error('Price moved. Review the new estimate and submit again.');
      }
      const result=ctx.transact(r=>{
        r.book=without(r.book,existing);
        return submitOrder(r.book,spec,q,now);
      });
      submitted=true;submit.disabled=true;closeSheet();ctx.notify([result]);
    }catch(e){
      const warning=[...estimate.children].find(n=>n.textContent===e.message);
      if(warning) warning.scrollIntoView({block:'center'});
      else alert.textContent=e.message;
    }
  }
  function revise(){alert.textContent='';refresh();}
  const form=el('div',{class:'pt-form pt-ticket',oninput:revise,onchange:revise},
    compact?orderOptions:[typeFields,conditions],guidance,
    field('Amount',size),el('div',{class:'pt-quick'},quick),!!presets?.length&&el('div',{class:'pt-wrap'},presets),
    open&&el('div',{class:'pt-exits'},el('b',{},'Linked exits'),g.nodes,planNote),
    estimate,
    el('details',{},el('summary',{},'Trade journal'),open&&field('Strategy',tag),field('Emotion',emotion),field('Note',note)),
    el('div',{class:'pt-submit'},alert,submit));
  refresh();
  openSheet(heading,form);
  ctx.watch(()=>{if(!form.closest('dialog[open]')||submitted) return false;refresh();return true;});
}
