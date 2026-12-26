import {app,BrowserWindow,screen,ipcMain,Menu,Tray,nativeImage,dialog,shell,session} from 'electron';
import {existsSync,mkdirSync,readFileSync,writeFileSync,renameSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {quoteBook,readLines,layouts} from './quotes.mjs';
import {createConversation,previewQuota} from './conversation.mjs';
import {bubbleHit} from './bubble-layout.mjs';
import {defaultSize,sizePreference,initialSettings,resized} from './position.mjs';
import {locationSettings,locate,drag,docked,dockDrag,providePeek,shiftedGirl,finishGrip,inEditorBand} from './position.mjs';
import {pointAt,opaque,hitShape} from './motion.mjs';
import {createExcitement} from './excitement.mjs';
import {createStroke} from './attention.mjs';
const excitement=createExcitement(),stroke=createStroke();
let starsUntil=0;
import {createDesktop,createWindowLink,watchKeyboardIdle,createEditProbe} from './desktop.mjs';
import {cue,createTypingActivity,createTypingAvoid,quoteInterval} from './interaction.mjs';
import {createNap,createReturnGreeting} from './behavior.mjs';
import {inspectSource,loadPack} from './packs.mjs';
import {watchSignals} from './signals.mjs';
import {drainQuota,readQuota,stopQuota} from './usage.mjs';
import {harness} from './verify.mjs';
import {startupControl,hostLifetime,userStartup} from './startup.mjs';
import {features,panelState,wingRoom,startupMode,restoredSettings,timing,timingKeys} from './settings.mjs';
import {updateSummary,widgetMenu} from './menu.mjs';
import {createTrayController} from './tray.mjs';
import {createPanel} from './panel-host.mjs';

const here=dirname(fileURLToPath(import.meta.url)),root=app.getAppPath();
const updater=app.niangUpdater;
const measure=process.argv.includes('--measure'),bench=measure||process.argv.includes('--verify');
const dataRoot=join(process.env.LOCALAPPDATA,'NiangMotionLab',bench?'tests':'profile');
mkdirSync(dataRoot,{recursive:true});
app.setPath('userData',dataRoot);
app.setAppUserModelId('Niang.Motion.Lab');
app.setName('Niang Motion Lab');
if(!app.hasSingleInstanceLock()&&!app.requestSingleInstanceLock())app.exit();
const automatic=!bench&&process.argv.includes('--autostart');
let draining=false,reopen;
app.on('second-instance',(_event,args)=>{
  if(bench)return;
  if(draining){
    if(!args.includes('--autostart'))reopen='manual';
    else if(s.autoStart)reopen??='auto';
    return;
  }
  if(args.includes('--autostart')||!alive())return;
  setHidden(false);
  panel.open();
});
const saved=join(dataRoot,'options.json');
const legacy=join(process.env.LOCALAPPDATA,'GPTNiangUsage','state','settings.json');
const localModel=read(join(root,'local.json')).model||'';
function read(file){try{return JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''));}catch{return {};}}
const current=bench?{model:read(join(dirname(dataRoot),'profile','options.json')).model}:read(saved);
let startup,changingStartup=false,retiring=false,registered=false,firstLoad=true,retryAfter=0;
const shouldRetire=hostLifetime();
function launcher(){
  return startup??=startupControl({shell,root,folder:userStartup(),store:join(dirname(dataRoot),'startup'),
    compiler:join(process.env.SystemRoot,'Microsoft.NET','Framework64','v4.0.30319','csc.exe')});
}
const old=()=>locationSettings(read(legacy));
const previous=bench||current.bubbleVersion?{}:read(legacy);
const prefs=current.bubbleVersion?current:previous;
const bundled=join(root,'upstream','windows-js','assets');
const quoteLayouts=layouts(readLines(join(bundled,'quote-layouts.json')));
// The original widget's click is a single pair. Missing either file means silence.
function readPair(folder){
  try{
    const [press,release]=['press.wav','release.wav'].map(name=>readFileSync(join(folder,name)));
    if([press,release].every(f=>f.length>44&&f.toString('ascii',0,4)==='RIFF'&&f.toString('ascii',8,12)==='WAVE'))
      return {press,release};
  }catch{}
}
const clickPair=readPair(bundled);
function clickPayload(){
  return {...clickPair,volume:s.soundVolume,enabled:s.soundOn,muted:bench};
}
let s={...initialSettings(current,bench?locationSettings:old),sizeVersion:4,autoStart:current.autoStart!==false,
  autoUpdate:updater?.enabled??(current.autoUpdate!==false),mode:startupMode(current.mode,process.argv,bench),
  model:typeof current.model==='string'&&/^[a-z]:[\\/]/i.test(current.model)?current.model:
    typeof localModel==='string'&&/^[a-z]:[\\/]/i.test(localModel)?localModel:'',
  ...features(current),bubbleVersion:2,preferDiscrete:current.preferDiscrete!==false,
  showTray:current.showTray===true,bubbleTapAdvance:prefs.bubbleTapAdvance===true,
  soundOn:prefs.soundOn!==false,soundVolume:Number.isFinite(prefs.soundVolume)?Math.max(0,Math.min(prefs.soundVolume,1)):.9,
  autoQuoteEnabled:!bench&&prefs.autoQuoteEnabled===true,
  autoQuoteIntervalSeconds:Number.isInteger(prefs.autoQuoteIntervalSeconds)?Math.max(10,Math.min(86400,prefs.autoQuoteIntervalSeconds)):60,
  zoom:[1,1.94,2.25,2.6].includes(current.zoom)?current.zoom:undefined};
