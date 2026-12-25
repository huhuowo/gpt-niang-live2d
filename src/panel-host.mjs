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

// Use the actual outer window size, including the platform title bar.
function position(box,area,avoid){
  const {width,height}=box.getBounds(),gap=12;
  const fit=(v,start,extent,size)=>Math.round(Math.max(start,Math.min(v,start+extent-size)));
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
  box.setPosition(best.u,best.v,false);
}

export function createPanel({here,read,apply,visible,request,preview,hiddenReason,more,avoid}){
  let panel=null,timer,followup,sample,usage,latest,opening;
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
    if(opening){resources();publish();}
    return read();
  });
  ipcMain.on('panel:ready',e=>{
    if(panel&&!panel.isDestroyed()&&e.sender===panel.webContents&&e.senderFrame===e.sender.mainFrame)opening?.();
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
  function open({inactive=false}={}){
    if(panel){
      if(opening)return panel;
      if(panel.isMinimized())panel.restore();
      panel.show();panel.focus();return panel;
    }
    const anchor=avoid?.();
    const area=(anchor?screen.getDisplayMatching(anchor):screen.getDisplayNearestPoint(screen.getCursorScreenPoint())).workArea;
    panel=new BrowserWindow({title:'龙娘 · 挂件设置',width:Math.min(398,area.width-24),height:Math.min(362,area.height-52),
      x:area.x+12,y:area.y+12,
      useContentSize:true,autoHideMenuBar:true,resizable:false,show:false,backgroundColor:'#100e17',
      webPreferences:{sandbox:true,nodeIntegration:false,contextIsolation:true,preload:join(here,'panel-preload.cjs')}});
    panel.removeMenu();
    panel.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    panel.webContents.on('will-navigate',e=>e.preventDefault());
    panel.on('closed',()=>{stop();opening=null;panel=null;});
    panel.on('minimize',stop);panel.on('hide',stop);
    panel.on('restore',start);panel.on('show',start);
    const box=panel;
    if(anchor)position(box,area,anchor);
    else if(inactive)box.setPosition(area.x+area.width-box.getBounds().width-12,area.y+12);
    else box.center();
    if(inactive)box.setIgnoreMouseEvents(true);
    let painted=false,loaded=false;
    const present=()=>{
      if(!painted||!loaded||panel!==box||box.isDestroyed()||!opening)return;
      opening=null;
      publish();
      const show=()=>inactive?box.showInactive():box.show();
      show();
      // SW_HIDE in STARTUPINFO can consume the first native ShowWindow.
      // Do not reopen a window the user has closed or minimized.
      if(!box.isVisible())setImmediate(()=>{
        if(panel===box&&!box.isDestroyed()&&!box.isMinimized()&&!box.isVisible())show();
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
    start();
    return panel;
  }
  return {open,close:()=>panel?.close(),
    change(){if(panel&&!panel.isDestroyed())panel.webContents.send('panel:change',read());},
    frames,reset,
    get sampling(){return !!timer&&!opening;}
  };
}
