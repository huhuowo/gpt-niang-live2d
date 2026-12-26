import {layout,placement,dragPlacement,snapPlacement,clamp} from '../lib/src/core/layout.mjs';
import {bubbleBox,bubbleTop,crownInset} from './bubble-layout.mjs';
const step=value=>clamp(Math.round(value*20)/20,.5,2);
const fits=['balanced','equal','manual'];
export function linkedScale(scale,bubbleFit='balanced'){
  if(bubbleFit==='manual')return undefined;
  return bubbleFit==='equal'?clamp(scale,.5,2):step(scale*13/17);
}
export const defaultSize=.8;
export const defaultBubbleSize=linkedScale(defaultSize);
const defaults={side:'left',left:0,right:0,bottom:0,anchor:'left',scale:defaultSize,bubbleScale:defaultBubbleSize,followHost:true};
export function locationSettings(raw={}){
  const out={...defaults};
  for(const key of ['left','right','bottom','scale','bubbleScale']){
    if(Number.isFinite(raw[key]))out[key]=key.endsWith('cale')?clamp(raw[key],.5,2):clamp(raw[key],-32000,32000);
  }
  if(['left','right','free'].includes(raw.anchor))out.anchor=raw.anchor;
  if(raw.side==='right')out.side='right';
  if(typeof raw.followHost==='boolean')out.followHost=raw.followHost;
  if(!Number.isFinite(raw.bubbleScale))out.bubbleScale=linkedScale(out.scale,raw.bubbleFit)??defaultBubbleSize;
  return out;
}
export function resized(s,scale,keepCenter=false){
  const size=step(scale),bubbleFit=s.bubbleFit??'balanced';
  const next={...s,scale:size,bubbleFit,bubbleScale:linkedScale(size,bubbleFit)??s.bubbleScale};
  // Manual resizing grows mostly towards the outside edge. Automatic updates
  // can instead preserve the centre of a freely placed character.
  if(s.anchor==='free'){
    const delta=size-s.scale;
    const left=s.side==='left',fraction=keepCenter ? .5 : (left ? .75 : .25);
    const shift=((left?14:156)+208*fraction)*delta;
    next.left=s.left-(keepCenter?Math.round(shift):shift);
    next.right=s.right-378*delta-(next.left-s.left);
  }
  next.bottom=s.bottom-14*(size-s.scale);
  return next;
}
export function sizePreference(s,key,value){
  if(key==='scale')return resized(s,value);
  if(key==='bubbleFit'&&fits.includes(value))return {...s,bubbleFit:value,bubbleScale:linkedScale(s.scale,value)??s.bubbleScale};
  if(key==='bubbleScale')return {...s,bubbleFit:'manual',bubbleScale:step(value)};
  throw new Error('unexpected size setting');
}
export function initialSettings(current,fromLegacy=locationSettings){
  const first=!Object.hasOwn(current,'scale');
  const s=locationSettings(first?{...fromLegacy(),...current}:current);
  if(current.peekPinned===true&&Number.isFinite(current.peekReveal)){
    s.peekPinned=true;s.peekReveal=clamp(current.peekReveal,.27,1);
  }
  const chosen=fits.includes(current.bubbleFit)?current.bubbleFit:
    typeof current.linkBubble==='boolean'?(current.linkBubble?'equal':'manual'):undefined;
  // A saved fit is an explicit preference, even at a historical default size.
  const oldDefault=(!current.sizeVersion&&s.scale===.6)||(current.sizeVersion===2&&s.scale===1.2)
    ||(current.sizeVersion===3&&s.scale===.9);
  if(first||(!chosen&&oldDefault))return resized({...s,bubbleFit:chosen??'balanced'},defaultSize,current.sizeVersion===3);
  return sizePreference(s,'bubbleFit',chosen??'balanced');
}
// Position the character against its own scale. The bubble can then extend
// the native window without changing the saved anchor or the character's pixels.
function characterLayout(s,frame,wide){
  const base={...s,bubbleScale:s.scale};
  const {girl,display}=layout(base);
  const {x,y,size}=placement(frame,base);
  // Give the full wing span more room inside the same native window.
  // The face remains centered at the former horizontal anchor where possible.
  const extra=wide?girl.width*display*.28:0;
  const span=girl.width*display+extra;
  const gx=(14+(s.side==='left'?350-girl.left-girl.width:girl.left))*display-(s.side==='left'?0:extra);
  const trim=span*(s.trim??0)/100;
  const gy=(14+girl.top)*display-extra+trim;
  const centerShift=s.anchor==='free'?(s.side==='left'?-1:1)*extra/2:0;
  const fit=(pos,min,max)=>clamp(Math.round(pos),Math.ceil(min),Math.max(Math.ceil(min),Math.floor(max)));
  const bx=fit(x+centerShift,frame.left-gx,frame.right-gx-span);
  const by=fit(y,frame.top-gy,frame.bottom-gy-span+trim);
  // Native bounds are integers. Keep the fractional remainder in the canvas.
  const top=s.docked?frame.bottom-by-(span-trim):gy;
  return {bounds:{x:bx,y:by,width:size,height:size},girl:{x:gx,y:top,width:span,height:span-trim},trim};
}
export function locate(s,frame,wide=false){
  const {bounds,girl,trim}=characterLayout(s,frame,wide);
  // Reserve for the untrimmed canvas so crop previews keep the window still.
  const scale=s.bubbleScale;
  const above=bubbleTop(girl,scale,wide)-trim;
  const up=Math.max(0,Math.ceil(-above));
  const across=Math.max(0,Math.ceil(262*scale)-bounds.width);
  const left=s.side==='right'?across:0;
  if(bounds.y+above<frame.top){
    // Near the screen top bubbleBox may have to put the card below the face.
    bounds.height=Math.max(bounds.height,Math.ceil(girl.y+girl.height*.54+172*scale));
  }
  bounds.x-=left;bounds.width+=across;girl.x+=left;
  bounds.y-=up;bounds.height+=up;girl.y+=up;
  return {bounds,geometry:{girl,bubble:bubbleBox(girl,bounds,frame,s.side,scale,wide)}};
}
export function drag(s,frame,start,dx,dy,wide=false){
  const {geometry:{girl}}=locate(s,frame,wide);
  const center=start.x+dx+girl.x+girl.width/2;
  const side=center<(frame.left+frame.right)/2?'left':'right';
  const nextGirl=characterLayout({...s,side},frame,wide).girl;
  const pad=wide?208*s.scale*.14:0;
  const target=center-nextGirl.x-girl.width/2;
  // Undo the transparent space above the canvas before storing drag offsets.
  const y=start.y+dy+girl.y-nextGirl.y;
  const {left,right,bottom,anchor}=dragPlacement(frame,{...s,bubbleScale:s.scale},target+(side==='left'?pad:-pad),y,1,center);
  if(wide){
    const margin=side==='left'?left-pad:right-pad;
    if(margin<=18)return {...s,anchor:side,side,left:side==='left'?0:left,right:side==='right'?0:right,bottom};
  }
  return snapPlacement({...s,anchor,side,left,right,bottom});
}

