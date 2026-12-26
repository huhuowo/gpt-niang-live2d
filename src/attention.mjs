// Let eyes lead, then pitch, then shoulders. Avoid Astra's lateral face warp.
const clamp=v=>Math.max(0,Math.min(1,v));
const ease=v=>{const u=clamp(v);return u*u*(3-2*u);};
const follow=(a,b,k,dt)=>a+(b-a)*(1-Math.exp(-k*dt));
export function createAttention(random=Math.random){
  let last=0,prevX=0,prevY=0,eyeX=0,eyeY=0,leanX=0,leanY=0,tilt=0;
  let future=0,begin=-Infinity,span=0,side=0,blink=false,beat=0;
  let previousInterval;
  return function focus(action,{now,dt,state,gesture,age,starAge=Infinity,direction=0,scripted=false,glances=true,strength=1,acting=false,bodyWeight=1,interval}){
    if(previousInterval!==interval){previousInterval=interval;future=0;}
    const p=action.pose;
    let x=action.gazeX,y=action.gaze;
    const touching=gesture&&age<gestureDuration(gesture);
    const emote=state!=='idle'||touching;
    if(Math.abs(x-prevX)+Math.abs(y-prevY)>.014||emote||starAge<2100){
      last=now;prevX=x;prevY=y;begin=-Infinity;future=0;
    }
    // After a pause release fixation. Occasional glances have a finite
    // start, hold and return. No timers, dialogue or generated content.
    if(acting){begin=-Infinity;future=0;}
    if(!scripted&&!emote&&!acting&&starAge>=2100){
      const relaxed=ease((now-last-1650)/2200);
      x*=1-.84*relaxed;y*=1-.84*relaxed;
      if(!glances){future=0;begin=-Infinity;}
      if(glances&&!future)future=now+(interval?interval*(1000+random()*450):4800+random()*6800);
      if(glances&&now>future){
        begin=now;span=940+random()*1260;
        side=(random()<.5?-1:1)*(.26+random()*.28);
        blink=random()<.32;beat=220+random()*100;
        future=begin+span+(interval?interval*(1000+random()*450):5300+random()*9800);
      }
      const t=now-begin;
      if(t<span){
        const glance=ease(t/210)*ease((span-t)/460);
        x+=side*glance;y+=.18*glance;
        if(blink&&t<beat+155){
          const amplitude=Math.max(0,Math.sin(Math.PI*t/140)*(t<140?1:0),
            t>beat?Math.sin(Math.PI*(t-beat)/155):0);
          p.ParamEyeLOpen=p.ParamEyeROpen=1-amplitude;
        }
      }
    }
    const spark=touching?0:ease(starAge/155)*ease((2100-starAge)/480);
    if(spark>0){
      x*=1-.89*spark;y*=1-.89*spark;
      p.ParamEyeStarry=spark;
      p.ParamEyeLOpen=p.ParamEyeROpen=1+.12*spark;
      p.ParamMouthForm=.25+.65*spark;
      p.ParamMouthOpenY=(.17+.29*ease((830-starAge)/360))*spark;
      p.ParamBrowLY=p.ParamBrowRY=.52*spark;
    }
    const glanceRate=Math.min(.09,dt);
    eyeX=follow(eyeX,x,17,glanceRate);eyeY=follow(eyeY,y,17,glanceRate);
    leanX=follow(leanX,emote?0:x*bodyWeight,4.2,glanceRate);leanY=follow(leanY,emote?0:y*bodyWeight,4.2,glanceRate);
    const goal=5.5*leanX*strength+spark*direction*5.2;
    tilt=follow(tilt,goal,7,glanceRate);
    p.ParamEyeBallX=.84*eyeX;p.ParamEyeBallY=.64*eyeY;
    p.ParamAngleZ=(p.ParamAngleZ||0)+tilt;
    p.ParamBodyPosX=.21*leanX*strength;
    p.ParamBodyPosY=(leanY>0?.32:.20)*leanY*strength;
    p.ParamBodyAngleZ=(p.ParamBodyAngleZ||0)+2.8*leanX*strength;
    action.x=0;
    // setCursor smooths pitch at 8/s and maps normalized Y to 18 degrees.
    // Max upward travel even at 120% is 6.6°, below the second jaw at 8.2°.
    if(state==='idle')action.y=touching?0:y*(y>0?5.5:8.5)*strength*bodyWeight/18;
    return action;
  };
}
export const gestureDuration=g=>g==='rub'?1840:g==='winkLeft'||g==='winkRight'?920:1330;

// Let the first response finish. Repeated taps still reach the card, but
// neither a held button nor a change of eye should restart the expression.
export function createTapResponse(){
  let until=-Infinity;
  return {
    begin(now,duration,available=true){
      const start=available&&now>=until;
      until=start?now+duration:Math.max(until,now+500);
      return start;
    },
    reset(){until=-Infinity;}
  };
}

// Uncrop and undo the camera zoom once, so a stroke spans the same fraction
// of the hair in any portrait. Null means the pointer left the crown.
export function crownX(u,v,geo){
  const r=geo.zoom/(geo.wide?2.25/1.28:2.25);
  const up=((geo.wide?.31:.37)-v*geo.girl.height/geo.girl.width)/r;
  const x=(u-.5)/r;
  return Math.abs(x)<.195&&up>.045&&up<.24 ? .5+x : null;
}

// Slow, deliberate passes along the crown only. A fast shake belongs to the sparkle detector.
export function createStroke(){
  let start,turn,sign,last,cool=0,total;
  function reset(){start=null;turn=null;sign=0;last=null;total=0;}
  reset();
  function sample(u,v,now,enabled=true,geo){
    if(!enabled||now<cool){reset();return false;}
    if(geo)u=crownX(u,v,geo);
    else if(u<.26||u>.74||v<.1||v>.305)u=null;
    if(u===null){reset();return false;}
    if(last==null||now-last.t>180||now-start>2150){reset();start=now;turn=u;}
    if(last){
      const dx=u-last.u;
      if(Math.abs(dx)>.08&&Math.abs(dx)>(now-last.t)*.0026){reset();return false;}
      if(sign===0&&Math.abs(u-turn)>.07)sign=Math.sign(u-turn);
      if(sign*(u-turn)>0)turn=u;
      if(sign*(u-turn)<-.105){total++;sign=-sign;turn=u;}
    }
    last={t:now,u};
    if(total>=2&&now-start>=680){cool=now+2700;reset();return true;}
    return false;
  }
  return {reset,sample};
}
