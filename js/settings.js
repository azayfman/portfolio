import {money} from './math.js';
import {portfolioReport} from './portfolio-report.js';
import {portfolioPDF} from './portfolio-pdf.js';
import {readSnapshot,writeSnapshot,snapshots} from './snapshots.js';
import {rumorAlerts} from './background.js';
import {lockSettings} from './lock.js';
// The Settings screen.
import {$, applyTheme, el, button, app, backfill, chips, dayName, link, online, store, sync, wake} from './core.js';
import {columns, importTrades, fidelityHeader, schwabHeader} from './import.js';
import {accounts, account, switchTo, addPortfolio, addEncryptedPortfolio} from './accounts.js';
import {protect, unlock} from './vault.js';
import {makeBackup, readBackup} from './store.js';
import {OUTLETS, outletOn} from './news.js';

function encryptedForm() {
  if (!navigator.locks || !crypto.subtle) return null;
  const name=el('input',{required:true,maxlength:32,autocomplete:'off'});
  const password=el('input',{type:'password',autocomplete:'new-password',required:true,minlength:12});
  const again=el('input',{type:'password',autocomplete:'new-password',required:true,minlength:12});
  const message=el('p',{role:'status',class:'fine'});
  const submit=el('button',{class:'secondary'},'Create encrypted portfolio');
  return el('details',{},el('summary',{},'New encrypted portfolio'),
    el('form',{onsubmit:async e=>{
      e.preventDefault();
      if (password.value!==again.value) {message.textContent='Passwords must match.';return;}
      submit.disabled=true;
      const secret=password.value;
      password.value=again.value='';
      try {await addEncryptedPortfolio(name.value.trim(),secret);}
      catch {message.textContent='Check for duplicate names or insufficient storage. Use a unique portfolio name.';}
      finally {submit.disabled=false;}
    }},el('p',{class:'fine'},'Starts empty. Restore a protected backup inside it to copy holdings. Existing portfolios stay unchanged. Use at least 12 characters and keep the password safe. It cannot be recovered.'),
      el('p',{class:'fine'},'The name is public to this browser. Holdings, keys, alerts and local recovery records are encrypted at rest. Chart history reloads on each launch. Wait for saving to finish before closing. Keep a separate protected backup.'),
      el('label',{},'Encrypted portfolio name',name),el('label',{},'New portfolio password',password),
      el('label',{},'Confirm portfolio password',again),submit,message));
}

