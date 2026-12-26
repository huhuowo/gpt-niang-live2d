import test from 'node:test';
import assert from 'node:assert/strict';
import {animate} from '../src/motion.mjs';
import {expression,winkWarmupAges} from '../src/expressions.mjs';
import {createActing,createWake} from '../src/behavior.mjs';
import {createWinkLids,winkAperture} from '../src/character.mjs';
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

test('startup reaches full closure and resets before the first real eyelid sample',()=>{
  for(const gesture of ['winkRight','winkLeft']){
    const resolve=createWinkLids(),side=gesture==='winkRight'?0:1;
    let lids;
    for(const age of winkWarmupAges){
      lids=frame(resolve,age,tap(gesture,age));
      assert.equal(lids[1-side],1);
    }
    assert.equal(lids[side],0);
    resolve({ParamEyeLOpen:1,ParamEyeROpen:1},null,560);
    assert.deepEqual(frame(resolve,561,idle),[1,1]);
    assert.equal(resolve.returning,undefined);
  }
});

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
        if(t>=190&&t<=460)assert.equal(lid,0);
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

test('near-closed Astra winks keep the upper stroke and fade only the visible slit on that side',()=>{
  for(const side of ['L','R']){
    const white='eye_'+side+'_sclera',other=side==='L'?'R':'L';
    for(const meta of [{id:white},{id:'eye_'+side+'_lashes_lower'},{id:'eye_'+side+'_iris',clipBy:white},{id:'eye_'+side+'_highlight_main',clipBy:white}]){
      for(const open of [0,.1,.19,.2,.21])assert.equal(winkAperture(meta,side,open),0);
      for(const open of [.62,.75,1,1.2])assert.equal(winkAperture(meta,side,open),1);
      let prev=0;
      for(let i=0;i<=100;i++){
        const alpha=winkAperture(meta,side,i/100);
        assert(alpha>=prev&&alpha-prev<.085);prev=alpha;
        assert.equal(winkAperture(meta,other,i/100),1);
      }
    }
    for(const part of ['lashes_upper','lashes_upper_temple','closed','crease']){
      assert.equal(winkAperture({id:'eye_'+side+'_'+part},side,.19),1);
    }
    assert.equal(winkAperture({id:'face_base'},side,.19),1);
  }
});

test('the Astra iris appears through a barely visible mask before white, glints and lower lashes',()=>{
  for(const side of ['L','R']){
    const base='eye_'+side+'_',white=base+'sclera';
    const sample=(part,open)=>winkAperture({id:base+part,clipBy:part==='iris'||part==='highlight_main'?white:undefined},side,open);
    for(const open of [.26,.30,.34]){
      // Above the player clip threshold, below a bright sclera flash.
      assert(sample('sclera',open)>.01&&sample('sclera',open)<=.025);
      assert.equal(sample('lashes_lower',open),0);
      assert.equal(sample('highlight_main',open),0);
    }
    for(const open of [.30,.34,.38,.42,.47,.52,.57]){
      assert(sample('iris',open)>sample('highlight_main',open));
      assert(sample('iris',open)>=sample('sclera',open));
      assert(sample('sclera',open)>sample('lashes_lower',open));
    }
    assert(sample('iris',.30)>.06);
    assert.equal(sample('iris',.47),1);
    assert.equal(sample('lashes_lower',.38),0);
  }
});

test('only the Astra draw pose takes longer to squeeze and release, with no snap at either end',()=>{
  for(const first of ['winkLeft','winkRight']){
    const resolve=createWinkLids(),closed=first==='winkRight'?0:1;
    const side=closed?'R':'L';
    let before=1;
    for(let t=0;t<=930;t+=5){
      const a=tap(first,t),raw=animate({gesture:first,age:t},{astra:false});
      const generic=a.pose['ParamEye'+side+'Open'];
      assert.deepEqual(raw.pose,a.pose);
      const pair=frame(resolve,t,a);
      assert.equal(pair[1-closed],1);
      const value=pair[closed];
      if(t===155){assert.equal(generic,0);assert(value>.08);}
      if(t===665){assert.equal(generic,1);assert(value<.88);}
      assert(Math.abs(value-before)<=(t<=460?.04:.028));
      if(t===190||t===460)assert.equal(value,0);
      if(t>=730)assert.equal(value,1);
      assert.equal(a.pose['ParamEye'+side+'Open'],generic);
      assert.equal(resolve.winking(side),t<920);
      assert.equal(resolve.returning,undefined);
      before=value;
    }
  }
});

test('an interrupted wink keeps the outgoing lash line until open, then yields to normal blinks',()=>{
  for(const first of ['winkLeft','winkRight'])for(const switchSide of [false,true]){
    const resolve=createWinkLids(),old=first==='winkRight'?'L':'R';
    const next=old==='L'?'winkLeft':'winkRight',index=old==='L'?0:1;
    frame(resolve,300,tap(first,300));
    let previous=0;
    for(let dt=0;dt<=200;dt+=5){
      const pair=frame(resolve,310+dt,switchSide?tap(next,dt):idle);
      assert(pair[index]>=previous&&pair[index]-previous<.043);
      assert.equal(resolve.winking(old),pair[index]<1);
      assert.equal(resolve.returning,pair[index]<1?old:undefined);
      assert(pair[0]+pair[1]>=1-1e-10);
      previous=pair[index];
    }
    assert.equal(previous,1);
    if(switchSide)for(let dt=210;dt<=930;dt+=10)frame(resolve,310+dt,tap(next,dt));
    for(const [i,open] of [1,.7,.3,0,.17,.68,1,.5,0,.24,.59,1].entries()){
      assert.deepEqual(frame(resolve,1250+i*16,idle,open),[open,open]);
      assert(!resolve.winking('L')&&!resolve.winking('R'));
    }
  }
});
