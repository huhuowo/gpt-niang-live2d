import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { PassThrough } from 'node:stream';
import { exchangeQuota, normalizeLimits, officialCliPath, stopQuota } from '../src/usage.mjs';
import { formatQuota } from '../lib/src/core/quota.mjs';

const now = 1_800_000_000_000;
const sample = { planType: 'plus',
  primary: { windowDurationMins: 300, usedPercent: 25, resetsAt: now / 1000 + 120 },
  secondary: { windowDurationMins: 10080, usedPercent: 91.1, resetsAt: now / 1000 + 3600 } };

test('only the recognized, registered package layout is acceptable', () => {
  const name = 'OpenAI.Codex_1.2.3.4_x64__2p2nqsd0c76g0';
  const root = 'X:\\Program Files\\WindowsApps\\' + name;
  assert.equal(officialCliPath(name, root), root + '\\app\\resources\\codex.exe');
  for (const bad of ['X:\\Downloads\\', 'X:\\Other\\WindowsApps\\', '\\\\example\\WindowsApps\\',
    'X:\\Profiles\\Test\\AppData\\Local\\OpenAI\\Codex\\bin\\']) {
    assert.equal(officialCliPath(name, bad + name), null);
  }
  assert.equal(officialCliPath(name + '_mirror', root + '_mirror'), null);
  assert.equal(officialCliPath(name, root + '.bak'), null);
});

test('Codex bucket takes precedence, and unrelated account data never reaches the UI', () => {
  const status = normalizeLimits({ accountId: 'omit-me', rateLimits: { planType: 'free' },
    rateLimitsByLimitId: { codex: sample, other: { secondary: sample.secondary } } }, now);
  assert.equal(status.planLabel, 'Plus');
  assert.equal(status.queryOk, true);
  assert.ok(!JSON.stringify(status).includes('omit-me'));
  const view = formatQuota(status, 'countdown', now);
  assert.equal(view.header, '剩余额度');
  assert.deepEqual(view.rows.map(x => [x.label, x.leftText]), [['5 小时', '75%'], ['每周', '8.9%']]);
  assert.equal(view.rows[0].resetText, '2 分钟后重置');
  const unrelated = normalizeLimits({ rateLimits: sample, rateLimitsByLimitId: { unrelated: sample } });
  assert.equal(unrelated.ok, false);
  assert.deepEqual(unrelated.windows, []);
});

test('individual, missing and invalid limits remain distinguishable', () => {
  const personal = normalizeLimits({ rateLimits: { planType: 'business',
    individualLimit: { limit: '100.25', used: '20.5', remainingPercent: 80 } } });
  assert.equal(personal.windows[0].amountRemaining, 79.75);
  assert.equal(personal.windows[0].remaining, 80);
  assert.equal(formatQuota(personal).rows[0].label, '个人额度');
  assert.equal(formatQuota(personal).rows[1].visible, false);
  const derived = normalizeLimits({ rateLimits: { individualLimit: { limit: 80, used: 60 } } });
  assert.equal(derived.windows[0].remaining, 25);
  const empty = normalizeLimits({ rateLimits: {} });
  assert.equal(empty.ok, false);
  assert.equal(empty.queryOk, true);
  assert.equal(empty.errorCode, 'NO_WINDOWS');
  for (const bad of [sample.primary, { usedPercent: -1, windowDurationMins: 60 },
    { usedPercent: 101, windowDurationMins: 60 }, { usedPercent: 1, windowDurationMins: 0 }]) {
    const status = normalizeLimits({ rateLimits: { ...sample, secondary: bad } });
    assert.equal(status.queryOk, false);
    assert.equal(status.errorCode, 'INVALID_WINDOWS');
    assert.equal(status.windows.length, 1);
  }
});

// In-memory JSONL service. These tests never discover or start a real CLI.
function fakeServer({ hang = false } = {}) {
  const child = new EventEmitter();
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.requests = [];
  child.kills = 0;
  child.closed = false;
  child.stdin.on('data', line => child.requests.push(JSON.parse(line)));
  child.reply = message => child.stdout.write(JSON.stringify(message) + '\n');
  child.close = () => {
    if (child.closed) return;
    child.closed = true;
    child.stdout.end();
    child.emit('close', 0);
  };
  child.kill = () => { child.kills++; child.close(); };
  if (!hang) child.stdin.once('finish', child.close);
  return child;
}

