// Fixed bootstrap code. Release authenticity is checked by the update feed before
// these functions run. No paths, executables or dependency trees come from a ZIP.
import { isUtf8 } from 'node:buffer';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';

// Reviewed source paths only. Changes to this list require a new base install.
export const runtimeFiles = Object.freeze([
  'lib/LICENSE', 'lib/runtime/plan.mjs',
  ...['layout','quota','quote-values','scene'].map(name=>'lib/src/core/'+name+'.mjs'),
  ...['attention','behavior','bubble-layout','bubble','character','clicks','companionship',
    'contour','conversation','default-model','desktop','excitement','expressions','interaction',
    'legacy','main','menu','model-setup','motion','pacing','packs','panel-host','panel',
    'position','quote-layout','quotes','render','scheduler','settings','signals','startup',
    'tray','update-feed','updater','usage','verify','widget'].map(name=>'src/'+name+'.mjs'),
  'src/astra-files.json','src/index.html','src/model-setup-preload.cjs','src/model-setup.html',
  'src/panel-preload.cjs','src/panel.css','src/panel.html','src/preload.cjs','src/style.css',
].sort());
const directories = ['lib','lib/runtime','lib/src','lib/src/core','src'];
const baseline = ['scripts/WatchCodex.cs','src/launch.mjs','src/update-bundle.mjs'];
const MiB = 1024 * 1024;
const digest = data=>createHash('sha256').update(JSON.stringify(data)).digest('hex');
const stable = /^(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})\.(?:0|[1-9]\d{0,8})$/;

function check(ok,reason='Invalid runtime bundle'){
  if(!ok)throw Error(reason);
}
function directory(path){
  const stat=lstatSync(path);
  check(stat.isDirectory()&&!stat.isSymbolicLink()&&!relative(path,realpathSync.native(path)),'Unsafe directory');
}
function regular(path){
  const stat=lstatSync(path);
  check(stat.isFile()&&stat.nlink===1&&stat.size>0&&stat.size<=MiB,'Invalid runtime file');
  return readFileSync(path);
}
function text(data){
  check(isUtf8(data)&&!data.includes(0),'Expected UTF-8 text');
  return data.toString('utf8');
}
function source(root,name){
  const path=join(root,name);
  directory(dirname(path));
  return text(regular(path)).replaceAll('\r\n','\n');
}
function snapshot(root){
  directory(root);
  return runtimeFiles.map(name=>[name,source(root,name)]);
}
export function runtimeFingerprint(root){
  return digest(snapshot(root));
}
function compatibility(root){
  const lock=JSON.parse(source(root,'package-lock.json'));
  check(lock?.packages?.[''],'Invalid dependency lock');
  delete lock.version;
  delete lock.packages[''].version;
  return digest([lock,...baseline.map(name=>source(root,name))]);
}
export function buildBundle(root){
  const {version}=JSON.parse(source(root,'package.json'));
  check(typeof version==='string'&&stable.test(version),'Expected a stable version');
  const files=snapshot(root);
  for(const [name,contents] of files){
    check(!/[a-z]:[\\/]+(?:Users|Projects)[\\/]+|(?:gh[pousr]_|github_pat_|sk-)[\w-]{24}|BEGIN (?:RSA |OPENSSH )?PRIVATE KEY/i.test(contents),
      'Review local content in '+name);
  }
  const body=Buffer.from(JSON.stringify({format:1,version,compatibility:compatibility(root),files}));
  check(body.length<=4*MiB,'Runtime manifest too large');
  const packed=gzipSync(body,{level:9});
  check(packed.length<=2*MiB,'Runtime bundle too large');
  return packed;
}

function decode(bytes,version,root){
  check(bytes instanceof Uint8Array&&bytes.length<=2*MiB);
  const body=text(gunzipSync(bytes,{maxOutputLength:4*MiB}));
  const manifest=JSON.parse(body);
  check(typeof version==='string'&&stable.test(version)&&manifest?.version===version,'Wrong runtime version');
  const {format,files}=manifest;
  check(format===1&&Array.isArray(files)&&files.length===runtimeFiles.length);
  // Canonical encoding rejects repeated JSON keys, unrecognized fields and
  // ambiguous encodings. Only literal, ordered allowlisted names are accepted.
  check(body===JSON.stringify({format,version,compatibility:manifest.compatibility,files}));
  for(const [i,pair] of files.entries()){
    check(Array.isArray(pair)&&pair.length===2&&pair[0]===runtimeFiles[i],'Unexpected runtime path');
    const content=pair[1];
    check(typeof content==='string'&&content.length>0&&content.isWellFormed()&&
      !content.includes('\0')&&Buffer.byteLength(content)<=MiB,'Invalid runtime text');
  }
  check(manifest.compatibility===compatibility(root),'Incompatible installation');
  return files;
}
function destination(root,target){
  directory(root);
  const path=resolve(target);
  const rel=relative(root,path);
  check(rel&&!isAbsolute(rel)&&!target.split(/[\\/]/).includes('..'),'Unsafe runtime target');
  const parts=rel.split(sep);
  let cur=resolve(root);
  for(const [i,name] of parts.entries()){
    check(!/[<>:"|?*\\\x00-\x1f]|[. ]$|\.asar$/i.test(name)&&
      !/^(?:con|aux|nul|prn|com[1-9¹²³]|lpt[1-9¹²³])(?:[. ]|$)|^node_modules$/i.test(name),
      'Unsafe runtime target');
    cur=join(cur,name);
    if(i<parts.length-1)directory(cur);
  }
  return path;
}

// The caller owns the staging parent and publishes only a completed directory.
// Never merge into or remove an existing tree, even on installation failure.
export function unpackBundle(bytes,version,target,root){
  const dest=destination(root,target);
  const files=decode(bytes,version,root);
  mkdirSync(dest,{mode:0o700});
  for(const name of directories){
    const path=join(dest,name);
    directory(dirname(path));
    mkdirSync(path,{mode:0o700});
  }
  for(const [name,content] of files){
    const path=join(dest,name);
    directory(dirname(path));
    writeFileSync(path,content,{flag:'wx',mode:0o600});
  }
  return true;
}

export function verifyBundle(bytes,version,target,root){
  const dest=destination(root,target);
  const files=decode(bytes,version,root);
  const allowed=new Set([...runtimeFiles,...directories]);
  for(const name of ['',...directories]){
    const path=join(dest,name);
    directory(path);
    for(const child of readdirSync(path)){
      check(allowed.delete(name?name+'/'+child:child),'Unexpected runtime entry');
    }
  }
  check(!allowed.size,'Missing runtime entry');
  for(const [name,content] of files){
    check(regular(join(dest,name)).equals(Buffer.from(content)),'Runtime contents changed');
  }
  return true;
}
