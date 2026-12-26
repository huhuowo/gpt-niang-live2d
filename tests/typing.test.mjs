import test from 'node:test';
import assert from 'node:assert/strict';
import {createTypingActivity,createTypingLook} from '../src/interaction.mjs';
import {features,validOption,timing} from '../src/settings.mjs';

function fixture(rhythm='calm'){
  const s=features({rhythm}),events=[];
  const a=createTypingActivity(phase=>events.push(phase));
  const keys=(begin,end,step=200)=>{
    for(let t=begin;t<=end;t+=step)a.activity(t,s);
  };
  return {s,a,events,keys};
}
test('one response per sustained burst, with hold, return and cooldown',()=>{
  const {s,a,events,keys}=fixture();
  keys(0,2800);assert.deepEqual(events,[]);
  keys(3000,8000);a.finish(9499,s);
  assert.deepEqual(events,['peek']);
  a.finish(9500,s);a.finish(11900,s);
  keys(12000,16000);a.finish(18000,s);
  assert.deepEqual(events,['peek','return']);
  keys(48000,52000);a.clear();a.finish(55000,s);
  assert.deepEqual(events,['peek','return','peek','cancel']);
  assert(!a.pending);
});
test('brief taps, rapid repeats, stale callbacks and interrupted runs never replay',()=>{
  const {s,a,events,keys}=fixture();
  keys(0,250);a.finish(1700,s);
  keys(2000,8500,33);a.finish(11000,s);
  keys(12000,14400);a.clear();keys(14600,16400);a.clear();
  assert.deepEqual(events,[]);
  keys(18000,22000);a.finish(39000,s);
  assert.deepEqual(events,['peek','cancel']);
});
test('only the latest five completed typing and pause durations affect auto, never saved settings',()=>{
  const {s,a,keys}=fixture('auto');
  const saved=JSON.stringify(s);
  let t=0;
  for(const [len,rest] of [[10000,5000],[4000,2000],[6000,3000],[4000,2000],[6000,3000],[4000,2000]]){
    keys(t,t+len);a.finish(t+len+2000,s);t+=len+rest;
  }
  a.activity(t,s);
  assert.deepEqual(a.delays(s),{typingDelay:2.4,returnDelay:1.2,interactionGap:36});
  assert.equal(JSON.stringify(s),saved);
  a.reset();
  assert.deepEqual(a.delays(s),{typingDelay:3,returnDelay:1.5,interactionGap:45});
});
test('presets, manual values, independent switches and validation',()=>{
  assert.deepEqual(timing({rhythm:'lively'}),{rhythm:'lively',typingDelay:2,returnDelay:1,interactionGap:20});
  assert.deepEqual(timing({rhythm:'quiet'}),{rhythm:'quiet',typingDelay:5,returnDelay:2,interactionGap:90});
  const custom={rhythm:'custom',typingDelay:1.8,returnDelay:.8,interactionGap:17};
  assert.deepEqual(timing(custom),custom);
  for(const [k,v] of Object.entries(custom))assert(validOption(k,v));
  for(const x of [0,NaN,Infinity,'2',false,null])for(const k of Object.keys(custom))assert(!validOption(k,x));
  assert.equal(features({naps:false}).typingGlance,false);
  assert.equal(features({naps:false,typingGlance:true}).typingGlance,true);
  assert.equal(features({typingGlance:false}).naps,true);
});
test('look inward, then at the user, then give the gaze back, including interruptions',()=>{
  const look=createTypingLook();
  for(const side of [-1,1]){
    const frame=now=>{
      const action={pose:{},gazeX:-.25,gaze:.3};
      const active=look.apply(action,now);
      return {...action,active};
    };
    look.event('peek',0,side);
    assert.equal(frame(0).gaze,.3);
    const peek=frame(500);
    assert(peek.gaze<-.4&&peek.gazeX*side>.5);
    look.event('return',900);
    const back=frame(1500);
    assert(Math.abs(back.gazeX)<.01&&back.gaze>.1&&back.pose.ParamMouthForm>.25);
    assert(!frame(2501).active);
    look.event('peek',3000,side);look.event('cancel');look.event('return',4000);
    assert(!frame(4100).active);
  }
});