function keyForm(id, label, value, save) {
  const input = el('input', {id, type: 'password', autocomplete: 'new-password', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', placeholder: 'Paste your key'});
  input.value = value;
  const said = el('p', {class: 'fine', role: 'status'});
  const form = el('form', {onsubmit: async event => {
    event.preventDefault();
    const key = input.value.trim();
    said.textContent = !key ? 'Key removed.' : online() ? 'Checking the key.' : 'Saved. It will be used when you connect.';
    const result = await save(key);
    if (result === false) { said.textContent = 'Could not save the change. Check device storage and retry.'; return; }
    if (!form.isConnected) return;
    if (key && online()) said.textContent = result;
    const state = form.closest('.setting').querySelector('summary small');
    state.textContent = !key ? 'Off' : /refused/.test(result) ? 'Key refused' : 'Key added';
  }}, el('label', {for: id}, label), input, el('button', {class: 'primary'}, 'Save key'));
  const reveal = el('input', {type: 'checkbox', onchange: e => { input.type = e.target.checked ? 'text' : 'password'; }});
  return [form, el('label', {class: 'toggle'}, 'Reveal key', reveal), said];
}

async function saveQuoteKey(key) {
  if (!store.set({key})) return false;
  sync.problems = {};
  await wake();
  const stocks = store.state.items.filter(i => i.type === 'stock').map(i => sync.problems[i.id]);
  if (stocks.includes('key')) return 'Finnhub refused this key. Check that all of it was copied.';
  if (stocks.includes('denied')) return 'Saved. This plan lacks access to one or more quotes.';
  if (stocks.includes('limit')) return 'Saved. Rate limit reached, verification pending.';
  if (stocks.includes('network')) return "Saved, but Finnhub can't be reached right now.";
  return !stocks.length || stocks.every(Boolean) ? 'Saved. No live quote verified yet.' : 'Saved. Stock prices are working.';
}

async function saveChartKey(chartKey) {
  if (!store.set({chartKey})) return false;
  backfill.reset();
  await backfill.run();
  if (backfill.problem === 'key') return 'Twelve Data refused this key. Check that all of it was copied.';
  if (backfill.problem === 'limit') return 'Saved. Verification pending because the rate limit was reached.';
  if (backfill.problem === 'denied') return 'Saved. This plan lacks chart access.';
  if (backfill.problem === 'network') return "Saved, but Twelve Data can't be reached right now.";
  return 'Saved. Charts load a few at a time.';
}

async function saveBackup(said, password = '') {
  if (account?.encrypted && !password &&
      !confirm('Export a readable file without password protection? Cancel to use Protected backup instead.')) return;
  const changed = store.state.changed, text = makeBackup(store.state);
  let contents;
  try { contents = password ? await protect(text, password) : text; }
  catch { said.textContent = 'Could not encrypt this file. No unprotected copy was created.'; return; }
  const name = 'portfolio-' + new Date().toISOString().replace(/[:.]/g, '-') + (password ? '.protected' : '') + '.json';
  const file = new File([contents], name, {type: 'application/json'});
  if (await offerFile(file)) {
    store.set({backedUp: {at: Date.now(), changed}});
    said.textContent = 'Export requested. Check that the file was saved before removing the app.';
  }
}

async function offerFile(file) {
  try {
    // On a phone the share sheet offers "Save to Files".
    if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({files:[file]})) {
      await navigator.share({files:[file]});
      return 'shared';
    }
  } catch (error) {
    if (error.name === 'AbortError') return null;
  }
  const url = URL.createObjectURL(file);
  el('a', {href:url,download:file.name}).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return 'download';
}

function reportControls() {
  const result = el('p',{role:'status',class:'fine'});
  const save = button('Export PDF',async()=>{
    result.textContent = '';
    if (store.damaged) {
      result.textContent = 'Saved data could not be read. Recover your portfolio under Backup before exporting.';
      return;
    }
    if ((store.state.hidden || account?.encrypted) &&
        !confirm('Export all holdings, amounts and activity in a readable PDF without password protection?')) return;
    save.disabled = true;
    try {
      const now = Date.now(), report = portfolioReport(store);
      if (!report) {
        result.textContent = 'Add a holding, transaction or cash balance to create a report.';
        return;
      }
      const name = 'portfolio-report-'+new Date(now).toISOString().slice(0,10)+'.pdf';
      const file = new File([portfolioPDF(report,now)],name,{type:'application/pdf'});
      const sent = await offerFile(file);
      result.textContent = sent==='download' ? 'Check your downloads for '+name+'.' :
        sent ? 'PDF shared. Check your chosen destination.' : 'Export canceled.';
    } catch {
      result.textContent = 'Could not export the report. Check your device storage and try again.';
    } finally {
      save.disabled = false;
    }
  },'primary');
  return [el('p',{},'Review holdings, gains, cash and the full transaction history for '+(account?.name || 'Main')+', including positions you sold.'),
    el('p',{class:'fine'},'Created on this device using saved prices. The PDF shows all amounts and has no password. Keep it private.'),
    save,result];
}

function restore(found, said) {
  if (!found) { said.textContent = "That file isn't a backup from this app or contains invalid records. Nothing was changed."; return; }
  const list = n => n + (n === 1 ? ' symbol' : ' symbols');
  const trades = found.items.reduce((n, item) => n + item.trades.length, 0);
  const totals = found.preview;
  const preview = totals && !store.state.hidden ? [
    list(totals.symbols), 'Purchases including fees '+money(totals.buy),
    'Net sales '+money(totals.sell), 'Dividends '+money(totals.dividend),
    'Fees already included '+money(totals.fees),
    'Net cash flow '+money(totals.sell + totals.dividend - totals.buy), '', ''
  ].join('\n') : '';
  const prompt = found.count ? preview + (found.matched ? 'Skipping '+found.matched+' matching Robinhood rows. Identical fills can be separate trades. Check the report before accepting. ' : '') + (found.ignored ? 'Skipped '+found.ignored+' estimates or market events. ' : '') +
      (found.schwab || found.fidelity ? (found.fidelity?'Fidelity':'Schwab')+' USD activity. Check same-day execution order. Fees checked against net amounts. ' : found.broker ? 'Robinhood USD activity. Check same-day execution order. Fees inferred from net amounts. ' : '') +
      (found.payments ? 'A recorded cash dividend uses the payment date and turns off dividend estimates for each affected symbol. ' : '') +
      (found.reinvested ? 'Includes completed reinvestments. ' : '') + 'Append ' + found.count + ' transactions in file order? ' + (store.state.cashLedger ? 'Automatic cash will update. ' : 'Cash stays separate. ') + 'A recovery copy will be kept.' : 'Replace ' + list(store.state.items.length) + ' and settings with ' + list(found.items.length) +
      (store.state.hidden ? '' : ' and ' + trades + ' activity entries') + '? A local recovery copy will be kept.';
  if (!confirm(prompt)) return;
  if (!store.restoreBackup(found)) { said.textContent = 'Restore stopped. Reload if another tab changed your data, or free device storage.'; return; }
  applyTheme();
  said.textContent = found.count ? 'Imported ' + found.count + ' transactions.' : 'Restored ' + list(found.items.length) + '. Reopen Settings to refresh its controls.';
  sync.wake();
}

function folderSync(password,again,said) {
  if (typeof window.showDirectoryPicker!=='function') return null;
  const result=el('p',{role:'status',class:'fine'});
  const pick=el('select',{'aria-label':'Saved snapshot'});
  const clear=()=>{password.value=again.value='';};
  let directory,files=[];
  async function list() {
    files=await snapshots(directory);
    pick.replaceChildren(...files.map((file,i)=>el('option',{value:String(i)},
      new Date(Number(file.name.slice(10,23))).toLocaleString()+' · '+file.name.slice(24,30))));
    pull.disabled=pick.disabled=!files.length;
  }
  const connect=button('Choose synced folder',async()=>{
    try {
      directory=await window.showDirectoryPicker({mode:'readwrite'});
      await list();
      result.textContent=directory.name+' · '+files.length+' encrypted snapshots';
      actions.hidden=false;
      connect.hidden=true;
    } catch(e) {
      if(e.name!=='AbortError') result.textContent='Folder access unavailable. Use an encrypted file instead.';
    }
  });
  const push=button('Save new snapshot',async()=>{
    const key=password.value;
    if (key.length<12 || key!==again.value) {
      result.textContent='Enter matching backup passwords of at least 12 characters above.';
      return;
    }
    if (!confirm('Write a new encrypted snapshot to '+directory.name+'? Your folder provider may upload it.')) return;
    clear();
    const changed=store.state.changed;
    actions.disabled=true;
    try {
      await writeSnapshot(directory,makeBackup(store.state),key);
      await list();
      store.set({backedUp:{at:Date.now(),changed}});
      result.textContent='Verified the local file. Check your folder provider for upload status.';
    } catch {result.textContent='Could not verify the new snapshot. Keep your earlier files.';}
    finally {actions.disabled=false;}
  });
  const pull=button('Review selected snapshot',async()=>{
    const key=password.value;
    if (!key) {result.textContent='Enter the backup password above.';return;}
    clear();
    actions.disabled=true;
    const changed=store.state.changed;
    try {
      const text=await readSnapshot(files[Number(pick.value)],key);
      if (!actions.isConnected || store.state.changed!==changed || store.outdated()) {
        result.textContent='Portfolio changed. Review the snapshot again.';
        return;
      }
      result.textContent='';
      restore(readBackup(text),said);
    } catch {result.textContent='Could not unlock this snapshot. Check the password and file.';}
    finally {actions.disabled=false;}
  });
  const actions=el('fieldset',{class:'stack',hidden:true},push,pick,pull,button('Disconnect folder',()=>{
    directory=null;files=[];pick.replaceChildren();clear();
    actions.hidden=true;connect.hidden=false;result.textContent='';
  },'quiet'));
  return el('details',{},el('summary',{},'Use a synced folder'),el('div',{class:'inside stack'},
    el('p',{class:'fine'},'Choose a dedicated folder that your device syncs. Use one folder per portfolio. Enter the backup password above twice to save, once to restore. Every save creates a separate file. Restore replaces this portfolio after confirmation. Changes do not merge.'),
    connect,actions,result));
}

function backupControls(said) {
  const password = el('input', {type: 'password', autocomplete: 'new-password', placeholder: 'At least 12 characters', 'aria-label': 'Backup password'});
  const again = el('input', {type: 'password', autocomplete: 'new-password', placeholder: 'Repeat to export', 'aria-label': 'Confirm backup password'});
  let updateRobinhood = false;
  const picker = el('input', {type: 'file', accept: '.json,application/json,.csv,text/csv', hidden: true, onchange: async () => {
    const file = picker.files[0], update = updateRobinhood;
    picker.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      if (/\.csv$/i.test(file.name)) {
        try { restore(importTrades(text, store.state, store.facts, {updateRobinhood:update}), said); }
        catch (error) { said.textContent = error.message; }
        return;
      }
      if (update) { said.textContent='Choose a Robinhood CSV file.'; return; }
      const raw = JSON.parse(text);
      if (raw?.format === 'pf-encrypted-v1') {
        const key = password.value;
        password.value = again.value = '';
        if (!key) { said.textContent = 'Enter your password under Protected backup, then select the file again.'; return; }
        restore(readBackup(await unlock(raw, key)), said);
      } else restore(readBackup(text), said);
    } catch { said.textContent = 'Unreadable file or incorrect password. Nothing was changed.'; }
  }});
  function choose(update=false) {
    updateRobinhood=update;
    picker.accept=update ? '.csv,text/csv' : '.json,application/json,.csv,text/csv';
    picker.click();
  }
  const action = (text, onclick) => el('button', {type: 'button', class: 'secondary', onclick}, text);
  return [el('div', {class: 'pair-buttons'}, action('Save a backup', () => saveBackup(said)), action('Restore a backup', () => choose())),
    el('details', {}, el('summary', {}, 'Update from Robinhood'), el('div', {class:'inside'},
      el('p',{class:'fine'},'In Robinhood, request an account activity report under Reports and statements. Download the CSV for one account. This update runs on your device without signing in here.'),
      el('p',{class:'fine'},'Keep the nine original columns and only USD stock buys, sales, CDIV payments and completed reinvestments with their matching payments. Put same-day trades in execution order.'),
      el('p',{class:'fine'},'Matching rows are skipped. Check the preview against your report. Identical fills can look alike and corrections need manual review.'),
      action('Choose Robinhood CSV',()=>choose(true)))),
    el('details', {}, el('summary', {}, 'Import trade CSV'), el('div', {class:'inside'},
      el('p',{class:'fine'},'Use these seven columns in order. Enter transactions oldest first, with YYYY-MM-DD dates, stock or crypto, buy or sell, and USD prices. For dividend enter the amount as quantity and leave price and fee blank.'),
      el('code',{class:'csv-example'},columns+'\n2025-03-10,AAPL,stock,buy,2,210,0'),
      el('p',{class:'fine'},'Also accepts dated Activity exports and Robinhood activity CSVs with USD stock Buy, Sell and CDIV records. Include both the CDIV payment and any filled DRIP or Dividend Reinvestment buy within seven days for the same amount. Keep the original nine columns. Sort same-day fills in execution order. Estimates and splits in Activity exports are skipped. Duplicate or unsupported transactions stop the import.'),
      el('p',{class:'fine'},'Schwab USD equity exports use the eight columns below. Include only Buy, Sell, Cash Dividend, Qualified Dividend, Reinvest Dividend or Reinvest Shares rows. Use MM/DD/YYYY dates and include the matching dividend payment for each reinvestment.'),
      el('code',{class:'csv-example'},schwabHeader),
      el('p',{class:'fine'},'Fidelity USD stock history · Use one account, execution order within each day and only You Bought, You Sold, Dividend Received or Reinvestment rows. Remove footers and settlement fund activity.'),
      el('code',{class:'csv-example'},fidelityHeader),
      action('Choose trade CSV',()=>choose()))),
    el('details', {}, el('summary', {}, 'Protected backup'), el('div', {class: 'inside'},
      el('p', {class: 'fine'}, 'Enter a password twice to encrypt a new file. To open a protected file, enter it once and tap Restore a backup. Lost passwords cannot be recovered.'),
      password, again, action('Export encrypted file', () => {
        if (password.value.length < 12 || password.value !== again.value) { said.textContent = 'Enter matching passwords of at least 12 characters.'; return; }
        const key = password.value;
        password.value = again.value = '';
        saveBackup(said, key);
      }),folderSync(password,again,said))),
    action('Recover previous portfolio', () => {
      const copy = store.recovery;
      if (copy?.app !== 'portfolio') { said.textContent = 'No earlier restore available on this device.'; return; }
      restore(readBackup(JSON.stringify(copy)), said);
    }), picker, said];
}

