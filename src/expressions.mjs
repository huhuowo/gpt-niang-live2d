export const moods=['warm','proud','curious','tease','deadpan','shy','sulk'];
const smooth=x=>{const t=Math.min(1,Math.max(x,0));return t*t*(3-2*t);};
// The solver caps lid travel at .36 per step. Include a fully closed pose.
export const winkWarmupAges=Object.freeze([78,145,215]);
// Both a tap and a playful reply use the same quick squeeze and slower
// release. Mark the lead-in and settle too, when the lids can be level.
export function winkPose(p,side,age){
  const amount=smooth(age/155)*smooth((665-age)/205);
  p['ParamEye'+side+'Open']=1-amount;
  p['ParamEye'+side+'Smile']=.16*amount;
  // Keep the generic pose above for other models. Astra's renderer can
  // spend more frames approaching the lash and opening past the iris.
  if(age>=-100&&age<920)return {side,closing:age<460,
    astraOpen:1-smooth(age/190)*smooth((730-age)/270)};
}
// All motions are local to the face. Do not drive the two head keyforms.
export function expression(action,mood,age){
  if(age<0||age>1900||!moods.includes(mood))return;
  const weight=smooth(age/260)*smooth((1900-age)/590);
  const blink=smooth((age-290)/155)*smooth((1040-age)/285);
  const late=smooth((age-570)/320);
  const p=action.pose;
  let mouth=.25,smile=0,open=0,brow=0,roll=0,lid=1,side=0,pitch=0,blush=0;
  switch(mood){
    case 'warm':
      smile=.83;mouth=.8;lid=1-.91*blink;pitch=-.16*blink;roll=-2;blush=.3;break;
    case 'proud':
      smile=.75;mouth=1;open=.38*(1-.7*late);brow=.45;roll=3;blush=.22;break;
    case 'curious':
      roll=-6;open=.2;brow=.46;side=.28*(1-late);pitch=.18;break;
    case 'tease':
      roll=5;mouth=.97;open=.16;smile=.54;
      action.wink=winkPose(p,'R',age-290);break;
    case 'deadpan':
      lid=.56;mouth=-.18+.52*late;side=-.5*(1-late);brow=-.22;roll=-2;break;
    case 'shy':
      lid=.82;side=.5*(1-late);pitch=-.38;blush=.9;mouth=.63;roll=4;break;
    case 'sulk':
      mouth=-.62;brow=-.55;roll=-4;side=.44*(1-late);lid=.81;
      p.ParamMouthPucker=.38*weight;break;
  }
  p.ParamMouthForm=.25+(mouth-.25)*weight;
  p.ParamMouthOpenY=open*weight;p.ParamCheek=blush*weight;
  p.ParamBrowLY=p.ParamBrowRY=brow*weight;
  p.ParamAngleZ=roll*weight;
  p.ParamEyeLOpen=1+(lid-1)*weight;p.ParamEyeROpen??=p.ParamEyeLOpen;
  p.ParamEyeLSmile=smile*weight;p.ParamEyeRSmile??=p.ParamEyeLSmile;
  action.gazeX+=(side-action.gazeX)*weight;
  action.gaze+=(pitch-action.gaze)*weight;
}

