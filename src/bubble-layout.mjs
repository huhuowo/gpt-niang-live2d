const clamp=(value,lo,hi)=>Math.min(hi,Math.max(lo,value));
// Fit the upstream outline, excluding its unused transparent margin. At the
// top edge the bubble moves down rather than losing the header or refresh button.
export function bubbleBox(g,bounds,frame,side,preferred){
  const left=Math.max(0,frame.left-bounds.x),top=Math.max(0,frame.top-bounds.y);
  const right=Math.min(bounds.width,frame.right-bounds.x),bottom=Math.min(bounds.height,frame.bottom-bounds.y);
  const scale=Math.min(preferred,(right-left)/262,(bottom-top)/172);
  const width=262*scale,height=172*scale;
  const flip=side==='left';
  const x=clamp(g.x+g.width*(flip?.83:.17)-width*.5,left,right-width);
  const above=g.y+g.width*.06-height-6*scale;
  const below=above<top-height*.35;
  const y=clamp(below?g.y+g.height*.54:above,top,bottom-height);
  const dir=flip?1:-1;
  const rise=Math.min(g.width*.197,scale*98);
  const dot=(dx,dy,w,h)=>({cx:g.x+g.width*.5+dir*dx*g.width,cy:y+height+rise*dy,rx:w*scale/2,ry:h*scale/2});
  const dots=below?[]:[dot(.195,.95,17,12),dot(.26,.46,25,18)];
  return {x,y,scale,flip,below,dots};
}
export function bubbleHit(box,x,y){
  if(!box)return false;
  if(box.dots?.some(d=>((x-d.cx)/d.rx)**2+((y-d.cy)/d.ry)**2<=1))return true;
  const u=(x-box.x)/box.width,v=(y-box.y)/box.height;
  if(!(u>=0&&u<1&&v>=0&&v<1))return false;
  const i=Math.floor(u*131);
  return !!box.outline?.[Math.floor(v*86)*131+(box.flip?130-i:i)];
}
