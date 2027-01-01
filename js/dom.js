// Builds elements with text only, so nothing typed or downloaded can become markup.
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k === 'class') node.className = v;
    else node.setAttribute(k, v === true ? '' : v);
  }
  node.append(...children.flat(Infinity).filter(c => c !== null && c !== undefined && c !== false));
  return node;
}
export const button = (text, onclick, kind = 'secondary', more = {}) => el('button', {type: 'button', class: kind, onclick, ...more}, text);

// Fill a closed disclosure once, before the animation measures its height.
// The toggle listener also covers opening it programmatically.
export function onFirstOpen(details, populate) {
  const summary = details.querySelector('summary');
  const toggle = () => { if (details.open) fill(); };
  function fill() {
    summary.removeEventListener('click',fill);
    details.removeEventListener('toggle',toggle);
    populate(details);
  }
  summary.addEventListener('click',fill);
  details.addEventListener('toggle',toggle);
  return details;
}

// Use the browser's normal password insertion. Never read the clipboard.
// A single password field also submits natively with Return on mobile and desktop.
export function unlockForm({title,label,check,success,error,unsupported,extra}){
  const password=el('input',{type:'password',required:true,autocomplete:'current-password',
    enterkeyhint:'go',autocapitalize:'off',spellcheck:'false',disabled:!!unsupported});
  const hint='Paste to unlock, or type your password and press Return.';
  const status=el('p',{role:'status',class:'fine'},unsupported||hint);
  const form=el('form',{class:'stack pad',onsubmit:event=>{
    event.preventDefault();
    attempt();
  }},el('h2',{},title),el('label',{},label,password),status,extra);
  async function attempt(){
    if(unsupported||password.readOnly||!password.value||document.hidden||!form.isConnected) return;
    password.readOnly=true;
    const secret=password.value;
    password.value='';
    status.textContent='Unlocking…';
    let result;
    try{result=await check(secret);}catch{result=false;}
    if(!form.isConnected) return;
    if(result&&!document.hidden){success(result);return;}
    password.readOnly=false;
    status.textContent=document.hidden?hint:error;
    if(!document.hidden) password.focus();
  }
  // Some keyboards dispatch a generic input event after paste. The paste
  // event precedes the edit, so wait for input to see the complete value.
  let pasting=false;
  password.addEventListener('paste',()=>{
    pasting=true;
    setTimeout(()=>{pasting=false;},0);
  });
  password.addEventListener('input',event=>{
    const pasted=pasting||event.inputType==='insertFromPaste';
    pasting=false;
    if(pasted&&!event.isComposing) attempt();
    else if(!password.readOnly) status.textContent=hint;
  });
  return form;
}
