import assert from 'node:assert/strict';
import test from 'node:test';
import {companyIndex, coverage, phase, wording} from '../js/events.js';
import {createNews, headlines} from '../js/news.js';
import {matches, readScan, DAY} from '../js/signals.js';
import {kindOf, noteEstimate, review} from '../js/outlook.js';
import {merge, SOURCES} from '../tools/publish_news.mjs';

const now = Date.UTC(2026, 11, 29);
const article = (t, at = now - 5000, s = 'Reuters') => ({t, at, s, k: 'news', tags: [], u: 'https://example.com/' + at});

test('headline uncertainty overrides apparent confirmation, ending and denial', () => {
  assert.equal(phase('Report: Alpha signs merger deal'), 'rumor');
  assert.equal(phase('Alpha may end talks'), 'rumor');
  assert.equal(phase('Alpha reportedly denies takeover'), 'rumor');
  assert.equal(phase('Alpha launches a new product'), 'announcement');
  assert.equal(phase('Alpha to acquire Beta'), 'announcement');
  assert.equal(phase('Investors consider buying Alpha shares'), 'news');
  assert.equal(wording('Alpha gains while Beta drops'), 'Unclear');
});

test('unrelated company events and counterparties do not resolve each other', () => {
  const index = companyIndex([{symbol: 'ABC', name: 'Alpha Inc.'}]);
  const reports = [article('Alpha reportedly in talks with Beta'), article('Alpha reportedly in talks with Gamma', now - 3000),
    article('Alpha announces dividend', now - 1000), article('Alpha denies talks with Beta', now - 2000)];
  const threads = coverage(index, reports, now).get('ABC').threads;
  assert.deepEqual(threads.map(t => [t.topic, t.updates.length]), [['Deal · Gamma', 0], ['Deal · Beta', 1]]);
});

test('ambiguous names require context or a ticker', () => {
  const index = companyIndex(['MTCH:Match Group','V:Visa Inc.','TGT:Target Corp','FBNC:First Bancorp','FBP:First Bancorp']
    .map(x => { const [symbol, name] = x.split(':'); return {symbol, name}; }));
  assert.equal(index({t: 'The edge few companies can match'}).size, 0);
  assert.equal(index({t: 'First Bancorp announces dividend'}).size, 0);
  assert.deepEqual([...index({t: 'First Bancorp ($FBNC)'} )], ['FBNC']);
  assert.deepEqual([...index({t: 'Visa announces partnership while Target shares fall'})], ['V','TGT']);
});

test('publisher preserves original timing and distinct outlets, honors settings before deduplication', () => {
  const batches = SOURCES.map(() => []), earlier = article('Alpha reportedly considering sale', now - DAY);
  batches[0] = [{...earlier, at: now}];
  batches[1] = [{...earlier, s: 'BBC'}];
  const items = merge(batches, [{...earlier, from: 0}], now);
  assert.deepEqual(items.map(n => n.at), [earlier.at, earlier.at]);
  const store = {state: {outlets: {reuters: false}, items: [{id:'stock:ABC'}], key:'x'}, news: {items, own: {'stock:ABC': {items: [article('Hidden', now, 'Stocktwits')]}}}};
  assert.deepEqual(headlines(store).map(n => n.s), ['BBC']);
});

test('older editions are refused and one broken company feed cannot block another', async t => {
  const store = {state: {items: ['ABC','DEF'].map(symbol => ({id:'stock:' + symbol, type:'stock', symbol})), key:'test'},
    news: {made:now, items:[article('Current')]}, saveNews(next){this.news = next;}};
  t.mock.method(globalThis, 'fetch', async url => {
    if (url === 'news') return Response.json({made:new Date(now - DAY).toISOString(), items:[article('Older', now - DAY)]});
    if (url.includes('symbol=ABC')) return new Response('', {status:404});
    return Response.json([{headline:'DEF update', url:'https://example.com/test', datetime: now / 1000, source:'BBC'}]);
  });
  const feed = createNews({store, url:'news', now:()=>now, onChange(){}});
  await feed.run();
  assert.ok(feed.failed && feed.personalFailed);
  assert.equal(store.news.items[0].t, 'Current');
  assert.equal(store.news.own['stock:DEF'].items[0].t, 'DEF update');
});

