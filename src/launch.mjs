// Stable boot path for both Git checkouts and unpacked source archives.
import {app} from 'electron';
import {existsSync, mkdirSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createUpdater} from './updater.mjs';

const root=app.getAppPath();
const bench=process.argv.includes('--verify')||process.argv.includes('--measure');
const profile=join(process.env.LOCALAPPDATA,'NiangMotionLab',bench?'tests':'profile');
mkdirSync(profile,{recursive:true});
app.setPath('userData',profile);
if(!app.requestSingleInstanceLock()){
  app.exit();
}else{
  if(!bench){
    let enabled=true;
    const settings=join(profile,'options.json');
    try{
      if(existsSync(settings))enabled=JSON.parse(readFileSync(settings,'utf8').replace(/^\uFEFF/,'')).autoUpdate!==false;
    }catch{enabled=false;}
    app.niangUpdater=createUpdater({root,enabled,offline:process.argv.includes('--local-only')});
  }
  const entry=app.niangUpdater?.entry||join(root,'src','main.mjs');
  app.niangRecover=()=>{
    if(!app.niangUpdater?.failBoot())return false;
    app.relaunch();
    app.exit(1);
    return true;
  };
  const watchdog=app.niangUpdater?.external?setTimeout(app.niangRecover,45000):null;
  try{
    await import(pathToFileURL(entry).href);
  }catch(error){
    if(!app.niangRecover())throw error;
  }finally{clearTimeout(watchdog);}
}
