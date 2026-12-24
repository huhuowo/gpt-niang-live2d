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

export function createPanel({here,adapter,read,apply,visible,request,preview,hiddenReason}){
  let panel=null,timer,followup,sample,usage;
  const meter=createFrameMeter(request,frames=>{
    if(!timer||!panel||panel.isDestroyed())return;
    panel.webContents.send('panel:stats',{...usage,...frames,adapter:adapter(),reason:hiddenReason?.()});
  });
  const check=e=>{
    if(!panel||panel.isDestroyed()||e.sender!==panel.webContents||e.senderFrame!==e.sender.mainFrame)
      throw Error('unavailable');
  };
  ipcMain.handle('panel:read',e=>{check(e);return read();});
  ipcMain.handle('panel:set',async(e,key,value)=>{
    check(e);
    if(!validOption(key,value)||read().loading)throw Error('invalid option');
    await apply(key,value);
    return read();
  });
  ipcMain.on('panel:preview',(e,key,value)=>{
    if(panel&&!panel.isDestroyed()&&e.sender===panel.webContents&&['scale','bubbleScale','trim','lens'].includes(key)&&validOption(key,value)&&!read().loading)preview(key,value);
  });
  const stop=()=>{
    clearInterval(timer);clearTimeout(followup);
    timer=followup=sample=usage=null;meter.reset();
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
    followup=setTimeout(()=>{if(timer)meter.sample(visible());},250);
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
      if(panel.isMinimized())panel.restore();
      panel.show();panel.focus();return panel;
    }
    const area=screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    panel=new BrowserWindow({title:'龙娘 · 挂件设置',width:460,height:Math.min(830,area.height-52),
      useContentSize:true,autoHideMenuBar:true,resizable:false,show:false,backgroundColor:'#100e17',
      webPreferences:{sandbox:true,nodeIntegration:false,contextIsolation:true,preload:join(here,'panel-preload.cjs')}});
    panel.removeMenu();
    panel.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    panel.webContents.on('will-navigate',e=>e.preventDefault());
    panel.on('closed',()=>{stop();panel=null;});
    panel.on('minimize',stop);panel.on('hide',stop);
    panel.on('restore',start);panel.on('show',start);
    const box=panel;
    if(inactive){
      box.setPosition(area.x+area.width-box.getBounds().width-12,area.y+12);
      box.setIgnoreMouseEvents(true);
    }
    box.once('ready-to-show',()=>{
      if(panel===box&&!box.isDestroyed())inactive?box.showInactive():box.show();
    });
    panel.loadFile(join(here,'panel.html'));
    return panel;
  }
  return {open,close:()=>panel?.close(),
    change(){if(panel&&!panel.isDestroyed())panel.webContents.send('panel:change',read());},
    frames,reset,
    get sampling(){return !!timer;}
  };
}