test('screen filters combine, duplicate symbols fail and drawdown captures prior losses', () => {
  const row = {name:'Alpha', symbol:'ABC', sector:'Tech', high:110, level:115, averages:[104,101,100],
    closes:[100,80,...Array(20).fill(110)], volume:1, swing:2, turnover:5e6, rsi:51, lowRsi:37, eps:null};
  const data = {version:1, days:Array.from({length:22}, (_, i)=>100 + i), spy:Array(22).fill(10), stocks:[row]};
  const {stocks} = readScan(data);
  assert.ok(Math.abs(stocks[0].drawdown + .2) < 1e-6);
  assert.equal(matches(stocks,{risk:'moderate', liquidity:1e6, minScore:2, priceMax:110}).length,1);
  assert.equal(matches(stocks,{priceMin:111}).length,0);
  assert.throws(()=>readScan({...data, stocks:[row,row]}));
});

test('new one-month stock estimates use 21 sessions even across holidays', () => {
  const start = Date.UTC(2026, 10, 25), due = Date.UTC(2026, 11, 28);
  const record = noteEstimate({}, 'a', {asOf:start, horizons:[{days:21,up:.5,fall10:.2,low:-.2,high:.2}]});
  const score = review(record, {a:{points:[[start,100],[start + DAY * 30,99],[due,101]]}});
  assert.equal(score.rose,1);
  assert.equal(kindOf({type:'stock',symbol:'VXUS'},Array(100).fill(50)), 'fund');
});

test('a new rumor after a denial waits for a newer follow-up on the same counterparty', () => {
  const index = companyIndex([{symbol:'ABC', name:'Alpha Inc.'}]);
  const list = ['Alpha reportedly in talks with Beta', 'Alpha denies buying Beta.',
    'Alpha reportedly in talks to buy Beta', 'Alpha will not acquire Gamma'].map((title,i) => article(title,now - 5000 + i));
  const current = () => coverage(index,list,now).get('ABC').threads[0];
  assert.equal(phase(list[1].t), 'denial');
  assert.equal(phase(list[3].t), 'denial');
  assert.equal(current().updates.length, 1);
  assert.equal(current().followUp, null);
  list.push(article('Alpha agrees to acquire Beta',now));
  assert.equal(current().followUp, list.at(-1));
});

test('forecast evaluation pairs original baseline odds and disjoint windows within each symbol', () => {
  const f = i => [i*DAY, .8,.1,-.2,.2,30,.5];
  const points = [[0,100],[7*DAY,99],[30*DAY,90],[37*DAY,100],[60*DAY,91]];
  const r = review({a:[f(0),f(7),f(30)], b:[f(0).slice(0,6)]},{a:{points}, b:{points}});
  assert.equal(r.n,4);
  assert.equal(r.fell,.5);
  assert.equal(r.paired.n,2);
  assert.equal(r.paired.baseline,.25);
  assert.ok(Math.abs(r.paired.model-.34)<1e-10);
});

import {trials} from '../tools/rumor_trials.mjs';
import {closeOf} from '../js/market.js';
test('paper journal enters only after detection, exits after observed response, and freezes results', () => {
  const days = [2,5,6,7,8,9,12,13].map(d=>Date.UTC(2026,0,d));
  const scan = {days,spy:[100,100,101,102,103,104,105,106],
    stocks:[{symbol:'ABC',name:'Alpha Inc.',closes:[80,100,105,110,110,110,120,120]}]};
  const start = closeOf(days[0])+100;
  const first = article('Alpha reportedly in talks with Beta', start-200);
  const news = article('Alpha denies talks with Beta',closeOf(days[1])+100);
  const open = trials([], [first],scan,start);
  assert.equal(open.length,1);
  assert.equal(open[0].done,undefined);
  const updated = trials(open,[news],scan,closeOf(days[2])+1);
  const result = trials(updated,[],scan,closeOf(days[3])+1);
  assert.equal(result[0].done,'denial');
  assert.equal(result[0].entry,closeOf(days[1]));
  assert.ok(Math.abs(result[0].move-.1)<1e-10);
  assert.deepEqual(trials(result,[],{...scan, stocks:[]},closeOf(days[4])),result);
  assert.equal(trials(open,[],scan,closeOf(days[6]))[0].done,'timeout');
  assert.equal(trials(trials(open,[{...news,at:start+100}],scan,start+200),[],scan,closeOf(days[1])+1)[0].done,'skipped');
  assert.equal(trials(result,[],scan,start+91*DAY).length,0);
});