import {createPeekMotion,peekTarget,createTypingAvoid,quoteInterval} from '../src/interaction.mjs';
import {docked,dockDrag,gripHeight,initialSettings,locate,providePeek,shiftedGirl,finishGrip,inEditorBand} from '../src/position.mjs';
function fixturePeek(raw={},frame={left:0,right:1420,top:0,bottom:900},grab){
  const saved={...initialSettings({scale:.8,left:600,bottom:0,anchor:'free',...raw}),
    ...features(raw),...raw};
  const view=locate(saved,frame,true);
  view.geometry.zoom=2.25/1.28*saved.lens;
  view.geometry.wide=true;
  const position={...saved};
  providePeek(view,frame,saved,grab);
  assert.deepEqual(saved,position);
  return {geo:view.geometry,f:saved,box:view.bounds,frame};
}
test('default and legacy profiles never descend on a timer, sleep, focus, or a bubble',()=>{
  for(const raw of [{},{peekMode:'both',peekIdle:3},{peekMode:'idle'}]){
    const {geo,f}=fixturePeek(raw),m=createPeekMotion();
    for(const time of [0,4000,18000,360000]){
      assert.deepEqual(m.frame(time,geo,f,{sleep:true,busy:true}).at,{x:0,y:0,z:1});
      assert(!m.resting);
    }
    m.avoid(true,360001);
    assert.equal(m.frame(360001,geo,f).cue,'down');
    assert.equal(m.frame(360090,geo,f).at.y,0);
    const y=m.frame(360402,geo,f).at.y;
    assert(y>10&&y<145);
    m.avoid(false,360404);
    assert.equal(m.frame(360404,geo,f).at.y,y);
    assert.equal(m.frame(361500,geo,f).at.y,0);
  }
});
test('idle option and typing avoidance are independent, without any facial features',()=>{
  const {geo,f}=fixturePeek({idlePeek:true,typingAvoid:false,companion:false,typingGlance:false,naps:false});
  const m=createPeekMotion();
  m.frame(0,geo,f);m.avoid(true,20);
  assert(!m.frame(850,geo,f).resting);
  m.resume(7000);
  assert(!m.frame(21999,geo,f).resting);
  assert(m.frame(22000,geo,f).resting);
  const y=m.frame(23000,geo,f).at.y;
  assert.equal(m.frame(24000,geo,f,{busy:true}).at.y,y);
  m.resume(24001);assert.equal(m.frame(24001,geo,f).cue,'up');
  const a=fixturePeek({idlePeek:false,typingAvoid:true,companion:false,typingGlance:false,naps:false});
  m.avoid(true,25000);assert(m.frame(25001,a.geo,a.f).resting);
});
test('typing notification gate rejects one key, stale responses and switched windows',()=>{
  const requests=[],changes=[];
  const v=createTypingAvoid((h,cb)=>requests.push([h,cb]),x=>changes.push(x));
  for(const t of [0,20,97])v.activity(t,7);
  assert.equal(requests.length,0);
  v.activity(220,7);assert.equal(requests.length,1);
  v.tick(225,9,3);requests[0][1](true);assert(!v.active);
  for(const t of [230,410,550])v.activity(t,9);
  requests[1][1](true);assert(v.active);
  v.tick(3400,9,3);assert(v.active);
  v.tick(3550,9,3);assert(!v.active);
  for(const t of [4000,4300,4600])v.activity(t,9);
  requests[2][1](false);assert(!v.active);
  assert.deepEqual(changes,[true,false]);
});
test('actual focused edit bounds follow sidebars, DPI, and negative monitor origins',()=>{
  for(const x of [-2770,0,2100])for(const ratio of [1,1.25,1.75,2]){
    const frame={left:-1200,right:200,top:0,bottom:900};
    const {geo,box}=fixturePeek({},frame);
    const host={x,y:180,width:1400*ratio,height:900*ratio};
    const edit={left:x+490*ratio,right:x+1020*ratio,top:180+750*ratio,bottom:180+811*ratio};
    assert(inEditorBand(edit,host,frame,box,geo));
    assert(!inEditorBand({...edit,left:x+830*ratio},host,frame,box,geo));
    assert(!inEditorBand({...edit,top:200,bottom:230},host,frame,box,geo));
    assert(!inEditorBand(null,host,frame,box,geo));
  }
});
test('immediate pointer crop beats a stale layout only during capture and shares exact release limits',()=>{
  const frame={left:-1910,right:-200,top:-9,bottom:983};
  const first=fixturePeek({peekPinned:true,peekReveal:.43},frame),g=first.geo.girl;
  for(const z of [.79,1]){
    const at={cx:first.box.x+g.x+g.width/2,top:first.box.y+g.y+37,z};
    const m=createPeekMotion();
    for(const dy of [0,17,24,-116,226,800,-800,12]){
      const {geo,f}=fixturePeek({peekPinned:true,peekReveal:.43},frame,{at,dx:0,dy});
      const preview={...geo.peek.drag,y:gripHeight(g,geo.wide,geo.peek.room,37+dy,z)};
      assert.equal(preview.y,geo.peek.drag.y);
      geo.peek.drag={...preview,y:preview.y+5};
      assert.deepEqual(m.frame(100,geo,f,{held:true,preview}).at,preview);
      assert.deepEqual(m.frame(110,geo,f,{held:false,preview}).at,geo.peek.drag);
    }
  }
});

