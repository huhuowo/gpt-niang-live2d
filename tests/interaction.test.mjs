import test from 'node:test';
import assert from 'node:assert/strict';
import {cue,createVisit,watchCard,lowQuota,workPose,waitingFrame,previewInvite} from '../src/interaction.mjs';
import {createActing,createNap} from '../src/behavior.mjs';
import {createStroke} from '../src/attention.mjs';
import {createScheduler} from '../src/scheduler.mjs';
import {animate,pointAt} from '../src/motion.mjs';
const g={x:0,y:0,width:226.304,height:219.51};
const geo={girl:g,wide:true,zoom:2.25/1.28};
const pos=(u,v,solid=true,blocked=false)=>cue(pointAt(u*g.width,v*g.height,g,geo),geo,solid,blocked,true);

test('crossing far above the head and crossing the card cannot start a shake',()=>{
  for(const x of [.2,.5,.8,.5,.2,.5,.8]){
    assert(!pos(x,-1.5).near);
    assert(!pos(x,.21,true,true).near);
    assert(pos(x,.21).near);
  }
  assert(pos(.5,.21).head);
  assert(!pos(.5,.21,false).head);
  assert(!pos(.5,.33).head);
  assert(!pos(.5,.2,true,true).head);
});
test('hover and rub use the same crown at every zoom and crop, even when follow is off',()=>{
  function sweep(view,h,range,{follow=true,solid=true,blocked=false}={}){
    const stroke=createStroke();
    let heads=0,rubs=0;
    const v=h*view.girl.width/view.girl.height;
    for(let i=0;i<80;i++){
      const u=.5+range*Math.sin(i*.20);
      const c=cue({u,v,inside:true},view,solid,blocked,follow);
      if(c.head)heads++;
      if(stroke.sample(u,v,i*20,solid&&!blocked,view))rubs++;
    }
    return [heads,rubs];
  }
  const half={wide:false,zoom:1.94*.75,girl:{width:300,height:300}};
  assert.deepEqual(sweep(half,.32,.082),[80,1]);
  assert.deepEqual(sweep(half,.15,.082),[0,0]);
  for(const [wide,zoom] of [[true,geo.zoom],[true,geo.zoom*.75],[false,1],[false,2.25],[false,2.6*1.3]]){
    const view={wide,zoom,girl:{width:300,height:150}};
    const r=zoom/(wide?geo.zoom:2.25),h=(wide?.31:.37)-.11*r;
    assert.deepEqual(sweep(view,h,.11*r),[80,1]);
    assert.deepEqual(sweep(view,h,.11*r,{follow:false}),[0,1]);
    assert.deepEqual(sweep(view,h,.11*r,{solid:false}),[0,0]);
    assert.deepEqual(sweep(view,h,.11*r,{blocked:true}),[0,0]);
  }
});
test('with follow disabled a sweep across the hair produces a single stable cursor payload',()=>{
  const packets=new Set();
  for(let i=0;i<200;i++){
    const at=pointAt((.1+.004*i)*g.width,.2*g.height,g,geo);
    const c=cue(at,geo,true,false,false);
    assert(!c.head&&c.inside&&c.near);
    packets.add(JSON.stringify(c));
  }
  assert.equal(packets.size,1);
  const at=pointAt(.55*g.width,.2*g.height,g,geo);
  assert(cue(at,geo,true,true,false).blocked);
  assert(!cue({...at,inside:false},geo,false,false,false).inside);
  const live=cue(at,geo,true,false,true);
  assert(live.head&&live.x>0&&live.u===at.u);
});
test('eyes lead a fast pass, a stop or an ordinary slow movement restores full follow',()=>{
  const p=createVisit();
  for(let i=0;i<=10;i++){
    p.sample(pos(.2+.06*i,.35),i*16);
    p.value(i*16,.016);
  }
  assert(p.value(177,.017)<.14);
  for(let i=0;i<75;i++)p.value(190+i*16,.016);
  assert(p.value(1400,.016)>.99);
  p.reset();p.sample(pos(.45,.3),0);p.sample(pos(.47,.3),35);
  assert.equal(p.value(40,.016),1);
});
test('quota concern needs fresh, valid remaining percentage and an unexpired window',()=>{
  const valid={ok:true,observedAt:99000,windows:[{remaining:10,resetsAt:120}]};
  assert(lowQuota(valid,100000));
  for(const update of [{error:'unavailable'},{queryOk:false},{observedAt:70000},
    {windows:[{remaining:0,resetsAt:100}]},{windows:[{remaining:11}]},{windows:[{}]}])
    assert(!lowQuota({...valid,...update},100000));
  for(const side of [1,-1]){
    const act={gazeX:0,gaze:0,pose:{}};
    watchCard(act,{girl:g,bubble:{x:g.width*(.5+side*.3)-65.5,y:-120,scale:.5}},690,true);
    assert(act.gazeX*side>.5&&act.gaze>.6&&act.pose.ParamMouthForm<0);
  }
});
test('a long pause does not imply completion and waiting has a separate pose',()=>{
  const act=state=>animate({state,elapsed:15400},{lookDown:-.93,lookUp:.69,astra:true});
  const a=act('thinking');workPose(a,'thinking',15400,false);
  assert(a.y<0&&a.pose.ParamEyeLOpen<.1);
  const b=act('waiting');workPose(b,'waiting',640,false);
  assert(b.y>0&&b.pose.ParamMouthForm<.3);
});
test('each waiting gesture runs at the selected rate and returns directly to the idle rate',()=>{
  for(const frameLimit of [50,60])for(const saverHz of [0,4,8]){
    const clock=createScheduler();
    clock.reset(0);clock.wake(0,1200);
    const rate=age=>{
      const {moving}=waitingFrame(age);
      return clock.begin(age,{frameLimit,adaptive:!moving,saver:!!saverHz&&!moving,saverHz}).hz;
    };
    assert.equal(rate(1490),frameLimit);
    assert.equal(rate(8300),saverHz||30);
    assert.equal(waitingFrame(8300).untilNext,100);
    assert.equal(rate(8400),frameLimit);
    assert.equal(rate(8900),frameLimit);
    assert.equal(rate(10650),saverHz||30);
    assert.equal(rate(25700),frameLimit);
    assert.equal(rate(27450),saverHz||20);
  }
});
test('manual greeting works once without automatic companionship and yields to a new task',()=>{
  const context={features:{companion:false,followMouse:false,glances:false},
    cursor:{blocked:true},busy:true,drowsiness:.8};
  const invite=previewInvite(0),action={pose:{}};
  assert(invite(action,{...context,now:550})>0);
  assert(action.pose.ParamMouthForm>.45);
  for(const now of [1670,5000,100000])assert.equal(invite({pose:{}},{...context,now}),0);
  const interrupted=previewInvite(0);
  assert.equal(interrupted({pose:{}},{...context,now:300,state:'thinking'}),0);
  assert.equal(interrupted({pose:{}},{...context,now:500,state:'idle'}),0);
});
test('early feedback is immediate on a free pose and blends over an existing gesture',()=>{
  function lid(blend){
    const mix=createActing();mix.mix({ParamEyeLOpen:1},-20);
    mix.interrupt(0,blend);
    const a=animate({gesture:'pat',age:1000/60},{astra:true,tilt:12});
    mix.mix(a.pose,1000/60);return a.pose.ParamEyeLOpen;
  }
  assert(lid(false)<.9&&lid(true)>.98);
});
test('sleepiness rises in the final 25 seconds, real interaction resets it',()=>{
  const nap=createNap(0,()=>0);
  assert.equal(nap.drowsiness(90000),0);
  assert.equal(nap.drowsiness(107500),.5);
  nap.activity(119990);assert(!nap.due(120100));assert.equal(nap.drowsiness(120100),0);
});
