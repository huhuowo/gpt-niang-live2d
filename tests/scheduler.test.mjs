import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createScheduler } from '../src/scheduler.mjs';

const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, a + ' vs ' + b);

test('default cadence starts at the selected limit and decays from the last activity', () => {
  for (const frameLimit of [50, 60]) {
    const clock = createScheduler();
    const rate = t => clock.begin(t, { frameLimit }).hz;
    clock.reset(100);
    assert.deepEqual([100, 3099, 3100, 25099, 25100].map(rate), [frameLimit, frameLimit, 30, 30, 20]);
    clock.wake(25120);
    assert.deepEqual([25121, 28119, 28120, 50120].map(rate), [frameLimit, frameLimit, 30, 20]);
  }
});

test('continuous actions and overlapping wake periods stay fast without exceeding 50 Hz', () => {
  const clock = createScheduler();
  const limits = { frameLimit: 50 };
  clock.begin(0, limits);
  clock.wake(100, 6000);
  clock.wake(200, 50);
  assert.equal(clock.begin(6000, limits).hz, 50);
  assert.equal(clock.begin(6100, limits).hz, 30);
  assert.equal(clock.begin(30000, { ...limits, active: true }).hz, 50);
  assert.equal(clock.begin(32999, limits).hz, 50);
  assert.equal(clock.begin(33000, limits).hz, 30);
});

test('one quiet minute budgets only 1540 draws while continuous following keeps 60 Hz', () => {
  function minute(options) {
    const clock = createScheduler();
    const counts = {};
    let t = 0;
    while (t < 60000) {
      const { hz } = clock.begin(t, options);
      counts[hz] = (counts[hz] || 0) + 1;
      t += 3 + Math.ceil(clock.delay(t + 3));
    }
    return counts;
  }
  assert.deepEqual(minute({}), { 60: 180, 30: 660, 20: 700 });
  assert.deepEqual(minute({ active: true }), { 60: 3600 });
  assert.deepEqual(minute({ adaptive: false }), { 60: 3600 });
});

test('fixed frame rate disables idle decay while sleep and explicit saver keep their own limits', () => {
  for (const adaptive of [true, false]) for (const saverHz of [4, 8]) {
    const clock = createScheduler();
    const options = { adaptive, saverHz };
    clock.begin(0, options);
    assert.equal(clock.begin(30000, options).hz, adaptive ? 20 : 60);
    assert.equal(clock.begin(30100, { ...options, sleeping: true }).hz, 12);
    const saver = { ...options, saver: true };
    clock.wake(30300);
    assert.equal(clock.begin(30301, saver).hz, 60);
    assert.equal(clock.begin(31550, saver).hz, saverHz);
    assert.equal(clock.begin(31570, { ...saver, active: true }).hz, 60);
    assert.equal(clock.begin(31590, { ...saver, sleeping: true }).hz, saverHz);
  }
});

test('slow timers can be preempted once and an input flood cannot starve the first frame', () => {
  const clock = createScheduler();
  clock.begin(0);
  assert.equal(clock.wake(2), false);
  for (const time of [4000, 31000]) {
    assert.ok(clock.begin(time).hz <= 30);
    assert.ok(clock.delay(time + 3) > 25);
    assert.equal(clock.wake(time + 5), true);
    assert.equal(clock.wake(time + 5.5), false);
    const frame = clock.begin(time + 6);
    assert.equal(frame.hz, 60);
    assert.equal(frame.late, 0);
    close(clock.delay(time + 9), 1000 / 60 - 3);
  }
});

test('hidden time never advances the solver, nor schedules any frames', () => {
  const clock = createScheduler();
  clock.begin(0);
  assert.deepEqual(clock.begin(100, { running: false }), { hz: 0, dt: 0, late: 0 });
  assert.equal(clock.delay(101), null);
  assert.equal(clock.wake(200), false);
  clock.reset(90000);
  const first = clock.begin(90000);
  assert.equal(first.hz, 60);
  assert.equal(first.late, 0);
  close(first.dt, 1 / 60);
});

test('low frame rates integrate actual elapsed time, with capped steps on wake and stalls', () => {
  for (const [hz, options, start] of [
    [30, {}, 3500], [20, {}, 30000], [12, { sleeping: true }, 5000],
    [8, { saver: true }, 0], [4, { saver: true, saverHz: 4 }, 0]
  ]) {
    const clock = createScheduler();
    clock.reset(0);
    const period = 1000 / hz;
    assert.equal(clock.begin(start, options).hz, hz);
    close(clock.begin(start + period, options).dt, 1 / hz);
    const wakeAt = start + 1.9 * period;
    clock.wake(wakeAt);
    const resumed = clock.begin(wakeAt + 1);
    assert.equal(resumed.hz, 60);
    assert.ok(resumed.dt > 0 && resumed.dt <= .025);
    close(clock.begin(wakeAt + 2000).dt, .025);
  }
});

test('waiting catches up under stalls without speeding up normal input or replaying hidden time', () => {
  const clock = createScheduler();
  clock.begin(0);
  const early = clock.begin(120, { motionAgeMs: 30 });
  close(early.dt, .025);
  close(early.motionDt, .030);
  const late = clock.begin(245, { motionAgeMs: 155 });
  close(late.dt, .025);
  close(late.motionDt, .100);
  close(clock.begin(370).motionDt, .025);
  clock.reset(91000);
  close(clock.begin(91000, { motionAgeMs: 90630 }).motionDt, 1 / 60);
});

test('thinking to waiting clears one degree by 640 ms even at five frames per second', () => {
  for (const fps of [5, 6, 8, 10, 15, 30, 50, 60]) {
    const clock = createScheduler();
    clock.begin(0);
    let pitch = -16.74;
    for (let i = 1; i * 1000 / fps <= 640; i++) {
      const age = i * 1000 / fps;
      const { dt, motionDt } = clock.begin(age, { motionAgeMs: age });
      if (fps >= 50) close(dt, motionDt);
      const t = Math.min(1, age / 380);
      const goal = 2.16 + 1.8 * t * t * (3 - 2 * t);
      const gain = 1 - Math.exp(-8 * motionDt);
      assert.ok(gain > 0 && gain < .56);
      pitch += (goal - pitch) * gain;
    }
    assert.ok(pitch > 1 && pitch <= 3.96, fps + ' fps, pitch ' + pitch);
  }
});

test('timer rounding does not drift, long timer stalls restart the frame budget', () => {
  const clock = createScheduler();
  let now = 0;
  for (let i = 0; i < 600; i++) {
    clock.begin(now, { adaptive: false });
    const end = now + 3;
    now = end + Math.ceil(clock.delay(end));
  }
  assert.ok(Math.abs(now - 10000) <= 1);
  const lateFrame = clock.begin(10013, { adaptive: false });
  close(lateFrame.late, 13);
  close(clock.delay(10016), 1000 / 60 - 3);
});

test('sustained misses back off until a frame meets its deadline',()=>{
  const clock=createScheduler();
  clock.begin(0);
  assert.equal(clock.delay(36),3);
  clock.begin(39);assert.equal(clock.delay(81),8);
  clock.begin(89);clock.delay(92);
  clock.begin(106);assert.equal(clock.delay(142),3);
});

test('a long draw does not force an immediate catch-up draw or double-count lateness', () => {
  const clock = createScheduler();
  clock.begin(0);
  const gap = clock.delay(76);
  assert.ok(gap >= 2 && gap <= 4);
  const next = clock.begin(76 + gap);
  assert.equal(next.late, 0);
  close(clock.delay(79 + gap), 1000 / 60 - 3);
});
