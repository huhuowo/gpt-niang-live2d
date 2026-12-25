import {BrowserWindow,ipcMain,app,screen} from 'electron';
import {join} from 'node:path';
import {cpus} from 'node:os';
import koffi from 'koffi';
import {validOption,createFrameMeter} from './settings.mjs';

// Query only PIDs owned by this Electron app while its settings are open.
// Windows x64 PROCESS_MEMORY_COUNTERS_EX2.PrivateWorkingSetSize, in bytes.
// https://learn.microsoft.com/windows/win32/api/psapi/ns-psapi-process_memory_counters_ex2
function counters(){
  const kernel=koffi.load('kernel32.dll');
  const open=kernel.func('intptr_t __stdcall OpenProcess(uint32_t, int, uint32_t)');
  const close=kernel.func('int __stdcall CloseHandle(intptr_t)');
  const memory=kernel.func('int __stdcall K32GetProcessMemoryInfo(intptr_t, void *, uint32_t)');
  const times=kernel.func('int __stdcall GetProcessTimes(intptr_t, void *, void *, void *, void *)');
  const cores=cpus().length;
  const info=Buffer.alloc(96),buf=Buffer.alloc(32);
  const exit=buf.subarray(8),kernelTime=buf.subarray(16),userTime=buf.subarray(24);
  let last=new Map(),at=0;
  return ()=>{
    const now=performance.now(),next=new Map();
    let total=0,ticks=0,valid=true,complete=true;
    for(const {pid} of app.getAppMetrics()){
      const handle=open(0x1000,0,pid);
      if(!handle){valid=complete=false;continue;}
      try{
        info.fill(0);
        info.writeUInt32LE(96);
        if(memory(handle,info,96)&&info.readBigUInt64LE(80)>0n)total+=Number(info.readBigUInt64LE(80));
        else complete=false;
        if(!times(handle,buf,exit,kernelTime,userTime)){valid=false;continue;}
        const time=Number(buf.readBigUInt64LE(16)+buf.readBigUInt64LE(24));
        if(last.has(pid))ticks+=Math.max(0,time-last.get(pid));
        next.set(pid,time);
      }finally{close(handle);}
    }
    const cpu=at&&valid&&now>at?ticks/100/(now-at)/cores:null;
    at=now;last=next;
    return {memory:complete?total/1048576:null,cpu};
  };
}

// Electron can round a frameless window's dimensions up again on each
// setPosition at fractional DPI. Move our own HWND without resizing it.
const moveNative=koffi.load('user32.dll').func('int __stdcall SetWindowPos(intptr_t hwnd, intptr_t after, int x, int y, int w, int h, uint32_t flags)');
function moveOnly(box,x,y){
  const h=box.getNativeWindowHandle();
  const handle=h.length===8?h.readBigUInt64LE():h.readUInt32LE();
  const p=screen.dipToScreenPoint({x,y});
  if(!handle||!moveNative(handle,0,p.x,p.y,0,0,0x215))box.setPosition(x,y,false);
}
function position(box,area,avoid){
  const {width,height}=box.getBounds(),gap=12;
  // Frameless Win32 resize borders and fractional scaling can add a few DIPs.
  const fit=(v,start,extent,size)=>{
    const inset=Math.max(0,Math.min(8,(extent-size)/2));
    return Math.round(Math.max(start+inset,Math.min(v,start+extent-size-inset)));
  };
  const x=avoid.x+(avoid.width-width)/2,y=avoid.y+(avoid.height-height)/2;
  const choices=[[avoid.x-width-gap,y],[avoid.x+avoid.width+gap,y],
    [x,avoid.y-height-gap],[x,avoid.y+avoid.height+gap]];
  const overlap=(a,n,b,m)=>Math.max(0,Math.min(a+n,b+m+gap)-Math.max(a,b-gap));
  let best;
  for(const [left,top] of choices){
    const u=fit(left,area.x,area.width,width),v=fit(top,area.y,area.height,height);
    const cost=overlap(u,width,avoid.x,avoid.width)*overlap(v,height,avoid.y,avoid.height);
    if(!best||cost<best.cost)best={u,v,cost};
  }
  moveOnly(box,best.u,best.v);
}

