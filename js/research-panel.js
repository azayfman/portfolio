import {el,button,link,store} from './core.js';
import {percent,price,when} from './math.js';
import {actionFacts} from './corporate.js';
import {insiderTrades,analystData} from './providers.js';
import {researchLog} from './research.js';

const DAY=86400000;
const fact=(name,value)=>el('div',{},el('dt',{},name),el('dd',{},value));

export function research(symbol) {
  function panel(kind,label) {
    const output=el('div',{'aria-live':'polite'});
    const load=button(label,async()=>{
      const key=store.state.key;
      load.disabled=true;
      output.textContent='Checking Finnhub…';
      try {
        const data=kind==='insiders' ? await insiderTrades(symbol,key) : await analystData(symbol,key,kind);
        if (!output.isConnected || key!==store.state.key) return;
        const ratings=kind==='ratingHistory', r=ratings ? data[0] : data;
        if (kind==='insiders') return output.replaceChildren(
          el('p',{class:'fine'},r.length?'Latest reported purchases and sales with prices. Includes private transactions and planned sales. Check filings for amendments and context.':'No qualifying purchases or sales in the response.'),
          ...r.map(t=>el('div',{class:'part'},el('b',{},t.name),
            el('p',{},t.transactionDate+' · '+(t.change>0?'Bought ':'Sold ')+Math.abs(t.change).toLocaleString('en-US')+' at '+price(t.transactionPrice)),
            el('p',{class:'fine'},'Filed '+t.filingDate+' · Code '+t.transactionCode))));
        output.replaceChildren(el('p',{class:'fine'},ratings?'Rating period · '+r.period:'Updated · '+r.lastUpdated.slice(0,10)),
          el('dl',{class:'facts'},ratings?
            [fact('Strong buy',String(r.strongBuy)),fact('Buy',String(r.buy)),fact('Hold',String(r.hold)),fact('Sell',String(r.sell)),fact('Strong sell',String(r.strongSell))]:
            [fact('Low',price(r.targetLow)),fact('Median',price(r.targetMedian)),fact('Mean',price(r.targetMean)),fact('High',price(r.targetHigh))]));
        if (ratings && data.length>1) output.append(el('details',{},el('summary',{},'Consensus history'),
          el('p',{class:'fine'},'Strong and regular ratings are combined. The analysts contributing can change each month.'),
          data.map(row=>el('p',{},row.period+' · '+(row.buy+row.strongBuy)+' buy · '+row.hold+' hold · '+(row.sell+row.strongSell)+' sell'))));
        if (!ratings) {
          const q=store.quotes['stock:'+symbol];
          const updated=Date.parse(r.lastUpdated.slice(0,10));
          const split=actionFacts(store.find('stock:'+symbol),store.facts['stock:'+symbol])?.splits?.some(([day])=>day>=updated);
          if (split || Date.now()-updated>90*DAY) output.append(el('p',{class:'notice'},'Target may predate a split or be more than 90 days old. Check the report date.'));
          else if (q?.price && q.at>=updated) output.append(el('p',{},'Median target vs '+price(q.price)+' on '+when(q.at)+' · '+percent(r.targetMedian/q.price-1,1)));
        }
      } catch(e) {
        output.textContent=({denied:'This data needs a different Finnhub plan.',limit:'Request limit reached. Try later.',
          key:'Check your Finnhub key.',network:'Connection failed. Try again.'})[e.kind]??'No verified data for this symbol.';
      } finally {load.disabled=false;}
    });
    return [load,output];
  }
  const base='https://www.nasdaq.com/market-activity/stocks/'+encodeURIComponent(symbol.toLowerCase())+'/';
  return el('details',{class:'part'},el('summary',{},'Analysts, options & ownership'),
    el('div',{class:'inside stack'},el('p',{class:'fine'},'Finnhub consensus for US listings. Ratings and targets can lag major events and splits. They reflect analyst opinions.'),
      store.state.key?[panel('ratingHistory','Load ratings'),panel('targets','Load analyst targets'),panel('insiders','Load insider trades')]:
      el('p',{class:'fine'},'Add a Finnhub key in Settings to check ratings, targets and insider trades. Availability depends on your plan.'),
      el('h3',{},'Research on Nasdaq'),
      el('p',{class:'fine'},'Opens an external page for '+symbol+'. Coverage varies for ETFs and share classes. Check the ticker and reporting date.'),
      link(base+'option-chain','Option chain'),link(base+'short-interest','Short interest'),
      link(base+'institutional-holdings','Institutional holdings'),researchLog(store,symbol)));
}
