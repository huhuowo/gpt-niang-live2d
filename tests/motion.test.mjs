import {test} from 'node:test';
import assert from 'node:assert/strict';
import {profileFor,region,blinkLine,winkLids} from '../src/character.mjs';
import {animate,pointAt,opaque,resolution,hitShape} from '../src/motion.mjs';
import {locationSettings,drag,locate} from '../src/position.mjs';
import {Scene} from '../lib/src/core/scene.mjs';
import {adaptRig,desktopMesh,hiddenUntilPitch,hiddenDetails,overlayCopies} from '../src/legacy.mjs';
import {initialSettings,resized} from '../src/position.mjs';
import {astraTextureLimits,budgets} from '../src/motion.mjs';
import {createAttention,createStroke} from '../src/attention.mjs';

const rig={canvasWidth:1000,canvasHeight:1000,eyeLCenter:[530,270],eyeRCenter:[470,270],head9Axis:{}};
function overlay(id,src='face.png'){
  const axis={minOpacity:0,maxOpacity:1,fadeInStart:-8,fadeInEnd:-4,fadeOutStart:4,fadeOutEnd:8};
  const layer=id.endsWith('_temple')||id.startsWith('face_')&&!id.endsWith('_nose_tip');
  return {role:id.startsWith('face_')?'face_extra':'eye_lashes_upper',
    meta:{id,src,visible:true,opacity:layer?.8:1,angleOpacity:layer?{x:axis,y:axis}:null},
    liveOpacity:.25,basePositions:new Float32Array([1,2,3,4]),
    deformedPositions:new Float32Array(4),needsDeform:true,bufferDirty:false};
}
test('a face overlay needs its own source in this draw and retains independent angle fades',()=>{
  const src=overlay('face_blend_nose_tip'),p=overlay('face_blend_mouth_closed');
  const copies=overlayCopies([src,p]),r={fTurnOn:true,fAngleXDeg:6,fAngleYDeg:0};
  copies.begin();
  assert.equal(copies.reuse(p,r),false);
  assert.equal(copies.reuse(src,r),false);
  src.deformedPositions[1]=12;
  assert.equal(copies.reuse(p,r),true);
  assert.equal(p.liveOpacity,.4);
  assert.equal(p.needsDeform,false);
  assert.equal(p.bufferDirty,true);
  assert.notEqual(p.deformedPositions,src.deformedPositions);
  assert.equal(p.deformedPositions[1],12);
  copies.begin();
  assert.equal(copies.reuse(p,r),false);
  src.deformedPositions[1]=16;
  copies.reuse(src,r);
  copies.reuse(p,{...r,fAngleYDeg:9});
  assert.equal(p.liveOpacity,0);
  copies.reuse(p,{...r,fTurnOn:false});
  assert.equal(p.liveOpacity,.8);
  assert.equal(p.deformedPositions[1],16);
});
test('left and right lashes inherit only their own blink, unsupported layers use the player',()=>{
  const left=overlay('eye_L_lashes_upper'),right=overlay('eye_R_lashes_upper');
  const temple=overlay('eye_L_lashes_upper_temple'),other=overlay('eye_R_lashes_upper_temple');
  const excluded=[overlay(temple.meta.id,'other.png'),...Array.from({length:6},()=>overlay(temple.meta.id))];
  excluded[1].glued=true;
  excluded[2].basePositions[0]=42;
  excluded[3].vertexBlends=[1];
  excluded[4].meta.angleOpacity.x.minOpacity=.25;
  excluded[5].meta.drape=true;
  excluded[6].meta.visible=false;
  const copies=overlayCopies([left,right,temple,other,...excluded]);
  copies.begin();
  right.liveOpacity=0;
  copies.reuse(right,{});
  assert.equal(copies.reuse(temple,{}),false);
  copies.reuse(left,{});
  assert.equal(copies.reuse(temple,{}),true);
  assert.equal(copies.reuse(other,{}),true);
  assert.equal(temple.liveOpacity,.2);
  assert.equal(other.liveOpacity,0);
  for(const p of excluded)assert.equal(copies.reuse(p,{}),false);
});
test('full uses two samples per screen axis at desktop size; lite keeps its old budget',()=>{
  const frame={left:0,top:0,right:2194,bottom:1180};
  for(const [scale,wide,full,lite] of [[.85,true,792,424],[1,true,932,496],[2,false,1456,640]]){
    const {girl}=locate({...locationSettings(),scale,trim:3},frame,wide).geometry;
    assert.equal(resolution('full',girl.width,1.75),full);
    assert.equal(resolution('lite',girl.width,1.75),lite);
  }
  assert.equal(resolution('full',500,3),1536);
  assert.equal(resolution('full',110,1),448);
});
test('Astra bounds limit redundant texture density using the largest visible sibling',()=>{
  const parts=[{src:'face',bounds:{w:204,h:265}},{src:'face',bounds:{w:130,h:160}},
    {src:'face',visible:false,bounds:{w:1600,h:1000}},
    {src:'hair',bounds:{w:640,h:1100}},{src:'neck',bounds:{w:86,h:95}}];
  const caps=astraTextureLimits(parts);
  assert.equal(caps.get('face'),530);
  assert.equal(caps.get('neck'),256);
  assert.equal(caps.get('hair'),1536);
  assert.deepEqual(caps,astraTextureLimits(parts.reverse()));
});
test('blink closes from above, preserving the lower contour and smile transition',()=>{
  for(const [axis,rim] of [[16,30],[24,32],[14,12]]){
    assert.equal(blinkLine(axis,NaN,0),axis);
    assert.equal(blinkLine(axis,rim,1),axis);
    let prev=0;
    for(let i=0;i<=100;i++){
      const line=blinkLine(axis,rim,i/100);
      const fraction=(line-rim)/(axis-rim);
      if(i<=50)assert(Math.abs(fraction)<.05);
      assert(fraction>=prev-1e-9&&fraction-prev<.05);
      prev=fraction;
    }
  }
});
test('a wink narrows around the iris while a normal blink meets the lower rim',()=>{
  for(const [axis,rim] of [[16,30],[24,32],[14,12]]){
    const edge=blinkLine(axis,rim,.16,true);
    assert((edge-rim)/(axis-rim)>.5&&(edge-rim)/(axis-rim)<.75);
    assert.equal(blinkLine(axis,NaN,.16,true),axis);
    assert.equal(blinkLine(axis,rim,1,true),axis);
    assert.equal(blinkLine(axis,rim,.16,false),blinkLine(axis,rim,.16));
  }
});

