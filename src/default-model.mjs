// Only static files from a reviewed version. Model data is never shipped with the program.
import {createHash} from 'node:crypto';
import {lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile} from 'node:fs/promises';
import {dirname, join, relative, resolve} from 'node:path';
import files from './astra-files.json' with { type:'json' };

export const revision='13845c2d0b8988f794b0979861f77ff05f44cff9';
const project='Sonata1015/aigirls-live2d-usmodels';
const origins=[
  'https://raw.githubusercontent.com/'+project+'/'+revision+'/characters/astra/',
  'https://cdn.jsdelivr.net/gh/'+project+'@'+revision+'/characters/astra/'
];
const digest=data=>createHash('sha256').update(data).digest('hex');
export const cacheFolder=root=>join(resolve(root),'astra-'+revision.slice(0,12));
async function normalDir(dir){
  const stat=await lstat(dir);
  if(stat.isSymbolicLink()||!stat.isDirectory()||relative(dir,await realpath(dir)))
    throw Error('角色缓存位置无效。');
}
export async function cachedModel(root,signal){
  const dir=cacheFolder(root);
  try{
    await normalDir(dir);
    await normalDir(join(dir,'parts'));
    for(const [file,[size,sha]] of Object.entries(files)){
      signal?.throwIfAborted();
      const p=join(dir,file),s=await lstat(p);
      if(!s.isFile()||s.nlink!==1||s.size!==size||digest(await readFile(p,{signal}))!==sha)return null;
    }
    return join(dir,'pack.json');
  }catch(e){
    signal?.throwIfAborted();
    if(e.code==='ENOENT'||e.code==='ENOTDIR')return null;
    throw e;
  }
}

async function download(name,request,signal){
  const [size,sha]=files[name];
  for(let attempt=0;attempt<4;attempt++){
    signal.throwIfAborted();
    const combined=AbortSignal.any([signal,AbortSignal.timeout(18000)]);
    try{
      const r=await request(origins[attempt%origins.length]+name,{
        redirect:'error',credentials:'omit',referrerPolicy:'no-referrer',signal:combined
      });
      if(!r.ok||!r.body){
        await r.body?.cancel();
        throw Error('文件暂时不可用');
      }
      const data=Buffer.alloc(size);
      let offset=0;
      for await(const part of r.body){
        if(offset+part.length>size)throw Error('文件过长');
        data.set(part,offset);offset+=part.length;
      }
      if(offset!==size||digest(data)!==sha)throw Error('文件校验失败');
      return data;
    }catch{
      signal.throwIfAborted();
      if(attempt===3)throw Error('未能取得完整、通过校验的龙娘模型。');
      if(attempt===1)await new Promise(done=>setTimeout(done,350));
    }
  }
}

export async function installDefault(root,{request=fetch,signal,progress=()=>{}}={}){
  root=resolve(root);
  const stop=new AbortController();
  const active=AbortSignal.any([stop.signal,AbortSignal.timeout(120000),...(signal?[signal]:[])]);
  const existing=await cachedModel(root,active);
  if(existing)return existing;
  active.throwIfAborted();
  await mkdir(root,{recursive:true});
  await normalDir(root);
  const tmp=await mkdtemp(join(root,'.astra-'));
  let saved=false;
  try{
    await mkdir(join(tmp,'parts'));
    const queue=Object.keys(files);
    const total=Object.values(files).reduce((n,[length])=>n+length,0);
    let done=0;
    progress(0,total);
    const work=async()=>{
      while(queue.length){
        active.throwIfAborted();
        const name=queue.shift();
        if(!/^(?:LICENSE\.md|pack\.json|rig\.json|avatar\.png|parts\/[a-zA-Z0-9_]+\.png)$/.test(name))throw Error('角色清单无效。');
        const data=await download(name,request,active);
        active.throwIfAborted();
        await writeFile(join(tmp,name),data,{flag:'wx',signal:active});
        progress(done+=data.length,total);
      }
    };
    const workers=Array.from({length:5},work);
    try{await Promise.all(workers);}
    catch(e){stop.abort();await Promise.allSettled(workers);throw e;}
    active.throwIfAborted();
    const folder=cacheFolder(root);
    try{
      await rename(tmp,folder);
      saved=true;
      return join(folder,'pack.json');
    }catch(error){
      if(!['EEXIST','EPERM','ENOTEMPTY','EACCES'].includes(error.code))throw error;
      // Another installation may have won the race. Never replace a customized directory.
      const other=await cachedModel(root,active);
      if(other)return other;
      throw Error('已有同名缓存，请保留原文件，改用本地导入。');
    }
  }finally{
    if(!saved&&dirname(tmp)===root)await rm(tmp,{recursive:true,force:true,maxRetries:3,retryDelay:100});
  }
}