test('quota protocol handles split messages, ignores notifications, and closes without account/read', async () => {
  const before = process.listenerCount('exit');
  const server = fakeServer();
  const reading = exchangeQuota(server);
  assert.equal(server.requests.length, 1);
  server.reply({ method: 'notification', params: { private: 'ignored' } });
  server.reply({ id: 2, result: { rateLimits: {} } });
  server.stdout.write('noise\n{"id":1,"res');
  server.stdout.write('ult":{}}\r\n');
  assert.deepEqual(server.requests.map(x => x.method),
    ['initialize', 'initialized', 'account/rateLimits/read']);
  assert.deepEqual(server.requests[2].params, {});
  server.reply({ id: 2, result: { rateLimits: sample } });
  const result = await reading;
  assert.equal(result.ok, true);
  assert.ok(server.closed);
  assert.equal(server.kills, 0);
  assert.equal(process.listenerCount('exit'), before);
});

test('service errors, truncated responses and a stalled child never leak or persist', async () => {
  const server = fakeServer();
  const reading = exchangeQuota(server);
  server.reply({ id: 1, result: {} });
  server.reply({ id: 2, error: { message: 'never-display-me' } });
  const status = await reading;
  assert.equal(status.ok, false);
  assert.ok(!JSON.stringify(status).includes('never-display-me'));
  assert.ok(server.closed);
  const early = fakeServer();
  const dropped = exchangeQuota(early);
  early.close();
  assert.equal((await dropped).ok, false);
  const stalled = fakeServer({ hang: true });
  assert.equal((await exchangeQuota(stalled, 10, 10)).errorCode, 'TIMEOUT');
  assert.equal(stalled.kills, 1);
  assert.ok(stalled.closed);
});

test('shutdown closes an in-progress child and removes its exit handler', async () => {
  const before = process.listenerCount('exit');
  const server = fakeServer({ hang: true });
  const reading = exchangeQuota(server);
  stopQuota();
  assert.equal((await reading).errorCode, 'CANCELLED');
  assert.ok(server.closed);
  assert.equal(process.listenerCount('exit'), before);
});

// Run the actual module in a real Node worker, with neither a CLI launcher
// nor package discovery present in the test copy. No production override.
async function isolatedReader(mode) {
  const plan = new URL('../lib/runtime/plan.mjs', import.meta.url);
  const source = readFileSync(new URL('../src/usage.mjs', import.meta.url), 'utf8')
    .replace("import { spawn } from 'node:child_process';",
      "import { EventEmitter } from 'node:events'; import { PassThrough } from 'node:stream';")
    .replace("'../lib/runtime/plan.mjs'", JSON.stringify(plan.href))
    .replace("kind: 'niang-quota', stop", "kind: 'niang-quota', stop, probe")
    .replace('}, 1500);', '}, 25);')
    .replace(/export async function installedCodex\(\) \{[\s\S]*?\n\}/, `
      const mode = ${JSON.stringify(mode)};
      export const probe = workerData?.probe ?? new Int32Array(new SharedArrayBuffer(20));
      ${fakeServer.toString()}
      if (workerData?.probe && mode === 'startup') Atomics.wait(probe, 1, 0, 3000);
      function pause(stage) {
        if (mode !== stage) return;
        Atomics.store(probe, 0, 1);
        Atomics.notify(probe, 0);
        if (stage === 'discover' || stage === 'spawn') Atomics.wait(probe, 1, 0, 3000);
      }
      async function installedCodex() {
        pause('discover');
        if (mode === 'stuck') {
          pause('stuck');
          Atomics.wait(probe, 1, 0, 3000);
        }
        if (mode === 'missing') return null;
        if (mode === 'crash') queueMicrotask(() => { throw Error('private-worker-detail'); });
        return 'fake';
      }
      function spawn() {
        Atomics.add(probe, 2, 1);
        if (mode === 'throw') throw Error('private-worker-detail');
        pause('spawn');
        const child = fakeServer({hang: mode !== 'ok'});
        child.on('close', () => Atomics.add(probe, 4, 1));
        child.stdin.on('data', line => {
          Atomics.add(probe, 3, 1);
          pause('handshake');
          if (mode === 'handshake') return;
          const {id} = JSON.parse(line);
          if (id === 1) child.reply({id, result:{}});
          if (id === 2) child.reply({id, result:{private:'omit-me', rateLimits:${JSON.stringify(sample)}}});
        });
        child.stdin.on('finish', () => pause('closing'));
        return child;
      }
    `);
  assert.doesNotMatch(source, /node:child_process|import\('koffi'\)|GetPackagesByPackageFamily/);
  assert.match(source, /stop, probe/);
  assert.match(source, /\}, 25\);/);
  return import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
}

