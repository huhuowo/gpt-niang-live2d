const { contextBridge, ipcRenderer }=require('electron');
contextBridge.exposeInMainWorld('pet',{
  receive:cb=>ipcRenderer.on('state',(_,kind,value)=>cb(kind,value)),
  load:()=>ipcRenderer.invoke('load'),
  send:(kind,value)=>ipcRenderer.send('event',kind,value)
});