function themePicker() {
  const box = el('div', {class: 'stack'});
  const draw = () => box.replaceChildren(el('b', {}, 'Light or dark'), chips('Light or dark', [['auto', 'Automatic'], ['light', 'Light'], ['dark', 'Dark']], store.state.theme, t => { store.set({theme: t}); applyTheme(); draw(); }));
  draw();
  return box;
}

function outletPicker() {
  const box = el('div', {}), count = () => OUTLETS.filter(o => outletOn(store.state.outlets, o.id)).length;
  const label = () => { $('outlets-on').textContent = `${count()} of ${OUTLETS.length} on`; };
  function draw() {
    box.replaceChildren(el('div', {class: 'switches'}, OUTLETS.map(o => el('label', {}, el('span', {}, o.name),
      el('input', {type: 'checkbox', checked: outletOn(store.state.outlets, o.id), onchange: event => {
        const outlets = {...store.state.outlets};
        if (event.target.checked === o.on) delete outlets[o.id]; else outlets[o.id] = event.target.checked;
        if (!store.set({outlets})) event.target.checked = !event.target.checked;
        label();
      }})))),
    el('button', {type: 'button', class: 'secondary', onclick: () => { store.set({outlets: {}}); draw(); label(); }}, 'Use the recommended sources'));
  }
  draw();
  return box;
}

