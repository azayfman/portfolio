// Test the actual Trade UI against controlled US prints without any credentials.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mobileFixture} from './mobile-fixture.mjs';
const engine=process.env.ENGINE||'chromium';
const browser=await createRequire(import.meta.url)('playwright')[engine].launch();
try{
  const {page,view,sheet,click,fits,errors}=await mobileFixture(browser,390,'dark','2026-12-01T13:00:00Z');
  await page.evaluate(async()=>{
    const {store}=await import('./js/core.js');
    store.state.key='fixture';
    window.WebSocket=class {
      constructor(){this.readyState=1;queueMicrotask(()=>this.onopen());}
      send(packet){
        const {type,symbol}=JSON.parse(packet);
        if(type==='subscribe'&&symbol==='SPY') window.usStream=this;
      }
      close(){this.readyState=3;if(window.usStream===this) window.usStream=null;}
    };
    window.printSpy=(price,age=0)=>usStream.onmessage({data:JSON.stringify({
      type:'trade',data:[{p:price,s:'SPY',v:50,t:Date.now()-age}]
    })});
  });
  const header=page.locator('#bar'),close=()=>sheet.waitFor({state:'hidden'});
  // The session clock jump may reconnect the socket. Check and deliver in
  // the same browser task so a disconnect cannot land between them.
  const quote=price=>page.waitForFunction(p=>{
    if(window.usStream?.readyState!==1) return false;
    printSpy(p);
    return true;
  },price);
  const book=()=>page.evaluate(()=>JSON.parse(localStorage['pf:practice']).live.book);
  await page.locator('[data-tab=trade]').click();
  await view.locator('.pt-symbol').click();
  await sheet.getByRole('button',{name:'SPY',exact:true}).first().click();await close();
  await quote(100);
  await view.getByRole('button',{name:'Buy',exact:true,disabled:true}).waitFor();
  await click('Settings',header);
  await sheet.getByText('Account rules',{exact:true}).click();
  await sheet.getByLabel('Extended hours').check();
  await sheet.getByLabel('Whole US shares').check();
  await sheet.getByText('One-tap trading',{exact:true}).click();
  await sheet.getByLabel('Enable one-tap trading').check();
  await sheet.getByLabel('Buy amount ($)').fill('250');
  await sheet.getByText('Ticket & shortcuts',{exact:true}).click();
  await sheet.getByLabel('Compact market ticket').check();
  await fits(sheet);
  await click('Apply settings');await close();
  await quote(100);
  await view.locator('.pt-source').filter({hasText:'Premarket'}).waitFor();
  await click('Buy',view);
  assert.equal(await sheet.getByLabel('Order type').inputValue(),'Limit');
  await sheet.getByLabel('Order type').selectOption('Market');
  await sheet.getByRole('button',{name:'Place buy order',disabled:true}).waitFor();
  await sheet.getByLabel('Order type').selectOption('Limit');
  await sheet.getByLabel('Limit price ($)').fill('101');
  await sheet.getByLabel('Amount',{exact:true}).fill('1.2');
  await sheet.getByText(/Only whole shares/).waitFor();
  await sheet.getByLabel('Amount',{exact:true}).fill('2');
  await click('Stop loss');
  await sheet.getByLabel('Stop-loss ($)').fill('98');
  await click('Place buy limit');await close();
  assert.equal((await book()).positions['stock:SPY'].qty,2);
  await quote(96);
  assert.equal((await book()).fills.length,1);
  await page.clock.setFixedTime(new Date('2026-12-01T14:30:01Z'));
  await quote(97);
  assert.equal((await book()).fills.at(-1).reason,'Stop-loss');
  // Extended hours still used the limit ticket. During regular trading a
  // fresh click buys whole shares directly, with a full ticket alongside.
  await view.getByRole('button',{name:'Buy $250',exact:true}).waitFor();
  await click('Buy ticket',view);
  await sheet.getByText('Market order · Shares').waitFor();
  await sheet.getByLabel('Amount',{exact:true}).fill('1');
  await page.evaluate(()=>{
    printSpy(102);
    document.querySelector('.pt-submit button').click();
  });
  await sheet.getByText(/Price moved/).waitFor();
  assert.equal((await book()).fills.length,2);
  await click('Place buy order');await close();
  assert.equal((await book()).fills.at(-1).reference,102);
  await view.getByRole('button',{name:'Sell 100%'}).click();
  assert.deepEqual((await book()).positions,{});
  assert.equal(await sheet.isVisible(),false);
  const direct=view.getByRole('button',{name:'Buy $250',exact:true});
  await direct.evaluate(btn=>{printSpy(105);btn.click();});
  await page.locator('#note').filter({hasText:'Price moved'}).waitFor();
  assert.equal((await book()).fills.length,4);
  await view.locator('.pt-price').filter({hasText:'105'}).waitFor();
  await direct.evaluate(btn=>{btn.click();btn.click();});
  const filled=await book();
  assert.equal(filled.fills.length,5);
  assert.equal(filled.positions['stock:SPY'].qty,2);
  assert.equal(await sheet.isVisible(),false);
  await fits(view);
  assert.deepEqual(errors,[]);
  console.log('US Trade session passed on '+engine);
}finally{await browser.close();}
