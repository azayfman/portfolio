import {hasLock,screenLock,watchLock} from './lock.js';
import {account, accountKey, disk} from './accounts.js';
// Starts the app: the frame around the screens, moving between them, and catching up when a connection returns.
import {$, app, applyTheme, backfill, line, news, online, statusText, store, sync, toast, visible, wake} from './core.js';
import {drawCharts, enter, glide, pullToRefresh, spot} from './motion.js';
import {followUpdates} from './updates.js';
import {refreshSheet} from './sheet.js';
import {portfolioView} from './portfolio.js';
import {checkTargets, watchlistView} from './watchlist.js';
import {pulse} from './pulse.js';
import {newsView} from './stories.js';

// The visible page should not wait on statements, stock research, import
// parsers or screener controls. A later click supersedes a pending open.
const imports = {
  settings:()=>import('./settings.js'), screener:()=>import('./screener.js'),
  stock:()=>import('./stock.js'), insights:()=>import('./insights.js'),
  strategy:()=>import('./strategy-view.js'), outlook:()=>import('./forecast.js')
};
const modules=Object.create(null);
let request=0;
async function load(name, quiet=false) {
  try { return modules[name]??=await imports[name](); }
  catch {
    if(!quiet) toast('Could not open this screen. Reconnect and reload the app.');
    return null;
  }
}
function openPanel(name,action,...args) {
  const id=++request;
  if (modules[name]) return modules[name][action](...args);
  const sheet=$('sheet'), prior=sheet.firstElementChild;
  load(name).then(m=>{
    if (m&&id===request&&prior===sheet.firstElementChild&&!$('privacy-cover')) m[action](...args);
  });
}
app.strategyBoard=scope=>openPanel('strategy','strategyBoard',scope);
for (const action of ['openItem','openAdd','openCash']) {
  app[action]=(...args)=>openPanel('stock',action,...args);
}

// Keep the simulator and its minute-bar pack off the portfolio startup path.
let activePractice;
const tradeStyles = new Map();
function tradeStyle(file) {
  if (!tradeStyles.has(file)) {
    tradeStyles.set(file,new Promise((resolve,reject)=>{
      const link=document.createElement('link');
      link.rel='stylesheet';
      link.href='css/'+file+'.css';
      link.onload=()=>resolve();
      link.onerror=()=>{tradeStyles.delete(file);link.remove();reject(Error('Missing '+file));};
      document.head.append(link);
    }));
  }
  return tradeStyles.get(file);
}
function practiceView(){
  const slot=document.createElement('div');
  slot.textContent='Opening Trade…';
  slot.setAttribute('role','status');
  Promise.all([
    import('./practice.js'),import('./practice-view.js'),
    ...['practice','practice-chart','practice-stats','practice-market'].map(tradeStyle)
  ]).then(([module,{workspace}])=>{
    if(!slot.isConnected||tab!=='trade') return;
    activePractice=module;
    slot.replaceWith(...module.practiceView(workspace));
  }).catch(()=>{
    slot.textContent='Trade could not load. Reconnect and reload the app.';
  });
  return [slot];
}

