import {writeFileSync, mkdirSync,readFileSync,unlinkSync} from 'node:fs';
import {contentTracing} from 'electron';
import {join} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {strict as assert} from 'node:assert';
import {bubbleHit} from './bubble-layout.mjs';
import {locate} from './position.mjs';
import {opaque} from './motion.mjs';
import {pacing} from './pacing.mjs';
import koffi from 'koffi';
// Electron 45 writes a Perfetto Trace. Read only TrackEvent start labels,
// scoped by trusted_packet_sequence_id. Keep no raw trace or event payloads.
// https://github.com/google/perfetto/tree/main/protos/perfetto/trace
function* fields(b){
  let i=0;
  function varint(){
    let x=0;
    for(let j=0;j<=9&&i<b.length;j++){
      const octet=b[i++];x+=(octet&127)*2**(7*j);
      if(octet<128)return x;
    }
    throw Error('invalid trace field');
  }
  while(i<b.length){
    const key=varint(),wire=key&7;
    if(wire===0)yield [key>>>3,varint()];
    else if(wire===2){
      const n=varint(),end=i+n;
      if(end>b.length)throw Error('truncated trace');
      yield [key>>>3,b.subarray(i,end)];i=end;
    }else if(wire===1)i+=8;
    else if(wire===5)i+=4;
    else throw Error('invalid trace wire type');
  }
}
function* eventsFromTrace(data){
  const seq=new Map();
  for(const [field,payload] of fields(data)){
    if(field!==1)continue;
    const packet=new Map(fields(payload)),id=packet.get(10);
    const reset=!!((packet.get(13)&1)||packet.get(41));
    if(!seq.has(id)||reset||packet.get(42)){
      seq.set(id,{ids:new Map(),clocks:new Map(),defaultClock:6,valid:reset||!packet.get(42)});
    }
    const state=seq.get(id),{ids,clocks}=state;
    if(packet.has(59))state.defaultClock=new Map(fields(packet.get(59))).get(58)??6;
    // ClockSnapshot.Clock sets the starting tick and nanoseconds per tick.
    // Only the monotonic built-in clocks below have usable implicit units.
    if(packet.has(6))for(const [k,raw] of fields(packet.get(6))){
      if(k!==1)continue;
      const c=new Map(fields(raw));
      clocks.set(c.get(1),{tick:c.get(2),incremental:c.get(3),unit:c.get(4)??1});
    }
    const clockId=packet.get(58)??state.defaultClock;
    const clock=clocks.get(clockId);
    let tick=packet.get(8);
    // Advance for every timestamped packet, including unnamed and END events.
    if(clock?.incremental&&tick!==undefined)tick=clock.tick+=tick;
    const unit=clock?.unit??([3,4,5,6].includes(clockId)?1:0);
    const ts=state.valid&&Number.isSafeInteger(id)&&Number.isSafeInteger(tick)&&unit>0
      ? tick*unit/1e6 : null;
    if(packet.has(12))for(const [k,raw] of fields(packet.get(12))){
      if(k!==2)continue;
      const item=new Map(fields(raw));ids.set(item.get(1),item.get(2)?.toString());
    }
    if(!packet.has(11))continue;
    const event=new Map(fields(packet.get(11)));
    if(event.get(9)===2)continue;
    const name=event.get(23)?.toString()||ids.get(event.get(10));
    if(name)yield {name,ts,state,clockId};
  }
}
export function harness({app,win,send,dir,mode,measure,mask,scene,hit,desktop,panel,shutdown,card,applySetting}){
  mkdirSync(dir,{recursive:true});
  const log={mode,phases:[],frames:[],shots:{}};
  const save=()=>writeFileSync(join(dir,mode+'.json'),JSON.stringify(log,null,2));
  const fail=err=>{shutdown();log.error=String(err.stack||err);save();console.error(log.error);app.exit(1);};
  const timer=setTimeout(()=>fail(Error('test timed out')),80000);
  function receive(kind,v){
    if(kind==='fault')fail(v);
    if(kind==='soundPlayed')(log.clicks??=[]).push(v);
    if(kind==='frames')log.frames.push(v);
    if(kind==='pixels')log.pixels=v;
    if(kind==='shot'){
      const {png,id,...rest}=v;
      if(!/^[a-z]+$/.test(id)||!png.startsWith('data:image/png;base64,'))return;
      writeFileSync(join(dir,mode+'-'+id+'.png'),Buffer.from(png.split(',')[1],'base64'));
      log.shots[id]=rest;
    }
  }
  async function waitFor(fn){
    for(let i=0;i<260&&!fn();i++)await sleep(35);
    assert(fn(),'no response from surface');
  }
  async function snap(id,ms=640){
    assert(/^[a-z]+$/.test(id),'invalid test frame name');
    await sleep(ms);
    const gaze=['center','up','upleft','upright','left','right','down','closeup'].includes(id);
    for(let attempt=0;attempt<4;attempt++){
      delete log.shots[id];
      send('shot',id);
      await waitFor(()=>log.shots[id]);
      const shot=log.shots[id];
      // Measure the same eyelid phase. A blink contracts the sclera mesh.
      const settled=id==='left'?shot.roll< -2:id==='right'?shot.roll>2:
        id==='down'?Math.abs(shot.y+8.5*1.1)<.45:id==='up'?Math.abs(shot.y-5.5*1.1)<.45:true;
      if(!gaze||!log.info.astra||(settled&&Math.min(shot.lid,shot.rightLid)>=.98))break;
      await sleep(160);
    }
    if(log.info.astra)assert(log.shots[id].maskDrift<5,'alpha hit mask drift');
    if(gaze&&log.info.astra)assert(Math.min(log.shots[id].lid,log.shots[id].rightLid)>=.98,'closed eyes in gaze sample');
    assert.equal(log.shots[id].gl,0);
  }
  async function phase(name,ms,task){
    const start=Date.now();send('sample',name+'-start');
    const loop=task?setInterval(()=>task(Date.now()-start),16):null;
    await sleep(ms);clearInterval(loop);
    send('sample',name+'-end');await waitFor(()=>log.frames.at(-1)?.id===name+'-end');
    const [a,b]=log.frames.slice(-2);
    log.phases.push({name,start:a.t,end:b.t,frames:b.frames-a.frames,seconds:b.seconds,hz:+((b.frames-a.frames)*1000/(b.t-a.t)).toFixed(2),low:b.low,p95:b.p95,p99:b.p99,maxMs:b.maxMs,over50:b.slow});save();
  }
  // Check the compositor independently from player.step. No screenshots,
  // inputs, network events or user profile are recorded by this probe.
  async function compositor(){
    const file=join(dir,mode+'-viz-temp.pftrace');
    const options={included_categories:['viz'],enable_argument_filter:true,
      included_process_ids:app.getAppMetrics().map(p=>p.pid)};
    await contentTracing.startRecording(options);
    await win.webContents.executeJavaScript(`{
      window.paintTimes=[];
      function tick(t){if(window.paintTimes){window.paintTimes.push(t);requestAnimationFrame(tick)}}
      requestAnimationFrame(tick)
    }`);
    send('sample','compositor-start');
    const start=Date.now();
    const t=setInterval(()=>{const dt=Date.now()-start;send('cursor',{x:Math.sin(dt*.0025),y:Math.cos(dt*.004),inside:false});},16);
    await sleep(5300);
    clearInterval(t);
    const end=Date.now();
    send('sample','compositor-end');
    const raf=await win.webContents.executeJavaScript('(()=>{const a=window.paintTimes;window.paintTimes=null;return a;})()');
    await waitFor(()=>log.frames.at(-1)?.id==='compositor-end');
    const [a,b]=log.frames.slice(-2);
    log.submitted=+((b.frames-a.frames)*1000/(b.t-a.t)).toFixed(2);
    log.raf={rate:+(raf.length*1000/(end-start)).toFixed(2),count:raf.length};
    if(raf.length>=20&&Math.abs(raf.at(-1)-raf[0]-(end-start))<.1*(end-start))
      Object.assign(log.raf,pacing(raf.slice(1).map((n,i)=>n-raf[i])));
    await contentTracing.stopRecording(file);
    try{
      const events=eventsFromTrace(readFileSync(file));
      const counts={},swaps=[];
      let stream,clock,valid=true;
      for(const {name,ts,state,clockId} of events){
        if(!/DrawAndSwap|SwapBuffers|DidPresent|FramePresented|Display::Draw|SubmitCompositorFrame/.test(name))continue;
        counts[name]=(counts[name]||0)+1;
        if(name!=='Display::DrawAndSwap')continue;
        if(!swaps.length){stream=state;clock=clockId;}
        if(stream!==state||clock!==clockId||!Number.isFinite(ts)||(swaps.length&&ts<=swaps.at(-1)))valid=false;
        swaps.push(ts);
      }
      const elapsed=end-start;
      log.compositor={events:counts,elapsed,drawHz:+(swaps.length*1000/elapsed).toFixed(2)};
      // Never sort deltas or mix clocks. Cross-check against the independent
      // wall time before exposing any statistics beyond the measured count.
      if(valid&&swaps.length>=20&&Math.abs(swaps.at(-1)-swaps[0]-elapsed)<=elapsed*.1){
        const gaps=swaps.slice(1).map((t,i)=>t-swaps[i]);
        if(gaps.every(ms=>ms>=.1))Object.assign(log.compositor,pacing(gaps));
      }
    }finally{unlinkSync(file);}
  }
  async function checkPanel(){
    const box=panel.open({inactive:true});
    const ui=script=>box.webContents.executeJavaScript(script);
    await waitFor(()=>panel.sampling);
    await sleep(2400);
    const metrics=()=>ui("['fps','cpu','memory'].map(k=>Number(document.getElementById(k).textContent))");
    log.panel={stats:await metrics()};
    writeFileSync(join(dir,mode+'-panel.png'),(await box.webContents.capturePage()).toPNG());
    const [fps,cpu,memory]=log.panel.stats;
    assert(fps>0&&cpu>=0&&cpu<=100&&memory>0,'missing performance counters');
    const read=()=>ui('window.settings.read()');
    const change=async key=>{
      const prev=await read();
      const next=await ui('window.settings.set('+JSON.stringify(key)+','+!prev[key]+')');
      assert.equal(next[key],!prev[key],key);
      return next;
    };
    const toggle=async key=>{
      const prev=await read();
      await ui('document.getElementById('+JSON.stringify(key)+').click()');
      await sleep(90);
      const next=await read();
      assert.equal(next[key],!prev[key],key);
      return next;
    };
    const before=await read();
    assert(!('model' in before));
    assert.equal(before.autoStart,true);
    await change('autoStart');await change('autoStart');
    log.panel.autoStart=(await read()).autoStart;
    assert.equal(before.autoUpdate,true);
    assert.equal((await change('autoUpdate')).autoUpdate,false);
    assert.equal((await change('autoUpdate')).autoUpdate,true);
    log.panel.autoUpdate=true;
    if(!before.followHost){
      await toggle('followHost');
      await toggle('typingAvoid');await toggle('typingAvoid');
      await toggle('idlePeek');await toggle('idlePeek');
      // Capture an actual tracking interval with both options available.
      await phase('panel-follow',2600,t=>send('cursor',{x:.6*Math.sin(t/480),y:.15,inside:true}));
      writeFileSync(join(dir,mode+'-follow-panel.png'),(await box.webContents.capturePage()).toPNG());
      send('cursor',{x:0,y:0,inside:false});
      await toggle('followHost');
    }
    async function trim(value,id){
      await ui("window.settings.set('trim',"+value+")");
      await sleep(140);assert.equal((await read()).trim,value);
      await snap(id);
      const shot=log.shots[id];
      assert.equal(shot.height,Math.round(shot.width*(1-value/100)));
    }
    await trim(0,'uncut');await trim(6,'short');await trim(30,'half');await trim(46,'bust');
    await ui("window.settings.set('lens',1.16)");await snap('lens');
    await ui("window.settings.set('lens',1.30)");await trim(50,'maximum');
    await ui("window.settings.set('lens',.75)");await snap('distant');
    await ui("window.settings.set('lens',1)");await trim(before.trim,'trimmed');
    const selectFraming=async n=>{
      await ui("window.settings.set('zoom',"+n+")");
      await sleep(155);assert.equal((await read()).zoom,n);
    };
    await selectFraming(2.25);

    send('cursor',{x:1,y:1,inside:false});
    await snap('closeup');
    assert(log.shots.closeup.width<log.shots.center.width);
    assert(log.shots.closeup.y>4&&log.shots.closeup.y<6.7&&Math.abs(log.shots.closeup.x)<.05);
    await selectFraming(0);
    assert.equal((await read()).trim,before.trim);
    await snap('reopen');
    assert.equal(log.shots.reopen.width,log.shots.center.width);
    assert(opaque(mask(),.5,.31)&&!opaque(mask(),.01,.01));
    assert(await ui("!document.querySelector('#adapter,details')&&!!document.getElementById('more')&&document.documentElement.scrollHeight<=innerHeight+1"));
    await change('typingGlance');await change('typingGlance');
    for(const [name,expected] of [['lively',[2,1,20]],['quiet',[5,2,90]],['calm',[3,1.5,45]],['auto',[3,1.5,45]]]){
      await ui("window.settings.set('rhythm','"+name+"')");
      const v=await read();
      assert.deepEqual([v.typingDelay,v.returnDelay,v.interactionGap],expected);
    }
    const manual=await ui("window.settings.set('returnDelay',1.7)");
    assert.equal(manual.rhythm,'custom');assert.equal(manual.returnDelay,1.7);
    await ui("window.settings.set('rhythm','auto')");
    log.panel.typing=true;
    const controls={typingAvoid:false,idlePeek:true,peekSpeed:480,peekHeight:85,peekPosition:-15,peekHold:1.7,
      expressionStyle:'playful',expressionChance:85,expressionStrength:135};
    for(const [key,value] of Object.entries(controls)){
      const next=await ui('window.settings.set('+JSON.stringify(key)+','+JSON.stringify(value)+')');
      assert.equal(next[key],value,key);
      await ui('window.settings.set('+JSON.stringify(key)+','+JSON.stringify(before[key])+')');
    }
    log.panel.peek=true;
    for(const k of ['followMouse','glances','rub','touch','stars','companion','quotaLook','wingMotion','naps','signals','followHost','reactions']){
      await change(k);await change(k);
    }
    assert(!await ui("!!document.getElementById('idleMode')"));
    assert.equal(before.followStrength,1.1);
    assert.equal(before.frameLimit,60);
    assert(!('saver' in before||'adaptive' in before||'idleMode' in before));
    assert.deepEqual(await read(),before);
    await change('stars');
    await ui("window.settings.set('frameLimit',50)");
    await ui("document.getElementById('reset').click()");
    assert(await ui("document.getElementById('resetDialog').open"));
    await ui("document.getElementById('cancelReset').click()");
    assert.equal((await read()).frameLimit,50);
    await ui("document.getElementById('reset').click();document.getElementById('confirmReset').click()");
    // Restoring lite -> full reloads the model asynchronously. Wait for
    // the same enabled controls the user sees before reading the result.
    const finished=()=>ui("!document.getElementById('controls').disabled");
    for(let i=0;i<260&&!await finished();i++)await sleep(35);
    assert(await finished(),'reset did not finish');
    const restored=await read();
    assert.equal(restored.loading,false);
    assert.equal(restored.followStrength,1.1);assert.equal(restored.frameLimit,60);assert.equal(restored.stars,true);
    assert.equal(restored.mode,'full');
    log.panel.restore=true;
    panel.close();await sleep(180);assert(!panel.sampling);
    log.panel.stopped=true;
  }
  async function checkCurrent(){
    const capture=async(contents,id)=>{
      writeFileSync(join(dir,mode+'-'+id+'.png'),(await contents.capturePage()).toPNG());
    };
    const surface=script=>win.webContents.executeJavaScript(script);
    async function bubble(){
      // Let the delayed text swap start, then wait for the actual visible frame.
      await sleep(180);
      return surface(`(async()=>{
        const get=id=>document.getElementById(id),el=get('card');
        await Promise.all(el.getAnimations({subtree:true}).map(a=>a.finished.catch(()=>{})));
        await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
        return {width:el.getBoundingClientRect().width,probe:el.dataset.probe,
          quota:!el.hidden&&!get('quota').hidden,
          dialogue:!el.hidden&&!get('saying').hidden&&!!get('saying').innerText.trim(),
          values:Array.from(el.querySelectorAll('.row-left'),e=>e.innerText)};
      })()`);
    }
    const checkQuota=(q,scale=.65)=>{
      assert(q.quota&&!q.dialogue,'quota must be visible');
      assert.deepEqual(q.values,['68%','84%']);
      assert(Math.abs(q.width-262*scale)<1,'unexpected bubble scale');
    };
    scene.characterClick();
    await waitFor(()=>card());
    log.bubble=await bubble();
    checkQuota(log.bubble,.6);
    assert.equal(await surface("document.querySelectorAll('#card [title], #card[title]').length"),0);
    await capture(win.webContents,'bubble');
    if(log.info.hasClicks){
      const tap=id=>surface(`{
        const element=document.getElementById('${id}');
        // Exercise the body's sound listener without starting a native drag
        // with a synthetic pointer ID, which cannot hold pointer capture.
        if(element.id==='pet')element.addEventListener('pointerdown',e=>e.stopImmediatePropagation(),{capture:true,once:true});
        for(const type of ['pointerdown','pointerup'])
          element.dispatchEvent(new PointerEvent(type,{button:0,pointerId:42,bubbles:true}));
      }`);
      await tap('headline');
      await waitFor(()=>log.clicks?.length===2);
      assert.deepEqual(log.clicks,['press','release']);
      await applySetting('soundOn',false);
      await applySetting('soundVolume',.6);
      await tap('headline');await sleep(240);assert.equal(log.clicks.length,2);
      await applySetting('soundOn',true);
      await tap('pet');await waitFor(()=>log.clicks.length===4);
      assert.deepEqual(log.clicks,['press','release','press','release']);
    }
    scene.bubbleClick();
    log.dialogue=await bubble();
    assert(log.dialogue.dialogue&&!log.dialogue.quota);
    assert.equal(await surface("document.querySelectorAll('#card [title], #card[title]').length"),0);
    await capture(win.webContents,'dialogue');
    scene.bubbleClick();
    assert(scene.collapsed);
    await waitFor(()=>!card());

    const box=panel.open({inactive:true});
    await waitFor(()=>panel.sampling&&!box.webContents.isLoading());
    const ui=script=>box.webContents.executeJavaScript(script);
    const read=()=>ui('window.settings.read()');
    const set=(key,value)=>ui('window.settings.set('+JSON.stringify(key)+','+JSON.stringify(value)+')');
    await sleep(2200);
    await capture(box.webContents,'panel');
    log.panel={scales:[]};
    async function checkScale(scale,bubbleScale,bubbleFit){
      const state=await read();
      const actual=[state.scale,state.bubbleScale,state.bubbleFit];
      log.panel.scales.push(actual);
      assert.deepEqual(actual,[scale,bubbleScale,bubbleFit]);
    }
    await checkScale(.8,.6,'balanced');
    await ui("window.settings.preview('scale',1.2)");
    await waitFor(()=>card()&&Math.abs(card().width-262*.9)<1);
    assert.equal(await surface("document.getElementById('headline').textContent"),'大小预览');
    assert(scene.collapsed);
    await checkScale(.8,.6,'balanced');
    await waitFor(()=>!card());
    assert.equal((await read()).trim,3);
    assert.equal((await read()).frameLimit,60);
    if(log.info.astra){
      await set('followStrength',0);
      send('cursor',{x:1,y:1,inside:false});await snap('eyesonly');
      const eyes=log.shots.eyesonly;
      assert(eyes.eyeY>.5&&Math.abs(eyes.y)<.1&&Math.abs(eyes.bodyRoll)<.1);
      await set('followStrength',1.2);await snap('maxup');
      assert(log.shots.maxup.y>5.8&&log.shots.maxup.y<6.7);
      send('cursor',{x:-1,y:-1,inside:false});await snap('maxdown');
      assert(log.shots.maxdown.y< -9&&log.shots.maxdown.y>= -10.3);
      send('cursor',{x:0,y:0,inside:false});
      await set('followStrength',1.1);
    }
    await set('frameLimit',50);assert.equal((await read()).frameLimit,50);
    await set('frameLimit',60);
    await set('scale',1.2);await checkScale(1.2,.9,'balanced');
    await set('bubbleScale',.8);await checkScale(1.2,.8,'manual');
    await set('scale',.9);await checkScale(.9,.8,'manual');
    await set('bubbleFit','equal');await checkScale(.9,.9,'equal');
    await set('scale',.85);await checkScale(.85,.85,'equal');
    await set('bubbleFit','balanced');await checkScale(.85,.65,'balanced');

    scene.characterClick();
    await waitFor(()=>card());
    checkQuota(await bubble());
    const probe=await surface("document.getElementById('card').dataset.probe='keep-quota'");
    const target=mode==='lite'?'full':'lite';
    assert.equal((await read()).mode,mode);
    await set('mode',target);
    await waitFor(()=>log.reloaded);
    assert(log.reloaded.parts>0&&log.reloaded.width>=320);
    log.panel.mode=(await read()).mode;
    assert.equal(log.panel.mode,target);
    log.afterSwitch=await bubble();
    assert.equal(log.afterSwitch.probe,probe,'mode switch recreated the bubble DOM');
    checkQuota(log.afterSwitch);
    assert(!scene.collapsed&&scene.mode==='quota');
    if(target==='lite'){
      log.reloaded=null;
      await set('resetDefaults',true);
      await waitFor(()=>log.reloaded);
      assert.equal((await read()).mode,'full');
      assert.equal((await bubble()).probe,probe);
      log.panel.restoreFromLite=true;
    }
    panel.close();
    await waitFor(()=>!panel.sampling);
    log.panel.stopped=true;
  }
  async function run(info){
    if(log.info){log.reloaded=info;return;}
    log.info=info;
    assert(info.parts>0);assert(info.width>=320);
    if(info.astra)assert.equal(info.warps,62);
    const a=mask();assert.equal(a.length,104*104);
    log.coverage=a.filter(x=>x>=30).length/a.length;
    assert(log.coverage>.005&&log.coverage<.995);
    if(process.argv.includes('--pixels')){
      send('pixels');await waitFor(()=>log.pixels);
      assert.equal(new Set(log.pixels).size,5);
      clearTimeout(timer);log.passed=true;save();app.quit();return;
    }
    if(process.argv.includes('--look')){
      const frame={left:0,top:0,bottom:880,right:1540};
      const capture=async label=>{
        await sleep(330);
        await win.webContents.executeJavaScript('Promise.all(document.getAnimations().map(a=>a.finished.catch(()=>{}))).then(()=>true)');
        writeFileSync(join(dir,mode+'-'+label+'.png'),(await win.webContents.capturePage()).toPNG());
      };
      for(const [scale,bubbleScale,trim] of [[.85,.65,0],[.85,.65,3],[.85,.65,4],[.85,.65,6],[.85,.65,9]]){
        const {bounds,geometry}=locate({side:'left',anchor:'left',left:0,right:0,bottom:0,scale,bubbleScale,trim},frame,true);
        win.setSize(bounds.width,bounds.height);
        send('config',{...geometry,zoom:2.25/1.28,wide:true,wingRoom:trim<=6});
        const label=[Math.round(scale*100),Math.round(bubbleScale*100),trim].join('-');
        if(scene.collapsed){scene.characterClick();await sleep(480);}
        else scene.show('quota');
        await capture(label+'-quota');
        scene.show('quote',{animate:false});
        await capture(label+'-quote');
      }
      clearTimeout(timer);log.passed=true;save();app.quit();return;
    }
    if(process.argv.includes('--cost4')){
      await sleep(1500);
      const move=t=>send('cursor',{x:.86*Math.sin(t*.004),y:.6*Math.cos(t*.002),inside:false});
      await phase('cold',5600,move);
      send('cursor',{x:0,y:0,inside:false});await sleep(4000);
      await phase('quiet',6200);await sleep(15800);
      await phase('settled',7100);
      await phase('again',6500,move);
      send('state','sleep');await phase('nap',4100);
      send('state','idle');await phase('wake',2400);
      const target=info.target;
      for(const p of log.phases){
        assert(p.hz>=target*.90,p.name+' average '+p.hz);
        assert(p.seconds.filter(n=>n>=target-2).length>p.seconds.length/2,p.name+' sustained '+p.seconds);
      }
      clearTimeout(timer);log.passed=true;save();app.quit();return;
    }
    if(process.argv.includes('--visits')){
      const p=log.shots;
      await sleep(1300);
      send('cursor',{x:.55,y:-.12,u:.86,v:.37,inside:true,near:true,head:false});
      await snap('beside',510);await snap('meet',980);await snap('released',1290);
      assert(p.meet.smile>.4&&Math.abs(p.meet.eye)<Math.abs(p.beside.eye)*.5);
      assert(p.released.smile<.3&&Math.abs(p.released.eye)>.3);
      send('cursor',{x:.1,y:.3,u:.56,v:.18,inside:true,near:true,head:true});
      send('gesture','rub');await snap('pat',710);await snap('thanks',1220);
      assert(p.thanks.smile>.31&&p.thanks.lid<.8);
      send('state','thinking');await snap('interrupt',480);
      assert(p.interrupt.state==='thinking'&&p.interrupt.smile<0);
      clearTimeout(timer);log.passed=true;save();app.quit();return;
    }
    if(process.argv.includes('--social')){
      const p=log.shots;await snap('center');
      const at=(x=0,y=0,extra={})=>send('cursor',{x,y,u:.5+x*.5,v:.2,inside:true,near:true,...extra});
      async function crossing(name,flags){
        let count=0;
        const timer=setInterval(()=>at(.52*Math.sin(++count*.52),.95,flags),20);
        try{await snap(name);}finally{clearInterval(timer);}
        assert.equal(p[name].lift,0);
      }
      await crossing('far',{inside:false,near:false});
      await crossing('blocked',{blocked:true});
      at(.04,.28,{head:true});await snap('hope',805);await snap('peek',560);
      assert(p.hope.lid<.3&&p.hope.rightLid<.3);
      assert(Math.abs(p.peek.lid-p.peek.rightLid)>.4);
      send('gesture','rub');await snap('nuzzle');
      assert(p.nuzzle.cheek>.18&&p.nuzzle.lid<.25);
      at(.78,.5,{inside:false});await snap('chase',240);
      await sleep(2250);at(0,0,{inside:false,near:false});send('invite');await snap('invite');
      assert(p.invite.smile>.3);
      send('state','thinking');await sleep(300);
      send('state','waiting');send('gesture','rub');send('stars',1);await snap('waiting');
      assert(p.waiting.state==='waiting'&&p.waiting.star<.1&&p.waiting.y>1);
      send('stretch');await snap('stretch');
      assert(p.stretch.lift>.45&&p.stretch.smile>.4);
      send('state','idle');scene.characterClick();await snap('reading',850);
      assert(p.reading.checking&&p.reading.eyeY>.15);
      send('cardLook',{mode:'quota',low:true,revision:scene.revision});await snap('worried',910);
      assert(p.worried.smile<-.25);
      scene.hide();send('doze',.96);await snap('dozing');
      // The solver keeps blinking while sleepy. Check a short sequence so
      // one frame of a blink can't prove or disprove the half-closed pose.
      await snap('dozingmiddle',180);await snap('dozingend',180);
      for(const lid of ['lid','rightLid']){
        const values=[p.dozing[lid],p.dozingmiddle[lid],p.dozingend[lid]].sort((a,b)=>a-b);
        assert(values[1]<.7&&values[1]>.3,'sleepy eyelid median '+lid+' '+values);
      }
      send('state','sleep');await sleep(1800);await snap('sleeping');
      assert(p.sleeping.hz===info.target&&p.sleeping.fold>.9);
      send('doze',0);send('state','idle');await snap('wake',320);
      assert(p.wake.lid>.3&&p.wake.lid<.99&&Math.abs(p.wake.lid-p.wake.rightLid)<.01);
      await snap('awake',1330);
      assert(Math.abs(p.awake.y)<1&&p.awake.lid>.92);
      await applySetting('trim',30);send('stars',1);await snap('croppedwings');
      assert(!p.croppedwings.lift&&p.croppedwings.star>.85);
      await applySetting('trim',3);await applySetting('lens',1.15);send('stars',1);await snap('zoomwings');
      assert(!p.zoomwings.lift&&p.zoomwings.star>.85);
      await applySetting('lens',1);send('stars',1);await snap('wideagain');
      assert(p.wideagain.lift>.45&&p.wideagain.star>.85);
      await applySetting('wingMotion',false);send('stars',1);await snap('quietwings');
      assert(!p.quietwings.lift&&p.quietwings.star>.85);
      clearTimeout(timer);log.passed=true;save();app.quit();return;
    }
    if(process.argv.includes('--pacing')){
      await snap('startup');await sleep(1150);
      const track=t=>send('cursor',{x:.95*Math.sin(t*.003),y:Math.cos(t*.003),inside:false});
      await phase('follow',6500,track);
      await phase('hover',6200,t=>send('cursor',{x:.22*Math.sin(t*.006),y:.18*Math.cos(t*.006),inside:true}));
      if(process.argv.includes('--repeat-track'))await phase('repeat',6500,track);
      if(process.argv.includes('--trace'))await compositor();
      clearTimeout(timer);log.passed=true;save();app.quit();return;
    }
    if(measure&&process.argv.includes('--panel-cost')){
      await sleep(14000); // Let decoded source textures be collected first.
      await phase('closed',8200);
      for(const [opened,closed] of [['open','closedagain'],['openagain','final']]){
        const box=panel.open({inactive:true});
        await waitFor(()=>panel.sampling&&box.isVisible());
        (log.panelRenderer??={})[opened]=box.webContents.getOSProcessId();
        await phase(opened,9000);
        panel.close();
        await waitFor(()=>!panel.sampling&&box.isDestroyed());
        await phase(closed,9000);
      }
      clearTimeout(timer);log.passed=true;save();app.quit();return;
    }
    if(measure){
      await sleep(process.argv.includes('--motion-v2')?14000:2500);
      await phase('idle',11500);
      await phase('follow',12500,t=>send('cursor',{x:.95*Math.sin(t*.003),y:Math.cos(t*.003),inside:false}));
      await phase('hover',8500,t=>send('cursor',{x:.22*Math.sin(t*.006),y:.18*Math.cos(t*.006),inside:true}));
      log.hoverMasks=log.frames.at(-1).asyncMasks-log.frames.at(-2).asyncMasks;
      assert(log.hoverMasks>5&&mask().some(v=>v>=30)&&mask().some(v=>v<30),'asynchronous alpha mask unavailable');
    }else{
      await snap('center');
      if(process.argv.includes('--acting-test')){
        const q=log.shots;
        send('state','thinking');send('reaction','proud');send('gesture','pat');send('stars',1);
        await snap('busy');
        assert(q.busy.y<0&&!q.busy.reaction&&q.busy.star<.1&&q.busy.smile<0);
        send('state','idle');send('reaction','tease');await snap('teasing');
        send('reaction',{mood:null});await snap('plain');
        assert(q.teasing.reaction==='tease'&&!q.plain.reaction);
        send('gesture','rub');send('reaction','proud');await snap('rubbing');
        send('reactionEnd');await sleep(1300);await snap('cancelled');
        assert(!q.rubbing.reaction&&!q.cancelled.reaction);
        // Keep reversing while the first wing stroke is in flight.
        const start=performance.now();
        log.turns=[];
        const shake=setInterval(()=>{
          const elapsed=performance.now()-start;
          log.turns.push(Math.round(elapsed));
          send('cursor',{x:.6*Math.sin(elapsed*.03),y:0,inside:true,near:true});
        },20);
        try{await snap('shaking');}finally{clearInterval(shake);}
        assert(q.shaking.lift>.4&&q.shaking.star<.1&&q.shaking.wingAge>200,'repeated turns blocked the wing stroke');
        send('cursor',{x:0,y:0,inside:false});
        send('wings');await snap('spread');
        assert(q.spread.lift>.65&&q.spread.star<.1);
        send('state','sleep');await sleep(970);await snap('asleep');
        assert(q.asleep.fold>.8&&q.asleep.lid<.1&&q.asleep.rightLid<.1&&q.asleep.y< -4);
        send('cursor',{x:1,y:1,inside:false});send('stars',1);await snap('still');
        assert(q.still.lid<.1&&q.still.star<.1);
        send('state','idle');send('cursor',{x:0,y:0,inside:false});await snap('waking',340);
        assert(Math.abs(q.waking.lid-q.waking.rightLid)<.01&&q.waking.lid>.35&&q.waking.lid<.99&&q.waking.y< -2);
        await snap('awake',1190);
        assert(q.awake.fold<.05&&Math.abs(q.awake.y)<1);
        send('stars',1);await snap('excited');assert(q.excited.lift>.5&&q.excited.star>.8);
        await applySetting('zoom',2.25);
        send('wings');send('stars',1);await snap('close');
        assert(q.close.lift===0&&q.close.fold===0&&q.close.star>.8);
        send('state','sleep');await sleep(850);await snap('closenap');
        assert(q.closenap.fold===0&&q.closenap.lid<.1);
        // Request an actual expression before the original wake finishes.
        send('state','idle');await sleep(285);send('stretch');await snap('wakestretch',590);
        assert(q.wakestretch.stretch&&q.wakestretch.lid<.1&&q.wakestretch.rightLid<.1);
        await applySetting('companion',false);
        send('state','sleep');await sleep(1250);
        send('state','idle');await sleep(85);send('gesture','cheek');await snap('wakecheek',35);
        assert(q.wakecheek.lid<.7&&Math.abs(q.wakecheek.lid-q.wakecheek.rightLid)<.01);
        await snap('wakeend',850);
        assert(q.wakeend.lid>.9&&q.wakeend.rightLid>.9);
        clearTimeout(timer);log.passed=true;save();app.quit();return;
      }
      if(process.argv.includes('--verify')&&process.argv.includes('--current')){
        await checkCurrent();
        clearTimeout(timer);log.passed=true;save();app.quit();return;
      }
      for(const [id,x] of [['up',0],['upleft',-1],['upright',1]]){
        send('cursor',{x,y:1,inside:false});await snap(id);
        if(info.astra){
          const q=log.shots[id];assert(q.y>4&&q.y<6.7&&q.eyeY>.48,'Astra upward pitch outside its safe range');
        }
      }
      if(process.argv.includes('--sweep')){
        for(const [id,x,y] of [['elevated',0,.44],['diagonal',1,.44],['lowered',0,-1],['lowleft',-1,-1],['side',1,0],['lower',0,-.54]]){
          send('cursor',{x,y,inside:false});await snap(id);
        }
        clearTimeout(timer);log.passed=true;save();app.quit();return;
      }
      send('cursor',{x:-1,y:.1,inside:false});await snap('left');
      send('cursor',{x:1,y:.1,inside:true});await snap('right');
      assert(log.shots.right.eye>log.shots.left.eye);
      if(info.astra){
        send('cursor',{x:0,y:-1,inside:false});await snap('down');
        for(const [k,value] of Object.entries(log.shots.center.proportions)){
          const values=Object.values(log.shots).map(q=>q.proportions[k]);
          (log.drift??={})[k]=+((Math.max(...values)-Math.min(...values))*100/value).toFixed(3);
        }
        assert(Math.abs(log.shots.right.roll-log.shots.left.roll)>4);
        // Y changes foreshortening. Compare turns at the same pitch separately.
        // The 110% preset resolves to -9.35° and +6.05° after smoothing.
        assert(Math.abs(log.shots.down.y+8.5*1.1)<.45);
        assert(Math.abs(log.shots.up.y-5.5*1.1)<.45);
        assert(log.shots.down.eyeV-log.shots.up.eyeV>.045,'insufficient vertical travel');
        assert(log.shots.right.eyeU-log.shots.left.eyeU>.048,'insufficient lateral travel');
        assert(log.shots.right.bodyRoll>1.6&&log.shots.left.bodyRoll< -1.6);
        for(const [k,center] of Object.entries(log.shots.center.proportions)){
          const baseline=log.shots.up.proportions[k];
          for(const q of [log.shots.upleft,log.shots.upright])
            assert(Math.abs(q.proportions[k]-baseline)/baseline<.01,'diagonal warp: '+k);
          const limits={eyeSpan:.025,width:.025,chin:.075,nose:.085,mouth:.045};
          for(const q of Object.values(log.shots))assert(Math.abs(q.proportions[k]-center)/center<limits[k],'pitch distortion: '+k);
        }
      }
      send('cursor',{x:0,y:0,inside:false});
      if(info.astra){
        send('typing',{phase:'peek',side:1});await snap('typepeek',620);
        send('typing',{phase:'return',side:1});await snap('typereturn',720);
        const {typepeek:peek,typereturn:back}=log.shots;
        assert(peek.eye>.32&&peek.eyeY<-.18&&peek.y<-.8,'missing typing glance');
        assert(Math.abs(back.eye)<.15&&back.eyeY>.025&&back.smile>.13,'missing return to viewer');
        send('typing',{phase:'cancel'});
      }
      send('state','thinking');await snap('thinking');
      send('state','done');await snap('done');
      assert(log.shots.thinking.y<0&&log.shots.done.y>0&&log.shots.done.smile>.3);
      if(info.astra)assert(log.shots.done.y<8.2);
      send('state','idle');
      for(const g of ['pat','cheek','wave','winkLeft','winkRight','rub']){
        send('gesture',g);
        if(g.startsWith('wink')){
          // Sample the squeeze and the release, not just a late still.
          await snap(g.toLowerCase(),330);
          await snap(g.toLowerCase()+'open',510);
        }else await snap(g.toLowerCase());
      }
      send('stars',1);await snap('stars');
      if(info.astra){
        assert(log.shots.stars.star>.8);
        assert(log.shots.winkleft.rightLid<.3&&log.shots.winkright.lid<.3);
        assert(log.shots.winkleft.lid>.9&&log.shots.winkright.rightLid>.9);
        for(const id of ['winkleftopen','winkrightopen']){
          assert(Math.min(log.shots[id].lid,log.shots[id].rightLid)>.9);
        }
      }
      assert(log.shots.pat.lid<.3);
      const getStyle=koffi.load('user32.dll').func('long __stdcall GetWindowLongW(intptr_t hwnd, int id)');
      const hwnd=win.getNativeWindowHandle().readBigUInt64LE(0);
      const isTransparent=()=>!!(getStyle(hwnd,-20)&32);
      const actor=a.findIndex(v=>v>=30),hole=a.findIndex(v=>v<30);
      const at=i=>opaque(a,((i%104)+.5)/104,(Math.floor(i/104)+.5)/104);
      hit(at(actor));const takesClick=!isTransparent();
      hit(at(hole));const letsThrough=isTransparent();
      log.hitTest={center:opaque(a,.5,.36),corner:opaque(a,.01,.01),takesClick,letsThrough};
      assert(takesClick&&letsThrough,'native click-through flag');
      log.visibleHostFound=!!desktop.host()?.visible;
      scene.characterClick();await sleep(650);
      await win.webContents.executeJavaScript(`(async()=>{
        await Promise.all(document.getAnimations().map(a=>a.finished.catch(()=>{})));
        await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
      })()`);
      const q=card();
      assert(q&&bubbleHit(q,q.x+q.width/2,q.y+q.height/2)&&!bubbleHit(q,q.x+1,q.y+1));
      const panelRows=await win.webContents.executeJavaScript("Array.from(document.querySelectorAll('.quota-row'),el=>el.innerText)");
      assert.equal(panelRows.length,2);assert(panelRows[0].includes('68%')&&panelRows[1].includes('84%'));
      scene.characterClick();assert.equal(scene.mode,'quota');
      writeFileSync(join(dir,mode+'-bubble.png'),(await win.webContents.capturePage()).toPNG());
      if(info.hasClicks){
        await win.webContents.executeJavaScript(`{
          const element=document.getElementById('headline');
          for(const type of ['pointerdown','pointerup'])
            element.dispatchEvent(new PointerEvent(type,{button:0,pointerId:42,bubbles:true}));
        }`,true);
      }
      scene.bubbleClick();assert.equal(scene.mode,'quote');await sleep(850);await snap('quote');
      if(info.hasClicks){
        await waitFor(()=>log.clicks?.length===2);
        assert.deepEqual(log.clicks,['press','release']);
      }
      log.drawing=await win.webContents.executeJavaScript(`(()=>{
        const q=document.getElementById('saying'),s=getComputedStyle(q);
        return {size:s.fontSize,leading:s.lineHeight,weight:s.fontWeight,lines:q.innerText.split('\\n').length,
          width:document.getElementById('card').getBoundingClientRect().width};
      })()`);
      if(info.astra)assert(log.shots.quote.reaction,'no reaction to fixture');
      writeFileSync(join(dir,mode+'-dialogue.png'),(await win.webContents.capturePage()).toPNG());
      if(info.astra){
        for(const mood of ['tease','shy','sulk','deadpan','warm','curious']){
          send('reaction',mood);await snap(mood);
          assert.equal(log.shots[mood].reaction,mood);
        }
        assert(log.shots.tease.rightLid<.2&&log.shots.warm.lid<.3&&log.shots.sulk.smile<0);
      }
      scene.bubbleClick();assert(scene.collapsed);
      send('beat',.45);await sleep(225);
      if(process.argv.includes('--trace'))await compositor();
      if(info.astra&&process.argv.includes('--panel-test'))await checkPanel();
    }
    send('run',false);win.hide();await sleep(300);
    await phase('hidden',measure?9000:1050);
    assert.equal(log.phases.at(-1).frames,0);
    win.showInactive();send('run',true);await phase('resume',1100);
    assert(log.phases.at(-1).frames>0);
    clearTimeout(timer);log.passed=true;save();app.quit();
  }
  return {receive,run,fail};
}
