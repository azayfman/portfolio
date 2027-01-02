import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

// Synthetic portfolio, browser-local routes only.
export async function mobileFixture(browser,width=320,colorScheme='light',fixedTime=null,{desktop=false}={}) {
  const page = await browser.newPage({colorScheme,locale:'en-US',timezoneId:'America/New_York',viewport:{width,height:740},isMobile:!desktop,hasTouch:!desktop,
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
  await page.addInitScript(fixedTime=>{
    const stamp=fixedTime ? Date.parse(fixedTime) : Date.now();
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
      'date,symbol,asset,quantity,basis_usd\n'+new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,10)+',AAPL,stock,'+(reads++?5:6)+','
    ],'export.csv')}];
    Object.defineProperty(navigator,'vibrate',{value:ms=>window.pulses.push(ms)});
    const day = 86400000, end = Math.floor(stamp/day)*day;
    const symbols = ['AAPL','MSFT','QQQ','SPY'];
    const trades = [{k:'buy',n:8,p:95,d:end-150*day},{k:'sell',n:2,p:110,d:end-70*day}];
    localStorage['pf:state'] = JSON.stringify({v:3,tab:'portfolio',range:'1Y',cover:true,hideUnits:true,haptics:true,
      items:symbols.map((symbol,i)=>({symbol,type:'stock',trades:i?[]:trades}))});
    localStorage['pf:quotes'] = JSON.stringify({'stock:AAPL':{price:100,prev:98,at:stamp,fetchedAt:stamp}});
    localStorage['pf:history'] = JSON.stringify(Object.fromEntries(symbols.map((symbol,i)=>['stock:'+symbol,{
      points:Array.from({length:250},(_,j)=>[end-(250-j)*day,100+Math.sin(j/(3+i))*5]),fetchedAt:stamp}])));
    localStorage['pf:facts'] = JSON.stringify({'stock:AAPL':{ownership:[['4',end/day-5,320193,'0001140361-26-049485']],reports:[end-5*day],dividends:[[end-25*day,1]]}});
  },fixedTime);
  if (fixedTime) await page.clock.setFixedTime(new Date(fixedTime));
  await page.goto('http://localhost/portfolio/');
  const sheet = page.locator('#sheet'), view = page.locator('#view');
  const click = (name,root=sheet)=>root.getByRole('button',{name,exact:true}).click();
  const fits = async root=>{
    const {overflow,tiny}=await root.evaluate(el=>({
      overflow:el.scrollWidth>el.clientWidth+1,
      tiny:[...el.querySelectorAll('input:not([type=checkbox],[type=radio],[type=range],[type=file]),select,textarea')]
        .filter(field=>field.getClientRects().length&&parseFloat(getComputedStyle(field).fontSize)<16)
        .map(field=>field.id||field.name||field.getAttribute('aria-label')||field.tagName)
    }));
    assert.ok(!overflow,'horizontal overflow');
    assert.deepEqual(tiny,[],'small controls can trigger Safari focus zoom');
  };
  return {page,sheet,view,click,fits,errors,root};
}
