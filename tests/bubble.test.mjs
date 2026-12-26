import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {bubbleHit} from '../src/bubble-layout.mjs';
import {createBubble} from '../src/bubble.mjs';
import {createConversation} from '../src/conversation.mjs';
import {defaultSize,defaultBubbleSize,docked,drag,initialSettings,linkedScale,locate,locationSettings,portraitBubble,providePeek,resized,shiftedGirl,sizePreference} from '../src/position.mjs';
import {quoteBook} from '../src/quotes.mjs';
import {expression,moods} from '../src/expressions.mjs';

function bubbleFixture(t){
  const prior={document:globalThis.document,Path2D:globalThis.Path2D};
  t.after(()=>{for(const [k,v] of Object.entries(prior)){
    if(v===undefined)delete globalThis[k];else globalThis[k]=v;
  }});
  const nodes=new Map(),events=[];
  const stats={paints:0,starts:0,cancels:0};
  function node(){
    const parts=new Map();
    return {children:[],style:{},classList:{toggle(){}},getAttribute(){},setAttribute(){},removeAttribute(){},
      getContext:()=>({isPointInPath:()=>true,measureText(){}}),
      querySelector(key){if(!parts.has(key))parts.set(key,node());return parts.get(key);},
      animate(){stats.starts++;return {cancel(){stats.cancels++;}};},
      replaceChildren(){stats.paints++;this.children=[];this.textContent='';},
      append(item){this.children.push(item);},get childElementCount(){return this.children.length;},
      content:{cloneNode:()=>node()}};
  }
  function get(id){if(!nodes.has(id))nodes.set(id,node());return nodes.get(id);}
  globalThis.Path2D=class {};
  globalThis.document={getElementById:get,createElement:node};
  get('card').hidden=true;
  const b=createBubble((kind,value)=>events.push([kind,value?.x]));
  const box={x:5,y:20,scale:.8,flip:false,below:false,dots:[]};
  b.place(box);
  function visibleText(){
    if(get('card').hidden||get('quota').hidden)return '';
    const rows=get('rows');
    const lines=rows.children.flatMap(line=>line.className==='quota-row'
      ?['.row-label','.row-left','.reset'].map(key=>line.querySelector(key)).filter(n=>!n.hidden).map(n=>n.textContent)
      :[line.textContent]);
    return [get('headline').textContent,...lines,rows.textContent].join(' ');
  }
  return {b,events,stats,get,box,visibleText};
}

test('closing releases the cloud with the tails, and an immediate reopen cancels dismissal',t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const {b,get,events}=bubbleFixture(t);
  const data={mode:'quota',header:'quota',rows:[]};
  b.show(data);b.show(null);
  t.mock.timers.tick(190);
  b.show(null);
  t.mock.timers.tick(40);
  assert.equal(get('card').hidden,true);
  assert.deepEqual(events,[['card',5],['card',undefined]]);
  b.show(data);b.show(null);
  t.mock.timers.tick(110);
  b.show(data);
  t.mock.timers.tick(520);
  assert.equal(get('card').hidden,false);
  assert.deepEqual(events.at(-1),['card',5]);
});

test('preparing the first label never opens, animates or reads a quota',t=>{
  const {b,events,stats,get,visibleText}=bubbleFixture(t);
  let requests=0;
  const {scene}=createConversation({publish:data=>b.show(data),readQuota:()=>{requests++;}});
  assert.equal(get('card').hidden,true);
  assert.deepEqual([stats.paints,stats.starts,events.length,requests],[1,0,0,0]);
  assert.equal(visibleText(),'');
  scene.show('quota');
  assert.match(visibleText(),/请稍候/);
  assert.deepEqual([stats.paints,stats.starts,events.length,requests],[1,4,1,0]);
});

test('repeated quota taps reuse the painted rows, but refresh and reopening are visible',async t=>{
  const {b,events,stats,get,box}=bubbleFixture(t);
  const initial=stats.paints;
  const data={mode:'quota',header:'quota',rows:[{visible:true,bar:65,resetText:'1h'}]};
  assert.equal(b.show(data),80);
  for(let revision=1;revision<=24;revision++){
    assert.equal(b.show({...data,revision}),0);
    b.place({...box});
  }
  assert.equal(stats.paints-initial,1);assert.deepEqual(events,[['card',5]]);
  assert.deepEqual([stats.starts,stats.cancels],[4,0]);
  for(const key of ['resetText','bar','tooltip']){
    data.rows[0][key]=key==='bar'?64:'updated';
    b.show(data);
  }
  assert.equal(stats.paints-initial,4);
  b.place({...box,x:9});
  assert.match(get('card').style.transform,/translate\(9px,20px\) scale\(0.8\)/);
  b.show(null);
  await new Promise(resolve=>setTimeout(resolve,530));
  assert.equal(b.show(data),80);
  assert.deepEqual([stats.starts,stats.cancels],[12,8]);
  assert.deepEqual(events,[['card',5],['card',9],['card',undefined],['card',9]]);
});