import model from '../js/outlook-model.js';
import {readFileSync} from 'node:fs';
test('deployed model and audit have matching fingerprints and out-of-sample results',()=>{
  const audit = JSON.parse(readFileSync(new URL('outlook-validation.json',import.meta.url)));
  assert.deepEqual(audit.failed,[]);
  assert.equal(model.trainedTo,audit.trainedTo);
  assert.deepEqual(model.provenance,audit.provenance);
  for (const {kind,days,...metrics} of audit.results) {
    const h=model[kind].horizons.find(x=>x.days===days);
    for (const [key,value] of Object.entries(metrics)) assert.ok(Math.abs(h.test[key]-value)<=.000051,key);
    assert.ok(h.test.fallSkill>0);
  }
});

import {fiscalMetrics} from '../js/signals.js';
test('annual filters require reported, recent comparable results and preserve loss margins',()=>{
  const row=fiscalMetrics([1000,1040,.15,.05,.1],1200);
  const loss=fiscalMetrics([1000,1040,null,-.01,.1],1200);
  assert.equal(fiscalMetrics([1000,1300,.2,.2,.2],1200).fiscal,null);
  assert.equal(fiscalMetrics([1000,1010,.2,.2,.2],1600).fiscal,null);
  assert.deepEqual(matches([row,loss],{signal:'positiveCash'}),[row]);
  assert.deepEqual(matches([row,loss],{signal:'revenueGrowth'}),[row]);
  assert.deepEqual(matches([loss,row],{sort:'netMargin'}),[row,loss]);
});

import {sectorMoves} from '../js/signals.js';
test('sector heatmap gives each stock equal weight and ignores missing returns',()=>{
  const rows=sectorMoves([{sector:'Tech',day:.1},{sector:'Tech',day:-.05},{sector:'Tech'},{sector:'Energy',day:.03}],'day');
  assert.equal(rows[0].sector,'Energy');
  assert.equal(rows[1].move,.025);
  assert.equal(rows[1].up,1);
  assert.equal(rows[1].count,2);
});

import {citedPublisher} from '../js/events.js';
import {reportingGroups, officialSource} from '../js/news.js';
test('a reported deal attributed to another outlet stays unverified and syndicated claims group together', () => {
  assert.equal(phase('SMFG to acquire Yes Bank, Nikkei reports'),'rumor');
  assert.equal(citedPublisher('SMFG to acquire Yes Bank, Nikkei reports'),'Nikkei');
  assert.equal(citedPublisher('Apple reports quarterly earnings'),null);
  assert.equal(phase('Apple reports quarterly earnings'),'news');
  const a={s:'Reuters',t:'Alpha reportedly in talks with Beta',u:'https://reuters.com/1',at:1};
  const b={s:'CNBC',t:'Possible bid under review, Reuters reports',u:'https://cnbc.com/1',at:2};
  const c={s:'BBC',t:'Bid proposal considered, according to Reuters',u:'https://bbc.com/1',at:2};
  const d={s:'Other',t:'Rumor of industry consolidation',u:'https://example.org/4',at:3};
  assert.equal(reportingGroups([a,b,c,d]).length,2);
  assert.equal(reportingGroups([a,{...d,t:a.t}]).length,1);
  assert.ok(officialSource({k:'official',u:'https://www.sec.gov/news'}));
  assert.ok(!officialSource({k:'official',u:'https://sec.gov.example.com/news'}));
});

