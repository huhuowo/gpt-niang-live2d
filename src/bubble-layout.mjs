const clamp=(value,lo,hi)=>Math.min(hi,Math.max(lo,value));
// The wide portrait has clear space outside the horns. Keep the higher
// placement for close-ups where the hair can reach the canvas edge.
export function crownInset(wide){
  return wide?.105:.045;
}
export function bubbleTop(g,scale,wide){
  return g.y+g.width*crownInset(wide)-172*scale;
}
// Fit the upstream outline, excluding its unused transparent margin. At the
// top edge the bubble moves down rather than losing the header or refresh button.
export function bubbleBox(g,bounds,frame,side,preferred,wide=false){
  const left=Math.max(0,frame.left-bounds.x),top=Math.max(0,frame.top-bounds.y);
  const right=Math.min(bounds.width,frame.right-bounds.x),bottom=Math.min(bounds.height,frame.bottom-bounds.y);
  const scale=Math.min(preferred,(right-left)/262,(bottom-top)/172);
  const width=262*scale,height=172*scale;
  const flip=side==='left',dir=flip?1:-1;
  const above=bubbleTop(g,scale,wide);
  const below=above<top-Math.min(height*.12,g.width*.045);
  // At the top edge move out beside the wing, leaving the face and torso free.
  const x=clamp(g.x+g.width*(.5+dir*(below?.5:.285))-width*.5,left,right-width);
  const y=clamp(below?g.y+g.height*.54:above,top,bottom-height);
  // Keep the two beads together, including with independently enlarged text.
  const unit=Math.min(scale,g.width/350);
  const dot=(dx,dy,w,h)=>({cx:g.x+g.width*(.5+dir*.195)+dir*dx*unit,cy:y+height+dy*unit,rx:w*unit/2,ry:h*unit/2});
  const dots=below?[]:[dot(0,42,16,12),dot(13,21,23,17)];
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