test('the visible quota text explains first-read failures without placeholder rows or service details',async t=>{
  const {b,visibleText}=bubbleFixture(t);
  for(const [errorCode,message,hint] of [
    ['TIMEOUT',/查询超时/,/↻ 重试/],
    ['NO_WINDOWS',/未提供额度窗口/,/Codex/],
    ['NOT_INSTALLED',/未找到 Codex 桌面版/,/检查安装/],
    ['INVALID_WINDOWS',/数据不完整/,/↻ 重试/],
    ['unknown',/读取失败/,/检查登录/],
  ]){
    const {scene,refresh}=createConversation({
      publish:card=>b.show(card),
      readQuota:()=>({ok:false,errorCode,error:'private debug text'}),
    });
    scene.characterClick();
    await refresh();
    const text=visibleText();
    assert.match(text,message);assert.match(text,hint);
    assert.doesNotMatch(text,/private|5 小时|每周|额度读取异常|%/);
  }
});

test('refresh failures show the observation time instead of countdowns and forget stale values',async t=>{
  const {b,visibleText}=bubbleFixture(t);
  let time=1_800_000_000_000;
  const success=()=>({ok:true,queryOk:true,observedAt:time,
    windows:[{minutes:10080,used:22,remaining:78,resetsAt:time/1000+6*86400}]});
  let result=success();
  const {scene,refresh}=createConversation({publish:card=>b.show(card),now:()=>time,readQuota:()=>result});
  scene.characterClick();
  await refresh();
  assert.match(visibleText(),/78%.*6 天后重置/);
  result={ok:false,errorCode:'TIMEOUT'};
  time+=10_000;
  await refresh(true);
  assert.match(visibleText(),/上次 \d\d:\d\d:\d\d.*78%.*查询超时/);
  assert.doesNotMatch(visibleText(),/重置/);
  time+=48*3600*1000;
  scene.tick();
  scene.characterClick();
  await refresh();
  assert.match(visibleText(),/查询超时/);
  assert.doesNotMatch(visibleText(),/%|重置|上次/);
  result=success();
  await refresh(true);
  assert.match(visibleText(),/剩余额度.*78%.*重置/);
  assert.doesNotMatch(visibleText(),/查询超时/);
});

test('the overlay uses one system arrow for the character, capture, bubble and controls',()=>{
  const css=readFileSync(new URL('../src/style.css',import.meta.url),'utf8');
  assert.match(css,/\*\s*\{[^}]*cursor:\s*default\b/);
  assert.deepEqual([...css.matchAll(/\bcursor:\s*([^;}]+)/g)].map(m=>m[1].trim()),['default']);
  assert.match(css,/#pet\{[^}]*touch-action:none/);
});

