// Native 4x4 part control grids predate head9Axis.deformers. Version 0.18
// accepts the same pose payload on a warp, but silently skips parts/groups.
const keys=['center','up','down','left','right','upLeft','upRight','downLeft','downRight'];
function poses(src){
  const result={};
  for(const key of keys){
    const grid=src?.[key];
    if(grid==null)continue;
    if(![grid.dx,grid.dy].every(a=>Array.isArray(a)&&a.length===16&&a.every(Number.isFinite)))
      throw Error('Invalid legacy control grid: '+key);
    result[key]={dx:grid.dx,dy:grid.dy};
  }
  return Object.keys(result).length?result:null;
}
// Sample the original cubic patch on the original UVs. Group offsets
// are added on the undeformed part, never applied to a displaced child.
function basis(t){
  const x=Math.max(0,Math.min(1,t)),y=1-x;
  return [y**3,3*x*y*y,3*x*x*y,x**3];
}
function evaluate(pose,u,v,out){
  if(!pose)return;
  const x=basis(u),y=basis(v);
  for(let k=0;k<16;k++){
    const a=x[k%4]*y[k>>2];
    out[0]+=a*pose.dx[k];out[1]+=a*pose.dy[k];
  }
}
function sample(part,grid,group,cells){
  const result={},b=part.bounds;
  for(const key of keys){
    const own=grid?.[key],combined=group?.grid[key];
    if(!own&&!combined)continue;
    const dx=[],dy=[];
    for(let j=0;j<=cells;j++)for(let i=0;i<=cells;i++){
      const u=i/cells,v=j/cells,d=[0,0];
      evaluate(own,u,v,d);
      if(combined){
        const g=group.bounds;
        evaluate(combined,(b.x+b.w*u-g.x)/g.w,(b.y+b.h*v-g.y)/g.h,d);
      }
      dx.push(d[0]);dy.push(d[1]);
    }
    result[key]={dx,dy};
  }
  return result;
}
// Astra 2.0 uses several full-face meshes for tiny clipped lines. A 450px
// widget only has ~90px across the face. Keep the contour and pupils dense,
// and spend fewer CPU vertex updates on masks and out-of-frame clothing.
export function desktopMesh(rig,mode){
  const small=mode==='lite';
  const parts=rig.parts.map(p=>{
    if(p.mesh||p.grip||p.drape)return p;
    if(p.id==='eye_R_starry'||p.id==='eye_L_starry'){
      // Keep the bright core readable at widget size, clipped to the real eyelid.
      const {x,y,w,h}=p.bounds;
      return {...p,bounds:{x:x-w*.4,y:y-h*.285,w:w*1.8,h:h*1.57}};
    }
    const upperOnly=p.angleOpacity?.y?.fadeInStart>=8.2;
    if(upperOnly)return {...p,meshCols:2,meshRows:2,visible:false};
    const detail=/^face_(base|rim)$/.test(p.id)?(small?24:30):
      /^face_blend_|^face_(color_edge|tone)$/.test(p.id)?(small?10:14):
      /^eye_|^mouth_|^brow_/.test(p.id)?(small?13:18):
      /^hair_|^back_hair/.test(p.id)?(small?16:20):(small?12:16);
    return {...p,meshCols:Math.min(p.meshCols,detail),meshRows:Math.min(p.meshRows,detail)};
  });
  return {...rig,parts};
}
// Two Astra overlays only appear above a pitch threshold. An invisible
// mask or bound part may still drive geometry elsewhere.
export function hiddenUntilPitch(parts){
  const gates=new Map();
  if(parts.some(p=>p.meta.grip))return gates;
  for(const part of parts){
    const {meta}=part,axis=meta.angleOpacity?.y;
    if(meta.id!=='face_rim'&&meta.id!=='body_neck_light')continue;
    if(part.glued||part.blendOpacity||meta.drape||meta.clipBy||
       parts.some(p=>p.meta.clipBy===meta.id))continue;
    if(axis?.minOpacity===0&&Number.isFinite(axis.fadeInStart)&&axis.fadeInEnd>axis.fadeInStart)
      gates.set(part,axis.fadeInStart);
  }
  return gates;
}

