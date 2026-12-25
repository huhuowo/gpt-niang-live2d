import {createHash} from 'node:crypto';

const project='huhuowo/gpt-niang-live2d';
const latest='https://api.github.com/repos/'+project+'/releases/latest';
const downloads=new Set(['release-assets.githubusercontent.com','objects.githubusercontent.com',
  'github-releases.githubusercontent.com']);
const maxPackage=4*1024*1024;
const valid=v=>typeof v==='string'&&/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(v);

export function newer(version,current){
  if(!valid(version)||!valid(current))return false;
  const a=version.split('.'),b=current.split('.');
  for(let i=0;i<3;i++){
    if(a[i].length!==b[i].length)return a[i].length>b[i].length;
    if(a[i]!==b[i])return a[i]>b[i];
  }
  return false;
}

function discard(body){body?.cancel().catch(()=>{});}

async function readLimited(response,limit,signal){
  const declared=response.headers.get('content-length');
  if(!response.body||(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>limit))){
    discard(response.body);
    throw Error('更新内容为空或超过大小限制。');
  }
  // Enforce the limit while streaming, even for chunked or compressed HTTP responses.
  const reader=response.body.getReader(),buffer=Buffer.alloc(limit);
  const cancel=()=>discard(reader);
  signal.addEventListener('abort',cancel,{once:true});
  let length=0;
  try{
    for(;;){
      signal.throwIfAborted();
      const {done,value}=await reader.read();
      signal.throwIfAborted();
      if(done)return Buffer.from(buffer.subarray(0,length));
      if(value.byteLength>limit-length)throw Error('更新内容超过大小限制。');
      buffer.set(value,length);
      length+=value.byteLength;
    }
  }catch(error){
    cancel();
    throw error;
  }finally{
    signal.removeEventListener('abort',cancel);
    reader.releaseLock();
  }
}

function downloadTarget(location){
  let url;
  try{url=new URL(location);}catch{}
  if(!url||url.protocol!=='https:'||url.port||url.username||url.password||url.hash||
    !downloads.has(url.hostname))throw Error('更新包跳转地址无效。');
  return url.href;
}

async function request(url,fetchImpl,signal,metadata){
  for(let redirects=0;;redirects++){
    signal.throwIfAborted();
    let response;
    try{
      response=await fetchImpl(url,{
        redirect:'manual',credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store',signal,
        headers:{'User-Agent':'Niang-Motion-Lab-Updater','Accept-Encoding':'identity',
          Accept:metadata?'application/vnd.github+json':'application/octet-stream'}
      });
    }catch{
      signal.throwIfAborted();
      throw Error('无法连接 GitHub 更新服务。');
    }
    if(signal.aborted){discard(response.body);signal.throwIfAborted();}
    if(response.redirected||(response.url&&response.url!==url)){
      discard(response.body);
      throw Error('更新来源发生意外变化。');
    }
    if(response.status===200)return readLimited(response,metadata?1024*1024:maxPackage,signal);
    discard(response.body);
    if(metadata&&response.status===404)return null;
    if(metadata||redirects>=3||![301,302,303,307,308].includes(response.status))
      throw Error('GitHub 更新请求失败 (HTTP '+response.status+')。');
    url=downloadTarget(response.headers.get('location'));
  }
}

async function check(current,fetchImpl,signal){
  const data=await request(latest,fetchImpl,signal,true);
  if(!data)return null;
  let release;
  try{release=JSON.parse(data.toString('utf8'));}catch{throw Error('无法读取 GitHub 版本信息。');}
  if(release?.draft!==false||release.prerelease!==false||typeof release.tag_name!=='string'||
    !release.tag_name.startsWith('v'))return null;
  const version=release.tag_name.slice(1);
  if(!newer(version,current))return null;
  const name='niang-runtime-'+version+'.json.gz';
  const url='https://github.com/'+project+'/releases/download/v'+version+'/'+name;
  const assets=Array.isArray(release.assets)?release.assets.filter(a=>a?.name===name):[];
  if(assets.length!==1)throw Error('正式版缺少唯一的运行时更新包。');
  const asset=assets[0];
  if(asset.browser_download_url!==url)throw Error('更新包来源或路径无效。');
  if(asset.size!==undefined&&(!Number.isSafeInteger(asset.size)||asset.size<=0||asset.size>maxPackage))
    throw Error('更新包大小无效。');
  if(typeof asset.digest!=='string'||!/^sha256:[a-f0-9]{64}$/i.test(asset.digest))
    throw Error('GitHub 未提供有效的 SHA-256 校验值。');
  const digest=asset.digest.slice(7).toLowerCase();
  const bytes=await request(url,fetchImpl,signal,false);
  if(!bytes.length||(asset.size!==undefined&&asset.size!==bytes.length)||
    createHash('sha256').update(bytes).digest('hex')!==digest)throw Error('更新包校验失败。');
  return {version,digest,bytes};
}

export async function fetchStable({current,signal,fetchImpl=globalThis.fetch}){
  if(!valid(current))throw Error('本地版本号无效。');
  const deadline=AbortSignal.timeout(30000);
  const active=signal?AbortSignal.any([signal,deadline]):deadline;
  active.throwIfAborted();
  // One deadline spans the API call, redirects and body reads. Also settle
  // promptly if a custom transport fails to honour AbortSignal.
  let cancel;
  const stopped=new Promise((_,reject)=>{cancel=()=>reject(active.reason);});
  active.addEventListener('abort',cancel,{once:true});
  try{
    const result=await Promise.race([check(current,fetchImpl,active),stopped]);
    active.throwIfAborted();
    return result;
  }finally{active.removeEventListener('abort',cancel);}
}