test('drag through bottom crops continuously, a small lift fine-tunes, a pull opens',()=>{
  const f=fixturePeek({bottom:-11}),g=f.geo.girl;
  const at={cx:f.box.x+g.x+g.width/2,top:f.box.y+g.y,z:1};
  const crop=(dy,origin={},offset=0)=>{
    const grab={at:{...at,top:at.top+offset},dx:0,dy};
    const {geo}=fixturePeek({bottom:-11,...origin},f.frame,grab);
    return finishGrip(geo,grab,origin);
  };
  assert(!crop(7).peekPinned);
  const chest=crop(48),chin=crop(130),low=crop(400);
  assert(chest.peekPinned&&chin.peekPinned&&low.peekPinned);
  assert(chest.peekReveal>chin.peekReveal&&chin.peekReveal>low.peekReveal);
  const pinned=fixturePeek({...chin,bottom:-11});
  const y=peekTarget(pinned.geo,pinned.f).y;
  assert(Math.abs(y-130)<.01);
  assert.deepEqual(crop(0,chin,y),chin);
  assert(Math.abs(crop(-10,chin,y).peekReveal-chin.peekReveal-10/g.width)<1e-6);
  assert(!crop(-40,chin,y).peekPinned);
  assert.equal(initialSettings({...chin,scale:.8}).peekReveal,chin.peekReveal);
  assert(!initialSettings({peekPinned:true,peekReveal:NaN}).peekPinned);
});
test('manual crop survives cards, sleep, stop typing and reload; a tap adds only one small pulse',()=>{
  const {geo,f}=fixturePeek({peekPinned:true,peekReveal:.4});
  const m=createPeekMotion();
  const base=m.frame(0,geo,f).at;
  assert(base.y>100);
  m.avoid(true,80);
  assert.deepEqual(m.frame(2000,geo,f,{busy:true,sleep:true}).at,base);
  m.avoid(false,2010);
  assert.deepEqual(m.frame(2450,geo,f).at,base);
  m.tap(3000);
  const height=base.y-m.frame(3200,geo,f,{busy:true}).at.y;
  assert(height>5&&height<=11);
  m.tap(3240);
  assert.deepEqual(m.frame(3640,geo,f,{busy:true}).at,base);
  assert.equal(quoteInterval(60,true),180000);
  assert.equal(quoteInterval(60,false),60000);
});
test('pressing again freezes the drawn lift and the quota bubble follows without a snap',()=>{
  for(const reveal of [.27,.43,.6])for(const peekSpeed of [250,650,1400]){
    const {geo,f}=fixturePeek({peekPinned:true,peekReveal:reveal,peekSpeed});
    const m=createPeekMotion(),frame=(t,held=false)=>m.frame(t,geo,f,{held,busy:true}).at;
    const base=frame(0);
    m.tap(10);
    let last=frame(205);
    assert(last.y<base.y);
    for(let i=0;i<12;i++){
      const t=210+i*170;
      assert.deepEqual(frame(t,true),last);
      assert.deepEqual(frame(t+66,true),last);
      m.tap(t+68);
      assert.deepEqual(frame(t+68),last);
      const next=frame(t+163);
      assert(next.y>=last.y&&next.y<=base.y);
      last=next;
    }
    assert.deepEqual(frame(4200),base);
    m.tap(4250);
    assert(frame(4440).y<base.y);
  }
});

