import {el,button} from './dom.js';
import {openSheet,closeSheet} from './sheet.js';
import {money,price,tone} from './math.js';
import {actions,tags,priceFor,exitProfit,totals,order,protect,preview,liquidation,trailing} from './practice-engine.js';
import {activeIds,sessionEnd,extendedHours,isExtended} from './practice-account.js';
import {emotions} from './practice-performance.js';

export const row=(...nodes)=>el('div',{class:'pt-row'},nodes);
export const pair=(...nodes)=>el('div',{class:'pt-pair'},nodes);
export const hint=text=>el('p',{class:'pt-hint'},text);
export const field=(name,node)=>el('label',{},name,node);
export const number=(value='',placeholder='0')=>el('input',{type:'number',inputmode:'decimal',step:'any',value,placeholder});
export function options(entries,value){
  const pairs=Array.isArray(entries)?entries.map(s=>[s,s]):Object.entries(entries);
  return el('select',{},pairs.map(([key,label])=>el('option',{value:key,selected:key===value},label)));
}
export const pnl=n=>el('b',{class:tone(n)},(n>0?'+':'')+money(n));
export const errorBox=()=>el('p',{class:'error',role:'alert'});
function guards(g){
  const stop=number(g?.stop,'Optional'),take=number(g?.take,'Optional'),trail=number(g?.trail,'Optional');
  return {nodes:[pair(field('Stop-loss ($)',stop),field('Take-profit ($)',take)),field('Trailing stop (%)',trail),
    hint('First trigger closes the entire position at market. Gaps can move the fill past your stop. Changing the trailing distance resets its reference.')],
    read:()=>Object.fromEntries(Object.entries({stop,take,trail}).filter(([,v])=>v.value!=='').map(([k,v])=>[k,v.valueAsNumber]))};
}
export function protection(ctx,id){
  const g=guards(ctx.run().book.positions[id].guard),error=errorBox();
  function save(value){
    try{
      ctx.edit((data,r)=>protect(r.book,id,value));
      closeSheet();
    }catch(e){error.textContent=e.message;}
  }
  openSheet(ctx.label(id)+' exits',el('div',{class:'pt-form'},g.nodes,error,
    button('Save linked exits',()=>save(g.read()),'primary'),button('Remove all exits',()=>save({}))));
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
  const v=totals(b),p=b.positions[id],liq=liquidation(b,id),cushion=v.value-v.required;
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
      const profitAt=x=>exitProfit(p,Math.abs(p.qty),priceFor(b,side,x),b.commission);
      const loss=stop&&-profitAt(stop),gain=g.take&&profitAt(g.take);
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
export function ticket(ctx,side,id,existing){
  const open=side==='buy'||side==='short',name=actions[side],stock=id.startsWith('stock:'),units=stock?'Shares':'Coins';
  const current=()=>ctx.run().book,held=()=>Math.abs(current().positions[id]?.qty??0);
  const defaults=current(),dollars=!existing&&open&&defaults.defaultDollars;
  const outside=()=>!ctx.replay()&&isExtended(id,Date.now());
  const size=number(existing?.qty??(open?dollars||'':held())),method=options([units,'Dollars'],dollars?'Dollars':units);
  const kind=options(['Market','Limit','Stop'],existing?.kind??(outside()?'Limit':'Market')),target=number(existing?.target);
  const duration=options(['Day','Good till canceled'],existing&&!existing.expires?'Good till canceled':'Day');
  const suggested=defaults.challenge==='Buy the rumor'?'Rumor':defaults.challenge;
  const tag=options(tags,existing?.tag??suggested),emotion=options(emotions,existing?.emotion),
    note=el('input',{maxlength:160,placeholder:'What’s your thesis?',value:existing?.note}),
    alert=errorBox(),estimate=el('div',{class:'pt-receipt'}),g=guards(existing?.bracket),
    trigger=el('span'),conditions=pair(field(trigger,target),field('Duration',duration));
  const submit=button(existing?'Replace order':'Place '+side+' order',place,'primary');
  let submitted=false,shown;
  const compact=defaults.compactTicket&&!existing&&!outside();
  const typeFields=pair(field('Order type',kind),field('Size by',method));
  const orderOptions=el('details',{},el('summary',{},'Market order · '+method.value),typeFields,conditions);
  const summary=orderOptions.firstChild;
  const quick=[.25,.5,.75,1].map(f=>button(f===1?'Max':f*100+'%',()=>{
    try{
      const {max,cut}=read();
      method.value=units;size.value=!open&&f===1?held():cut(max*f);
      refresh();
    }catch(e){alert.textContent=e.message;}
  },'pt-chip'));
  const presets=open&&(defaults.quickDollars||[]).map(n=>button('$'+n,()=>{
    method.value='Dollars';size.value=n;refresh();
  },'pt-chip'));
  function read(){
    const b=without(current(),existing),raw=ctx.quote(id),v=totals(b),pending=kind.value!=='Market';
    const q=raw&&outside()?{...raw,extended:true}:raw;
    const now=ctx.replay()?q.at:Date.now(),extended=stock&&!ctx.replay()&&extendedHours(b)&&kind.value==='Limit';
    const mid=pending?target.valueAsNumber:q?.price,scale=b.wholeShares&&stock?1:1e8;
    const cut=n=>Math.floor(n*scale)/scale;
    const unit=n=>mid>0?(kind.value==='Limit'?mid:priceFor(b,side,mid,pending?null:q,n)):0;
    const ceiling=unit(Infinity),cost=Math.max(0,(ceiling-mid)*(side==='buy'?1:-1));
    const max=open?(ceiling?Math.max(0,v.available*(1-(b.buffer??5)/100)-b.commission*b.leverage)/(mid+cost*b.leverage):0):held();
    const qty=method.value===units?size.valueAsNumber:ceiling?cut(size.valueAsNumber/ceiling):0;
    const bracket=g.read();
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
      if(compact) summary.textContent=kind.value+' order · '+method.value+(!conditions.hidden&&target.value?' at '+price(target.valueAsNumber):'');
      if(!conditions.hidden) trigger.textContent=kind.value+' price ($)';
      const feed=ctx.replay()?'Replay':q?q.source+' · '+age.toFixed(1)+'s / '+limit+'s':'';
      const lines=[row('Last price',el('b',{},q?price(q.price):'—')),hint(feed),
        hint(quoteInfo(b,q)),row(open?'Buying power':'Position',el('b',{},open?money(v.available):held()+' '+units.toLowerCase()))];
      if(block) lines.push(el('b',{class:'down'},block));
      else if(!ctx.replay()&&(age>=limit*.6||!q.source.includes('stream'))) lines.push(el('b',{class:'down'},'Delayed or polling · prices may skip trades.'));
      if(outside()&&!spec.extended) lines.push(el('b',{class:'down'},'Only limit orders outside regular hours.'));
      if(spec.extended) lines.push(hint('Includes extended hours. Linked exits operate during regular hours.'));
      submit.disabled=!!block||outside()&&!spec.extended;
      if(!block&&qty>0&&px>0){
        try{
          const after=preview(b,spec,q,now),f=after.fills.at(-1),sell=side==='short'||side==='sell';
          lines.push(row('Est. '+(sell?'credit':'debit'),el('b',{},money(qty*f.price+(sell?-1:1)*b.commission))),
            hint(qty+' × '+price(f.price)+' · '+money(f.cost)+' estimated costs'));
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
      const {q,now,spec,b,px}=read(),block=ctx.block(id);
      if(block) throw Error(block);
      if(shown&&(b.maxDrift??10)>0&&kind.value==='Market'&&Math.abs(px/shown-1)*10000>(b.maxDrift??10)){
        refresh();throw Error('Price moved. Review the new estimate and submit again.');
      }
      const result=ctx.edit((data,r)=>{
        r.book=without(r.book,existing);
        if(!activeIds(r.book).includes(id)&&activeIds(r.book).length>=10) throw Error('Close a symbol or cancel its orders first. Up to ten active symbols.');
        return order(r.book,spec,q,now);
      });
      submitted=true;submit.disabled=true;closeSheet();ctx.notify([result]);
    }catch(e){
      const warning=[...estimate.children].find(n=>n.textContent===e.message);
      if(warning) warning.scrollIntoView({block:'center'});
      else alert.textContent=e.message;
    }
  }
  const form=el('div',{class:'pt-form pt-ticket',oninput:refresh,onchange:refresh},
    compact?orderOptions:[typeFields,conditions],
    field('Amount',size),el('div',{class:'pt-quick'},quick),!!presets?.length&&el('div',{class:'pt-wrap'},presets),
    estimate,
    open&&el('details',{open:!!existing?.bracket},el('summary',{},'Stop-loss & take-profit'),g.nodes),
    el('details',{},el('summary',{},'Trade journal'),open&&field('Strategy',tag),field('Emotion',emotion),field('Note',note)),
    el('div',{class:'pt-submit'},alert,submit));
  refresh();
  openSheet((existing?'Edit · ':'')+name+' '+ctx.label(id),form);
  ctx.watch(()=>{if(!form.isConnected||submitted) return false;refresh();return true;});
}
