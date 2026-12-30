// Device-wide screen lock. Only a verification phrase is encrypted.
// Browser storage and other scripts on the origin remain outside this boundary.
import {protect,unlock} from './vault.js';
import {el} from './core.js';

const key='pf:screen-lock', phrase='Portfolio screen lock';
function saved() {
  try { return localStorage.getItem(key); } catch { return null; }
}
export const hasLock=()=>!!saved();
async function correct(password,record) {
  try {return (await unlock(JSON.parse(record),password))===phrase && saved()===record;}
  catch {return false;}
}
const field=(name,creating=false)=>el('label',{},name,el('input',{type:'password',required:true,
  autocomplete:creating?'new-password':'current-password',autocapitalize:'off',spellcheck:'false'}));

export function lockSettings() {
  const record=saved(), first=field(record?'Current screen password':'New screen password',!record);
  const second=record?null:field('Repeat screen password',true);
  const message=el('p',{role:'status',class:'fine'});
  const submit=el('button',{class:'secondary'},record?'Remove screen lock':'Enable screen lock');
  const form=el('form',{class:'stack',onsubmit:async e=>{
    e.preventDefault();
    const password=first.lastChild.value;
    if (second && (password.length<12 || password!==second.lastChild.value)) {
      message.textContent='Use at least 12 characters and enter the same password twice.';
      return;
    }
    submit.disabled=true;
    try {
      if (record && !await correct(password,record)) throw Error('Incorrect password or lock changed.');
      const next=record?null:await protect(phrase,password);
      if (!form.isConnected || saved()!==record) throw Error('Settings changed. Reopen Settings.');
      if (record) localStorage.removeItem(key);
      else localStorage.setItem(key,next);
      form.replaceWith(lockSettings());
      form.reset();
    } catch(err) {message.textContent=err.message;}
    finally {submit.disabled=false;}
  }},el('p',{},record?'Screen lock is on.':'Screen lock is off.'),
    el('p',{class:'fine'},'Requires a password on launch and after switching away. Encrypted portfolios always use their own password instead. This hides the screen only. Anyone with browser storage access can read the data or remove the lock.'),
    el('p',{class:'fine'},'Keep a protected backup. No password recovery is available in the app.'),
    first,second,submit,message);
  return form;
}

export function screenLock(dialog,verify) {
  const password=field(verify?'Portfolio password':'Screen password');
  const status=el('p',{role:'status',class:'fine'});
  const submit=el('button',{class:'primary'},'Unlock portfolio');
  const form=el('form',{class:'stack pad',onsubmit:async e=>{
    e.preventDefault();
    const value=password.lastChild.value;
    password.lastChild.value='';
    submit.disabled=true;
    const ok=verify?await verify(value):await correct(value,saved());
    submit.disabled=false;
    if (!form.isConnected || document.hidden) return;
    if (ok) {dialog.close();dialog.remove();}
    else {status.textContent='Incorrect password. Try again.';password.lastChild.focus();}
  }},el('h2',{},'Portfolio locked'),password,submit,status);
  dialog.replaceChildren(form);
}

export function watchLock(cover) {
  addEventListener('storage',e=>{
    if (e.key!==key) return;
    document.getElementById('privacy-cover')?.remove();
    if (hasLock() || document.hidden) cover();
  });
  if (hasLock()) cover();
}
