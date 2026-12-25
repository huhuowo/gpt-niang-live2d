import {moods,expression} from './expressions.mjs';

const smooth=n=>{const t=Math.min(1,Math.max(0,n));return t*t*(3-2*t);};
const neutral=k=>k==='ParamEyeLOpen'||k==='ParamEyeROpen'?1:0;

// One soft settling motion on entrance. Exercise both pitches through the
// real solver without rendering throwaway frames or changing the mesh.
export function arrivalGaze(cursor,age){
  if(age<0||age>=1190)return cursor;
  const t=age/1190,weight=1-smooth(t);
  const x=weight*.38*Math.sin(.63+2*Math.PI*t),y=weight*.6*Math.cos(7.95*t);
  return {x:cursor.x+(1-Math.abs(cursor.x))*x,y:cursor.y+(1-Math.abs(cursor.y))*y};
}

// Bound travel only on large jumps. Small movements reach the existing
// eye, neck and shoulder filters immediately. Never replay stale positions.
export function createPursuit(){
  let x=0,y=0;
  return (goal,dt)=>{
    const dx=goal.x-x,dy=goal.y-y,d=Math.hypot(dx,dy);
    const step=Math.max(0,Math.min(dt,.022))*10;
    if(d<=step){x=goal.x;y=goal.y;}
    else{x+=dx*step/d;y+=dy*step/d;}
    return {x,y};
  };
}

// The last rendered pose is the source of a short interruption blend.
// The target is live: task progress, cursor and gesture continue advancing.
export function createActing(){
  let mood=null,start=0,last=null,from=null,fadeAt=0;
  function interrupt(now,blend=true){
    if(!blend)from=null;
    if(last&&blend){from=last;fadeAt=now;}
    mood=null;
  }
  function quote(value,now,delay=120){
    if(mood)interrupt(now);
    if(moods.includes(value)){mood=value;start=now+Math.max(0,delay);}
  }
  function apply(action,now){
    if(!mood||now<start)return null;
    const age=now-start;
    if(age>=1900){mood=null;return null;}
    expression(action,mood,age);
    return mood;
  }
  function mix(pose,now){
    if(from){
      const t=smooth((now-fadeAt)/165);
      if(t>=1)from=null;
      else{
        for(const k of Object.keys(from))pose[k]??=neutral(k);
        for(const k of Object.keys(pose)){
          const a=from[k]??neutral(k);
          pose[k]=a+(pose[k]-a)*t;
        }
      }
    }
    last=pose;
  }
  return {quote,apply,mix,interrupt,
    clear(){mood=last=from=null;},
    get pending(){return !!mood;}};
}

// Only a genuine absence counts. Brief Alt+Tabs, manual pause and busy
// returns consume no animation or timer. Never replay a missed greeting.
export function createReturnGreeting(){
  let left=null,last=-Infinity;
  return (now,visible,eligible)=>{
    if(!visible){
      if(eligible)left??=now;
      else left=null;
      return false;
    }
    const away=left==null?0:now-left;
    left=null;
    if(!eligible||away<60000||now-last<300000)return false;
    last=now;
    return true;
  };
}

export function createNap(now=performance.now(),random=Math.random){
  let delay=0,last=now,asleep=false;
  const choose=()=>{delay=120000+Math.floor(random()*180000);};
  choose();
  return {
    activity(t){
      if(asleep||t-last>5000)choose();
      last=t;asleep=false;
    },
    due(t){return t-last>=delay;},
    drowsiness(t){return smooth((t-last-delay+25000)/25000);},
    sleep(){asleep=true;},
    get asleep(){return asleep;}
  };
}

