// Use the same browser build and installed fonts for comparison and capture.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFile,writeFile} from 'node:fs/promises';
import {mobileFixture} from './mobile-fixture.mjs';

const browser=await createRequire(import.meta.url)('playwright').chromium.launch();
try {
  for (const [width,theme] of [[320,'light'],[390,'dark']]) {
    const {page,view,sheet,fits,errors}=await mobileFixture(browser,width,theme,'2026-09-15T18:00Z');
    await page.evaluate(()=>document.fonts.ready);
    const check=async (name,root)=>{
      await fits(root);
      const plot=root.locator('.plot').first();
      await plot.locator('svg').first().waitFor();
      const actual=await plot.screenshot({animations:'disabled'});
      const path=new URL('./baselines/'+name+'-'+theme+'.png',import.meta.url);
      if (process.argv.includes('--update')) await writeFile(path,actual);
      else assert.ok(actual.equals(await readFile(path)),name+' '+theme+' changed. Inspect before updating.');
    };
    await check('portfolio',view);
    await view.locator('.position').click();
    await check('position',sheet);
    await sheet.locator('#versus').selectOption('stock:SPY');
    await sheet.locator('.beside').waitFor({state:'attached'});
    await check('comparison',sheet);
    assert.deepEqual(errors,[]);
    await page.close();
  }
  console.log('Six mobile chart comparisons completed with Chromium '+browser.version());
} finally {await browser.close();}