import {validCheck} from '../js/events.js';
import {createStore, makeBackup, readBackup} from '../js/store.js';
test('personal source checks stay on bookmarks, use secure external links and survive backups', () => {
  const check = {result:'uncertain',url:'https://www.sec.gov/news',at:now};
  const saved = {...article('Alpha in talks'),check};
  const state = createStore({getItem:()=>null}).state;
  const restore = c => readBackup(makeBackup({...state,saved:[{...saved,check:c}]}));
  assert.deepEqual(restore(check).settings.saved[0],saved);
  for (const patch of [{result:'confirmed'},{url:'https://someone:pwd@example.org'},{url:'javascript:foo()'},{at:Infinity}]) {
    assert.ok(!validCheck({...check,...patch}));
    assert.equal(restore({...check,...patch}),null);
  }
});

import {eventKey} from '../js/events.js';
test('event matching recognizes named counterparties, separates supply purchases and excludes namesakes',()=>{
  for (const title of ["JD in talks to buy minority stake in Brazil's Magazine Luiza, sources say",
    'JD confirms stake in Magazine Luiza Inc.']) assert.equal(eventKey(title),'Stake · Magazine Luiza');
  assert.equal(eventKey('SMFG to acquire India’s Yes Bank in deal'),'Deal · Yes Bank');
  assert.equal(eventKey('Oracle borrowing $4B to buy OpenAI’s new chips'),'Supply · OpenAI');
  assert.equal(eventKey('Oracle lines up financing for OpenAI chips, report says'),'Supply · OpenAI');
  assert.equal(eventKey('Oracle in talks to acquire OpenAI'),'Deal · OpenAI');
  assert.equal(eventKey('Alpha Agrees To Buy Beta For $4 Billion'),'Deal · Beta');
  const index=companyIndex([{symbol:'JD',name:'JD.com Inc.'},{symbol:'APO',name:'Apollo Global Management Inc.'}]);
  assert.deepEqual([...index({t:'JD Vance comments on Apollo 11 mission'})],[]);
  assert.deepEqual([...index({t:'JD.com reportedly acquires listed firm'})],['JD']);
});

import {observations, citation} from '../js/journal.js';
test('paper observations link the initial report and first possible response with distinct detection times',()=>{
  const first=article('Alpha in talks with Beta',now-3000);
  const update=article('Alpha denies talks with Beta',now-1000,'Bloomberg');
  const scan={stocks:[{name:'Alpha Inc',symbol:'ABC'}],days:[]};
  const prior=[{symbol:'ABC',topic:'Deal',source:first.s,reported:first.at,seen:now-2000}];
  const rows=trials(prior,[first,update],scan,now);
  assert.equal(rows.length,1);
  assert.equal(rows[0].topic,'Deal · Beta');
  const r=observations(rows,now)[0];
  assert.equal(r.first.u,first.u);
  assert.equal(r.seen,now-2000);
  assert.equal(r.response.s,'Bloomberg');
  assert.equal(r.update,now);
  assert.equal(citation({...first,u:'javascript:void(0)'},now),null);
  assert.equal(citation({...first,u:'https://a:secret@example.com'},now),null);
  assert.equal(citation(first,now-4000),null);
  assert.equal(observations([{...r,done:'timeout',entry:now-500,exit:now,move:-2,spy:0}],now).length,0);
});

import {nextClose,laterSession} from '../tools/rumor_trials.mjs';
test('rumor outcomes use real sessions, leave a decision window and ignore publisher-only tickers and reported denials',()=>{
  const early=Date.UTC(2026,10,27), close=closeOf(early), following=Date.UTC(2026,10,30);
  assert.equal(nextClose(close-16*60000),early);
  assert.equal(nextClose(close-14*60000),following);
  const scan={days:[],spy:[],stocks:[{symbol:'ABC',name:'Alpha Inc',closes:[]},{symbol:'DEF',name:'Delta Corp',closes:[]}]};
  const news={...article('Alpha in talks with Beta',close-10*60000),tags:['DEF']};
  const start=close-9*60000;
  const rows=trials([], [news],scan,start);
  assert.deepEqual(rows.map(r=>r.symbol),['ABC']);
  assert.equal(trials([], [{...news,t:'Alpha reportedly denies a takeover'}],scan,start).length,0);
  const exit=laterSession(following,5);
  const late={...scan,days:[early,laterSession(following,1),exit],spy:[1,1,1],stocks:[{symbol:'ABC',closes:[1,1,2]}]};
  assert.equal(trials(rows,[],late,closeOf(exit))[0].done,undefined);
  assert.equal(trials(rows,[],late,start+22*DAY)[0].done,'missing');
});

