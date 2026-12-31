import {el,button} from './core.js';

const tag='pf-public-journal';
export function rumorAlerts() {
  const info=text=>el('p',{class:'fine'},text);
  if (!('Notification' in window) || !('serviceWorker' in navigator) ||
      !('periodicSync' in (window.ServiceWorkerRegistration?.prototype ?? {})))
    return info('This browser does not support periodic background checks. Open Rumors to check for new reports.');
  const status=el('p',{role:'status',class:'fine'});
  const toggle=button('Checking support…',change);
  toggle.disabled=true;
  let registration, enabled;
  async function load() {
    try {
      registration=await navigator.serviceWorker.ready;
      enabled=(await registration.periodicSync.getTags()).includes(tag);
      toggle.textContent=enabled?'Stop rumor notifications':'Enable rumor notifications';
      toggle.disabled=false;
    } catch {status.textContent='Periodic checks are unavailable here.';toggle.hidden=true;}
  }
  async function change() {
    toggle.disabled=true;
    const cacheName='pf-journal-notices', url=new URL('journal-notice',registration.scope).href;
    try {
      if (enabled) {
        await registration.periodicSync.unregister(tag);
        await caches.delete(cacheName);
        status.textContent='Background checks stopped.';
      } else {
        if (await Notification.requestPermission()!=='granted') {
          status.textContent='Notifications are disabled in browser settings.';
          return;
        }
        const cache=await caches.open(cacheName);
        await cache.put(url,new Response(String(Date.now())));
        await registration.periodicSync.register(tag,{minInterval:12*3600000});
        status.textContent='Checks enabled. Timing depends on the browser.';
      }
    } catch {status.textContent='Could not change background checks. Try the installed app and check permissions.';}
    finally {await load();}
  }
  load();
  return [info('Optional notifications for new unverified reports and follow-ups in the public journal. Applies to this browser across portfolios. No holdings or keys are sent. The browser may wait a day or longer or skip checks.'),
    toggle,status];
}

// An independent one-time alert. Never copy holdings, credentials, or the watchlist into a worker.
export function closingAlert(items,account,hidden) {
  if (!('Notification' in window) || !('serviceWorker' in navigator) ||
      !('periodicSync' in (window.ServiceWorkerRegistration?.prototype ?? {}))) return null;
  const tag='pf-close-'+(account?.id??'main');
  const message=el('p',{role:'status',class:'fine'});
  const select=el('select',{},items.filter(i=>i.type==='stock').map(i=>el('option',{value:i.symbol},i.symbol)));
  const side=el('select',{},el('option',{value:'above'},'At or above'),el('option',{value:'below'},'At or below'));
  const target=el('input',{type:'number',required:true,min:'0.000001',step:'any',inputmode:'decimal'});
  const start=el('button',{class:'secondary'},'Enable closing alert');
  const stop=button('Remove closing alert',async()=>{
    stop.disabled=true;
    try {
      await registration.periodicSync.unregister(tag);
      await cache.delete(url);
      await render();
    } catch {message.textContent='Could not remove the alert. Check browser permissions.';}
    finally {stop.disabled=false;}
  });
  const form=el('form',{hidden:true,onsubmit:async e=>{
    e.preventDefault();
    const record={symbol:select.value,side:side.value,price:target.valueAsNumber,since:Date.now()};
    start.disabled=true;
    try {
      if (await Notification.requestPermission()!=='granted') {
        message.textContent='Allow notifications to use this feature.';
        return;
      }
      if (!form.isConnected) return;
      await cache.put(url,new Response(JSON.stringify(record)));
      try {await registration.periodicSync.register(tag,{minInterval:12*3600000});}
      catch (e) {await cache.delete(url);throw e;}
      target.value='';
      await render();
    } catch {message.textContent='Could not schedule the alert. Check browser permissions and app installation.';}
    finally {start.disabled=false;}
  }},el('label',{},'Closing symbol',select),el('label',{},'Closing direction',side),
    el('label',{},'Closing price ($)',target),start);
  let cache,url,registration;
  stop.hidden=true;
  async function render() {
    const entry=await (await cache.match(url))?.json();
    stop.hidden=!entry;
    form.hidden=!!entry || !!hidden || !select.length;
    const status=entry?.split?'Stopped for a split. ':entry?.finished?'Target reached. ':'Watching. ';
    const detail=entry?.finished && !entry.split && Number.isFinite(entry.day)
      ? ' · $'+entry.close+' at close on '+new Date(entry.day).toISOString().slice(0,10) : '';
    message.textContent=entry ? status+(hidden?'':entry.symbol+' '+entry.side+' $'+entry.price+detail)
      : hidden?'Show amounts to set a closing alert.':select.length?'No closing alert set.':'Add a priced US stock first.';
  }
  const panel=el('details',{},el('summary',{},'Background closing alert'),el('div',{class:'inside stack'},
    el('p',{class:'fine'},'One separate alert per portfolio, starting next day. Checks US closes from the last seven days and records the first qualifying close. Browser scheduling can miss crossings. Stops after a hit or a reported split.'),
    el('p',{class:'fine'},'The symbol and threshold stay in local browser storage. Only the symbol goes to the public price source. Removing a holding or changing other alerts leaves this one active.'),
    message,form,stop));
  panel.addEventListener('toggle',async()=>{
    if (!panel.open) return;
    try {
      registration=await navigator.serviceWorker.ready;
      cache=await caches.open('pf-close-notices');
      url=new URL(tag,registration.scope).href;
      await render();
    } catch {message.textContent='Background checks unavailable.';}
  });
  return panel;
}
