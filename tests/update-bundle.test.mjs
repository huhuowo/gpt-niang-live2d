import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync,
  renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { buildBundle, runtimeFiles, runtimeFingerprint, unpackBundle, verifyBundle } from '../src/update-bundle.mjs';

const version='0.3.0';
const baseline=['scripts/WatchCodex.cs','src/launch.mjs','src/update-bundle.mjs'];
const manifest=bytes=>JSON.parse(gunzipSync(bytes));
const pack=body=>gzipSync(JSON.stringify(body));
const lock=(v,dep='1.0')=>JSON.stringify({version:v,packages:{'':{version:v},'node_modules/sample':{version:dep}}},null,2);
function fixture(t,eol='\n'){
  const temp=realpathSync.native(tmpdir());
  const root=mkdtempSync(join(temp,'niang-bundle-'));
  t.after(()=>{
    assert.equal(dirname(root),temp);
    assert.match(basename(root),/^niang-bundle-[a-z0-9]+$/i);
    assert(!lstatSync(root).isSymbolicLink());
    rmSync(root,{recursive:true,force:true});
  });
  const put=(name,data)=>{
    const path=join(root,name);
    mkdirSync(dirname(path),{recursive:true});
    writeFileSync(path,typeof data==='string'?data.replaceAll('\n',eol):data);
  };
  put('package.json',JSON.stringify({version}));
  put('package-lock.json',lock(version));
  for(const name of [...runtimeFiles,...baseline])put(name,'// 示例 '+name+'\n');
  const parent=join(root,'.niang-updates');
  mkdirSync(parent);
  return {root,target:join(parent,'installed'),put};
}

