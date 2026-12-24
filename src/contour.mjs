// Rasterize only alpha at the size used for pointer hit tests. Reuse the
// player's posed vertices, so a busy GPU cannot block the next mouse event.
const N=104;
export function alphaTexture(image){
  const canvas=document.createElement('canvas');
  const k=Math.min(1,240/Math.max(image.width,image.height));
  const w=canvas.width=Math.max(1,Math.round(image.width*k));
  const h=canvas.height=Math.max(1,Math.round(image.height*k));
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  ctx.drawImage(image,0,0,w,h);
  const pixels=ctx.getImageData(0,0,w,h).data;
  canvas.width=canvas.height=0;
  const alpha=new Uint8Array(w*h);
  for(let i=0;i<alpha.length;i++)alpha[i]=pixels[i*4+3];
  return {w,h,alpha};
}
export function createContour(manifest,textures,renderer){
  const layers=[];
  for(const {id,src,bounds:b} of manifest.parts){
    const tex=textures.get(src),points=renderer.getPartPositions(id);
    const tris=renderer.getPartTriangles(id);
    if(!tex||!points||!tris)continue;
    const {base}=points;
    const uv=new Float32Array(base.length);
    for(let i=0;i<base.length;i+=2){
      uv[i]=(base[i]-b.x)*tex.w/b.w;
      uv[i+1]=(base[i+1]-b.y)*tex.h/b.h;
    }
    layers.push({id,uv,tris,tex,screen:new Float32Array(base.length)});
  }
  const {canvasWidth:w,canvasHeight:h}=manifest;
  if(!layers.length)return null;
  return function sample(view,ratio){
    const out=new Uint8Array(N*N);
    const sy=N*view.zoom*Math.min(1/(ratio*w),1/h),sx=sy*ratio;
    const ox=(N*(1+view.panX)-w*sx-1)/2,oy=(N*(1-view.panY)-h*sy-1)/2;
    for(const {id,uv,tris,tex,screen} of layers){
      const opacity=renderer.getPartLiveOpacity(id);
      if(!(opacity>.03))continue;
      const p=renderer.getPartPositions(id).deformed;
      let l=Infinity,r=-Infinity,t=Infinity,b=-Infinity;
      for(let i=0;i<p.length;i+=2){
        const x=screen[i]=p[i]*sx+ox,y=screen[i+1]=p[i+1]*sy+oy;
        l=Math.min(x,l);r=Math.max(x,r);t=Math.min(y,t);b=Math.max(y,b);
      }
      if(l>=N||t>=N||r<0||b<0)continue;
      fill(out,screen,tris,uv,tex,opacity);
    }
    return out;
  };
}
function fill(out,p,tris,uv,{alpha,w,h},opacity){
  for(let i=0;i<tris.length;i+=3){
    const a=2*tris[i],b=2*tris[i+1],c=2*tris[i+2];
    const x=p[a],y=p[a+1],u=p[b],v=p[b+1],s=p[c],t=p[c+1];
    const l=Math.max(0,Math.ceil(Math.min(x,u,s))),r=Math.min(N-1,Math.max(x,u,s));
    if(l>r)continue;
    const top=Math.max(0,Math.ceil(Math.min(y,v,t))),bottom=Math.min(N-1,Math.max(y,v,t));
    if(top>bottom)continue;
    const det=(u-x)*(t-y)-(s-x)*(v-y);
    if(Math.abs(det)<1e-6)continue;
    for(let j=top;j<=bottom;j++)for(let k=l;k<=r;k++){
      const at=j*N+k;
      if(out[at]>=30)continue;
      const f=((k-x)*(t-y)-(j-y)*(s-x))/det;
      const g=((j-y)*(u-x)-(k-x)*(v-y))/det;
      if(f<-.0001||g<-.0001||f+g>1.0001)continue;
      const tx=Math.min(w-1,Math.max(0,Math.floor(uv[a]*(1-f-g)+uv[b]*f+uv[c]*g)));
      const ty=Math.min(h-1,Math.max(0,Math.floor(uv[a+1]*(1-f-g)+uv[b+1]*f+uv[c+1]*g)));
      out[at]=Math.max(out[at],alpha[ty*w+tx]*opacity);
    }
  }
}
