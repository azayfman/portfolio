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
  const hint='Paste to unlock automatically. If you type, press Return.';
  const status=el('p',{role:'status',class:'fine'},unsupported||hint);
  let previousLength=0, pasteTimer=null;
  const form=el('form',{class:'stack pad',onsubmit:event=>{
    event.preventDefault();
    attempt();
  }},el('h2',{},title),el('label',{},label,password),status,extra);
  async function attempt(){
    if(unsupported||password.readOnly||!password.value||document.hidden||!form.isConnected) return;
    password.readOnly=true;
    const secret=password.value;
    password.value='';
    previousLength=0;
    status.textContent='Unlocking…';
    let result;
    try{result=await check(secret);}catch{result=false;}
    if(!form.isConnected) return;
    if(result&&!document.hidden){success(result);return;}
    password.readOnly=false;
    status.textContent=document.hidden?hint:error;
    if(!document.hidden) password.focus();
  }
  // Native paste precedes the edit. Prefer input, but check after the
  // default action too in case the browser only updates the field.
  password.addEventListener('paste',()=>{
    clearTimeout(pasteTimer);
    pasteTimer=setTimeout(()=>{
      pasteTimer=null;
      if(password.value.length!==previousLength) attempt();
    },0);
  });
  // Keyboard clipboard suggestions may arrive as insertText or just a
  // change. Both locks require at least 12 characters. Track lengths only,
  // so a normal keystroke never submits when typing a longer password.
  function edited(event){
    const pasted=pasteTimer!==null||event.inputType?.startsWith('insertFromPaste');
    clearTimeout(pasteTimer);
    pasteTimer=null;
    if(password.readOnly||event.isComposing) return;
    const length=password.value.length;
    const filled=length>=12&&(length-previousLength>=12||event.data?.length>=12||
      event.inputType==='insertReplacementText');
    previousLength=length;
    // Don't treat the browser restoring saved credentials on page load as a paste.
    const passive=filled&&navigator.userActivation?.isActive===false&&
      CSS.supports('selector(:autofill)')&&password.matches(':autofill');
    if(pasted||(filled&&!passive)) attempt();
    else status.textContent=hint;
  }
  password.addEventListener('input',edited);
  password.addEventListener('change',edited);
  password.addEventListener('compositionend',edited);
  return form;
}