test('runtime contains only reviewed source files and has a path- and CRLF-independent fingerprint',t=>{
  const {root,put,target}=fixture(t);
  const windows=fixture(t,'\r\n');
  for(const name of ['node_modules/a/index.js','src/notes.txt','lib/private.json','settings.json','.env'])put(name,'local-only');
  const bytes=buildBundle(root),fingerprint=runtimeFingerprint(root);
  assert(Buffer.isBuffer(bytes));
  assert.match(fingerprint,/^[0-9a-f]{64}$/);
  assert.equal(runtimeFingerprint(windows.root),fingerprint);
  assert.deepEqual(buildBundle(windows.root),bytes);
  const data=manifest(bytes);
  assert.equal(data.version,version);
  assert.deepEqual(data.files.map(([name])=>name),runtimeFiles);
  assert.equal(new Set(runtimeFiles.map(name=>name.toLowerCase())).size,runtimeFiles.length);
  assert(runtimeFiles.every(name=>/^(src|lib)\//.test(name)));
  for(const name of [...baseline,'package-lock.json','package.json'])assert(!runtimeFiles.includes(name));
  for(const name of ['src/main.mjs','src/verify.mjs','src/update-feed.mjs','src/updater.mjs','lib/LICENSE'])
    assert(runtimeFiles.includes(name));
  assert(!gunzipSync(bytes).includes('local-only'));
  assert.equal(unpackBundle(bytes,version,target,root),true);
  assert.equal(runtimeFingerprint(target),fingerprint);
  assert.equal(verifyBundle(bytes,version,target,root),true);
  put('src/main.mjs','// 用户修改\n');
  assert.notEqual(runtimeFingerprint(root),fingerprint);
  assert.equal(verifyBundle(bytes,version,target,root),true);
});

test('release command writes a matching fingerprint and versioned asset in an isolated fixture',t=>{
  const {root,target,put}=fixture(t);
  for(const name of ['src/update-bundle.mjs','scripts/runtime.mjs'])
    put(name,readFileSync(new URL('../'+name,import.meta.url)));
  execFileSync(process.execPath,['scripts/runtime.mjs'],{cwd:root,windowsHide:true});
  const bytes=readFileSync(join(root,'artifacts','niang-runtime-'+version+'.json.gz'));
  assert.equal(readFileSync(join(root,'runtime.sha256'),'utf8').trim(),runtimeFingerprint(root));
  assert(unpackBundle(bytes,version,target,root));
  assert(verifyBundle(bytes,version,target,root));
});

test('a changed root version is allowed, changes to dependencies or bootstrap files are not',t=>{
  const {root,target,put}=fixture(t);
  const bytes=buildBundle(root);
  put('package.json',JSON.stringify({version:'0.2.0'}));
  put('package-lock.json',lock('0.2.0'));
  unpackBundle(bytes,version,target,root);
  assert(verifyBundle(bytes,version,target,root));
  for(const [name,changed] of [['package-lock.json',lock(version,'2.0')],...baseline.map(path=>[path,'changed'])]){
    const old=readFileSync(join(root,name));
    put(name,changed);
    assert.throws(()=>unpackBundle(bytes,version,target+'2',root),/Incompatible/);
    assert.throws(()=>verifyBundle(bytes,version,target,root),/Incompatible/);
    put(name,old);
  }
  assert(!existsSync(target+'2'));
  for(const v of ['0.3.0-beta','v0.3.0','../','00.3.0',null]){
    put('package.json',JSON.stringify({version:v}));
    assert.throws(()=>buildBundle(root));
  }
});

test('rejects traversal, aliases, extra or missing files, malformed text and oversized payloads before writing',t=>{
  const {root,target}=fixture(t);
  const bytes=buildBundle(root);
  const reject=(packed,v=version)=>{
    assert.throws(()=>unpackBundle(packed,v,target,root));
    assert(!existsSync(target));
  };
  for(const name of ['../file','/etc/hosts','C:\\outside','src\\a.mjs','src/../a','src/CON.txt',
    'src/main.mjs:stream','src/MAIN.mjs','src/main.mjs.','src/new.mjs','src/launch.mjs','node_modules/a.js',
    runtimeFiles[1]]){
    const data=manifest(bytes);
    data.files[0][0]=name;
    reject(pack(data));
  }
  for(const mutate of [d=>d.files.pop(),d=>d.files.push(d.files[0]),d=>d.files[0].push('extra'),
    d=>d.files[0][1]='a\0b',d=>d.files[0][1]='\ud800',d=>d.files[0][1]={},d=>d.files[0][1]='x'.repeat(1024**2+1),
    d=>d.extra=1,d=>d.format=2,d=>d.files.reverse()]){
    const data=manifest(bytes);
    mutate(data);
    reject(pack(data));
  }
  reject(gzipSync(gunzipSync(bytes).toString().replace('"format":1','"format":1,"format":1')));
  reject(gzipSync(Buffer.alloc(4*1024**2+1,65)));
  reject(gzipSync(Buffer.from([0xff])));
  reject(bytes.subarray(0,10));
  reject(bytes,'0.3.1');
});

test('unpack never merges, escapes or follows a linked staging parent or source folder',t=>{
  const {root,target}=fixture(t);
  const bytes=buildBundle(root);
  const outside=fixture(t);
  mkdirSync(target);
  const note=join(target,'keep.txt');
  writeFileSync(note,'keep');
  for(const path of [target,root,outside.target,join(root,'node_modules'),join(root,'CON.txt'),join(root,'file:stream')])
    assert.throws(()=>unpackBundle(bytes,version,path,root));
  assert.equal(readFileSync(note,'utf8'),'keep');
  assert(!existsSync(outside.target));
  const alias=join(root,'linked');
  symlinkSync(dirname(outside.target),alias,'junction');
  assert.throws(()=>unpackBundle(bytes,version,join(alias,'installed'),root));
  assert(!existsSync(outside.target));
  const src=join(root,'src');
  renameSync(src,join(root,'old-src'));
  symlinkSync(join(outside.root,'src'),src,'junction');
  assert.throws(()=>buildBundle(root));
  assert.throws(()=>runtimeFingerprint(root));
});

test('read-only verification rejects extra entries, byte edits, missing files and links',t=>{
  const {root,target}=fixture(t);
  const bytes=buildBundle(root);
  unpackBundle(bytes,version,target,root);
  const verify=()=>verifyBundle(bytes,version,target,root);
  const main=join(target,'src/main.mjs'),extra=join(target,'src/extra.mjs');
  const original=readFileSync(main);
  writeFileSync(extra,'extra');
  assert.throws(verify);
  assert(existsSync(extra));
  unlinkSync(extra);
  writeFileSync(main,original.toString().replaceAll('\n','\r\n'));
  assert.throws(verify);
  unlinkSync(main);
  assert.throws(verify);
  linkSync(join(root,'src/main.mjs'),main);
  assert.throws(verify);
  assert.throws(()=>buildBundle(root));
  unlinkSync(main);
  writeFileSync(main,original);
  assert(verify());
  const lib=join(target,'lib');
  renameSync(lib,join(root,'replaced-lib'));
  symlinkSync(join(root,'lib'),lib,'junction');
  assert.throws(verify);
});
