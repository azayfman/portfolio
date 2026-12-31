import {companyIndex} from './events.js';
import {citation} from './journal.js';
import {cleanNews,feedURL,articleFilter,articlePhase} from './news.js';
import {getJSON} from './providers.js';
const DAY=86400000;

export function readArchive(input, now=Date.now()) {
  const made=Date.parse(input?.made);
  if (!Number.isFinite(made) || made>now+300000 || !Array.isArray(input?.items) || input.items.length>6000) return null;
  const items=cleanNews(input.items);
  if (items.length!==input.items.length || items.some(n=>!citation(n,made) || !['news','official'].includes(n.k))) return null;
  items.sort((a,b)=>b.at-a.at);
  return {made,items,limited:input.limited===true};
}
export function searchArchive(archive, state, {query='',kind='',age=180,now=Date.now()}={}) {
  const include=articleFilter(state.outlets,state.free,query.trim().toLowerCase());
  const watch=kind==='mine' ? companyIndex(state.items) : null;
  return archive.items.filter(n=>{
    if (n.at<now-age*DAY || !include(n)) return false;
    if (watch) return watch(n).size>0;
    if (kind==='rumor') return articlePhase(n)==='rumor';
    if (kind==='updates') return !['rumor','news'].includes(articlePhase(n));
    if (kind==='adverse') return ['denial','ended'].includes(articlePhase(n));
    return true;
  });
}

// One public file for everyone. No user, symbol or search term in the URL.
export function archiveReader(location, redraw) {
  const url=new URL(feedURL(location).replace(/(?:latest|news)\.json$/, 'archive.json'),location.href).href;
  let checked=0;
  const reader={load};
  async function load(force=false) {
    if (reader.busy || (!force && Date.now()-checked<600000)) return;
    reader.busy=true;
    checked=Date.now();
    let cache;
    try {
      cache=await caches.open('pf-news-archive');
      const saved=!reader.data && await cache.match(url);
      if (saved) { reader.data=readArchive(await saved.json()); redraw(); }
    } catch { /* Public cache is optional. */ }
    try {
      const raw=await getJSON(url);
      const data=readArchive(raw);
      if (!data || data.made<(reader.data?.made ?? 0) || (!data.items.length && reader.data?.items.length)) throw Error();
      reader.data=data;
      reader.failed=false;
      try { await cache?.put(url,new Response(JSON.stringify(raw),{headers:{'Content-Type':'application/json'}})); } catch {}
    } catch { reader.failed=true; }
    finally { reader.busy=false; redraw(); }
  }
  return reader;
}
