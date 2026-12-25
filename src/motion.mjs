import {gestureDuration} from './attention.mjs';
import {winkPose} from './expressions.mjs';
// All coordinates in this module are device-independent. Only the drawing buffer uses physical pixels.
export const budgets = {
  lite: {texture:384, minimum:320, maximum:640},
  full: {texture:0, minimum:448, maximum:1536}
};
const clamp = (x,min=-1,max=1)=>Math.max(min,Math.min(max,x));
export function resolution(mode,logical,dpr){
  const b=budgets[mode];
  // A two-to-one reduction gives each physical pixel an even footprint.
  if(mode==='full')return clamp(2*Math.round(logical*dpr),b.minimum,b.maximum);
  return Math.ceil(clamp(logical*dpr*1.06,b.minimum,b.maximum)/8)*8;
}
// Astra has several copies of a 1402px texture covering just 265 model
// units. Keep two texels per unit, using the largest visible placement of
// each shared file. Native eyes, lashes and fine strands stay unscaled.
export function astraTextureLimits(parts){
  const limits=new Map();
  for(const {src,visible,bounds:{w,h}} of parts){
    if(visible===false)continue;
    const size=clamp(Math.ceil(Math.max(w,h)*2),256,1536);
    limits.set(src,Math.max(limits.get(src)??0,size));
  }
  return limits;
}
export function pointAt(px,py,box,portrait){
  // Use the same neutral eye line as profileFor. At the bottom of the
  // desktop the available downward travel is less than one widget width.
  const u=(px-box.x)/box.width,v=(py-box.y)/box.height;
  const inside=u>=0&&v>=0&&u<1&&v<1;
  const h=v*box.height/box.width;
  if(portrait){
    const dy=(portrait.wide?.31:.37)-h;
    return {u,v,x:Math.tanh((u-.5)*1.5),y:Math.tanh(dy*(dy>0?2.7:2.15)),inside};
  }
  return {u,v,x:clamp((u-.5)/2.1),y:clamp((.41-h)/2.1),inside};
}
export function animate({state='idle',elapsed=0,gesture,age=0,x=0,y=0,pulse=0},actions){
  const pose={};
  let wink;
  if(state==='thinking'){
    x*=.18;y=actions.lookDown+Math.sin(elapsed*.002)*.065;
    pose.ParamBrowLY=pose.ParamBrowRY=-.22;
    pose.ParamMouthForm=-.14;
  }else if(state==='done'){
    const smile=clamp((elapsed-120)/340,0,1)*clamp((3000-elapsed)/400,0,1);
    y=actions.lookUp;x*=.22;
    pose.ParamMouthForm=.93*smile;
    pose.ParamMouthOpenY=.24*smile;
    pose.ParamEyeLSmile=pose.ParamEyeRSmile=.73*smile;
    pose.ParamBrowLY=pose.ParamBrowRY=.33*smile;
  }
  const duration=gestureDuration(gesture);
  if(gesture && age<duration){
    const f=Math.min(1,age/145,(duration-age)/350);
    if(gesture==='pat'||gesture==='rub'){
      pose.ParamEyeLOpen=pose.ParamEyeROpen=1-.96*f;
      pose.ParamEyeLSmile=pose.ParamEyeRSmile=f;
      pose.ParamMouthForm=f;pose.ParamAngleZ=(gesture==='rub'?-5+3*Math.sin(age*.004):-actions.tilt)*f;
      y=.25;
    }else if(gesture==='winkLeft'||gesture==='winkRight'){
      const left=gesture==='winkLeft';
      pose.ParamEyeROpen=pose.ParamEyeLOpen=1;
      pose.ParamEyeRSmile=pose.ParamEyeLSmile=0;
      wink=winkPose(pose,left?'R':'L',age);
      const ease=f*f*(3-2*f);
      pose.ParamMouthForm=.95*ease;pose.ParamMouthOpenY=.19*ease;pose.ParamAngleZ=(left?-7:7)*ease;
    }else if(gesture==='cheek'){
      pose.ParamEyeLSmile=pose.ParamEyeRSmile=.7*f;
      pose.ParamMouthForm=.9*f;pose.ParamMouthOpenY=.19*f;
    }else{
      pose.ParamEyeStarry=f;pose.ParamBrowLY=pose.ParamBrowRY=.55*f;
      pose.ParamMouthOpenY=.66*f;pose.ParamMouthForm=.28*f;y=.46;
    }
  }
  if(pulse>.01){
    pose.ParamBodyAngleZ=4*pulse*Math.sin(elapsed*.005);
    pose.ParamBodyAngleY=5*pulse;
    y=clamp(y+.25*pulse);
  }
  // The old Astra pack crossfades a second lit jaw at +8.2 degrees.
  // Keep the gaze free to travel while pitch rolls off smoothly below that boundary.
  const gaze=y,gazeX=x;
  if(actions.astra){
    if(y>0){
      y=.446*Math.tanh(y/.446);
      x*=1-.17*(y/.446)**2;
    }
  }
  return {x,y,gazeX,gaze,pose,wink};
}
export function opaque(mask,u,v){
  if(!mask||u<0||u>=1||v<0||v>=1)return false;
  const w=Math.sqrt(mask.length);
  return mask[Math.floor(v*w)*w+Math.floor(u*w)]>=30;
}

// Native DIP regions are active even before the first mouse move. Windows
// clips painting to the same shape, so overlap adjacent strips on fractional
// DPI displays and retain a small margin for movement and antialiasing.
export function hitShape(mask,girl,room,card){
  const rects=[];
  function strips(alpha,cols,rows,g,pad,flip=false,floor=Infinity){
    if(!alpha||!g||g.width<=0||g.height<=0)return;
    const w=g.width/cols,h=g.height/rows;
    const seen=new Map();
    for(let j=0;j<rows;j++){
      const top=Math.floor(g.y+j*h-pad);
      const bottom=Math.ceil(Math.min(floor,g.y+(j+1)*h+pad));
      if(top>=bottom)break;
      for(let i=0;i<cols;){
        if(!alpha[j*cols+i]){i++;continue;}
        const start=i++;
        while(i<cols&&alpha[j*cols+i])i++;
        let end=i;
        // Join only runs whose padded spans already overlap. Keep the
        // original end when scanning past a real gap or trailing blanks.
        while(i<cols){
          while(i<cols&&!alpha[j*cols+i])i++;
          if(i===cols||(i-end)*w>=2*pad)break;
          while(i<cols&&alpha[j*cols+i])i++;
          end=i;
        }
        const x=Math.floor(g.x+(flip?cols-end:start)*w-pad);
        const right=Math.ceil(g.x+(flip?cols-start:end)*w+pad);
        const key=x*65536+right;
        const last=seen.get(key);
        if(last&&last.y+last.height>=top)last.height=bottom-last.y;
        else{
          const r={x,y:top,width:right-x,height:bottom-top};
          rects.push(r);seen.set(key,r);
        }
      }
    }
  }
  if(girl)strips(mask,104,104,girl,Math.max(3,girl.width*.024),false,room);
  if(card){
    strips(card.outline,131,86,card,3,card.flip);
    for(const d of card.dots??[]){
      const x=Math.floor(d.cx-d.rx)-2,y=Math.floor(d.cy-d.ry)-2;
      rects.push({x,y,width:Math.ceil(2*d.rx)+5,height:Math.ceil(2*d.ry)+5});
    }
  }
  return rects;
}
