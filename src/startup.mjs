import koffi from 'koffi';
import {execFile,spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash} from 'node:crypto';
import {existsSync,readFileSync,mkdirSync,unlinkSync} from 'node:fs';
import {join,dirname,resolve} from 'node:path';
const run=promisify(execFile);
const title='Niang Motion Lab';
const same=(a,b)=>!!a&&resolve(a).toLowerCase()===resolve(b).toLowerCase();

export function userStartup(){
  // CSIDL_STARTUP respects a redirected per-user Start Menu.
  const get=koffi.load('shell32.dll').func('int32_t __stdcall SHGetFolderPathW(intptr_t,int,intptr_t,uint32_t,void *)');
  const buf=Buffer.alloc(520);
  if(get(0,7,0,0,buf)!==0)throw Error('Startup folder unavailable');
  const path=buf.toString('utf16le').split('\0')[0];
  if(!path)throw Error('Invalid Startup folder');
  return path;
}

// Use one shortcut in the current user's Startup folder. Never replace a
// shortcut pointing to a different program or a different checkout.
export function startupControl({shell,root,store,folder,compiler,build=run}){
  const link=join(folder,title+'.lnk');
  const source=join(root,'scripts','WatchCodex.cs');
  const args='"'+root+'"';
  const read=()=>existsSync(link)?shell.readShortcutLink(link):null;
  function owned(item){
    return item&&same(dirname(item.target),store)&&/[/\\]WatchCodex-[a-f0-9]{16}\.exe$/i.test(item.target)&&item.args===args;
  }
  function installed(){
    const item=read();
    return !!owned(item)&&existsSync(item.target);
  }
  async function set(on){
    const old=read();
    if(old&&!owned(old))throw Error('Shortcut in use');
    if(!on){
      if(old)unlinkSync(link);
      return false;
    }
    const key=createHash('sha256').update(readFileSync(source)).digest('hex').slice(0,16);
    const target=join(store,'WatchCodex-'+key+'.exe');
    if(!existsSync(target)){
      mkdirSync(store,{recursive:true});
      await build(compiler,['/nologo','/target:winexe','/optimize+','/out:'+target,source],
        {windowsHide:true,timeout:20000});
    }
    if(!existsSync(target))throw Error('Build failed');
    const before=read();
    if(before&&!owned(before))throw Error('Shortcut changed');
    if(!before||!same(before.target,target)){
      mkdirSync(folder,{recursive:true});
      if(!shell.writeShortcutLink(link,before?'replace':'create',{target,args,cwd:root,
        description:'Niang Motion Lab · 随 Codex 启动'}))throw Error('Cannot create shortcut');
    }
    if(!installed())throw Error('Cannot verify shortcut');
    return true;
  }
  async function restore(preference){
    // Respect manual removal via shell:startup. Default enrollment happens once,
    // after the first successful import. Tests and empty profiles never enroll.
    if(preference===false||preference===true&&!read())return false;
    return set(true);
  }
  function waitForHost(){
    const item=read();
    if(!owned(item)||!existsSync(item.target))return Promise.resolve(false);
    const child=spawn(item.target,[root],{cwd:root,detached:true,stdio:'ignore',windowsHide:true});
    return new Promise(resolve=>{
      child.once('error',()=>resolve(false));
      child.once('spawn',()=>{child.unref();resolve(true);});
    });
  }
  return {link,installed,set,restore,waitForHost};
}

// A temporary Alt+Tab, minimization or monitor change must not unload the model.
// Only retire after the last observed Codex window actually disappears.
export function hostLifetime(grace=15000){
  let last=0,lostAt=null;
  return ({now,handle,eligible,exists})=>{
    if(handle){last=handle;lostAt=null;}
    if(!eligible||handle||!last){lostAt=null;return false;}
    if(exists(last)){lostAt=null;return false;}
    lostAt??=now;
    return now-lostAt>=grace;
  };
}