// A single discontinuity is not a shake. Only sustained, reversing strokes
// feed the damped shoulder spring, with travel bounded at both wings.
export function createSway(){
  let px=0,py=0,stamp=-Infinity,tx=0,ty=0,lastTurn=-Infinity,sign=0,axis=0;
  let x=0,y=0,vx=0,vy=0;
  function sample(target,t){
    const gap=t-stamp,dx=target.x-px,dy=target.y-py;
    px=target.x;py=target.y;stamp=t;
    if(gap>120||Math.hypot(dx,dy)>1.25){sign=0;tx=ty=0;return;}
    const a=Math.abs(dx)>=Math.abs(dy)?0:1,d=a?dy:dx;
    if(Math.abs(d)<.055||Math.abs(d)<gap*.0028)return;
    if(sign&&axis===a&&Math.sign(d)!==sign)lastTurn=t;
    sign=Math.sign(d);axis=a;
    if(t-lastTurn<290){
      tx=Math.tanh(dx*6);ty=Math.tanh(dy*6);
    }
  }
  function apply(p,now,dt,strength){
    if(now-stamp>75||now-lastTurn>290||!strength)tx=ty=0;
    const h=Math.min(dt,.022);
    vx+=((tx-x)*400-23*vx)*h;vy+=((ty-y)*400-23*vy)*h;
    x+=vx*h;y+=vy*h;
    const sx=Math.tanh(x*1.4)*strength,sy=Math.tanh(y*1.4)*strength;
    const bound=(n,m)=>Math.max(-m,Math.min(m,n));
    p.ParamBodyPosX=bound((p.ParamBodyPosX||0)+.115*sx,.26);
    p.ParamBodyPosY=bound((p.ParamBodyPosY||0)+.125*sy,.39);
    p.ParamBodyAngleZ=bound((p.ParamBodyAngleZ||0)+3.2*sx,5);
    p.ParamAngleZ=(p.ParamAngleZ||0)-2.6*sx;
  }
  function reset(){stamp=lastTurn=-Infinity;tx=ty=x=y=vx=vy=sign=0;}
  return {sample,apply,reset,get lastTurn(){return lastTurn;}};
}

// Positive = lift, negative = fold toward the back. Drive only the
// original wing meshes. The base mesh and the saved rig stay untouched.
export function createWings(){
  let lift=0,fold=0;
  const roots=new WeakMap();
  function update(wide,state,age,dt){
    if(!wide){lift=fold=0;return;}
    const active=state==='idle'&&age>=0&&age<1650;
    const target=active?smooth((age-115)/250)*smooth((1650-age)/740)*
      (.87+.13*Math.cos((age-420)*.014)):0;
    const tuck=state==='sleep'?1:active?.50*smooth(age/95)*smooth((310-age)/185):0;
    lift+=(target-lift)*(1-Math.exp(-dt*14));
    fold+=(tuck-fold)*(1-Math.exp(-dt*(state==='sleep'?2.4:13)));
    if(lift<.001&&!target)lift=0;
    if(fold<.001&&!tuck)fold=0;
  }
  function pose(part,dst){
    if(!lift&&!fold)return;
    const id=part.meta.id;
    const side=id==='body_wing_R'?-1:id==='body_wing_L'?1:0;
    if(!side)return;
    let root=roots.get(part);
    if(root===undefined){
      const base=part.basePositions,[x,y]=part.meta.pivot;
      let dist=Infinity;
      for(let i=0;i<base.length;i+=2){
        const d=(base[i]-x)**2+(base[i+1]-y)**2;
        if(d<dist){root=i;dist=d;}
      }
      roots.set(part,root);
    }
    const ox=dst[root],oy=dst[root+1];
    // Rotate around the moving shoulder. Project a partly forward sweep
    // into the available horizontal space so tips can rise within the frame.
    const a=side*(.055*fold-.24*lift),c=Math.cos(a),s=Math.sin(a);
    const reach=1-.30*fold-.175*lift;
    for(let i=0;i<dst.length;i+=2){
      const x=dst[i]-ox,y=dst[i+1]-oy;
      dst[i]=ox+(c*x-s*y)*reach;
      dst[i+1]=oy+s*x+c*y;
    }
  }
  return {update,pose,get lift(){return lift;},get fold(){return fold;}};
}

// Resume from the last pair actually drawn, even if the nap was interrupted.
// The eyes refocus only after the lids have begun opening.
export function createWake(){
  let start=-Infinity,initial=0;
  return {
    begin(now,last){
      start=now;
      initial=Math.min(1,Math.max(0,((last?.ParamEyeLOpen??0)+(last?.ParamEyeROpen??0))/2));
    },
    clear(){start=-Infinity;},
    gaze(now){return smooth((now-start-190)/505);},
    remaining(now){return Math.max(0,start+1050-now);},
    apply(action,now){
      const age=now-start;
      if(age<0||age>=1050)return;
      const open=.84*smooth((age-32)/410)+.16*smooth((age-275)/395);
      action.waking=true;
      action.pose.ParamEyeLOpen=action.pose.ParamEyeROpen=initial+(1-initial)*open;
    }
  };
}

export function drowsy(action,age){
  const t=smooth(age/1250);
  const lids=smooth((age-200)/760);
  const p=action.pose;
  p.ParamEyeLOpen=p.ParamEyeROpen=1-lids;
  p.ParamAngleZ=-4*t;
  p.ParamMouthForm=.18*t;
  p.ParamBodyPosY=-.075*t;
  action.x=0;action.y=-.38*t;
  action.gazeX=action.gaze=0;
}
