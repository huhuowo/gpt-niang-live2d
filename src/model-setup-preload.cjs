const {ipcRenderer}=require('electron');
window.addEventListener('DOMContentLoaded',()=>{
  const bar=document.querySelector('progress'),percent=document.querySelector('output');
  ipcRenderer.on('setup:progress',(_,ratio)=>{
    bar.value=ratio;
    percent.textContent=Math.floor(ratio*100)+'%';
  });
  document.querySelector('button').addEventListener('click',()=>ipcRenderer.send('setup:local'),{once:true});
},{once:true});