export function createPanel({here,read,apply,visible,request,preview,hiddenReason,more,avoid}){
  let panel=null,timer,followup,sample,usage,latest,opening;
  let requested=false,present,retire;
  const publish=()=>{
    if(!timer||!panel||panel.isDestroyed()||!latest)return;
    panel.webContents.send('panel:stats',{...usage,...latest,reason:hiddenReason?.()});
  };
  const meter=createFrameMeter(request,frames=>{
    latest=frames;
    if(!opening)publish();
  });
  const check=e=>{
    if(!panel||panel.isDestroyed()||e.sender!==panel.webContents||e.senderFrame!==e.sender.mainFrame)
      throw Error('unavailable');
  };
  ipcMain.handle('panel:read',e=>{
    check(e);
    if(opening&&requested){resources();publish();}
    return read();
  });
  ipcMain.on('panel:ready',e=>{
    if(panel&&!panel.isDestroyed()&&e.sender===panel.webContents&&e.senderFrame===e.sender.mainFrame)opening?.();
  });
  ipcMain.on('panel:dismiss',e=>{
    if(!panel||panel.isDestroyed()||e.sender!==panel.webContents||e.senderFrame!==e.sender.mainFrame)return;
    requested=false;
    panel.hide();
    retireLater(panel);
  });
  ipcMain.handle('panel:more',e=>{
    check(e);
    if(!panel.isVisible()||typeof more!=='function')throw Error('unavailable');
    more(panel);
  });
  ipcMain.handle('panel:set',async(e,key,value)=>{
    check(e);
    if(!validOption(key,value)||read().loading)throw Error('invalid option');
    await apply(key,value);
    return read();
  });
  ipcMain.on('panel:preview',(e,key,value)=>{
    if(panel&&!panel.isDestroyed()&&e.sender===panel.webContents&&e.senderFrame===e.sender.mainFrame&&
      ['scale','bubbleScale','trim','lens'].includes(key)&&validOption(key,value)&&!read().loading)preview(key,value);
  });
  const stop=()=>{
    clearInterval(timer);clearTimeout(followup);
    timer=followup=sample=usage=latest=null;meter.reset();
  };
  function resources(){
    try{sample??=counters();usage=sample();}
    catch{usage={memory:null,cpu:null};}
  }
  function stats(){
    if(!timer||!panel||panel.isDestroyed())return;
    clearTimeout(followup);
    resources();
    meter.sample(visible());
  }
  function reset(){
    clearTimeout(followup);
    meter.reset();
    if(!timer)return;
    timer.refresh();
    meter.sample(visible());
  }
  function frames(value){
    if(!timer||!visible()||!meter.frames(value))return;
    // Establish an FPS reading soon after a new baseline, including when
    // the automatic frame limit changes while opening the settings panel.
    clearTimeout(followup);
    followup=setTimeout(stats,200);
  }
  function start(){
    if(timer||!panel)return;
    const current=timer=setInterval(stats,1000);
    meter.sample(visible());
    // Let the initial renderer request leave before binding the native counters.
    setImmediate(()=>{if(timer===current)resources();});
  }
  function retireLater(box){
    clearTimeout(retire);
    retire=setTimeout(()=>{
      if(panel===box&&!requested&&!box.isDestroyed())box.close();
    },20000);
    retire.unref();
  }
  function target(){
    const anchor=avoid?.();
    const area=(anchor?screen.getDisplayMatching(anchor):screen.getDisplayNearestPoint(screen.getCursorScreenPoint())).workArea;
    return {anchor,area,width:Math.min(490,area.width-24),height:Math.min(456,area.height-24)};
  }
  function arrange(box,{area,anchor,width,height},inactive){
    const size=box.getBounds();
    if(size.width>area.width||size.height>area.height)box.setSize(width,height,false);
    if(anchor)position(box,area,anchor);
    else if(inactive)moveOnly(box,area.x+area.width-box.getBounds().width-12,area.y+12);
    else box.center();
  }
  function open({inactive=false,prepare=false}={}){
    if(panel){
      if(prepare){
        if(!requested)retire?.refresh();
        return panel;
      }
      if(!requested){
        requested=true;clearTimeout(retire);
        arrange(panel,target(),inactive);
        panel.webContents.send('panel:change',read());
        start();
      }
      if(opening){present();return panel;}
      if(panel.isMinimized())panel.restore();
      panel.show();panel.focus();return panel;
    }
    requested=!prepare;
    const destination=target(),{area,width,height}=destination;
    panel=new BrowserWindow({title:'龙娘 · 挂件设置',width,height,
      minWidth:Math.min(width,350),minHeight:Math.min(height,318),x:area.x+12,y:area.y+8,
      frame:false,skipTaskbar:true,maximizable:false,fullscreenable:false,
      useContentSize:true,autoHideMenuBar:true,resizable:true,show:false,backgroundColor:'#181522',
      webPreferences:{sandbox:true,nodeIntegration:false,contextIsolation:true,preload:join(here,'panel-preload.cjs')}});
    panel.removeMenu();
    panel.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    panel.webContents.on('will-navigate',e=>e.preventDefault());
    panel.on('closed',()=>{clearTimeout(retire);stop();opening=present=null;panel=null;requested=false;});
    panel.on('minimize',stop);panel.on('hide',stop);
    panel.on('restore',start);panel.on('show',start);
    const box=panel;
    arrange(box,destination,inactive);
    if(inactive)box.setIgnoreMouseEvents(true);
    let painted=false,loaded=false;
    present=()=>{
      if(!requested||!painted||!loaded||panel!==box||box.isDestroyed()||!opening)return;
      opening=null;
      publish();
      const show=()=>inactive?box.showInactive():box.show();
      show();
      // SW_HIDE in STARTUPINFO can consume the first native ShowWindow.
      // Do not reopen a window the user has closed or minimized.
      if(!box.isVisible())setImmediate(()=>{
        if(panel===box&&requested&&!box.isDestroyed()&&!box.isMinimized()&&!box.isVisible())show();
      });
    };
    opening=()=>{loaded=true;present();};
    box.once('ready-to-show',()=>{
      painted=true;present();
      // If the preload failed, the page can explain the error but cannot
      // send panel:ready. Never leave that error in an invisible window.
      if(opening)setTimeout(()=>{if(panel===box)opening?.();},1000).unref();
    });
    // Establish counter baselines while the hidden window loads. Never wait
    // for a second FPS sample or resize after the panel first appears.
    box.loadFile(join(here,'panel.html')).catch(()=>{if(!box.isDestroyed())box.close();});
    if(prepare)retireLater(box);
    else start();
    return panel;
  }
  return {open,prepare:()=>open({prepare:true}),close:()=>panel?.close(),
    change(){if(panel&&!panel.isDestroyed())panel.webContents.send('panel:change',read());},
    frames,reset,
    get sampling(){return !!timer&&!opening;}
  };
}
