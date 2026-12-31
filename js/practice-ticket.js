import {el,button} from './dom.js';
import {openSheet,closeSheet} from './sheet.js';
import {money,price,tone} from './math.js';
import {actions,tags,priceFor,exitProfit,totals,order,protect} from './practice-engine.js';
import {activeIds,sessionEnd} from './practice-account.js';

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
    hint('First trigger closes the entire position at market. Gaps can move the fill past your stop. Saving resets the trailing reference.')],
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
export function ticket(ctx,side,id){
  const open=side==='buy'||side==='short', name=actions[side], units=id.startsWith('crypto:')?'Coins':'Shares';
  const size=number(),method=options([units,'Dollars']),kind=options(['Market','Limit','Stop']),target=number(),
    duration=options(['Day','Good till canceled']), tag=options(tags),note=el('input',{maxlength:160,placeholder:'What’s your thesis?'}),
    alert=errorBox(),estimate=el('div',{class:'pt-receipt'}),g=guards(),
    trigger=el('span'),conditions=pair(field(trigger,target),field('Duration',duration));
  const current=()=>ctx.run().book;
  const held=()=>Math.abs(current().positions[id]?.qty??0);
  if(!open) size.value=held();
  const suggested=current().challenge==='Buy the rumor'?'Rumor':current().challenge;
  if(tags.includes(suggested)) tag.value=suggested;
  const submit=button('Place '+side+' order',place,'primary');
  const quick=[.25,.5,.75,1].map(f=>button(f===1?'Max':f*100+'%',()=>{
    const {max}=preview();
    method.value=units;size.value=Math.floor(max*f*1e8)/1e8;
    if(!open&&f===1) size.value=held();
    refresh();
  },'pt-chip'));
  function preview(){
    const b=current(),q=ctx.quote(id),v=totals(b);
    const mid=kind.value==='Market'?q?.price:target.valueAsNumber;
    const px=mid>0?(kind.value==='Limit'?mid:priceFor(b,side,mid,kind.value==='Market'?q:null)):0;
    const cost=Math.max(0,(px-mid)*(side==='buy'?1:-1));
    const max=open?(px?Math.max(0,v.available-b.commission*b.leverage)/(mid+cost*b.leverage):0):held();
    const qty=method.value===units?size.valueAsNumber:px?Math.floor(size.valueAsNumber/px*1e8)/1e8:0;
    return {b,q,px,qty,max,v};
  }
  function refresh(){
    const {b,q,px,qty,v}=preview(),block=ctx.block(id);
    conditions.hidden=kind.value==='Market';
    if(!conditions.hidden) trigger.textContent=kind.value+' price ($)';
    const position=b.positions[id];
    const profit=!open&&position&&!block&&qty>0&&qty<=held()&&px>0?
      exitProfit(position,qty,px,b.commission):null;
    submit.disabled=!!block;
    estimate.replaceChildren(row('Last price',el('b',{},q?price(q.price):'—')),
      row(open?'Buying power':'Position',el('b',{},open?money(v.available):held()+' '+units.toLowerCase())),
      row('Est. '+(side==='short'||side==='sell'?'credit':'debit'),el('b',{},qty>0&&px?money(qty*px+(side==='short'||side==='sell'?-1:1)*b.commission):'—')),
      ...(profit==null?[]:[row('Est. realized P&L',pnl(profit))]),
      hint(block||((qty>0&&px?qty+' × '+price(px)+' · ':'')+money(b.commission)+' fee'+
        (!conditions.hidden&&open?' · Buying power checked at fill':''))));
  }
  function place(){
    try{
      const {q,qty}=preview(),block=ctx.block(id);
      if(block) throw Error(block);
      const now=ctx.replay()?q.at:Date.now(), pending=kind.value!=='Market';
      const bracket=g.read();
      const result=ctx.edit((data,r)=>{
        const b=r.book;
        if(!activeIds(b).includes(id)&&activeIds(b).length>=10) throw Error('Close a symbol or cancel its orders first. Up to ten active symbols.');
        const o=order(b,{id,side,qty,kind:kind.value,target:pending?target.valueAsNumber:undefined,
          expires:pending&&duration.value==='Day'?sessionEnd(id,now):undefined,
          tag:tag.value,note:note.value,bracket:open&&Object.keys(bracket).length?bracket:undefined},q,now);
        return o;
      });
      closeSheet();
      ctx.notify([result]);
    }catch(e){alert.textContent=e.message;}
  }
  const form=el('div',{class:'pt-form',oninput:refresh,onchange:refresh},
    pair(field('Order type',kind),field('Size by',method)),conditions,
    field('Amount',size),el('div',{class:'pt-quick'},quick),estimate,
    open&&el('details',{},el('summary',{},'Stop-loss & take-profit'),g.nodes),
    el('details',{},el('summary',{},'Trade journal'),open&&field('Strategy',tag),field('Note',note)),
    alert,submit);
  refresh();
  openSheet(name+' '+ctx.label(id),form);
  ctx.watch(()=>{if(!form.isConnected) return false;refresh();return true;});
}