// Only independent paint layers are eligible. A transparent mesh can still
// be a mask, an anchor or an input to another part's deformation.
export function hiddenDetails(parts){
  const gates=new Map();
  if(parts.some(p=>p.meta.grip))return gates;
  const masks=new Set(parts.map(p=>p.meta.clipBy));
  for(const part of parts){
    const {meta,role}=part;
    if(part.glued||part.blendOpacity||part.jawReference||part.cavityTongue||meta.drape||part.drapeWeights||
       masks.has(meta.id)||!meta.visible)continue;
    if(role==='mouth_pout'&&meta.id==='mouth_pout'){
      gates.set(part,r=>r.fPoutAlpha===0);
      continue;
    }
    if((role==='mouth_teeth'&&meta.id==='mouth_teeth')||
       (role==='mouth_cavity'&&meta.id==='mouth_lip_open')){
      gates.set(part,r=>r.fOpenAlpha===0);
      continue;
    }
    if(!/^eye_[LR]_/.test(meta.id)||role!=='eye_'+meta.id.slice(6))continue;
    if(role==='eye_starry')gates.set(part,r=>r.fStarry===0);
    if(role==='eye_closed'){
      const left=part.sideSign>=0;
      gates.set(part,r=>{
        if(r.fLashBend&&r.lidEdges(left)!==null)return (left?r.fSmileClosedL:r.fSmileClosedR)===0;
        return (left?r.fClosedFactorL:r.fClosedFactorR)===0;
      });
    }
    if(role==='eye_iris'||role==='eye_highlight_main'||role==='eye_highlight_sub')
      gates.set(part,(_r,opacity)=>opacity===0);
  }
  return gates;
}

// The fingerprinted Astra rig paints the same face grid through six masks
// and each upper lash twice. Share only the current draw's positions. Keep
// separate opacity, clipping, texture, vertex buffers and paint order.
export function overlayCopies(parts){
  const sources=new Map(),copies=new Map();
  const step=(a,b,angle)=>{
    const t=Math.min(1,Math.max(0,(angle-a)/(b-a)));
    return t*t*(3-2*t);
  };
  const axis=(s,v)=>step(s.fadeInStart,s.fadeInEnd,v)*(1-step(s.fadeOutStart,s.fadeOutEnd,v));
  const simple=a=>a?.minOpacity===0&&a.maxOpacity===1&&
    a.fadeInStart<a.fadeInEnd&&a.fadeOutStart<a.fadeOutEnd;
  for(const p of parts){
    const m=p.meta,id=m.id;
    if(!m.visible||p.glued||p.vertexBlends||p.blendOpacity||m.grip||m.drape)continue;
    const face=p.role==='face_extra'&&id.startsWith('face_blend_');
    const lash=p.role==='eye_lashes_upper'&&/^eye_[LR]_lashes_upper(_temple)?$/.test(id);
    if(!face&&!lash)continue;
    const name=face?'face_blend_nose_tip':id.replace(/_temple$/,'');
    if(id===name){
      const source={part:p,frame:-1};
      sources.set(name,source);
      copies.set(p,{source});
      continue;
    }
    const ref=sources.get(name),src=ref?.part,fade=m.angleOpacity;
    if(!src||!simple(fade?.x)||!simple(fade?.y)||src.meta.src!==m.src||
       (lash&&(src.meta.opacity!==1||src.meta.angleOpacity))||
       src.basePositions.length!==p.basePositions.length||
       !src.basePositions.every((n,i)=>n===p.basePositions[i]))continue;
    copies.set(p,{ref,lash});
  }
  let frame=0;
  return {
    begin(){frame++;},
    reuse(p,renderer){
      const copy=copies.get(p);
      if(!copy)return false;
      if(copy.source){copy.source.frame=frame;return false;}
      if(copy.ref.frame!==frame)return false;
      const src=copy.ref.part,fade=p.meta.angleOpacity;
      const x=renderer.fTurnOn?renderer.fAngleXDeg:0,y=renderer.fTurnOn?renderer.fAngleYDeg:0;
      const opacity=p.meta.opacity*(copy.lash?src.liveOpacity:1);
      p.liveOpacity=opacity*(axis(fade.x,x)*axis(fade.y,y));
      p.deformedPositions.set(src.deformedPositions);
      p.needsDeform=false;p.bufferDirty=true;p.lastMetaOpacity=p.meta.opacity;
      return true;
    },
  };
}

export function adaptRig(rig){
  const head=rig.head9Axis;
  if(!head||head.deformers||rig.deformers||(!head.parts&&!head.groups))return rig;
  const groups=new Map(),deformers=[];
  for(const part of rig.parts){
    const group=head.groups?.[part.group];
    let parent;
    if(group?.bounds&&!group.exclude?.includes(part.id)){
      if(!groups.has(part.group)){
        const grid=poses(group);
        const root=grid?{grid,bounds:group.bounds}:null;
        groups.set(part.group,root);
      }
      parent=groups.get(part.group);
    }
    const grid=poses(head.parts?.[part.id]);
    if(!grid&&!parent)continue;
    const n=parent?16:8;
    const maps=sample(part,grid,parent,n);
    deformers.push({...maps,lattice:[n,n],id:'warp-'+deformers.length,parts:[part.id],bounds:part.bounds});
  }
  if(!deformers.length)return rig;
  const {parts,groups:oldGroups,...rest}=head;
  return {...rig,head9Axis:{...rest,deformers}};
}
