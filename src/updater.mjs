import {createHash,randomUUID} from 'node:crypto';
import {existsSync,lstatSync,mkdirSync,readFileSync,renameSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fetchStable,newer} from './update-feed.mjs';
import {runtimeFingerprint,unpackBundle,verifyBundle} from './update-bundle.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const hex=s=>typeof s==='string'&&/^[0-9a-f]{64}$/.test(s);
function safeDir(dir){
  const info=lstatSync(dir);
  if(info.isSymbolicLink()||!info.isDirectory())throw Error('Unsafe update folder');
}
function read(path,max){
  const info=lstatSync(path);
  if(!info.isFile()||info.isSymbolicLink()||info.size>max)throw Error('Invalid local update file');
  return readFileSync(path);
}
function save(path,data){
  const temp=path+'.'+randomUUID();
  writeFileSync(temp,data,{flag:'wx'});
  renameSync(temp,path);
}

// Never install over the checkout, model, profile, or dependencies. One small
// state file selects a verified runtime. Only the first successful model load
// commits a trial, so a crash leaves the previous version selected.
export function createUpdater({root,enabled=true,offline=false,fetchRelease=fetchStable}){
  const base=JSON.parse(readFileSync(join(root,'package.json'),'utf8')).version;
  const dir=join(root,'.niang-updates'),file=join(dir,'state.json');
  const activeDir=record=>join(dir,record.version+'-'+record.digest);
  const archive=record=>activeDir(record)+'.gz';
  let state={},selected=null,trial=false,stopped=false,started=false,request,timer;
  let notify=()=>{},status='',paused=false;
  const version=()=>selected?.version||base;
  const info=text=>{status=text;notify();};
  const persist=next=>{
    safeDir(dir);
    save(file,JSON.stringify(next));
    state=next;
  };
  const pristine=()=>{
    const stamp=read(join(root,'runtime.sha256'),100).toString().trim();
    return hex(stamp)&&runtimeFingerprint(root)===stamp;
  };
  function eligible(record){
    return !!record&&hex(record.digest)&&newer(record.version,base)&&record.version.length<32;
  }
  function verified(record){
    if(!eligible(record))return false;
    try{
      const bytes=read(archive(record),4*1024*1024);
      return sha(bytes)===record.digest&&verifyBundle(bytes,record.version,activeDir(record),root);
    }catch{return false;}
  }
  try{
    if(!pristine()){
      paused=true;status='本地源码有改动，已暂停更新';
    }else if(existsSync(dir)){
      safeDir(dir);
      if(existsSync(file))state=JSON.parse(read(file,4096));
      if(verified(state.active))selected=state.active;
      else if(verified(state.previous))selected=state.previous;
      if(enabled&&!offline&&eligible(state.pending)&&newer(state.pending.version,version())){
        const next=state.pending;
        // Consume the ticket before loading code. A failed launch must not loop.
        persist({active:selected,blocked:next.digest});
        if(verified(next)){selected=next;trial=true;}
        else status='更新校验未通过，已保留原版';
      }else if(state.blocked)status='上次更新未完成，已保留原版';
    }
  }catch{
    paused=true;status='更新文件不可用，已暂停更新';
  }

  async function check(){
    if(!started||offline||stopped||paused||!enabled||request)return;
    clearTimeout(timer);
    const controller=new AbortController();
    request=controller;
    try{
      if(!pristine()){paused=true;info('本地源码有改动，已暂停更新');return;}
      if(verified(state.pending)&&newer(state.pending.version,version())){
        info('v'+state.pending.version+' 已备好，下次启动生效');return;
      }
      info('正在检查稳定版…');
      const release=await fetchRelease({current:version(),signal:controller.signal});
      if(controller.signal.aborted)return;
      if(!release){
        info('v'+version()+' · 暂无新版');return;
      }
      const {version:v,digest,bytes}=release;
      const record={version:v,digest};
      if(!eligible(record)||!newer(v,version())||sha(bytes)!==digest)throw Error('Invalid release');
      if(state.blocked===digest){info('上次更新未完成，已保留原版');return;}
      if(!existsSync(dir))mkdirSync(dir);
      safeDir(dir);
      if(!existsSync(activeDir(record))){
        const work=join(dir,'preparing-'+randomUUID());
        unpackBundle(bytes,v,work,root);
        verifyBundle(bytes,v,work,root);
        renameSync(work,activeDir(record));
      }
      if(!verifyBundle(bytes,v,activeDir(record),root))throw Error('Invalid package');
      save(archive(record),bytes);
      persist({...state,pending:record});
      info('v'+v+' 已备好，下次启动生效');
    }catch{
      if(!controller.signal.aborted)info('未能完成更新，保留当前版');
    }finally{
      if(request===controller){
        request=null;
        if(enabled&&!paused&&!stopped)schedule(6*60*60*1000);
      }
    }
  }
  function schedule(delay){
    clearTimeout(timer);
    timer=setTimeout(check,delay);
    timer.unref();
  }
  function cancel(){
    clearTimeout(timer);
    request?.abort();
    request=null;
  }
  return {
    entry:join(selected?activeDir(selected):root,'src','main.mjs'),
    get version(){return version();},
    get enabled(){return enabled;},
    get trial(){return trial;},
    get external(){return !!selected;},
    failBoot(){
      if(!selected||started||stopped)return false;
      stopped=true;
      cancel();
      if(trial)return true; // pending was consumed before import
      try{
        persist({active:verified(state.previous)?state.previous:null,blocked:selected.digest});
        return true;
      }catch{return false;} // Never auto-restart with the same broken entry.
    },
    get status(){return !enabled?'已关闭':offline?'离线启动':status||'v'+version()+' · 仅稳定版';},
    ready(onChange=()=>{}){
      if(started||stopped)return;
      started=true;
      notify=onChange;
      if(trial){
        try{persist({active:selected,previous:state.active});trial=false;}
        catch{paused=true;info('无法记录新版，下次启动恢复原版');}
      }
      if(enabled&&!offline&&!paused)schedule(15000);
    },
    enable(value){
      enabled=value;
      cancel();
      if(enabled&&started&&!stopped&&!offline&&!paused)schedule(500);
      notify();
    },
    check,
    stop(){stopped=true;cancel();}
  };
}