const wide = matchMedia('(min-width: 1000px)');
function renderPulse(){
  if (wide.matches && tab !== 'trade') place($('pulse'), pulse(tab));
  else if ($('pulse').childNodes.length) $('pulse').replaceChildren();
}
// Resizing the window must leave forms, chart selections and focus intact.
wide.addEventListener('change', renderPulse);
const TITLES = {portfolio: 'Portfolio', watchlist: 'Watchlist', screener: 'Screener', trade: 'Trade', outlook: 'Outlook', news: 'News', settings: 'Settings'};
const VIEWS = {portfolio: portfolioView, watchlist: watchlistView, screener: ()=>modules.screener.screenerView(), trade: practiceView, outlook: ()=>modules.outlook.outlookView(), news: newsView, settings: ()=>modules.settings.settingsView()};
const bar = $('tabs').firstElementChild, tabButton = name => bar.querySelector(`[data-tab=${name}]`), places = new Map(); // how far down each screen was
const landing = store.state.landing || store.state.tab;
let tab = Object.hasOwn(TITLES,landing) ? landing : 'watchlist', drawn = null;
if (/^#screener/i.test(location.hash) && (await load('screener'))?.readScanLink()) tab='screener';
if (['#premarket','#artificial'].includes(location.hash)) tab='trade';
if (store.damaged) tab='settings';
if (imports[tab]&&!await load(tab)) tab='watchlist';

const finder=$('find-symbol');
finder.onclick=()=>openPanel('stock','findSymbol');
document.addEventListener('keydown',event=>{
  if(event.key!=='/'||event.defaultPrevented||event.repeat||event.isComposing||
     event.ctrlKey||event.altKey||event.metaKey||!finder.getClientRects().length||
     event.target.closest?.('input,textarea,select,[contenteditable]')||
     document.querySelector('dialog[open],.viewer.expanded,.pc-expanded')) return;
  event.preventDefault();
  finder.click();
});

// ---- progress and updates ----
let updating = null, updated = false; // how much of a new version has arrived, and whether one is waiting to be used
const noteReady = () => toast('New version ready', 'Reload', () => location.reload());
function showProgress(worked = sync.status === 'live') {
  if (updating !== null) line(updating, 'Downloading a new version of the app');
  else line(sync.progress, 'Updating prices', worked);
}

// Swaps in new pieces, leaving alone any that are the same as before, such as a search box being typed in.
function place(root, nodes) {
  const keep = new Set(nodes);
  for (const child of [...root.children]) if (!keep.has(child)) child.remove();
  let at = root.firstChild;
  for (const node of nodes) { if (node === at) at = at.nextSibling; else root.insertBefore(node, at); }
}

app.render = function render() {
  showProgress();
  const status = tab === 'screener' && !store.saveFailed && !store.damaged && !store.conflict ? modules.screener.scanStatus()
    : {tone: store.saveFailed ? 'unreachable' : sync.status, text: statusText()};
  if ($('status').dataset.tone!==status.tone) $('status').dataset.tone = status.tone;
  if ($('status-text').textContent !== status.text) $('status-text').textContent = status.text;
  checkTargets();
  renderPulse();
  if (tab !== 'screener') refreshSheet();
  // Settings holds a text box, so a price arriving must not redraw it.
  if ((tab === 'settings'||tab === 'trade') && drawn === tab) return;
  const view = $('view'), same = drawn === tab;
  if (view.querySelector('[data-busy], .viewer.expanded')) return; // a chart is being read or a row moved; it asks for a redraw when done
  const focus = same && view.contains(document.activeElement) ? [...view.querySelectorAll('button, a')].indexOf(document.activeElement) : -1;
  const slid = new Map([...view.querySelectorAll('.chips')].map(g => [g.getAttribute('aria-label'), g.scrollLeft])), unfolded = same ? [...view.querySelectorAll('details[id][open]')].map(d => d.id) : [];
  if (!same) {
    $('title').textContent = account && tab === 'portfolio' ? account.name : TITLES[tab];
    $('add').hidden = tab === 'trade' || tab === 'settings' || tab === 'news' || tab === 'screener';
    for (const b of bar.children) {
      if (b.dataset.tab===tab) b.setAttribute('aria-current','page');
      else b.removeAttribute('aria-current');
    }
    view.dataset.screen = tab;
  }
  place(view, VIEWS[tab]().filter(Boolean));
  if (tab === "portfolio") {
    const tools = document.createElement("button");
    tools.className = "secondary wide";
    tools.textContent = "Performance, cash & goals";
    tools.onclick = ()=>openPanel('insights','openInsights');
    view.append(tools);
  }
  if (tab === 'screener') refreshSheet();
  for (const id of unfolded) { const d = document.getElementById(id); if (d) d.open = true; }
  if (focus >= 0) view.querySelectorAll('button, a')[focus]?.focus({preventScroll: true});
  if (same) for (const g of view.querySelectorAll('.chips')) g.scrollLeft = slid.get(g.getAttribute('aria-label')) ?? 0;
  drawn = tab;
};

function markTab() { tabButton(tab).prepend($('tab-thumb')); }
app.go = function go(next, setting = null) {
  const id=++request;
  if (imports[next]&&!modules[next]) {
    load(next).then(m=>{if(m&&id===request) go(next,setting);});
    return;
  }
  if (next === tab) { scrollTo({top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'}); return; }
  const order = Object.keys(TITLES), side = Math.sign(order.indexOf(next) - order.indexOf(tab)), from = spot(tabButton(tab));
  places.set(tab, scrollY);
  if ((tab === 'screener' && location.hash.startsWith('#screener')) || (tab === 'trade' && ['#premarket','#artificial'].includes(location.hash))) history.replaceState(null, '', location.pathname + location.search);
  if (tab === 'trade') activePractice?.leavePractice();
  tab = next;
  modules.settings?.unfold(setting);
  store.set({tab});
  drawCharts();
  app.render();
  scrollTo(0, setting ? 0 : places.get(tab) ?? 0);
  if (setting) $(`set-${setting}`)?.scrollIntoView({block: 'nearest'});
  markTab();
  glide(tabButton(tab), from);
  enter($('view'), $('title'), side);
};

$('add').addEventListener('click', ()=>app.openAdd());
function refresh() {
  if (tab !== 'screener') return wake();
  if (online()) news.run(true);
  return modules.screener.refreshScan(true);
}
$('status').addEventListener('click', refresh);
$('tabs').addEventListener('click', e => { const b = e.target.closest('button[data-tab]'); if (b) app.go(b.dataset.tab); });
// The header only takes on an edge once something is under it.
addEventListener('scroll', () => $('bar').toggleAttribute('data-over', scrollY > 6), {passive: true});
pullToRefresh($('pull'), refresh);

addEventListener('online', wake);
addEventListener('offline', () => { backfill.stop(); news.stop(); sync.offline(); });
// iOS freezes a web app in the background, so catch up when it is opened again.
const reopened = () => {
  if (!visible()) return;
  if (updated) noteReady(); else checkForUpdate();
  if (!(sync.status === 'live' && Date.now() - store.state.syncedAt < 10_000)) wake();
};
document.addEventListener('visibilitychange', reopened);
addEventListener('pageshow', e => { if (e.persisted) reopened(); });

// Skip background work while hidden, including queued checks from a
// short visit. Opening Outlook or a stock uses this same module.
let estimateTimer;
async function keepEstimates() {
  if (!visible() || !store.state.items.length) return;
  const forecast=await load('outlook',true);
  if (visible()) forecast?.keepEstimates();
}
function scheduleEstimates() {
  clearTimeout(estimateTimer);
  if (visible()) estimateTimer=setTimeout(keepEstimates,20_000);
}

function warnConflict() {
  if (store.damaged || $('conflict')) return;
  store.conflict = true;
  const dialog = document.createElement('dialog');
  dialog.id = 'conflict';
  dialog.setAttribute('aria-label', 'Portfolio updated elsewhere');
  const reload = document.createElement('button');
  reload.textContent = 'Reload latest portfolio';
  reload.className = 'primary wide';
  reload.onclick = () => location.reload();
  dialog.append('Another tab changed this portfolio. Editing here has paused to protect those changes. Reloading discards unsubmitted input.', reload);
  document.body.append(dialog);
  dialog.addEventListener('cancel', e => e.preventDefault());
  dialog.showModal();
}
store.onBlocked = warnConflict;
store.onEditSaved = () => $('save-error')?.remove();
store.onSaveError = (message = 'Change not saved. Check device storage and try again.') => {
  const sheet = $('sheet');
  if (!sheet.open) { toast(message); return; }
  let note = $('save-error');
  if (!note) {
    note = document.createElement('p');
    note.id = 'save-error';
    note.className = 'error';
    note.setAttribute('role','alert');
    sheet.querySelector('.sheet-top').after(note);
  }
  note.textContent = message;
};
addEventListener('storage', e => {
  if (e.key !== accountKey('pf:state') || !store.outdated()) return;
  const sheet = $('sheet'), editing = sheet.open ? sheet.itemId : null;
  const previous = new Set(store.state.items.map(i => i.id));
  if ((sheet.open && !editing) || tab === 'settings' || $('view').querySelector('[data-busy]') ||
      !store.acceptItems(editing)) return warnConflict();
  app.render();
  if (store.state.items.some(i => !previous.has(i.id) && !store.quotes[i.id]) && visible()) wake();
});
// A separate top-layer dialog also covers temporarily revealed sheets and
// expanded charts. Leave unsaved forms intact through backgrounding.
function cover() {
  const locked=!!disk.verify || hasLock();
  if (!store.state.cover && !locked) return;
  const existing=$('privacy-cover');
  if (existing) {
    if (locked) screenLock(existing,disk.verify);
    return;
  }
  const dialog = document.createElement('dialog');
  dialog.id = 'privacy-cover';
  dialog.setAttribute('aria-label','Portfolio hidden');
  const resume = document.createElement('button');
  resume.className = 'primary';
  resume.textContent = 'Return to portfolio';
  resume.onclick = () => { dialog.close(); dialog.remove(); };
  dialog.addEventListener('cancel',e=>e.preventDefault());
  if (locked) screenLock(dialog,disk.verify);
  else dialog.append(resume);
  document.body.append(dialog);
  dialog.showModal();
}
function hide() {
  store.flushPrices();
  cover();
}
document.addEventListener('visibilitychange',()=>{ if (!visible()) hide(); });
addEventListener('pagehide',hide);
if (!disk.verify) watchLock(cover);
else if (!visible()) cover();
if (store.damaged) modules.settings?.unfold('backup');
if (store.state.autoHide && !store.damaged) store.set({hidden: 'all'});
applyTheme();
drawCharts();
app.render(); // saved prices first, before any network
markTab();
// Restore open orders even when the first screen is Portfolio.
function hasLiveOrders(){
  try{
    const saved=disk.getItem('pf:practice');
    if(!saved) return false;
    const root=JSON.parse(saved);
    if(Object.keys(root.artificial?.book.positions??{}).length) return true;
    return [root,...(root.others??[])].some(({live:{book}})=>
      book.orders.length||book.alerts?.length||Object.keys(book.positions).length);
  }catch{
    // Let the account reader report damage, without overwriting the original.
    return true;
  }
}
if(hasLiveOrders()){
  import('./practice.js').then(m=>{activePractice=m;m.resumeTrading();}).catch(e=>toast(e.message));
}
wake();
scheduleEstimates();
setInterval(keepEstimates, 30 * 60_000);
document.addEventListener('visibilitychange',scheduleEstimates);
navigator.storage?.persist?.().catch(() => {});
const checkForUpdate = followUpdates({
  onProgress(part, worked) { updating = part; showProgress(worked); },
  onReady() { updated = true; noteReady(); },
});
