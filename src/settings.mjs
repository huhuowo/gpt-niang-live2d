import {defaultSize,resized} from './position.mjs';

// Only copy public controls across the panel boundary. Never expose paths or account data.
const toggles=['stars','rub','touch','glances','reactions','signals','followMouse','naps','companion','wingMotion','quotaLook'];
const peekDefaults={
  typingAvoid:true,idlePeek:false,peekPosition:0,peekHeight:100,peekSpeed:650,peekHold:3,peekIdle:15,
  expressionChance:55,expressionStrength:100,expressionStyle:'natural'
};
const integerRanges={
  peekPosition:[-100,100],peekHeight:[55,140],peekSpeed:[250,1400],peekIdle:[3,120],
  expressionChance:[0,100],expressionStrength:[0,150]
};
const rhythms={calm:[3,1.5,45],lively:[2,1,20],quiet:[5,2,90]};
export const timingKeys=['typingDelay','returnDelay','interactionGap'];
export function timing(raw={}){
  const rhythm=validOption('rhythm',raw.rhythm)?raw.rhythm:'auto';
  const values=rhythm==='custom'?timingKeys.map((k,i)=>validOption(k,raw[k])?raw[k]:rhythms.calm[i])
    :rhythms[rhythm]??rhythms.calm;
  return {rhythm,...Object.fromEntries(timingKeys.map((k,i)=>[k,values[i]]))};
}
// Keep historical benchmark runs on their original baseline. User launches default to full.
export function startupMode(saved,args=[],benchmark=false){
  if(args.includes('--full'))return 'full';
  if(args.includes('--lite')||benchmark)return 'lite';
  return saved==='lite'?'lite':'full';
}
export function features(raw={}){
  const values=Object.fromEntries(toggles.map(k=>[k,raw[k]!==false]));
  for(const [key,fallback] of Object.entries(peekDefaults))values[key]=validOption(key,raw[key])?raw[key]:fallback;
  Object.assign(values,timing(raw),{typingGlance:typeof raw.typingGlance==='boolean'?raw.typingGlance:raw.naps!==false});
  return {...values,followStrength:validOption('followStrength',raw.followStrength)?raw.followStrength:1.1,lens:validOption('lens',raw.lens)?raw.lens:1,trim:validOption('trim',raw.trim)?raw.trim:3,frameLimit:raw.frameLimit===50?50:60};
}
export function restoredSettings(s){
  const {saver,adaptive,idleMode,peekMode,...current}=s;
  return resized({...current,...features(),mode:startupMode(),bubbleFit:'balanced',zoom:undefined,
    preferDiscrete:true,followHost:true,showTray:false,bubbleTapAdvance:false,soundOn:true,soundVolume:.9,
    autoQuoteEnabled:false,autoQuoteIntervalSeconds:60},defaultSize,true);
}
export function wingRoom({lens=1,trim=3}){return lens<=1&&trim<=6;}
export function panelState(s,{music,loading,astra,updateStatus}){
  return {...features(s),mode:s.mode,scale:s.scale,followHost:s.followHost,autoStart:s.autoStart!==false,
    autoUpdate:s.autoUpdate!==false,updateStatus:typeof updateStatus==='string'?updateStatus:'',
    showTray:s.showTray===true,bubbleScale:s.bubbleScale??s.scale,bubbleFit:s.bubbleFit??'balanced',
    whole:s.zoom===1,zoom:s.zoom??(astra?0:1),music,loading,astra};
}
export function validOption(key,value){
  if(key==='typingAvoid'||key==='idlePeek')return typeof value==='boolean';
  if(key==='expressionStyle')return ['natural','playful','calm'].includes(value);
  if(key==='peekHold')return Number.isFinite(value)&&value>=1&&value<=12;
  if(typeof key==='string'&&Object.hasOwn(integerRanges,key)){
    const [min,max]=integerRanges[key];
    return Number.isInteger(value)&&value>=min&&value<=max;
  }
  if(key==='typingGlance')return typeof value==='boolean';
  if(key==='rhythm')return ['auto','custom','lively','calm','quiet'].includes(value);
  if(key==='typingDelay')return Number.isFinite(value)&&value>=1.5&&value<=6;
  if(key==='returnDelay')return Number.isFinite(value)&&value>=.7&&value<=3;
  if(key==='interactionGap')return Number.isInteger(value)&&value>=10&&value<=120;
  if(key==='zoom')return [0,1,1.94,2.25,2.6].includes(value);
  if(key==='bubbleFit')return ['balanced','equal','manual'].includes(value);
  if(key==='frameLimit')return value===50||value===60;
  if(key==='followStrength')return Number.isFinite(value)&&value>=0&&value<=1.2;
  if(key==='trim')return Number.isInteger(value)&&value>=0&&value<=50;
  if(key==='lens')return Number.isFinite(value)&&value>=.75&&value<=1.3;
  if(key==='resetDefaults')return value===true;
  if(key==='mode')return value==='lite'||value==='full';
  if(key==='scale'||key==='bubbleScale')return Number.isFinite(value)&&value>=.5&&value<=2;
  return [...toggles,'music','followHost','autoStart','autoUpdate','showTray'].includes(key)&&typeof value==='boolean';
}
export function createRate(){
  let last=null;
  return (n,now,epoch=0,hz=0)=>{
    if(!Number.isSafeInteger(n)||n<0||!Number.isFinite(now))return null;
    // Equal target rates can still be separated by a hide or a brief change in target rate.
    // Never drop a long interval just because the renderer was late.
    const same=last&&last.epoch===epoch&&last.hz===hz;
    const fps=same&&now>last.now&&n>=last.n?(n-last.n)*1000/(now-last.now):null;
    last={n,now,epoch,hz};
    return fps;
  };
}

// Keep request IDs unique across minimization, reload and reopening. A
// diagnostic meter request from another consumer must not affect the panel.
export function createFrameMeter(request,publish){
  let serial=0,pending=0,rate=null;
  function reset(){
    pending=0;rate=null;
  }
  function sample(visible){
    if(!visible){
      reset();publish({visible:false,fps:0,low:null});
      return;
    }
    if(!rate||pending)publish({visible:true,fps:null,low:null});
    rate??=createRate();
    pending=++serial;
    request(pending);
  }
  function frames(value){
    if(!pending||value?.id!==pending)return false;
    pending=0;
    const {count,now,epoch,hz,low}=value;
    if(!Number.isSafeInteger(epoch)||!Number.isFinite(hz)||hz<=0||
       !Number.isSafeInteger(count)||count<0||!Number.isFinite(now)){
      reset();publish({visible:true,fps:null,low:null});
      return false;
    }
    const fps=rate(count,now,epoch,hz);
    publish({visible:true,fps,low:Number.isFinite(low)&&low>=0?low:null});
    return fps===null;
  }
  return {sample,frames,reset};
}