test('continuous taps settle on the exact crop without a stream of subpixel offsets',()=>{
  const {geo,f}=fixturePeek({peekPinned:true,peekReveal:.43});
  const m=createPeekMotion(),base=m.frame(0,geo,f).at;
  m.tap(10);
  assert(m.frame(200,geo,f).at.y<base.y);
  for(let t=210;t<4800;t+=160){
    m.frame(t,geo,f,{held:true,busy:true});
    m.tap(t+42);
    m.frame(t+42,geo,f,{busy:true});
    const result=m.frame(t+156,geo,f,{busy:true});
    if(t>3400){
      assert.deepEqual(result.at,base);assert(!result.moving);
    }
  }
});

test('holding each lift through the next tap interval never ratchets a pinned head upwards',()=>{
  for(const peekSpeed of [250,650,1400]){
    const {geo,f}=fixturePeek({peekPinned:true,peekReveal:.4,peekSpeed});
    const m=createPeekMotion(),base=m.frame(0,geo,f).at;
    let high=0;
    for(let i=0;i<420;i++){
      const now=i*1000/60,phase=i%42;
      if(!phase)m.tap(now);
      const {at}=m.frame(now,geo,f,{held:phase>=13,busy:true});
      high=Math.max(high,base.y-at.y);
    }
    assert(high>5&&high<=7.001,'total lift was '+high);
    m.frame(7000,geo,f);
    assert.deepEqual(m.frame(9000,geo,f).at,base);
  }
});

test('typing release starts at the drawn tap height, including a held tap',()=>{
  for(const held of [false,true]){
    const {geo,f}=fixturePeek({typingAvoid:true});
    const m=createPeekMotion(),frame=(t,hold=false)=>m.frame(t,geo,f,{held:hold,busy:true}).at;
    const open=frame(0);
    m.avoid(true,50);frame(50);const base=frame(900);
    m.tap(1000);
    const raised=frame(1200);
    assert(raised.y<base.y);
    if(held)assert.deepEqual(frame(1201,true),raised);
    m.avoid(false,1202);
    assert.deepEqual(frame(1202),raised);
    assert(frame(1600).y<raised.y);
    assert.deepEqual(frame(2000),open);
    m.avoid(true,2050);frame(2050);
    assert.deepEqual(frame(3000),base);
    m.tap(3000);assert(frame(3200).y<base.y);
  }
});

test('looking from beneath the editor aims up and a manual crop keeps the original pixel scale',()=>{
  const look=createTypingLook();
  look.event('peek',200,1);
  const action={pose:{},gaze:0,gazeX:0};look.apply(action,600,true);
  assert(action.gaze>.4);
  for(const scale of [.5,.8,2])for(const lens of [.75,1,1.3])for(const trim of [0,50]){
    const {geo,f}=fixturePeek({scale,lens,trim,peekPinned:true,peekReveal:.37});
    const p=peekTarget(geo,f),g=shiftedGirl(geo.girl,p);
    assert.equal(g.width,geo.girl.width);
    assert(Math.abs(g.y-geo.girl.y+g.width*.37-geo.peek.room)<.001);
  }
});

