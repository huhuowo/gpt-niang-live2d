import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {join,dirname,basename} from 'node:path';
import {tmpdir} from 'node:os';
import files from '../src/astra-files.json' with {type:'json'};
import {installDefault,cachedModel,cacheFolder,revision} from '../src/default-model.mjs';

async function setup(t){
  const root=await mkdtemp(join(tmpdir(),'astra-setup-'));
  t.after(async()=>{
    assert.equal(dirname(root),tmpdir());
    assert.match(basename(root),/^astra-setup-[a-z0-9]+$/i);
    await rm(root,{recursive:true,force:true});
  });
  // Node isolates test files. Substitute tiny static bytes for each manifest entry,
  // then restore the hashes. Never access the network or a user profile.
  const old={...files};
  t.after(()=>Object.assign(files,old));
  assert.ok(files['LICENSE.md']&&files['rig.json']&&files['avatar.png']&&files['pack.json']);
  assert.equal(Object.keys(files).length,68);
  for(const [key,[n,hash]] of Object.entries(files)){
    assert.ok(Number.isSafeInteger(n)&&n>0&&n<16*1024*1024);
    assert.match(hash,/^[0-9a-f]{64}$/);
    files[key]=[key.length,createHash('sha256').update(key).digest('hex')];
  }
  const request=async(url,options)=>{
    assert.equal(options.redirect,'error');
    assert.equal(options.credentials,'omit');
    assert.ok(url.includes(revision+'/characters/astra/'));
    const file=url.split('/characters/astra/')[1];
    assert.ok(Object.hasOwn(files,file));
    return new Response(file);
  };
  return {root,request};
}

test('first install pins all assets including notices and reuses them offline',async t=>{
  const {root,request}=await setup(t);
  let amount=0,percent;
  const file=await installDefault(root,{request,progress(n,max){
    assert.ok(n>=amount&&n<=max);
    amount=n;percent=n/max;
  }});
  assert.equal(percent,1);
  assert.equal(file,join(cacheFolder(root),'pack.json'));
  assert.equal(await readFile(join(dirname(file),'LICENSE.md'),'utf8'),'LICENSE.md');
  let calls=0;
  assert.equal(await installDefault(root,{request(){calls++;throw Error('offline');}}),file);
  assert.equal(calls,0);
});
test('a failed GitHub asset uses the same pinned revision on the CDN',async t=>{
  const {root,request}=await setup(t);
  let cdn=0;
  await installDefault(root,{request(url,o){
    if(url.startsWith('https://raw.githubusercontent.com/')&&url.endsWith('/rig.json'))
      return new Response('',{status:503});
    if(url.startsWith('https://cdn.jsdelivr.net/'))cdn++;
    return request(url,o);
  }});
  assert.equal(cdn,1);
});
test('rejects wrong digest and oversized bodies without publishing partial files',async t=>{
  const {root}=await setup(t);
  await assert.rejects(installDefault(root,{request:async url=>new Response(
    url.endsWith('/pack.json')?'x'.repeat('pack.json'.length):'x'.repeat(200)
  )}),/校验/);
  assert.deepEqual(await readdir(root),[]);
});
test('cancelling during downloads cleans staging and does not replace files',async t=>{
  const {root,request}=await setup(t);
  const ac=new AbortController();
  await assert.rejects(installDefault(root,{request,signal:ac.signal,progress(n){if(n)ac.abort();}}));
  assert.deepEqual(await readdir(root),[]);
});
test('cache corruption is detected and unrelated local contents are preserved',async t=>{
  const {root,request}=await setup(t);
  const file=await installDefault(root,{request});
  await writeFile(file,'user-data');
  assert.equal(await cachedModel(root),null);
  await assert.rejects(installDefault(root,{request}),/已有同名缓存/);
  assert.equal(await readFile(file,'utf8'),'user-data');
  assert.deepEqual(await readdir(root),[basename(cacheFolder(root))]);
});
