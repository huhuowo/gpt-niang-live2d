import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {features,panelState,validOption,createRate,createFrameMeter,startupMode,restoredSettings} from '../src/settings.mjs';
import {pacing} from '../src/pacing.mjs';
import {createAttention} from '../src/attention.mjs';
import {trimmedView} from '../src/character.mjs';
import {locate,locationSettings} from '../src/position.mjs';

test('first launch defaults to full, saves user choice, and respects explicit launch flags',()=>{
  for(const saved of [undefined,null,'unknown','full'])assert.equal(startupMode(saved),'full');
  assert.equal(startupMode('lite'),'lite');
  assert.equal(startupMode('full',['--lite']),'lite');
  assert.equal(startupMode('lite',['--full']),'full');
  assert.equal(startupMode(undefined,[],true),'lite');
  assert.equal(startupMode(undefined,['--full'],true),'full');
});
test('legacy power settings cannot change the target, cross IPC or be set again',()=>{
  for(const key of ['adaptive','saver','idleMode']){
    for(const value of [false,true,'saver','adaptive','constant']){
      const old={[key]:value,frameLimit:50};
      assert.equal(features(old).frameLimit,50);
      assert(!validOption(key,value)&&!(key in features(old))&&!(key in panelState(old,{})));
    }
  }
});
test('restore defaults keeps the model, anchor, position, startup and update preferences',()=>{
  const saved={...locationSettings({scale:1.2,side:'right',anchor:'right',right:38,bottom:10}),
    model:'local pack',mode:'lite',autoStart:false,autoUpdate:false,followHost:false,followMouse:false,showTray:true,
    autoQuoteEnabled:true,bubbleFit:'manual',frameLimit:50,stars:false,zoom:2.25,saver:true,soundOn:false};
  const restored=restoredSettings(saved);
  for(const name of ['model','side','anchor','right','autoStart','autoUpdate'])assert.equal(restored[name],saved[name]);
  assert.equal(restored.scale,.8);assert.equal(restored.bubbleScale,.6);
  assert.equal(restored.mode,'full');assert.equal(restored.frameLimit,60);
  assert.equal(restored.zoom,undefined);assert.equal(restored.autoQuoteEnabled,false);
  assert.equal(restored.showTray,false);
  assert(restored.stars&&restored.soundOn&&restored.followHost&&restored.followMouse);
  assert(!('saver' in restored));assert.equal(restored.followStrength,1.1);
  assert.deepEqual(restoredSettings(restored),restored);
  assert(validOption('resetDefaults',true)&&!validOption('resetDefaults','true'));
  assert.equal(saved.mode,'lite');
});
test('automatic updates default on, accept booleans only and expose a read-only runtime status',()=>{
  assert.equal(panelState({},{}).autoUpdate,true);
  for(const value of [undefined,null,false,true,'true','false',0,1,{}]){
    assert.equal(panelState({autoUpdate:value},{}).autoUpdate,value!==false);
    assert.equal(validOption('autoUpdate',value),typeof value==='boolean');
    assert(!('autoUpdate' in features({autoUpdate:value})));
  }
  assert.equal(panelState({updateStatus:'old'},{}).updateStatus,'');
  assert.equal(panelState({},{updateStatus:{private:true}}).updateStatus,'');
  assert.equal(panelState({},{updateStatus:'已准备好'}).updateStatus,'已准备好');
  assert(!validOption('updateStatus','已准备好')&&!validOption('updateStatus',true));
});
test('tray visibility is opt-in, strictly boolean and separate from rendering',()=>{
  assert.equal(panelState({},{}).showTray,false);
  for(const value of [undefined,null,false,true,'true','false',0,1,{}]){
    assert.equal(panelState({showTray:value},{}).showTray,value===true);
    assert.equal(validOption('showTray',value),typeof value==='boolean');
    assert(!('showTray' in features({showTray:value})));
  }
});
test('panel data contains only typed options, never model or account data',()=>{
  const options={...features({rub:false,followMouse:false}),model:'private',sensitive:42,mode:'lite',scale:1.2,followHost:true};
  const state=panelState(options,{astra:true,music:false,loading:false});
  assert(!('model' in state||'sensitive' in state));
  assert(state.stars&&!state.rub&&!state.followMouse&&!state.saver);
  assert.equal(state.zoom,0);
  assert(!('wings' in state));
  for(const [k,v] of Object.entries(state)){
    if(!['astra','loading','whole','updateStatus'].includes(k))assert(validOption(k,v),k);
  }
  for(const pair of [['music',1],['mode','bad'],['scale',Infinity],['scale',.3],['model','file'],['__proto__',true],['astra',true]])
    assert(!validOption(...pair));
  assert.equal(panelState({...options,zoom:1},{astra:true}).whole,true);
  assert.equal(panelState(options,{astra:false}).zoom,1);
});
test('framing is numeric and independent from the default-enabled features',()=>{
  assert(!validOption('wings',true));
  assert(!('wings' in features({wings:true})));
  for(const zoom of [0,1,1.94,2.25,2.6]){
    assert(validOption('zoom',zoom));
    const state=panelState({zoom:zoom||undefined,wingMotion:false},{astra:true});
    assert.equal(state.zoom,zoom);
    assert.equal(state.whole,zoom===1);
    assert.equal(state.wingMotion,false);
  }
  for(const zoom of ['0','1.94',2,1.95,Infinity,null,undefined,false])assert(!validOption('zoom',zoom));
  for(const key of ['companion','quotaLook','wingMotion']){
    assert.equal(features()[key],true);
    assert.equal(features({[key]:false})[key],false);
    assert(validOption(key,false)&&validOption(key,true)&&!validOption(key,1));
  }
});
test('typing avoidance and opt-in idle peeking are independent of companionship',()=>{
  const old={peekMode:'both',peekIdle:90,companion:false,typingGlance:false};
  assert.equal(features(old).typingAvoid,true);
  assert.equal(panelState(old,{}).typingAvoid,true);
  assert.equal(features(old).idlePeek,false);
  assert.equal(panelState(old,{}).idlePeek,false);
  assert(!validOption('peekMode','both'));
  assert(!('peekMode' in features(old))&&!('peekMode' in panelState(old,{})));
  assert.equal(features().peekIdle,15);
  for(const n of [3,15,120])assert(validOption('peekIdle',n));
  for(const n of [2,30.5,121,'15'])assert(!validOption('peekIdle',n));
  for(const value of [true,false,null,0,1,'false','true',undefined]){
    assert.equal(validOption('typingAvoid',value),typeof value==='boolean');
    assert.equal(features({...old,typingAvoid:value}).typingAvoid,value!==false);
    assert.equal(validOption('idlePeek',value),typeof value==='boolean');
    assert.equal(features({...old,idlePeek:value}).idlePeek,value===true);
  }
  const reset=restoredSettings({...locationSettings({}),typingAvoid:false,idlePeek:true});
  assert.equal(reset.typingAvoid,true);
  assert.equal(reset.idlePeek,false);
});
test('peek and expression settings survive reload, reject invalid data and restore defaults',()=>{
  const defaults={peekPosition:0,peekHeight:100,peekSpeed:650,peekHold:3,
    expressionChance:55,expressionStrength:100,expressionStyle:'natural'};
  const chosen={peekPosition:-32,peekHeight:128,peekSpeed:777,peekHold:2.5,
    expressionChance:0,expressionStrength:150,expressionStyle:'playful'};
  const saved=JSON.parse(JSON.stringify(features({...chosen,companion:false})));
  const panel=panelState({...saved,followHost:false,zoom:1},{astra:true});
  const reset=restoredSettings({...locationSettings({scale:1}),...chosen});
  for(const [key,value] of Object.entries(defaults)){
    assert.equal(features()[key],value,key);
    assert.equal(panel[key],chosen[key],key);
    assert.equal(reset[key],value,key);
    for(const invalid of [null,NaN,Infinity,true,false,'',{},[value],'unknown']){
      assert(!validOption(key,invalid),key);
      assert.equal(features({[key]:invalid})[key],value,key);
    }
  }
  for(const expressionStyle of ['natural','playful','calm'])assert.equal(features({expressionStyle}).expressionStyle,expressionStyle);
  for(const [key,min,max] of [['peekPosition',-100,100],['peekHeight',55,140],['peekSpeed',250,1400],
    ['peekHold',1,12],['expressionChance',0,100],['expressionStrength',0,150]]){
    for(const value of [min,max])assert(validOption(key,value),key);
    for(const value of [min-1,max+1,String(min)])assert(!validOption(key,value),key);
    assert.equal(validOption(key,min+.5),key==='peekHold',key);
  }
});
test('right-click opens a single concise panel, without the GPU model or an advanced wall',()=>{
  const html=readFileSync(new URL('../src/panel.html',import.meta.url),'utf8');
  assert.doesNotMatch(html,/<details|id="adapter"|id="idleMode"/);
  const controls=Array.from(html.matchAll(/<(?:input|select)\b[^>]*?\bid="(\w+)"/g),m=>m[1]);
  assert.deepEqual(controls.sort(),['followHost','idlePeek','mode','scale','typingAvoid']);
  for(const id of ['fps','cpu','memory','more','reset','dismiss'])assert(html.includes('id="'+id+'"'));
  const src=readFileSync(new URL('../src/main.mjs',import.meta.url),'utf8');
  assert.match(src,/if\(k==='menu'\)panel\.open\(\)/);
});
test('bottom trim preserves scale and the lower anchor in both portrait frames',()=>{
  const s=locationSettings({scale:1.2});
  const frame={left:0,top:0,right:1440,bottom:900};
  const girl=(trim,wide)=>locate({...s,trim},frame,wide).geometry.girl;
  const full=girl(0,true);
  assert.equal(features().trim,3);
  assert.equal(features().followStrength,1.1);
  for(const n of [0,.55,1,1.1,1.2])assert.equal(features({followStrength:n}).followStrength,n);
  for(const n of [-.1,1.3,'1',Infinity,null])assert(!validOption('followStrength',n));
  assert.equal(features().lens,1);
  assert(validOption('lens',.75)&&validOption('lens',1.3));
  for(const value of [null,.7,1.31,'1',NaN])assert(!validOption('lens',value));
  for(const trim of [-1,'6',null,.4,51,Infinity])assert(!validOption('trim',trim));
  for(let trim=0;trim<=50;trim++){
    const g=girl(trim,true),r=g.height/g.width;
    const close=girl(trim,false),baseClose=girl(0,false);
    assert.equal(close.width,baseClose.width);
    assert(Math.abs(baseClose.y+baseClose.height-close.y-close.height)<1e-8);
    assert(Math.abs(full.y+full.height-g.y-g.height)<1e-8);
    assert.equal(g.width,full.width);
    const base={zoom:1.7578125,panY:-.53,panX:.005};
    const converted=trimmedView(base,r);
    for(const y of [-.29,-.26,0,.095]){
      const at=(v,h)=>h*(.5+y*v.zoom-v.panY/2);
      assert(Math.abs(at(converted,g.height)-at(base,full.height))<1e-8);
    }
  }
});
test('the lowest 1% comes from mean frame time, not average FPS',()=>{
  assert.equal(pacing([]).low,null);
  const frames=[...new Array(198).fill(16),30,70];
  const sample=pacing(frames);
  assert.equal(sample.low,20);assert.equal(sample.p99,16);
  assert.equal(sample.maxMs,70);assert.equal(sample.slow,1);
  assert.equal(features().frameLimit,60);
  assert.equal(features({frameLimit:50}).frameLimit,50);
  assert.equal(features({frameLimit:900}).frameLimit,60);
  assert(!validOption('frameLimit','60')&&!validOption('frameLimit',90));
  for(const k of ['manual','balanced','equal'])assert(validOption('bubbleFit',k));
  assert(!validOption('bubbleFit',false));
});
test('meter reports drawn frames per elapsed second and resets across reload',()=>{
  const rate=createRate();
  assert.equal(rate(125,450),null);
  assert.equal(rate(185,1950),40);
  assert.equal(rate(185,2950),0);
  assert.equal(rate(12,240),null);
});
test('frame rate compares only matching epochs and targets, including real stalls',()=>{
  const rate=createRate();
  assert.equal(rate(120,2000,1,60),null);
  assert.equal(rate(180,3000,1,60),60);
  assert.equal(rate(181,4000,2,60),null); // Briefly hidden and back at 60 Hz.
  assert.equal(rate(187,6000,2,60),3);
  assert.equal(rate(187,7000,2,60),0);
  assert.equal(rate(217,8000,2,30),null);
  assert.equal(rate(247,9000,2,30),30);
  assert.equal(rate(260,10000,4,30),null); // Through another tier between polls.
});
test('frame samples publish immediately and do not mix hidden or replaced requests',()=>{
  const requests=[],output=[];
  const meter=createFrameMeter(id=>requests.push(id),data=>output.push(data));
  const reply=(count,now,extra={})=>meter.frames({id:requests.at(-1),count,now,epoch:1,hz:60,low:42,...extra});
  meter.sample(true);
  assert.deepEqual(output.at(-1),{visible:true,fps:null,low:null});
  assert.equal(reply(20,100),true); // Request a second observation after 250 ms.
  meter.sample(true);
  assert.equal(reply(35,350),false);
  assert.deepEqual(output.at(-1),{visible:true,fps:60,low:42});
  meter.sample(true);
  const old=requests.at(-1);
  meter.sample(false);
  assert.deepEqual(output.at(-1),{visible:false,fps:0,low:null});
  const sent=output.length;
  reply(45,400,{id:old});
  assert.equal(output.length,sent);
  meter.sample(true);
  assert.notEqual(requests.at(-1),old);
  for(const id of [old,undefined]){
    reply(45,450,{id});
    assert.deepEqual(output.at(-1),{visible:true,fps:null,low:null});
  }
  assert.equal(reply(46,480,{epoch:3,low:null}),true);
  assert.deepEqual(output.at(-1),{visible:true,fps:null,low:null});
  meter.sample(true);
  reply(61,730,{epoch:3,low:18.4});
  assert.deepEqual(output.at(-1),{visible:true,fps:60,low:18.4});
  const before=output.length;
  reply(62,740); // Duplicate callback.
  meter.sample(true);
  meter.reset(); // Closed or minimized panel.
  reply(63,760);
  assert.equal(output.length,before);
});
test('a slow renderer cannot replay stale stats or lose the underlying elapsed time',()=>{
  let id,latest;
  const meter=createFrameMeter(next=>{id=next;},sample=>{latest=sample;});
  const reply=(count,now,low,token=id)=>meter.frames({id:token,count,now,epoch:5,hz:60,low});
  meter.sample(true);reply(200,1000,58);
  meter.sample(true);reply(260,2000,59);
  meter.sample(true);
  const late=id;
  meter.sample(true);
  assert.deepEqual(latest,{visible:true,fps:null,low:null});
  reply(275,4100,2,late);
  assert.equal(latest.fps,null);
  reply(280,4500,1.5);
  assert.deepEqual(latest,{visible:true,fps:8,low:1.5});
  meter.sample(true);reply(290,5000,Infinity);
  assert.deepEqual(latest,{visible:true,fps:20,low:null});
});
test('disabling spontaneous glances prevents new random draws without disabling gaze',()=>{
  const focus=createAttention(()=>{throw Error('glances should be asleep');});
  const frame=now=>focus({pose:{},gazeX:.5,gaze:0},{now,dt:.04,state:'idle',glances:false});
  assert(frame(100).pose.ParamEyeBallX>0);
  frame(18000);frame(38000);
});