test('a delayed accessibility query survives additional typing without parallel calls',()=>{
  const waiting=[],sent=[];
  const typing=createTypingAvoid((_,cb)=>waiting.push(cb),v=>sent.push(v));
  for(let t=0;t<1490;t+=125)typing.activity(t,7);
  assert.equal(waiting.length,1);
  waiting[0](true);
  assert.deepEqual(sent,[true]);
  typing.activity(1550,7);
  typing.tick(1600,8,3);
  waiting[1](true);
  assert.deepEqual(sent,[true,false]);
});
test('the wings can overlap the input even when the head centre is outside the field',()=>{
  const {frame,geo,box}=fixturePeek(),host={x:0,y:0,width:1420,height:900};
  const center=box.x+geo.girl.x+geo.girl.width/2;
  const edit={left:center+66,top:760,right:1250,bottom:840};
  assert(inEditorBand(edit,host,frame,box,geo));
  assert(!inEditorBand({...edit,left:center+180},host,frame,box,geo));
  assert(!inEditorBand(edit,host,frame,null,geo));
});
test('a shallow crop can yield temporarily, a deeper one never rises',()=>{
  for(const peekReveal of [.85,.33]){
    const {geo,f}=fixturePeek({peekPinned:true,peekReveal});
    const m=createPeekMotion(),start=m.frame(0,geo,f).at;
    m.avoid(true,1);m.frame(2,geo,f);
    const moved=m.frame(1000,geo,f).at;
    if(peekReveal>.8)assert(moved.y>start.y+50);
    else assert.deepEqual(moved,start);
    m.avoid(false,1100);m.frame(1101,geo,f);
    assert.deepEqual(m.frame(2000,geo,f).at,start);
    assert.equal(geo.peek.reveal,peekReveal);
  }
});
test('docking spans the full bottom edge through centre crossings, extreme drags and resize',()=>{
  for(const wide of [true,false])for(const scale of [.5,.8,1.35,2]){
    const s={...initialSettings({scale,anchor:'free',bottom:345,left:100}),trim:3};
    for(const width of [240,500,1320,2271]){
      const frame={left:-1280,top:-200,right:-1280+width,bottom:width>500?800:160};
      for(let step=-1;step<=11;step++){
        const cursor=frame.left+width*step/10;
        const next=dockDrag(s,frame,wide,cursor);
        const v=locate(docked(next,frame,wide),frame,wide);
        const {girl:g}=v.geometry,b=v.bounds;
        const center=b.x+g.x+g.width/2;
        assert(g.width<=width&&g.height<=frame.bottom-frame.top);
        assert(b.x+g.x>=frame.left&&b.x+g.x+g.width<=frame.right+.001);
        assert(Math.abs(frame.bottom-b.y-g.y-g.height)<1e-6);
        const target=Math.min(frame.right-g.width/2,Math.max(cursor,frame.left+g.width/2));
        assert(Math.abs(center-target)<1.51,[wide,scale,width,step,center,target]);
        v.geometry.wide=wide;
        for(const dy of [-4000,4000]){
          providePeek(v,frame,next,{at:{cx:center,top:b.y+g.y,z:1},dx:dy,dy});
          const grip=v.geometry.peek.drag;
          assert(center+grip.x-g.width/2>=frame.left-.01);
          assert(center+grip.x+g.width/2<=frame.right+.01);
          assert(b.y+g.y+grip.y>=frame.top-.01);
          if(dy<0)assert(Math.abs(b.y+g.y+grip.y+g.height-frame.bottom)<1e-6);
          assert(frame.bottom-(b.y+g.y+grip.y)>=g.width*.269);
        }
      }
    }
  }
});

test('dragging never lifts the bottom off the host even mid-transition or over a former free anchor',()=>{
  const frame={left:115,top:85,right:1541,bottom:981};
  for(const z of [1,.79,.45])for(const trim of [0,3,46]){
    const s={...initialSettings({scale:.8,anchor:'free',left:595,bottom:427.6}),trim};
    const v=locate(docked(s,frame,true),frame,true);
    v.geometry.wide=true;
    const g=v.geometry.girl,b=v.bounds;
    for(const dy of [-1200,-430,-5,0,30,800]){
      providePeek(v,frame,s,{at:{cx:b.x+g.x+g.width/2,top:b.y+g.y,z},dx:0,dy});
      const {room,drag}=v.geometry.peek;
      assert(drag.y>=0&&drag.y+g.height*z>=room-.001);
      assert(room-drag.y>=g.width*.27*z-.01);
    }
  }
});
test('a small adjustment while yielding changes the saved crop by the drag distance only',()=>{
  const origin={peekPinned:true,peekReveal:.85}, {geo,box,frame,f}=fixturePeek(origin);
  const g=geo.girl,at=peekTarget(geo,f,true);
  const grab={at:{temporary:true,z:at.z,top:box.y+g.y+at.y,cx:box.x+g.x+g.width/2},dx:0,dy:-8};
  providePeek({geometry:geo,bounds:box},frame,f,grab);
  assert.deepEqual(finishGrip(geo,grab,origin),{peekPinned:true,peekReveal:.85+8/g.width});
});
test('a timeout does not retract an active yield; a new window cancels the pending probe',()=>{
  let reply,cancelled=0;const changes=[];
  const v=createTypingAvoid((h,done)=>{reply=done;},value=>changes.push(value),()=>{cancelled++;reply(true);});
  for(const t of [0,100,220])v.activity(t,7);
  reply(true);v.activity(1090,7);reply(undefined);
  assert(v.active);
  v.activity(1970,7);v.tick(1980,8,3);
  assert.equal(cancelled,1);assert(!v.active);
  for(const t of [2000,2100,2220])v.activity(t,8);
  reply(undefined);assert(!v.active);
  v.activity(3100,8);reply(true);
  v.activity(3980,8);reply(false);
  assert.deepEqual(changes,[true,false,true,false]);
});

