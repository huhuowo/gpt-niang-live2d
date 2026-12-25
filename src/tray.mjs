// Keep the notification area quiet during normal window following. A user
// pause or a broken renderer must still leave a way to get back in.
export function createTrayController({create,menu,toggle}){
  let tray=null,closed=false,broken=false;
  function remove(){
    const item=tray;
    tray=null;
    if(item&&!item.isDestroyed())item.destroy();
  }
  function sync({showTray,paused,failed}){
    if(closed)return;
    broken=!!failed;
    if(!showTray&&!paused&&!failed){remove();return;}
    if(!tray||tray.isDestroyed()){
      const item=tray=create();
      const open=()=>{if(tray===item&&!item.isDestroyed())item.popUpContextMenu(menu());};
      item.on('right-click',open);
      item.on('click',()=>{
        if(tray!==item||item.isDestroyed())return;
        if(broken)open();else toggle();
      });
    }
    tray.setToolTip(failed?'龙娘 · 加载失败，点击重新导入角色':paused?'龙娘 · 已暂停，点击恢复':'龙娘 · 实时挂件（右键设置）');
  }
  return {sync,dispose(){closed=true;remove();}};
}
