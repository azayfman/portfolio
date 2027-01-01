import {mobileFixture} from './mobile-fixture.mjs';
import assert from 'node:assert/strict';

export async function checkPortfolioPDF(browser) {
  const {page,view,click,fits,errors}=await mobileFixture(browser,320,'dark','2026-09-15T18:00Z');
  try {
    const downloads=[];
    page.on('download',file=>downloads.push(file));
    await click('Hide amounts',view);
    await click('Settings',page);
    await page.locator('#set-report > summary').click();
    const result=page.locator('#set-report [role=status]');
    await fits(view);
    await page.evaluate(()=>{
      window.shares=[];
      Object.defineProperties(navigator,{
        canShare:{value:({files})=>files.length===1 && files[0].type==='application/pdf'},
        share:{value:async({files:[file]})=>{
          window.shares.push([file.name,await file.text()]);
          if (window.shares.length===1) throw new DOMException('Canceled','AbortError');
        }}
      });
    });
    page.once('dialog',d=>d.dismiss());
    await click('Export PDF',view);
    assert.equal(await page.evaluate(()=>window.shares.length),0);
    page.on('dialog',d=>d.accept());
    await click('Export PDF',view);
    await result.getByText('Export canceled.').waitFor();
    await click('Export PDF',view);
    await result.getByText(/PDF shared/).waitFor();
    const [name,data]=await page.evaluate(()=>window.shares.at(-1));
    assert.equal(name,'portfolio-report-2026-09-15.pdf');
    assert.ok(data.startsWith('%PDF-1.4'));
    for (const item of ['AAPL','$600.00','+$66.00','Buy','Sell','Est. dividend']) assert.ok(data.includes('('+item+') Tj'),item);
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage['pf:state']).hidden),'all');
    assert.equal(downloads.length,0);
    await fits(view);
    assert.deepEqual(errors,[]);
  } finally { await page.close(); }
}