import {createPeekFace} from '../src/expressions.mjs';

test('typing can interrupt a peek or be interrupted without snapping the mouth',()=>{
  for(const kind of ['up','down','read']){
    const face=createPeekFace(()=>0),look=createTypingLook(),f={expressionChance:100};
    function sample(now){
      const a={pose:{},gazeX:0,gaze:0};
      look.apply(a,now,true);
      face.apply(a,now,f);
      return a.pose.ParamMouthForm??.25;
    }
    if(kind==='read')look.event('peek',0,1);
    face.cue(kind,0,f);
    let previous=sample(300);
    if(kind==='read'){
      look.event('cancel',310);
      face.cancel(310);
    }else{
      look.event('peek',310,1);
      face.cue('read',310,f);
    }
    assert.equal(sample(310),previous,kind);
    for(let t=326;t<=582;t+=16){
      const form=sample(t);
      assert(Math.abs(form-previous)<.065,kind);
      previous=form;
    }
    assert.equal(previous,kind==='read' ? .25 : 0,kind);
  }
});

test('reading fades into and out of the underlying mouth pose after a long pause',()=>{
  for(const base of [undefined,0,-.4]){
    const look=createTypingLook(),face=createPeekFace(()=>0),f={expressionChance:0};
    function sample(now){
      const a={pose:base===undefined?{}:{ParamMouthForm:base},gaze:0,gazeX:0};
      look.apply(a,now,true);
      face.apply(a,now,f);
      return a.pose.ParamMouthForm??.25;
    }
    face.cue('down',0,f);
    sample(400);
    const rest=sample(1199);
    assert.equal(rest,base??.25);
    look.event('peek',1200,1);
    face.cue('read',1200,f);
    assert.equal(sample(1200),rest);
    assert.equal(sample(1330),rest*.5);
    assert.equal(sample(1460),0);
    assert.equal(sample(3000),0);
    look.event('return',3100,1);
    face.cue('back',3100,f);
    assert(sample(3700)>.25);
    assert(Math.abs(sample(4699)-rest)<.00001);
    assert.equal(sample(4700),rest);
    look.event('peek',5000,1);
    assert.equal(sample(5450),0);
    look.event('cancel',5451);
    assert.equal(sample(5451),rest);
  }
});

