import assert from 'node:assert/strict';
import {mobileFixture} from './mobile-fixture.mjs';

export async function checkTaxHub(browser){
  const {page,view,sheet,click,fits,errors}=await mobileFixture(browser,320,'dark','2026-09-15T18:00Z');
  try{
    const ledger=()=>page.evaluate(()=>JSON.parse(localStorage['pf:state']).items[0].trades);
    await click('Hide amounts',view);
    await view.locator('.position').click();
    await click('Tax hub');
    assert.equal(await sheet.locator('.tax-lot').count(),0);
    await click('Show amounts');
    const amount=sheet.locator('.tax-amount'),before=await ledger();
    assert.equal(await amount.innerText(),'—');
    await sheet.getByLabel('Short-term (%)').fill('30');
    await sheet.getByLabel('Long-term (%)').fill('15');
    await click('Save rates');
    assert.equal(await amount.innerText(),'$9.00');
    assert.match(await sheet.locator('.tax-lot').innerText(),/Long term from Apr 19, 2027/);
    assert.match(await sheet.locator('.tax-lot').innerText(),/long-term tax would be \$4\.50/);
    await sheet.locator('.tax-preview summary').click();
    await fits(sheet);
    await sheet.getByLabel('Sale date').fill('2027-04-19');
    assert.equal(await amount.innerText(),'$4.50');
    await sheet.getByLabel('Sale price per share ($)').fill('110');
    assert.equal(await amount.innerText(),'$13.50');
    await click('Sold lots');
    assert.equal(await amount.innerText(),'$9.00');
    await fits(sheet);
    await click('Dividends');
    assert.equal(await amount.innerText(),'$0.00');
    assert.match(await sheet.innerText(),/Estimate on ex-dividend date/);
    assert.deepEqual(await ledger(),before);
    await click('Back to AAPL');
    await click('Tax hub');
    await click('Show amounts');
    assert.equal(await amount.innerText(),'$9.00');
    await click('Clear');
    assert.equal(await amount.innerText(),'—');
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage['pf:state']).hidden),'all');
    assert.deepEqual(errors,[]);
  }finally{await page.close();}
}
