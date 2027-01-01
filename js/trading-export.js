import {button,el,store} from './core.js';
import {account} from './accounts.js';
import {offerFile} from './offer-file.js';
import {tradingReport} from './trading-report.js';
import {tradingPDF} from './trading-pdf.js';

export function tradingExport(ctx,scope,watched){
  const bot=scope==='bot';
  const result=el('p',{role:'status',class:'pt-hint'});
  const label=bot?'Export bot trades PDF':'Export my trades PDF';
  const save=button(label,async()=>{
    result.textContent='';
    if((store.state.hidden||account?.encrypted)&&
        !confirm('Export '+(bot?'bot trades':'your trading accounts')+' with all amounts in a readable PDF without password protection?')) return;
    save.disabled=true;
    try{
      const now=Date.now(),report=tradingReport(ctx.state(),scope,watched?.());
      if(!report.groups.length&&!report.legacy.length){
        result.textContent=report.blind?'Finish the blind replay to export its trades.':
          bot?'No bot trades or completed historical runs yet.':'No trading history to export yet.';
        return;
      }
      const name=(bot?'bot':'my')+'-trades-'+new Date(now).toISOString().slice(0,10)+'.pdf';
      const file=new File([tradingPDF(report,now)],name,{type:'application/pdf'});
      const sent=await offerFile(file);
      result.textContent=!sent?'Export canceled.':(sent==='download'?'Check downloads for '+name+'.':'PDF shared.')+
        (report.blind?' Finish blind replays to include their trades.':'');
    }catch{
      result.textContent='Could not create the PDF. Check device storage and try again.';
    }finally{save.disabled=false;}
  },'secondary wide');
  return el('div',{class:'pt-stack'},
    el('p',{class:'pt-hint'},bot?'Live bot and watched historical runs. Comparisons stay separate.':
      'All your Live and Replay accounts, including previous sessions. Finish blind replays to include them.'),
    save,result);
}