test('only a deep manual crop occasionally reveals the eyes, then restores the exact pinned pose',()=>{
  for(const [wide,peekReveal,speed,gap,r] of [[true,.27,650,45,0],[true,.29,250,45,1],[false,.33,1400,20,.5]]){
    const {geo,f}=fixturePeek({peekPinned:true,peekReveal,peekSpeed:speed,interactionGap:gap});
    geo.wide=wide;
    const m=createPeekMotion(()=>r),frame=t=>m.frame(t,geo,f);
    const base=frame(0).at,start=gap*(560+540*r),top=start+speed,end=top+1000+1000*r;
    assert.deepEqual(frame(start-1).at,base);
    const first=frame(start);
    assert.equal(first.cue,'up');
    assert.deepEqual(first.at,base);
    const mid=frame(start+speed/2),high=frame(top);
    assert(high.at.y<mid.at.y&&mid.at.y<base.y);
    assert.equal(high.cue,'back');
    assert(high.resting&&high.temporary&&!high.moving);
    assert.equal(high.at.x,base.x);
    assert.equal(high.at.z,1);
    assert(Math.abs((geo.peek.room-high.at.y)/geo.girl.width-(wide?.38:.44))<1e-6);
    assert.deepEqual(frame(end-1).at,high.at);
    assert.deepEqual(frame(end).at,high.at);
    const falling=frame(end+speed/2);
    assert(falling.temporary&&falling.at.y>high.at.y&&falling.at.y<base.y);
    const done=frame(end+speed);
    assert.deepEqual(done.at,base);
    assert(!done.temporary&&!done.moving&&done.resting);
    assert.deepEqual(frame(end+speed+1).at,base);
    assert.equal(frame(end+speed+1+start).cue,'up');
    assert.equal(geo.peek.reveal,peekReveal);
    assert.equal(f.peekReveal,peekReveal);
  }
});

test('a pending or ongoing look yields to presence, typing, cards, sleep, dragging and explicit taps',()=>{
  for(const block of ['presence','typing','busy','sleep','held','tap','off']){
    const {geo,f}=fixturePeek({peekPinned:true,peekReveal:.27});
    const m=createPeekMotion(()=>0),frame=(t,ctx)=>m.frame(t,geo,f,ctx);
    const base=frame(0).at;
    frame(25200);
    const partial=frame(25550).at;
    assert(partial.y<base.y);
    const ctx={[block]:true};
    if(block==='presence')m.resume(25551);
    if(block==='typing')m.avoid(true,25551);
    if(block==='tap')m.tap(25551);
    if(block==='off')f.companion=false;
    assert.deepEqual(frame(25551,ctx).at,partial);
    if(block==='held')assert.deepEqual(frame(26500,ctx).at,partial);
    if(block==='tap')assert(frame(25751).at.y<partial.y);
    frame(27000);
    assert.deepEqual(frame(28000).at,base);
    if(block==='typing')m.avoid(false,28001);
    f.companion=true;
    assert.deepEqual(frame(28002).at,base);
    assert.deepEqual(frame(48000).at,base);
    assert.equal(geo.peek.reveal,.27);
  }
});

test('idle accents defer a due look without repeatedly drawing a new interval',()=>{
  const {geo,f}=fixturePeek({peekPinned:true,peekReveal:.27});
  const m=createPeekMotion(()=>.8),frame=(t,accent=false)=>m.frame(t,geo,f,{accent});
  const base=frame(0).at;
  frame(34000,true);frame(35390);
  assert.deepEqual(frame(44640,true).at,base);
  assert.equal(frame(45000).cue,'up');
  assert(frame(45650).at.y<base.y);
});
test('a long hold part way down resumes at the last visible pose on release',()=>{
  const {geo,f}=fixturePeek({peekPinned:true,peekReveal:.27});
  const m=createPeekMotion(()=>0),frame=(t,held=false)=>m.frame(t,geo,f,{held});
  const base=frame(0).at;
  frame(25200);frame(25850);frame(26850);
  const partial=frame(26950).at;
  assert(partial.y<base.y);
  frame(26951,true);frame(27700,true);m.tap(27701);
  assert.deepEqual(frame(27701).at,partial);
  assert.deepEqual(frame(28400).at,base);
});
test('a shallow crop, automatic descent or ongoing interruption never prompts a spontaneous lift',()=>{
  for(const [raw,ctx] of [
    [{peekReveal:.31},{}],[{companion:false},{}],[{peekPinned:false,idlePeek:true},{}],
    [{},{busy:true}],[{},{sleep:true}],[{},{held:true}]
  ]){
    const {geo,f}=fixturePeek({peekPinned:true,peekReveal:.27,...raw});
    const m=createPeekMotion(()=>0);
    m.frame(0,geo,f);
    m.frame(15000,geo,f,ctx);
    const base=m.frame(17000,geo,f,ctx).at;
    for(const time of [25200,25850,51000,51700,90000]){
      const state=m.frame(time,geo,f,ctx);
      assert.deepEqual(state.at,base);
      assert(!state.temporary&&!state.cue);
    }
  }
});
