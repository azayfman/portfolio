import {mobileFixture} from './mobile-fixture.mjs';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
const browser=await createRequire(import.meta.url)('playwright').chromium.launch();
try {
 for (const [width,colorScheme] of [[320,'light'],[390,'dark']]) {
  const {page,sheet,view,click,errors}=await mobileFixture(browser,width,colorScheme);
  await page.evaluate(await readFile(createRequire(import.meta.url).resolve('axe-core/axe.min.js'),'utf8'))
  const audit=async label=>{
    const bad=await page.evaluate(async()=>{
      const a=await axe.run({runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']}})
      return a.violations.map(v=>[v.id,v.nodes.length,v.nodes[0].target[0],v.nodes[0].failureSummary.slice(0,155)])
    })
    assert.deepEqual(bad,[],colorScheme+' '+label+': '+JSON.stringify(bad));
  }
  await audit('portfolio')
  await view.locator('.position').click()
  await audit('stock')
  await click('Strategy ratings')
  await sheet.locator('.pattern-card').waitFor()
  await audit('symbol strategies')
  await click('Explain this strategy')
  await audit('strategy explanation')
  await click('Close')
  await click('Performance, cash & goals',view)
  await sheet.evaluate(n=>n.querySelectorAll('details').forEach(d=>d.open=true))
  await audit('planning')
  await click('Close')
  for (const name of ['watchlist','screener','trade','outlook','news','settings']) {
    await page.locator('[data-tab='+name+']').click()
    if(name==='settings') await view.evaluate(n=>n.querySelectorAll('details').forEach(d=>d.open=true))
    if(name==='trade'){
      await click('Replay',page.locator('#bar'))
      await audit('replay setup')
      await click('Start replay')
      await click('Buy',view)
      await audit('order ticket')
      await click('Close')
      await click('Settings',page.locator('#bar'))
      await audit('practice settings')
      await click('Close')
    }
    await audit(name)
    if(name==='watchlist'){
      await click('Strategy ratings',view)
      await sheet.locator('.pattern-row').first().waitFor()
      await audit('strategy board')
      await click('Close')
    }
  }
  assert.deepEqual(errors,[]);
  await page.close();
  console.log(colorScheme+' mobile accessibility checks passed');
 }
} finally {await browser.close();}
