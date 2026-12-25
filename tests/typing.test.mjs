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
