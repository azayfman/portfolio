// New, separate portfolios only. All writes to the durable record are
// serialized under a Web Lock and checked against the last authenticated version.
import {fileKey} from './vault.js';

const encode=data=>{
  const bytes=new Uint8Array(data);
  let text='';
  for (let i=0;i<bytes.length;i+=8192) text+=String.fromCharCode(...bytes.subarray(i,i+8192));
  return btoa(text);
};
const decode=value=>Uint8Array.from(atob(value),c=>c.charCodeAt(0));
const durable=new Set(['pf:practice','pf:state','pf:recovery','pf:archives','pf:facts','pf:quotes','pf:alerts','pf:seen']);
const utf8=new TextEncoder();
const parameters=(id,iv)=>({name:'AES-GCM',iv,additionalData:utf8.encode('pf-device-v1:'+id)});
async function seal(id,key,salt,data) {
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const bytes=await crypto.subtle.encrypt(parameters(id,iv),key,utf8.encode(JSON.stringify(data)));
  return JSON.stringify({v:1,salt:encode(salt),iv:encode(iv),data:encode(bytes)});
}
export async function newVault(id,password,state) {
  if (password.length<12) throw Error('Use at least 12 characters.');
  const salt=crypto.getRandomValues(new Uint8Array(16));
  return seal(id,await fileKey(password,salt),salt,{'pf:state':JSON.stringify(state)});
}
export const vaultKey=id=>'pf:'+id+':vault';
export async function openVault(id,password,storage,locks,status) {
  const name=vaultKey(id);
  let last=storage.getItem(name);
  const file=JSON.parse(last), salt=decode(file.salt), iv=decode(file.iv);
  if (file.v!==1 || salt.length!==16 || iv.length!==12) throw Error('Invalid format');
  const key=await fileKey(password,salt);
  const bytes=await crypto.subtle.decrypt(parameters(id,iv),key,decode(file.data));
  const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  if (!Array.isArray(JSON.parse(data['pf:state']).items)) throw Error('Invalid portfolio');
  // Re-authenticate after backgrounding without retaining the password or
  // depending on storage being available when resuming an unsaved edit.
  const challenge=parameters(id,crypto.getRandomValues(new Uint8Array(12)));
  const proof=await crypto.subtle.encrypt(challenge,key,utf8.encode('resume'));
  async function verify(secret) {
    try {
      const check=await fileKey(secret,salt);
      await crypto.subtle.decrypt(challenge,check,proof);
      return true;
    } catch {return false;}
  }
  const memory=new Map(Object.entries(data));
  let dirty=false, failure='', pending=null;
  async function save() {
    while (dirty) {
      dirty=false;
      const snapshot=Object.fromEntries([...memory].filter(([k])=>durable.has(k) || k.startsWith('pf:logo:')));
      const next=await seal(id,key,salt,snapshot);
      await locks.request(name,()=>{
        if (last!==storage.getItem(name)) {
          failure='conflict';
          throw Error('Edited elsewhere');
        }
        storage.setItem(name,next);
        last=next;
      });
    }
  }
  function schedule() {
    dirty=true;
    if (pending) return;
    status('saving');
    pending=Promise.resolve().then(save).catch(()=>{
      failure ||= 'storage';
      dirty=true;
    }).finally(()=>{
      pending=null;
      if (dirty && !failure) schedule();
      else status(failure || 'saved');
    });
  }
  function setItem(k,value) {
    const persist=durable.has(k) || k.startsWith('pf:logo:');
    if (persist && failure) throw Error('Encrypted save failed');
    if (value===null) memory.delete(k);
    else memory.set(k,value);
    if (persist) schedule();
  }
  return {
    verify,
    getItem:k=>memory.get(k)??null,
    setItem, removeItem:k=>setItem(k,null),
    get unsaved(){return !!pending || dirty;},
    async flush(){while(pending) await pending;return !failure;},
    retry(){if (failure==='storage') {failure='';schedule();}}
  };
}