const outletsOn = () => `${OUTLETS.filter(o => outletOn(store.state.outlets, o.id)).length} of ${OUTLETS.length} on`;

function starterList() {
  const missing = store.missingStarters();
  return [el('p', {}, 'Three broad funds, the ten largest US companies, the largest in each other sector, and the two largest coins. They were picked by size, not as a forecast of what will do best.'),
    missing ? el('button', {type: 'button', class: 'secondary', onclick: event => {
      if (!store.addStarters()) return;
      event.target.replaceWith(el('p', {class: 'fine', role: 'status'}, `Added ${missing} to your list.`));
      wake();
    }}, `Add the ${missing} you don't have`) : null];
}

let openSetting = null; // which one to unfold, when another screen leads here
export const unfold = id => { openSetting = id; };
function setting(id, title, state, ...content) {
  return el('details', {class: 'setting', id: `set-${id}`, open: openSetting === id},
    el('summary', {}, el('b', {}, title), el('small', {id: `${id}-on`}, state)), el('div', {class: 'inside'}, content));
}

export function settingsView() {
  const said = el('p', {class: 'fine', role: 'status'});
  const missing = store.missingStarters(), group = (title, ...settings) => el('section', {}, el('h2', {class: 'over'}, title), el('div', {class: 'list'}, settings));
  const preference = (label, key) => el('label', {class: 'toggle'}, label,
    el('input', {type: 'checkbox', checked: store.state[key], onchange: e => {
      if (!store.set({[key]: e.target.checked})) e.target.checked = !e.target.checked;
      applyTheme();
      app.render();
    }}));
  const accountName = el('input', {'aria-label':'New portfolio name', maxlength:32, placeholder:'Portfolio name'});
  const accountMessage = el('p',{class:'fine',role:'status'});
  const view = [
    group('Getting started',
      setting('guide', 'Set up your portfolio', 'Quick guide',
        el('p', {}, '1. Add a symbol to Watchlist and open it. Enter dated buys, sales and fees in execution order, or import a trade CSV under Backup.'),
        el('p', {}, '2. Compare Your position with your brokerage statement. Check splits and dividends before adding adjustments. Reconcile cash under Performance, cash & goals.'),
        el('p', {}, '3. Drag anywhere inside a chart to inspect prices. Pinch to zoom, use Fit to reset or switch to bars when price ranges are available.'),
        el('p', {}, '4. Review quote dates and alert targets. Alerts use observed prices while the app is open. Rumor headlines can be wrong or repeated.'),
        el('p', {}, '5. Save a protected backup outside the app. Each portfolio lives in this browser on this device.'))),
    group('Prices',
      setting('prices', 'Live stock prices', store.state.key ? 'Key added' : 'Off',
        el('p', {}, 'Without a key, most US stocks show their latest daily close, which is usually a day or two old. A free personal Finnhub key adds prices through the day, and covers more ETFs. ', link('https://finnhub.io/register', 'Get a key from Finnhub'), ', then paste it here.'),
        keyForm('key', 'Finnhub key', store.state.key, saveQuoteKey),
        el('p', {class: 'fine'}, 'Mutual funds and most non-US listings are not covered.')),
      setting('charts', 'Up-to-date stock charts', store.state.chartKey ? 'Key added' : 'Off',
        el('p', {}, 'Without a key, charts and estimates run up to the latest daily close. A free Twelve Data key keeps them current, and covers more ETFs. ', link('https://twelvedata.com/register', 'Get a key from Twelve Data'), '.'),
        keyForm('chart-key', 'Twelve Data key', store.state.chartKey, saveChartKey),
        preference('Use backup stock quotes','backupQuotes'),
        el('p',{class:'fine'},'With both keys set, send up to one stock symbol per minute to Twelve Data when Finnhub fails or lags. Uses your chart allowance.')),
      setting('coins', 'Crypto', 'On', el('p', {}, 'Coinbase supplies crypto prices and charts. No key needed.'))),
    group('Content',
      setting('outlets', 'News sources', outletsOn(),
        el('p', {}, 'The sources known for their own reporting start switched on. With a Finnhub key, news about your own stocks is added too.'), outletPicker()),
      setting('starters', 'Starter list', missing ? `${missing} not on your list` : 'All on your list', starterList())),
    group('Layout',
      setting('dashboard','Dashboard','Customize',
        el('label',{},'Open on launch',el('select',{onchange:e=>store.set({landing:e.target.value})},
          [['','Last screen'],['portfolio','Portfolio'],['watchlist','Watchlist'],['screener','Screener'],['trade','Trade'],['news','News'],['outlook','Outlook']].map(([value,label])=>el('option',{value,selected:value===store.state.landing},label)))),
        preference('Show holdings above the portfolio chart','holdingsFirst'),
        preference('Hide portfolio comparison with SPY','hideIndexCard'),
        preference('Show chart before purchase totals','chartFirst'),
        typeof navigator.vibrate === 'function' ? preference('Vibrate while scrubbing charts', 'haptics') : null,
        preference('Hide portfolio breakdown','hideBreakdown'),
        preference('Hide daily watchlist summary','hideBreadth'),
        el('p',{class:'fine'},'Wide-screen sidebar'),
        preference('Hide SPY chart','hideSpy'),
        preference('Hide biggest moves','hideMovers'),
        preference('Hide rumor watch','hideRumors'))),
    group('Look',
      el('div', {class: 'setting pad', id: 'set-look'}, themePicker(), preference('Compact lists', 'compact'), preference('Hide figures on launch', 'autoHide'),
        preference('Hide quantities in percentage view','hideUnits'),
        account?.encrypted ? el('p',{class:'fine'},'This encrypted portfolio requires its password after switching away.') :
        [preference('Cover app when switching away','cover'),
          el('p',{class:'fine'},'The cover keeps open forms in place until you tap to return. It does not authenticate you or encrypt device storage.')])),
    group('Your data',
      setting('journal-alerts','Rumor notifications','Background checks',rumorAlerts()),
      setting('lock','Screen lock','Password',lockSettings()),
      setting('accounts','Portfolios', account?.name || 'Main',
        el('p', {class:'fine'}, 'Each portfolio has its own holdings, settings, keys and backups on this device. Bookmark additional portfolios to open them directly.'),
        [{id:'',name:'Main'}, ...accounts()].filter(a=>a.id !== (account?.id || '')).map(a=>
          el('button',{type:'button',class:'secondary',onclick:()=>switchTo(a.id)},'Open '+a.name+(a.encrypted?' · Encrypted':''))),
        accountName, el('button',{type:'button',class:'secondary',onclick:()=>{
          try { if (!addPortfolio(accountName.value.trim())) accountMessage.textContent='Enter a new, unique portfolio name.'; }
          catch { accountMessage.textContent='Could not create a portfolio. Check available storage.'; }
        }},'Create empty portfolio'),accountMessage,encryptedForm()),
      setting('report', 'Portfolio report', 'PDF', reportControls()),
      setting('backup', 'Backup', store.state.backedUp ? `Last one ${dayName(store.state.backedUp.at)}` : 'Save or restore',
        el('p', {}, 'Removing the app from your Home Screen deletes everything, so keep a backup. It holds your list, amounts, notes and settings, not your keys. The app reminds you once a month if anything has changed.'),
        el('p', {class: 'fine'}, account?.encrypted ?
          'Local recovery copies are encrypted with this portfolio. Standard exports are readable. Restore replaces this portfolio, including cash and activity.' :
          'Standard files and local recovery copies are unencrypted. Restoring replaces this portfolio, including cash and activity.'),
        preference('Daily local copies before edits', 'archive'),
        el('p', {class:'fine'}, 'Keeps up to five previous days on this device. These copies also disappear if you clear app data.'),
        ...store.archives().map(copy => {
          try { return el('button', {type:'button', class:'secondary', onclick: () => restore(readBackup(copy), said)}, 'Restore snapshot · ' + JSON.parse(copy).saved.slice(0, 10)); }
          catch { return null; }
        }),
        backupControls(said))),
    el('p', {class: 'fine'}, 'Amounts and notes stay on this device unless you export or sync them. Price, search and news services receive symbols or search terms. Each key goes only to its own service.'),
    el('p', {class: 'fine'}, 'Daily prices and company facts from ', link('https://huggingface.co/datasets/defeatbeta/yahoo-finance-data', 'defeatbeta/yahoo-finance-data'), ', under ',link('https://opendatacommons.org/licenses/by/1-0/','ODC-By 1.0'),'.')];
  openSetting = null;
  return view;
}