// Chromium chooses the process-wide GPU before the first window. A mode
// change alone cannot move existing GPU resources between adapters.
const preferDiscrete=bench?!process.argv.includes('--system-gpu'):s.preferDiscrete;
if(preferDiscrete)app.commandLine.appendSwitch('force-high-performance-gpu');
if(current.sizeVersion===3&&current.scale===.9&&current.trim===4&&current.bubbleFit==null)s.trim=3;
if(bench){s.followHost=false;s.side='right';s.anchor='right';s.right=24;s.bottom=36;}
function persist(){
  panel.change();
  if(bench)return;
  const file=saved+'.tmp';
  try{writeFileSync(file,JSON.stringify(s,null,2));renameSync(file,saved);}
  catch{warn('无法保存独立设置，本次调整只在退出前有效。');}
}
async function startupSetting(value,initial=false){
  if(changingStartup||unload)return;
  changingStartup=true;
  try{
    s.autoStart=bench?value:await (initial?launcher().restore(current.autoStart):launcher().set(value));
  }catch{
    try{s.autoStart=launcher().installed();}catch{s.autoStart=false;}
    if(!automatic||!initial)await warn('随 Codex 启动未能更改。请检查启动文件夹、同名快捷方式和 .NET Framework。');
  }finally{
    changingStartup=false;
    if(!unload)persist();
  }
}
function retireIfClosed(){
  if(retiring||bench||performance.now()<retryAfter)return;
  const eligible=s.autoStart&&s.followHost&&!manualHide&&!panel.sampling&&ready&&!changingStartup&&!loading&&!press;
  if(!shouldRetire({now:performance.now(),handle:activeHandle,eligible,exists:desktop.windowExists}))return;
  retiring=true;
  // Do not leave a resident Electron process waiting for a new Codex window.
  Promise.resolve().then(()=>launcher().waitForHost()).then(ok=>{
    if(ok&&!unload&&!activeHandle&&s.autoStart&&s.followHost)app.quit();
    else {retiring=false;retryAfter=performance.now()+30000;}
  }).catch(()=>{retiring=false;retryAfter=performance.now()+30000;});
}
const warn=message=>dialog.showMessageBox({type:'warning',title:'实时挂件',message});
const desktop=createDesktop();
let link=!bench&&process.platform==='win32'?createWindowLink():null;
let rejectedHost=0;
let installing;
let win,test,off,frame,geo,ready=false,draw=false,unload=false,manualHide=false,hostHidden=false,fullscreen=false;
let ignore=true,press=null,mask=null,card=null,music=false,lastCursor='',lastConfig='',timer,clock,packPending;
let who='',credit='',lastGood=s.model,loading=false,failed=false,work='idle',isAstra=false;
const tray=createTrayController({create:()=>new Tray(icon()),menu,toggle:()=>setHidden(!manualHide)});
function syncTray(){
  if(!bench&&!unload)tray.sync({showTray:s.showTray,paused:manualHide,failed});
}
const sampleStatus={ok:true,queryOk:true,observedAt:Date.now(),windows:[{minutes:300,used:32,remaining:68,resetsAt:Date.now()/1e3+5200},{minutes:10080,used:16,remaining:84,resetsAt:Date.now()/1e3+164000}]};
let adapter='',sampling=false;
const panel=createPanel({here,more:box=>menu(true).popup({window:box}),
  avoid:()=>draw&&alive()?surfaceBounds():null,read:()=>({...panelState(s,{music,loading,astra:isAstra,updateStatus:updater?.status}),...typing.delays(s)}),
  hiddenReason:()=>manualHide?'手动暂停':hostHidden?'等待未最小化的 Codex 窗口':fullscreen?'全屏暂隐':'隐藏停绘',
  apply:applySetting,preview:previewSize,visible:()=>ready&&(bench?win.isVisible():draw),request:id=>send('meter',id)});
const quotes=quoteBook([!bench&&readLines(join(dataRoot,'quotes.json')),
  readLines(join(root,'upstream','windows-js','assets','quotes.json'))],bench?()=>0:Math.random);
const nap=createNap(),greet=createReturnGreeting();
let lastDoze=0,headEntered=false,quietSince=0;
let activeHandle=0,lastBounds=null,bootTimer;
let hostRect=null,movingUntil=-Infinity,translate=null;
let keyboardOff=null,previewUntil=0;
let typingHost=0,offset,lastPresence=-Infinity;
const edit=createEditProbe();
function avoidanceHost(){
  return ready&&draw&&s.typingAvoid&&geo?.peek&&!press?.grab&&!previewSettings&&
    desktop.foregroundIs(activeHandle)?activeHandle:0;
}
const avoid=createTypingAvoid((h,reply)=>{
  const {x,y,width,height}=hostRect;
  edit.read(h,rect=>{
    const current=avoidanceHost()===h&&hostRect?.x===x&&hostRect.y===y&&
      hostRect.width===width&&hostRect.height===height;
    if(current&&rect===undefined)return reply(undefined);
    reply(current&&inEditorBand(rect,hostRect,frame,lastBounds??surfaceBounds(),geo));
  });
},value=>send('avoid',value),()=>edit.stop());
const typing=createTypingActivity(phase=>send('typing',{phase,side:s.side==='left'?1:-1}),
  gap=>{send('interactionGap',gap);panel.change();});