// A docked portrait has one persistent horizontal coordinate. Its vertical
// position belongs to the bottom edge, including after resize and relaunch.
export function docked(s,frame,wide){
  const extent=208*(wide?1.28:1);
  // Reserve a readable card above the standing portrait even on a short
  // host. Fit both once per layout so opening a card never moves the model.
  const height=frame.bottom-frame.top;
  const crown=1-(s.trim??0)/100-crownInset(wide);
  const reserve=Math.min(172*.5,height*.3);
  const limit=Math.min(frame.right-frame.left,height,(height-reserve)/crown)-2;
  const scale=Math.min(s.scale,Math.max(1,limit)/extent);
  const bubbleScale=Math.min(s.bubbleScale,(height-extent*scale*crown)/172);
  return {...s,scale,bubbleScale,bottom:-14*scale,docked:true};
}
export function dockDrag(s,frame,wide,center){
  const fit=docked(s,frame,wide),scale=fit.scale;
  const half=104*scale*(wide?1.28:1);
  const side=center<(frame.left+frame.right)/2?'left':'right';
  const cx=clamp(center,frame.left+half,frame.right-half);
  // The wide canvas extends equally on each side of the narrow anchor.
  const x=cx-(side==='left'?118:260)*scale;
  const left=x-frame.left,right=frame.right-x-378*scale;
  return {...s,side,anchor:'free',left,right,bottom:-14*s.scale};
}

