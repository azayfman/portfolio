// Trade on a narrow phone. Only the provider transport is mocked, so price
// validation, matching, charts, account storage and all tickets run normally.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mobileFixture} from './mobile-fixture.mjs';

function exchange() {
  const listeners=new Set();
  let sequence=0;
  window.WebSocket=class {
    constructor(url) {
      if(new URL(url).origin!=='wss://ws-feed.exchange.coinbase.com') throw Error('Unexpected feed');
      this.readyState=0;
      queueMicrotask(()=>{
        if(!this.readyState) {this.readyState=1; this.onopen();}
      });
    }
    send(message) {
      const {type,product_ids,channels}=JSON.parse(message);
      if(type==='subscribe' && product_ids.includes('BTC-USD') && channels.includes('ticker')) listeners.add(this);
    }
    close() {this.readyState=3; listeners.delete(this); this.onclose?.();}
  };
  window.exchange={
    get connections(){return listeners.size;},
    trade(price,age=0){
      if(listeners.size!==1) throw Error('Expected one BTC subscription');
      const data=JSON.stringify({type:'ticker',product_id:'BTC-USD',time:new Date(Date.now()-age).toISOString(),
        price:String(price),best_bid:String(price-1),best_ask:String(price+1),last_size:'0.01',trade_id:++sequence});
      for(const ws of listeners) ws.onmessage({data});
    }
  };
}

