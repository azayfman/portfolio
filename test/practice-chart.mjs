// Run with Playwright. Exercise the chart alongside the app's touch handlers.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mobileFixture} from './mobile-fixture.mjs';
const browsers=createRequire(import.meta.url)('playwright');
const engine=process.env.ENGINE || 'chromium';
const browser=await browsers[engine].launch();
try{
  for(const [width,theme] of [[280,'light'],[390,'dark']]){
    const {page,errors,fits}=await mobileFixture(browser,width,theme);
    await page.addStyleTag({url:'./css/practice-chart.css'});
    await page.evaluate(async()=>{
      const {practiceChart}=await import('./js/practice-chart.js');
      const chart=practiceChart(),id='stock:AAPL',bars=[];
      for(let i=0;i<79;i++){
        const t=Date.parse('2025-09-03T13:30:00Z')+60000*i,px=100+i;
        bars.push([t,px,px-1,px+1,px-1,t,100]);
      }
      const fixture=document.createElement('main');
      fixture.style.cssText='padding:0 20px; min-height:1500px';
      document.body.prepend(fixture);
      fixture.append(chart.node);
      chart.update({bars,id,blind:true,position:{avg:170,qty:2,guard:{stop:166}},
        orders:[{id,kind:'Limit',target:163}],fills:[{id,side:'buy',at:bars[70][0]+59000}]});
      window.testChart=chart;
    });
    const root=page.locator('.practice-chart'),plot=root.locator('canvas');
    const frame=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    const select=async name=>{await root.getByRole('button',{name}).click();await frame();};
    const key=async name=>{await plot.press(name);await frame();};
    const index=()=>plot.getAttribute('aria-valuenow');
    await frame();
    assert.equal(await index(),'79');
    assert.doesNotMatch(await root.innerHTML(),/AAPL|2025/);
    await select(/VWAP/);
    await select(/EMA 9/);
    assert.match(await root.textContent(),/VWAP 139.00/);
    await select('Five-minute bars');
    assert.equal(await index(),'16');
    // The final five-minute bucket has only four known minutes.
    assert.match(await plot.getAttribute('aria-valuetext'),/10:45 ET, open 174.00, high 179.00, low 174.00, close 178.00, Vol 400 .*VWAP 139.00/);
    await key('Home');
    assert.equal(await index(),'1');
    await key('ArrowRight');
    assert.equal(await index(),'2');
    await key('End');
    assert.equal(await index(),'16');
    await select('Line chart');
    await select('One-minute bars');
    const pan=root.locator('input[type=range]');
    const max=Number(await pan.getAttribute('max'));
    await select('Zoom in');
    assert.ok(Number(await pan.getAttribute('max'))>max);
    await pan.press('Home');
    await frame();
    assert.ok(Number(await index())<79);
    await select('Follow latest price');
    assert.equal(await index(),'79');
    await fits(root);
    if(engine==='chromium'){
      const {x,y,width,height}=await plot.boundingBox();
      const client=await page.context().newCDPSession(page);
      const touch=(type,touchPoints)=>client.send('Input.dispatchTouchEvent',{type,touchPoints});
      await touch('touchStart',[{x:x+width*.25,y:y+40}]);
      await frame();
      const first=await index();
      await touch('touchMove',[{x:x+width*.54,y:y+height+70}]);
      await frame();
      assert.notEqual(await index(),first);
      assert.equal(await page.evaluate(()=>scrollY),0);
      await touch('touchEnd',[]);
    }
    await select('Candles');
    await select('Fit');
    assert.equal(await pan.isVisible(),false);
    await page.evaluate(()=>window.testChart.update({id:'crypto:BTC',bars:[]}));
    await frame();
    assert.match(await plot.getAttribute('aria-valuetext'),/Waiting/);
    await page.evaluate(()=>window.testChart.destroy());
    assert.deepEqual(errors,[]);
    await page.close();
  }
  console.log('Practice chart passed in '+engine);
}finally{await browser.close();}
