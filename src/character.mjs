// Adapt a rig's coordinate system and expressive range to the widget's actions.
const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
const point=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite);
export function profileFor(rig,zoom,astra=false,wide=false){
  const {eyeLCenter:l,eyeRCenter:r,canvasWidth:w,canvasHeight:h}=rig;
  const unit=Math.max(w,h),z=zoom??1;
  const eyes=point(l)&&point(r)&&Math.abs(l[0]-r[0])>0;
  const eyeX=eyes?(l[0]+r[0])/2:w/2,eyeY=eyes?(l[1]+r[1])/2:h*.34;
  const panY=z===1?0:clamp(2*((eyeY-h/2)*z/unit+(wide?.19:.13)),-1.65,1.65);
  const panX=z===1?0:clamp(-2*(eyeX-w/2)*z/unit,-1.4,1.4);
  const width=eyes?clamp(Math.abs(l[0]-r[0])*z/unit,.045,.24):.11;
  const eyeU=.5+(eyeX-w/2)*z/unit+panX/2,eyeV=.5+(eyeY-h/2)*z/unit-panY/2;
  const nine=!!rig.head9Axis;
  return {view:{zoom:z,panX,panY},eyeU,eyeV,width,w,h,unit,
    actions:{astra,lookDown:nine?-.93:-.62,lookUp:nine?.69:.5,tilt:nine?12:8}};
}
// The player shrinks the sclera and moves both lash meshes about this same
// line. Keep it on the drawn lower rim, including on a tilted face. A strong
// two-eye smile blends back to the artist's arched closed-eye texture.
export function blinkLine(nativeY,lowerY,smile,winking=false){
  if(!Number.isFinite(lowerY))return nativeY;
  const t=clamp((smile-.54)/.36,0,1);
  // A deliberate squeeze also raises the lower lid. Otherwise the narrow
  // opening sits entirely below the iris as the upper lashes start to lift.
  const lift=winking?.64:.04;
  return lowerY+(nativeY-lowerY)*(lift+(1-lift)*t*t*(3-2*t));
}

// The player clips the iris with the sclera at full mask strength once
// the sclera passes .01 opacity. Keep that mask alive without flashing
// a white slit. Reveal the iris first, then white and finally lower lash.
function reveal(open,start,end){
  const t=clamp((open-start)/(end-start),0,1);
  return t*t*(3-2*t);
}
export function winkAperture(meta,side,open){
  if(open>=.62)return 1;
  const white=side==='L'?'eye_L_sclera':'eye_R_sclera';
  if(meta.id===white)return .025*reveal(open,.21,.27)+.975*reveal(open,.34,.57);
  if(meta.id===(side==='L'?'eye_L_lashes_lower':'eye_R_lashes_lower'))return reveal(open,.38,.62);
  if(meta.clipBy!==white)return 1;
  if(meta.id===(side==='L'?'eye_L_iris':'eye_R_iris'))return reveal(open,.26,.47);
  return reveal(open,.36,.60);
}

// Keep the solver's blink clock running. An explicit wink owns both lids
// even when they line up (onset, switching sides, reopening). If a blink
// straddles the end of a wink, discard only the rest of that same blink.
export function createWinkLids(){
  let lastL=1,lastR=1,lastAt=-Infinity,masked=false;
  let active,returnAt,returnFrom;
  const resolve=(p,action,now)=>{
    const dt=now-lastAt;
    if(!action||dt>250||dt<0||action.waking){
      masked=false;
      active=resolve.returning=undefined;
    }
    if(!action){lastAt=-Infinity;return winkLids(p);}
    const {pose,wink}=action;
    const side=wink?.side;
    // An interruption can switch the wink while the first eye is still
    // closed. Keep its lash line and mask until that eye opens again.
    if(resolve.returning===side)resolve.returning=undefined;
    if(active&&active!==side){
      returnFrom=active==='L'?lastL:lastR;
      if(returnFrom<1){resolve.returning=active;returnAt=now;}
    }
    active=side;
    if(!wink&&pose.ParamEyeLOpen<1&&pose.ParamEyeROpen<1)resolve.returning=undefined;
    if(wink||resolve.returning||action.waking||masked){
      let l=pose.ParamEyeLOpen??1,r=pose.ParamEyeROpen??1;
      masked=p.ParamEyeLOpen!==l||p.ParamEyeROpen!==r;
      if(wink?.astraOpen!=null){
        if(side==='L')l=wink.astraOpen;else r=wink.astraOpen;
      }
      if(resolve.returning){
        const open=returnFrom+(1-returnFrom)*reveal(now-returnAt,0,175);
        if(resolve.returning==='L')l=open;else r=open;
      }
      if((wink||resolve.returning)&&dt>=0&&dt<=250){
        // A repeated tap or an already closed eye must not pop back open
        // during the squeeze. Give the other eye time to reopen naturally.
        // Even with a stalled frame, show at least two intermediate lids.
        const step=Math.min(.36,dt/120);
        l=clamp(l,lastL-step,lastL+(wink?.closing&&side==='L'?0:step));
        r=clamp(r,lastR-step,lastR+(wink?.closing&&side==='R'?0:step));
        if(resolve.returning==='L'&&l===1||resolve.returning==='R'&&r===1)resolve.returning=undefined;
      }
      if(l!==p.ParamEyeLOpen||r!==p.ParamEyeROpen)p={...p,ParamEyeLOpen:l,ParamEyeROpen:r};
      if(wink?.astraOpen!=null){
        const key=side==='L'?'ParamEyeLSmile':'ParamEyeRSmile';
        const smile=.16*(1-(side==='L'?l:r));
        if(p[key]!==smile)p={...p,[key]:smile};
      }
      p=winkLids(p);
    }else p=winkLids(p,pose);
    lastL=p.ParamEyeLOpen;lastR=p.ParamEyeROpen;lastAt=now;
    return p;
  };
  resolve.winking=side=>active===side||resolve.returning===side;
  return resolve;
}

