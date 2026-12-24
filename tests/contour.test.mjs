import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createContour} from '../src/contour.mjs';
import {opaque} from '../src/motion.mjs';

test('hit map samples texture alpha through posed triangles and honors visibility',()=>{
  let visible=true;
  const base=Float32Array.from([0,0,100,0,100,100,0,100]),deformed=base.slice();
  const renderer={
    getPartPositions:()=>({base,deformed}),
    getPartTriangles:()=>[0,1,2,0,2,3],
    getPartLiveOpacity:()=>+visible
  };
  const manifest={canvasWidth:100,canvasHeight:100,parts:[{id:'wing',src:'x',bounds:{x:0,y:0,w:100,h:100}}]};
  const sample=createContour(manifest,new Map([['x',{w:2,h:2,alpha:[255,0,0,255]}]]),renderer);
  const view={zoom:1,panX:0,panY:0};
  const original=sample(view,1);
  assert.equal(original.length,104*104);
  assert(opaque(original,.2,.2)&&!opaque(original,.7,.2));
  assert(!opaque(original,.2,.7)&&opaque(original,.7,.7));
  for(let i=0;i<deformed.length;i+=2)deformed[i]+=30;
  const moved=sample(view,1);
  assert(!opaque(moved,.2,.2)&&opaque(moved,.7,.2));
  const restored=sample({...view,panX:-.6},1);
  assert.deepEqual(restored,original);
  visible=false;
  assert(!sample(view,1).some(Boolean));
  assert.equal(createContour(manifest,new Map(),renderer),null);
});
