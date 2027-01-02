import {el,button} from './dom.js';
import {price as usd} from './math.js';
import {combineMinutes} from './practice-replay.js';
import {patternSnapshot,patternCall,patternEvidence,patternMatches,patternResults} from './practice-pattern.js';
import {actions,trailing,newBook} from './practice-engine.js';

const et = new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const etSeconds = new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
const compact = new Intl.NumberFormat('en-US',{notation:'compact',maximumFractionDigits:1});
const clamp = (n,lo,hi) => Math.max(lo,Math.min(hi,n));
const hasSeconds=data=>!data.replay&&!data.blind&&data.seconds?.length>0;
const updateLabel=(node,value)=>{if(node.textContent!==value) node.textContent=value;};
const attr=(node,key,value)=>{if(node.getAttribute(key)!==value) node.setAttribute(key,value);};

const price = n => n >= 1e7 ? compact.format(n) : n > 0 && n < .0001 ? n.toExponential(2) :
  n.toFixed(n < .01 ? 7 : n < 1 ? 5 : n < 10 ? 3 : 2);

// Use the finest available input in the interval family for cumulative
// VWAP. The latest bucket contains only prints already supplied to the chart.
function indicators(raw,bars,seconds,flags){
  let ema,weighted=0,volume=0,i=0;
  return bars.map(([time,close],j)=>{
    ema=ema==null ? close : ema+(close-ema)*2/(flags.fast+1);
    while(i<raw.length && raw[i][0]<time+seconds*1000){
      const [,c,,h,l,,v]=raw[i++];
      if(v>0){weighted+=(h+l+c)/3*v; volume+=v;}
    }
    const row=[ema,volume ? weighted/volume : null];
    if(flags.sma&&j+1>=flags.slow){
      let sum=0;
      for(let k=j+1-flags.slow;k<=j;k++) sum+=bars[k][1];
      row[2]=sum/flags.slow;
    }
    if(flags.bands&&j>=19){
      let sum=0,variance=0;
      for(let k=j-19;k<=j;k++) sum+=bars[k][1];
      const m=sum/20;
      for(let k=j-19;k<=j;k++) variance+=(bars[k][1]-m)**2;
      const span=2*Math.sqrt(variance/20);
      row[3]=m-span;row[4]=m+span;
    }
    return row;
  });
}

function tradingLevels(position,orders,id) {
  const result=[];
  if(position){
    result.push(['Avg',position.avg,'ink'],['Stop',position.guard?.stop,'down'],
      ['TP',position.guard?.take,'up'],['Trail',trailing(position),'down']);
  }
  for(const o of orders) if(o.id===id&&!o.activated){
    const label=actions[o.side]?actions[o.side]+' '+o.kind.toLowerCase():o.kind;
    result.push([label,o.target,'wait']);
  }
  return result.filter(([,value])=>Number.isFinite(value));
}

function icon(path){
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 24 24');
  svg.setAttribute('aria-hidden','true');
  const p=document.createElementNS(svg.namespaceURI,'path');
  p.setAttribute('d',path);
  svg.append(p);
  return svg;
}

const horizons=[1,3,5,10];
const duration=seconds=>seconds<60?seconds+'s':seconds%60?Math.floor(seconds/60)+'m '+seconds%60+'s':seconds/60+'m';
const pct=new Intl.NumberFormat('en-US',{style:'percent',maximumFractionDigits:1});
const netPct=new Intl.NumberFormat('en-US',{style:'percent',maximumFractionDigits:3,signDisplay:'exceptZero'});
const sessionDate=new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',timeZone:'America/New_York'});

// Keep the observed rate separate from the technical signal. A direction
// match uses market orders on both sides, even if the desk has limit presets.
function confidencePanel(horizon,select){
  const rate=el('strong'),count=el('span'),warning=el('span',{class:'pc-small-sample'});
  const node=el('div',{class:'pc-confidence',hidden:true},
    el('div',{},'Historical confidence ',rate),el('div',{},count,warning));
  const pick=el('select',{'aria-label':'Outcome horizon',onchange:()=>select(+pick.value)},
    horizons.map(n=>el('option',{value:n,selected:n===horizon},n+(n===1?' bar':' bars'))));
  const result=el('p',{class:'pc-result'}),sample=el('p'),costs=el('p');
  const details=el('div',{class:'pc-method'},
    el('label',{},'Check outcome after',pick),result,sample,costs,
    el('p',{},'Matches use the same symbol, interval and indicator states. Trades start at the next open and end at the selected close. Tests skip gaps and overlapping outcomes. Past results don’t predict the next trade.'));
  function hide(){
    node.hidden=true;
    for(const line of [rate,count,warning,result,sample,costs]) updateLabel(line,'');
  }
  function show(data,seconds,horizon,snapshot,matches,notice){
    const b=data.book, preset=b.oneTap;
    const dollars=(preset?.enabled&&preset.mode==='dollars'?preset.amount:0)||b.defaultDollars||1000;
    const whole=b.wholeShares&&data.id.startsWith('stock:');
    const {total,wins,direction,average,first,last,rate:success}=patternResults(matches,snapshot,b,
      {qty:data.position?.qty,dollars,whole});
    const target=direction>0?'Long':direction<0?'Short':'No trade';
    const window=duration(seconds*horizon);
    node.hidden=false;
    updateLabel(rate,total?pct.format(success):'—');
    updateLabel(count,total?wins+' of '+total+' · '+target+' · '+window:'No completed matches · '+window);
    updateLabel(warning,total&&total<20?'Small sample':'');
    const definition=direction>0?'A long earned a net profit':direction<0?
      'A short earned a net profit':'Neither a long nor a short earned a net profit';
    updateLabel(result,total?definition+' in '+wins+' of '+total+' tests over '+window+'.'+
      (average!=null?' Mean net return '+netPct.format(average)+'.':''):
      'No eligible outcomes yet. More closed bars or a shorter horizon may help.');
    const range=total&&!data.blind?' · '+sessionDate.format(first)+' – '+sessionDate.format(last):'';
    updateLabel(sample,matches.candles+' usable bars'+range+'. '+notice);
    updateLabel(costs,'Modeled on '+usd(dollars)+(whole?' in whole shares':'')+' with '+b.takerFee+
      '% taker fee'+(b.commission?' + '+usd(b.commission):'')+' per fill, '+b.spread+' bps spread and '+
      b.slip+' bps slippage per side.'+(b.impact?' Size impact up to '+b.impact+' bps when volume is available.':'')+
      ' Historical depth is unavailable.');
  }
  return {node,details,pick,hide,show};
}

