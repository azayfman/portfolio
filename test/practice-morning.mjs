// Check the morning handoff on a live Trade screen without contacting a feed.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mobileFixture} from './mobile-fixture.mjs';

const browsers=createRequire(import.meta.url)('playwright');
const browser=await browsers[process.env.ENGINE||'chromium'].launch();
const stock=(symbol,i=0)=>({symbol,volume:1500000-i*32000,average:12000000,atr:3.88+i*.1,samples:8,total:2400000});
const make=(iso,picks)=>({version:1,at:Date.parse(iso),active:2105,days:9,compared:332,missing:1,
  picks,pending:[{...stock('NEW'),samples:2,total:1000000}]});
const old=make('2026-03-06T13:56:24Z',[stock('OLD')]);
const symbols=['AMD','SOFI','MSFT','NVDA','TSLA','META','NFLX','COIN','AAPL','PLTR','TSM','INTC','AVGO','GOOG','DIS','JPM','UBER'];
const fresh=make('2026-03-09T12:56:01Z',symbols.map(stock));
Object.assign(fresh,{version:2,days:20,nativeDays:9,backfilled:15});
Object.assign(fresh.picks[0],{rvolSource:'Robinhood',rvolVolume:1800000,samples:20,total:6000000});
const none=make('2026-03-10T12:56:02Z',[]);
try{
  for(const [width,theme] of [[320,'light'],[390,'dark']]){
    const {page,view,sheet,errors,click,fits}=await mobileFixture(browser,width,theme,'2026-03-09T12:59:30Z');
    let data={report:null,previous:null,baseline:{days:20,from:Date.UTC(2026,1,6),through:Date.UTC(2026,2,6),
      symbols:4750,ready:3510,full:579}};
    await page.route('**/premarket/latest.json?minute=*',r=>data?r.fulfill({json:data}):r.abort());
    await page.addInitScript(()=>{window.WebSocket=class{close(){} send(){}};});
    await page.goto('http://localhost/portfolio/?test=morning#premarket');
    const panel=view.locator('.am-report');
    await panel.getByText('20 sessions loaded').waitFor();
    assert.match(await panel.innerText(),/3,510 stocks with RVOL history/);
    assert.match(await panel.innerText(),/Feb 6 – Mar 6 · 579 with all 20/);
    await fits(panel);
    data={report:fresh,previous:old};
    await click('Refresh',panel);
    await panel.getByText(/Mar 6 · 1 match/).waitFor();
    assert.equal(await panel.getAttribute('open')!==null,true);
    assert.match(await panel.innerText(),/OLD/);
    assert.doesNotMatch(await panel.innerText(),/AMD/);
    await view.locator('.pt-symbol').click();
    const group=sheet.locator('.am-group');
    await group.getByText('OLD').waitFor();
    await page.clock.setFixedTime(new Date('2026-03-09T13:00:00Z'));
    await group.getByText('AMD').waitFor();
    assert.equal(await group.getByText('OLD').count(),0);
    assert.equal(await group.locator('button').count(),17);
    assert.equal(await group.getByText('NEW').count(),0);
    await fits(sheet);
    await click('Close');
    await panel.getByText(/Mar 9 · 17 matches/).waitFor();
    const first=panel.getByRole('button',{name:/^AMD · /});
    assert.match(await first.innerText(),/6.00×/);
    assert.match(await first.innerText(),/20 prior/);
    assert.match(await first.innerText(),/8:30 ET/);
    assert.match(await panel.getByRole('button',{name:/^SOFI · /}).innerText(),/8:56 ET/);
    await fits(panel);
    await fits(view);
    if(process.env.SHOTS){
      await page.setViewportSize({width,height:1080});
      await panel.screenshot({path:process.env.SHOTS+'/premarket-'+width+'.png'});
      await page.setViewportSize({width,height:740});
    }
    await view.getByText('Market movers',{exact:true}).click();
    await view.getByLabel('Scanner list').selectOption('am');
    await view.getByText(/Showing 16 of 17/).waitFor();
    await click('Next',view.locator('.pm-tools'));
    await view.locator('.pm-list').getByText('UBER',{exact:false}).waitFor();
    await panel.getByRole('button',{name:/^AMD · /}).click();
    await view.locator('.pt-symbol').getByText(/AMD/).waitFor();
    await panel.locator(':scope > summary').click();
    data=null;
    await page.clock.setFixedTime(new Date('2026-03-10T13:00:00Z'));
    await panel.getByText(/Refresh failed/).waitFor();
    assert.match(await panel.innerText(),/Prior group shown/);
    assert.match(await panel.innerText(),/AMD/);
    data={report:none,previous:fresh};
    await click('Refresh',panel);
    await panel.getByText(/Mar 10 · 0 matches/).waitFor();
    assert.doesNotMatch(await panel.innerText(),/AMD/);
    assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage['pf:premarket']).picks),[]);
    await view.locator('.pt-symbol').click();
    await group.getByText('No confirmed matches.').waitFor();
    assert.equal(await group.locator('button').count(),0);
    assert.deepEqual(await page.evaluate(()=>JSON.parse(localStorage['pf:state']).items.map(i=>i.symbol)),['AAPL','MSFT','QQQ','SPY']);
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('Premarket handoff passed at '+width+'px.');
  }
}finally{await browser.close();}
