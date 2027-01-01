import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mobileFixture} from './mobile-fixture.mjs';
const engine=process.env.ENGINE||'chromium';
const browser=await createRequire(import.meta.url)('playwright')[engine].launch();
try{
  for(const [width,theme] of [[320,'light'],[390,'dark']]){
    const {page,view,sheet,errors,click,fits}=await mobileFixture(browser,width,theme,'2026-11-09T14:30:00Z');
    page.on('pageerror',e=>console.error(e.message));
    await page.addInitScript(()=>{window.WebSocket=class {close(){} send(){}};});
    await page.goto('http://localhost/portfolio/?test=bot#artificial');
    const bot=view.locator('.bot-view'),header=page.locator('#bar'),note=bot.locator('.bot-note');
    await bot.getByRole('button',{name:'Pause'}).waitFor();
    await bot.getByText('Performance',{exact:true}).click();
    assert.equal(await bot.getByLabel('Replay entry rule').inputValue(),'breakout');
    await click('Compare four days',bot);
    await bot.locator('.bot-table').waitFor({timeout:20000});
    assert.doesNotMatch(await bot.locator('.bot-track').innerText(),/false|\[object/);
    const table=await bot.locator('.bot-table').innerText();
    assert.match(table,/Cash/);assert.match(table,/3 of 4|3 \/ 4/);
    assert.match(table,/\+\$101.74/);
    assert.match(table,/−\$6.34/);
    await fits(bot);
    if(process.env.SHOTS) await bot.locator('.bot-comparison').screenshot({path:process.env.SHOTS+'/comparison-'+width+'.png'});
    if(width===320){
      for(const [key,label,net] of [['volume','Volume','+$85.36'],['agreement','Original','+$72.41']]){
        await bot.getByLabel('Replay entry rule').selectOption(key);
        assert.equal(await bot.locator('.bot-table').count(),0);
        await click('Compare four days',bot);
        await bot.locator('.bot-table').waitFor({timeout:20000});
        const result=await bot.locator('.bot-table').innerText();
        assert.ok(result.includes(label)&&result.includes(net)&&result.includes(key==='agreement'?'+$76.59':'+$101.74'));
        assert.match(result,/Win hold/);assert.match(result,/Avg loss/);
        const exits=bot.getByLabel('Agreement exit plan');
        const market=bot.getByLabel('Agreement market filter');
        assert.equal(await market.isVisible(),key==='agreement');
        assert.equal(await exits.isVisible(),key==='agreement');
        const reference=bot.getByText('Without the four biggest wins',{exact:true});
        assert.equal(await reference.isVisible(),key==='agreement');
        if(key==='agreement'){
          await reference.click();
          await bot.getByText(/WFC had no closing price/).waitFor();
          await bot.getByText('−$648.47',{exact:true}).waitFor();
          await bot.getByText(/158 identical entries/).waitFor();
          await fits(bot);
          await reference.click();
          if(process.env.SHOTS) await bot.locator('.bot-comparison').screenshot({path:process.env.SHOTS+'/exits-'+width+'.png'});
          await exits.selectOption('staged');
          await bot.getByText(/Staged tightens/).waitFor();
          assert.equal(await bot.locator('.bot-table').count(),0);
          await exits.selectOption('timed');
          await bot.getByText(/Timed gives a losing trade/).waitFor();
          await click('Compare four days',bot);
          await bot.locator('.bot-table').waitFor({timeout:20000});
          const timed=await bot.locator('.bot-table').innerText();
          assert.ok(timed.includes('Timed')&&timed.includes('+$74.50')&&timed.includes('+$72.41'));
          await fits(bot);
          await market.selectOption('rising');
          assert.equal(await exits.inputValue(),'staged');
          assert.equal(await bot.locator('.bot-table').count(),0);
          await bot.getByText(/Rising only uses Staged/).waitFor();
          await click('Compare four days',bot);
          await bot.locator('.bot-table').waitFor({timeout:20000});
          const filtered=await bot.locator('.bot-table').innerText();
          assert.ok(filtered.includes('Staged')&&filtered.includes('Filtered'));
          await bot.getByText('Rising only · 377-session test').click();
          await bot.getByText(/four best trades left Staged/).waitFor();
          assert.equal(await reference.isVisible(),false);
          await fits(bot);
          if(process.env.SHOTS) await bot.locator('.bot-comparison').screenshot({path:process.env.SHOTS+'/market-filter.png'});
          const timing=bot.getByLabel('Agreement entry timing');
          await timing.selectOption('retest');
          await bot.getByText(/Retest uses Rising only/).waitFor();
          assert.equal(await bot.locator('.bot-table').count(),0);
          await bot.getByText('Execution · Base costs',{exact:true}).click();
          const lag=bot.getByLabel('Entry delay',{exact:true});
          const extra=bot.getByLabel('Extra slippage per market fill');
          await bot.getByText('Retest without the four biggest wins',{exact:true}).click();
          await bot.getByText('+$49.30',{exact:true}).waitFor();
          await lag.selectOption('1');await extra.selectOption('5');
          await bot.getByText('−$434.27',{exact:true}).waitFor();
          await bot.getByText('−$40.16',{exact:true}).waitFor();
          await bot.getByText('−$162.56',{exact:true}).waitFor();
          await fits(bot);
          if(process.env.SHOTS) await bot.getByText('Retest without the four biggest wins').locator('..').screenshot({path:process.env.SHOTS+'/study.png'});
          await bot.getByText('Retest without the four biggest wins',{exact:true}).click();
          await click('Compare four days',bot);
          await bot.locator('.bot-table').waitFor({timeout:20000});
          const comparison=await bot.locator('.bot-table').innerText();
          assert.ok(comparison.includes('Standard')&&comparison.includes('Retest')&&comparison.includes('+$42.95'));
          await bot.getByText(/Both columns · 1 minute delay · .0.05% slippage/).waitFor();
          await fits(bot);
          if(process.env.SHOTS) await bot.locator('.bot-comparison').screenshot({path:process.env.SHOTS+'/retest-'+width+'.png'});
          await lag.selectOption('2');
          assert.equal(await bot.locator('.bot-table').count(),0);
          await lag.selectOption('0');await extra.selectOption('0');
          await exits.selectOption('agreement');
          assert.equal(await timing.isVisible(),false);
          assert.equal(await market.inputValue(),'off');
          assert.equal(await bot.locator('.bot-table').count(),0);
        }
        await fits(bot);
      }
    }
    await bot.getByLabel('Replay entry rule').selectOption('opening');
    await bot.getByText('Performance',{exact:true}).click();
    await bot.getByLabel('Historical session').evaluate(select=>{
      select.value='2026-11-09';
      select.dispatchEvent(new Event('change'));
      document.querySelector('.bot-primary').click();
    });
    await click('Next trade',bot);
    await note.getByText('Buy · TSLA').waitFor();
    await fits(bot);await fits(header);await fits(view);
    await page.keyboard.press('b');
    assert.equal(await sheet.isVisible(),false);
    assert.equal(await view.locator('.pt-account').isVisible(),false);
    if(process.env.SHOTS) await page.screenshot({path:process.env.SHOTS+'/artificial-'+width+'.png'});
    await click('Next trade',bot);
    assert.match(await note.innerText(),/Sell · TSLA/);
    await bot.getByLabel('Bot playback speed').selectOption('30');
    await click('Next trade',bot);
    assert.match(await bot.innerText(),/Complete · 1 closed/);
    assert.match(await bot.innerText(),/10,003.38/);
    const saved=await page.evaluate(()=>JSON.parse(localStorage['pf:practice']).botHistory[0]);
    assert.equal(saved.fills,2);
    assert.equal(saved.complete,true);
    assert.equal(saved.rule,'opening');
    await bot.getByText('Performance',{exact:true}).click();
    await page.evaluate(()=>Object.defineProperty(navigator,'canShare',{value:()=>false}));
    const [pdf]=await Promise.all([page.waitForEvent('download'),click('Export bot trades PDF',bot)]);
    const text=await readFile(await pdf.path(),'utf8');
    assert.match(text,/Bot trading history/);
    assert.match(text,/TSLA/);
    assert.match(text,/Opening strength/);
    assert.doesNotMatch(text,/Your trading history/);
    await bot.getByText('Performance',{exact:true}).click();
    assert.match(await bot.innerText(),/In cash/);
    await bot.getByText(/Decision log/).click();
    await bot.locator('.bot-log').getByText(/Sell TSLA/).first().waitFor();
    await click('Live stocks',bot);
    assert.match(await note.innerText(),/Finnhub key/);
    assert.ok(await bot.getByRole('button',{name:'Start live bot'}).isDisabled());
    await click('Historical',bot);
    await page.evaluate(async()=>{(await import('./js/core.js')).store.state.key='fixture';});
    await click('Live stocks',bot);
    await note.getByText(/No current 9 AM matches/).waitFor();
    assert.ok(await bot.getByRole('button',{name:'Start live bot'}).isDisabled());
    await click('Live',header);
    await view.locator('.pt-account').waitFor();
    await fits(header);await fits(view);
    assert.equal(await page.evaluate(()=>location.hash),'');
    assert.deepEqual(errors,[]);
    // An isolated account keeps old and current rule statistics separate.
    await page.evaluate(async()=>{
      const {artificialView}=await import('./js/artificial-view.js');
      const {botAccount}=await import('./js/artificial.js');
      const s=botAccount();
      s.book.fills=[100,30,12,-10,60,-40,32].map((profit,i)=>({
        at:Date.now()-(10-i)*86400000,closed:true,profit,botSetup:i?'Breakout':undefined
      }));
      const demo=artificialView({state:()=>({artificial:s}),series:()=>[],botQuote:()=>null,error:()=>null},{today:()=>[]});
      demo.node.id='history-test';
      document.body.append(demo.node);
      window.endDemo=()=>{demo.destroy();demo.node.remove();};
    });
    const history=page.locator('#history-test');
    await history.getByText('Performance',{exact:true}).click();
    await history.getByText('Without four best wins').waitFor();
    const performance=await history.locator('.bot-track').innerText();
    assert.match(performance,/Previous rules · 1\/1 wins/);
    assert.match(performance,/Top four added \$134.00/);
    assert.match(performance,/−\$50.00/);
    await fits(history);
    await page.evaluate(()=>endDemo());
    assert.deepEqual(errors,[]);
    await page.close();
  }
  console.log(engine+' Artificial replay checks passed');
  const {page,view,sheet,errors,click,fits}=await mobileFixture(browser,390,'dark','2026-11-09T14:30:00Z');
  const bot=view.locator('.bot-view'),header=page.locator('#bar'),note=bot.locator('.bot-note');
  const ledger=()=>page.evaluate(()=>JSON.parse(localStorage['pf:practice']));
  await page.evaluate(async()=>{
    const {store}=await import('./js/core.js');
    store.state.key='fixture';
    localStorage['pf:premarket']=JSON.stringify({version:1,at:Date.parse('2026-11-09T13:56:00Z'),days:20,active:5000,compared:100,missing:0,
      picks:[{symbol:'TEST',samples:20,total:8000000,average:8000000,volume:1000000,atr:4}],pending:[]});
    window.WebSocket=class {
      constructor(){this.readyState=1;queueMicrotask(()=>this.onopen());}
      send(packet){
        const {type,symbol}=JSON.parse(packet);
        if(type==='subscribe'&&symbol==='TEST') window.tape=this;
      }
      close(){this.readyState=3;}
    };
    window.printStock=(prices,v)=>tape.onmessage({data:JSON.stringify({type:'trade',data:prices.map(p=>({p,s:'TEST',t:Date.now(),v}))})});
  });
  await page.locator('[data-tab=trade]').click();
  await click('Artificial',header);
  await click('Start live bot',bot);
  await bot.getByText(/1 stock.*9 AM report/).waitFor();
  await page.waitForFunction(()=>window.tape?.readyState===1);
  const tick=async(i,prices,v=2500)=>{
    const stamp=Date.parse('2026-11-09T14:30:00Z')+i*60000;
    // Advance with a heartbeat between minutes. Jumping 60 seconds with
    // no packets can trigger the stream's real 45-second disconnect timer
    // between setting the fixture time and sending the next trade.
    if(i>0&&Number.isInteger(i)){
      await page.clock.setFixedTime(new Date(stamp-30000));
      await page.evaluate(()=>tape.onmessage({data:JSON.stringify({type:'ping'})}));
    }
    await page.clock.setFixedTime(new Date(stamp));
    await page.evaluate(([prices,v])=>printStock(prices,v),[prices,v]);
  };
  for(let i=0;i<15;i++){
    const c=100+i*.16;
    await tick(i,[c-.12,c-.19,c+.04,c],i===14?5000:2500);
  }
  await tick(15,[102.24]);
  await note.getByText(/Checking the next trade/).waitFor();
  assert.equal((await ledger()).artificial.book.fills.length,0);
  await tick(15.01,[102.25]);
  await note.getByText('Buy · TEST').waitFor();
  const open=(await ledger()).artificial.book;
  assert.ok(open.positions['stock:TEST'].qty>0&&open.cash>=0);
  assert.deepEqual((await ledger()).live.book.fills,[]);
  await tick(15.02,[99.75]);
  await note.getByText('Sell · TEST').waitFor();
  const book=(await ledger()).artificial.book;
  assert.ok(book.realized<0);
  await bot.getByText('Performance',{exact:true}).click();
  // The native details toggle event renders the summary after click returns.
  const track=bot.locator('.bot-track');
  await track.getByText(/0 of 1 profitable/).waitFor();
  assert.match(await track.innerText(),/Breakout · 0\/1 wins/);
  assert.match(await track.innerText(),/at least five closed trades/);
  assert.equal(await bot.getByLabel('Replay entry rule').isVisible(),false);
  assert.deepEqual(book.positions,{});
  await click('Stop & exit',bot);
  assert.equal(await bot.getByRole('button',{name:'Start live bot'}).isEnabled(),false);
  await click('Live',header);
  await view.locator('.pt-account').waitFor();
  assert.equal(await sheet.isVisible(),false);
  assert.equal((await ledger()).live.book.fills.length,0);
  assert.deepEqual(errors,[]);
  await fits(view);
  console.log(engine+' Artificial live checks passed');
  const n=Date.parse('2026-11-06T14:30:00Z');
  const values=Array.from({length:390},(_,i)=>({datetime:new Date(n+60000*i).toISOString().slice(0,19).replace('T',' '),
    open:100,close:100,high:101,low:99,volume:10000}));
  let requested=0;
  await page.route('https://api.twelvedata.com/time_series?*',route=>{
    requested++;
    return route.fulfill({json:{values:requested===1?values.slice(1):values}});
  });
  await page.evaluate(async()=>{(await import('./js/core.js')).store.state.chartKey='fixture';});
  await click('Artificial',header);await click('Historical',bot);
  await bot.getByRole('button',{name:'Pause'}).waitFor();
  await bot.getByText('Another trading day').click();
  await bot.getByLabel('US session date').fill('2026-11-06');
  await click('Load day',bot);
  await bot.getByText(/Session incomplete/).waitFor();
  assert.ok(await bot.getByRole('button',{name:'Play'}).isEnabled());
  await click('Load day',bot);
  await bot.getByText(/continue from stock 8/).waitFor();
  assert.equal(requested,8);
  await page.clock.setFixedTime(new Date('2026-11-09T14:47:00Z'));
  await click('Load day',bot);
  await page.waitForFunction(()=>document.querySelector('.bot-view select')?.value==='download');
  await click('Next trade',bot);
  assert.match(await bot.innerText(),/Complete · 0 closed/);
  assert.equal(requested,9);
  assert.deepEqual(errors,[]);
  await fits(view);
  console.log(engine+' Artificial custom date checks passed');
} finally {await browser.close();}
