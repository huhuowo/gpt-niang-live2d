import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {fetchStable,newer} from '../src/update-feed.mjs';

const current='0.3.0',version='0.10.1';
const repo='huhuowo/gpt-niang-live2d';
const api='https://api.github.com/repos/'+repo+'/releases/latest';
const name='niang-runtime-'+version+'.json.gz';
const url='https://github.com/'+repo+'/releases/download/v'+version+'/'+name;
const cdn='https://release-assets.githubusercontent.com/synthetic-package?download=1';
const bytes=gzipSync('{"demo":1}');
const digest=createHash('sha256').update(bytes).digest('hex');
const asset={name,browser_download_url:url,digest:'sha256:'+digest,size:bytes.length};
const release={draft:false,prerelease:false,tag_name:'v'+version,assets:[asset]};
const metadata=(changes={})=>Response.json({...release,...changes});
const bundle=(changes={})=>metadata({assets:[{...asset,...changes}]});
const status=(code,headers={})=>new Response(null,{status:code,headers});
const redirect=location=>status(302,{location});
function fixture(...responses){
  const calls=[];
  const fetchImpl=async(target,options)=>{
    calls.push({target,options});
    const response=responses.shift();
    if(!response)throw Error('unexpected request');
    return response;
  };
  return {calls,run:signal=>fetchStable({current,signal,fetchImpl})};
}

test('plain three-part versions compare exactly and reject unstable or ambiguous identifiers',()=>{
  for(const [a,b] of [['1.0.0','0.99.99'],['0.10.0','0.9.99'],['0.0.10','0.0.2'],
    ['9007199254740993.0.0','9007199254740992.0.0']]){
    assert.equal(newer(a,b),true);
    assert.equal(newer(b,a),false);
    assert.equal(newer(a,a),false);
  }
  for(const invalid of ['1.0','1.0.0.1','1.0.0-beta','v1.2.3','01.0.0','1.0.0+meta',null,'1.0.0\n']){
    assert.equal(newer(invalid,current),false);
    assert.equal(newer(version,invalid),false);
  }
});

test('download only the fixed official asset, omit credentials at every hop, check returned bytes',async()=>{
  const {calls,run}=fixture(bundle({digest:'sha256:'+digest.toUpperCase()}),redirect(cdn),new Response(bytes));
  assert.deepEqual(await run(),{version,digest,bytes});
  assert.deepEqual(calls.map(c=>c.target),[api,url,cdn]);
  for(const {options} of calls){
    assert.equal(options.redirect,'manual');
    assert.equal(options.credentials,'omit');
    assert.equal(options.referrerPolicy,'no-referrer');
    assert.equal(options.cache,'no-store');
    assert.ok(options.signal instanceof AbortSignal);
    for(const h of ['authorization','cookie','referer'])assert.equal(new Headers(options.headers).has(h),false);
  }
});

test('no release, drafts, prereleases, noncanonical tags and downgrades do not download',async()=>{
  for(const response of [status(404),metadata({draft:true}),metadata({prerelease:true}),metadata({draft:undefined}),
    ...['0.10.1','v0.10.1-rc.1','v0.10.1+build','v0.3.0','v0.1.2'].map(tag_name=>metadata({tag_name}))]){
    const {calls,run}=fixture(response);
    assert.equal(await run(),null);
    assert.equal(calls.length,1);
  }
});

test('reject missing or duplicate packages, digest and source/path changes before downloading',async()=>{
  for(const response of [metadata({assets:[]}),metadata({assets:[asset,asset]}),
    bundle({digest:undefined}),bundle({digest:'sha256:00'}),bundle({digest:'sha512:'+digest}),
    bundle({size:4*1024*1024+1}),bundle({size:-1}),
    ...[url.replace('huhuowo/','another/'),url+'?x',url.replace('v0.10.1/','v1.0.0/'),
      url.replace('github.com','github.com.example.org'),cdn].map(browser_download_url=>bundle({browser_download_url}))]){
    const {calls,run}=fixture(response);
    await assert.rejects(run());
    assert.equal(calls.length,1);
  }
});

test('never follow metadata redirects, insecure or spoofed asset redirects, or unbounded chains',async()=>{
  const apiRedirect=fixture(redirect(cdn));
  await assert.rejects(apiRedirect.run());
  assert.equal(apiRedirect.calls.length,1);
  for(const location of ['http://release-assets.githubusercontent.com/a',cdn.replace('.com/', '.com.invalid/'),
    cdn.replace('.com/', '.com:8443/'),cdn.replace('https://','https://name@'),
    'https://evil.githubusercontent.com/a','https://github.com/other','file:///example','/relative']){
    const {calls,run}=fixture(metadata(),redirect(location));
    await assert.rejects(run(),/跳转/);
    assert.equal(calls.length,2);
  }
  const loop=fixture(metadata(),redirect(cdn),redirect(cdn),redirect(cdn),redirect(cdn));
  await assert.rejects(loop.run(),/302/);
  assert.equal(loop.calls.length,5);
});

test('reject HTTP errors, broken metadata, truncated or tampered bytes, and declared or streamed overflow',async()=>{
  for(const response of [status(403),status(500),new Response('not JSON')])await assert.rejects(fixture(response).run());
  const corrupt=Buffer.from(bytes);
  corrupt[0]^=1;
  for(const r of [status(404),status(206),new Response(corrupt),new Response(bytes.subarray(1)),
    new Response(bytes,{headers:{'content-length':'4194305'}})])await assert.rejects(fixture(metadata(),r).run());
  let cancelled=false;
  const stream=new ReadableStream({
    start(ctrl){ctrl.enqueue(Buffer.alloc(4*1024*1024));ctrl.enqueue(Buffer.of(1));},
    cancel(){cancelled=true;}
  });
  await assert.rejects(fixture(metadata(),new Response(stream)).run(),/大小/);
  assert.equal(cancelled,true);
});

test('abort before fetch, during a stalled request, or while streaming the package',async()=>{
  const before=fixture(metadata());
  await assert.rejects(before.run(AbortSignal.abort()),{name:'AbortError'});
  assert.equal(before.calls.length,0);
  const stop=new AbortController();
  const pending=fixture(new Promise(()=>{})).run(stop.signal);
  stop.abort();
  await assert.rejects(pending,{name:'AbortError'});
  const read=new AbortController();
  let cancelled=false;
  const body=new ReadableStream({
    pull(){read.abort();},
    cancel(){cancelled=true;}
  },{highWaterMark:0});
  const active=fixture(metadata(),new Response(body));
  await assert.rejects(active.run(read.signal),{name:'AbortError'});
  assert.equal(active.calls.length,2);
  assert.equal(cancelled,true);
});

test('the same deadline covers the full redirect chain and a stalled final request',async t=>{
  const timer=new AbortController();
  t.mock.method(AbortSignal,'timeout',ms=>{assert.equal(ms,30000);return timer.signal;});
  const {calls,run}=fixture(metadata(),redirect(cdn),new Promise(()=>{}));
  const result=run();
  await new Promise(done=>setImmediate(done));
  assert.equal(calls.length,3);
  timer.abort(new DOMException('timed out','TimeoutError'));
  await assert.rejects(result,{name:'TimeoutError'});
  assert.ok(calls.every(c=>c.options.signal.aborted));
});