// The existing attention filter takes care of eye travel and head pitch.
// Here a glance leads a small tilt and one short lip movement, then yields
// to the live gaze (which can still be reading when the glance is over).
const glances={
  down:{x:.13,y:-.46,roll:-1.4,brow:-.08,mouth:-.07,hold:240,end:820,choices:['press','smile','round']},
  up:  {x:.26,y:.57,roll:1.9,brow:.17,mouth:.16,hold:440,end:1120,choices:['round','smile','grin']},
  read:{x:.68,y:.52,roll:1.3,brow:.08,mouth:0,hold:690,end:1460,choices:['press','round','smile']},
  back:{x:0,y:.04,roll:-1,brow:.06,mouth:.13,hold:480,end:1210,choices:['smile','grin','round']},
  idle:{x:.35,y:.13,roll:1.7,brow:0,mouth:0,hold:520,end:1390,choices:['smile','press','round','grin']}
};
const accents={
  smile:{form:.44,open:0,purse:0,brow:.08},
  press:{form:-.24,open:0,purse:.39,brow:-.16},
  round:{form:-.12,open:.24,purse:.42,brow:.26},
  grin: {form:.48,open:.17,purse:0,brow:.15}
};
const bounded=(v,min,max)=>Math.min(max,Math.max(min,v));
const strength=f=>bounded(f?.expressionStrength??100,0,150)/100;
export function createPeekFace(random=Math.random){
  let current,from,last,start,lastAt,previous,restUntil=-Infinity;
  function reset(){
    current=from=last=previous=null;
    restUntil=-Infinity;
  }
  function change(next,now){
    from=now-lastAt<220?last:null;
    current=next;start=now;
  }
  function cue(kind,now,features,side=1){
    if(!Object.hasOwn(glances,kind)||!strength(features))return false;
    const g=glances[kind];
    if(current&&now-start<current.g.end&&(kind==='idle'||current.g===g))return false;
    const chance=bounded(features?.expressionChance??55,0,100);
    let accent;
    if(now>=restUntil&&chance>0&&(chance===100||random()*100<chance)){
      const choices=g.choices.filter(name=>name!==previous);
      previous=choices[Math.min(choices.length-1,Math.floor(random()*choices.length))];
      accent=accents[previous];restUntil=now+1350;
    }
    if(kind==='idle'&&!accent)return false;
    const style=features?.expressionStyle;
    const gain=style==='calm' ? .62 : style==='playful' ? 1.24 : 1;
    change({g,accent,side:side<0?-1:1,gain},now);
    return true;
  }
  function apply(action,now,features,allowed=true){
    const scale=strength(features);
    if(current&&(!allowed||!scale))change(null,now);
    const t=now-start;
    if(current&&t>=current.g.end)current=null;
    if(t>=175)from=null;
    if(!current&&!from){last=null;return false;}
    // Reading replaces the resting smile with a neutral mouth. Crossfade
    // the visible form so a new base cannot move the lips in a single frame.
    const mouthBase=action.pose.ParamMouthForm??.25;
    const v={gazeX:action.gazeX??0,gaze:action.gaze??0,ParamAngleZ:0,ParamBrowLY:0,ParamBrowRY:0,
      ParamMouthForm:mouthBase,ParamMouthOpenY:0,ParamMouthPucker:0};
    if(current){
      const {g,side,gain,accent:a}=current;
      const easeOut=smooth((g.end-t)/(g.end-g.hold));
      const aim=smooth(t/155)*easeOut*Math.min(1,scale);
      const scan=g===glances.read ? .19*gain*smooth((t-310)/285) : 0;
      v.gazeX+=(side*(g.x-scan)-v.gazeX)*aim;
      v.gaze+=(g.y-scan*.37-v.gaze)*aim;
      const turn=smooth((t-105)/275)*easeOut*scale*gain;
      const brow=smooth((t-60)/190)*easeOut*scale*gain;
      v.ParamAngleZ=side*g.roll*turn;
      v.ParamBrowLY=(g.brow+(a?.brow??0)*(side>0?1:.57))*brow;
      v.ParamBrowRY=(g.brow+(a?.brow??0)*(side<0?1:.57))*brow;
      v.ParamMouthForm=bounded(mouthBase+(g.mouth+(a?.form??0))*turn,-1,1);
      if(a){
        const breath=smooth((t-130)*gain/140)*smooth((535-t)/235)*scale*gain;
        v.ParamMouthOpenY=a.open*breath;
        v.ParamMouthPucker=a.purse*(a.open?breath:turn);
      }
    }
    if(from){
      const w=smooth(t/175);
      for(const k in v)v[k]=from[k]+(v[k]-from[k])*w;
    }
    last=v;lastAt=now;
    action.gazeX=v.gazeX;action.gaze=v.gaze;
    const p=action.pose;
    for(const k in v){
      if(k==='gaze'||k==='gazeX'||(!current&&k in p))continue;
      if(k==='ParamMouthForm'){
        if(v[k]!==mouthBase)p[k]=v[k];
        continue;
      }
      if(!v[k])continue;
      const max=k==='ParamAngleZ'?12:1;
      p[k]=bounded((p[k]??0)+v[k],-max,max);
    }
    return !!current;
  }
  return {cue,apply,reset,cancel(now){if(current)change(null,now);}};
}
