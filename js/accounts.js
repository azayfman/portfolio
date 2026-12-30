import {el,button} from './dom.js';
import {newVault,openVault,vaultKey} from './encrypted.js';
// The original portfolio keeps all its existing keys. Each additional
// portfolio has a separate state, quotes, credentials and recovery history.
const registry = 'pf:accounts';
export function accounts() {
  try {
    return JSON.parse(localStorage.getItem(registry) || '[]').filter(a =>
      typeof a?.name === 'string' && /^[0-9a-f-]{36}$/.test(a.id));
  } catch { return []; }
}
const selected = new URLSearchParams(location.search).get('portfolio');
export const account = accounts().find(a => a.id === selected);
export const accountKey = key => account ? 'pf:' + account.id + ':' + key.slice(3) : key;
function vaultStatus(state) {
  const message=document.getElementById('vault-status');
  if (!message) return;
  const ok=state==='saved', saving=state==='saving';
  message.hidden=ok;
  message.replaceChildren(ok?'':saving?'Saving encrypted changes…':
    state==='conflict'?'Another tab changed this portfolio. Export unsaved changes before reloading.':
    'Encrypted changes are not saved. Free storage or export a protected backup before leaving.');
  if (state==='storage') message.append(button('Retry',()=>disk.retry(),'quiet'));
  const prior=document.getElementById('vault-warning');
  if (ok || saving) {prior?.remove();return;}
  if (prior || document.getElementById('privacy-cover')) return;
  const warning=el('dialog',{id:'vault-warning','aria-label':'Encrypted save failed'});
  const close=()=>{warning.close();warning.remove();};
  const retry=button('Retry encrypted save',()=>{close();disk.retry();});
  warning.append(el('div',{class:'stack pad'},el('h2',{},'Changes not saved'),
    el('p',{},message.firstChild.textContent),
    el('p',{},'To keep this version, open Settings → Backup → Protected backup and export an encrypted file.'),
    state==='storage'?retry:null,button('Return to portfolio',close)));
  warning.addEventListener('close',()=>warning.remove());
  document.body.append(warning);
  warning.showModal();
}

async function login() {
  const dialog=el('dialog',{id:'privacy-cover','aria-label':'Encrypted portfolio',oncancel:e=>e.preventDefault()});
  const status=el('p',{class:'fine',role:'status'});
  const password=el('input',{type:'password',required:true,autocomplete:'current-password',autocapitalize:'off'});
  const submit=el('button',{class:'primary'},'Open encrypted portfolio');
  const supported=!!navigator.locks && !!crypto.subtle;
  if (!supported) {
    submit.disabled=true;
    status.textContent='This browser needs Web Locks and Web Crypto to open encrypted portfolios.';
  }
  const home=new URL(location.href);
  home.searchParams.delete('portfolio');
  home.hash='';
  return new Promise(resolve=>{
    const form=el('form',{class:'stack pad',onsubmit:async e=>{
      e.preventDefault();
      submit.disabled=true;
      status.textContent='Opening portfolio…';
      const secret=password.value;
      password.value='';
      try {
        const vault=await openVault(account.id,secret,localStorage,navigator.locks,vaultStatus);
        dialog.close();
        dialog.remove();
        document.getElementById('bar').after(el('div',{id:'vault-status',role:'status',class:'notice',hidden:true}));
        addEventListener('beforeunload',event=>{
          if (!vault.unsaved) return;
          event.preventDefault();
          event.returnValue=true;
        });
        resolve(vault);
      } catch {
        status.textContent='Incorrect password or unreadable encrypted data. Nothing was changed.';
        submit.disabled=false;
        password.focus();
      }
    }},el('h2',{},'Encrypted portfolio'),el('label',{},'Portfolio password',password),status,submit,
      el('a',{href:home.href},'Return to Main'));
    dialog.append(form);
    document.body.append(dialog);
    dialog.showModal();
  });
}

export const disk = account?.encrypted ? await login() : {
  removeItem: key => localStorage.removeItem(accountKey(key)),
  getItem: key => localStorage.getItem(accountKey(key)),
  setItem: (key, value) => localStorage.setItem(accountKey(key), value)
};
export async function switchTo(id) {
  if (disk.flush && !await disk.flush()) return;
  const url = new URL(location.href);
  url.hash = '';
  if (id) url.searchParams.set('portfolio', id);
  else url.searchParams.delete('portfolio');
  location.assign(url);
}
export function addPortfolio(name) {
  const list = accounts(), id = crypto.randomUUID();
  if (!name || list.some(a => a.name.toLowerCase() === name.toLowerCase()) || name.toLowerCase() === 'main') return false;
  localStorage.setItem('pf:' + id + ':state', JSON.stringify({v:4,items:[],tab:'portfolio'}));
  localStorage.setItem(registry,JSON.stringify([...list,{name,id}]));
  switchTo(id);
  return true;
}

export async function addEncryptedPortfolio(name,password) {
  const id=crypto.randomUUID();
  const data=await newVault(id,password,{v:4,items:[],tab:'portfolio',cover:true});
  await navigator.locks.request(registry,()=>{
    const list=accounts();
    if (!name || name.toLowerCase()==='main' || list.some(a=>a.name.toLowerCase()===name.toLowerCase()))
      throw Error('Choose a unique name.');
    localStorage.setItem(vaultKey(id),data);
    try { localStorage.setItem(registry,JSON.stringify([...list,{name,id,encrypted:true}])); }
    catch(error) {localStorage.removeItem(vaultKey(id));throw error;}
  });
  await switchTo(id);
}