test('one worker per in-flight read returns only normalized status and drains on exit', async () => {
  const reader = await isolatedReader('ok');
  assert.equal(reader.drainQuota(), null);
  const first = reader.readQuota();
  assert.equal(reader.readQuota(), first);
  const drain = reader.drainQuota();
  assert.ok(drain instanceof Promise);
  const result = await first;
  assert.equal(result.ok, true);
  assert.equal(result.windows[0].remaining, 75);
  assert.doesNotMatch(JSON.stringify(result), /omit-me/);
  await drain;
  assert.equal(reader.drainQuota(), null);
  assert.deepEqual([...reader.probe.slice(2,5)], [1,3,1]);
  assert.equal((await reader.readQuota()).ok, true);
  assert.deepEqual([...reader.probe.slice(2,5)], [2,6,2]);
});

test('cancellation reaches startup, discovery, blocked spawn, handshake and pending close', async () => {
  for (const [stage, counts] of [
    ['startup',[0,0,0]], ['discover',[0,0,0]], ['spawn',[1,0,1]],
    ['handshake',[1,1,1]], ['closing',[1,3,1]],
  ]) {
    const reader = await isolatedReader(stage);
    const reading = reader.readQuota(), drain = reader.drainQuota();
    if (stage !== 'startup') {
      const value = await Atomics.waitAsync(reader.probe, 0, 0, 3000).value;
      assert.notEqual(value, 'timed-out', stage);
    }
    reader.stopQuota(); reader.stopQuota();
    assert.equal(reader.drainQuota(), drain);
    assert.equal((await Promise.race([reading, null]))?.errorCode, 'CANCELLED', stage);
    // Even after the fallback timer, a slow CreateProcess must get a chance
    // to close the returned child without ever sending an initialize request.
    if (stage === 'spawn') await new Promise(resolve => setTimeout(resolve, 70));
    Atomics.store(reader.probe, 1, 1);
    Atomics.notify(reader.probe, 1);
    assert.equal((await reading).errorCode, 'CANCELLED', stage);
    await drain;
    assert.equal(reader.drainQuota(), null);
    assert.deepEqual([...reader.probe.slice(2,5)], counts, stage);
  }
});

test('a blocked spawn times out on screen but keeps the only worker until cleanup', async t => {
  const reader = await isolatedReader('spawn');
  reader.probe.fill(0);
  // Advance only the parent deadline. The worker remains blocked in spawn
  // until explicitly released, even after the fallback termination timer.
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const reading = reader.readQuota(), drain = reader.drainQuota();
  try {
    assert.notEqual(await Atomics.waitAsync(reader.probe, 0, 0, 3000).value, 'timed-out');
    t.mock.timers.tick(19999);
    assert.equal(await Promise.race([reading, 'pending']), 'pending');
    t.mock.timers.tick(1);
    const status = await Promise.race([reading, null]);
    assert.equal(status?.errorCode, 'TIMEOUT');
    assert.equal(status.error, '查询超时，请稍后重试');
    t.mock.timers.tick(1600);
    assert.equal(await Promise.race([drain, 'pending']), 'pending');
    assert.equal(reader.drainQuota(), drain);
    assert.equal(reader.readQuota(), reading);
    reader.stopQuota();
    assert.equal(await reader.readQuota(), status);
    assert.deepEqual([...reader.probe.slice(2,5)], [1,0,0]);
  } finally {
    Atomics.store(reader.probe, 1, 1);
    Atomics.notify(reader.probe, 1);
    await drain;
  }
  assert.equal(reader.drainQuota(), null);
  assert.deepEqual([...reader.probe.slice(2,5)], [1,0,1]);
  assert.equal((await reading).errorCode, 'TIMEOUT');
});

test('a stalled bootstrap with no child is interrupted on shutdown', async () => {
  const reader = await isolatedReader('stuck');
  const reading = reader.readQuota();
  assert.notEqual(await Atomics.waitAsync(reader.probe, 0, 0, 3000).value, 'timed-out');
  reader.stopQuota();
  await reader.drainQuota();
  assert.equal((await reading).errorCode, 'CANCELLED');
  assert.equal(reader.drainQuota(), null);
  assert.equal(reader.probe[2], 0);
});

test('worker errors stay private and never leave a stuck request', async () => {
  for (const mode of ['throw','crash','missing']) {
    const reader = await isolatedReader(mode);
    const status = await reader.readQuota();
    assert.equal(status.errorCode, mode === 'missing' ? 'NOT_INSTALLED' : 'UNAVAILABLE');
    assert.doesNotMatch(JSON.stringify(status), /private-worker-detail/);
    assert.equal(reader.drainQuota(), null);
  }
});
