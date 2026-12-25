const installed=/\/\.niang-updates\/[^/]+\/src\/render\.mjs$/.test(import.meta.url);
const {createPlayer,parseRigManifest,Live2DWebGLRenderer,createDefaultParams,createDefaultRenderOptions}=
  await import(installed?'../../../node_modules/banana-live2d-player/dist/index.js':'../node_modules/banana-live2d-player/dist/index.js');
import {alphaTexture,createContour} from './contour.mjs';
import {pacing} from './pacing.mjs';
import {animate,astraTextureLimits,budgets,resolution} from './motion.mjs';
import {profileFor,region,onScreen,proportions,trimmedView,blinkLine,createWinkLids} from './character.mjs';
import {arrivalGaze,createActing,createPursuit,createSway,createWings,drowsy} from './behavior.mjs';
import {createCompanionship} from './companionship.mjs';
import {createScheduler} from './scheduler.mjs';
import {createVisit,createTypingLook,watchCard,workPose,waitingFrame,previewInvite} from './interaction.mjs';
import {gestureDuration,createAttention} from './attention.mjs';
import {adaptRig,desktopMesh} from './legacy.mjs';

export function mountPlayer(stage,send,data){
const attention=createAttention(),wings=createWings();
const acting=createActing(),pursue=createPursuit(),sway=createSway(),origin={x:0,y:0};
const clock=createScheduler(),visit=createVisit(),companion=createCompanionship();
const typing=createTypingLook();
let disposed=false,features,expressUntil=-Infinity,cardLook=null,quotaAt=-Infinity,doze=0;
let startedWork=null,stretch=false,turnAt=-Infinity,lastBurst=-Infinity,invite=null;
let contour,maskDrift,profile,saver=false,intervals=[],lastFrame=0,starAt=-Infinity,wingAt=-Infinity,direction=0;

let player,mode,budget,width,height,timer,running=false,frames=0;
let state='idle',stateAt=0,gesture,gestureAt=0,pulse=0,cursor={x:0,y:0,inside:false};
let snapshot='',lastMask=-Infinity,geometry,bench=false,ready=false;
const mask=document.createElement('canvas');
mask.width=mask.height=104;
const ctx=mask.getContext('2d',{willReadFrequently:true});
const fail=e=>{clearTimeout(timer);running=false;send('fault',String(e?.stack||e?.message||e).slice(0,720));};
stage.addEventListener('webglcontextlost',e=>{e.preventDefault();if(!disposed)fail('WebGL2 context lost');});
let eyeIntent,drawnPose,stateFrame=0,motionMs=0;
const resolveLids=createWinkLids();
class SourceRenderer extends Live2DWebGLRenderer{
  shutLineY(left,x,open){
    const nativeY=super.shutLineY(left,x,open);
    if(!profile.actions.astra||!this.fLashBend||open>=1)return nativeY;
    const smile=left?this.fSmileL:this.fSmileR;
    return blinkLine(nativeY,this.lidYAt(left,x,true),smile);
  }
  deformPart(part,params,anchors,dst=part.deformedPositions){
    const start=data.detail?performance.now():0;
    super.deformPart(part,params,anchors,dst);
    if(data.detail)meshTime+=performance.now()-start;
    if(geometry.wingRoom&&profile.actions.astra)wings.pose(part,dst);
  }
  render(params,opts){
    // Player.setView clamps the compensated pan at deep crops. Keep the
    // original camera in the player and apply the crop to the viewport only.
    const view=trimmedView(profile.view,height/width);
    if(data.detail)stageStart=performance.now();
    const pose=profile.actions.astra?resolveLids(params,eyeIntent,opts.timeSec*1000):params;
    drawnPose=pose;
    super.render(pose,{...opts,...view},{width,height});
    if(data.detail)paintTime=performance.now()-stageStart;
  }
}
async function texture(bytes,limit){
  const file=new Blob([bytes]);
  // Use the decoder's high quality resize for PNG before allocating a 2D backing store.
  let bmp;
  if (limit && bytes[0]===137){
    const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    const w=view.getUint32(16),h=view.getUint32(20),s=Math.min(1,limit/Math.max(w,h));
    bmp=await createImageBitmap(file,{resizeWidth:Math.max(1,Math.round(w*s)),resizeHeight:Math.max(1,Math.round(h*s)),resizeQuality:'high'});
  }else bmp=await createImageBitmap(file);
  try{
    const s=limit?Math.min(1,limit/Math.max(bmp.width,bmp.height)):1;
    const image=document.createElement('canvas');
    image.naturalWidth=image.width=Math.max(1,Math.round(bmp.width*s));
    image.naturalHeight=image.height=Math.max(1,Math.round(bmp.height*s));
    const c=image.getContext('2d',{willReadFrequently:true});
    c.imageSmoothingQuality='high';c.drawImage(bmp,0,0,image.width,image.height);
    return image;
  }finally{bmp.close();}
}
function layout(box){
  const newView=!geometry||geometry.wide!==box.wide||geometry.zoom!==box.zoom||
    Math.abs(geometry.girl.height/geometry.girl.width-box.girl.height/box.girl.width)>.001;
  const resized=newView||geometry.girl.width!==box.girl.width||geometry.girl.height!==box.girl.height;
  if(player&&newView){
    profile=profileFor(player.getManifest(),box.zoom,profile.actions.astra,box.wide);
    cancelRead();
  }
  geometry=box;
  const {girl}=box;
  width=resolution(mode,girl.width,devicePixelRatio);
  height=Math.round(width*girl.height/girl.width);
  if(queue&&(queue.size!==width||queue.rows!==height))cancelRead();
  if(player&&resized)player.setView(profile.view);
  Object.assign(stage.style,{left:girl.x+'px',top:girl.y+'px',width:girl.width+'px',height:girl.height+'px'});
  // The normalized mask is independent of uniform character scaling.
  if(newView||!player)lastMask=-Infinity;
}
function silhouette(now,source=stage){
  ctx.clearRect(0,0,104,104);ctx.drawImage(source,0,0,104,104);
  const rgba=ctx.getImageData(0,0,104,104).data;
  const a=new Uint8Array(104*104);
  for(let i=0;i<a.length;i++)a[i]=rgba[i*4+3];
  if(bench&&contour){
    const computed=contour(trimmedView(profile.view,height/width),height/width);
    let changed=0;
    for(let i=0;i<a.length;i++)if((computed[i]>=30)!==(a[i]>=30))changed++;
    maskDrift=+(100*changed/a.length).toFixed(2);
  }
  send('mask',a);lastMask=now;
}
// Reading the WebGL canvas into a 2D canvas may wait for the whole GPU
// queue. While hovering, issue an asynchronous transfer and reuse the
// previous silhouette until WebGL reports the buffer is ready.
let queue=null;
function cancelRead(){
  if(!queue)return;
  const {gl,sync,buffer}=queue;
  if(sync)gl.deleteSync(sync);
  gl.deleteBuffer(buffer);queue=null;
}
function hoverMask(now,resolve){
  if(resolve&&!queue?.sync)return;
  const size=stage.width,rows=stage.height;
  if(queue&&(queue.size!==size||queue.rows!==rows))cancelRead();
  if(!queue){
    const gl=stage.getContext('webgl2');
    const buffer=gl.createBuffer();
    if(!buffer)return;
    const data=new Uint8Array(size*rows*4);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER,buffer);
    gl.bufferData(gl.PIXEL_PACK_BUFFER,data.byteLength,gl.STREAM_READ);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER,null);
    queue={gl,buffer,data,size,rows,sync:null};
  }
  const {gl,buffer,data,sync}=queue;
  if(sync){
    const status=gl.clientWaitSync(sync,0,0);
    // Reuse the last valid mask during a stall. A second canvas read would
    // block on the same queue, delaying the next animation frame.
    if(status===gl.TIMEOUT_EXPIRED&&now-lastMask<750)return;
    if(status===gl.TIMEOUT_EXPIRED||status===gl.WAIT_FAILED){
      cancelRead();lastMask=now;return;
    }
    gl.deleteSync(sync);queue.sync=null;
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER,buffer);
    gl.getBufferSubData(gl.PIXEL_PACK_BUFFER,0,data);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER,null);
    const alpha=new Uint8Array(104*104);
    for(let j=0;j<104;j++){
      const row=(rows-1-Math.floor((j+.5)*rows/104))*size;
      for(let i=0;i<104;i++){
        alpha[j*104+i]=data[(row+Math.floor((i+.5)*size/104))*4+3];
      }
    }
    send('mask',alpha);
    if(bench)asyncMasks++;
  }
  if(resolve||!cursor.inside||now-lastMask<135)return;
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER,buffer);
  gl.readPixels(0,0,size,rows,gl.RGBA,gl.UNSIGNED_BYTE,0);
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER,null);
  queue.sync=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
  gl.flush();lastMask=now;
}
let asyncMasks=0,steps=[],waits=[],masks=[];
const history=new Float64Array(340);
let stamp=0,measuredRate=0,epoch=0;
let slowFrames=[],prevEnd=0,meshTime=0,paintTime=0,stageStart=0;
const startAt=performance.now();let arrived;
function currentLow(now){
  const times=[];
  for(let i=1;i<Math.min(stamp,history.length);i++){
    const end=history[(stamp-i)%history.length];
    const begin=history[(stamp-i-1)%history.length];
    if(end<now-5000)break;
    times.push(end-begin);
  }
  return times.length>=50?pacing(times).low:null;
}
function draw(){
  if(!running||!player)return;
  const now=performance.now(),elapsed=now-stateAt;
  // A repeated pose gets the interaction rate without restarting the idle clock.
  const waiting=state==='waiting'&&profile.actions.astra?waitingFrame(elapsed):null;
  const {hz,dt,late,motionDt}=clock.begin(now,{motionAgeMs:waiting?.moving?elapsed:0,
    frameLimit:features.frameLimit,adaptive:features.adaptive&&!waiting?.moving,
    saver:saver&&!waiting?.moving,saverHz:budget.saver,sleeping:state==='sleep'&&elapsed>1400,
    active:now<expressUntil||state==='done'||state==='thinking'&&elapsed>=14500&&(elapsed-14500)%23800<2800});
  // Collect the previous read before queuing a fresh set of draw calls.
  if(queue?.sync)hoverMask(now,true);
  const beforeStep=bench?performance.now():now;
  if(state==='done'&&elapsed>3000){acting.interrupt(now);state='idle';}
  if(gesture&&now-gestureAt>=gestureDuration(gesture))gesture=null;
  arrived??=now;
  let goal=cursor;
  if(now-arrived<1190){
    if(!data.arrival||!profile.actions.astra||state!=='idle'||!features.followMouse||!features.companion||
       !features.glances||gesture||acting.pending||cardLook||now-starAt<2100||cursor.inside||cursor.blocked)
      arrived=-Infinity;
    else goal=arrivalGaze(cursor,now-arrived);
  }
  const sleeping=state==='sleep',target=pursue(sleeping?origin:goal,dt);
  const action=animate({state,elapsed,gesture,age:now-gestureAt,...target,pulse:sleeping?0:pulse},profile.actions);
  const reaction=acting.apply(action,now);
  const checking=state==='idle'&&features.quotaLook&&cardLook?.mode==='quota'&&!gesture&&
    now-starAt>=2100&&now-quotaAt>=0&&now-quotaAt<1950;
  if(profile.actions.astra){
    if(checking)watchCard(action,geometry,now-quotaAt,cardLook.low);
    workPose(action,state,elapsed,stretch);
  }
  pulse*=Math.exp(-dt*9);
  if(profile.actions.astra){
    if(state!=='idle'||!features.companion||!features.typingGlance||gesture||reaction||cardLook||
       invite||now-starAt<2100||cursor.blocked||cursor.head)typing.event('cancel');
    const reading=typing.apply(action,now);
    attention(action,{now,dt,state,gesture,age:now-gestureAt,starAge:now-starAt,direction,
      scripted:bench,glances:features.glances,strength:features.followStrength,interval:features.interactionGap,
      acting:!!reaction||checking||reading,bodyWeight:!features.companion||checking||reaction||reading?1:visit.value(now,dt)});
    if(sleeping)drowsy(action,elapsed);
    else if(state==='idle'&&!gesture&&!checking&&!reaction)sway.apply(action.pose,now,dt,features.followStrength);
    if(stretch&&state==='done')action.pose.ParamBodyPosY=.23*Math.sin(Math.PI*Math.min(1,elapsed/2200))**2;
    if(features.companion||invite){
      const context={now,dt,state,gesture,age:now-gestureAt,starAge:now-starAt,
        acting:!!reaction||reading,cursor,features,scripted:bench&&!data.testVisit,busy:!!cardLook,drowsiness:doze};
      const ms=invite?invite(action,context):companion.update(action,context);
      if(!ms)invite=null;
      expressUntil=ms>0?now+ms:-Infinity;
    }
  }else if(now-starAt<1900)action.pose.ParamEyeStarry=1;
  wings.update(profile.actions.astra&&geometry.wingRoom&&features.wingMotion,
    state==='done'&&stretch?'idle':state,now-wingAt,dt);
  acting.mix(action.pose,now);
  player.setCursor(action.x,action.y);
  player.clearParamOverrides();player.setParams(action.pose);
  if(data.detail)meshTime=0;
  eyeIntent=action;
  player.step(motionDt,now/1000);frames++;
  eyeIntent=null;
  // A blink may have been adjusted after the solver and before drawing.
  const p=drawnPose;
  const drawn=performance.now();
  // Never label deliberate slow idle frames as missed interactive frames.
  if(hz!==measuredRate){stamp=0;measuredRate=hz;epoch++;}
  history[stamp++%history.length]=drawn;
  if(data.detail&&lastFrame&&drawn-lastFrame>20){
    slowFrames.push([frames,drawn-lastFrame,prevEnd-lastFrame,late,drawn-beforeStep,meshTime,paintTime-meshTime]
      .map(x=>Math.round(x*100)/100));
  }
  if(bench){motionMs+=motionDt*1000;steps.push(drawn-beforeStep);waits.push(late);if(lastFrame)intervals.push(drawn-lastFrame);lastFrame=drawn;}
  // Astra's CPU contour is available before we first show the window.
  // Only screenshot checks need a synchronous readback as a reference.
  if(snapshot||lastMask<0&&!contour)silhouette(now);
  else if((cursor.inside||lastMask<0)&&contour){
    // A late draw takes priority. Keep the previous hit map for at most one more short interval.
    if(now-lastMask>=110&&(lastMask<0||drawn-now<1000/hz-4||now-lastMask>=165)){
      send('mask',contour(trimmedView(profile.view,height/width),height/width));
      lastMask=now;if(bench)asyncMasks++;
    }
  }else if(cursor.inside&&!queue?.sync)hoverMask(now,false);
  if(bench)masks.push(beforeStep-now+performance.now()-drawn);
  if(snapshot){
    const eyes=onScreen(player.renderer,profile);
    send('shot',{id:snapshot,elapsed,stateFrames:frames-stateFrame,motionMs,maskDrift,png:stage.toDataURL(),width:stage.width,height:stage.height,x:p.ParamAngleX,y:p.ParamAngleY,eyeY:p.ParamEyeBallY,
      lift:wings.lift,fold:wings.fold,state,hz,checking:!!checking,stretch,cheek:p.ParamCheek,bodyX:p.ParamBodyPosX,bodyY:p.ParamBodyPosY,bodyRoll:p.ParamBodyAngleZ,
      eyeU:eyes.eyeU,eyeV:eyes.eyeV,
      proportions:profile.actions.astra?proportions(player.renderer):null,
      reaction,star:p.ParamEyeStarry,roll:p.ParamAngleZ,rightLid:p.ParamEyeROpen,
      eye:p.ParamEyeBallX,smile:p.ParamMouthForm,lid:p.ParamEyeLOpen,gl:stage.getContext('webgl2').getError()});
    snapshot='';
  }
  if(!ready){
    ready=true;
    const gl=stage.getContext('webgl2');
    const debug=gl.getExtension('WEBGL_debug_renderer_info');
    const adapter=debug?gl.getParameter(debug.UNMASKED_RENDERER_WEBGL).replace(/NVIDIA.*?((?:RTX|GTX)\s+\d{4})/i,'$1').match(/(?:RTX|GTX)\s+\d{4}|NVIDIA|Intel|AMD|SwiftShader/i)?.[0]:undefined;
    send('ready',{initialMs:performance.now()-startAt,adapter,maskDrift,aa:gl.getContextAttributes().antialias,target:features.frameLimit,hasClicks:data.hasClicks,width:stage.width,height:stage.height,parts:player.getManifest().parts.length,dpr:devicePixelRatio,astra:profile.actions.astra,warps:player.getManifest().head9Axis?.deformers?.length||0});
  }
  const finished=performance.now(),delay=clock.delay(finished);
  if(data.detail)prevEnd=finished;
  // At 4 Hz a normal idle tick could skip most of the 380 ms opening motion.
  timer=setTimeout(draw,waiting?Math.max(1,Math.min(delay,waiting.untilNext-(finished-now))):delay);
}
function wake(ms=680){
  if(running&&clock.wake(performance.now(),ms)){clearTimeout(timer);timer=setTimeout(draw,1);}
}
// Isolated verification only. Freeze the solver and clock, then fingerprint
// the drawing buffer before Chromium discards it. Never sample the desktop.
async function checkPixels(){
  clearTimeout(timer);running=false;
  const gl=stage.getContext('webgl2'),results=[];
  const pixels=new Uint8Array(stage.width*stage.height*4);
  for(const pose of [{},{ParamAngleY:5.5,ParamAngleZ:-4,ParamEyeBallX:-.8},
      {ParamAngleY:-8.5,ParamAngleZ:4,ParamBodyPosX:.2,ParamBodyPosY:-.2},
      {ParamEyeROpen:0,ParamMouthForm:1,ParamMouthOpenY:.4},
      {ParamEyeStarry:1,ParamEyeLOpen:1,ParamEyeROpen:1,ParamCheek:.8}]){
    player.renderer.render({...createDefaultParams(),...pose},{...createDefaultRenderOptions(),timeSec:1});
    gl.readPixels(0,0,stage.width,stage.height,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    if(gl.getError()||!pixels.some(v=>v>127))throw Error('empty frame');
    const digest=await crypto.subtle.digest('SHA-256',pixels);
    results.push(Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join(''));
  }
  send('pixels',results);
}
function update(kind,value){
  if(bench&&kind==='pixels'){checkPixels().catch(fail);return;}
  if(kind==='config'){
    if(!value.wingRoom)wingAt=-Infinity;
    turnAt=-Infinity;sway.reset();visit.reset();
    layout(value);
  }
  if(kind==='features'){
    if(value.frameLimit!==features.frameLimit||value.saver!==saver||value.adaptive!==features.adaptive)stamp=0;
    if(!value.wingMotion)wingAt=-Infinity;
    if(!value.companion){companion.reset();expressUntil=-Infinity;visit.reset();}
    features=value;saver=features.saver;
    if(!features.followMouse)cursor={...cursor,x:0,y:0,head:false};
    if(!features.stars)starAt=-Infinity;
    if(!features.reactions&&acting.pending)acting.interrupt(performance.now());
    if(!features.followMouse){visit.reset();sway.reset();turnAt=-Infinity;}
    if(gesture==='rub'?!features.rub:!features.touch)gesture=null;
    wake();
  }
  if(kind==='meter'){const now=performance.now();send('meter',{id:value,epoch,hz:measuredRate,count:frames,now,low:currentLow(now)});}
  if(kind==='beatOff')pulse=0;
  const now=performance.now();
  if(kind==='reactionEnd'&&acting.pending){acting.interrupt(now);wake(220);}
  if(kind==='reaction'&&features.reactions&&profile?.actions.astra&&state==='idle'){
    const mood=typeof value==='string'?value:value?.mood;
    const delay=Math.max(value?.delay??120,starAt+2100-now,gesture?gestureAt+gestureDuration(gesture)-now:0);
    acting.quote(mood,now,delay);
    wake(mood?delay+2000:220);
  }
  if(kind==='doze')doze=value;
  if(kind==='typing'){
    typing.event(value.phase,now,value.side);
    wake(value.phase==='peek'?2150:value.phase==='return'?1620:250);
  }
  if(kind==='interactionGap')features.interactionGap=value;
  if(kind==='cardLook'){
    if(value?.mode==='quota'&&features.quotaLook&&state==='idle'&&
      (cardLook?.mode!=='quota'||value.revision!==cardLook.revision||(value.low&&!cardLook.low))){
      // Let a tap finish first. A countdown refresh must not restart a glance.
      quotaAt=Math.max(now+260,gesture?gestureAt+gestureDuration(gesture):0,starAt+2100);
      wake(quotaAt-now+2060);
    }else if(value?.mode!=='quota')quotaAt=-Infinity;
    cardLook=value;
  }
  if(kind==='cursor'){
    if(state==='idle'&&features.followMouse&&!gesture&&!value.blocked){
      if(features.companion)visit.sample(value,now);
      if(value.near&&!acting.pending&&now-starAt>2100){
        sway.sample(value,now);
        if(now===sway.lastTurn){
          if(now-turnAt<440&&now-turnAt>50&&now-lastBurst>=1650){
            lastBurst=now;
            if(geometry.wingRoom&&features.wingMotion)wingAt=now;
            if(features.companion)companion.event('shake',now);
            send('engaged');wake(1900);
          }
          turnAt=now;
        }
      }else{turnAt=-Infinity;sway.reset();}
    }else{turnAt=-Infinity;sway.reset();visit.reset();}
    if(state!=='sleep'&&(cursor.inside!==value.inside||features.followMouse&&(
      Math.abs(cursor.x-value.x)>.003||Math.abs(cursor.y-value.y)>.003||
      features.companion&&features.rub&&cursor.head!==value.head)))wake();
    cursor=value;
  }
  if(kind==='beat'&&state!=='sleep'&&value>.02){pulse=Math.max(pulse,Math.min(1,value*1.7));wake(400);}
  if(kind==='stretch'||kind==='state'&&state!==value){
    if(kind==='stretch')value='done';
    if(value==='thinking'&&startedWork===null)startedWork=now;
    stretch=value==='done'&&(kind==='stretch'||startedWork!==null&&now-startedWork>=60000);
    if(value!=='thinking'&&value!=='waiting')startedWork=null;
    acting.interrupt(now);sway.reset();visit.reset();gesture=null;starAt=turnAt=quotaAt=-Infinity;
    if(state==='sleep'&&value==='idle'&&features.companion)companion.event('wake',now);
    stateFrame=frames;motionMs=0;
    wingAt=stretch?now:-Infinity;state=value;stateAt=now;wake(state==='done'?3500:state==='sleep'?1450:1200);
  }
  if(kind==='gesture'&&state==='idle'){
    acting.interrupt(now,!!gesture||acting.pending||now-starAt<2100||now<expressUntil);
    sway.reset();turnAt=-Infinity;gesture=value;gestureAt=now;starAt=-Infinity;
    if(features.companion)companion.event(value,now);
    if(cardLook?.mode==='quota'&&now-quotaAt<1950)quotaAt=now+gestureDuration(gesture);
    wake(2000);
  }
  if(kind==='invite'&&state==='idle'&&profile?.actions.astra){
    if(features.companion)companion.event('invite',now);
    else invite=previewInvite(now);
    wake(1800);
  }
  if(kind==='wings'&&state==='idle'&&geometry.wingRoom&&features.wingMotion){wingAt=now;wake(2100);}
  if(kind==='stars'&&state==='idle'){
    if(geometry.wingRoom&&features.wingMotion&&now-wingAt>=1150)wingAt=now;
    if(features.companion)companion.event('stars',now);
    lastBurst=now;acting.interrupt(now);gesture=null;starAt=now;direction=value;wake(2500);
  }
  if(kind==='run'){
    running=!!value;clearTimeout(timer);stamp=0;epoch++;
    if(!running){
      typing.event('cancel');cancelRead();wingAt=starAt=turnAt=expressUntil=quotaAt=-Infinity;pulse=0;
      acting.clear();gesture=null;invite=null;sway.reset();visit.reset();companion.reset();
    }
    if(running){clock.reset(performance.now());draw();}
  }
  if(kind==='sample'&&bench){
    send('frames',{frames,asyncMasks,t:Date.now(),id:value,...pacing(intervals),
      step:pacing(steps),wait:pacing(waits),mask:pacing(masks),slowFrames:data.detail?slowFrames:undefined});
    slowFrames=[];
    intervals=[];lastFrame=0;steps=[];waits=[];masks=[];
  }
  if(kind==='shot'&&bench){snapshot=value;wake();}
}
let drag=null;
stage.addEventListener('pointerdown',e=>{
  if(!player||e.button!==0)return;
  stage.setPointerCapture(e.pointerId);
  const part=features.touch?region(onScreen(player.renderer,profile),e.offsetX/stage.clientWidth,e.offsetY/stage.clientWidth):'cheek';
  drag={x:e.screenX,y:e.screenY,moved:false,id:e.pointerId,part};
  send('press');
});
stage.addEventListener('pointermove',e=>{
  if(!drag||drag.id!==e.pointerId)return;
  const dx=e.screenX-drag.x,dy=e.screenY-drag.y;
  if(!drag.moved&&Math.hypot(dx,dy)<4)return;
  drag.moved=true;send('drag',{dx,dy});
});
function finish(e){
  if(!drag)return;
  const {moved,part}=drag;drag=null;
  send('release',!moved&&e.type==='pointerup'?part:null);
}
for(const type of ['pointerup','lostpointercapture','pointercancel'])stage.addEventListener(type,finish);
async function start(){
  mode=data.mode;budget=budgets[mode];bench=data.bench;
  if(bench&&data.target)data.features.frameLimit=data.target;
  // Every render clears the canvas and every readback is issued inside draw().
  // Astra uses alpha-edged textures. At widget size its mesh does not
  // need an additional multisample buffer. Other packs retain MSAA.
  stage.getContext('webgl2',{alpha:true,antialias:!data.noMSAA,stencil:true,
    powerPreference:data.fastGpu?'high-performance':'default',
    premultipliedAlpha:true,preserveDrawingBuffer:false,depth:false});
  layout(data.geometry);
  const cache=new Map(),pack=data.pack;
  data.pack=null;
  const rig=data.astra?desktopMesh(pack.rig,mode):pack.rig;
  const manifest=parseRigManifest(data.legacy?pack.rig:adaptRig(rig),'custom');
  const images=pack.assets;
  profile=profileFor(manifest,data.zoom,data.astra&&!data.legacy,geometry.wide);
  features=data.features;saver=features.saver;
  // The renderer uploads one texture per part, even for shared files.
  // Only the six permanently disabled Astra overlays get a transparent tile.
  // A visible sibling using the same src must keep its original pixels.
  const astra=profile.actions.astra;
  const limits=astra&&mode==='full'?astraTextureLimits(rig.parts):null;
  function loadImage(key){
    if(cache.has(key))return cache.get(key);
    if(key===''){
      const tile=document.createElement('canvas');
      tile.width=tile.height=tile.naturalWidth=tile.naturalHeight=1;
      cache.set(key,Promise.resolve(tile));
    }else{
      if(!Object.hasOwn(images,key))throw Error('missing local texture');
      cache.set(key,texture(images[key],limits?.get(key)??budget.texture));
      delete images[key];
    }
    return cache.get(key);
  }
  try{
    player=await createPlayer(stage,{
      manifest,renderConfig:pack.render,renderer:new SourceRenderer(stage),autoPlay:false,
      cursorFollow:false,autoBlink:true,autoBreath:true,view:profile.view,
      resolveAssetUrl:(src,part)=>astra&&part.visible===false&&part.angleOpacity?.y?.fadeInStart>=8.2?'':src,
      loadImage,onError:fail
    });
    if(disposed){player.destroy();return;}
    if(limits){
      // In player 0.18, sampling at import reads full-size alpha maps for
      // optional triangle pruning. Enable the same shader after upload so
      // the small desktop meshes don't need those temporary pixel copies.
      const sampling={mipBias:-1.5};
      for(const part of player.renderer.parts)part.sampling=sampling;
    }
    if(astra){
      const textures=new Map();
      for(const [key,image] of cache)if(key)textures.set(key,alphaTexture(await image));
      contour=createContour(manifest,textures,player.renderer);
    }
  }finally{
    // GPU mipmaps, mesh and contour are independent now. Do not wait for
    // the next GC, even when another pending decode failed during import.
    for(const promise of cache.values())promise.then(canvas=>{canvas.width=canvas.height=0;},()=>{});
    cache.clear();
    for(const key of Object.keys(images))delete images[key];
  }
  if(!player.getManifest()?.parts.length)throw Error('empty model');
  running=true;clock.reset(performance.now());draw();
}
start().catch(fail);
return {update,destroy(){
  disposed=true;running=false;
  clearTimeout(timer);cancelRead();player?.destroy();
}};
}