// Only the distance past the bottom edge crops the portrait. Keep the crop
// separate from the open anchor so horizontal travel cannot change its height.
export function gripHeight(g,wide,room,top,z){
  const minVisible=g.width*(wide?.27:.33)*z;
  return clamp(top,Math.max(0,room-g.height*z),Math.max(0,room-minVisible));
}
export function gripPosition(g,wide,room,grab,bounds){
  const {at,dx,dy}=grab;
  const span=g.width,cx=bounds.x+g.x+span/2;
  return {z:at.z,x:clamp(at.cx+dx-cx,-g.x-span*.25,bounds.width-g.x-span*.75),
    y:gripHeight(g,wide,room,at.top+dy-bounds.y-g.y,at.z)};
}
export function providePeek({geometry,bounds},frame,s,grab){
  const g=geometry.girl,span=g.width,cx=bounds.x+g.x+span/2;
  const floor=frame.bottom-bounds.y,room=floor-g.y;
  const min=Math.max(-g.x-span*.25,frame.left-cx+span*.21);
  const max=Math.min(bounds.width-g.x-span*.75,frame.right-cx-span*.21);
  const p=geometry.peek={room,side:cx<(frame.left+frame.right)/2?1:-1,
    min:Math.min(min,0),max:Math.max(max,0),pinned:s.peekPinned,reveal:s.peekReveal};
  if(grab){
    const delta=gripPosition(g,geometry.wide,room,grab,bounds);
    // Keep both wings inside the client area even with pointer capture
    // beyond either edge. Carry the vertical pull in the animation only.
    const half=span*delta.z/2;
    delta.x=clamp(delta.x,frame.left+half-cx,frame.right-half-cx);
    // Pulling up may reveal the rest of the portrait, never lift its feet.
    p.drag=delta;
  }
  bounds.height=Math.max(bounds.height,Math.ceil(floor));
  // Relative clip bounds survive pure host translations without a new layout.
  p.clip={left:Math.max(0,frame.left-bounds.x),right:Math.min(bounds.width,frame.right-bounds.x),
    top:Math.max(0,frame.top-bounds.y),bottom:floor};
}
export function finishGrip(geo,grab,origin){
  const g=geo.girl,p=geo.peek;
  // A temporary typing pose must not become the user's new resting crop.
  const reveal=origin.peekPinned&&grab.at.temporary
    ?origin.peekReveal-grab.dy/g.width
    :(p.room-p.drag.y)/g.width;
  const pull=clamp(g.width*.16,24,48);
  const tuck=clamp(g.width*.065,8,22);
  if(origin.peekPinned&&Math.abs(grab.dy)<4)
    return {peekPinned:true,peekReveal:origin.peekReveal};
  if(grab.dy<=-pull||reveal*g.width>=g.height-(origin.peekPinned?2:tuck))
    return {peekPinned:false,peekReveal:undefined};
  if(origin.peekPinned||grab.dy>=tuck)
    return {peekPinned:true,peekReveal:clamp(reveal,geo.wide?.27:.33,1)};
  return {peekPinned:false,peekReveal:undefined};
}
export function shiftedGirl(g,{x=0,y=0,z=1}={}){
  return {x:g.x+x+g.width*(1-z)/2,y:g.y+y,width:g.width*z,height:g.height*z};
}
// Use the same pose that was applied to the canvas, including the exact
// frame it returns to standing. Never depend on whether a card was visible.
export function portraitBubble(geometry,pose){
  const {peek,bubble,girl,wide}=geometry;
  if(!peek?.clip||!pose||(!pose.x&&!pose.y&&pose.z===1))return bubble;
  const clip=peek.clip;
  return bubbleBox(shiftedGirl(girl,pose),{x:0,y:0,width:clip.right,height:clip.bottom},
    clip,bubble.flip?'left':'right',bubble.scale,wide);
}

// UIA supplies physical pixels. Use the host's own scale for both ends of the
// interval, even if the edit and the widget are on different displays.
export function inEditorBand(edit,host,frame,bounds,geo){
  if(!edit||!host||!geo?.peek||!bounds)return false;
  const {left,right,top,bottom}=edit;
  if(!(right>left&&bottom>top&&left>=host.x&&right<=host.x+host.width&&
    top>=host.y&&bottom<=host.y+host.height&&bottom>host.y+host.height*.5))return false;
  const g=geo.girl,center=bounds.x+g.x+g.width/2;
  // UIA returns the text area, without the rounded padding or toolbar.
  // Include the visible shoulders and a margin based on the editor height.
  const radius=g.width*.39+Math.min(g.width*.16,(bottom-top)*.5*
    (frame.right-frame.left)/host.width);
  const local=x=>frame.left+(x-host.x)*(frame.right-frame.left)/host.width;
  return center+radius>local(left)&&center-radius<local(right);
}
