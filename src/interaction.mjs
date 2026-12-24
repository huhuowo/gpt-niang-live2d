import {crownX} from './attention.mjs';
import {createCompanionship} from './companionship.mjs';

// Normalized coordinates for attention are intentionally separate from the
// canvas-relative ones used to recognize a deliberate, nearby gesture.
export function cue(at,geo,solid,blocked,follow){
  const near=!blocked&&at.u>=-.30&&at.u<=1.30&&at.v>=-.30&&at.v<=1.30;
  const crown=follow&&near&&solid&&crownX(at.u,at.v,geo)!==null;
  return {x:follow?at.x:0,y:follow?at.y:0,inside:at.inside,blocked:!!blocked,
    near,head:crown,u:follow&&near?at.u:0,v:follow&&near?at.v:0};
}

// A quick crossing should catch the eyes without pulling the shoulders.
// If the cursor actually stops, let the body settle into the new direction.
export function createVisit(){
  let previous,stamp=-Infinity,pass=-Infinity,weight=1;
  return {
    sample(c,now){
      const gap=now-stamp;
      if(previous&&gap>0&&gap<125&&Math.hypot(c.x-previous.x,c.y-previous.y)>gap*.0038)
        pass=now;
      previous=c;stamp=now;
    },
    value(now,dt){
      const quick=now-pass<140;
      weight+=(Number(!quick)-weight)*(1-Math.exp(-dt*(quick?32:6)));
      return .1+.9*weight;
    },
    reset(){previous=undefined;stamp=pass=-Infinity;weight=1;}
  };
}

export function lowQuota(status,now){
  return !!(status?.ok&&status.queryOk!==false&&!status.error&&
    now-status.observedAt>=0&&now-status.observedAt<30000&&
    status.windows?.some(w=>Number.isFinite(w.remaining)&&w.remaining>=0&&w.remaining<=10&&
      (!w.resetsAt||w.resetsAt*1000>now)));
}
const ease=x=>{x=Math.max(0,Math.min(1,x));return x*x*(3-2*x);};
const pulse=(t,a,b,c)=>ease(t/a)*ease((c-t)/(c-b));
export function watchCard(action,geometry,age,low){
  const f=pulse(age,270,1250,1950);
  if(!f)return;
  const {girl:g,bubble:b}=geometry;
  const dx=(b.x+131*b.scale-g.x)/g.width-.5;
  const dy=(b.y+86*b.scale-g.y)/g.width-(geometry.wide?.31:.37);
  action.gazeX+=(Math.tanh(dx*3)-action.gazeX)*f;
  action.gaze+=(-Math.tanh(dy*3)-action.gaze)*f;
  if(low){
    const v=f*ease((age-170)/345);
    const p=action.pose;
    p.ParamBrowLY=p.ParamBrowRY=.28*v;
    p.ParamMouthForm=-.54*v;p.ParamMouthOpenY=.09*v;p.ParamAngleZ=-3*v;
  }
}
const waitPeriod=8400,waitMotion=2250;
export function waitingFrame(age){
  const phase=age%waitPeriod;
  return {moving:phase<waitMotion,untilNext:waitPeriod-phase};
}

// The menu can request a single greeting even when automatic reactions are off.
// Keep it separate from the ongoing history of strokes and visits.
export function previewInvite(now){
  const preview=createCompanionship();
  preview.event('invite',now);
  return (action,context)=>preview.update(action,{...context,scripted:true,cursor:{},busy:false,drowsiness:0});
}

export function workPose(action,state,age,stretch){
  const p=action.pose;
  if(state==='waiting'){
    const ask=pulse(age%waitPeriod,380,1100,waitMotion);
    action.gazeX*=.18;action.gaze=.21+.17*ask;action.y=.12+.1*ask;
    p.ParamAngleZ=-3.4-2.2*ask;p.ParamBrowLY=.26+.34*ask;p.ParamBrowRY=.23;
    p.ParamMouthForm=.2;p.ParamMouthOpenY=.12*ask;
  }else if(state==='thinking'&&age>=14500){
    // A short pause to collect herself. Never infer failure or completion.
    const t=(age-14500)%23800,w=pulse(t,650,1420,2650);
    if(w){
      const lid=1-pulse(t-610,245,650,1180);
      p.ParamEyeLOpen=p.ParamEyeROpen=lid;
      p.ParamAngleZ=4.2*w;p.ParamBrowLY=p.ParamBrowRY=-.22-.32*w;
      p.ParamMouthForm-=.19*w;
    }
  }else if(state==='done'&&stretch){
    const f=pulse(age,635,1060,2270);
    p.ParamBodyPosY=.23*f;p.ParamBodyAngleZ=2.9*f;
    p.ParamAngleZ=-4.4*f;p.ParamMouthOpenY+=.16*f;
    p.ParamEyeLOpen=p.ParamEyeROpen=1-pulse(age-290,240,695,1330);
  }
}
