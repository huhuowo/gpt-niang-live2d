import {BrowserWindow} from 'electron';
import {join} from 'node:path';

export function setupWindow(onCancel){
  const win=new BrowserWindow({
    title:'龙娘 · 首次安装',width:392,height:184,useContentSize:true,
    show:false,resizable:false,maximizable:false,autoHideMenuBar:true,backgroundColor:'#100e17',
    webPreferences:{sandbox:true,nodeIntegration:false,contextIsolation:true,
      preload:join(import.meta.dirname,'model-setup-preload.cjs')}
  });
  win.removeMenu();
  const page=win.webContents;
  let finished=false,ready=false,ratio=0;
  const alive=()=>!finished&&!win.isDestroyed()&&!page.isDestroyed();
  function finish(reason){
    if(finished)return;
    finished=true;
    if(!win.isDestroyed())win.destroy();
    if(reason)onCancel(reason);
  }
  function paint(){
    if(!ready||!alive())return;
    win.setProgressBar(ratio);
    page.send('setup:progress',ratio);
  }
  page.setWindowOpenHandler(()=>({action:'deny'}));
  page.on('will-navigate',event=>event.preventDefault());
  page.ipc.on('setup:local',event=>{
    if(alive()&&event.sender===page&&event.senderFrame===page.mainFrame)finish('local');
  });
  win.once('closed',()=>finish('quit'));
  page.once('render-process-gone',()=>finish('quit'));
  win.loadFile(join(import.meta.dirname,'model-setup.html')).then(()=>{
    if(!alive())return;
    ready=true;
    paint();
    win.show();
  }).catch(()=>finish('quit'));
  return {
    progress(done,total){
      if(!alive()||!Number.isFinite(done)||!Number.isFinite(total)||total<=0)return;
      ratio=Math.min(1,Math.max(0,done/total));
      paint();
    },
    close(){finish();}
  };
}