function canType(now){
  if(!s.typingGlance||!s.companion||!isAstra||!ready||!draw||nap.asleep||
     press||previewUntil||previewSettings||work!=='idle'||!scene.collapsed||
     headEntered||now<movingUntil||now<starsUntil)return false;
  const h=s.followHost?activeHandle:desktop.host()?.handle;
  if(!desktop.foregroundIs(h))return false;
  if(typingHost!==h){typing.clear();typingHost=h;}
  return true;
}
function keyboardActivity(){
  const now=performance.now();
  if(s.naps)activity();
  if(draw&&geo?.peek&&(s.idlePeek||geo.peek.pinned&&s.companion)&&now-lastPresence>250&&desktop.foregroundIs(activeHandle)){
    lastPresence=now;send('presence');
  }
  if(s.typingAvoid&&!press)avoid.activity(now,avoidanceHost());
  if(canType(now))typing.activity(now,s);
  else typing.clear();
}
function activity(){
  const sleeping=nap.asleep;
  nap.activity(performance.now());
  if(lastDoze){lastDoze=0;send('doze',0);}
  if(sleeping&&ready){lastCursor='';send('state',work);}
}
function configureNap(){
  keyboardOff?.();keyboardOff=null;
  typing.clear();
  activity();
  if(!bench&&(s.naps||s.typingAvoid||s.idlePeek||s.typingGlance&&s.companion)&&isAstra&&alive()){
    try{keyboardOff=watchKeyboardIdle(win,keyboardActivity);}catch{keyboardOff=null;}
  }
}
function snooze(){
  nap.sleep();excitement.reset();stroke.reset();send('state','sleep');
}
let lastQuote=-1,nextQuoteAt=0,lastQuota=null;
function publish(data){
  if(data?.mode==='quota'){
    data={...data,revision:scene.revision};
    // The scene has already extended its deadline. A repeat with the
    // same revision and identical rows does not need another renderer IPC.
    const key=JSON.stringify(data);
    if(!bench&&lastQuota===key)return;
    lastQuota=key;
  }else lastQuota=null;
  if(data?.mode==='quote'){
    data={...data,layout:quoteLayouts.get(data.text),revision:scene.revision};
    if(lastQuote!==scene.revision){
      lastQuote=scene.revision;
      data.mood=s.reactions&&isAstra?quotes.mood(data.text)??null:null;
    }
  }
  send('bubble',data);
}
const {scene,refresh,showCard}=createConversation({readQuota,bench,sampleStatus,settings:{bubbleTapAdvance:s.bubbleTapAdvance},quote:quotes.next,publish});
const alive=()=>!unload&&win&&!win.isDestroyed()&&!win.webContents.isDestroyed();
function send(k,v){if(alive())win.webContents.send('state',k,v);}
function toFrame(r){return {left:r.x,top:r.y,right:r.x+r.width,bottom:r.y+r.height};}
let hostScale;
function invalidateDisplay(){
  lastBounds=translate=null;
  lastShape=lastConfig='';
  link?.invalidate();
}
function hostFrame(r){
  // Both corners must use the same monitor scale, even across a DPI boundary.
  const {x,y,width,height}=r;
  hostRect={x,y,width,height};
  const dip=screen.screenToDipRect(null,hostRect);
  const scale=screen.getDisplayMatching(dip).scaleFactor;
  if(hostScale!==scale){hostScale=scale;invalidateDisplay();}
  return toFrame(dip);
}
function alignLayer(){
  if(!s.followHost||!activeHandle||link?.host)return;
  if(link&&activeHandle!==rejectedHost){
    if(link.attach(win,activeHandle)){
      translate=null;
      position();
      return;
    }
    rejectedHost=activeHandle;
  }
  desktop.alignHost(win,activeHandle);
}
function followMovement(now){
  // Reuse the pointer timer for a cheap geometry check. Window discovery,
  // fullscreen detection and idle work stay on the slower clock.
  if(!s.followHost||!activeHandle||!hostRect||press||!draw)return false;
  const r=desktop.trackedBounds(activeHandle);
  if(!r)return false;
  if(r.x!==hostRect.x||r.y!==hostRect.y||r.width!==hostRect.width||r.height!==hostRect.height){
    if(now>=movingUntil)alignLayer();
    frame=hostFrame(r);
    moveWithHost();
    movingUntil=now+140;
  }
  return now<movingUntil;
}
function getFrame(){
  hostHidden=false;
  if(s.followHost&&!bench){
    const host=desktop.host();
    if(host?.visible){
      if(activeHandle!==host.handle){
        link?.detach();lastBounds=translate=null;movingUntil=-Infinity;rejectedHost=0;
      }
      activeHandle=host.handle;
      return hostFrame(host);
    }
    hostHidden=true;activeHandle=0;
  }
  link?.detach();activeHandle=0;hostRect=translate=null;movingUntil=-Infinity;
  return toFrame(screen.getPrimaryDisplay().workArea);
}
let previewSettings=null,previewTimer;
function framing(settings){
  return isAstra&&settings.zoom!==1?settings:{...settings,trim:0,lens:1};
}
function previewSize(key,value){
  const camera=key==='trim'||key==='lens';
  if(camera&&(!isAstra||s.zoom===1))return;
  previewSettings=camera?{...s,[key]:value}:sizePreference(s,key,value);
  position();
  if(!camera&&scene.collapsed)send('bubble',previewQuota());
  clearTimeout(previewTimer);
  previewTimer=setTimeout(endPreview,1700);
}
function endPreview(){
  if(!previewSettings)return;
  clearTimeout(previewTimer);previewSettings=null;
  if(alive()){
    position();
    if(scene.collapsed)send('bubble',null);
  }
}
function surfaceBounds(){
  const physical=link?.bounds();
  return physical?screen.screenToDipRect(null,physical):win.getBounds();
}
function moveWithHost(){
  if((link?.host&&link.sameSize(hostRect))||translate?.(hostRect))lastBounds=surfaceBounds();
  else position();
}
function position(){
  // A drag is a layout preview. It must never reach saved settings through
  // startup callbacks, model reloads or destruction of the parent window.
  const effective=framing(previewSettings||(press?.placement?{...s,...press.placement}:s));
  const {wide,zoom}=view(effective);
  // Discard vertical offsets from old free-floating profiles. They must
  // never become a second floor after a scale change or reattach.
  if(!bench&&s.followHost)s.bottom=-14*s.scale;
  const layout=!bench&&s.followHost?docked(effective,frame,wide):effective;
  const next=locate(layout,frame,wide);
  Object.assign(next.geometry,{wide,zoom,wingRoom:wide&&wingRoom(effective)});
  if(!bench&&isAstra&&s.followHost&&effective.zoom!==1)
    providePeek(next,frame,s,press?.grab);
  if(press?.relayout&&next.geometry.peek?.drag)next.geometry.peek.nativeGrip=true;
  if(link?.host){
    if(!link.resize(screen.dipToScreenRect(null,next.bounds),hostRect)){
      rejectedHost=activeHandle;
      if(link.detach())win.setBounds(next.bounds,false);
    }
    lastBounds=surfaceBounds();
  }else{
    const b=win.getBounds();
    if(Object.keys(b).some(k=>Math.abs(b[k]-next.bounds[k])>=1)){
      win.setBounds(next.bounds,false);
      lastBounds=win.getBounds();
    }else lastBounds=b;
  }
  translate=link?.host?null:desktop.trackWidget(win,activeHandle,hostRect);
  const previous=geo;
  geo=next.geometry;
  const value=JSON.stringify(geo);
  if(lastConfig!==value){
    lastConfig=value;
    if(ready){
      send('config',geo);
      // A crop-only drag changes the hit map when the new offset is drawn.
      const a=previous?.girl,b=geo.girl;
      if(!press?.grab||!a||a.x!==b.x||a.y!==b.y||a.width!==b.width||a.height!==b.height||
         previous.peek?.room!==geo.peek?.room)updateRegion();
    }
  }
}
function setHidden(value){
  manualHide=value;syncTray();
  if(!value&&alive()&&ready){
    frame=getFrame();
    if(!hostHidden)position();
  }
  syncWindow();
}
function cancelPress(){
  // A capture overlay can swallow button-up. Never commit a partial drag.
  const interrupted=press?.placement||press?.relayout;
  press=null;
  if(interrupted&&!hostHidden)position();
}
function syncWindow(){
  if(!alive()||!ready||bench)return;
  fullscreen=!manualHide&&!hostHidden&&desktop.otherFullscreen(win);
  const visible=!manualHide&&!hostHidden&&!fullscreen;
  if(win.isAlwaysOnTop()!==!s.followHost)win.setAlwaysOnTop(!s.followHost);
  if(visible===draw&&win.isVisible()===visible){
    if(visible&&s.followHost)alignLayer();
    if(visible&&link?.restore(!!press))lastBounds=surfaceBounds();
    if(visible)link?.restoreInput();
    return;
  }
  draw=visible;excitement.reset();stroke.reset();desktop.setMusicEnabled(draw&&music);
  clearTimeout(timer);
  if(visible){
    lastCursor='';updateRegion();checkPointer();win.showInactive();
    if(s.followHost)alignLayer();
  }else {
    cancelPress();
    avoid.clear();link?.rememberInput();hit(false);win.hide();
  }
  if(link?.restore())lastBounds=surfaceBounds();
  if(visible)link?.restoreInput();
  send('run',visible);panel.reset();
  const eligible=s.followHost&&!manualHide&&isAstra&&s.companion&&s.glances&&s.followMouse;
  if(greet(performance.now(),visible,eligible&&(!visible||(
     !nap.asleep&&lastDoze<12&&work==='idle'&&!previewUntil&&scene.collapsed&&!panel.sampling))))send('invite');
  timer=visible?setTimeout(poll,14):null;
}
let lastShape='',regionReady=false,nearPanel=false,preparedAt=-Infinity,prepareAfter=0;
function updateRegion(){
  if(bench||!alive()||!draw||!geo||!mask||!ready)return;
  const g=offset?shiftedGirl(geo.girl,offset):geo.girl;
  const rectangles=hitShape(mask,g,geo.peek?geo.girl.y+geo.peek.room:Infinity,card);
  if(!rectangles.length){hit(false);return;}
  const key=JSON.stringify(rectangles);
  if(lastShape!==key){
    win.setShape(rectangles);
    lastShape=key;
  }
  regionReady=true;hit(true);
}
function hit(value){
  if(!value&&!bench){
    regionReady=false;
    if(lastShape){lastShape='';win.setShape([]);}
  }
  if(measure||ignore===!value)return;
  ignore=!value;
  if(ignore)win.setIgnoreMouseEvents(true,{forward:true});
  else win.setIgnoreMouseEvents(false);
}
function checkPointer(){
  if(!alive()||!draw||!geo||bench||press)return 100;
  if(followMovement(performance.now())){
    // Moving the character under the cursor is not a stroke or a shake.
    if(!regionReady&&!ignore)hit(false);
    stroke.reset();excitement.reset();headEntered=false;lastCursor='';
    return link?.host?25:7;
  }
  if(offset?.moving&&regionReady&&!ignore&&performance.now()<prepareAfter){
    stroke.reset();excitement.reset();headEntered=false;lastCursor='';return 14;
  }
  const p=screen.getCursorScreenPoint(),box=lastBounds??surfaceBounds();
  const x=p.x-box.x,y=p.y-box.y,at=pointAt(x,y,offset?shiftedGirl(geo.girl,offset):geo.girl,isAstra&&s.zoom!==1?geo:null);
  const overCard=bubbleHit(card,x,y);
  const solid=(!geo.peek||y<geo.girl.y+geo.peek.room)&&opaque(mask,at.u,at.v);
  if(!regionReady)hit(!!overCard||solid);
  const now=performance.now(),blocked=!!overCard;
  // Approach primes the panel. Keep it ready for a later right click while
  // actually hovering over her, not just while typing beside the widget.
  const near=x>=-70&&x<=box.width+70&&y>=geo.girl.y-60&&y<=box.height+30;
  if(near&&!nearPanel)prepareAfter=Math.max(prepareAfter,now+240);
  if(near&&now>=prepareAfter&&(preparedAt<prepareAfter||solid&&now-preparedAt>=5000)&&
     (!s.followHost||desktop.foregroundIs(activeHandle))){
    panel.prepare();preparedAt=now;
  }
  nearPanel=near;
  const cursor=cue(at,geo,solid,blocked,s.followMouse);
  // Moving under a stationary pointer cannot count as a stroke or a shake.
  if(offset?.moving){stroke.reset();excitement.reset();headEntered=false;lastCursor='';return 14;}
  if(!nap.asleep&&s.companion&&s.followMouse&&s.rub&&cursor.head&&!headEntered)activity();
  headEntered=cursor.head;
  if(!nap.asleep&&s.stars&&excitement.sample(at.u,at.v,geo.girl.width,now,blocked)){
    activity();stroke.reset();starsUntil=now+2300;send('stars',excitement.direction);
  }else if(!nap.asleep&&s.rub&&stroke.sample(at.u,at.v,now,!blocked&&solid&&now>starsUntil,isAstra?geo:null)){activity();send('gesture','rub');}
  // Keep hit testing while asleep. Movement alone never wakes the character.
  if(nap.asleep)return cursor.inside?22:45;
  const old=lastCursor;
  if(!old||old.inside!==cursor.inside||old.blocked!==cursor.blocked||
     s.followMouse&&(old.x!==cursor.x||old.y!==cursor.y||old.near!==cursor.near||
       old.head!==cursor.head||old.u!==cursor.u||old.v!==cursor.v)){
    send('cursor',cursor);lastCursor=cursor;quietSince=now;
  }
  if(cursor.inside||overCard)return 14;
  if(s.followMouse&&now-quietSince<1200&&s.frameLimit===60)return 15;
  const trackingNearby=(s.followMouse||s.stars)&&cursor.near;
  return trackingNearby||music||now-quietSince<1200?20:40;
}
function poll(){
  if(unload)return;
  const delay=checkPointer();
  if(music&&draw){
    const level=desktop.peak();
    if(level!==null&&level>.015)send('beat',level);
  }
  timer=draw?setTimeout(poll,delay):null;
}
function tick(){
  if(unload)return;
  if(!manualHide){
    const prev=frame,old=hostRect;
    frame=getFrame();
    const changed=(old&&hostRect&&(old.x!==hostRect.x||old.y!==hostRect.y))||!prev||prev.left!==frame.left||prev.right!==frame.right||
       prev.top!==frame.top||prev.bottom!==frame.bottom;
    // A held click can span a host resize. The next tick already sees the
    // new frame, so remember to settle the bottom edge on up or cancel.
    if(press&&changed){
      press.relayout=true;
      if(press.grab&&!hostHidden)position();
    }
    if(!hostHidden&&!press&&(!lastBounds||changed)){
      if(changed&&activeHandle&&draw)movingUntil=performance.now()+140;
      moveWithHost();
    }
  }
  syncWindow();retireIfClosed();scene.tick();
  if(previewUntil&&performance.now()>=previewUntil){previewUntil=0;activity();send('state',work);}
  if(avoid.pending)avoid.tick(performance.now(),avoidanceHost(),s.peekHold);
  if(typing.pending){
    const now=performance.now();
    if(keyboardOff&&canType(now))typing.finish(now,s);
    else typing.clear();
  }
  if(keyboardOff&&s.naps&&!nap.asleep&&ready&&draw&&work==='idle'&&!previewUntil){
    const now=performance.now(),level=Math.floor(nap.drowsiness(now)*40);
    if(level!==lastDoze){lastDoze=level;send('doze',level/40);}
    if(nap.due(now)&&scene.collapsed&&!press&&!previewSettings)snooze();
  }
  if(s.autoQuoteEnabled){
    const now=Date.now();
    const busy=nap.asleep||avoid.active||typing.active||!!previewUntil||!draw||!!previewSettings||!scene.collapsed||press||panel.sampling||work!=='idle'||lastDoze>20;
    if(!nextQuoteAt||busy)nextQuoteAt=now+quoteInterval(s.autoQuoteIntervalSeconds,offset?.resting);
    else if(now>=nextQuoteAt){nextQuoteAt=0;scene.show('quote');}
  }
  clock=setTimeout(tick,manualHide?900:draw?125:180);
}
function signal(v){
  previewUntil=0;activity();work=v;if(ready)send('state',v);
  if(v==='done')scene.show('completion',{text:'答完啦。'});
  else if(scene.mode==='completion')scene.hide();
}
// Run before creating the tray. An existing selection always wins, even if it has moved.
async function firstModel(){
  const {installDefault}=await import('./default-model.mjs');
  const {setupWindow}=await import('./model-setup.mjs');
  const folder=join(dirname(dataRoot),'models');
  while(alive()){
    const controller=new AbortController();
    installing=controller;
    let choice,progressWindow;
    try{
      const file=await installDefault(folder,{
        signal:controller.signal,
        progress(done,total){
          if(!alive()||controller.signal.aborted)return;
          progressWindow??=setupWindow(reason=>{
            choice=reason;
            controller.abort();
          });
          progressWindow.progress(done,total);
        }
      });
      return choice||file;
    }catch{
      if(choice||!alive())return choice||'quit';
    }finally{
      installing=undefined;
      progressWindow?.close();
    }
    const {response}=await dialog.showMessageBox({
      type:'warning',title:'龙娘挂件',message:'未能安装默认龙娘',
      detail:'请检查网络和可用磁盘空间，或导入已有的 LangCore 模型。已有文件不会被覆盖。',
      buttons:['重试','导入本地模型','退出'],cancelId:2
    });
    if(response!==0)return response===1?'local':'quit';
  }
  return 'quit';
}
function setSource(){
  return dialog.showOpenDialog({title:'选择 LangCore 的角色包或目录',properties:['openFile'],filters:[{name:'pack.json、rig.json、langcore.json',extensions:['json']}]});
}
async function choose(folder=false){
  const pick=folder?await dialog.showOpenDialog({title:'选择已解压的 LangCore 角色目录',properties:['openDirectory']}):await setSource();
  if(pick.canceled)return;
  try{
    const options=await inspectSource(pick.filePaths[0]);
    let index=0;
    if(options.length>1){
      const {response}=await dialog.showMessageBox({message:'选择要导入的角色',buttons:[...options.map(o=>o.name),'取消'],cancelId:options.length});
      if(response>=options.length)return;
      index=response;
    }
    await reload({model:options[index].path,zoom:undefined});
  }catch(e){await warn(e.message);}
}
async function reload(next={}){
  if(loading)return;
  loading=true;panel.change();
  if(firstLoad&&updater?.external)bootTimer=setTimeout(()=>app.niangRecover(),45000);
  let pack;
  try{pack=await loadPack(next.model||s.model);}
  catch(e){
    loading=false;panel.change();
    if(bench)throw e;
    clearTimeout(bootTimer);
    // A moved pack needs the existing import UI, not a version rollback.
    if(firstLoad&&updater?.trial&&existsSync(next.model||s.model)&&app.niangRecover())return;
    if(!ready){failed=true;syncTray();}
    if(!automatic||!firstLoad)await warn(e.message);
    return;
  }
  s={...s,...next};packPending=pack;
  who=pack.name;credit=pack.credit;
  isAstra=createHash('sha256').update(JSON.stringify(pack.rig)).digest('hex')==='ca89818277140c5ce55c7927787079b004618ac47dc72e3b658aca245452aa06';
  if(isAstra)credit='人设原案 ZipZipPipe · 模型 Sonata1015 · 个人非商业用途';
  const mounted=ready;
  ready=false;failed=false;draw=false;panel.reset();mask=null;press=null;lastCursor='';
  avoid.clear();offset=undefined;desktop.setMusicEnabled(false);hit(false);frame=getFrame();position();
  if(mounted)send('reload');
  else {card=null;win.hide();await win.loadFile(join(here,'index.html'));}
}
function change(next){s={...s,...next};frame=getFrame();position();persist();lastCursor='';syncWindow();}
function listen(){
  off?.();off=null;
  if(s.signals&&!bench)off=watchSignals(signal);
  else if(!s.signals)signal('idle');
}
async function restoreDefaults(){
  if(loading||changingStartup||!ready)throw Error('busy');
  typing.reset();
  const next=restoredSettings(s);
  if(bench)next.followHost=false;
  const wasListening=s.signals;
  // Validate and load the selected model before replacing settings on a mode change.
  if(next.mode!==s.mode){
    await reload(next);
    if(s.mode!==next.mode)throw Error('model unavailable');
  }else s=next;
  syncTray();
  press=null;previewUntil=0;lastCursor='';nextQuoteAt=0;starsUntil=0;
  excitement.reset();stroke.reset();music=false;desktop.setMusicEnabled(false);
  scene.settings.bubbleTapAdvance=false;
  send('beatOff');send('soundPack',clickPayload());
  if(!wasListening)listen();
  if(!loading){
    configureNap();frame=getFrame();position();syncWindow();
    send('features',features(s));send('state',work);persist();
  }
}
async function applySetting(key,value){
  if(previewSettings&&!['lens','trim','scale','bubbleScale'].includes(key))endPreview();
  if(key==='resetDefaults'&&value===true)return restoreDefaults();
  if(key==='autoStart')return startupSetting(value);
  if(key==='autoUpdate'){
    s.autoUpdate=value;
    updater?.enable(value);
    persist();
    return;
  }
  if(key==='showTray'){s.showTray=value===true;syncTray();persist();return;}
  if(key==='preferDiscrete'){change({preferDiscrete:value===true});return;}
  if(key==='mode'){
    if(value!==s.mode)await reload({mode:value});
    return;
  }
  if(['scale','bubbleScale','bubbleFit'].includes(key)){
    s=sizePreference(s,key,value);
    if(previewSettings)previewSettings=s;
    position();persist();return;
  }
  if(key==='zoom'){
    mask=null;hit(false);excitement.reset();stroke.reset();
    change({zoom:value||undefined});return;
  }
  if(key==='autoQuoteEnabled'||key==='autoQuoteIntervalSeconds'){nextQuoteAt=0;change({[key]:value});return;}
  if(key==='soundVolume'){
    if(Number.isFinite(value)&&value>=0&&value<=1){change({soundVolume:value});send('soundPack',clickPayload());}
    return;
  }
  if(key==='soundOn'){change({soundOn:value});send('sounds',value);return;}
  if(key==='bubbleTapAdvance'){scene.settings.bubbleTapAdvance=value;change({bubbleTapAdvance:value});return;}
  if(key==='trim'||key==='lens'){
    if(!isAstra||s.zoom===1)throw Error('requires portrait');
    if(previewSettings)previewSettings={...s,[key]:value};
    change({[key]:value});return;
  }
  if(key==='music'){
    music=value;desktop.setMusicEnabled(music&&draw);panel.change();
    if(!music)send('beatOff');
    return;
  }
  if(key==='followHost'){
    if(value!==s.followHost){
      const oldFrame=frame;s.followHost=value;
      const nextFrame=getFrame();
      change({left:s.left+oldFrame.left-nextFrame.left,right:s.right+nextFrame.right-oldFrame.right,
        bottom:s.bottom+nextFrame.bottom-oldFrame.bottom});
    }
    return;
  }
  if(key==='rhythm'||timingKeys.includes(key)){
    const current={...s,...typing.delays(s)};
    const rhythm=key==='rhythm'?value:'custom';
    Object.assign(s,timing({...current,rhythm,[key]:value}));
    typing.reset();
  }else s[key]=value;
  if(key==='typingAvoid'&&!value){avoid.clear();edit.stop();}
  if(key==='stars'){excitement.reset();starsUntil=0;}
  if(key==='rub')stroke.reset();
  if(key==='signals')listen();
  if(key==='typingGlance'||key==='companion')typing.reset();
  if(['naps','typingGlance','companion','typingAvoid','idlePeek'].includes(key))configureNap();
  if(key==='followMouse')lastCursor='';
  send('features',{...features(s),...typing.delays(s)});persist();
}
function menuCommand(name,value){
  activity();
  switch(name){
    case 'set':return applySetting(value.key,value.value);
    case 'quota':
      if(!scene.collapsed&&scene.mode==='quota')scene.hide();
      else {scene.show('quota');refresh();}
      break;
    case 'refresh':scene.refreshFromMenu();break;
    case 'quote':scene.show('quote');break;
    case 'choose':return choose(value);
    case 'legacy':return change({...old(),bubbleFit:'manual'});
    case 'defaults':
      endPreview();
      return change({...resized({...s,bubbleFit:'balanced'},defaultSize),trim:3,lens:1,...(isAstra?{zoom:undefined}:{})});
    case 'corner':return change({...locationSettings(),scale:s.scale,bubbleScale:s.bubbleScale,side:'right',anchor:'right',followHost:false});
    case 'preview':
      if(work!=='idle')break;
      previewUntil=0;
      if(value==='sleep'){previewUntil=performance.now()+5500;snooze();}
      else if(value==='stretch'){
        previewUntil=performance.now()+3200;send('state','idle');send('stretch');
      }else if(['idle','thinking','done','waiting'].includes(value)){
        if(value!=='idle')previewUntil=performance.now()+3200;
        send('state',value);
      }else{
        send('state','idle');
        if(value==='wings'&&view().wingRoom&&s.wingMotion)send('wings');
        else if(value==='invite')send('invite');
        else if(value==='stars')send('stars',1);
        else send('gesture',value);
      }
      break;
    case 'hooks':return shell.openPath(join(root,'docs','HOOKS.zh-CN.md'));
    case 'panel':return panel.open();
    case 'hide':setHidden(!manualHide);break;
    case 'about':return dialog.showMessageBox({
      title:'关于与署名',message:who,
      detail:[updateSummary(updater,app.getVersion()),credit,'独立实验版 · 非官方同人项目',
        '源自 GPT-Niang · 播放器 banana-live2d-player','代码 AGPL-3.0-only · 素材另计'].join('\n'),
    });
    case 'quit':app.quit();break;
  }
}
function menu(fromPanel=false){
  return Menu.buildFromTemplate(widgetMenu({s,who,credit,manualHide,scene,view:view(),isAstra,fromPanel,
    music,clicksAvailable:!!clickPair,legacyAvailable:existsSync(legacy),command:menuCommand}));
}

