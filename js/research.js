import {el,button} from './dom.js';
import {today} from './trades.js';

const studies={
  optionVolume:{title:'Options volume',fields:['Total contracts traded today','Average daily contracts over prior 20 sessions'],
    hint:'Use the same expirations and strikes in both figures. A 2× flag marks unusually high turnover. Volume alone gives no trade direction.',
    unit:'× normal volume',changeUnit:'×',ratio:1},
  shortInterest:{title:'Short interest',fields:['Shares sold short','Average daily share volume'],
    hint:'Use settlement-date short interest and the corresponding average volume. Days to cover measures liquidity. It cannot predict a squeeze.',
    unit:' days to cover',changeUnit:'days',ratio:1},
  institutions:{title:'Institutional ownership',fields:['Shares held by institutions','Shares outstanding'],
    hint:'Use the same reporting period for both figures. Filings lag holdings and may be amended.',
    unit:'% held',ratio:100}
};
export function validObservation(row) {
  if (!row || !Object.hasOwn(studies,row.kind) || typeof row.symbol!=='string' ||
      !/^[A-Z0-9][A-Z0-9.-]{0,11}$/.test(row.symbol) || !Number.isSafeInteger(row.date) ||
      row.date%86400000 || row.date<0 || row.date>today()) return false;
  return Number.isSafeInteger(row.value) && row.value>=0 && Number.isSafeInteger(row.base) && row.base>0;
}
export function observationHistory(rows,symbol,kind) {
  const study=studies[kind];
  const selected=rows.filter(row=>validObservation(row) && row.symbol===symbol && row.kind===kind)
    .sort((a,b)=>b.date-a.date);
  return selected.map((row,i)=>{
    const ratio=study.ratio*row.value/row.base;
    const prior=selected[i+1];
    return {row,ratio,delta:prior ? ratio-study.ratio*prior.value/prior.base : null};
  });
}
const iso=d=>new Date(d).toISOString().slice(0,10);
export function researchLog(store,symbol) {
  const id='stock:'+symbol;
  return Object.entries(studies).map(([kind,study])=>{
    const date=el('input',{type:'date',max:iso(today()),required:true});
    const number=min=>el('input',{type:'number',inputmode:'numeric',min,step:1,required:true});
    const value=number(0),base=number(1), list=el('div',{class:'stack'}), status=el('p',{role:'status'});
    const saved=()=>store.find(id)?.observations ?? [];
    function write(rows) {
      if (!store.edit(id,{observations:rows})) return status.textContent='Could not save. Check storage or reload.';
      status.textContent='Saved locally.';
      draw();
    }
    function draw() {
      const history=observationHistory(saved(),symbol,kind);
      list.replaceChildren(...history.map(({row,ratio,delta})=>el('div',{class:'part'},
        el('b',{},iso(row.date)+' · '+ratio.toFixed(2)+study.unit),
        kind==='optionVolume' && ratio>=2 ? el('p',{class:'notice'},'Unusual options volume · at least 2× normal') : null,
        el('p',{class:'fine'},row.value.toLocaleString()+' / '+row.base.toLocaleString(),
          delta===null?'':' · Change '+(delta>0?'+':'')+delta.toFixed(2)+' '+(study.changeUnit ?? 'pp')),
        button('Remove '+iso(row.date),()=>{
          if(confirm('Remove this research entry?')) write(saved().filter(r=>r!==row));
        },'quiet'))));
    }
    draw();
    const form=el('form',{class:'stack',onsubmit:e=>{
      e.preventDefault();
      const row={symbol,kind,date:date.valueAsNumber,value:value.valueAsNumber,base:base.valueAsNumber};
      if (!validObservation(row)) return status.textContent='Check the date and whole numbers.';
      const rows=saved().filter(r=>r.symbol!==symbol || r.kind!==kind || r.date!==row.date);
      if (rows.length!==saved().length && !confirm('Replace this date’s observation?')) return;
      write([...rows,row]);
    }},el('p',{class:'fine'},'Track figures you enter for '+symbol+'. '+study.hint),
      el('label',{},'Report date',date),el('label',{},study.fields[0],value),el('label',{},study.fields[1],base),
      el('button',{class:'secondary'},'Save observation'),status);
    return el('details',{},el('summary',{},study.title+' history'),form,list);
  });
}