// Keep the recommendation independent of chart gestures and the order buttons.
// Only candle completion or a new history requires recomputing the indicators.
function patternGuide({guideEnabled=false,guideHorizon=5,saveGuide,guideHistory}){
  let enabled=guideEnabled,rawSource,period,snapshot,previous,archiveRows,merged,lastClosed;
  let horizon=horizons.includes(guideHorizon)?guideHorizon:5;
  let sample,priorBook,priorQty,priorNotice,priorId;
  const fallback=newBook();
  const confidence=confidencePanel(horizon,n=>{
    if(saveGuide?.(true,n)===false){confidence.pick.value=String(horizon);return;}
    horizon=n;sample=null;
    if(previous) update(...previous);
  });
  const verdict=el('strong',{class:'pc-verdict',role:'status','aria-atomic':'true'});
  const reason=el('span',{class:'pc-reason'}),context=el('span',{class:'pc-context'});
  const evidence=el('dl',{class:'pc-evidence'}),coverage=el('p');
  const explanation=el('div',{class:'pc-explanation',hidden:true},evidence,coverage,confidence.details,
    el('p',{},'Buy requires the close above the 5-bar average, the 5 above the 20 and RSI above 55. Sell uses the reverse order and RSI below 45.'),
    el('p',{},'A breakout or 10-bar momentum must agree. An opposing engulfing candle cancels the signal.'),
    el('p',{},'Hold keeps your position. Wait means no new entry. The call uses the price pattern. Confidence accounts for costs. Neither places orders.'));
  const why=button('Why',()=>{
    explanation.hidden=!explanation.hidden;
    attr(why,'aria-expanded',String(!explanation.hidden));
  },'pc-why',{'aria-expanded':'false'});
  const toggle=button([el('span',{'aria-hidden':'true'}),'Pattern guide'],()=>{
    if(saveGuide?.(!enabled,horizon)===false) return;
    enabled=!enabled;
    sync();
    if(enabled&&previous) update(...previous);
  },'pc-guide-switch',{role:'switch'});
  const body=el('div',{class:'pc-guide-body'},el('div',{},reason,context),why);
  const node=el('div',{class:'pc-guide'},el('div',{class:'pc-guide-row'},toggle,verdict),body,confidence.node,explanation);
  function sync(){
    attr(toggle,'aria-checked',String(enabled));
    verdict.hidden=body.hidden=!enabled;
    if(!enabled){
      explanation.hidden=true;attr(why,'aria-expanded','false');
      rawSource=snapshot=archiveRows=merged=sample=priorBook=null;
      confidence.hide();
      for(const el of [verdict,reason,context,evidence]) el.textContent='';
    }
  }
  function update(data,seconds){
    previous=[data,seconds];
    if(!enabled) return;
    const raw=(seconds<60?data.seconds:data.bars)??[];
    const until=data.replay||data.blind?(data.bars?.at(-1)?.[0]??-60000)+60000:Date.now();
    const step=seconds*1000,end=Math.floor(until/step)*step;
    const archive=data.replay||data.blind?undefined:guideHistory?.(data.id,seconds);
    // A delayed print can complete the previous bar after the clock crossed
    // the boundary. Never rescan history for an update to a forming bar.
    const last=raw.at(-1)?.[0]<end?raw.at(-1):raw.at(-2);
    const closedKey=last&&[last[0],last[1],last[6]].join('/');
    if(rawSource!==raw||period!==seconds||snapshot?.end!==end||priorId!==data.id||
        archiveRows!==archive?.rows||lastClosed!==closedKey){
      priorId=data.id;lastClosed=closedKey;rawSource=raw;period=seconds;archiveRows=archive?.rows;
      merged=archiveRows?.length?[...new Map([...archiveRows,...raw].map(r=>[r[0],r])).values()].sort((a,b)=>a[0]-b[0]):raw;
      snapshot=patternSnapshot(merged,seconds,until);
      sample=null;
      const readings=patternEvidence(snapshot,usd);
      evidence.hidden=!readings.length;
      evidence.replaceChildren(...readings.map(([key,value])=>el('div',{},el('dt',{},key),el('dd',{},value))));
      updateLabel(coverage,readings.length?'Based on the latest '+snapshot.count+' closed bars, even when you pan.':
        'The guide needs 21 consecutive closed bars. A gap restarts the count.');
    }
    const call=patternCall(snapshot,{qty:data.position?.qty,blocked:data.guideBlock,canBuy:data.canBuy});
    const label=data.blind?'Mystery':data.label||data.id?.split(':').at(-1)||'Market';
    const interval=duration(seconds);
    const book=data.book??fallback,qty=data.position?.qty;
    const notice=archive?.notice||'';
    const unavailable=data.guideBlock||snapshot.direction==null||(!qty&&snapshot.direction>0&&data.canBuy===false);
    confidence.details.hidden=!!unavailable;
    if(unavailable){
      if(!confidence.node.hidden) confidence.hide();
    }else if(!sample||confidence.node.hidden||priorBook!==book||priorQty!==qty||notice!==priorNotice){
      sample??=patternMatches(merged,seconds,snapshot,horizon);
      confidence.show({...data,book},seconds,horizon,snapshot,sample,notice);
      priorBook=book;priorQty=qty;priorNotice=notice;
    }
    const closed=snapshot.count?' · '+(seconds<60?etSeconds:et).format(end)+' ET close':'';
    updateLabel(context,label+' · '+interval+closed);
    updateLabel(reason,call.reason);
    attr(verdict,'data-action',call.action);
    updateLabel(verdict,call.action);
  }
  sync();
  return {node,update};
}