function view(settings=framing(s)){
  const wide=isAstra&&settings.zoom===undefined;
  const base=settings.zoom??(wide?2.25/1.28:isAstra?2.25:1);
  return {zoom:base*settings.lens,base,wide,wingRoom:wide&&wingRoom(settings)};
}
ipcMain.handle('load',e=>{
  if(e.sender!==win.webContents||!packPending)throw Error('no selection');
  const pack=packPending;packPending=null;
  return {pack,fastGpu:preferDiscrete,detail:bench&&process.argv.includes('--detail'),
    arrival:!(bench&&process.argv.includes('--no-arrival')),
    testVisit:bench&&process.argv.includes('--visits'),
    noMSAA:isAstra&&!(bench&&process.argv.includes('--msaa')),
    target:bench&&process.argv.includes('--fps50')?50:0,clicks:clickPayload(),geometry:geo,zoom:view().zoom,bench,mode:s.mode,astra:isAstra,features:features(s),legacy:bench&&process.argv.includes('--before')};
});
ipcMain.on('event',async(e,k,v)=>{
  if(!alive()||e.sender!==win.webContents)return;
  if(k==='meter'){
    panel.frames(v);
    if(sampling&&Number.isFinite(v.count)&&Number.isFinite(v.now)){
      const first=sampling.samples[0];
      sampling.samples.push({frames:v.count,t:v.now,low:v.low});
      if(first&&v.now-first.t>30000){
        clearInterval(sampling.timer);
        const output=join(root,'artifacts','motion-v4');
        try{
          mkdirSync(output,{recursive:true});
          writeFileSync(join(output,'live.json'),JSON.stringify({adapter,mode:s.mode,
            napReady:!!keyboardOff,hz:1000*(v.count-first.frames)/(v.now-first.t),samples:sampling.samples},null,2));
        }catch{}
        sampling=false;
      }
    }
  }
  if(bench)test.receive(k,v);
  if(k==='offset'&&ready&&Number.isFinite(v?.x)&&Number.isFinite(v.y)&&v.z>0&&v.z<=1){
    if(v.mask?.length===10816)mask=v.mask;
    if(!!v.resting!==!!offset?.resting)nextQuoteAt=0;
    offset=v.x||v.y||v.z!==1||v.moving?v:undefined;
    if(card&&v.card)card={...v.card,outline:card.outline};
    updateRegion();
    if(!press)checkPointer();
  }
  if(k==='mask'&&v?.length===10816){mask=v;updateRegion();checkPointer();}
  if(k==='card'){card=v;updateRegion();checkPointer();}
  if(k==='ready'){
    lastQuota=null;
    adapter=/^(?:NVIDIA|Intel|AMD|SwiftShader|(?:RTX|GTX)\s+\d{4})$/i.test(v.adapter)?v.adapter:'';
    loading=false;ready=true;lastGood=s.model;panel.change();
    if(bench){
      if(process.argv.includes('--current'))menu();
      if(!process.argv.includes('--sweep')&&!process.argv.includes('--pixels'))win.showInactive();
      if(measure){
        // Observe the actual host/cursor at the normal cadence. Only the animation input is scripted.
        const watch=()=>{if(!alive())return;desktop.host();clock=setTimeout(watch,win.isVisible()?175:480);};
        const pointer=()=>{
          if(!alive())return;
          const visible=win.isVisible();
          if(visible)screen.getCursorScreenPoint();
          timer=setTimeout(pointer,visible?16:450);
        };
        watch();pointer();
        if(process.argv.includes('--close-test')){
          setTimeout(()=>{if(alive())win.destroy();},64);return;
        }
      }
      test.run(v).catch(test.fail);return;
    }
    clearTimeout(bootTimer);
    if(firstLoad)updater?.ready(()=>panel.change());
    firstLoad=false;syncTray();
    configureNap();
    if(!registered){registered=true;void startupSetting(s.autoStart,true);}
    else persist();
    draw=false;frame=getFrame();if(!hostHidden)position();
    if(process.argv.includes('--live-sample')&&!sampling){
      sampling={samples:[],timer:setInterval(()=>send('meter'),1000)};
      sampling.timer.unref();
    }
    desktop.setMusicEnabled(!manualHide&&!hostHidden&&music);
    if(manualHide||hostHidden||desktop.otherFullscreen(win)){
      if(win.isVisible())link?.rememberInput();
      win.hide();send('run',false);
    }
    syncWindow();send('config',geo);send('state',work);showCard();
  }
  if(bench)return;
  if(k==='fault'&&!failed){
    if(firstLoad&&app.niangRecover?.())return;
    failed=true;loading=false;ready=false;draw=false;win.hide();panel.change();
    syncTray();
    if(automatic&&firstLoad)return;
    await warn('角色绘制失败，请检查模型和 WebGL 2 支持。可以从托盘重新导入。');
    if(lastGood&&s.model!==lastGood)reload({model:lastGood,zoom:undefined});
  }
  if(!draw&&(k==='press'||k==='drag'||k==='release'))return;
  if(press&&(k==='cancel'||k==='press'||k==='menu'))cancelPress();
  const wakingPress=k==='press'&&nap.asleep;
  if(k==='menu'||k==='press'||k==='next'||k==='engaged'){typing.clear();activity();}
  if(k==='menu')panel.open();
  if(k==='next')scene.bubbleClick();
  if(k==='refresh'&&!scene.collapsed)scene.refreshInside();
  if(k==='scale'&&!press&&[1,-1].includes(v))applySetting('scale',s.scale+v*.05);
  if(k==='press'){
    endPreview();
    const box=surfaceBounds();
    press={box,origin:s,wakingPress,cx:box.x+geo.girl.x+geo.girl.width/2+(offset?.x??0)};
    if(geo.peek){
      const g=shiftedGirl(geo.girl,offset);
      press.at={cx:box.x+g.x+g.width/2,top:box.y+g.y,z:offset?.z??1,
        temporary:avoid.active||!!offset?.temporary||(offset?.z??1)<1};
    }
    excitement.reset();stroke.reset();
  }
  if(k==='drag'&&press&&Number.isFinite(v.dx)&&Number.isFinite(v.dy)){
    const {at}=press;
    // A pure vertical preview stays on the current surface. Keep the latest
    // pointer sample for the release without sending it back to its source.
    if(at&&v.crop===true&&!press.relayout&&press.grab?.dx===v.dx&&geo.peek?.drag){
      press.grab.dy=v.dy;press.cropPending=true;
      return;
    }
    press.cropPending=false;
    if(at){press.grab={at,dx:v.dx,dy:v.dy};avoid.clear();}
    // Screen coordinates stay stable when the child HWND switches sides.
    const wide=view().wide;
    const moved=s.followHost
      ?dockDrag(press.origin,frame,wide,press.cx+v.dx)
      :drag(framing(press.origin),frame,press.box,v.dx,v.dy,wide);
    const {side,anchor,left,right,bottom}=moved;
    press.placement={side,anchor,left,right,bottom};
    position();
  }
  if(k==='release'&&press){
    // Pointer polling pauses during a press. Let the release animation finish
    // before starting a settings renderer. A real right click still opens it now.
    prepareAfter=performance.now()+1200;
    // The capture overlay may be up before the next visibility poll.
    if(desktop.otherFullscreen(win))return cancelPress();
    const justWoke=press.wakingPress,rebase=!!press.grab||!!press.relayout;
    if(press.cropPending)position();
    if(press.placement)Object.assign(s,press.placement);
    if(press.grab&&geo.peek?.drag)Object.assign(s,finishGrip(geo,press.grab,press.origin));
    press=null;
    if(rebase)position();
    if(['pat','cheek','wave','winkLeft','winkRight'].includes(v)){
      if(s.touch&&!justWoke)send('gesture',v);
      scene.characterClick();
      if(!scene.collapsed&&scene.mode==='quota')refresh();
    }else persist();
  }
});
function icon(){
  const n=32,p=Buffer.alloc(n*n*4);
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const i=(y*n+x)*4;
    if(Math.hypot(x-15.5,y-15.5)>15.5)continue;
    const star=Math.sqrt(Math.abs(x-15.5))+Math.sqrt(Math.abs(y-15.5))<3.85;
    p.set(star?[247,248,255,255]:[165,83,116,255],i);
  }
  return nativeImage.createFromBitmap(p,{width:n,height:n});
}
function shutdown(){
  if(unload)return;
  clearTimeout(bootTimer);
  unload=true;edit.stop();updater?.stop();installing?.abort();draw=ready=false;if(sampling)clearInterval(sampling.timer);
  keyboardOff?.();keyboardOff=null;
  if(link?.host&&win&&!win.isDestroyed())link.detach();
  clearTimeout(previewTimer);clearTimeout(timer);clearTimeout(clock);off?.();stopQuota();desktop.dispose();tray.dispose();
  panel.close();
}
let rebuilding=false;
function createSurface(){
  const createWidget=()=>new BrowserWindow({width:378,height:378,show:false,frame:false,transparent:true,resizable:false,
    hasShadow:false,alwaysOnTop:!bench&&!s.followHost,skipTaskbar:true,focusable:false,backgroundColor:'#00000000',
    webPreferences:{sandbox:true,nodeIntegration:false,contextIsolation:true,preload:join(here,'preload.cjs'),backgroundThrottling:false}});
  win=link&&s.followHost?link.create(desktop.host()?.handle,createWidget):createWidget();
  const surface=win;
  // Destroying a parent HWND can destroy its children without WM_CLOSE.
  // Rebuild the widget only. Keep the panel, profile and updater in this process.
  win.once('closed',()=>{
    if(unload||!link?.host||firstLoad)return shutdown();
    rebuilding=true;
    clearTimeout(clock);clearTimeout(timer);clearTimeout(previewTimer);
    keyboardOff?.();keyboardOff=null;typing.clear();avoid.clear();desktop.setMusicEnabled(false);
    previewSettings=press=mask=card=lastBounds=translate=hostRect=null;
    activeHandle=0;lastCursor=lastConfig='';ignore=true;lastShape='';regionReady=false;
    draw=ready=loading=false;
    link=createWindowLink();
    setImmediate(async()=>{
      if(unload)return;
      try{
        createSurface();
        await reload();
        if(!unload)tick();
      }catch(error){startupFailed(error);}
      finally{rebuilding=false;}
    });
  });
  win.webContents.on('render-process-gone',()=>{if(firstLoad&&!unload)app.niangRecover?.();});
  win.on('move',()=>{lastBounds=null;});
  win.on('resize',()=>{lastBounds=null;});
  win.on('close',()=>link?.detach());
  win.webContents.once('destroyed',()=>{
    if(win===surface&&!rebuilding&&!link?.host)shutdown();
  });
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  win.webContents.on('will-navigate',e=>e.preventDefault());
  win.setIgnoreMouseEvents(true,{forward:true});
}
app.on('before-quit',event=>{
  const pending=drainQuota();
  if(!pending)return shutdown();
  event.preventDefault();
  if(draining)return;
  draining=true;
  if(alive())win.hide();
  shutdown();
  // The worker bounds its own cleanup. Don't abandon a child while Windows
  // is still returning its handle. Only trust our own launch arguments.
  pending.then(()=>{
    if(reopen){
      const args=process.argv.slice(1).filter(v=>v!=='--autostart');
      if(reopen==='auto')args.push('--autostart');
      app.relaunch({args});
    }
    app.quit();
  });
});
app.on('window-all-closed',()=>{if(!rebuilding)app.quit();});
app.whenReady().then(async()=>{
  if(automatic){
    // A moved model must reach reload() so the user can re-import it from the tray.
    try{if(!s.autoStart||!s.model||!launcher().installed()){app.quit();return;}}
    catch{app.quit();return;}
  }
  session.defaultSession.setPermissionRequestHandler((_w,_p,cb)=>cb(false));
  session.defaultSession.setPermissionCheckHandler(()=>false);
  session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*','ws://*/*','wss://*/*']},(_,cb)=>cb({cancel:true}));
  screen.on('display-metrics-changed',invalidateDisplay);
  createSurface();
  if(bench){
    const output=process.argv.includes('--motion-v6')?join(root,'artifacts','motion-v6'):process.argv.includes('--motion-v5')?join(root,'artifacts','motion-v5'):process.argv.includes('--motion-v4')?join(root,'artifacts','motion-v4'):process.argv.includes('--motion-v3')?join(root,'artifacts','motion-v3'):
      process.argv.includes('--motion-v2')?join(root,'artifacts','motion-v2'):join(root,'artifacts');
    const scenario=process.argv.includes('--visits')?'visits':process.argv.includes('--social')?'social':process.argv.includes('--cost4')?'cost4':process.argv.includes('--acting-test')?'acting':process.argv.includes('--pixels')?'pixels':measure?(process.argv.includes('--panel-cost')?'panel':process.argv.includes('--reverse')?'reverse':'measure'):
      process.argv.includes('--before')?'before':process.argv.includes('--current')?'current':
      process.argv.includes('--look')?'looks':process.argv.includes('--pacing')?'pacing':'regression';
    const dir=join(output,scenario);
    test=harness({app,win,send,dir,mode:s.mode,measure,mask:()=>mask,scene,hit,desktop,panel,shutdown,card:()=>card,applySetting});
    win.webContents.on('console-message',details=>{if(details.level==='error')console.error(details.message.slice(0,500));});
  }else{
    if(!s.model&&!automatic&&!process.argv.includes('--local-only')){
      const result=await firstModel();
      if(!alive()||result==='quit'){app.quit();return;}
      if(result!=='local')s.model=result;
    }
    syncTray();
    listen();
  }
  if(s.model){
    await reload();
    if(!bench&&!automatic&&!ready&&!loading)await choose();
  }
  else if(bench)throw Error('load a local pack before testing');
  else await choose();
  if(!bench){
    if(!loading&&!ready&&!failed){app.quit();return;}
    tick();if(draw&&!timer)poll();
  }
}).catch(startupFailed);
function startupFailed(e){
  if(app.niangRecover?.())return;
  if(bench)console.error(e);
  else if(!automatic)dialog.showErrorBox('实时挂件','启动失败，请检查安装与模型目录。');
  app.exit(1);
}
