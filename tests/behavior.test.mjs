import test from 'node:test';
import assert from 'node:assert/strict';
import {createReturnGreeting,arrivalGaze,createActing,createPursuit,createNap,createSway,createWings,drowsy} from '../src/behavior.mjs';

test('arrival yields to a real target, stays within the gaze envelope and finishes once',()=>{
  const center={x:0,y:0};
  assert(arrivalGaze(center,0).y>0&&arrivalGaze(center,450).y<0);
  for(const x of [-1,-.4,0,.7,1])for(const y of [-1,-.6,0,.5,1]){
    const p={x,y};
    for(let t=0;t<1190;t+=11){
      const q=arrivalGaze(p,t);
      assert(Math.abs(q.x)<=1&&Math.abs(q.y)<=1);
      if(Math.abs(x)===1)assert.equal(q.x,x);
      if(Math.abs(y)===1)assert.equal(q.y,y);
    }
    assert.equal(arrivalGaze(p,1200),p);
  }
});

test('only a long absence earns one greeting, never queued during work or sleep',()=>{
  const greet=createReturnGreeting();
  assert(!greet(0,true,true));
  assert(!greet(100,false,true)&&!greet(1000,true,true));
  assert(!greet(1100,false,true)&&!greet(91000,true,false));
  assert(!greet(150000,true,true));
  assert(!greet(151000,false,true)&&greet(211000,true,true));
  assert(!greet(240000,false,true)&&!greet(310000,true,true));
  assert(!greet(350000,false,false)&&!greet(550000,true,true));
  assert(!greet(560000,false,true)&&greet(620000,true,true));
});

test('a dropped frame never teleports gaze, and a replacement goal wins immediately',()=>{
  const follow=createPursuit();
  for(let i=0;i<10;i++)follow({x:-1,y:0},1/60);
  const first=follow({x:1,y:0},.5);
  assert(first.x<-.75&&first.x>-1);
  assert(follow({x:-1,y:0},1/60).x<first.x);
  let p=first;
  for(let i=0;i<13;i++)p=follow({x:1,y:0},1/60);
  assert.deepEqual(p,{x:1,y:0});
});

test('an untagged replacement cancels an expression waiting behind a touch',()=>{
  const a=createActing(),face={gazeX:0,gaze:0,pose:{}};
  a.quote('warm',0,1840);
  assert.equal(a.apply(face,420),null);
  a.quote(null,600);
  assert.equal(a.apply(face,1900),null);
  assert(!a.pending);
});

test('an interruption blends from the visible pose to the live task pose',()=>{
  const a=createActing(),face={gazeX:0,gaze:0,pose:{}};
  a.quote('tease',0,0);a.apply(face,600);a.mix(face.pose,600);
  assert.equal(face.pose.ParamEyeROpen,0);
  a.interrupt(605);
  const begin={ParamMouthForm:-.14};a.mix(begin,605);
  assert.equal(begin.ParamEyeROpen,0);
  const halfway={ParamMouthForm:-.14};a.mix(halfway,688);
  assert(halfway.ParamEyeROpen>.4&&halfway.ParamEyeROpen<.6);
  const end={ParamMouthForm:-.14};a.mix(end,780);
  assert.deepEqual(end,{ParamMouthForm:-.14});
  assert.equal(a.apply(face,900),null);
});

test('nap interval varies between two and five minutes, and activity wakes it',()=>{
  let v=0;const nap=createNap(0,()=>v);
  assert(!nap.due(119999)&&nap.due(120000));nap.sleep();
  v=.999;nap.activity(121000);assert(!nap.asleep);
  assert(!nap.due(400000)&&nap.due(421000));
  const a={pose:{}};drowsy(a,1300);
  assert.equal(a.pose.ParamEyeLOpen,0);assert(a.y<0);
});

test('isolated jumps do not excite the spring, repeated reversals do, then settle',()=>{
  const sway=createSway();
  sway.sample({x:-1,y:0},0);sway.sample({x:1,y:0},17);
  assert.equal(sway.lastTurn,-Infinity);
  let peak=0;
  for(let i=1;i<80;i++){
    const t=20+i*16;
    sway.sample({x:.6*Math.sin(i*.4),y:0},t);
    const p={};sway.apply(p,t,.016,1);
    peak=Math.max(peak,Math.abs(p.ParamBodyAngleZ));
    assert(Math.abs(p.ParamBodyPosX)<=.26);
  }
  assert(peak>1.4);
  let p;
  for(let i=0;i<60;i++){p={};sway.apply(p,1400+i*17,.017,1);}
  assert(Math.abs(p.ParamBodyAngleZ)<.001);
});

test('only wide framing deforms the two wings, preserving the moving root',()=>{
  const w=createWings(),part={meta:{id:'body_wing_L',pivot:[0,0]},basePositions:[0,0,20,20]};
  const at=()=>{const p=[3,6,23,26];w.pose(part,p);return p;};
  for(let i=0;i<38;i++)w.update(true,'idle',i*16,.016);
  assert(w.lift>.6);assert.deepEqual(at().slice(0,2),[3,6]);assert(at()[3]<26);
  w.update(false,'idle',650,.016);assert.deepEqual(at(),[3,6,23,26]);
  w.update(false,'sleep',900,.016);assert.equal(w.fold,0);
});