// Peeking fades in as the two lids diverge.
// Never feed these values back into physics.
export function winkLids(p,intent){
  const l=intent?.ParamEyeLOpen,r=intent?.ParamEyeROpen;
  if(Number.isFinite(l)&&Number.isFinite(r)&&l!==r&&
    (p.ParamEyeLOpen!==l||p.ParamEyeROpen!==r)){
    const u=clamp(Math.abs(l-r)/.32,0,1),w=u*u*(3-2*u);
    p={...p,ParamEyeLOpen:p.ParamEyeLOpen*(1-w)+l*w,
      ParamEyeROpen:p.ParamEyeROpen*(1-w)+r*w};
  }
  // Only the closing side needs less cheek lift.
  const gap=p.ParamEyeLOpen-p.ParamEyeROpen;
  if(!gap)return p;
  const key=gap>0?'ParamEyeRSmile':'ParamEyeLSmile';
  if(!(p[key]>.16))return p;
  const t=clamp(Math.abs(gap)/.5,0,1);
  return {...p,[key]:p[key]-(p[key]-.16)*t*t*(3-2*t)};
}
// Preserve pixel scale when cropping the bottom of the viewport.
export function trimmedView(view,ratio){
  if(ratio===1)return view;
  return {...view,zoom:view.zoom/ratio,panY:(view.panY+ratio-1)/ratio};
}
export function region(profile,u,v){
  const {eyeU,eyeV,width}=profile;
  if(v<eyeV-width*.56)return 'pat';
  if(Math.abs(u-eyeU)<width*1.32&&v<=eyeV+1.06*width){
    if(Math.abs(u-eyeU)<.155*width)return 'cheek';
    return u<eyeU?'winkLeft':'winkRight';
  }
  return 'wave';
}
// Match pixels on the drawn face, including while leaning. The iris moves
// inside the eye, so anchor to the whites, never to the moving pupil.
export function onScreen(renderer,profile){
  const {w,h,unit,view}=profile;
  function middle(id){
    const points=renderer.getPartPositions(id)?.deformed;
    if(!points?.length)return;
    let x=0,y=0;
    for(let j=0;j<points.length;j+=2){x+=points[j];y+=points[j+1];}
    return [x*2/points.length,y*2/points.length];
  }
  const a=middle('eye_R_sclera'),b=middle('eye_L_sclera');
  if(!a||!b)return profile;
  const k=view.zoom/unit;
  return {...profile,eyeU:.5+((a[0]+b[0])/2-w/2)*k+view.panX/2,
    eyeV:.5+((a[1]+b[1])/2-h/2)*k-view.panY/2,width:Math.hypot(b[0]-a[0],b[1]-a[1])*k};
}
export function proportions(renderer){
  // Sample fixed rest landmarks, independent of pupil travel, lid visibility and blink.
  function nearest(id,rx,ry){
    const part=renderer.getPartPositions(id);
    if(!part)return null;
    const {base,deformed:d}=part;
    let k=0,best=Infinity;
    for(let i=0;i<base.length;i+=2){
      const v=(base[i]-rx)**2+(base[i+1]-ry)**2;
      if(v<best){best=v;k=i;}
    }
    return [d[k],d[k+1]];
  }
  const a=nearest('eye_R_sclera',814,561),b=nearest('eye_L_sclera',914,555);
  const nose=nearest('nose_tip',865,594),mouth=nearest('mouth_closed',865,622);
  const chin=nearest('face_base',865,666),c=nearest('face_base',781,590),d=nearest('face_base',949,590);
  if(![a,b,nose,mouth,chin,c,d].every(Boolean))return null;
  const mid=[(a[0]+b[0])/2,(a[1]+b[1])/2];
  const dist=(p,q)=>+Math.hypot(p[0]-q[0],p[1]-q[1]).toFixed(3);
  return {eyeSpan:dist(a,b),nose:dist(mid,nose),mouth:dist(mid,mouth),chin:dist(mid,chin),width:dist(c,d)};
}