test('only the closing side of a wink relaxes, with no solver feedback',()=>{
  for(const gesture of ['winkLeft','winkRight']){
    const p=animate({gesture,age:200},{astra:true}).pose;
    const original={...p};
    const shut=gesture==='winkLeft'?'R':'L',other=shut==='R'?'L':'R';
    const result=winkLids(p);
    assert(result['ParamEye'+shut+'Smile']<.2);
    assert.equal(result['ParamEye'+other+'Smile'],p['ParamEye'+other+'Smile']);
    assert.deepEqual(p,original);
    assert.equal(result.ParamMouthForm,p.ParamMouthForm);
    assert.equal(result['ParamEye'+shut+'Open'],0);
  }
  for(const open of [1.15,1,.75,.5,.1,0]){
    const p={ParamEyeLOpen:open,ParamEyeROpen:open,ParamEyeLSmile:1,ParamEyeRSmile:1};
    assert.equal(winkLids(p),p);
  }
});
test('an automatic blink cannot erase a wink or peek on either side',()=>{
  for(const [open,shut] of [[1,0],[.75,.09],[.96,.04],[.09,.75],[0,1]]){
    const intent=Object.freeze({ParamEyeLOpen:open,ParamEyeROpen:shut});
    for(const multiplier of [0,.03,.5,1]){
      const solved=Object.freeze({ParamEyeLOpen:open*multiplier,ParamEyeROpen:shut*multiplier,
        ParamMouthForm:.8,ParamAngleY:-4});
      const out=winkLids(solved,intent);
      assert.equal(out.ParamEyeLOpen,open);
      assert.equal(out.ParamEyeROpen,shut);
      assert.equal(out.ParamMouthForm,.8);
      assert.equal(out.ParamAngleY,-4);
    }
  }
});
test('ordinary automatic blinks survive and the transition to a wink stays continuous',()=>{
  const blink=Object.freeze({ParamEyeLOpen:0,ParamEyeROpen:0});
  for(const open of [0,.5,1,1.12])
    assert.equal(winkLids(blink,{ParamEyeLOpen:open,ParamEyeROpen:open}),blink);
  assert.equal(winkLids(blink,{}),blink);
  let prev=0;
  for(let i=0;i<=100;i++){
    const out=winkLids(blink,{ParamEyeLOpen:1,ParamEyeROpen:1-i/100});
    assert(out.ParamEyeLOpen>=prev&&out.ParamEyeLOpen-prev<.05);
    prev=out.ParamEyeLOpen;
  }
  assert.equal(prev,1);
});
test('small opening differences do not switch a smile to a wink in one step',()=>{
  let prev=1;
  for(let i=0;i<=100;i++){
    const p={ParamEyeLOpen:1,ParamEyeROpen:1-i/100,ParamEyeRSmile:1};
    const v=winkLids(p).ParamEyeRSmile;
    assert(v<=prev+1e-9&&prev-v<.03);prev=v;
  }
});
test('a different model changes the hit zones without editing the event source',()=>{
  const a=profileFor(rig,1);
  const b=profileFor({...rig,eyeLCenter:[530,560],eyeRCenter:[470,560]},1);
  assert.equal(region(a,.5,.27),'cheek');assert.equal(region(b,.5,.27),'pat');
  assert.equal(region(b,.5,.56),'cheek');assert.equal(region(a,.5,.56),'wave');
  const c=profileFor(rig,2.25);assert.equal(region(c,.5,.37),'cheek');
  assert.equal(region(c,.5,.15),'pat');assert.equal(region(c,.85,.5),'wave');
});
test('semantic events, touch and volume affect independent parts of one pose',()=>{
  const {actions}=profileFor(rig,2.25);
  const think=animate({state:'thinking',elapsed:900},actions);
  const done=animate({state:'done',elapsed:1000},actions);
  assert(think.y<0&&done.y>0&&think.pose.ParamMouthForm<done.pose.ParamMouthForm);
  assert(animate({gesture:'pat',age:400},actions).pose.ParamEyeROpen<.1);
  assert(!Object.hasOwn(animate({gesture:'cheek',age:400},actions).pose,'ParamEyeROpen'));
  assert.equal(animate({gesture:'wave',age:400},actions).pose.ParamEyeStarry,1);
  assert(animate({pulse:.4,elapsed:500},actions).pose.ParamBodyAngleY>0);
  assert.deepEqual(animate({gesture:'wave',age:1600},actions).pose,{});
});
test('the visual left eye is the model right eye, with a neutral bridge and distinct cheek hit zones',()=>{
  const profile=profileFor(rig,2.25,true);
  for(const u of [-.5,0,.5]){
    const action=region(profile,profile.eyeU+u*profile.width,profile.eyeV);
    const p=animate({gesture:action,age:330},profile.actions).pose;
    if(u<0)assert(p.ParamEyeROpen===0&&p.ParamEyeLOpen===1);
    if(u>0)assert(p.ParamEyeLOpen===0&&p.ParamEyeROpen===1);
    if(!u)assert(action==='cheek'&&p.ParamEyeROpen===undefined);
  }
});
test('cursor limits vertical warp, eyes lead shoulders and sparkle decays',()=>{
  const focus=createAttention(()=>.5),profile=profileFor(rig,2.25,true);
  function tick(now,starAge=Infinity){
    const p=animate({x:1,y:1},profile.actions);
    return focus(p,{now,dt:.025,state:'idle',age:0,direction:-1,starAge});
  }
  const first=tick(0);
  assert.equal(first.y,5.5/18);assert.equal(first.x,0);
  assert(first.pose.ParamEyeBallX>.2&&Math.abs(first.pose.ParamAngleZ)<.2);
  for(let i=0;i<55;i++)tick(i*25);
  assert(tick(1400).pose.ParamAngleZ>3);
  assert.equal(tick(2000,500).pose.ParamEyeStarry,1);
  assert.equal(tick(3800,2300).pose.ParamEyeStarry,undefined);
  for(let i=0;i<150;i++)tick(4000+i*25);
  assert(tick(7900).pose.ParamEyeBallX<.25);
});
test('portrait gaze uses the neutral eyes and reaches both ends from a bottom-docked window',()=>{
  const box={x:35,y:600,width:200,height:194};
  for(const wide of [true,false]){
    const line=wide?.31:.37;
    const at=(u,h)=>pointAt(box.x+u*box.width,box.y+h*box.width,box,{wide});
    const e=at(.5,line),up=at(.5,0),down=at(.5,.95);
    assert.equal(e.x,0);assert(Math.abs(e.y)<.001);
    assert(up.y>.65&&down.y<-.84);
    assert(at(.03,line).x<-.58&&at(.97,line).x>.58);
    assert(!at(.5,1).inside);
    for(const v of [0,.15,.8,1]){
      const a=at(.32,v),b=pointAt(99,600+200*v,box);
      assert.deepEqual([a.u,a.v,a.inside],[b.u,b.v,b.inside]);
    }
  }
});
test('Astra follow strength controls pitch and shoulders only, including at desktop extremes',()=>{
  const {actions}=profileFor(rig,2.25,true);
  for(const strength of [0,.5,1,1.2])for(const sign of [-1,1]){
    const focus=createAttention();
    let action;
    for(let i=0;i<100;i++)action=focus(animate({x:sign,y:sign},actions),
      {state:'idle',dt:1/60,now:i*1000/60,strength,scripted:true});
    assert.equal(action.x,0);
    assert(Math.abs(action.y*18-(sign>0?5.5:-8.5)*strength)<1e-5);
    assert(action.y*18<8.2);
    assert(Math.abs(action.pose.ParamBodyAngleZ-sign*strength*2.8)<.01);
    assert(Math.abs(action.pose.ParamEyeBallY)>.6);
    const done=animate({state:'done',elapsed:500},actions),pitch=done.y;
    focus(done,{state:'done',dt:.05,now:1800,strength});
    assert.equal(done.y,pitch);
  }
});
test('slow head strokes require two turns and do not fire during drags',()=>{
  for(const blocked of [true,false]){
    const stroke=createStroke();let count=0;
    for(let i=0;i<=72;i++){
      if(stroke.sample(.5+.16*Math.cos(i*.145),.21,20*i,!blocked))count++;
    }
    assert.equal(count,blocked?0:1);
  }
});
test('transparent holes follow a changing silhouette and out-of-window gaze remains bounded',()=>{
  const mask=Uint8Array.from([255,0,0,255]);
  assert(opaque(mask,.2,.3));assert(!opaque(mask,.8,.3));
  mask[0]=0;assert(!opaque(mask,.2,.3));assert(!opaque(mask,1,1));
  const gaze=pointAt(-3000,6000,{x:300,y:125,width:110,height:110});
  assert(!gaze.inside);assert.equal(gaze.x,-1);assert.equal(gaze.y,-1);
  assert(resolution('lite',208,1.75)>=364);assert(resolution('full',208,1.75)>400);
});
test('resizing and crossing the host midpoint leave the character under the pointer',()=>{
  const frame={left:45,top:42,right:1380,bottom:870};
  for(const scale of [.6,1,1.5]){
    const s=locationSettings({scale,bubbleScale:scale,side:'left',anchor:'free',left:-8,bottom:-9,other:'ignored'});
    assert(!('other'in s));
    const p=locate(s,frame);
    const moved=drag(s,frame,p.bounds,810,-55);
    assert.equal(moved.side,'right');
    const next=locate(moved,frame);
    assert(Math.abs((next.bounds.x+next.geometry.girl.x)-(p.bounds.x+p.geometry.girl.x)-810)<1.1);
    assert(Math.abs(next.bounds.y-p.bounds.y+55)<1.1);
    assert.equal(locate(moved,{...frame,bottom:frame.bottom+12}).bounds.y,next.bounds.y+12);
  }
});
// A secondary 1366 x 768 screen, with neither origin at zero.
const wideFrame={left:-1600,top:-90,right:-234,bottom:678};
const wideScales=[.5,.6,.8,.85,.9,1,1.2,1.5,2];
function wideBox(s){
  const {bounds,geometry:{girl:g}}=locate(s,wideFrame,true);
  const x=bounds.x+g.x,y=bounds.y+g.y;
  return {bounds,g,x,y,cx:x+g.width/2,cy:y+g.height/2};
}
test('full wing tips fit inside the native window and the work area at every edge',()=>{
  const f=wideFrame,eps=1e-6;
  for(const scale of wideScales)for(const bubbleScale of [1,scale])for(const side of ['left','right']){
    const s=locationSettings({scale,bubbleScale,side,anchor:side});
    const start=wideBox(s);
    for(const dx of [-4000,4000])for(const dy of [-4000,4000]){
      const next=drag(s,f,start.bounds,dx,dy,true);
      const {bounds,g,x,y}=wideBox(next);
      const label=JSON.stringify({scale,bubbleScale,side,dx,dy,x,y});
      assert.equal(next.anchor,dx<0?'left':'right',label);
      assert.equal(next.side,next.anchor,label);
      assert(Math.abs(g.width-208*scale*1.28)<eps&&g.height===g.width,label);
      assert(g.x>=0&&g.y>=0&&g.x+g.width<=bounds.width&&g.y+g.height<=bounds.height,label);
      assert(x>=f.left-eps&&x+g.width<=f.right+eps,label);
      assert(y>=f.top-eps&&y+g.height<=f.bottom+eps,label);
      assert(Math.abs(dy<0?y-f.top:f.bottom-y-g.height)<=1+eps,label);
    }
  }
});
test('full wing tips follow the pointer across both sides and snap only near the edge',()=>{
  const f=wideFrame,middle=(f.left+f.right)/2;
  for(const scale of wideScales){
    let s=locationSettings({scale,bubbleScale:1});
    for(const side of ['right','left']){
      const p=wideBox(s),cx=middle+(side==='right'?96:-96),cy=(f.top+f.bottom)/2;
      s=drag(s,f,p.bounds,cx-p.cx,cy-p.cy,true);
      assert.equal(s.side,side);assert.equal(s.anchor,'free');
      const q=wideBox(s);
      assert(Math.abs(q.cx-cx)<=1.1&&Math.abs(q.cy-cy)<=1.1);
      for(const gap of [12,24]){
        const inset=14*scale+q.g.width/2;
        const target=side==='left'?f.left+inset+gap:f.right-inset-gap;
        const moved=drag(s,f,q.bounds,target-q.cx,0,true);
        assert.equal(moved.anchor,gap<18?side:'free');
        const expected=gap<18?(side==='left'?f.left+inset:f.right-inset):target;
        assert(Math.abs(wideBox(moved).cx-expected)<=1.1);
      }
    }
  }
});
test('full wing tips preserve displayed eye spacing and hit each eye on an off-centre portrait',()=>{
  const portrait={canvasWidth:1680,canvasHeight:2304,eyeLCenter:[908,553],eyeRCenter:[808,559],head9Axis:{}};
  const wide=profileFor(portrait,2.25/1.28,true,true);
  const normal=profileFor(portrait,2.25,true);
  assert.equal(wide.view.zoom,2.25/1.28);
  assert(Math.abs(wide.eyeU-.5)<1e-6&&Math.abs(wide.eyeV-.31)<1e-6);
  for(const scale of wideScales){
    const s=locationSettings({scale,side:'right',anchor:'right'});
    const {x,y,g}=wideBox(s);
    const px=208*scale*2.25/portrait.canvasHeight;
    assert(Math.abs(wide.width*g.width-normal.width*locate(s,wideFrame).geometry.girl.width)<1e-6);
    for(const [dx,dy,expected] of [[-50,3,'winkLeft'],[0,0,'cheek'],[50,-3,'winkRight']]){
      const hit=pointAt(x+g.width/2+dx*px,y+.31*g.height+dy*px,{...g,x,y});
      assert(hit.inside);
      assert.equal(region(wide,hit.u,hit.v),expected);
    }
  }
});
test('pitch culling is conservative around masks, opacity blends and dependent meshes',()=>{
  const part=(extra={})=>({meta:{id:'face_rim',angleOpacity:{y:{minOpacity:0,fadeInStart:7,fadeInEnd:9}}},...extra});
  const a=part();
  assert.equal(hiddenUntilPitch([a]).get(a),7);
  assert.equal(hiddenUntilPitch([a,{meta:{clipBy:'face_rim'}}]).size,0);
  assert.equal(hiddenUntilPitch([a,{meta:{grip:{}}}]).size,0);
  for(const prop of ['glued','blendOpacity'])assert.equal(hiddenUntilPitch([part({[prop]:true})]).size,0);
  for(const change of [{minOpacity:.01},{fadeInEnd:6},{fadeInStart:null}]){
    const b=part();Object.assign(b.meta.angleOpacity.y,change);
    assert.equal(hiddenUntilPitch([b]).size,0);
  }
  const b=part();b.meta.id='face_base';
  assert.equal(hiddenUntilPitch([b]).size,0);
});
test('transparent details are skipped only at exact zero on the current side and frame',()=>{
  const part=(id,role,sideSign=1)=>({meta:{id,visible:true},role,sideSign});
  const left=part('eye_L_closed','eye_closed'),right=part('eye_R_closed','eye_closed',-1);
  const iris=part('eye_L_iris','eye_iris'),star=part('eye_R_starry','eye_starry',-1);
  const teeth=part('mouth_teeth','mouth_teeth'),lip=part('mouth_lip_open','mouth_cavity');
  const pout=part('mouth_pout','mouth_pout');
  const gates=hiddenDetails([left,right,iris,star,teeth,lip,pout]);
  const r={fClosedFactorL:0,fClosedFactorR:.01,fSmileClosedL:.01,fSmileClosedR:0,lidEdges:()=>({})};
  assert.ok(gates.get(left)(r));assert.ok(!gates.get(right)(r));
  r.fLashBend=true;
  assert.ok(!gates.get(left)(r));assert.ok(gates.get(right)(r));
  r.lidEdges=()=>null;
  assert.ok(gates.get(left)(r));assert.ok(!gates.get(right)(r));
  assert.ok(gates.get(iris)(r,0));assert.ok(!gates.get(iris)(r,.001));
  for(const [layer,key] of [[star,'fStarry'],[pout,'fPoutAlpha'],[teeth,'fOpenAlpha'],[lip,'fOpenAlpha']]){
    const gate=gates.get(layer);
    assert.ok(gate({[key]:0}));assert.ok(!gate({[key]:.00001}));assert.ok(!gate({}));
  }
});
test('details keep deforming for dependencies, unknown meshes and eye hit anchors',()=>{
  const part={role:'eye_closed',meta:{id:'eye_L_closed',visible:true}};
  for(const field of ['glued','blendOpacity','jawReference','drapeWeights','cavityTongue'])
    assert.equal(hiddenDetails([{...part,[field]:true}]).size,0);
  for(const meta of [{clipBy:part.meta.id},{grip:{}}])assert.equal(hiddenDetails([part,{meta}]).size,0);
  for(const change of [{drape:{}},{visible:false},{id:'eye_L_closed_alt'}])
    assert.equal(hiddenDetails([{...part,meta:{...part.meta,...change}}]).size,0);
  for(const role of ['eye_sclera','eye_lashes_lower','eye_mystery','mouth_cavity'])
    assert.equal(hiddenDetails([{role,meta:{id:role.replace('eye_','eye_L_'),visible:true}}]).size,0);
});
test('only historical defaults migrate, keeping the original free placement',()=>{
  const previous={scale:.6,bubbleScale:.6,left:312,bottom:-8,side:'left',anchor:'free'};
  const fresh=initialSettings({},()=>locationSettings(previous));
  assert.equal(fresh.scale,.8);assert.equal(fresh.bubbleScale,.6);assert.equal(fresh.bubbleFit,'balanced');
  assert.equal(initialSettings(previous).scale,.8);
  const prior={...previous,scale:1.2,sizeVersion:2};
  assert.equal(initialSettings(prior).scale,.8);
  assert.equal(initialSettings(prior).bubbleScale,.6);
  assert.equal(initialSettings({...prior,scale:.8}).scale,.8);
  assert.equal(initialSettings({...prior,sizeVersion:3}).scale,1.2);
  assert.equal(initialSettings({...previous,sizeVersion:2}).scale,.6);
  assert.equal(initialSettings({...previous,scale:1.5}).scale,1.5);
  const v3={...previous,scale:.9,bubbleScale:.9,sizeVersion:3};
  for(const side of ['left','right'])for(const left of [312,312.55]){
    const previousPosition={...v3,side,left,right:0};
    const migrated=initialSettings(previousPosition);
    assert.equal(migrated.scale,.8);assert.equal(migrated.bubbleScale,.6);
    assert.equal(migrated.anchor,v3.anchor);assert.equal(migrated.side,side);
    const before=wideBox(previousPosition),after=wideBox(migrated);
    assert(Math.abs(after.cx-before.cx)<1);
    assert(Math.abs(after.y+after.g.height-before.y-before.g.height)<1);
  }
  assert.equal(initialSettings({...v3,sizeVersion:4}).scale,.9);
  assert.equal(initialSettings({...v3,scale:1.05}).scale,1.05);
  const back=resized(fresh,.6);
  for(const key of ['left','bottom'])assert(Math.abs(back[key]-previous[key])<.0001);
  for(const mode of Object.values(budgets))assert(mode.minimum>0&&mode.maximum>=mode.minimum&&!('saver' in mode));
});
test('explicit bubble fits survive migration and replace the legacy link flag',()=>{
  const v3={scale:.9,bubbleScale:.8,sizeVersion:3};
  for(const [settings,fit,bubbleScale] of [
    [{linkBubble:false},'manual',.8],
    [{linkBubble:true},'equal',.9],
    [{bubbleFit:'manual'},'manual',.8],
    [{bubbleFit:'balanced',linkBubble:true},'balanced',.7],
    [{bubbleFit:'equal',linkBubble:false},'equal',.9]
  ]){
    const migrated=initialSettings({...v3,...settings});
    assert.equal(migrated.scale,.9);assert.equal(migrated.bubbleFit,fit);
    assert.equal(migrated.bubbleScale,bubbleScale);
    assert(!Object.hasOwn(migrated,'linkBubble'));
    assert.deepEqual(initialSettings({...migrated,sizeVersion:4}),migrated);
  }
});
test('Astra blended pose keeps pitch clear of 8.2 degrees even with a music or completion accent',()=>{
  const {actions}=profileFor(rig,2.25,true);
  let last=-Infinity;
  for(let j=0;j<=100;j++){
    const y=j/100;
    const p=animate({x:1,y},actions);
    assert(p.y>=last&&p.y*18<8.2);last=p.y;assert.equal(p.gaze,y);
  }
  const peak=animate({x:-1,y:1,pulse:1,state:'done',elapsed:640},actions);
  assert(peak.y*18<8.2&&peak.gaze>.9&&peak.pose.ParamMouthForm>.7);
  assert.equal(animate({y:1},profileFor(rig,1).actions).y,1);
});
test('one deformer per part, combining the old group and part grids at rest positions',()=>{
  const ctrl=x=>({dx:Array(16).fill(x),dy:Array(16).fill(0)});
  const bounds={x:0,y:0,w:80,h:80};
  const source={parts:['skin','eyes'].map(id=>({id,bounds,group:'face',meshCols:52,meshRows:52})),
    head9Axis:{parts:{skin:{up:ctrl(2)},eyes:{up:ctrl(4)}},groups:{face:{bounds,exclude:['eyes'],up:ctrl(3)}}}};
  const model=adaptRig(source),[skin,eyes]=model.head9Axis.deformers;
  assert(skin.up.dx.every(x=>Math.abs(x-5)<1e-5));
  assert(eyes.up.dx.every(x=>Math.abs(x-4)<1e-5));
  assert.equal(adaptRig(model),model);
  assert.equal(source.head9Axis.parts.skin.up.dx[0],2);
  assert(desktopMesh(source,'lite').parts[0].meshCols<52);
  assert.equal(source.parts[0].meshCols,52);
  assert.throws(()=>adaptRig({...source,head9Axis:{parts:{skin:{up:{dx:[0]}}}}}));
});
test('upstream bubble advances through quota and local quote then times out',()=>{
  let now=0;
  const scene=new Scene({settings:{bubbleTapAdvance:true},quote:()=> 'hello',now:()=>now});
  scene.characterClick();assert.equal(scene.mode,'quota');now=3200;scene.tick();assert.equal(scene.resetTimeMode,'fixed');
  scene.bubbleClick();assert.equal(scene.text,'hello');scene.bubbleClick();assert(scene.collapsed);
  scene.characterClick();now+=6600;scene.tick();assert(scene.collapsed);
});

