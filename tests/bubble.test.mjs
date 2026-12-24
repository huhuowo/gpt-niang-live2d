import {test} from 'node:test';
import assert from 'node:assert/strict';
import {bubbleHit} from '../src/bubble-layout.mjs';
import {defaultSize,defaultBubbleSize,drag,initialSettings,linkedScale,locate,locationSettings,resized,sizePreference} from '../src/position.mjs';
import {quoteBook} from '../src/quotes.mjs';
import {expression,moods} from '../src/expressions.mjs';

test('quota and quote stay in the visible window after cropping, scaling and edge docking',()=>{
  const frame={left:-1670,right:-200,top:-65,bottom:776};
  for(const side of ['left','right'])for(const wide of [true,false])
  for(const scale of [.5,.6,.85,.9,1,1.2,1.6,2])for(const trim of [0,3,4,6,30,46,50])
  for(const bubbleScale of [.6,.65,.9,1,1.3,2])for(const bottom of [-999,0,999]){
    const s={...locationSettings({scale,bubbleScale,anchor:side,side,bottom}),trim,bubbleFit:'manual'};
    assert.equal(resized(s,scale*.75).bubbleScale,bubbleScale);
    const {bounds,geometry:{bubble:b}}=locate(s,frame,wide);
    const left=bounds.x+b.x,top=bounds.y+b.y;
    assert(b.scale>0&&b.x>=0&&b.y>=0);
    assert(left>=frame.left&&top>=frame.top);
    assert(left+262*b.scale<=frame.right+1e-6&&top+172*b.scale<=frame.bottom+1e-6);
    assert(b.x+262*b.scale<=bounds.width+1e-6&&b.y+172*b.scale<=bounds.height+1e-6);
  }
});
test('balanced sizing derives each step from the current character rather than the previous bubble',()=>{
  const fresh=initialSettings({});
  assert.equal(defaultSize,.85);assert.equal(defaultBubbleSize,.65);
  assert.equal(fresh.scale,.85);assert.equal(fresh.bubbleScale,.65);assert.equal(fresh.bubbleFit,'balanced');
  assert.equal(linkedScale(.85),.65);assert.equal(linkedScale(1.2,'balanced'),.9);
  assert.equal(linkedScale(.5),.5);assert.equal(linkedScale(2),1.55);
  assert.equal(linkedScale(.85,'equal'),.85);assert.equal(linkedScale(.85,'manual'),undefined);
  let s=locationSettings();
  for(const direction of [1,-1])for(let i=10;i<=40;i++){
    const scale=(direction===1?i:50-i)/20;
    s=sizePreference(s,'scale',scale);
    assert.equal(s.bubbleFit,'balanced');assert.equal(s.scale,scale);
    assert.equal(s.bubbleScale,Math.max(.5,Math.round(scale*20*13/17)/20));
  }
  assert.equal(sizePreference(fresh,'scale',.84).scale,.85);
  assert.equal(sizePreference(fresh,'bubbleScale',.77).bubbleScale,.75);
  assert.equal(sizePreference(fresh,'bubbleScale',2.4).bubbleScale,2);
  assert.equal(sizePreference(fresh,'scale',.23).scale,.5);
});
test('a manual slider edit survives resizing and can switch back to either linked mode',()=>{
  const fresh=initialSettings({});
  const manual=sizePreference(sizePreference(fresh,'scale',1.2),'bubbleScale',.8);
  assert.equal(manual.bubbleFit,'manual');assert.equal(manual.scale,1.2);
  const saved=initialSettings({...manual,sizeVersion:4});
  const changed=sizePreference(saved,'scale',.9);
  assert.equal(changed.scale,.9);assert.equal(changed.bubbleScale,.8);
  const linked=sizePreference(changed,'bubbleFit','equal');
  assert.equal(linked.bubbleFit,'equal');assert.equal(linked.bubbleScale,.9);
  assert.equal(sizePreference(linked,'scale',1.4).bubbleScale,1.4);
  const unlinked=sizePreference(linked,'bubbleFit','manual');
  assert.equal(sizePreference(unlinked,'scale',.6).bubbleScale,.9);
  const balanced=sizePreference(unlinked,'bubbleFit','balanced');
  assert.equal(balanced.bubbleScale,.7);
  assert.equal(sizePreference(balanced,'scale',.85).bubbleScale,.65);
  assert.throws(()=>sizePreference(balanced,'bubbleFit','invalid'));
});
test('balanced and equal wing views reserve space above the head without changing the desktop anchor',()=>{
  const frame={left:24,top:45,right:1464,bottom:945};
  for(const side of ['left','right'])for(const trim of [0,3,4,6])for(const [scale,bubbleFit] of [[.85,'balanced'],[.9,'equal']]){
    const s={...initialSettings({scale,bubbleFit}),side,anchor:side,trim};
    const {bounds,geometry:{girl:g,bubble:b}}=locate(s,frame,true);
    const above=g.y+.06*g.width-178*s.bubbleScale;
    assert(above>=0);assert(!b.below);assert.equal(b.scale,s.bubbleScale);
    assert(Math.abs(b.y-above)<1e-6);
    assert(bounds.height>Math.round(378*scale));
    const x=bounds.x+g.x,y=bounds.y+g.y;
    const edge=side==='left'?x-frame.left:frame.right-x-g.width;
    assert(Math.abs(edge-14*scale)<1);
    assert(Math.abs(frame.bottom-y-g.height-14*scale)<1);
  }
});
test('independent bubble previews and side changes preserve the character under the pointer',()=>{
  const f={left:-1680,top:-30,right:0,bottom:1020};
  for(const wide of [true,false])for(const side of ['left','right'])for(const anchor of [side,'free']){
    const s={...initialSettings({scale:.85,side,anchor,bottom:69,left:side==='left'?164:1140}),trim:3};
    const pos=settings=>{
      const {bounds,geometry:{girl:g,bubble:b}}=locate(settings,f,wide);
      return {bounds,b,x:bounds.x+g.x,y:bounds.y+g.y};
    };
    const start=pos(s);
    for(const scale of [.5,.8,.9,1.3,2]){
      const next=sizePreference(s,'bubbleScale',scale),p=pos(next);
      assert.equal(p.b.scale,scale);
      assert(Math.abs(start.x-p.x)<1e-6&&Math.abs(start.y-p.y)<1e-6);
      const dx=side==='left'?915:-915,dy=-76;
      const moved=drag(next,f,p.bounds,dx,dy,wide),q=pos(moved);
      assert.notEqual(moved.side,side);
      assert(Math.abs(q.x-p.x-dx)<=1.1&&Math.abs(q.y-p.y-dy)<=1.1);
    }
  }
});
test('transparent bubble corners pass through and outline follows mirroring',()=>{
  const box={x:20,y:30,width:262,height:172,outline:new Uint8Array(131*86)};
  box.outline[12+131*24]=1;
  assert(!bubbleHit(null,45,79));assert(!bubbleHit(box,21,31));
  assert(bubbleHit(box,45,79));box.flip=true;
  assert(!bubbleHit(box,45,79));assert(bubbleHit(box,257,79));
  assert(!bubbleHit(box,282,79));
});
test('weighted quote book avoids repeats, drops invalid tags and never labels unknown lines by index',()=>{
  const book=quoteBook([[{text:'A',weight:1,emotion:'warm'},{text:'B',weight:9,emotion:'unknown'}]],()=>.2);
  assert.equal(book.next(),'B');assert.equal(book.next(),'A');
  assert.equal(book.mood('A'),'warm');assert.equal(book.mood('B'),undefined);
  assert.equal(quoteBook([[{text:'Other'}]]).tagged,0);
  assert(quoteBook([]).size>0);
});
test('each expression finishes and keeps gaze separate from head deformation',()=>{
  for(const mood of moods){
    const a={gaze:0,gazeX:0,x:0,y:0,pose:{}};
    expression(a,mood,510);
    assert('ParamMouthForm' in a.pose);
    assert(Object.values(a.pose).every(Number.isFinite));
    assert(!('ParamAngleX' in a.pose||'ParamAngleY' in a.pose));
    assert.equal(a.x,0);assert.equal(a.y,0);
    const done={pose:{}};expression(done,mood,2500);assert.deepEqual(done.pose,{});
  }
});