import {netMove,outcomes} from '../js/journal.js';
test('paper trading costs apply on entry and exit and summaries exclude pending or missing outcomes',()=>{
  const rows=[{move:.1,spy:.08},{move:-.05,spy:-.04},{move:.005,spy:0},{done:'missing'},{}];
  const gross=outcomes(rows);
  assert.equal(gross.higher,2);
  assert.equal(gross.positive,2);
  assert.equal(gross.median,.005);
  assert.equal(gross.n,3);
  const net=outcomes(rows,50);
  assert.equal(net.higher,1);
  assert.equal(net.positive,1);
  assert.ok(net.low>0 && net.low<.1 && net.high>.7 && net.high<1);
  assert.ok(Math.abs(net.mean-netMove(gross.mean,50))<1e-12);
  assert.equal(net.spy,gross.spy);
  assert.equal(netMove(-1,10),-1);
  assert.equal(outcomes([{}]),null);
});

import replay from '../js/rumor-replay.js';
import {createHash} from 'node:crypto';
test('historical rumor summaries account for every date-labeled example and use the current headline rules',()=>{
  assert.equal(replay.early.n+replay.late.n,replay.all.n);
  assert.equal(replay.classifierHash,createHash('sha256').update(readFileSync(new URL('../js/events.js',import.meta.url))).digest('hex'));
  for(const r of [replay.early,replay.late,replay.all]){
    assert.equal(r.candidates,Object.values(r.skips).reduce((s,x)=>s+x,0)+r.n);
    assert.equal(r.n,Object.values(r.reasons).reduce((s,x)=>s+x,0));
    assert.ok(r.matched<=r.n-r.reasons.timeout);
    assert.ok(r.worst<=r.mean && r.mean<=r.best && r.better<=r.matched && r.dates<=r.n);
  }
});

import {eventArchive} from '../tools/publish_news.mjs';
test('headline archive expires at 180 days, retains old rumors outside routine refresh and excludes body text',()=>{
  const n=article('Alpha in talks with Beta',now-30*DAY), stock={symbol:'ABC',name:'Alpha Inc.'};
  const lost={...n,t:'Alpha reportedly weighs deal',at:now-181*DAY};
  const fresh=article('Alpha denies talks with Beta',now-5);
  const list=eventArchive([n,lost],[{...fresh,body:'Do not retain'},fresh,article('Alpha weekly stock prices')],[stock],now);
  assert.equal(list.items.length,2);
  assert.equal(list.items[0].body,undefined);
  assert.deepEqual(list.items[1].tags,['ABC']);
  assert.deepEqual(eventArchive(list.items,[],[stock],now).items,list.items);
  assert.equal(eventArchive(list.items,[],[],now+100*DAY).items.length,2);
  assert.equal(eventArchive(list.items,[],[],now+181*DAY).items.length,0);
  assert.throws(()=>eventArchive(null,[],[],now));
});

import {readArchive,searchArchive} from '../js/archive.js';
test('the archive respects publisher, date, watchlist, event and free-reading selections',()=>{
  const a={...article('Alpha reportedly in talks with Beta',now-31*DAY,'Bloomberg'),tags:['ABC']};
  const b=article('Alpha denies talks with Beta',now-9*DAY,'Reuters');
  const raw={made:new Date(now).toISOString(),items:[a,b]};
  const file=readArchive(raw,now), state={outlets:{},items:[{name:'Alpha Inc.',symbol:'ABC'}]};
  const find=opt=>searchArchive(file,state,{now,...opt}).map(n=>n.t);
  assert.deepEqual(find({kind:'mine'}),[b.t,a.t]);
  assert.deepEqual(find({kind:'adverse'}),[b.t]);
  assert.deepEqual(find({query:'abc Bloomberg'}),[a.t]);
  assert.deepEqual(find({age:7}),[]);
  state.free=true;
  assert.deepEqual(find({}),[b.t]);
  state.outlets.reuters=false;
  assert.deepEqual(find({}),[]);
  assert.equal(readArchive({...raw,items:[{...a,u:'file:///host'}]},now),null);
});

