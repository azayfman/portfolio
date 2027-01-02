import assert from 'node:assert/strict';
import {mobileFixture} from './mobile-fixture.mjs';

// Use the same local-only portfolio and replay data as the touch checks.
export async function checkDesktop(browser){
  const {page,view,sheet,click,errors}=await mobileFixture(browser,1440,'light','2026-11-09T14:30:00Z',{desktop:true});
  const frame=()=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
  const size=async(width,height=768)=>{
    await page.setViewportSize({width,height});
    await frame();
  };
  const fits=async()=>{
    const overflow=await page.evaluate(()=>{
      const nodes=document.querySelectorAll('#tabs,#tabs>div,.workspace,#bar,#view,#pulse,#sheet[open],.symbol-details,.pt-overview,.pt-desk,.pt-side,.bot-reports');
      return [...nodes].filter(n=>n.clientWidth&&n.scrollWidth>n.clientWidth+1).map(n=>n.id||n.className||n.tagName);
    });
    assert.deepEqual(overflow,[],'desktop overflow at '+page.viewportSize().width);
  };
  const tab=async name=>{
    await page.locator('#tabs [data-tab='+name+']').click();
    await page.locator('#view[data-screen='+name+']').waitFor();
    await frame();await fits();
  };
  const close=async()=>{await page.keyboard.press('Escape');await sheet.waitFor({state:'hidden'});};
  const finder=page.locator('#find-symbol');
  try{
    await page.evaluate(()=>{window.WebSocket=class {close(){} send(){}};});
    await page.evaluate(()=>document.fonts.ready);
    for(const width of [800,939,940,999,1000,1024,1080,1280,1440,1920]){
      await size(width);
      assert.equal((await page.locator('#tabs').boundingBox()).y,0);
      assert.equal(await finder.isVisible(),true);
      assert.equal(await page.locator('#pulse').isVisible(),width>=1000);
      const bounds=await page.locator('#tabs button').evaluateAll(nodes=>nodes.map(node=>{
        const {left,right}=node.getBoundingClientRect();
        return [left,right,node.scrollWidth-node.clientWidth];
      }));
      assert.ok(bounds.every(([l,r,o],i)=>l>=0&&r<=width&&o<2&&(!i||l>=bounds[i-1][1]-1)),width+' navigation '+JSON.stringify(bounds));
      await fits();
    }
    assert.ok((await view.locator('.plot').first().boundingBox()).width>700);
    await click('Hide amounts',view);
    assert.match(await view.locator('.position-extra').first().innerText(),/••••/);
    await click('Show percentages',view);await click('Show amounts',view);
    await page.keyboard.press('/');
    const input=sheet.getByRole('searchbox');
    await input.waitFor();
    await input.fill('aapl');
    await input.press('Enter');
    const title=page.locator('#sheet-title');
    await sheet.locator('.symbol-overview').waitFor();
    assert.equal(await title.innerText(),'AAPL');
    await page.keyboard.press('ArrowRight');
    assert.equal(await title.innerText(),'MSFT');
    await page.keyboard.press('ArrowLeft');
    assert.equal(await title.innerText(),'AAPL');
    await size(1024);
    const left=await sheet.locator('.symbol-overview').boundingBox(),right=await sheet.locator('.symbol-details').boundingBox();
    assert.ok(left.x+left.width<right.x);
    await fits();
    await click('Tax hub');
    const rate=sheet.getByLabel('Short-term (%)');
    await rate.fill('32');
    await size(790);
    assert.equal(await rate.inputValue(),'32');
    assert.equal(await finder.isVisible(),false);
    await size(1366);
    assert.equal(await rate.inputValue(),'32');
    await close();
    await tab('watchlist');
    assert.equal(await view.locator('.quote .quote-change').first().innerText(),'+$2.00');
    assert.equal(await view.locator('.quote .quote-change').last().innerText(),'–');
    await finder.click();
    await input.fill('spy');await input.press('ArrowDown');await page.keyboard.press('Enter');
    await sheet.locator('.symbol-overview').waitFor();
    assert.equal(await title.innerText(),'SPY');
    await close();
    await page.emulateMedia({colorScheme:'dark'});
    for(const screen of ['news','outlook','screener','settings','trade']) await tab(screen);
    await view.locator('.pt-side').waitFor();
    await fits();
    await click('Replay',page.locator('#bar'));
    await click('Start replay');
    await click('+5m',view);
    const canvas=view.locator('.practice-chart canvas');
    await view.locator('canvas[aria-valuemax="35"]').waitFor();
    await canvas.scrollIntoViewIfNeeded();
    const wheel=async event=>{
      const result=await canvas.evaluate((node,params)=>{
        const {x,y,width,height}=node.getBoundingClientRect();
        return node.dispatchEvent(new WheelEvent('wheel',{bubbles:true,cancelable:true,clientX:x+width*.4,clientY:y+height*.4,...params}));
      },event);
      await frame();return result;
    };
    assert.equal(await wheel({deltaY:80}),true,'normal wheel still scrolls the page');
    assert.equal(await wheel({ctrlKey:true,deltaY:-80}),false);
    const pan=view.getByLabel('Pan price chart');
    await pan.waitFor();
    const start=Number(await pan.inputValue());
    assert.equal(await wheel({deltaX:-100}),false);
    assert.ok(Number(await pan.inputValue())<start);
    await canvas.click({button:'right',position:{x:90,y:86}});
    await sheet.locator('.pt-chart-order').waitFor();
    assert.match(await sheet.locator('.pt-price').innerText(),/\$/);
    await click('Buy limit');
    await sheet.locator('.pt-ticket').waitFor();
    await close();
    await size(1024);
    await click('Artificial',page.locator('#bar'));
    const bot=view.locator('.bot-view');
    await click('Pause',bot);
    assert.ok(await bot.locator('.bot-log').isVisible());
    assert.ok((await bot.locator('.bot-reports').boundingBox()).x>(await bot.locator('.bot-plot').boundingBox()).x);
    await bot.getByText('Performance',{exact:true}).click();
    await fits();
    await size(820);await fits();
    await size(1440,900);await fits();
    assert.deepEqual(errors,[]);
  }finally{await page.close();}
}