export function practiceChart(options={}){
  let data={bars:[]},bars=[],seconds=60,mode='candles',windowSize=null,end=null,cursor=null;
  let nextFrame=0,dead=false,geometry=null,pinch=null;
  const held=new Map();
  let press=null;
  function cancelPress(){
    if(!press) return;
    clearTimeout(press.timer);
    press=null;
    schedule();
  }
  function resetPointers(){
    cancelPress();
    held.clear();pinch=cursor=null;
  }
  const flags={volume:true,ema:false,vwap:false,trades:true,grid:true,fast:9,slow:20,sma:false,bands:false};
  const clock=t=>(seconds<60?etSeconds:et).format(t);
  let lines=[],dirty=true,markers;
  const changed=()=>{dirty=true;schedule();};
  const canvas=el('canvas',{role:'slider',tabindex:0,'aria-label':'Price chart, Eastern time',
    'aria-valuemin':1,'aria-valuemax':1,'aria-valuenow':1,'aria-valuetext':'Waiting for prices'});
  if(options.onPrice){
    canvas.setAttribute('aria-description','Right-click or hold still to see orders at a price. Press Enter to use the selected close.');
    canvas.setAttribute('aria-keyshortcuts','Enter');
  }
  const ctx=canvas.getContext('2d');
  const stamp=el('strong'),volume=el('span'),study=el('span');
  const fields=['O','H','L','C'].map(label=>el('span',{},label,el('b')));
  const details=el('div',{class:'pc-details'},stamp,volume,study);
  const candle=el('div',{class:'pc-candle'},fields);
  const pan=el('input',{type:'range',step:1,min:0,'aria-label':'Pan price chart'});
  const control=(text,label,fn)=>button(text,fn,'pc-control',{'aria-label':label,title:label});
  const latest=control('Latest','Follow latest price',()=>{end=cursor=null;schedule();});
  const scroll=el('div',{class:'pc-pan',hidden:true},pan,latest);
  const toggles=new Map();
  function toggle(text,label,flag){
    const node=control(text,label,()=>{flags[flag]=!flags[flag];changed();});
    toggles.set(flag,node);
    return node;
  }
  const studies=[
    toggle('Volume','Show volume bars','volume'),
    toggle('EMA 9','EMA 9, nine-bar exponential moving average','ema'),
    toggle('VWAP','VWAP, volume-weighted typical price over loaded bars','vwap'),
    toggle('Trades','Trades, show fills and order levels','trades')
  ];
  const widths=[5,15,30,60,300];
  const intervalNames=['Five-second bars','Fifteen-second bars','Thirty-second bars','One-minute bars','Five-minute bars'];
  const intervals=widths.map((n,i)=>control(n<60?n+'s':n/60+'m',intervalNames[i],()=>setIntervalSeconds(n)));
  const average=toggle('SMA 20','SMA 20, simple moving average','sma');
  const windows=(field,name,lengths)=>{
    const picker=el('select',{'aria-label':name+' bars',onchange:()=>{
      flags[field]=Number(picker.value);
      const id=field==='fast'?'ema':'sma',btn=toggles.get(id);
      btn.textContent=name+' '+picker.value;
      const description=btn.textContent+', '+(id==='ema'?'exponential':'simple')+' moving average';
      btn.title=description;btn.setAttribute('aria-label',description);
      flags[id]=true;changed();
    }},lengths.map(n=>el('option',{value:n,selected:flags[field]===n},n)));
    return el('label',{},name+' bars',picker);
  };
  const types=[control(icon('M7 3v4m0 8v6M4 7h6v8H4zM17 3v7m0 8v3m-3-11h6v8h-6z'),'Candles',()=>{mode='candles';schedule();}),
    control(icon('M2 18l6-8 5 4 9-10'),'Line chart',()=>{mode='line';schedule();})];
  const out=control('−','Zoom out',()=>zoom(1.55));
  const into=control('+','Zoom in',()=>zoom(1/1.55));
  const fit=control('Fit','Fit all visible history',()=>{windowSize=Infinity;end=cursor=null;schedule();});
  const group=(label,...controls)=>el('div',{class:'pc-group',role:'group','aria-label':label},controls);
  const panel=el('div',{class:'pc-settings',hidden:true},
    group('Additional overlays',average,toggle('Bands','Bollinger bands, 20 bars and two standard deviations','bands'),
      toggle('Grid','Horizontal grid lines','grid')),
    el('div',{class:'pc-periods'},windows('fast','EMA',[5,8,9,12,20,21,26,50]),windows('slow','SMA',[10,20,50,100,200])),
    el('p',{},'Seconds use captured live trades. Averages use the selected bar length. Bands show two standard deviations around the 20-bar mean. VWAP uses available volume in loaded history. Missing bars are skipped.'+(options.onPrice?' Hold still or right-click a price for order choices. Drag to inspect candles.':'')),
    el('p',{class:'pc-desktop-help'},'Scroll sideways to pan. Hold Ctrl or ⌘ and scroll to zoom around the pointer. Use the arrow keys to inspect bars.'));
  const settings=control(icon('M3 7h8m5 0h5M3 17h4m5 0h9M11 7a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0M7 17a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0'),
    'Chart settings',()=>{panel.hidden=!panel.hidden;settings.setAttribute('aria-expanded',String(!panel.hidden));});
  settings.setAttribute('aria-expanded','false');
  const zoomTools=group('Chart zoom',out,fit,into);zoomTools.classList.add('pc-zoom');
  const full=control(icon('M3 9V3h6M15 3h6v6M21 15v6h-6M9 21H3v-6'),'Expand chart',()=>expand(!expanded()));
  const tools=group('Chart options',settings,full);
  const toolbar=el('div',{class:'pc-tools'},group('Chart interval',intervals),group('Chart style',types),zoomTools,tools);
  const move=control('Exits','Adjust linked exits on chart',()=>edit(!draft));
  move.hidden=true;
  const overlays=group('Indicators',studies,move);overlays.classList.add('pc-indicators');
  const stage=el('div',{class:'pc-stage'},canvas);
  const symbol=el('strong'),feed=el('span');
  const heading=el('div',{class:'pc-heading'},symbol,feed);
  const actions=el('div',{class:'pc-actions'});
  const stops=level('stop','Stop-loss'),targets=level('take','Take-profit');
  const hint=el('p',{role:'status'});
  const apply=control('Apply exits','Apply exits',submitExits);
  const editor=el('div',{class:'pc-editor',hidden:true},stops.field,targets.field,hint,
    control('Cancel','Cancel exit changes',()=>edit(false)),apply);
  const guide=patternGuide(options);
  const node=el('section',{class:'practice-chart','aria-label':'Price history'},heading,guide.node,toolbar,panel,details,candle,stage,scroll,overlays,editor,actions);
  const pressed=(b,on)=>attr(b,'aria-pressed',String(on));

  // Handle gestures are isolated from chart scrubbing. Edits remain local
  // until Apply, and cannot be submitted after switching or closing a trade.
  let draft=null,drag=null,failure='';
  const tradeKey=({id,replay,position:p})=>p&&[id,replay,p.tradeId,p.at,p.qty,p.guard?.stop,p.guard?.take,p.guard?.trail].join('|');
  function edit(on){
    cancelPress();
    failure='';drag=null;draft=on?tradeKey(data):null;
    editor.hidden=!on;
    move.setAttribute('aria-expanded',String(on));
    for(const {key,handle,input} of [stops,targets]){
      handle.hidden=!on;
      if(on) input.value=data.position.guard?.[key]??'';
    }
    if(on){end=cursor=null;validate();}
    schedule();
  }
  function validate(){
    const {mark,qty}=data.position,direction=Math.sign(qty);
    const stop=stops.read(),take=targets.read();
    const invalid=[stops,targets].some(l=>l.input.validity.badInput);
    const error=failure?failure:invalid?'Enter valid prices.':
      stop!=null&&(!(stop>0)||(mark-stop)*direction<=0)?'Stop must be '+(qty>0?'below ':'above ')+price(mark)+'.':
      take!=null&&(!(take>0)||(take-mark)*direction<=0)?'Target must be '+(qty>0?'above ':'below ')+price(mark)+'.':'';
    updateLabel(hint,error||'Stop market and take-profit limit cover the full position. With both set, one cancels the other. Clear a level to remove it.'+
      (data.position.guard?.trail?' Trailing stop stays active.':''));
    hint.classList.toggle('down',!!error);
    const guard=data.position.guard;
    apply.disabled=!!error||!!drag||((guard?.stop??null)===stop&&(guard?.take??null)===take);
  }
  function submitExits(){
    if(!draft||draft!==tradeKey(data)||!data.onProtect) return;
    validate();
    if(apply.disabled) return;
    try{
      if(data.onProtect({stop:stops.read(),take:targets.read(),trail:data.position.guard?.trail},data.position)!==false) edit(false);
    }catch(error){failure=error.message;validate();}
  }
  function level(key,name){
    const adjust=()=>{failure='';schedule();};
    const input=el('input',{type:'number',min:0,step:'any',inputmode:'decimal',placeholder:'Optional',oninput:adjust});
    const handle=button('',()=>input.focus(),'pc-handle pc-'+key,{hidden:true,'aria-label':'Move '+name});
    const read=()=>input.value===''?null:input.valueAsNumber;
    const suggested=()=>data.position.mark*(1+(key==='stop'?-.005:.005)*Math.sign(data.position.qty));
    const value=()=>read()>0?read():suggested();
    const set=v=>{
      if(v<=0) return;
      input.value=String(Number(v.toFixed(clamp(4-Math.floor(Math.log10(v)),2,14))));
      adjust();
    };
    handle.addEventListener('touchstart',e=>e.stopPropagation(),{passive:true});
    handle.addEventListener('pointerdown',e=>{
      if(!geometry||!draft||drag||e.button!==0) return;
      handle.setPointerCapture(e.pointerId);
      moved=false;drag={id:e.pointerId,geometry,y:e.clientY,price:value()};
    });
    handle.addEventListener('pointermove',e=>{
      if(e.pointerId!==drag?.id) return;
      const {high,low,bottom,top}=drag.geometry;
      if(!drag.moved&&Math.abs(drag.y-e.clientY)<2) return;
      drag.moved=true;
      set(clamp(drag.price+(drag.y-e.clientY)*(high-low)/(bottom-top),low,high));
    });
    let moved=false;
    function finish(e){
      if(e.pointerId!==drag?.id) return;
      moved=drag.moved;
      drag=null;schedule();
    }
    for(const type of ['pointerup','pointercancel','lostpointercapture']) handle.addEventListener(type,finish);
    handle.addEventListener('click',e=>{
      if(moved&&e.detail) e.stopImmediatePropagation();
      moved=false;
    },true);
    handle.addEventListener('keydown',e=>{
      if(e.key!=='ArrowUp'&&e.key!=='ArrowDown') return;
      e.preventDefault();
      const v=value(),tick=10**clamp(Math.floor(Math.log10(v))-4,-14,-2);
      set(v+(e.key==='ArrowUp'?tick:-tick));
    });
    stage.append(handle);
    return {key,handle,input,field:el('label',{},name+' ($)',input),read,value};
  }

  // A viewport overlay works on iPhone and keeps the app's modal tickets
  // above the plot. Leave the chart mounted so zoom and live data survive.
  let quick=null;
  const placeholder=document.createComment('chart actions');
  const expanded=()=>node.classList.contains('pc-expanded');
  const inert=[];
  function mountActions(){
    if(!quick) return;
    if(quick.parentNode) quick.replaceWith(placeholder);
    actions.append(quick);
  }
  function restoreActions(){
    if(!quick) return;
    if(placeholder.parentNode) placeholder.replaceWith(quick);
    else quick.remove();
  }
  function setActions(row){
    if(expanded()) restoreActions();
    quick=row;
    if(expanded()) mountActions();
  }
  function exitKey(e){
    if(e.key!=='Escape'||document.querySelector('dialog[open]')) return;
    e.preventDefault();
    expand(false);
  }
  function expand(on){
    if(on===expanded()) return;
    resetPointers();
    node.classList.toggle('pc-expanded',on);
    full.setAttribute('aria-label',full.title=on?'Exit fullscreen':'Expand chart');
    full.replaceChildren(icon(on?'M3 9h6V3M15 3v6h6M21 15h-6v6M9 21v-6H3':'M3 9V3h6M15 3h6v6M21 15v6h-6M9 21H3v-6'));
    if(on){
      mountActions();
      node.setAttribute('role','dialog');node.setAttribute('aria-modal','true');
      for(let child=node;child.parentElement&&child!==document.body;child=child.parentElement){
        for(const sibling of child.parentElement.children){
          if(sibling===child||sibling.inert||sibling.matches('dialog,#note,script,link')) continue;
          sibling.inert=true;inert.push(sibling);
        }
      }
      document.addEventListener('keydown',exitKey);
    }else{
      for(const sibling of inert.splice(0)) sibling.inert=false;
      node.removeAttribute('role');node.removeAttribute('aria-modal');
      document.removeEventListener('keydown',exitKey);
      restoreActions();
    }
    if(!dead) full.focus({preventScroll:true});
    schedule();
  }

  function setIntervalSeconds(n){
    if(seconds===n||n<60&&!hasSeconds(data)) return;
    seconds=n;
    guide.update(data,seconds);
    geometry=windowSize=end=null;
    resetPointers();
    changed();
  }
  function schedule(){
    if(!nextFrame && !dead) nextFrame=requestAnimationFrame(render);
  }
  function zoom(factor,anchor=1,base=geometry){
    if(!base || !bars.length) return;
    const size=clamp(Math.round(base.count*factor),Math.min(5,bars.length),bars.length);
    const right=clamp(Math.round(base.start+base.count*anchor+size*(1-anchor)),size,bars.length);
    windowSize=size===bars.length?Infinity:size;
    end=right===bars.length?null:bars[right-1][0];
    cursor=null;
    schedule();
  }
  function paintReadout(index,lines){
    const row=bars[index];
    if(!row){
      stamp.textContent='Waiting for prices';
      volume.textContent=study.textContent='';
      for(const field of fields) field.lastChild.textContent='—';
      canvas.setAttribute('aria-valuetext','Waiting for prices');
      return;
    }
    const [t,c,o,h,l,,v]=row;
    const values=[o,h,l,c].map(price);
    updateLabel(stamp,clock(t)+' ET');
    updateLabel(volume,v>0?'Vol '+compact.format(v):'');
    updateLabel(study,[flags.ema?'EMA '+price(lines[index][0]):'',
      flags.vwap?'VWAP '+(lines[index][1]==null?'—':price(lines[index][1])):'',
      flags.sma?'SMA '+(lines[index][2]==null?'—':price(lines[index][2])):'',
      flags.bands?'Bands '+(lines[index][3]==null?'—':price(lines[index][3])+'–'+price(lines[index][4])):''].filter(Boolean).join('  ·  '));
    fields.forEach((field,j)=>updateLabel(field.lastChild,values[j]));
    fields[3].lastChild.className=c>=o?'up':'down';
    attr(canvas,'aria-valuetext',stamp.textContent+', open '+values[0]+', high '+values[1]+', low '+values[2]+
      ', close '+values[3]+', '+volume.textContent+' '+study.textContent);
  }
  function render(){
    nextFrame=0;
    if(dead || !node.isConnected) return;
    const w=canvas.clientWidth,h=canvas.clientHeight,ratio=Math.min(devicePixelRatio||1,3);
    if(!w || !h) return;
    if(canvas.width!==Math.round(w*ratio) || canvas.height!==Math.round(h*ratio)){
      canvas.width=Math.round(w*ratio); canvas.height=Math.round(h*ratio);
    }
    ctx.setTransform(ratio,0,0,ratio,0,0);
    ctx.clearRect(0,0,w,h);
    const style=getComputedStyle(node);
    const color=name=>style.getPropertyValue('--'+name).trim();
    if(dirty){
      const raw=(seconds<60?data.seconds:data.bars)??[];
      bars=seconds===5?raw:combineMinutes(raw,seconds/60);
      lines=flags.ema||flags.vwap||flags.sma||flags.bands?indicators(raw,bars,seconds,flags):null;
      dirty=false;
    }
    updateLabel(symbol,data.blind?'Mystery':data.label||data.id?.split(':').at(-1)||'Market');
    updateLabel(feed,data.blind?'Blind replay':data.replay?'Replay':data.source||'');
    const total=bars.length;
    move.hidden=!(data.position?.mark>0&&data.onProtect&&total);
    if(draft) validate();
    const count=Math.min(total,windowSize??Math.max(30,Math.floor(w/7)));
    const right=end===null?total:Math.max(count,bars.findLastIndex(b=>b[0]<=end)+1);
    const start=right-count;
    const selected=cursor===null?right-1:clamp(bars.findLastIndex(b=>b[0]<=cursor),start,right-1);
    paintReadout(selected,lines);
    intervals.forEach((b,i)=>{
      b.hidden=widths[i]<60&&!hasSeconds(data);
      pressed(b,seconds===widths[i]);
    });
    types.forEach((b,i)=>pressed(b,mode===['candles','line'][i]));
    for(const [key,b] of toggles) pressed(b,flags[key]);
    into.disabled=count<=5;
    out.disabled=fit.disabled=count===total;
    attr(canvas,'aria-valuemax',String(Math.max(total,1)));
    attr(canvas,'aria-valuenow',String(Math.max(1,selected+1)));
    scroll.hidden=count===total;
    if(!scroll.hidden){
      pan.max=total-count;pan.value=start;
      pan.setAttribute('aria-valuetext',clock(bars[start][0])+' to '+clock(bars[right-1][0])+' ET');
      latest.disabled=end===null;
    }
    if(!count){
      geometry=null;
      ctx.textAlign='center';ctx.fillStyle=color('soft');ctx.font='500 13px "DM Sans", system-ui';
      ctx.fillText('No bars yet',w/2,h/2);
      return;
    }
    const shown=bars.slice(start,right);
    let high=-Infinity,low=Infinity,maxVol=0;
    for(let j=0;j<count;j++){
      const [,c,,hi,lo,,v]=shown[j];
      high=Math.max(high,mode==='line'?c:hi);
      low=Math.min(low,mode==='line'?c:lo);
      if(v>maxVol) maxVol=v;
      if(lines) for(const estimate of [flags.ema?lines[j+start][0]:null,flags.vwap?lines[j+start][1]:null,...lines[j+start].slice(2)]){
        if(estimate!=null){ high=Math.max(high,estimate); low=Math.min(low,estimate); }
      }
    }
    if(draft){
      high=Math.max(high,stops.value(),targets.value(),data.position.mark);
      low=Math.min(low,stops.value(),targets.value(),data.position.mark);
    }
    const pad=Math.max((high-low)*.10,high*.00008);
    high+=pad; low=Math.max(0,low-pad);
    // Freeze the price scale while dragging, including during new quotes.
    if(drag) ({high,low}=drag.geometry);
    if(press) ({high,low}=press.scale);
    const volHeight=flags.volume&&maxVol>0 ? Math.floor(h*.15):0;
    const top=10,bottom=h-28-volHeight;
    ctx.font='500 11px "DM Sans", system-ui';
    const width=Math.max(5,w-12-Math.ceil(Math.max(ctx.measureText(price(high)).width,ctx.measureText(price(low)).width)));
    const step=width/Math.max(count,5);
    const x=j=>(j+.5)*step;
    const y=p=>top+(high-p)/(high-low)*(bottom-top);
    geometry={start,count,selected,width,step,top,bottom,high,low};
    const line=(x1,y1,x2,y2,ink,size=1)=>{
      ctx.strokeStyle=ink;ctx.lineWidth=size;ctx.beginPath();ctx.moveTo(x1,y1);
      ctx.lineTo(x2,y2);ctx.stroke();
    };
    const text=(label,x,y,ink,align='right')=>{
      ctx.fillStyle=ink;ctx.textAlign=align;ctx.textBaseline='middle';ctx.fillText(label,x,y);
    };
    const pill=(label,px,py,bg,fg)=>{
      const l=ctx.measureText(label).width+8;
      ctx.fillStyle=bg;ctx.beginPath();
      if(ctx.roundRect) ctx.roundRect(px-l,py-9,l,18,4);
      else ctx.rect(px-l,py-9,l,18);
      ctx.fill();
      text(label,px-4,py,fg);
    };
    const last=shown.at(-1)[1], positive=color('positive'), negative=color('negative');
    const slope=last>=shown[0][2], ink=slope?color('up'):color('down');
    const guide=press?.level??shown[selected-start][1];
    for(let j=0;j<=4;j++){
      const p=low+(high-low)*j/4;
      if(flags.grid) line(0,y(p),width,y(p),color('line'));
      if(Math.abs(y(p)-y(guide))>16) text(price(p),w-3,y(p),color('soft'));
    }
    const ticks=Math.max(1,Math.floor(width/72));
    let previous=-Infinity;
    for(let k=0;k<=ticks;k++){
      const j=Math.round((count-1)*k/ticks);
      const gutter=seconds<60?25:16;
      const px=clamp(x(j),gutter,width-gutter);
      if(px-previous<gutter*2+6) continue;
      text(clock(shown[j][0]),px,h-10,color('soft'),'center');
      previous=px;
    }
    const path=(get,ink,size,gradient=false)=>{
      ctx.beginPath();
      let first=-1;
      for(let j=0;j<count;j++){
        const v=get(j);
        if(v==null) continue;
        if(first<0){ctx.moveTo(x(j),y(v));first=j;}
        else ctx.lineTo(x(j),y(v));
      }
      if(first<0) return;
      ctx.lineWidth=size;ctx.strokeStyle=ink;ctx.lineJoin='round';ctx.stroke();
      if(gradient){
        ctx.lineTo(x(count-1),bottom);ctx.lineTo(x(first),bottom);ctx.closePath();
        const g=ctx.createLinearGradient(0,top,0,bottom);g.addColorStop(0,ink);g.addColorStop(1,'transparent');
        ctx.globalAlpha=.18;ctx.fillStyle=g;ctx.fill();ctx.globalAlpha=1;
      }
    };
    const body=Math.max(1/ratio,step*.68);
    for(let j=0;j<count;j++){
      const [,c,o,hi,lo,,v]=shown[j];
      const tint=c>=o?positive:negative;
      if(mode==='candles'){
        line(x(j),y(hi),x(j),y(lo),tint,Math.min(1.2,body));
        ctx.fillStyle=tint;
        ctx.fillRect(x(j)-body/2,Math.min(y(c),y(o)),body,Math.max(1,Math.abs(y(c)-y(o))));
      }
      if(volHeight && v>0){
        const height=Math.max(1,volHeight*v/maxVol);
        ctx.globalAlpha=.53;ctx.fillStyle=tint;
        ctx.fillRect(x(j)-body/2,h-23-height,body,height);ctx.globalAlpha=1;
      }
    }
    if(mode==='line') path(j=>shown[j][1],slope?color('graph'):negative,2,true);
    if(flags.ema) path(j=>lines[j+start][0],color('pc-ema'),1.6);
    if(flags.vwap) path(j=>lines[j+start][1],color('pc-vwap'),1.6);
    if(flags.sma) path(j=>lines[j+start][2],color('pc-sma'),1.6);
    if(flags.bands){
      ctx.setLineDash([4,3]);
      for(const k of [3,4]) path(j=>lines[j+start][k],color('soft'),1.3);
      ctx.setLineDash([]);
    }
    if(flags.trades && right===total){
      const occupied=[];
      const levels=tradingLevels(data.position,data.orders??[],data.id);
      for(const [label,value,tone] of levels){
        if(value<low || value>high || (draft&&(label==='Stop'||label==='TP'))) continue;
        const py=y(value);
        ctx.setLineDash([4,4]);line(0,py,width,py,color(tone));ctx.setLineDash([]);
        if(occupied.some(n=>Math.abs(n-py)<19)) continue;
        occupied.push(py);
        pill(label+' '+price(value),Math.min(width,ctx.measureText(label+' '+price(value)).width+8),
          py,color('sunk'),color(tone));
      }
    }
    if(flags.trades && data.fills?.length){
      // Reuse the index during scrubs, live marks and zoom gestures.
      const {fills,id}=data;
      if(markers?.fills!==fills||markers.length!==fills.length||markers.id!==id||markers.seconds!==seconds){
        const buckets=new Map(),interval=seconds*1000;
        for(const f of fills){
          if(f.id!==id) continue;
          const key=Math.floor(f.at/interval)*interval,buy=f.side==='buy'||f.side==='cover';
          if(!buckets.has(key)) buckets.set(key,new Set());
          buckets.get(key).add(buy);
        }
        markers={fills,length:fills.length,id,seconds,buckets};
      }
      for(let j=0;j<shown.length;j++) for(const buy of markers.buckets.get(shown[j][0])??[]){
        const direction=buy?1:-1,px=x(j),py=y(shown[j][mode==='line'?1:buy?4:3])+direction*3;
        ctx.beginPath();ctx.moveTo(px,py);ctx.lineTo(px-4,py+direction*7);ctx.lineTo(px+4,py+direction*7);ctx.closePath();
        ctx.fillStyle=color(buy?'up':'down');ctx.fill();ctx.strokeStyle=color('ground');ctx.lineWidth=1;ctx.stroke();
      }
    }
    const scrub=cursor!=null,px=x(selected-start),py=y(guide);
    const highlight=scrub?color('ink'):ink;
    ctx.setLineDash([3,4]);line(0,py,width,py,highlight);
    if(scrub) line(px,top,px,h-22,color('soft'));
    ctx.setLineDash([]);
    if(scrub||mode==='line'){
      ctx.beginPath();ctx.arc(px,py,4,0,2*Math.PI);ctx.fillStyle=highlight;ctx.fill();
      ctx.lineWidth=1.5;ctx.strokeStyle=color('ground');ctx.stroke();
    }
    pill(price(guide),w,py,highlight,color('ground'));
    if(draft) for(const {key,value,handle,read} of [stops,targets]){
      const v=value(),py=y(v),stop=key==='stop';
      handle.style.top=clamp(py,20,h-20)+'px';
      updateLabel(handle,(read()>0?'':'＋ ')+(stop?'SL ':'TP ')+price(v));
      handle.classList.toggle('pc-suggest',!(read()>0));
      if(read()>0){
        ctx.setLineDash([6,3]);line(0,py,width,py,stop?negative:positive,1.5);ctx.setLineDash([]);
      }
    }
  }

  function inspect(px){
    if(!geometry) return;
    const {step,start,count}=geometry;
    cursor=bars[start+clamp(Math.floor(px/step),0,count-1)][0];
    schedule();
  }
  function distance(){
    const [a,b]=[...held.values()];
    return Math.max(1,Math.hypot(a.x-b.x,a.y-b.y));
  }
  function selectedPrice(e,x,rect){
    if(!options.onPrice||draft||!geometry||x<0||x>geometry.width) return;
    const y=e.clientY-rect.top,{top,bottom,high,low}=geometry;
    if(y<top||y>bottom) return; // Volume bars and time labels have no price.
    return high-(y-top)/(bottom-top)*(high-low);
  }
  // Arm only on the original down event. A scrub that returns to its
  // starting point or a pinch that loses a finger can never rearm it.
  function armPrice(e,x,rect){
    if(e.isPrimary===false) return;
    const level=selectedPrice(e,x,rect);
    if(!(level>0)) return;
    const pending=press={pointer:e.pointerId,x:e.clientX,y:e.clientY,scale:geometry,level};
    pending.timer=setTimeout(()=>{
      if(press!==pending) return;
      cancelPress();
      if(dead||draft||document.hidden||!canvas.isConnected||held.size!==1||
        !held.has(pending.pointer)||!canvas.hasPointerCapture(pending.pointer)||
        document.querySelector('dialog[open]')) return;
      const now=canvas.getBoundingClientRect();
      if(['width','height','top','left'].some(k=>Math.abs(now[k]-rect[k])>1)) return;
      options.onPrice(data.id,level);
    },500);
  }
  function otherPointer(e){
    if(press&&press.pointer!==e.pointerId) cancelPress();
  }
  document.addEventListener('pointerdown',otherPointer,true);
  document.addEventListener('visibilitychange',cancelPress);
  window.addEventListener('blur',cancelPress);
  canvas.addEventListener('contextmenu',e=>{
    if(!options.onPrice) return;
    e.preventDefault();
    // Touch uses the movement-checked timer above. A desktop secondary
    // click opens the same choices, including on a Mac with Control-click.
    if(dead||held.size||e.pointerType==='touch'||(e.button!==2&&!e.ctrlKey)||
       document.hidden||document.querySelector('dialog[open]')) return;
    const rect=canvas.getBoundingClientRect();
    const level=selectedPrice(e,e.clientX-rect.left,rect);
    if(level>0) options.onPrice(data.id,level);
  });
  canvas.addEventListener('wheel',e=>{
    if(!geometry||dead||draft||held.size) return;
    const {width,step,count,start}=geometry;
    const unit=e.deltaMode===1?16:e.deltaMode===2?width:1;
    if((e.ctrlKey||e.metaKey)&&e.deltaY){
      e.preventDefault();
      const anchor=clamp((e.clientX-canvas.getBoundingClientRect().left)/width,0,1);
      zoom(Math.exp(clamp(e.deltaY*unit*.009,-1,1)),anchor);
    }else if(Math.abs(e.deltaX)>Math.abs(e.deltaY)&&count<bars.length){
      e.preventDefault();
      const distance=Math.max(1,Math.round(Math.abs(e.deltaX)*unit/step));
      const right=clamp(start+count+Math.sign(e.deltaX)*distance,count,bars.length);
      end=right===bars.length?null:bars[right-1][0];
      cursor=null;
      schedule();
    }
  },{passive:false});
  // Prevent the app's global pull-to-refresh from starting on the plot.
  canvas.addEventListener('touchstart',e=>e.stopPropagation(),{passive:true});
  canvas.addEventListener('pointerdown',e=>{
    if(!geometry || held.size>=2 || e.button!==0 || (e.ctrlKey&&e.pointerType==='mouse')) return;
    const rect=canvas.getBoundingClientRect(),x=e.clientX-rect.left;
    canvas.setPointerCapture(e.pointerId);
    held.set(e.pointerId,{x,y:e.clientY});
    if(held.size===2){
      const [a,b]=[...held.values()];
      pinch={base:geometry,distance:distance(),anchor:clamp((a.x+b.x)/2/geometry.width,0,1)};
    }else{
      armPrice(e,x,rect);
      inspect(x);
    }
  });
  canvas.addEventListener('pointermove',e=>{
    if(!geometry) return;
    const x=e.clientX-canvas.getBoundingClientRect().left;
    if(press?.pointer===e.pointerId){
      const moved=p=>Math.hypot(p.clientX-press.x,p.clientY-press.y)>5;
      if(moved(e)||e.getCoalescedEvents?.().some(moved)) cancelPress();
    }
    if(held.has(e.pointerId)) held.set(e.pointerId,{x,y:e.clientY});
    if(pinch && held.size===2) zoom(pinch.distance/distance(),pinch.anchor,pinch.base);
    else if(held.size || e.pointerType==='mouse') inspect(x);
  });
  function release(e){
    if(press?.pointer===e.pointerId) cancelPress();
    held.delete(e.pointerId);
    pinch=null;
    if(!held.size){cursor=null;schedule();}
  }
  for(const type of ['pointerup','pointercancel','lostpointercapture']) canvas.addEventListener(type,release);
  canvas.addEventListener('pointerleave',e=>{if(!held.size) release(e);});
  canvas.addEventListener('keydown',e=>{
    if(!geometry) return;
    const current=geometry.selected;
    const key=e.key;
    if(['ArrowLeft','ArrowDown','ArrowRight','ArrowUp','Home','End'].includes(key)){
      const i=key==='Home'?0:key==='End'?bars.length-1:clamp(current+(['ArrowLeft','ArrowDown'].includes(key)?-1:1),0,bars.length-1);
      if(i<geometry.start) end=bars[i+geometry.count-1][0];
      if(i>=geometry.start+geometry.count) end=bars[i][0];
      cursor=bars[i][0];
      if(i===bars.length-1) end=null;
      schedule();
    }else if(key==='Enter'&&options.onPrice&&!draft){
      if(!e.repeat&&!held.size) options.onPrice(data.id,bars[current][1]);
    }else if(key==='Escape'){cancelPress();cursor=end=null;schedule();}
    else if(['+','=','-'].includes(key)) zoom(key==='-'?1.55:1/1.55);
    else return;
    e.preventDefault();
  });
  canvas.addEventListener('blur',()=>{if(!held.size){cursor=null;schedule();}});
  pan.oninput=()=>{
    if(!geometry) return;
    const right=Math.min(bars.length,Number(pan.value)+geometry.count);
    end=right===bars.length?null:bars[right-1][0];
    cursor=null;schedule();
  };
  const resize=new ResizeObserver(schedule);
  resize.observe(canvas);
  const theme=new MutationObserver(schedule);
  theme.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
  const scheme=matchMedia('(prefers-color-scheme: dark)');
  scheme.addEventListener('change',schedule);
  document.fonts.ready.then(schedule);
  return {
    node,actions,setActions,expanded,collapse:()=>{resetPointers();expand(false);},
    source(label,guideBlock,canBuy){
      if(dead) return;
      const change=!data.replay&&!data.blind&&label!==data.source;
      if(change||guideBlock!==data.guideBlock||canBuy!==data.canBuy){
        data={...data,guideBlock,canBuy,source:change?label:data.source};
      }
      if(change) updateLabel(feed,label);
      guide.update(data,seconds);
    },
    update(next){
      if(dead) return;
      if(next.fills!==data.fills) markers=null;
      const family=seconds<60?'seconds':'bars';
      if(next.id!==data.id || next.replay!==data.replay || !next[family]?.length ||
          next[family].at(-1)[0]<(data[family]?.at(-1)?.[0]??0)){
        geometry=end=windowSize=null;
        resetPointers();
      }
      if((next.interval===1||next.interval===5) && next.interval!==data.interval) setIntervalSeconds(next.interval*60);
      if(seconds<60&&!hasSeconds(next)) setIntervalSeconds(60);
      if(draft&&(tradeKey(next)!==draft||!next.onProtect||!(next.position?.mark>0)||
        !(seconds<60?next.seconds:next.bars)?.length)) edit(false);
      data=next;
      guide.update(data,seconds);
      changed();
    },
    destroy(){
      dead=true;
      resetPointers();
      document.removeEventListener('pointerdown',otherPointer,true);
      document.removeEventListener('visibilitychange',cancelPress);
      window.removeEventListener('blur',cancelPress);
      expand(false);
      cancelAnimationFrame(nextFrame);
      resize.disconnect();theme.disconnect();scheme.removeEventListener('change',schedule);
    }
  };
}