import {researchList,readingOrder} from '../js/attention.js';
test('open report ordering deflates syndication and cannot treat earlier volume as a later reaction',()=>{
  const stocks=[{symbol:'ABC',name:'Alpha',volume:5},{symbol:'DEF',name:'Delta',volume:2}];
  const index=companyIndex(stocks);
  const reports=[article('Alpha in talks with Beta',now-30),article('Alpha reportedly buying Beta, Reuters reports',now-20,'CNBC'),
    article('Delta reportedly in talks with Gamma',now-40),article('Delta denies talks with Gamma',now-10)];
  const sorted=researchList(stocks,coverage(index,reports,now),now-32,now,index);
  const [a,b]=stocks.map(s=>sorted.get(s.symbol)[0]);
  assert.equal(a.groups,1);
  assert.equal(a.awaitingClose,true);
  assert.equal(a.unusual,false);
  assert.equal(b.unusual,true);
  assert.equal(b.open,false);
  assert.ok(readingOrder(a,b)<0);
});

import {reviewHistory} from '../js/attention.js';
test('personal review history groups citations, ignores price moves and counts evidence links once',()=>{
  const original=article('Alpha reportedly weighs takeover');
  const n={...original,check:{result:'supports',at:now,url:'https://filing.example/doc?utm_source=r#one'}};
  const c={...article('Alpha in talks with Beta, Reuters reports',now,'BBC'),
    check:{result:'contradicts',at:now+1,url:'https://filing.example/doc#two'}};
  assert.deepEqual(reviewHistory([original,n,c,{...n,t:'Alpha announces deal'}]),[
    {name:'Reuters',n:1,supports:0,contradicts:1,uncertain:0}]);
});

import {outletOf,outletOn,isPaid} from '../js/news.js';
test('additional financial and technology outlets respect paid filters and wire opt-ins',()=>{
  assert.equal(outletOf('Nikkei Asia'),'nikkei');
  assert.equal(isPaid({s:'The Information',k:'news'}),true);
  assert.equal(outletOn({},outletOf('PR Newswire')),false);
  assert.equal(outletOn({techcrunch:false},outletOf('TechCrunch')),false);
});

import {collect} from '../tools/publish_news.mjs';
test('collection limits concurrent traffic by host, preserves slot order and isolates rate limits',async()=>{
  const sources=['a','a','b','a','a'].map(host=>[host,'news','https://'+host+'.example']);
  let max=0,active=0;
  const result=await collect(sources,async ([host],i)=>{
    if(host==='a') max=Math.max(max,++active);
    await Promise.resolve();
    if(host==='a') active--;
    if(i===0) throw Error('HTTP 429');
    return [i];
  });
  assert.equal(max,2);
  assert.deepEqual(result.map(r=>r.value?.[0]),[undefined,1,2,undefined,undefined]);
});

import screenResults from '../js/screen-results.js';
test('screen validation reports every score, benchmark differences and missing-price stress',()=>{
  const {groups,windows,source}=screenResults;
  assert.equal(source,replay.pricesHash);
  assert.deepEqual(groups.map(r=>r.score),[0,1,2,3,4,5]);
  for (const r of groups) {
    assert.ok(r.count>=r.dates && r.dates<=windows && r.beat<=r.count);
    assert.ok(Number.isFinite(r.mean) && r.stress<=r.difference);
  }
});

import {lateBulletin} from '../js/news.js';
test('rumor coverage warnings use the publication time even just after a successful refresh',()=>{
  const now=Date.now();
  assert.equal(lateBulletin(now-90*60000,now),true);
  assert.equal(lateBulletin(now-89*60000,now),false);
  assert.equal(lateBulletin(undefined,now),false);
});

