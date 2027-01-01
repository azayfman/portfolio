import {money} from './math.js';
import {pdfBlob,pdfPage,wrap} from './pdf.js';

const ink='0.07 0.15 0.18', muted='0.30 0.38 0.41', rule='0.83 0.88 0.88';
const green='0.00 0.41 0.29', red='0.69 0.17 0.16', pale='0.92 0.97 0.95';
const left=36, right=576, width=right-left, bottom=740;
const date = d=>new Date(d).toISOString().split('T')[0];
const stamp = ms=>new Date(ms).toISOString().slice(0,16).replace('T',' ')+' UTC';
const decimal = new Intl.NumberFormat('en-US',{maximumFractionDigits:12}).format;
const quantity = n=>n>0 && n<1e-12 ? String(n) : decimal(n);
const cash = n=>Number.isFinite(n) ? money(Math.abs(n)<.005 ? 0 : n) : 'N/A';
const gain = n=>(n>=.005 && Number.isFinite(n)?'+':'')+cash(n);
const unit = n=>!Number.isFinite(n) ? 'N/A' : Math.abs(n*100-Math.round(n*100))<1e-8 && n>=.01 ? money(n) : '$'+quantity(n);
const pct = (n,base)=>n==null || !base ? 'N/A' : (n/base*100).toFixed(2)+'%';
const color = text=>text.startsWith('+$') ? green : text.startsWith('-$') ? red : ink;

export {ink,muted,rule,pale,green,red,left,right,width,bottom,stamp,date,quantity,cash,gain,unit,pct,color};

export function reportLayout(headingText,title,now) {
  const pages=[];
  let page,y;
  function next() {
    page=pdfPage();
    pages.push(page);
    for (let i=0;i<3;i++) page.box(left+i*5,37-i*4,3,6+i*4,green);
    page.text(left+22,42,headingText,10,ink,{bold:true});
    page.text(right,42,'Generated '+stamp(now),9,muted,{right:true});
    page.box(left,52,width,.8,rule);
    y=76;
  }
  function paragraph(text,warning=false) {
    for (const line of wrap(text,9.5,width-4)) {
      if (y+13>bottom) next();
      page.text(left,y+9,line,9.5,warning?red:muted);
      y+=13;
    }
    y+=5;
  }
  // All tables use the same page boundary. Keep captions and at least two
  // entries together when possible. Only very long notes can split a row.
  function table(title,caption,names,widths,aligned,rows) {
    if (!rows.length) return;
    function cells(values,header) {
      let x=left;
      values.forEach((value,i)=>{
        const size=widths[i], end=i>=aligned;
        page.text(end?x+size-5:x+5,y+13,value,header?8.5:9.5,header?muted:color(value),
          {max:size-10,right:end,bold:header || i===0});
        x+=size;
      });
    }
    function heading(continued) {
      const info=continued?[]:wrap(caption,9,width);
      const need=50+info.length*12+Math.min(rows.length,2)*32;
      if (continued || y+need>bottom) next();
      page.text(left,y+13,title+(continued?' (continued)':''),15,ink,{bold:true,max:435});
      page.text(right,y+12,rows.length+(rows.length===1?' entry':' entries'),9,muted,{right:true});
      y+=21;
      for (const line of info) {
        page.text(left,y+7,line,9,muted);
        y+=12;
      }
      y+=4;
      page.box(left,y,width,20,pale);
      cells(names,true);
      y+=20;
    }
    heading(false);
    rows.forEach(({cells:values,note})=>{
      const lines=note?wrap(note,8.5,width-12):[];
      if (y+Math.min(560,21+lines.length*11)>bottom) heading(true);
      cells(values,false);
      y+=20;
      for (const line of lines) {
        if (y+11>bottom) heading(true);
        page.text(left+5,y+6,line,8.5,muted);
        y+=11;
      }
      page.box(left,y,width,.5,rule);
    });
    y+=17;
  }
  next();
  function finish() {
    pages.forEach((p,i)=>{
      p.box(left,752,width,.7,rule);
      p.text(left,770,'USD unless noted   /   Personal records only   /   Figures rounded for display',8.5,muted);
      p.text(right,770,'Page '+(i+1)+' of '+pages.length,9,ink,{right:true,bold:true});
    });
    return pdfBlob(pages,title);
  }
  return {get page(){return page;},get y(){return y;},set y(v){y=v;},paragraph,table,finish};
}
