import test from 'node:test';
import assert from 'node:assert/strict';
import {animate} from '../src/motion.mjs';
import {expression} from '../src/expressions.mjs';
import {createActing,createWake} from '../src/behavior.mjs';
import {createWinkLids} from '../src/character.mjs';
import {createTapResponse,gestureDuration} from '../src/attention.mjs';

function frame(resolve,now,action,multiplier=1){
  const p=action.pose;
  const solved=Object.freeze({...p,ParamEyeLOpen:(p.ParamEyeLOpen??1)*multiplier,
    ParamEyeROpen:(p.ParamEyeROpen??1)*multiplier});
  const result=resolve(solved,action,now);
  assert.equal(result.ParamAngleZ,p.ParamAngleZ);
  assert.equal(result.ParamMouthForm,p.ParamMouthForm);
  return [result.ParamEyeLOpen,result.ParamEyeROpen];
}
const tap=(gesture,age)=>animate({gesture,age},{astra:true});
const idle={pose:{}};

test('wake opens both lids together from the last visible frame and absorbs only overlapping blinks',()=>{
  for(const fps of [8,20,50,60])for(const start of [0,.32,.85,1])for(const blink of [0,250,610,995]){
    const wake=createWake(),resolve=createWinkLids();
    wake.begin(0,{ParamEyeLOpen:start,ParamEyeROpen:start});
    assert.equal(wake.remaining(250),800);assert.equal(wake.remaining(1120),0);
    assert.equal(wake.gaze(150),0);assert.equal(wake.gaze(700),1);
    let previous=start;
    for(let i=0;i<=fps*1.3;i++){
      const now=i*1000/fps,action={pose:{}};
      wake.apply(action,now);
      const [l,r]=frame(resolve,now,action,now>=blink&&now<blink+190?0:1);
      assert.equal(l,r);assert(l>=previous&&l-previous<=3.4/fps);
      if(!i)assert.equal(l,start);
      if(now>=700)assert.equal(l,1);
      previous=l;
    }
    assert.deepEqual(frame(resolve,1470,idle,.1),[.1,.1]);
  }
});
test('a new nap or a deliberate gesture can cancel waking',()=>{
  const wake=createWake();
  wake.begin(380,{ParamEyeLOpen:0,ParamEyeROpen:0});
  wake.clear();
  const action=tap('winkRight',320),before=structuredClone(action);
  wake.apply(action,600);
  assert.deepEqual(action,before);
  assert.equal(wake.gaze(600),1);
});

test('both manual winks and playful replies keep the opposite lid open through a solver blink',()=>{
  for(const gesture of ['winkLeft','winkRight','tease']){
    for(const fps of [60,20,8]){
      const resolve=createWinkLids(),dt=1000/fps;
      const start=gesture==='tease'?290:0;
      const closed=gesture==='winkRight'?0:1;
      const values=[];
      frame(resolve,start-dt,idle);
      for(let t=0;t<920;t+=dt){
        const action=tap(gesture==='tease'?null:gesture,t);
        if(gesture==='tease')expression(action,gesture,start+t);
        const pair=frame(resolve,start+t,action,0);
        assert.equal(pair[1-closed],1);
        values.push(pair[closed]);
      }
      assert.equal(values[0],1);
      assert.equal(values.at(-1),1);
      assert(values.includes(0));
      for(let i=1;i<values.length;i++){
        const change=values[i]-values[i-1];
        assert(Math.abs(change)<=Math.min(.4,dt/100)+1e-8);
        assert(i*dt<=460?change<=0:change>=0);
      }
    }
  }
});

test('rapid same-side and alternating taps let the original wink finish once, even across a blink',()=>{
  for(const first of ['winkLeft','winkRight'])for(const alternate of [true,false]){
    const other=first==='winkLeft'?'winkRight':'winkLeft';
    for(const gap of [50,170,320,480]){
      const taps=createTapResponse(),resolve=createWinkLids();
      const closed=first==='winkLeft'?1:0;
      let count=0,last=1;
      const lastTap=gap*24;
      for(let t=0;t<=lastTap+900;t+=10){
        if(t<=lastTap&&t%gap===0){
          const kind=alternate&&(t/gap)%2?other:first;
          if(taps.begin(t,gestureDuration(kind)))count++;
        }
        const pair=frame(resolve,t,t<920?tap(first,t):idle,t>=500&&t<=680?0:1);
        assert.equal(pair[1-closed],1);
        const lid=pair[closed];
        if(t>=160&&t<=460)assert.equal(lid,0);
        if(t>=730)assert.equal(lid,1);
        assert(t<=460?lid<=last:lid>=last);
        last=lid;
      }
      assert.equal(count,1);
      assert(taps.begin(lastTap+1000,gestureDuration(other)));
      taps.reset();assert(taps.begin(lastTap+1010,gestureDuration(first)));
    }
  }
});

test('a settling lift extends the burst gap without starting a new animation',()=>{
  const taps=createTapResponse();
  assert(taps.begin(0,640));
  assert(!taps.begin(700,640,false));
  assert(taps.begin(1200,640));
  assert(!taps.begin(1839,640));
  assert(!taps.begin(2338,640));
  assert(taps.begin(2838,640));
});

test('the tail of an overlapping blink stays hidden, the next normal blink plays unmodified',()=>{
  const resolve=createWinkLids();
  frame(resolve,850,tap('winkLeft',850),.17);
  assert.deepEqual(frame(resolve,930,idle,.2),[1,1]);
  assert.deepEqual(frame(resolve,970,idle),[1,1]);
  for(const [i,v] of [1,.76,.22,0,.06,.4,.84,1].entries())
    assert.deepEqual(frame(resolve,1250+i*17,idle,v),[v,v]);
  frame(resolve,1500,tap('winkLeft',60),0);
  assert.deepEqual(frame(resolve,4500,idle,.5),[.5,.5]);
});

test('an eye already closed by the solver does not bounce open before the wink',()=>{
  const resolve=createWinkLids();
  frame(resolve,-16,idle,0);
  let other=0;
  for(let t=0;t<=240;t+=16){
    const [l,r]=frame(resolve,t,tap('winkRight',t),Math.min(1,t/140));
    assert.equal(l,0);
    assert(r>=other&&r-other<=.161);
    other=r;
  }
  assert.equal(other,1);
});

test('a rapid repeat holds the same lid shut and a side change never closes both eyes',()=>{
  for(const next of ['winkLeft','winkRight']){
    const resolve=createWinkLids(),acting=createActing();
    const first=tap('winkLeft',300);
    acting.mix(first.pose,300);
    frame(resolve,300,first);
    acting.interrupt(310);
    for(let t=0;t<=260;t+=10){
      const a=tap(next,t);
      acting.mix(a.pose,t+310);
      const pair=frame(resolve,t+310,a,0);
      if(next==='winkLeft')assert.deepEqual(pair,[1,0]);
      else{
        assert(pair[0]+pair[1]>=1-1e-9);
        if(t>=190)assert.deepEqual(pair,[0,1]);
      }
    }
  }
});
