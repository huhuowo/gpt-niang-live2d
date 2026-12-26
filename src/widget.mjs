import {createClicks} from './clicks.mjs';
import {createBubble} from './bubble.mjs';
import {mountPlayer} from './render.mjs';
import {portraitBubble} from './position.mjs';

// Long-lived widget. A texture/model change swaps only the WebGL canvas.
const {receive,send,load}=window.pet;
const bubble=createBubble(send);
let player,clicks,stage=document.getElementById('pet');
let geometry,pose;
function fromPlayer(kind,value,withContour=false){
  if(kind!=='offset')return send(kind,value);
  pose=value;
  // Move both layers before paint. The outline is constant; only the current
  // rectangle needs to accompany the portrait's native hit-test update.
  const card=bubble.place(portraitBubble(geometry,pose),false);
  const update=card?{...value,card}:value;
  // Position both DOM layers now. Only the native hit region needs to wait
  // for this draw's contour, which may be skipped on a slow frame.
  if(withContour)return mask=>send(kind,mask?{...update,mask}:update);
  send(kind,update);
}
const fail=e=>send('fault',String(e?.stack||e?.message||e).slice(0,720));
addEventListener('error',e=>fail(e.error||e.message));
addEventListener('unhandledrejection',e=>fail(e.reason));
addEventListener('contextmenu',e=>{e.preventDefault();send('menu');});
addEventListener('wheel',e=>{
  if(e.ctrlKey&&e.target===stage){e.preventDefault();send('scale',Math.sign(-e.deltaY));}
},{passive:false});
addEventListener('beforeunload',()=>{clicks?.destroy();player?.destroy();});

function installClicks(files){
  clicks?.destroy();
  clicks=createClicks({...files,report:files.muted?kind=>send('soundPlayed',kind):undefined});
  clicks.bind(document.body);
}
async function mount(){
  const {clicks:files,...data}=await load();
  if(player){
    player.destroy();
    const next=stage.cloneNode(false);
    stage.replaceWith(next);stage=next;
  }
  if(!clicks)installClicks(files);
  geometry=data.geometry;pose=null;
  bubble.place(geometry.bubble);
  player=mountPlayer(stage,fromPlayer,{...data,hasClicks:!!(files.press&&files.release)});
}
receive((kind,value)=>{
  if(kind==='reload'){mount().catch(fail);return;}
  if(kind==='config'){
    geometry=value;
    bubble.place(portraitBubble(geometry,pose));
  }
  if(kind==='soundPack'){installClicks(value);return;}
  if(kind==='sounds'){clicks?.enable(value);return;}
  if(kind==='bubble'){
    const delay=bubble.show(value);
    player?.update('cardLook',value&&{mode:value.mode,low:value.low===true,revision:value.revision});
    if(value?.mode!=='quote')player?.update('reactionEnd');
    else if(Object.hasOwn(value,'mood'))player?.update('reaction',{mood:value.mood,delay});
    return;
  }
  player?.update(kind,value);
});
mount().catch(fail);