test('publisher retries transient fetch failures once with a per-host budget and never retries 403',async()=>{
  const sources=Array.from({length:5},(_,i)=>['test','news','https://one.example/'+i]);
  const counts=Array(5).fill(0);
  const result=await collect(sources,async (source,i)=>{
    counts[i]++;
    if (i===0 && counts[i]===2) return ['recovered'];
    throw Error(i===1?'HTTP 403':i===0?'fetch failed':'HTTP 503');
  },async ms=>assert.ok(ms>=1000));
  assert.deepEqual(result[0].value,['recovered']);
  assert.equal(counts[1],1);
  assert.equal(counts.reduce((a,b)=>a+b),7);
  assert.equal(result.filter(r=>r.status==='rejected').length,4);
});

import {filteredThreads} from '../js/attention.js';
test('a follow-up filter selects the matching topic over an unrelated open story',()=>{
  const open={open:true,fresh:true,latest:{at:3},thread:{reports:[]}};
  const resolved={open:false,status:'announcement',latest:{at:1},thread:{followUp:{at:2},reports:[]}};
  const caution={open:false,fresh:true,status:'caution',thread:{reports:[]}};
  const list=new Map([['ABC',[open,resolved]],['DEF',[caution]]]);
  assert.equal(filteredThreads(list,'responded','attention').get('ABC'),resolved);
  assert.equal(filteredThreads(list,'updated','newest').get('ABC'),resolved);
  assert.deepEqual([...filteredThreads(list,'fresh','attention').keys()],['ABC']);
  assert.equal(filteredThreads(list,'pending','attention').get('ABC'),open);
  assert.equal(filteredThreads(list,'day','attention'),null);
});

test('denials in rumor mode must be the follow-up of the same topic',()=>{
  const denial={status:'denial'}, open={status:'open'};
  const data=new Map([['XYZ',[open,denial]],['ABC',[open]]]);
  const result=filteredThreads(data,'denial','attention',true);
  assert.equal(result.get('XYZ'),denial);
  assert.equal(result.has('ABC'),false);
  assert.equal(filteredThreads(data,'denial','attention',false),null);
});

test('a repeated rumor does not reset the one-hour or six-hour filters',()=>{
  const stocks=[{symbol:'ABC',name:'Alpha',volume:1}];
  const index=companyIndex(stocks);
  const reports=[article('Alpha in talks with Beta',now-2*3600000),article('Alpha reportedly buying Beta',now-500)];
  const data=researchList(stocks,coverage(index,reports,now),now-300,now,index);
  assert.equal(filteredThreads(data,'hour','attention').size,0);
  assert.equal(filteredThreads(data,'sixHours','attention').size,1);
});

test('reader recommendations do not become takeovers, but corporate purchases still qualify',()=>{
  for(const t of ['2 high-quality S&P 500 stocks to consider buying in January',
    'Should you consider buying Alpha?', 'Alpha shares you should consider buying'])
    assert.equal(phase(t),'news');
  assert.equal(phase('Alpha considers buying Beta'),'rumor');
});

test('publisher peer tags cannot open or resolve a stock rumor',()=>{
  const index=companyIndex([{symbol:'AAA',name:'Alpha'},{symbol:'BBB',name:'Bravo'}]);
  const first={...article('Alpha reportedly in talks with Delta',now-30),tags:['BBB']};
  const denial={...article('Bravo denies talks with Delta',now-10),tags:['AAA']};
  const groups=coverage(index,[first,denial],now);
  assert.equal(groups.get('AAA').threads[0].followUp,null);
  assert.equal(groups.get('BBB').rumors.length,0);
  assert.ok(index(first).has('BBB'));
  assert.equal(coverage(index,[{...first,t:'$BBB in talks with Delta'}],now).get('BBB').rumors.length,1);
});

test('unclassified reports and secondhand nonresponses stay readable outside open leads',()=>{
  const stocks=[{symbol:'AAA',name:'Alpha'}],index=companyIndex(stocks);
  for(const title of ['Alpha reportedly hired a photographer','Alpha reportedly refuses to comment on acquisition',
    'Alpha reportedly rejects takeover rumors','Alpha reportedly will not buy Beta']){
    const byStock=coverage(index,[article(title)],now);
    assert.equal(researchList(stocks,byStock,now,now,index).get('AAA')[0].open,false);
  }
});