test('native hit region exists before hover, tracks the moving canvas and excludes the empty corners',()=>{
  const alpha=new Uint8Array(104*104);
  for(let y=12;y<96;y++)alpha.fill(255,y*104+35,y*104+67);
  const g={x:80.9,y:100.4,width:213.2,height:206.7};
  const contains=(r,x,y)=>r.some(b=>x>=b.x&&x<b.x+b.width&&y>=b.y&&y<b.y+b.height);
  const a=hitShape(alpha,g,302);
  assert.equal(a.length,1);
  assert(contains(a,181,190)&&!contains(a,91,181)&&!contains(a,70,240));
  const outline=new Uint8Array(131*86);outline.fill(1,131*30+10,131*30+29);
  const card={outline,flip:true,width:131,height:86,x:50,y:6,dots:[{cx:120,cy:113,rx:5,ry:4}]};
  const b=hitShape(alpha,{...g,y:230},302,card);
  assert(!contains(b,181,190)&&contains(b,181,287)&&!contains(b,181,303));
  assert(contains(b,166,36)&&!contains(b,65,36)&&contains(b,120,113));
  assert.deepEqual(hitShape(null,g,302,null),[]);
});

test('joining padded runs preserves real gaps, cropped edges and mirrored coverage at fractional DPI',()=>{
  const spans=[[2,5],[7,9],[12,15],[27,31]];
  const pixels=(rects,scale)=>{
    const bitmap=new Uint8Array(640*240);
    for(const {x,y,width,height} of rects){
      for(let j=Math.floor(y*scale);j<Math.ceil((y+height)*scale);j++){
        bitmap.fill(1,j*640+Math.floor(x*scale),j*640+Math.ceil((x+width)*scale));
      }
    }
    return bitmap;
  };
  for(const flip of [null,false,true]){
    const girl=flip===null,cols=girl?104:131;
    const bounds={x:12.6,y:83.47,width:girl?212.99:157.2,height:girl?206.6:103.2};
    const shape=runs=>{
      const alpha=new Uint8Array(cols*(girl?104:86));
      for(let j=4;j<=8;j++)for(const [a,b] of runs)alpha.fill(1,j*cols+a,j*cols+b);
      return girl?hitShape(alpha,bounds,95):hitShape(null,null,95,{...bounds,outline:alpha,flip});
    };
    const separate=spans.flatMap(span=>shape([span])),joined=shape(spans);
    assert.equal(separate.length,4);
    assert.equal(joined.length,2);
    if(girl)assert(joined.every(r=>r.y+r.height===95));
    for(const dpi of [1,1.25,1.5,1.75,2])assert.deepEqual(pixels(joined,dpi),pixels(separate,dpi));
  }
});
