import {layout,placement,dragPlacement,snapPlacement,clamp} from '../lib/src/core/layout.mjs';
import {bubbleBox} from './bubble-layout.mjs';
const step=value=>clamp(Math.round(value*20)/20,.5,2);
const fits=['balanced','equal','manual'];
export function linkedScale(scale,bubbleFit='balanced'){
  if(bubbleFit==='manual')return undefined;
  return bubbleFit==='equal'?clamp(scale,.5,2):step(scale*13/17);
}
export const defaultSize=.85;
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
  return {bounds:{x:bx,y:by,width:size,height:size},girl:{x:gx,y:gy,width:span,height:span-trim},trim};
}
export function locate(s,frame,wide=false){
  const {bounds,girl,trim}=characterLayout(s,frame,wide);
  // Match bubbleBox's 262 x 172 outline and 6-unit gap. Reserve for the
  // untrimmed canvas so the window's origin stays fixed during crop previews.
  const scale=s.bubbleScale;
  const above=girl.y-trim+girl.width*.06-(172+6)*scale;
  const up=Math.max(0,Math.ceil(-above));
  const across=Math.max(0,Math.ceil(262*scale)-bounds.width);
  const left=s.side==='right'?across:0;
  if(bounds.y+above<frame.top){
    // Near the screen top bubbleBox may have to put the card below the face.
    bounds.height=Math.max(bounds.height,Math.ceil(girl.y+girl.height*.54+172*scale));
  }
  bounds.x-=left;bounds.width+=across;girl.x+=left;
  bounds.y-=up;bounds.height+=up;girl.y+=up;
  return {bounds,geometry:{girl,bubble:bubbleBox(girl,bounds,frame,s.side,scale)}};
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
