import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, rmdirSync, utimesSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';
import { watchSignals } from '../src/signals.mjs';

const script = fileURLToPath(new URL('../scripts/signal.mjs', import.meta.url));
const marker = 'SYNTHETIC_INPUT_MUST_NOT_BE_STORED';

function fixture(t) {
  const base = mkdtempSync(join(tmpdir(), 'niang-hook-'));
  const app = join(base, 'NiangMotionLab');
  const dir = join(app, 'signals');
  const file = join(dir, 'current.signal');
  const before = process.env.LOCALAPPDATA;
  process.env.LOCALAPPDATA = base;
  const env = { LOCALAPPDATA: base, SystemRoot: process.env.SystemRoot };
  const options = { cwd: base, env, windowsHide: true, encoding: 'utf8', input: marker, timeout: 5000 };
  const send = (action, ...args) => spawnSync(process.execPath, [script, action, ...args], options);
  const data = (event, more = {}) => ({
    session_id: marker+'-session', turn_id: marker+'-turn', hook_event_name: event,
    prompt: marker, cwd: marker, transcript_path: marker, last_assistant_message: marker,
    tool_input: { command: marker }, ...more
  });
  const hook = (event, more, input = JSON.stringify(data(event, more))) => {
    const r = spawnSync(process.execPath, [script, '--hook', event], { ...options, input });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), event === 'Stop' ? '{}' : '');
    assert.equal(r.stderr, '');
  };
  const seen = [];
  let stop;
  t.after(() => {
    stop?.();
    if (before === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = before;
    if (existsSync(dir)) for (const name of readdirSync(dir)) rmSync(join(dir, name), { force: true });
    for (const folder of [dir, app, base]) {
      try { rmdirSync(folder); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    }
  });
  return {
    dir, file, seen, send, hook, data, options,
    watch(config) { stop = watchSignals(value => seen.push(value), config); return stop; },
    async expect(states) {
      for (let i = 0; i < 100 && seen.length < states.length; i++) await wait(15);
      assert.deepEqual(seen, states);
    }
  };
}

test('bridge emits new signals once, ignores history, malformed packets and stdin, then stops', async t => {
  const f = fixture(t);
  assert.equal(f.send('done').stdout.trim(), '{}');
  const stop = f.watch({ doneMs: 20_000 });
  await wait(50);
  assert.deepEqual(f.seen, []);
  writeFileSync(f.file, 'untrusted' + marker);
  await wait(50);
  assert.deepEqual(f.seen, []);
  const expected = [];
  for (const state of ['thinking', 'thinking', 'waiting', 'done', 'idle']) {
    const result = f.send(state);
    assert.equal(result.status, 0, result.stderr);
    assert.ok(!result.stdout.includes(marker));
    expected.push(state);
    await f.expect(expected);
    assert.match(readFileSync(f.file, 'utf8'), new RegExp('^' + state + ' [0-9a-f-]{36}$'));
    assert.deepEqual(readdirSync(f.dir), ['current.signal']);
  }
  stop();
  f.send('thinking');
  await wait(60);
  assert.deepEqual(f.seen, expected);
});

test('inactivity resets and cleanup cancels future callbacks', async t => {
  const f = fixture(t);
  const stop = f.watch({ thinkingMs: 75, doneMs: 500 });
  // Test expiry from publication. A synchronous child process can keep
  // the watcher blocked past this 75 ms lease on a busy Windows machine.
  // The preceding integration test exercises real CLI publication.
  writeFileSync(f.file, 'thinking 27d0e885-6d96-4f6f-aa2b-fbf326140aea');
  await f.expect(['thinking', 'idle']);
  writeFileSync(f.file, 'done a717dfce-a4d9-4200-ac79-304ab20d0315');
  await f.expect(['thinking', 'idle', 'done']);
  stop();
  await wait(600);
  assert.deepEqual(f.seen, ['thinking', 'idle', 'done']);
});

test('invalid state and config generation leave the state directory untouched', t => {
  const f = fixture(t);
  assert.equal(f.send('wrong').status, 1);
  for (const option of ['--hooks', '--hooks-powershell']) {
    const config = JSON.parse(f.send(option).stdout);
    const events = ['UserPromptSubmit','PermissionRequest','PreModelRequest','PostModelRequest','Stop','Interrupt','SessionEnd'];
    assert.deepEqual(Object.keys(config.hooks), events);
    for (const event of events) {
      const [group] = config.hooks[event];
      const [handler] = group.hooks;
      assert.equal(handler.type, 'command');
      assert.equal(handler.timeout, 3);
      assert.ok(handler.command.endsWith(' --hook ' + event));
      assert.ok(handler.command.includes('signal.mjs'));
    }
  }
  assert.deepEqual(readdirSync(f.options.cwd), []);
});

test('Windows generated hook runs outside the project directory', { skip: process.platform !== 'win32' }, t => {
  const f = fixture(t);
  const { hooks } = JSON.parse(f.send('--hooks').stdout);
  for (const event of ['UserPromptSubmit','PreModelRequest','PostModelRequest','Stop']) {
    const command = hooks[event][0].hooks[0].command;
    const input = JSON.stringify(f.data(event, event === 'PostModelRequest' ? {status:'completed'} : {}));
    const result = spawnSync(command, { ...f.options, input, shell: process.env.ComSpec || 'cmd.exe' });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), event === 'Stop' ? '{}' : '');
  }
  assert.match(readFileSync(join(f.dir, readdirSync(f.dir)[0]), 'utf8'), /^done /);
});

