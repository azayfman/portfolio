// Public data only. Publish counts, never portfolio symbols or balances.
import {replay} from './factor-replay.mjs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readFile,writeFile} from 'node:fs/promises';
import {setTimeout as wait} from 'node:timers/promises';
import {study,rules} from '../js/strategies.js';
import {readBars} from '../js/bars.js';
const root=process.argv[2], read=async path=>JSON.parse(await readFile(root+'/'+path,'utf8'));
const {symbols,day}=await read('index.json');
const stocks={}, crypto={}, DAY=86400000;
const run=replay(readBars((await read('s/SPY.bars.json')).slice(-1260)),await read('accounts-input.json'));
let btc;
for(const [symbol,name] of symbols){
  const bars=await read('s/'+symbol+'.bars.json');
  if(bars.length<2) continue;
  const prices=readBars(bars.slice(-1260));
  const result=bars.at(-1)[0]===day?study(prices):null;
  run.stock(symbol,prices,result);
  if(result){result.name=name;stocks[symbol]=result;}
}
console.log(Object.keys(stocks).length,'stock and fund studies');
if(!stocks.SPY || !stocks.AAPL || Object.keys(stocks).length<symbols.length*.85) throw Error('Incomplete strategy coverage');
const today=Math.floor(Date.now()/DAY)*DAY;
const curl=promisify(execFile);
const get=async path=>{
  const {stdout}=await curl('curl',['-fsS','--max-time','8','https://api.exchange.coinbase.com/products'+path],{maxBuffer:4000000});
  return JSON.parse(stdout);
};
let products=[];
try{
  products=(await get('')).filter(p=>p.quote_currency==='USD' && p.status==='online' && !p.trading_disabled &&
    /^[A-Z0-9]{1,20}$/.test(p.base_currency) && p.id===p.base_currency+'-USD');
}catch(e){console.warn(e.message);}
let cursor=0, failures=0;
async function worker(){
  while(cursor<products.length && failures<12){
    const p=products[cursor++];
    await wait(550);
    try{
      const rows=await get('/'+p.id+'/candles?granularity=86400');
      const bars=rows.filter(r=>r[0]*1000<today).reverse()
        .map(([t,l,h,o,c,v])=>[t/86400,c,o,h,l,t/86400,v]);
      if(bars.length<2 || bars.at(-1)[0]*DAY!==today-DAY) continue;
      const prices=readBars(bars);
      const result=study(prices,true);
      if(p.base_currency==='BTC') btc=prices;
      run.coin(prices,result);
      if(result) crypto[p.base_currency]=result;
      failures=0;
    }catch(e){failures++;console.warn(p.id,e.message);}
  }
}
await Promise.all(Array.from({length:4},worker));
console.log(Object.keys(crypto).length,'crypto studies from',products.length,'USD pairs');
const leaderboard=run.finish(btc);
console.log('Monthly baskets',leaderboard.entries.slice(0,2).map(r=>r.all.active));
if(!leaderboard.entries.slice(0,2).every(r=>r.all.active>0)) throw Error('Missing factor results');
await writeFile(root+'/s/_strategies.json',JSON.stringify({version:1,leaderboard,labels:rules.map(r=>r[0]),stocks,crypto}));
