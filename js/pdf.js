// A small, offline writer for searchable, US Letter statements. Only fixed
// English labels, validated tickers, dates and numbers go into page streams.
// Advance widths for the two standard PDF Helvetica faces, ASCII 32 through 126.
const regular = [
  278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,
  556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,
  1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,
  667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,
  333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,
  556,556,333,500,278,556,500,722,500,500,500,334,260,334,584
];
const strong = [
  278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,
  556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,
  975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,
  667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,
  333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,
  611,611,389,556,333,611,556,778,556,556,500,389,280,389,584
];
const ascii = s=>String(s).replace(/[^\x20-\x7e]/g,'?');
const round = n=>+n.toFixed(2);
function width(value,size,bold) {
  let total = 0;
  const table = bold ? strong : regular;
  for (const ch of value) total+=table[ch.charCodeAt(0)-32];
  return total*size/1000;
}

export function wrap(text,size,max) {
  const lines = [];
  let line = '';
  for (const word of ascii(text).split(/\s+/)) {
    const joined = line ? line+' '+word : word;
    if (line && width(joined,size)>max) {
      lines.push(line);
      line = word;
    } else line = joined;
  }
  if (line) lines.push(line);
  return lines;
}

// All coordinates in points from the upper left, with y on the text baseline.
export function pdfPage() {
  const ops = [];
  return {
    text(x,y,value,size,color,{bold=false,right=false,max=540}={}) {
      const str = ascii(value);
      if (!str) return;
      const w = width(str,size,bold), scale = Math.min(1,max/w);
      const left = right ? x-w*scale : x;
      const literal = str.replace(/[()\\]/g,'\\$&');
      ops.push('BT /'+(bold?'B':'R')+' '+size+' Tf '+color+' rg '+round(scale*100)+' Tz '+
        round(left)+' '+round(792-y)+' Td ('+literal+') Tj ET\n');
    },
    box(x,y,w,h,color) {
      ops.push(color+' rg '+[x,792-y-h,w,h].map(round).join(' ')+' re f\n');
    },
    line(points,color,weight=1) {
      const path = points.map(([x,y],i)=>round(x)+' '+round(792-y)+(i?' l':' m')).join(' ');
      ops.push(color+' RG '+weight+' w 1 j '+path+' S\n');
    },
    content:()=>ops.join('')
  };
}

export function pdfBlob(pages,title='Portfolio report') {
  // Every emitted character is ASCII so offsets and stream lengths are bytes.
  const chunks = ['%PDF-1.4\n'], offsets = [];
  let size = chunks[0].length;
  function object(body) {
    offsets.push(size);
    const chunk = offsets.length+' 0 obj\n'+body+'\nendobj\n';
    chunks.push(chunk);
    size+=chunk.length;
  }
  object('<< /Type /Catalog /Pages 2 0 R /Lang (en-US) >>');
  object('<< /Type /Pages /Count '+pages.length+' /MediaBox [0 0 612 792] /Resources << /Font << /R 3 0 R /B 4 0 R >> >> /Kids ['+
    pages.map((_,i)=>(5+2*i)+' 0 R').join(' ')+'] >>');
  for (const face of ['Helvetica','Helvetica-Bold']) object('<< /Type /Font /Subtype /Type1 /Encoding /WinAnsiEncoding /BaseFont /'+face+' >>');
  for (const page of pages) {
    const stream = page.content();
    object('<< /Type /Page /Parent 2 0 R /Contents '+(offsets.length+2)+' 0 R >>');
    object('<< /Length '+stream.length+' >>\nstream\n'+stream+'endstream');
  }
  const label=ascii(title).replace(/[()\\]/g,'\\$&');
  object('<< /Title ('+label+') /Creator (Portfolio) >>');
  const count = offsets.length+1;
  chunks.push('xref\n0 '+count+'\n0000000000 65535 f \n');
  for (const offset of offsets) chunks.push(String(offset).padStart(10,'0')+' 00000 n \n');
  chunks.push('trailer\n<< /Size '+count+' /Root 1 0 R /Info '+offsets.length+' 0 R >>\nstartxref\n'+size+'\n%%EOF\n');
  return new Blob(chunks,{type:'application/pdf'});
}
