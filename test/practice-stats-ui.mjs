// Run with Playwright. All prices, notes and account data stay in the fixture.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mobileFixture} from './mobile-fixture.mjs';
const browsers=createRequire(import.meta.url)('playwright');
const browser=await browsers[process.env.ENGINE || 'chromium'].launch();
try{
  for(const [width,theme] of [[320,'light'],[390,'dark']]){
    const {page,sheet,click,fits,errors}=await mobileFixture(browser,width,theme);
    if(!await page.locator('link[href*="practice-stats.css"]').count()) await page.addStyleTag({url:"./css/practice-stats.css"});
    await page.evaluate(async()=>{
      const {practiceStats,equityWidget}=await import('./js/practice-stats.js');
      const {order,newBook}=await import('./js/practice-engine.js');
      const {openSheet}=await import('./js/sheet.js');
      const id='stock:AAPL',t=Date.parse('2025-09-03T14:05:00Z'),bars=[],book=newBook();
      for(let i=0;i<34;i++){
        const at=t+i*60000,side=i%2?'sell':'buy',price=100+(i%4===1?4:i%4===3?-2:0);
        order(book,{id,side,qty:2,kind:'Market',tag:i%4===0?'Rumor':'News',
          note:i===33?'AAPL <img>'+('longNote_'.repeat(20)):'my note'},{id,price,at},at);
        bars.push([at,price,price,price,price,at,2]);
      }
      const mini=equityWidget();
      mini.update(book);mini.update(book);
      if(mini.node.querySelectorAll('svg').length!==1) throw Error('Incorrect widget count');
      mini.destroy();
      book.daily.unshift([Date.UTC(2025,7,31),book.initial,book.initial]);
      window.book=book;
      const edit=fn=>fn({mode:'replay'},{book});
      window.showPractice=blind=>openSheet('Results',practiceStats({book,mode:'replay',id,bars,blind,benchmark:0.015,edit}));
      window.showPractice(true);
    });
    const report=sheet.locator('.ps-panel');
    assert.match(await report.innerText(),/52.9%/);
    for(const name of ['Journal','Exit review','Results']){
      await click(name);
      assert.doesNotMatch(await report.textContent(),/2025|AAPL|CSV|my note/);
      await fits(sheet);
    }
    await page.evaluate(()=>window.showPractice(false));
    const scrub=report.getByRole('slider',{name:'Inspect equity'});
    await scrub.press('Home');
    assert.match(await scrub.getAttribute('aria-valuetext'),/10:05:00/);
    const open=async text=>report.locator('summary').filter({hasText:text}).first().click();
    await open('Daily P&L');
    assert.match(await report.innerText(),/September 2025/);
    await click('Previous active month');
    assert.match(await report.innerText(),/August 2025/);
    await click('Next active month');
    assert.equal(await report.locator('.ps-day[aria-pressed=true]').count(),1);
    await open('Positions & excursions');
    assert.match(await report.innerText(),/Best open P&L/);
    await open('Leverage comparison');
    assert.match(await report.innerText(),/Worst trade/);
    await fits(sheet);
    await click('Journal');
    assert.equal(await report.locator('.ps-fill').count(),30);
    await click('Show more fills');
    assert.equal(await report.locator('.ps-fill').count(),34);
    await report.locator('select').selectOption('News');
    assert.equal(await report.locator('.ps-fill').count(),16);
    await report.locator('select').selectOption('Exits');
    assert.equal(await report.locator('.ps-fill').count(),17);
    await report.locator('.ps-fill summary').first().click();
    assert.match(await report.innerText(),/AAPL <img>/);
    await fits(sheet);
    await click('Edit journal');
    await report.getByLabel('Emotion').selectOption('Calm');
    await report.getByLabel('Trade notes').fill('Edited entry');
    await report.getByLabel('Reflection').fill('Review setup on Friday');
    await fits(sheet);
    await click('Save journal');
    assert.deepEqual(await page.evaluate(()=>{
      const {note,emotion,reflection}=window.book.fills.at(-1);
      return {note,emotion,reflection};
    }),{note:'Edited entry',emotion:'Calm',reflection:'Review setup on Friday'});
    assert.match(await report.innerText(),/Journal saved/);
    await click('Edit journal');
    await page.evaluate(()=>window.book.fills.at(-1).note='Changed');
    await click('Save journal');
    assert.match(await report.innerText(),/Trade changed/);
    assert.equal(await page.evaluate(()=>window.book.fills.at(-1).note),'Changed');
    await click('Cancel');
    const downloaded=page.waitForEvent('download');
    await click('Download all fills as CSV');
    assert.equal((await downloaded).suggestedFilename(),'trades-replay-fills.csv');
    await click('Exit review');
    assert.equal(await report.locator('.ps-review').count(),16);
    await fits(sheet);
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('Practice reports passed at '+width+'px in '+theme+' mode.');
  }
}finally{
  await browser.close();
}
