// Private device icons. Store only small raster pixels, never request tickers from a logo service.
import {accountKey} from './accounts.js';
import {app,button,el} from './core.js';

const size=48;
const key=id=>accountKey('pf:logo:'+id);
export function logo(id) {
  try {
    const data=localStorage.getItem(key(id));
    if (data?.length!==size*size*4/3*4) return null;
    const pixels=Uint8ClampedArray.from(atob(data),c=>c.charCodeAt(0));
    const canvas=el('canvas',{class:'symbol-logo',width:size,height:size,'aria-hidden':'true'});
    canvas.getContext('2d').putImageData(new ImageData(pixels,size,size),0,0);
    return canvas;
  } catch {return null;}
}

export function logoEditor(id) {
  if (!window.createImageBitmap) return null;
  const status=el('p',{class:'fine',role:'status'});
  const current=el('div',{class:'line'});
  const input=el('input',{type:'file',accept:'image/png,image/jpeg',hidden:true,onchange:async()=>{
    const file=input.files[0];
    input.value='';
    if (!file) return;
    if (!['image/png','image/jpeg'].includes(file.type) || file.size>1000000) {
      status.textContent='Choose a PNG or JPEG up to 1 MB.';
      return;
    }
    let bitmap;
    try {
      bitmap=await createImageBitmap(file);
      if (!input.isConnected) return;
      const canvas=el('canvas',{width:size,height:size}), ctx=canvas.getContext('2d');
      const scale=size/Math.max(bitmap.width,bitmap.height);
      const w=bitmap.width*scale,h=bitmap.height*scale;
      ctx.drawImage(bitmap,(size-w)/2,(size-h)/2,w,h);
      const data=ctx.getImageData(0,0,size,size).data;
      localStorage.setItem(key(id),btoa(String.fromCharCode(...data)));
      update('Logo saved.');
    } catch {status.textContent='Could not save this image. Check the file and device storage.';}
    finally {bitmap?.close();}
  }});
  function update(message) {
    const icon=logo(id);
    current.replaceChildren();
    if (icon) current.append(icon,button('Remove logo',()=>{
      try {localStorage.removeItem(key(id)); update('Logo removed.');}
      catch {status.textContent='Storage is unavailable.';}
    },'quiet'));
    status.textContent=message;
    if (message) app.render();
  }
  update('');
  return el('details',{},el('summary',{},'Custom logo'),el('div',{class:'inside stack'},
    el('p',{class:'fine'},'Choose a PNG or JPEG you can use. Saved for this symbol on this device only, even if you remove and re-add it. Excluded from backups.'),
    current,input,button('Choose logo',()=>input.click()),status));
}
