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
