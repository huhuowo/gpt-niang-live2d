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

// The main process receives activity, never a key code. Keep at most five
// pairs of completed durations, not an event list, text or wall-clock times.
export function createTypingActivity(emit,changed=()=>{}){
  const rounds=[];
  let start,last,bin,count,waiting,showing=false,returningUntil=0,coolUntil=0;
  let repeat=0,interval;
  const bounded=(n,min,max)=>Math.max(min,Math.min(max,n));
  function delays(s){
    if(s.rhythm!=='auto'||!rounds.length)return {
      typingDelay:s.typingDelay,returnDelay:s.returnDelay,interactionGap:s.interactionGap
    };
    const mean=key=>rounds.reduce((sum,p)=>sum+p[key],0)/rounds.length;
    const duration=mean('duration'),pause=mean('pause');
    return {typingDelay:bounded(Math.round(duration/200)/10,2,5),
      returnDelay:bounded(Math.round(pause/200)/10,1,2),
      interactionGap:bounded(Math.round((duration+pause)/200),20,90)};
  }
  function clear(){
    if(showing||returningUntil)emit('cancel');
    showing=false;returningUntil=0;
    waiting=start=last=interval=undefined;repeat=0;
  }
  function finish(now,s){
    if(now>=returningUntil)returningUntil=0;
    if(last===undefined||now-last<delays(s).returnDelay*1000)return;
    if(showing){
      if(now-last<delays(s).returnDelay*1000+500){emit('return');returningUntil=now+1600;}
      else emit('cancel');
      showing=false;
    }
    waiting=s.rhythm==='auto'&&count>=5&&last-start>=1000&&repeat<10?
      {duration:Math.min(30000,last-start),end:last}:undefined;
    last=start=interval=undefined;repeat=0;
  }
  function activity(now,s){
    finish(now,s);
    if(returningUntil){emit('cancel');returningUntil=0;}
    if(start===undefined){
      if(waiting&&now-waiting.end<=15000){
        rounds.push({duration:waiting.duration,pause:now-waiting.end});
        if(rounds.length>5)rounds.shift();
        changed(delays(s).interactionGap);
      }
      waiting=undefined;start=bin=last=now;count=1;
      return;
    }
    // Reject a regular OS key-repeat stream. Input events include releases,
    // so several messages in a single 120 ms span only count as one sample.
    const delta=now-last;
    repeat=delta>0&&delta<=100&&Math.abs(delta-interval)<=5?repeat+1:0;
    interval=delta;last=now;
    if(now-bin<120)return;
    bin=now;count++;
    const {typingDelay,interactionGap}=delays(s);
    if(!showing&&now>=coolUntil&&count>=5&&repeat<10&&now-start>=typingDelay*1000){
      showing=true;coolUntil=now+interactionGap*1000;emit('peek');
    }
  }
  return {activity,finish,clear,delays,get active(){return showing||!!returningUntil;},
    get pending(){return start!==undefined||!!waiting||!!returningUntil;},
    reset(){clear();rounds.length=0;coolUntil=0;}};
}

// Gaze is applied before the usual eye and head filters, so the eyes lead.
export function createTypingLook(){
  let start=-Infinity,back=Infinity,side=1;
  function event(phase,now,direction){
    if(phase==='peek'){start=now;back=Infinity;side=direction;}
    else if(phase==='return'&&Number.isFinite(start))back=now;
    else start=-Infinity;
  }
  function apply(action,now){
    if(!Number.isFinite(start))return false;
    const age=now-start,t=now-back;
    if(t>=1600){start=-Infinity;return false;}
    const weight=ease(age/260)*ease((1600-t)/600);
    const reading=(1-ease(t/360))*(1-.44*ease((age-1050)/1050));
    action.gazeX+=(side*.67*reading-action.gazeX)*weight;
    action.gaze+=(.15-.71*reading-action.gaze)*weight;
    action.pose.ParamMouthForm=.31*pulse(t-140,265,750,1320);
    return true;
  }
  return {event,apply};
}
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
