// Adapted from GPT-Niang windows-js/ui/widget.mjs. MIT, see ../lib/LICENSE.
// The same card accepts a quote, completion or a formatQuota result. No player dependency.
export function loadingQuota(){
  const text='正在读取订阅额度…';
  return {mode:'quota',header:'正在读取',note:'请稍候…',status:text,tooltip:text,headerTooltip:text,rows:[],low:false};
}

export function createBubble(send){
  const get=id=>document.getElementById(id);
  const card=get('card'),quota=get('quota'),quote=get('saying'),rows=get('rows');
  const svg=card.querySelector('svg'),shape=svg.querySelector('path');
  const polygon=new Path2D(shape.getAttribute('d'));
  const ctx=document.createElement('canvas').getContext('2d');
  // Resolve the two quota fonts during setup, before the first tap animation.
  ctx.font='600 12px "Microsoft YaHei UI",sans-serif';
  ctx.measureText('剩余额度 ↻');
  ctx.font='700 24px "Segoe UI",sans-serif';
  ctx.measureText('100%');
  // A transparent corner must let the application behind the bubble receive the click.
  const outline=new Uint8Array(131*86);
  for(let j=0;j<86;j++)for(let i=0;i<131;i++){
    outline[131*j+i]=+ctx.isPointInPath(polygon,25+i*2,3+j*2);
  }
  let box,mode,revision,hideTimer,switchTimer,placed;
  const scene=get('scene');
  const transitions=new WeakMap();
  function animate(el,from,to,delay,duration,scale=false){
    // Avoid forcing a style flush between each of the four opening animations.
    transitions.get(el)?.cancel();
    const frame=opacity=>scale?{opacity,scale:.7+.3*opacity}:{opacity};
    transitions.set(el,el.animate([frame(from),frame(to)],{delay,duration,fill:'both',easing:'cubic-bezier(.25,.1,.25,1)'}));
  }
  // Windows uses the same region for painting and mouse input. Finish the
  // tails with the cloud so its invisible area cannot swallow late clicks.
  const closeMs=220;
  function transition(open){
    const quick=open&&mode==='quota';
    for(const [id,delay,closeDelay] of [['near',0,70],['far',130,35],['cloud',260,0]]){
      animate(get(id),+!open,+open,open?(quick?delay/5:delay):closeDelay,quick?120:open?200:closeMs-closeDelay,true);
    }
    animate(scene,+!open,+open,open?(quick?80:360):0,quick?110:160);
  }
  function place(geometry,notify=true){
    box=geometry;
    if(card.hidden||!box)return;
    // Drag previews can arrive several times before a new pose is drawn.
    // Keep the native region and DOM at the last actually displayed position.
    const key=JSON.stringify(box);
    if(key===placed)return;
    placed=key;
    const {x,y,scale,flip,below}=box;
    card.style.transform='translate('+x+'px,'+y+'px) scale('+scale+')';
    card.classList.toggle('flip',flip);card.classList.toggle('below',below);
    const stroke=box.dots.length?box.dots[0].ry*2/(3*scale):0;
    for(const [i,d] of box.dots.entries()){
      const el=get(i?'far':'near');
      Object.assign(el.style,{left:(d.cx-d.rx-x)/scale+'px',top:(d.cy-d.ry-y)/scale+'px',
        width:(2*d.rx/scale)+'px',height:(2*d.ry/scale)+'px',borderWidth:stroke+'px'});
    }
    const rect={x,y,width:262*scale,height:172*scale,flip,dots:box.dots};
    if(notify)send('card',{...rect,outline});
    return rect;
  }
  // The outline is narrower on the first and last lines. Measure actual line
  // boxes only when changing dialogue, leaving room for the purple stroke.
  function fitQuote(width,preferred){
    const rect=card.getBoundingClientRect(),scale=rect.width/262;
    const cx=rect.left+131*scale,cy=rect.top+83*scale;
    const lines=document.createRange();
    lines.selectNodeContents(quote);
    const fits=size=>{
      quote.style.fontSize=size+'px';
      if(quote.scrollHeight>110||quote.scrollWidth>width)return false;
      for(const r of lines.getClientRects()){
        if(!r.width)continue;
        const dx=Math.max(cx-r.left,r.right-cx)/(124*scale);
        const dy=Math.max(cy-r.top,r.bottom-cy)/(75*scale);
        if(dx*dx+dy*dy>1)return false;
      }
      return true;
    };
    if(fits(preferred))return;
    // Reflow excessive manual line breaks without dropping any words.
    if(!fits(6))quote.style.whiteSpace='normal';
    let lo=6,hi=preferred-1;
    while(lo<hi){
      const mid=Math.ceil((lo+hi)/2);
      if(fits(mid))lo=mid;
      else hi=mid-1;
    }
    quote.style.fontSize=lo+'px';
  }
  let paintedQuota=null;
  function paint(data){
    const isQuota=data.mode==='quota';
    // Restarting the scene extends the timer, even if every row is unchanged.
    const key=isQuota?JSON.stringify({...data,revision:undefined}):null;
    if(isQuota&&key===paintedQuota)return;
    paintedQuota=key;
    quota.hidden=!isQuota;quote.hidden=isQuota;
    if(!isQuota){
      const fit=data.layout;
      quote.textContent=fit?.display??data.text;card.setAttribute('aria-label',data.text);
      const width=fit?.width??204;
      Object.assign(scene.style,{left:(131-width/2)+'px',top:'16px',width:width+'px',height:'134px'});
      Object.assign(quote.style,{width:width+'px',whiteSpace:fit?'pre':'pre-line',
        transform:'translate('+((fit?.dx||0)*.87)+'px,'+(fit?.dy||0)+'px)'});
      // Keep the original breaks, with breathing room around short bold lines.
      fitQuote(width,fit?Math.min(25,Math.round(fit.size*.87)):24);
    }else{
      scene.removeAttribute('style');
      card.setAttribute('aria-label',data.tooltip||data.status||'');
      get('headline').setAttribute('aria-description',data.headerTooltip||'');
      get('headline').textContent=data.header;
      rows.replaceChildren();
      for(const r of data.rows.filter(row=>row.visible)){
        const line=document.createElement('div');
        line.className='quota-row';
        line.append(get('row').content.cloneNode(true));
        line.querySelector('.row-label').textContent=r.label;
        const value=line.querySelector('.row-left');
        value.textContent=r.leftText;value.style.color=r.valueColor;
        const bar=line.querySelector('.bar');
        bar.style.width=r.bar+'%';bar.style.background=r.barColor;
        const reset=line.querySelector('.reset');
        reset.textContent=r.resetText;reset.setAttribute('aria-description',r.tooltip||'');
        if(data.note)reset.hidden=true;
        rows.append(line);
      }
      if(data.note){
        const note=document.createElement('div');
        note.className='quota-note';
        note.textContent=data.note;
        rows.append(note);
      }else if(!rows.childElementCount)rows.textContent=data.status;
    }
  }
  function show(data){
    if(!data&&!mode&&!card.hidden)return;
    clearTimeout(hideTimer);
    if(!data){
      clearTimeout(switchTimer);switchTimer=null;mode=null;
      if(card.hidden){send('card',null);return;}
      transition(false);hideTimer=setTimeout(()=>{card.hidden=true;placed=null;send('card',null);},closeMs);
      return;
    }
    const opening=!mode,changing=mode!==data.mode||switchTimer||
      (mode==='quote'&&data.revision!==revision);
    revision=data.revision;
    mode=data.mode;card.hidden=false;if(opening)place(box);
    clearTimeout(switchTimer);switchTimer=null;
    if(opening){paint(data);transition(true);}
    else if(changing){
      animate(scene,1,0,0,120);
      switchTimer=setTimeout(()=>{switchTimer=null;paint(data);animate(scene,0,1,0,160);},120);
    }else paint(data);
    return opening?(mode==='quota'?80:360):changing?120:0;
  }
  // Prepare only the static label. No account, animation or native input
  // region is requested until the user actually opens the card.
  paint(loadingQuota());
  card.onclick=e=>send(e.target.closest('#refresh')?'refresh':'next');
  return {place,show};
}
