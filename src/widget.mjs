import {createClicks} from './clicks.mjs';
import {createBubble} from './bubble.mjs';
import {mountPlayer} from './render.mjs';

// Long-lived widget. A texture/model change swaps only the WebGL canvas.
const {receive,send,load}=window.pet;
const bubble=createBubble(send);
let player,clicks,stage=document.getElementById('pet');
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
  bubble.place(data.geometry.bubble);
  player=mountPlayer(stage,send,{...data,hasClicks:!!(files.press&&files.release)});
}
receive((kind,value)=>{
  if(kind==='reload'){mount().catch(fail);return;}
  if(kind==='config')bubble.place(value.bubble);
  if(kind==='cardPosition'){bubble.place(value);return;}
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
