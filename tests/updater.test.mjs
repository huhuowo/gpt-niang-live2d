import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync,readFileSync,writeFileSync,rmSync,existsSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {buildBundle,runtimeFingerprint,runtimeFiles} from '../src/update-bundle.mjs';
import {createUpdater} from '../src/updater.mjs';
import {updateSummary} from '../src/menu.mjs';

function fixture(t){
  const root=mkdtempSync(join(tmpdir(),'niang-update-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const write=(path,content)=>{
    const file=join(root,path);
    mkdirSync(dirname(file),{recursive:true});writeFileSync(file,content);
  };
  for(const path of [...runtimeFiles,'src/launch.mjs','src/update-bundle.mjs','scripts/WatchCodex.cs'])write(path,'// initial');
  write('package-lock.json','{"packages":{"":{}}}');
  const release=version=>{
    write('package.json',JSON.stringify({version}));
    write('src/main.mjs','// version '+version);
    const bytes=buildBundle(root);
    return {bytes,digest:createHash('sha256').update(bytes).digest('hex'),version};
  };
  const second=release('0.5.0'),first=release('0.4.0');
  release('0.3.0');
  write('runtime.sha256',runtimeFingerprint(root));
  write('local.json','user data');
  const state=join(root,'.niang-updates','state.json');
  const boot=(opts={})=>{
    const u=createUpdater({root,fetchRelease:async()=>first,...opts});
    t.after(()=>u.stop());
    return u;
  };
  return {root,write,boot,first,second,state};
}
const entry=u=>readFileSync(u.entry,'utf8');
test('About distinguishes the running version from a staged update, a trial and a rollback',async t=>{
  const {boot,second}=fixture(t);
  const describe=u=>updateSummary(u,'0.3.0');
  const a=boot();a.ready();await a.check();
  assert.equal(a.version,'0.3.0');
  assert.equal(describe(a),'当前 v0.3.0 · v0.4.0 已备好，下次启动生效');
  a.stop();
  const b=boot({fetchRelease:async()=>second});
  assert.equal(b.version,'0.4.0');
  assert.equal(describe(b),'当前 v0.4.0（试运行） · 仅稳定版');
  b.ready();
  assert.equal(describe(b),'当前 v0.4.0 · 仅稳定版');
  await b.check();b.stop();
  const c=boot();
  assert.equal(c.version,'0.5.0');
  assert.equal(c.failBoot(),true);
  const rollback=boot();
  assert.equal(describe(rollback),'当前 v0.4.0 · 上次更新未完成，已保留原版');
  rollback.enable(false);
  assert.equal(describe(rollback),'当前 v0.4.0 · 自动更新已关闭');
  assert.equal(describe(boot({offline:true})),'当前 v0.4.0 · 离线启动');
});
test('startup failure can only request a single recovery, including a previously promoted runtime',async t=>{
  const {boot,second}=fixture(t);
  const a=boot();assert.equal(a.failBoot(),false);a.ready();await a.check();a.stop();
  const b=boot({fetchRelease:async()=>second});b.ready();await b.check();b.stop();
  const c=boot();assert.equal(c.failBoot(),true);assert.equal(c.failBoot(),false);
  const d=boot();assert.equal(d.entry,b.entry);
  assert.equal(d.failBoot(),true);
  assert.equal(boot().entry,a.entry);
});
test('only a later start selects a staged version, off defers it and a ready render commits it',async t=>{
  const {root,boot}=fixture(t);
  const a=boot();a.ready();await a.check();
  assert.match(a.status,/下次启动/);assert.match(entry(a),/0\.3\.0/);
  a.enable(false);a.stop();
  assert.match(entry(boot({enabled:false})),/0\.3\.0/);
  assert.match(entry(boot({offline:true})),/0\.3\.0/);
  const b=boot();assert.equal(b.trial,true);assert.match(entry(b),/0\.4\.0/);
  b.ready();b.stop();
  const c=boot({enabled:false});assert.equal(c.trial,false);assert.equal(c.entry,b.entry);
  assert.equal(readFileSync(join(root,'local.json'),'utf8'),'user data');
  assert.match(readFileSync(join(root,'src/main.mjs'),'utf8'),/0\.3\.0/);
});
test('an unready trial falls back to the previous working runtime and cannot loop',async t=>{
  const {boot,second}=fixture(t);
  const a=boot();a.ready();await a.check();a.stop();
  const b=boot({fetchRelease:async()=>second});b.ready();await b.check();b.stop();
  const c=boot();assert.match(entry(c),/0\.5\.0/);c.stop();
  const d=boot({fetchRelease:async()=>second});assert.equal(d.entry,b.entry);
  d.ready();await d.check();d.stop();
  assert.equal(boot().entry,b.entry);
});
test('disabling updates during download cannot leave a staged ticket',async t=>{
  const {boot,state,first}=fixture(t);
  let received,finish;
  const a=boot({fetchRelease:({signal})=>new Promise(resolve=>{received=signal;finish=resolve;})});
  a.ready();const done=a.check();a.enable(false);
  assert.ok(received.aborted);finish(first);await done;
  assert.equal(existsSync(state),false);assert.equal(a.status,'已关闭');
});
test('offline, opt-out and local edits skip all requests',async t=>{
  const {boot,write}=fixture(t);
  let calls=0;
  const fetchRelease=async()=>{calls++;return null;};
  for(const settings of [{enabled:false},{offline:true}]){
    const a=boot({...settings,fetchRelease});a.ready();await a.check();a.stop();
  }
  write('src/main.mjs','// user patch');
  const b=boot({fetchRelease});b.ready();await b.check();assert.equal(calls,0);
  assert.equal(entry(b),'// user patch');assert.match(b.status,/本地源码/);
});
test('a tampered staged file is never imported',async t=>{
  const {boot,root,state}=fixture(t);
  const a=boot();a.ready();await a.check();a.stop();
  const {pending:p}=JSON.parse(readFileSync(state));
  writeFileSync(join(root,'.niang-updates',p.version+'-'+p.digest,'src','main.mjs'),'tampered');
  const b=boot();assert.equal(b.trial,false);assert.match(entry(b),/0\.3\.0/);
});
test('a failed request or a bad digest never affects installed code',async t=>{
  const {boot,first,state}=fixture(t);
  for(const fetchRelease of [async()=>{throw Error('offline');},async()=>({...first,digest:'a'.repeat(64)})]){
    const a=boot({fetchRelease});a.ready();await a.check();
    assert.match(a.status,/保留/);assert.equal(existsSync(state),false);a.stop();
  }
});