test('Coinbase keeps the direct regulatory report without implicating tagged exchanges',()=>{
  const index=companyIndex([{symbol:'COIN',name:'Coinbase Global, Inc.'},
    {symbol:'CBOE',name:'Cboe Global Markets, Inc.'},{symbol:'CME',name:'CME Group Inc.'}]);
  const n={...article('Court blocks trading on Coinbase, Kalshi - report'),tags:['COIN','CBOE','CME']};
  assert.deepEqual([...coverage(index,[n],now).keys()],['COIN']);
  assert.deepEqual([...index({t:'Cboe reportedly in talks'})],['CBOE']);
});

test('tracked copies cannot inflate corroboration or serve as their own evidence',()=>{
  const a={...article('Alpha in talks with Delta'),u:'https://news.example/view?id=1&v=en'};
  const b={...article('Possible Alpha merger',now-2,'BBC'),u:'https://news.example/view?v=en&utm_campaign=x&id=1#part'};
  const c={...article('Alpha mulls bid, Axios reports',now-3,'BBC'),u:'https://bbc.com/2'};
  const d=article('Alpha reportedly weighing a takeover',now-4,'Axios');
  assert.equal(reportingGroups([a,d,c,b]).length,1);
  assert.equal(reportingGroups([a,{...b,u:b.u.replace('id=1','id=2')}]).length,2);
  assert.deepEqual(reviewHistory([{...a,check:{at:now,result:'supports',url:b.u}}]),[]);
});

import {leadGroups} from '../js/attention.js';
test('only identifiable news leads count toward multi-group priority',()=>{
  const first=article('Alpha in talks with Delta');
  const list=[first,{...article('Alpha reportedly exploring bid',now-8,'BBC'),k:'community'},
    article('Alpha reportedly refuses to comment on deal',now-7,'Axios'),
    article('Alpha reportedly considering acquisition',now-6,'PR Newswire'),
    article('Alpha reportedly seeks a merger',now-5,'')];
  assert.deepEqual(leadGroups(list),[[first]]);
  assert.equal(leadGroups([...list,article('Alpha weighs offer for Delta',now-1,'BBC')]).length,2);
});

test('forecast date balance prevents one busy day from dominating model error',()=>{
  const f=d=>[d*DAY,.9,.1,-.1,.1,30,.5];
  const h={points:[[0,100],[30*DAY,110],[60*DAY,100]]};
  const {paired}=review({a:[f(0),f(30)],b:[f(0)]},{a:h,b:h});
  assert.equal(paired.dates,2);
  assert.ok(Math.abs(paired.dailyModel-.41)<1e-8);
  assert.equal(paired.dailyBaseline,.25);
  assert.ok(paired.dailyModel>paired.model);
});

test('double-volume filter requires both historical references',()=>{
  const base={symbol:'ABC',volume:2,medianVolumeRatio:2,score:4,close:10};
  assert.deepEqual(matches([base,{...base,volume:1.9},{...base,medianVolumeRatio:null},
    {...base,medianVolumeRatio:1.99}],{signal:'surge'}),[base]);
});

test('public headlines appear while company news is pending, then the combined feed saves once', async t => {
  const seen = [], saves = [];
  const store = {state:{items:[{id:'stock:ABC',type:'stock',symbol:'ABC'}],key:'test'},
    saveNews(next) { this.news=next; saves.push(next); }};
  let finish;
  t.mock.method(globalThis,'fetch',async url=>{
    if (url==='news') return Response.json({made:new Date(now).toISOString(),items:[article('Fresh headline',now)]});
    return new Promise(resolve=>{finish=resolve;});
  });
  const news=createNews({store,url:'news',now:()=>now,onChange(){seen.push(store.news);}});
  const run=news.run();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(seen[0].items[0].t,'Fresh headline');
  assert.equal(saves.length,0);
  finish(Response.json([{headline:'Company update',url:'https://example.com/abc',datetime:now/1000,source:'BBC'}]));
  await run;
  assert.deepEqual(seen[0].own,{});
  assert.equal(saves.length,1);
  assert.equal(saves[0].own['stock:ABC'].items[0].t,'Company update');
  assert.equal(saves[0].fetchedAt,now);
});
