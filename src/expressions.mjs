export const moods=['warm','proud','curious','tease','deadpan','shy','sulk'];
const smooth=x=>{const t=Math.min(1,Math.max(x,0));return t*t*(3-2*t);};
// Both a tap and a playful reply use the same quick squeeze and slower
// release. Mark the lead-in and settle too, when the lids can be level.
export function winkPose(p,side,age){
  const amount=smooth(age/150)*smooth((730-age)/270);
  p['ParamEye'+side+'Open']=1-amount;
  p['ParamEye'+side+'Smile']=.16*amount;
  if(age>=-100&&age<920)return {side,closing:age<460};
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
