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
      window.selections=[];
      const chart=practiceChart({onPrice:(id,price)=>selections.push({id,price})}),id='stock:AAPL',bars=[];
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
      const quick=document.createElement('button');
      quick.textContent='Quick order';
      fixture.append(quick);
      chart.setActions(quick);
      const seconds=[0,5,10,30,35].map((sec,i)=>{
        const time=bars.at(-1)[0]+sec*1000,px=174+i;
        return [time,px,px-1,px+1,px-1,time,i+1];
      });
      window.live={bars,id,seconds,source:'Stream · 1s',position:{avg:170,qty:2,mark:178,guard:{stop:175,take:180,trail:2,best:178}},
        onProtect:g=>{window.protection=g;}};

    });
    const root=page.locator('.practice-chart'),plot=root.locator('canvas');
    const frame=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    const select=async name=>{await root.getByRole('button',{name}).click();await frame();};
    const key=async name=>{await plot.press(name);await frame();};
    const index=()=>plot.getAttribute('aria-valuenow');
    for(const selector of ['.pc-stage','.pc-candle','.pc-details','.pc-tools']){
      assert.equal(await root.locator(selector).first().evaluate(el=>getComputedStyle(el).userSelect||getComputedStyle(el).webkitUserSelect),'none',selector);
    }
    await frame();
    assert.equal(await index(),'79');
    assert.doesNotMatch(await root.innerHTML(),/AAPL|2025/);
    const toggle=root.getByRole('switch',{name:'Pattern guide'});
    const action=root.locator('.pc-verdict'),confidence=root.locator('.pc-confidence');
    await toggle.click();
    assert.equal(await action.innerText(),'Hold');
    assert.equal(await confidence.locator('strong').textContent(),'100%');
    assert.match(await confidence.innerText(),/11 of 11/);
    assert.match(await confidence.innerText(),/Small sample/);
    await root.getByRole('button',{name:'Why',exact:true}).click();
    await fits(root);
    assert.doesNotMatch(await root.innerHTML(),/AAPL|2025/);
    await root.getByRole('button',{name:'Why',exact:true}).click();
    await select(/VWAP/);
    await select(/EMA 9/);
    assert.match(await root.textContent(),/VWAP 139.00/);
    await select('Five-minute bars');
    assert.equal(await index(),'16');
    assert.equal(await action.innerText(),'Wait');
    assert.equal(await confidence.isVisible(),false);
    assert.equal(await confidence.locator('strong').textContent(),'');
    assert.match(await root.locator('.pc-reason').textContent(),/15 of 21/);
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
      // A lifted finger, a pinch and moving back to the initial point
      // must never start a late order on this gesture.
      const spot={x:x+width*.25,y:y+40};
      await touch('touchMove',[spot]);
      await page.waitForTimeout(580);
      await touch('touchEnd',[]);
      await touch('touchStart',[spot]);await touch('touchEnd',[]);
      await touch('touchStart',[{...spot,id:1},{x:x+width*.6,y:y+50,id:2}]);
      await page.waitForTimeout(580);
      await touch('touchEnd',[]);
      assert.equal(await page.evaluate(()=>selections.length),0);
    }
    await select('Candles');
    await select('Fit');
    assert.equal(await pan.isVisible(),false);
    if(engine==='chromium'){
      const rect=await plot.boundingBox();
      const client=await page.context().newCDPSession(page);
      const dispatch=(type,touchPoints)=>client.send('Input.dispatchTouchEvent',{type,touchPoints});
      const y=(10+rect.height-28-Math.floor(rect.height*.15))/2;
      const spot={x:rect.x+rect.width*.2,y:rect.y+y};
      await dispatch('touchStart',[spot]);
      await page.waitForFunction(()=>selections.length===1);
      await dispatch('touchEnd',[]);
      const chosen=await page.evaluate(()=>selections[0]);
      assert.equal(chosen.id,'stock:AAPL');
      assert.ok(Math.abs(chosen.price-139)<1,'selected price follows touch height, not the nearest candle');
      await dispatch('touchStart',[spot]);
      await dispatch('touchCancel',[]);
      await page.waitForTimeout(580);
      assert.equal(await page.evaluate(()=>selections.length),1);
    }
    await key('End');await key('Enter');
    assert.equal(await page.evaluate(()=>selections.at(-1).price),178);
    assert.equal(await root.getByRole('button',{name:'Five-second bars'}).count(),0);
    await select('Expand chart');
    assert.equal(await root.getByRole('button',{name:'Quick order'}).count(),1);
    assert.doesNotMatch(await root.innerHTML(),/AAPL|2025/);
    assert.match(await root.textContent(),/Blind replay/);
    assert.equal(await action.innerText(),'Hold');
    await page.evaluate(()=>{
      const {bars,id}=window.live;
      const falling=bars.map(([t,c])=>[t,300-c,301-c,302-c,299-c]);
      window.testChart.update({id,bars:falling,blind:true,replay:true,position:{qty:1,avg:200},orders:[],fills:[]});
    });
    await frame();
    assert.equal(await action.innerText(),'Sell');
    assert.equal(await confidence.locator('strong').innerText(),'100%');
    await fits(root);
    await page.evaluate(()=>{
      const {bars,id}=window.live;
      window.testChart.update({id,bars,blind:true,replay:true,orders:[],fills:[]});
    });
    await frame();
    assert.equal(await action.innerText(),'Buy');
    await page.evaluate(async()=>{
      const {newBook}=await import('./js/practice-engine.js');
      const {bars,id}=window.live;
      const book={...newBook(),takerFee:10};
      window.testChart.update({id,bars,book,blind:true,replay:true,orders:[],fills:[]});
    });
    await frame();
    assert.equal(await confidence.locator('strong').innerText(),'0%');
    await toggle.click();
    assert.equal(await confidence.isVisible(),false);
    assert.equal(await action.isVisible(),false);
    await page.keyboard.press('Escape');
    await frame();
    assert.equal(await root.getByRole('button',{name:'Quick order'}).count(),0);
    assert.equal(await page.getByRole('button',{name:'Quick order'}).count(),1);
    await select('Chart settings');
    await root.getByLabel('EMA bars').selectOption('12');
    await select(/SMA 20/);
    await select(/Bollinger/);
    await fits(root);
    assert.match(await plot.getAttribute('aria-valuetext'),/EMA 172.50.*SMA 168.50.*Bands 156.97–180.03/);
    await select('Chart settings');

    await page.evaluate(()=>window.testChart.update(window.live));
    await frame();
    await fits(root);
    await select('Five-second bars');
    assert.equal(await index(),'5');
    assert.match(await plot.getAttribute('aria-valuetext'),/10:48:35 ET, .*close 178.00/);
    await select('Fifteen-second bars');
    assert.equal(await index(),'2'); // skip the empty 15-30s bucket
    assert.match(await plot.getAttribute('aria-valuetext'),/10:48:30 ET, open 176.00, high 179.00, low 176.00, close 178.00, Vol 9/);
    await select('Thirty-second bars');
    assert.equal(await index(),'2');
    await select('Expand chart');
    await fits(root);
    assert.match(await root.textContent(),/AAPLStream/);
    await select('Adjust linked exits on chart');
    await fits(root);
    const stop=root.locator('.pc-stop');
    const editor=await root.getByLabel('Stop-loss ($)').evaluate(el=>{
      const style=getComputedStyle(el);
      return {size:parseFloat(style.fontSize),select:style.userSelect||style.webkitUserSelect};
    });
    assert.ok(editor.size>=16);
    assert.equal(editor.select,'text');
    if(engine==='chromium'){
      const {x,y,width,height}=await stop.boundingBox();
      const client=await page.context().newCDPSession(page);
      const touch=(type,touchPoints)=>client.send('Input.dispatchTouchEvent',{type,touchPoints});
      const center={x:x+width/2,y:y+height/2};
      await touch('touchStart',[center]);
      await touch('touchMove',[{...center,y:center.y+25}]);
      await touch('touchEnd',[]);
    }else await stop.press('ArrowDown');
    await frame();
    const value=Number(await root.getByLabel('Stop-loss ($)').inputValue());
    assert.ok(value<175 && value>0);
    assert.equal(await page.evaluate(()=>window.protection),undefined);
    await select('Apply exits');
    assert.deepEqual(await page.evaluate(()=>window.protection),{stop:value,take:180,trail:2});
    // A delayed stream update must never reveal a symbol or future bars in replay.
    await page.evaluate(()=>window.testChart.update({...window.live,blind:true,replay:true}));
    await frame();
    assert.equal(await root.getByRole('button',{name:'Five-second bars'}).count(),0);
    assert.doesNotMatch(await root.innerHTML(),/AAPL|2025/);
    await page.evaluate(()=>window.testChart.update({...window.live,seconds:[],position:{avg:180,mark:178,qty:-2}}));
    await frame();
    assert.equal(await index(),'79');
    await select('Adjust linked exits on chart');
    const apply=root.getByRole('button',{name:'Apply exits'});
    await root.getByLabel('Take-profit ($)').fill('190');
    await frame();
    assert.ok(await apply.isDisabled());
    await root.getByLabel('Take-profit ($)').fill('165');
    await frame();
    assert.ok(await apply.isEnabled());
    await page.evaluate(()=>window.testChart.update({...window.live,position:null}));
    await frame();
    assert.equal(await apply.isVisible(),false);
    await select('Exit fullscreen');
    await page.evaluate(()=>window.testChart.update({id:'crypto:BTC',bars:[]}));
    await frame();
    assert.match(await plot.getAttribute('aria-valuetext'),/Waiting/);
    await select('Expand chart');
    await page.evaluate(()=>window.testChart.destroy());
    assert.equal(await page.locator('#view').evaluate(node=>node.inert),false);
    assert.deepEqual(errors,[]);
    await page.close();
  }
  console.log('Practice chart passed in '+engine);
}finally{await browser.close();}
