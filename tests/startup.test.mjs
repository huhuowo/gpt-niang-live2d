import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,rmSync,writeFileSync,existsSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {startupControl,hostLifetime} from '../src/startup.mjs';
import {validOption,panelState,wingRoom} from '../src/settings.mjs';

function fixture(t){
  const dir=mkdtempSync(join(tmpdir(),'motion-link-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const shell={
    readShortcutLink:link=>JSON.parse(readFileSync(link)),
    writeShortcutLink(link,_op,item){writeFileSync(link,JSON.stringify(item));return true;}
  };
  const init={root:fileURLToPath(new URL('../',import.meta.url)),store:join(dir,'helper'),folder:dir,shell,
    build:async(_compiler,args)=>writeFileSync(args.find(a=>a.startsWith('/out:')).slice(5),'mock')};
  return {...startupControl(init),init};
}
test('startup is enrolled once, never re-enabled by a restart or after manual deletion',async t=>{
  const c=fixture(t);
  assert.equal(panelState({},{astra:true}).autoStart,true);
  assert(validOption('autoStart',false)&&!validOption('autoStart',1));
  assert.equal(c.installed(),false);
  assert.equal(await c.restore(undefined),true);
  assert.equal(await c.restore(true),true);
  assert.equal(c.installed(),true);
  assert.equal(await c.set(false),false);
  assert(!existsSync(c.link));
  assert.equal(await c.restore(false),false);
  assert(!existsSync(c.link));
  await c.set(true);unlinkSync(c.link);
  assert.equal(await c.restore(true),false);
  assert(!existsSync(c.link));
});
test('never overwrite another startup shortcut, including another checkout',async t=>{
  const c=fixture(t);
  await c.set(true);
  const item=c.init.shell.readShortcutLink(c.link);
  for(const other of [{...item,args:'"other"'},{...item,target:join(c.init.store,'someone.exe')}]){
    const previous=JSON.stringify(other);
    writeFileSync(c.link,previous);
    assert(!c.installed());
    await assert.rejects(c.set(false));
    await assert.rejects(c.set(true));
    assert.equal(readFileSync(c.link,'utf8'),previous);
  }
});
test('failed build leaves no broken startup item',async t=>{
  const {init,link}=fixture(t);
  const c=startupControl({...init,build:async()=>{throw Error('missing compiler');}});
  await assert.rejects(c.restore(),/missing compiler/);
  assert(!existsSync(link));
});
test('only actual window destruction can retire a previously attached widget',()=>{
  const decide=hostLifetime();
  const tick=(now,handle=0,present=false,eligible=true)=>decide({now,handle,eligible,exists:h=>{assert.equal(h,22);return present;}});
  assert(!tick(0)&&!tick(99999));
  assert(!tick(100000,22));
  assert(!tick(100001,0,true)&&!tick(400000,0,true));
  assert(!tick(400001)&&!tick(415000));
  assert(!tick(415001,0,false,false));
  assert(!tick(420000)&&!tick(434000,22));
  assert(!tick(440000)&&tick(455000));
});
test('wide framing respects both the lens and the bottom crop',()=>{
  assert(wingRoom({lens:1,trim:6}));
  assert(!wingRoom({lens:1.01,trim:0}));
  assert(!wingRoom({lens:1,trim:7}));
});
