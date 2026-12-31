// Narrow touch layout and private-account regressions. No external network.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
const browsers = createRequire(import.meta.url)('playwright');
const engine = process.env.ENGINE || 'chromium';
const browser = await browsers[engine].launch();
try {
  const page = await browser.newPage({viewport:{width:320,height:740},isMobile:true,hasTouch:true,
    reducedMotion:'reduce',serviceWorkers:'block'});
  const errors = [];
  page.on('pageerror', e=>errors.push(e.message));
  page.setDefaultTimeout(9000);
  const root = new URL('../',import.meta.url);
  await page.route('**/*',async route=>{
    const url = new URL(route.request().url());
    const path = url.pathname.slice('/portfolio/'.length) || 'index.html';
    const contentType = {html:'text/html',js:'text/javascript',css:'text/css',woff2:'font/woff2',png:'image/png'}[path.split('.').pop()];
    if (url.host !== 'localhost' || !contentType || !url.pathname.startsWith('/portfolio/')) return route.abort();
    try { await route.fulfill({contentType,body:await readFile(new URL(path,root))}); }
    catch { await route.abort(); }
  });
  await page.addInitScript(()=>{
    window.pulses = [];
    const localFiles=[];
    window.showDirectoryPicker=async()=>({
      name:'test',values:()=>localFiles.values(),
      async getFileHandle(name){
        let content;
        const file={name,kind:'file',getFile:async()=>new Blob(content?[content]:[]),
          createWritable:async()=>({write:async bytes=>{content=bytes;},close:async()=>{}})};
        localFiles.push(file);
        return file;
      }
    });
    let reads=0;
    window.showOpenFilePicker=async()=>[{getFile:async()=>new File([
      'date,symbol,asset,quantity,basis_usd\n'+new Date().toISOString().slice(0,10)+',AAPL,stock,'+(reads++?5:6)+','
    ],'export.csv')}];
    Object.defineProperty(navigator,'vibrate',{value:ms=>window.pulses.push(ms)});
    const day = 86400000, end = Math.floor(Date.now()/day)*day;
    const symbols = ['AAPL','MSFT','QQQ','SPY'];
    const trades = [{k:'buy',n:8,p:95,d:end-150*day},{k:'sell',n:2,p:110,d:end-70*day}];
    localStorage['pf:state'] = JSON.stringify({v:3,tab:'portfolio',range:'1Y',cover:true,hideUnits:true,haptics:true,
      items:symbols.map((symbol,i)=>({symbol,type:'stock',trades:i?[]:trades}))});
    localStorage['pf:quotes'] = JSON.stringify({'stock:AAPL':{price:100,prev:98,at:Date.now(),fetchedAt:Date.now()}});
    localStorage['pf:history'] = JSON.stringify(Object.fromEntries(symbols.map((symbol,i)=>['stock:'+symbol,{
      points:Array.from({length:250},(_,j)=>[end-(250-j)*day,100+Math.sin(j/(3+i))*5]),fetchedAt:Date.now()}])));
    localStorage['pf:facts'] = JSON.stringify({'stock:AAPL':{ownership:[['4',end/day-5,320193,'0001140361-26-049485']],reports:[end-5*day],dividends:[[end-25*day,1]]}});
  });
  await page.goto('http://localhost/portfolio/');
  const sheet = page.locator('#sheet'), view = page.locator('#view');
  const click = (name,root=sheet)=>root.getByRole('button',{name,exact:true}).click();
  const fits = async root=>assert.ok(await root.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'horizontal overflow');
  assert.equal(await page.locator('#tabs [aria-current=page]').getAttribute('data-tab'),'portfolio');
  const gain=view.getByRole('button',{name:'Gain history',exact:true});
  await gain.press('Enter');
  assert.ok(await gain.evaluate(b=>document.activeElement===b));
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage['pf:state']).chartMode),'gain');
  await click('Current mix',view);
  await click('Treemap',view);
  await view.locator('.allocation-map').waitFor();
  await fits(view);
  await click('Hide amounts',view);
  assert.equal(await view.locator('.allocation-map').count(),0);
  await click('Show percentages',view);
  assert.doesNotMatch(await view.locator('.position').innerText(),/6 shares/);
  await view.locator('.position').click();
  await sheet.getByRole('heading',{name:'Your position',exact:true}).waitFor();
  assert.doesNotMatch(await sheet.innerText(),/6 shares/);
  if (await sheet.getByText('Custom logo').count()) {
    await sheet.getByText('Custom logo').click();
    await sheet.locator('input[accept="image/png,image/jpeg"]').setInputFiles({
      name:'logo.png',mimeType:'image/png',buffer:await readFile(new URL('icons/icon-192.png',root))});
    await sheet.getByText('Logo saved.').waitFor();
    assert.equal(await view.locator('.position .symbol-logo').count(),1);
    await click('Remove logo');
    assert.equal(await view.locator('.position .symbol-logo').count(),0);
  }
  const research=sheet.getByText('Analysts, options & ownership',{exact:true});
  await research.click();
  const volumeForm=sheet.getByText('Options volume history',{exact:true}).locator('..');
  await sheet.getByText('Options volume history',{exact:true}).click();
  await volumeForm.getByLabel('Report date').fill('2025-01-02');
  await volumeForm.getByLabel('Total contracts traded today').fill('200');
  await volumeForm.getByLabel('Average daily contracts over prior 20 sessions').fill('90');
  await click('Save observation',volumeForm);
  await sheet.getByText(/Unusual options volume/).waitFor();
  await fits(sheet);
  await research.click();
  const plot = sheet.locator('.plot').first();
  const latest=await plot.getAttribute('aria-valuetext');
  await click('Moving averages (20 and 50)');
  assert.ok((await plot.getAttribute('aria-valuetext')).startsWith(latest+', MA20'));
  const last=Number(await plot.getAttribute('aria-valuemax'));
  await plot.press('ArrowDown');
  assert.equal(await plot.getAttribute('aria-valuenow'),String(last-1));
  await plot.press('ArrowUp');
  assert.equal(await plot.getAttribute('aria-valuenow'),String(last));
  await click('Moving averages (20 and 50)');
  await plot.tap({position:{x:15,y:15}});
  assert.deepEqual(await page.evaluate(()=>window.pulses),[]);
  await page.emulateMedia({reducedMotion:'no-preference'});
  await plot.tap({position:{x:25,y:20}});
  assert.deepEqual(await page.evaluate(()=>window.pulses),[6]);
  await page.emulateMedia({reducedMotion:'reduce'});
  assert.equal(await sheet.locator('a[href$="/aapl/option-chain"]').count(),1);
  assert.equal(await sheet.locator('a[href$="/aapl/short-interest"]').count(),1);
  // Compare pixels from the same engine, font and viewport. A stale comparison
  // line or sketch must not survive clearing, even after the chart is rebuilt.
  const capture=async()=>{
    await page.mouse.move(1,1);
    await page.evaluate(()=>document.fonts.ready);
    return plot.screenshot({animations:'disabled'});
  };
  const plain=await capture();
  await click('Draw on price chart');
  await plot.scrollIntoViewIfNeeded();
  const box=await plot.boundingBox();
  await page.mouse.move(box.x+box.width*.75,box.y+22);
  await page.mouse.down();
  await page.mouse.move(box.x+box.width*.85,box.y+60,{steps:10});
  await page.mouse.up();
  const ink=plot.locator('.sketch');
  const original=await ink.getAttribute('d');
  const savedInk=()=>page.evaluate(()=>JSON.parse(localStorage['pf:state']).items.find(i=>i.symbol==='AAPL').ink.daily.length);
  assert.equal(await savedInk(),1);
  assert.ok(!(await capture()).equals(plain),'drawing must change rendered pixels');
  await click('Draw on price chart');
  await click('Zoom in');
  assert.notEqual(await ink.getAttribute('d'),original);
  await click('Reset chart zoom');
  assert.equal(await ink.getAttribute('d'),original);
  await click('Undo last drawing');
  assert.equal(await ink.count(),0);
  assert.equal(await savedInk(),0);
  assert.ok((await capture()).equals(plain),'undo must restore original chart pixels');
  await sheet.locator('#versus').selectOption('stock:SPY');
  assert.ok(!(await capture()).equals(plain),'SPY must change the chart when selected');
  await sheet.locator('#versus').selectOption('');
  assert.ok((await capture()).equals(plain),'clearing SPY must restore original pixels');
  for (const [i,symbol] of ['SPY','MSFT','QQQ'].entries()) await sheet.locator('#versus'+(i?'-'+i:'')).selectOption('stock:'+symbol);
  assert.equal(await sheet.locator('.beside').count(),3);
  await click('Custom chart dates');
  await click('Measure between chart dates');
  assert.equal(await sheet.locator('.measurement').count(),1);
  await click('Clear measurement');
  assert.equal(await sheet.locator('.measurement').count(),0);
  await click('Earnings, dividends, filings and reported events');
  assert.equal(await sheet.locator('.chart-event').count(),2);
  assert.equal(await sheet.locator('.chart-event').last().textContent(),'+');
  await fits(sheet);
  await sheet.locator('#versus').selectOption('');
  assert.doesNotMatch(await sheet.locator('.readout').first().innerText(),/S&P/);
  await click('Show amounts');
  await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')));
  await click('Return to portfolio',page);
  await click('Close');
  await click('Show amounts',view);
  await page.getByText('Performance, cash & goals').click();
  await sheet.getByText('Compare a broker statement').click();
  await click('Link positions file');
  await sheet.getByText(/1 matched · 0 to check/).waitFor();
  await click('Recheck selected file');
  await sheet.getByText(/0 matched · 1 to check/).waitFor();
  await click('Disconnect file');
  assert.equal(await sheet.getByText(/0 matched · 1 to check/).count(),0);
  await sheet.getByText('ETF holdings & overlap').click();
  const funds=sheet.locator('details').filter({has:page.locator('summary',{hasText:'ETF holdings & overlap'})});
  await funds.locator('input[type=file]').setInputFiles({name:'weights.csv',mimeType:'text/csv',
    buffer:Buffer.from('fund,symbol,weight_percent\nAAPL,EXAMPLE,50')});
  await funds.getByText('All identified exposures').click();
  await funds.getByText('50.00%',{exact:true}).waitFor();
  await fits(sheet);
  await sheet.getByText('Benchmark & risk').click();
  await sheet.getByText('Edit custom benchmark').click();
  await sheet.getByLabel('MSFT · stock (%)',{exact:true}).fill('100');
  await click('Save benchmark');
  await sheet.getByText('Benchmark saved.').waitFor();
  await click('Clear benchmark');
  await sheet.getByText('Benchmark cleared.').waitFor();
  await sheet.getByText('Capital gains tax estimate').click();
  await sheet.getByLabel('Short-term rate (%)').fill('20');
  await sheet.getByLabel('Long-term rate (%)').fill('10');
  await sheet.getByText('Broker tax adjustments').click();
  const tax=sheet.getByText('Estimated tax',{exact:true}).locator('..');
  const beforeTax=await tax.innerText();
  await sheet.getByLabel('Short-term adjustment ($)').fill('10');
  assert.notEqual(await tax.innerText(),beforeTax);
  await sheet.getByText('Review sold lots (1)').click();
  await sheet.getByText('Net proceeds',{exact:true}).waitFor();
  await fits(sheet);
  await sheet.getByText('Capital gains tax estimate').click();
  await sheet.getByText('Tax lots & sale preview').click();
  await sheet.getByLabel('Lot selection').selectOption({index:2});
  await sheet.getByText('Preview selling specific lots').click();
  await sheet.locator('label').filter({hasText:/units at/}).first().locator('input').fill('1');
  await click('Estimate sale');
  await sheet.getByText('Short-term',{exact:true}).waitFor();
  await fits(sheet);
  await click('Close');
  await click('Watchlist',page);
  await click('Heatmap',view);
  await click('1W');
  await sheet.locator('.heat-cell').first().waitFor();
  await fits(sheet);
  await click('Close');
  await click('Bulk edit',view);
  // Force the previous dialog's native close event to arrive after reopening.
  await page.evaluate(async () => {
    const modal = document.querySelector('#sheet');
    const closed = new Promise(resolve=>modal.addEventListener('close',resolve,{once:true}));
    modal.close();
    [...document.querySelectorAll('#view button')].find(b=>b.textContent==='Bulk edit').click();
    await closed;
  });
  await click('Select all');
  await sheet.getByLabel('Group name').fill('Focus');
  await click('Set group');
  await view.getByText('Focus',{exact:true}).first().waitFor();
  await click('Price alerts',view);
  await sheet.getByLabel('Fall by (%)').fill('10');
  await sheet.getByLabel('Trail the fall alert').check();
  await click('Set targets');
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage['pf:state']).items[0].trail),10);
  if (await sheet.isVisible()) await click('Close');
  await click('Settings',page);
  await page.locator('#set-lock summary').click();
  const secret='temporary test phrase';
  await page.getByLabel('New screen password').fill(secret);
  await page.getByLabel('Repeat screen password').fill(secret);
  await click('Enable screen lock',page);
  await page.getByText('Screen lock is on.').waitFor();
  assert.equal(await page.evaluate(s=>JSON.stringify(localStorage).includes(s),secret),false);
  await page.reload();
  const cover=page.locator('#privacy-cover');
  await cover.getByLabel('Screen password').fill('bad');
  await click('Unlock portfolio',cover);
  await cover.getByText('Incorrect password. Try again.').waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await cover.isVisible(),true);
  await cover.getByLabel('Screen password').fill(secret);
  await click('Unlock portfolio',cover);
  await cover.waitFor({state:'hidden'});
  await click('Settings',page);
  if (!await page.getByLabel('Current screen password').isVisible()) await page.locator('#set-lock summary').click();
  await page.getByLabel('Current screen password').fill(secret);
  await click('Remove screen lock',page);
  await page.getByText('Screen lock is off.').waitFor();
  if (await page.evaluate(()=>!!navigator.locks && !!crypto.subtle)) {
    await page.locator('#set-accounts > summary').click();
    await page.getByText('New encrypted portfolio',{exact:true}).click();
    await page.getByLabel('Encrypted portfolio name').fill('Second');
    await page.getByLabel('New portfolio password').fill(secret);
    await page.getByLabel('Confirm portfolio password').fill(secret);
    await click('Create encrypted portfolio',page);
    const unlock=async phrase=>{
      await page.getByLabel('Portfolio password',{exact:true}).fill(phrase);
      await click('Open encrypted portfolio',page);
    };
    await unlock('incorrect');
    await page.getByText(/Incorrect password or unreadable/).waitFor();
    await unlock(secret);
    await page.locator('#privacy-cover').waitFor({state:'hidden'});
    await click('Watchlist',page);
    await click('Price alerts',view);
    await sheet.getByText('Add a symbol to create new targets.').waitFor();
    await click('Close');
    await click('Settings',page);
    await page.locator('#set-backup > summary').click();
    page.once('dialog',d=>d.accept());
    await page.locator('#set-backup input[type=file]').setInputFiles({name:'holding.json',mimeType:'application/json',
      buffer:Buffer.from(JSON.stringify({app:'portfolio',v:4,items:[{symbol:'PRIVTEST',type:'stock',trades:[]}]}))});
    await page.getByText(/Restored 1 symbol/).waitFor();
    await page.getByText('Protected backup',{exact:true}).click();
    await page.getByText('Use a synced folder',{exact:true}).click();
    await click('Choose synced folder',page);
    await page.getByLabel('Backup password',{exact:true}).fill(secret);
    await page.getByLabel('Confirm backup password').fill(secret);
    page.once('dialog',d=>d.accept());
    await click('Save new snapshot',page);
    await page.getByText(/Verified the local file/).waitFor();
    await page.getByLabel('Backup password',{exact:true}).fill(secret);
    const prompt=page.waitForEvent('dialog');
    const review=click('Review selected snapshot',page);
    const ask=await prompt;
    assert.match(ask.message(),/Replace 1 symbol/);
    await ask.dismiss();
    await review;
    await click('Disconnect folder',page);
    await page.waitForFunction(()=>document.querySelector('#vault-status')?.hidden);
    assert.equal(await page.evaluate(()=>JSON.stringify(localStorage).includes('PRIVTEST')),false);
    await page.reload();
    await unlock(secret);
    await page.locator('#privacy-cover').waitFor({state:'hidden'});
    await click('Watchlist',page);
    await view.getByText('PRIVTEST',{exact:true}).waitFor();
    await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')));
    await cover.getByLabel('Portfolio password').fill(secret);
    await click('Unlock portfolio',cover);
    await cover.waitFor({state:'hidden'});
  }
  assert.deepEqual(errors,[]);
  console.log(engine+' mobile checks passed');
} finally { await browser.close(); }
