// Read the current profile only. Route by owner before collecting executions,
// so a manual account name or a bot trade can never reach the other report.
import {accountsOf,accountName,sessionRecord,withBotRun} from './practice-account.js';
import {roundTrips} from './practice-performance.js';

const active = b=>b && (b.fills.length || b.orders.length || Object.keys(b.positions).length);
const sum = (rows,get)=>rows.reduce((total,row)=>Number.isFinite(total) && Number.isFinite(get(row)) ? total+get(row) : null,0);

export function tradingReport(state,scope,watched=null){
  const bot=scope==='bot';
  if(!bot&&scope!=='manual') throw Error('Unknown report');
  const sessions=[],legacy=[];
  let blind=0;
  if(bot){
    const live=state.artificial?.book;
    if(active(live)) sessions.push({...sessionRecord(live,'live'),current:true});
    sessions.push(...withBotRun(state.botHistory,watched));
  }else{
    for(const [index,account] of accountsOf(state).entries()){
      const owner=accountName(account);
      for(const mode of ['live','replay']){
        const run=account[mode];
        if(!active(run?.book)) continue;
        if(run.blind && run.index!==run.tape.bars.length-1){
          blind++;
          continue;
        }
        sessions.push({...sessionRecord(run.book,mode),current:true,owner,index,date:run.tape?.date});
      }
      for(const h of account.history){
        (h.details?sessions:legacy).push({...h,owner,index});
      }
    }
  }
  // Session references stay unique even when books repeat the same market
  // date or use identical order numbers. Never join positions across resets.
  const groups=[];
  for(const mode of ['live',bot?'historical':'replay']){
    const entries=sessions.filter(s=>s.mode===mode);
    if(!entries.length) continue;
    const records=entries.map((s,i)=>{
      const {fills}=s.details;
      return {...s,ref:mode[0].toUpperCase()+(i+1),
        trips:roundTrips(s.details),fees:sum(fills,f=>f.fee),net:s.value-s.initial};
    });
    const trades=records.flatMap(s=>s.trips);
    groups.push({mode,records,closed:trades.length,wins:trades.filter(t=>t.profit>0).length,
      fills:sum(records,s=>s.fills),net:sum(records,s=>s.net),fees:sum(records,s=>s.fees),
      realized:sum(records,s=>s.details.realized),financing:sum(records,s=>s.details.financing),
      open:sum(records,s=>s.details.open)});
  }
  return {bot,groups,legacy,blind};
}
