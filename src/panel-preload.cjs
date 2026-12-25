const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('settings',{
  ready:()=>ipcRenderer.send('panel:ready'),
  dismiss:()=>ipcRenderer.send('panel:dismiss'),
  more:()=>ipcRenderer.invoke('panel:more'),
  preview:(key,value)=>ipcRenderer.send('panel:preview',key,value),
  read:()=>ipcRenderer.invoke('panel:read'),
  set:(key,value)=>ipcRenderer.invoke('panel:set',key,value),
  onChange:cb=>ipcRenderer.on('panel:change',(_,state)=>cb(state)),
  onStats:cb=>ipcRenderer.on('panel:stats',(_,stats)=>cb(stats))
});
