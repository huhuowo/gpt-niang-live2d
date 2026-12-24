import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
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