test('permission is observational, completion needs a fresh request and Stop, and input stays private', async t => {
  const f=fixture(t);
  f.watch({doneMs:160});
  f.hook('UserPromptSubmit');
  await f.expect(['thinking']);
  f.hook('PreModelRequest');
  f.hook('PermissionRequest');
  f.hook('PostModelRequest',{status:'completed'});
  await f.expect(['thinking','waiting']);
  const attempt={request_id:marker+'-request',attempt_number:2,kind:'sampling'};
  f.hook('PreModelRequest',attempt);
  f.hook('PostModelRequest',{...attempt,status:'completed'});
  await f.expect(['thinking','waiting','thinking']);
  const names=readdirSync(f.dir);
  assert.equal(names.length,1);
  assert.match(names[0],/^s-[0-9a-f]{32}\.signal$/);
  const payload=readFileSync(join(f.dir,names[0]),'utf8');
  assert.match(payload,/^ready [0-9a-f-]{36} [0-9a-f]{32} [0-9a-f]{32}$/);
  assert(!payload.includes(marker));
  f.hook('Stop');
  await f.expect(['thinking','waiting','thinking','done','idle']);
  f.hook('SessionEnd',{turn_id:null});
  assert.deepEqual(readdirSync(f.dir),[]);
});

test('failed requests, cancellation, interruption and unverified stops never celebrate', async t => {
  const f=fixture(t);
  f.watch();
  const expected=[];
  for(const outcome of ['failed','cancelled','Interrupt','unknown','stale','missing','failed-stop','late-cancel']){
    const turn={turn_id:'turn-'+outcome};
    f.hook('UserPromptSubmit',turn);
    expected.push('thinking');await f.expect(expected);
    if(outcome!=='missing'){
      f.hook('PreModelRequest',{...turn,request_id:'current'});
      const status=['failed','cancelled','unknown'].includes(outcome)?outcome:'completed';
      f.hook('PostModelRequest',{...turn,request_id:outcome==='stale'?'old':'current',status});
    }
    if(outcome==='Interrupt')f.hook('Interrupt',turn);
    if(outcome==='late-cancel')f.hook('PostModelRequest',{...turn,request_id:'current',status:'cancelled'});
    f.hook('Stop',outcome==='failed-stop'?{...turn,status:'failed'}:turn);
    expected.push('idle');await f.expect(expected);
  }
  assert(!f.seen.includes('done'));
});

test('a retry can recover but stale attempts and earlier turns cannot finish the new one',async t=>{
  const f=fixture(t);
  f.watch();
  const attempt={request_id:'req',attempt_number:1};
  f.hook('UserPromptSubmit');
  f.hook('PreModelRequest',attempt);
  await f.expect(['thinking']);
  f.hook('PostModelRequest',{...attempt,status:'failed',error:marker});
  await f.expect(['thinking','idle']);
  f.hook('PreModelRequest',{...attempt,attempt_number:2});
  f.hook('PostModelRequest',{...attempt,status:'cancelled'});
  f.hook('PostModelRequest',{...attempt,attempt_number:2,status:'completed'});
  f.hook('Interrupt',{turn_id:'previous'});
  f.hook('Stop',{turn_id:'previous'});
  await f.expect(['thinking','idle','thinking']);
  f.hook('Stop');
  await f.expect(['thinking','idle','thinking','done']);
  f.hook('SessionEnd',{turn_id:null});
  await f.expect(['thinking','idle','thinking','done','idle']);
});

test('waiting outranks other windows, releasing one never finishes another',async t=>{
  const f=fixture(t);
  f.watch();
  const b={session_id:'window-B'};
  f.hook('UserPromptSubmit');
  f.hook('UserPromptSubmit',b);
  await f.expect(['thinking']);
  f.hook('PermissionRequest');
  await f.expect(['thinking','waiting']);
  f.hook('PreModelRequest',b);
  f.hook('PostModelRequest',{...b,status:'completed'});
  f.hook('Stop',b);
  await wait(80);
  assert.deepEqual(f.seen,['thinking','waiting']);
  assert.equal(readdirSync(f.dir).length,2);
  f.hook('UserPromptSubmit',{...b,turn_id:'next'});
  f.hook('SessionEnd',{turn_id:null});
  await f.expect(['thinking','waiting','thinking']);
  f.hook('Interrupt',{...b,turn_id:'next'});
  await f.expect(['thinking','waiting','thinking','idle']);
});

test('invalid, oversized and subagent events do nothing, including in the absence of writable storage',t=>{
  const f=fixture(t);
  f.hook('UserPromptSubmit',null,'{'+marker);
  f.hook('UserPromptSubmit',{prompt:marker.repeat(66000)});
  f.hook('UserPromptSubmit',{agent_id:'child'});
  f.hook('UserPromptSubmit',{turn_id:null});
  f.hook('UserPromptSubmit',{hook_event_name:'Stop'});
  f.hook('Stop',{session_id:null});
  assert.deepEqual(readdirSync(f.options.cwd),[]);
  writeFileSync(join(f.options.cwd,'NiangMotionLab'),'');
  try { f.hook('PermissionRequest');f.hook('Stop'); }
  finally { rmSync(join(f.options.cwd,'NiangMotionLab')); }
});

test('expiring a wait never produces done and stale state cannot authorize a late success',async t=>{
  const f=fixture(t);
  f.hook('UserPromptSubmit');
  f.watch({waitingMs:100});
  f.hook('PermissionRequest');
  await f.expect(['waiting','idle']);
  f.hook('PreModelRequest');
  f.hook('PostModelRequest',{status:'completed'});
  await f.expect(['waiting','idle','thinking']);
  const path=join(f.dir,readdirSync(f.dir)[0]);
  const old=new Date(Date.now()-86_500_000);
  utimesSync(path,old,old);
  f.hook('Stop');
  f.hook('UserPromptSubmit',{session_id:'new'});
  assert.equal(existsSync(path),false);
  await wait(100);
  assert(!f.seen.includes('done'));
});