test('quota and quote stay in the visible window after cropping, scaling and edge docking',()=>{
  const frame={left:-1670,right:-200,top:-65,bottom:776};
  for(const side of ['left','right'])for(const wide of [true,false])
  for(const scale of [.5,.6,.8,.85,.9,1,1.2,1.6,2])for(const trim of [0,3,4,6,30,46,50])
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
  assert.equal(defaultSize,.8);assert.equal(defaultBubbleSize,.6);
  assert.equal(fresh.scale,.8);assert.equal(fresh.bubbleScale,.6);assert.equal(fresh.bubbleFit,'balanced');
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
test('previously saved and manual sizes survive the new defaults',()=>{
  for(const [scale,bubbleScale,bubbleFit] of [[.85,.65,'balanced'],[.85,.65,'manual'],[1.1,.55,'manual'],[1.2,1.2,'equal']]){
    const saved=initialSettings({sizeVersion:4,scale,bubbleScale,bubbleFit});
    assert.deepEqual([saved.scale,saved.bubbleScale,saved.bubbleFit],[scale,bubbleScale,bubbleFit]);
  }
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
  for(const side of ['left','right'])for(const trim of [0,3,4,6])for(const [scale,bubbleFit] of [[.8,'balanced'],[.85,'balanced'],[.9,'equal']]){
    const s={...initialSettings({scale,bubbleFit}),side,anchor:side,trim};
    const {bounds,geometry:{girl:g,bubble:b}}=locate(s,frame,true);
    const above=g.y+.105*g.width-172*s.bubbleScale;
    assert(above>=0);assert(!b.below);assert.equal(b.scale,s.bubbleScale);
    assert(Math.abs(b.y-above)<1e-6);
    assert(bounds.height>Math.round(378*scale));
    const x=bounds.x+g.x,y=bounds.y+g.y;
    const edge=side==='left'?x-frame.left:frame.right-x-g.width;
    assert(Math.abs(edge-14*scale)<1);
    assert(Math.abs(frame.bottom-y-g.height-14*scale)<1);
  }
});
test('default card sits closer to the portrait with separate, hittable tail beads on either side',()=>{
  const frame={left:0,top:0,right:1366,bottom:768};
  for(const side of ['left','right']){
    const s={...initialSettings({}),anchor:side,side,trim:3};
    const {geometry:{girl:g,bubble:b}}=locate(s,frame,true);
    const [near,far]=b.dots;
    const center=b.x+131*b.scale;
    assert(Math.abs(center-g.x-.5*g.width)<g.width*.3);
    assert(b.y+172*b.scale>g.y+.09*g.width);
    assert(far.cy-far.ry>b.y+172*b.scale);
    assert(near.cy-near.ry>far.cy+far.ry);
    assert(Math.hypot(near.cx-far.cx,near.cy-far.cy)<16);
    for(const dot of b.dots)assert(bubbleHit(b,dot.cx,dot.cy));
    assert(!bubbleHit(b,near.cx,near.cy-near.ry-1));
    const top=locate({...s,bottom:999},frame,true).geometry;
    assert(top.bubble.below&&top.bubble.dots.length===0);
    assert(top.bubble.y>top.girl.y+.45*top.girl.height);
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
test('the card follows every crop and returns to its standing anchor even while hidden',()=>{
  const frame={left:-1700,right:-135,top:-250,bottom:835};
  for(const side of ['left','right'])for(const wide of [true,false])for(const scale of [.5,.8,1.2,2]){
    const s=docked({...initialSettings({side,anchor:side,scale}),trim:3},frame,wide);
    const layout=locate(s,frame,wide),geo=layout.geometry;
    geo.wide=wide;
    providePeek(layout,frame,s);
    const {bubble,peek:{clip},girl}=geo;
    for(const progress of [0,.4,1,.85,.2,0,1,0]){
      const pose={x:(side==='left'?1:-1)*10*progress,y:girl.height*.64*progress,z:1-.14*progress};
      const at=shiftedGirl(girl,pose),b=portraitBubble(geo,pose);
      assert(!b.below);
      assert(b.x>=clip.left-1e-6&&b.x+262*b.scale<=clip.right+1e-6);
      assert(b.y>=clip.top&&b.y+172*b.scale<=clip.bottom+1e-6);
      assert(Math.abs(b.y+172*b.scale-at.y-(wide?.105:.045)*at.width)<1e-6);
      if(!progress)assert.equal(b,bubble);
      else assert(b.y>bubble.y);
    }
    assert.equal(portraitBubble(geo),bubble);
  }
});
test('a short host fits a large quota above the face without changing the saved sizes',()=>{
  for(const side of ['left','right'])for(const wide of [true,false])for(const trim of [0,3,46])
  for(const [width,height,scale,bubbleFit] of [[1000,400,.8,'manual'],[520,340,2,'balanced'],[290,210,2,'equal']]){
    const frame={left:-width,top:80,right:0,bottom:80+height};
    const saved={...initialSettings({side,anchor:side,scale,bubbleFit,bubbleScale:2}),trim};
    const fit=docked(saved,frame,wide);
    const v=locate(fit,frame,wide),geo=v.geometry;
    geo.wide=wide;providePeek(v,frame,saved);
    const g=geo.girl;
    assert(Math.abs(v.bounds.y+g.y+g.height-frame.bottom)<1e-6);
    assert(geo.bubble.scale>=Math.min(.5,height*.3/172)-1e-6);
    for(let i=0;i<=20;i++){
      const pose={x:0,y:i*g.height*.032,z:1-i*.014};
      const b=portraitBubble(geo,pose),at=shiftedGirl(g,pose);
      assert(!b.below);
      assert(b.y>=geo.peek.clip.top-1e-6);
      assert(b.y+172*b.scale<=at.y+at.width*.106);
      assert(Math.abs(b.scale-geo.bubble.scale)<1e-6);
    }
    const full=docked(saved,{left:0,top:0,right:1500,bottom:1000},wide);
    assert.equal(full.scale,scale);
    assert.equal(full.bubbleScale,saved.bubbleScale);
    if(bubbleFit==='manual')assert.equal(full.bubbleScale,2);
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
