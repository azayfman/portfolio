// Browser fixtures only. No brokerage, private key or external request.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mobileFixture} from './mobile-fixture.mjs';
const browsers=createRequire(import.meta.url)('playwright');
const browser=await browsers[process.env.ENGINE||'chromium'].launch();
try{
  for(const [width,theme] of [[320,'light'],[390,'dark']]){
    const {page,errors,fits}=await mobileFixture(browser,width,theme);
    let reads=0;
    await page.route('https://api.exchange.coinbase.com/products/*/book?level=2',route=>{
      reads++;
      const headers={'Access-Control-Allow-Origin':'*'};
      if(reads===2) return route.fulfill({status:429,headers});
      return route.fulfill({headers,json:{time:new Date(Date.now()-(reads===1?60000:0)).toISOString(),
        bids:[['70001.12','.00212'],['70000','.000002']],asks:[[70002,1],[70003,4]]}});
    });
    if(!await page.locator('link[href*="practice-market.css"]').count()) await page.addStyleTag({url:'./css/practice-market.css'});
    await page.evaluate(async()=>{
      const {marketTools}=await import('./js/practice-market.js');
      const {store}=await import('./js/core.js');
      const now=Date.now(),minute=Math.floor(now/60000)*60000;
      const run={id:'stock:AAPL',book:{positions:{'crypto:ETH':{}},sounds:true}};
      const q={'stock:AAPL':{price:100,at:now},'crypto:BTC':{price:70000,at:now},'crypto:ETH':{price:3000,at:now}};
      window.scanIds=[];window.pings=0;window.run=run;window.q=q;
      const state={replay:false};window.session=state;
      const ctx={run:()=>run,replay:()=>state.replay,scan:ids=>{window.scanIds=ids;},
        series:id=>[[minute-5*60000,5,1,1,1,1,1e9],[minute,5,id==='stock:AAPL'?200:q[id]?.price,0,0,minute,id==='crypto:BTC'?20:1]],
        ping:()=>{window.pings++;},status:()=>'',block:id=>q[id]?'':'Waiting for a price',quote:id=>q[id]};
      const n={s:'Reuters',k:'news',tags:['AAPL'],u:'https://example.com',at:now-100,t:'AAPL market activity'};
      const data=store.news={made:now,items:[n],own:{}};
      const tools=window.tools=marketTools(ctx,id=>{window.chosen=id;});
      const parent=document.createElement('section');parent.className='practice';
      parent.append(tools.node);document.getElementById('view').replaceChildren(parent);
      tools.update();
      window.addNews=()=>{
        store.news={...data,items:[{...n,at:now,t:'AAPL rumored buyout <script>'},n]};
        tools.update();
      };
    });
    const root=page.locator('.pm-tools'),list=root.locator('.pm-list');
    assert.equal(await page.evaluate(()=>window.pings),0);
    await page.evaluate(()=>{window.addNews();window.addNews();});
    assert.equal(await page.evaluate(()=>window.pings),1);
    assert.match(await root.innerText(),/Unverified rumor/);
    assert.equal(await root.locator('script').count(),0);
    await root.getByText('Market movers').click();
    await list.locator('button').first().waitFor();
    assert.equal(await page.evaluate(()=>window.scanIds.length),16);
    assert.match(await list.locator('button').first().innerText(),/AAPL/);
    await root.getByLabel('Sort scanner').selectOption('volume');
    assert.match(await list.locator('button').first().innerText(),/BTC/);
    await list.locator('button').first().click();
    assert.equal(await page.evaluate(()=>window.chosen),'crypto:BTC');
    await root.getByLabel('Scanner list').selectOption('held');
    assert.deepEqual(await page.evaluate(()=>window.scanIds),['crypto:ETH']);
    await root.getByText('Market movers').click();
    await page.waitForFunction(()=>!window.scanIds.length);
    await root.getByText('Top of book · AAPL').click();
    await root.getByText('No bid or ask in this feed.').waitFor();
    assert.equal(reads,0);
    await page.evaluate(()=>{window.q['stock:AAPL']={bid:99,ask:101};window.tools.update();});
    assert.match(await root.innerText(),/99\.00/);
    await page.evaluate(()=>{window.run.id='crypto:BTC';window.tools.update();});
    await root.getByText(/Stale · Snapshot/).waitFor();
    assert.match(await root.innerText(),/70,001\.12/);
    await root.getByText('Refresh',{exact:true}).click();
    await root.getByText(/Coinbase rate limit/).waitFor();
    await root.getByText('Refresh',{exact:true}).click();
    await root.getByText(/^Snapshot \d+s ago$/).waitFor();
    await fits(root);
    await page.evaluate(()=>{window.session.replay=true;window.tools.update();});
    assert.equal(await root.isVisible(),false);
    assert.doesNotMatch(await root.textContent(),/rumored buyout|70,001|BTC|AAPL/);
    await page.evaluate(()=>window.tools.destroy());
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('Market tools passed at '+width+'px in '+theme+' mode.');
  }
}finally{await browser.close();}