const engine=process.env.ENGINE||'chromium';
const browser=await createRequire(import.meta.url)('playwright')[engine].launch();
try {
  const stamp='2026-12-01T16:03:02Z', start=Date.parse(stamp);
  const {page,view,sheet,click,fits,errors}=await mobileFixture(browser,320,'light',stamp);
  await page.addInitScript(exchange);
  await page.evaluate(exchange);
  // A fallback HTTP request always returns a delayed trade. It must never
  // unlock submission on its own, including after a reload.
  await page.route('**/products/BTC-USD/ticker',route=>route.fulfill({json:{
    price:'6000',time:new Date(start-60000).toISOString(),size:'1',bid:'5999',ask:'6001'
  }}));
  const minute=Math.floor(start/60000)*60;
  const candles=Array.from({length:60},(_,i)=>[minute-60*(i+1),10000-i,10002-i,10001-i,10002-i,1]);
  await page.route('**/products/BTC-USD/candles?granularity=60',route=>route.fulfill({json:candles}));

  const requested=new Set();
  page.on('request',r=>requested.add(new URL(r.url()).pathname.split('/').at(-1)));
  const connections=n=>page.waitForFunction(count=>window.exchange.connections===count,n);
  const emit=(...prices)=>page.evaluate(values=>values.forEach(p=>window.exchange.trade(p)),prices);
  const tab=async name=>{
    const button=page.locator('#tabs button[data-tab='+name+']');
    await button.click();
    await page.locator('#tabs button[data-tab='+name+'][aria-current=page]').waitFor();
    await connections(1);
  };
  const ledger=()=>page.evaluate(()=>{
    const {items,cash,cashLedger,flows}=JSON.parse(localStorage['pf:state']);
    return {items:items.map(({type,symbol,trades})=>({type,symbol,trades})),cash:cash??null,
      cashLedger:cashLedger??null,flows:flows??[]};
  });
  const book=()=>page.evaluate(()=>JSON.parse(localStorage['pf:practice']).live.book);
  const amount=sheet.getByLabel('Amount',{exact:true});
  const submitBuy=disabled=>sheet.getByRole('button',{name:'Place buy order',exact:true,disabled}).waitFor();
  const close=()=>sheet.waitFor({state:'hidden'});
  const header=page.locator('#bar');
  async function checkLabels(){
    const text=await page.locator('#bar,#view,#sheet').evaluateAll(nodes=>nodes.flatMap(node=>[
      node.textContent,getComputedStyle(node,'::after').content,
      ...Array.from(node.querySelectorAll('[aria-label],[title]'),el=>[el.getAttribute('aria-label'),el.title].join(' '))
    ]).join(' '));
    assert.doesNotMatch(text,/\b(practice|paper|simulated|simulator|mock)\b/i);
  }
  const saved=await ledger();
  assert.equal(await view.locator('#sum').innerText(),'$600.00');
  await tab('trade');
  await emit(10500);
  assert.equal(requested.has('practice-samples.js'),false);
  await fits(header);
  await checkLabels();
  await click('Equity',view);
  await sheet.getByText('Margin & balances').waitFor();
  await checkLabels();
  await click('Close');
  await close();
  const plot=view.locator('canvas[role=slider]');
  await view.locator('canvas[aria-valuemax="61"]').waitFor();
  assert.match(await plot.getAttribute('aria-valuetext'),/close 10500\.00/);
  await click('Five-minute bars',view);
  await view.locator('canvas[aria-valuemax="13"]').waitFor();
  await click('One-minute bars',view);
  await click('Line chart',view);
  await view.getByRole('button',{name:'Line chart',pressed:true}).waitFor();
  await click('Candles',view);
  await fits(view);

  // The price goes stale while the order is being composed. Neither a
  // delayed packet nor an unaffordable order may change buying power.
  await click('Buy',view);
  await amount.fill('0.125');
  await submitBuy(false);
  await checkLabels();
  const initial=await book();
  await page.clock.setFixedTime(new Date(start+20000));
  await submitBuy(true);
  await page.evaluate(()=>window.exchange.trade(7000,16000));
  await sheet.getByText(/Price stale/).waitFor();
  assert.deepEqual(await book(),initial);
  await emit(10600);
  await submitBuy(false);
  assert.equal(await amount.inputValue(),'0.125');
  await amount.fill('10');
  await click('Place buy order');
  await sheet.getByText(/Insufficient buying power/).waitFor();
  assert.deepEqual(await book(),initial);
  await amount.fill('0.125');
  await sheet.getByText('Trade journal',{exact:true}).click();
  await sheet.getByRole('combobox',{name:'Strategy'}).selectOption('Momentum');
  await sheet.getByLabel('Note',{exact:true}).fill('Follow the breakout');
  await fits(sheet);
  await click('Place buy order');
  await close();
  const bought=await book();
  assert.equal(bought.fills.length,1);
  assert.equal(bought.positions['crypto:BTC'].qty,.125);
  assert.equal(bought.fills[0].price,10602.0601); // $10,601 ask + 1 bp
  assert.equal(bought.fills[0].note,'Follow the breakout');
  assert.equal(bought.fills[0].tag,'Momentum');
  assert.equal(bought.cash,bought.initial-.125*10602.0601);
  assert.deepEqual(await ledger(),saved);

  await tab('portfolio');
  assert.equal(await header.locator('.pt-toolbar').count(),0);
  assert.equal(await view.locator('#sum').innerText(),'$600.00');
  assert.deepEqual(await ledger(),saved);
  // mobileFixture only seeds the regular portfolio on reload. Practice
  // must restore its own book and receive a fresh quote before selling.
  requested.clear();
  await page.reload();
  await connections(1);
  assert.equal(requested.has('practice-view.js'),false);
  assert.equal(requested.has('practice-samples.js'),false);
  await page.clock.setFixedTime(new Date(start+30000));
  await tab('trade');
  assert.deepEqual(await book(),bought);
  await view.getByRole('button',{name:'Sell',exact:true,disabled:true}).waitFor();
  await emit(11000);
  await click('Sell',view);
  assert.equal(await amount.inputValue(),'0.125');
  await sheet.getByText('+$49.48',{exact:true}).waitFor();
  await click('Place sell order');
  await close();
  const sold=await book();
  assert.equal(sold.fills.length,2);
  assert.equal(sold.fills[1].price,10997.9001); // $10,999 bid - 1 bp
  assert.deepEqual(sold.positions,{});
  assert.equal(sold.realized,49.48);
  assert.equal(sold.cash,sold.initial+sold.realized);
  await click('Results',header);
  await checkLabels();
  await click('Journal');
  await checkLabels();
  await sheet.getByLabel('Filter fills').selectOption('Entries');
  await sheet.locator('summary').filter({hasText:'Buy BTC'}).click();
  await sheet.getByText('Follow the breakout').waitFor();
  await fits(sheet);
  await click('Close');

  // Two ticks in one JS turn. A throttled chart may paint only the last one,
  // but a resting limit order must still execute at the intermediate price.
  await click('Buy',view);
  await sheet.getByLabel('Order type').selectOption('Limit');
  await sheet.getByLabel('Limit price ($)').fill('10500');
  await amount.fill('0.1');
  await click('Place buy order');
  await close();
  assert.equal((await book()).orders.length,1);
  await page.clock.setFixedTime(new Date(start+31000));
  await emit(10490,11000);
  const filled=await book();
  assert.equal(filled.orders.length,0);
  assert.equal(filled.fills.length,3);
  assert.equal(filled.fills[2].reason,'Limit');
  assert.equal(filled.fills[2].reference,10490);
  await view.locator('.pt-positions').getByText(/Long 0.1 ·/).waitFor();
  await fits(view);

  // Replay must monitor live positions and keep separate settings, positions
  // and fills. A blind session reveals its identity only at close.
  const replay=()=>page.evaluate(()=>JSON.parse(localStorage['pf:practice']).replay);
  assert.equal(requested.has('practice-samples.js'),false);
  await click('Replay',header);
  await click('Start replay');
  assert.equal(requested.has('practice-samples.js'),true);
  await connections(1);
  const liveBeforeReplay=await book();
  await view.locator('.pt-source').filter({hasText:/Blind replay/}).waitFor();
  await view.locator('canvas[aria-valuemax="30"]').waitFor();
  const {id,tape}=await replay();
  assert.ok(!(await view.innerText()).includes(tape.date));
  assert.ok(!(await view.innerText()).includes(id.split(':')[1]));
  await click('Settings',header);
  await checkLabels();
  assert.equal(await sheet.getByLabel('Trading mode').inputValue(),'Standard');
  await sheet.getByLabel('Starting capital ($)').fill('15000');
  await sheet.getByLabel('Trading mode').selectOption('Day trading');
  await sheet.getByLabel('Leverage (×)').fill('2');
  await click('Apply settings');
  await close();
  const configured=(await replay()).book;
  assert.equal(configured.initial,15000);
  assert.equal(configured.leverage,2);
  assert.equal(configured.challenge,'Day trading');
  await click('Buy',view);
  await amount.fill('1');
  await click('Place buy order');
  await close();
  await click('+5m',view);
  await view.locator('canvas[aria-valuemax="35"]').waitFor();
  page.once('dialog',d=>d.accept());
  await click('Finish',view);
  await view.getByText('Session complete',{exact:true}).waitFor();
  const finished=await replay();
  assert.equal(finished.index,tape.bars.length-1);
  assert.deepEqual(finished.book.positions,{});
  assert.equal(finished.book.fills.at(-1).reason,'Session close');
  assert.ok((await view.innerText()).includes(tape.date));
  assert.deepEqual(await book(),liveBeforeReplay);
  await click('Live',header);
  await connections(1);
  await emit(11000);
  await tab('portfolio');
  assert.equal(await header.locator('.pt-toolbar').count(),0);
  assert.equal((await book()).positions['crypto:BTC'].mark,11000);
  assert.deepEqual(await ledger(),saved);
  assert.equal(await view.locator('#sum').innerText(),'$600.00');
  // Background protection must see even a single print between unrelated
  // screens. The close never touches any investment holdings or cash.
  await tab('trade');
  await click('Add exits',view);
  await sheet.getByLabel('Stop-loss ($)').fill('10800');
  await click('Save linked exits');await close();
  await click('Alerts',view);
  await sheet.getByLabel('Price ($)',{exact:true}).fill('11100');
  await click('Add alert');await close();
  await tab('portfolio');
  await page.clock.setFixedTime(new Date(start+32000));
  await emit(10700,11200);
  assert.equal((await book()).fills.at(-1).reason,'Stop-loss');
  assert.deepEqual((await book()).positions,{});
  assert.deepEqual((await book()).alerts,[]);
  assert.deepEqual(await ledger(),saved);
  await tab('trade');await emit(10000);
  const group=name=>sheet.locator('summary').filter({hasText:name}).click();
  const settings=()=>click('Settings',header);
  const apply=async()=>{await click('Apply settings');await close();};
  await settings();await group('Account ·');
  await sheet.getByLabel('New account').fill('Leverage test');
  await click('Create account');await close();await emit(10000);
  assert.equal((await book()).fills.length,0);
  await settings();
  await sheet.getByLabel('Leverage (×)').fill('10');
  await sheet.getByLabel('Maintenance (%)').fill('10');
  await group('Ticket & shortcuts');
  await sheet.getByLabel('Keyboard shortcuts').check();
  await sheet.getByLabel('Confirm quick exits').uncheck();
  await sheet.getByLabel('Quick amounts ($)').fill('200, 500');
  await apply();await emit(10000);
  await view.getByRole('button',{name:'Buy',exact:true,disabled:false}).waitFor();
  await page.keyboard.press('b');
  await click('$200');
  assert.equal(await amount.inputValue(),'200');
  await click('Max');
  await sheet.getByText('Cushion · leverage').waitFor();
  await sheet.getByText('Margin call near').waitFor();
  await sheet.getByText('1% adverse move').waitFor();
  await sheet.getByText(/Margin warning/).waitFor();
  await fits(sheet);
  await click('Place buy order');await close();
  const leveraged=await book();
  assert.ok(leveraged.positions['crypto:BTC'].qty>9&&leveraged.positions['crypto:BTC'].qty<9.5);
  await page.clock.setFixedTime(new Date(start+33000));await emit(9999.99);
  await view.getByRole('button',{name:'Close BTC position'}).waitFor();
  await page.keyboard.press('x');
  assert.equal((await book()).fills.at(-1).reason,'Quick exit');
  assert.deepEqual((await book()).positions,{});
  await click('Buy',view);
  await sheet.getByLabel('Order type').selectOption('Limit');
  await sheet.getByLabel('Limit price ($)').fill('9000');
  await amount.fill('2');await click('Place buy order');await close();
  await view.locator('.pt-risk').filter({hasText:'Reserved'}).waitFor();
  await click('Edit',view.locator('.pt-orders'));
  assert.equal(await amount.inputValue(),'2');
  await amount.fill('500');await click('Replace order');
  assert.equal((await book()).orders[0].qty,2);
  await amount.fill('1');
  // Check the committed row before any timer or animation frame can fire.
  // A stale Cancel handler would keep the replacement on the book.
  const updated=await sheet.getByRole('button',{name:'Replace order'}).evaluate(async button=>{
    button.click();
    await Promise.resolve();
    return document.querySelector('.pt-orders b').textContent;
  });
  assert.equal(updated,'Buy 1 BTC');
  await close();
  assert.equal((await book()).orders[0].qty,1);
  await click('Cancel',view.locator('.pt-orders'));
  assert.deepEqual((await book()).orders,[]);
  await settings();await group('Account rules');
  await sheet.getByLabel('Cash only').check();
  await group('Execution & liquidity');
  await sheet.getByLabel('Order delay (ms)').fill('500');
  await sheet.getByLabel('Volume cap (%)').fill('50');
  await apply();await emit(10000);
  await view.getByRole('button',{name:'Short',exact:true}).waitFor({state:'hidden'});
  await click('Buy',view);await amount.fill('0.01');await click('Place buy order');await close();
  assert.equal((await book()).orders[0].qty,.01);
  await page.clock.setFixedTime(new Date(start+33250));await emit(10000);
  assert.deepEqual((await book()).positions,{});
  await page.clock.setFixedTime(new Date(start+33750));await emit(10000);
  assert.equal((await book()).orders[0].qty,.005);
  await view.getByRole('button',{name:'Close BTC position'}).waitFor();
  await click('Close BTC position',view);
  assert.deepEqual((await book()).positions,{});
  assert.deepEqual((await book()).orders,[]);
  await settings();await group('Account ·');
  await click('Switch to Main');await close();
  assert.equal((await book()).fills.at(-1).reason,'Stop-loss');
  assert.deepEqual(await ledger(),saved);

  // One-tap settings are local to this account. Full tickets and shortcuts
  // remain available without disarming the quick buttons.
  await settings();await group('Ticket & shortcuts');
  await sheet.getByLabel('Keyboard shortcuts').check();
  await apply();await emit(10000);
  await click('One-tap trading',view);
  const enable=sheet.getByLabel('Enable one-tap trading');
  assert.equal(await enable.isChecked(),false);
  await enable.check();
  await click('Save settings');
  await sheet.getByText('Enter a positive buy amount.').waitFor();
  await sheet.getByLabel('Buy by').selectOption('units');
  await sheet.getByLabel('Buy quantity').fill('0.02');
  await click('50%');
  await fits(sheet);
  await click('Save settings');await close();
  const count=(await book()).fills.length;
  await page.keyboard.press('b');await submitBuy(false);
  await click('Close');await close();
  assert.equal((await book()).fills.length,count);
  await click('Buy 0.02',view);
  assert.equal(await sheet.isVisible(),false);
  assert.equal((await book()).positions['crypto:BTC'].qty,.02);
  await fits(view);
  await click('Sell ticket',view);
  assert.equal(await amount.inputValue(),'0.02');
  await click('Close');await close();
  await page.reload();await connections(1);await tab('trade');
  await view.getByRole('button',{name:'Sell 50%',disabled:true}).waitFor();
  await emit(10100);
  await click('Expand chart',view);
  await click('Sell 50%',view.locator('.pc-expanded'));
  assert.equal(await sheet.isVisible(),false);
  assert.equal((await book()).positions['crypto:BTC'].qty,.01);
  await fits(view.locator('.pc-expanded'));
  const receipt=await page.locator('#note').boundingBox();
  const buttons=await view.locator('.pc-actions .pt-pair').boundingBox();
  assert.ok(!receipt||receipt.y+receipt.height<buttons.y,'the fill notice must leave the next trade visible');
  await click('Exit fullscreen',view);
  await settings();await group('Account ·');
  await click('Switch to Leverage test');await close();
  assert.equal((await book()).oneTap?.enabled,undefined);
  await settings();await group('Account ·');
  await click('Switch to Main');await close();await emit(10100);
  await click('One-tap trading',view);
  assert.equal(await enable.isChecked(),true);
  await enable.uncheck();await click('Save settings');await close();
  await click('Sell',view);
  assert.equal(await amount.inputValue(),'0.01');
  await click('Close');await close();
  assert.equal((await book()).fills.length,count+2);
  assert.deepEqual(await ledger(),saved);
  assert.deepEqual(errors,[]);
  console.log('Practice mobile passed on '+engine);
} finally {
  await browser.close();
}
