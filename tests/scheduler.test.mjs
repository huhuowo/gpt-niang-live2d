import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createScheduler } from '../src/scheduler.mjs';

const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, a + ' vs ' + b);

test('the selected limit holds across long pauses even with legacy power flags', () => {
  for (const frameLimit of [50,60]) for (const legacy of [{},{adaptive:true},{saver:true,saverHz:4}]){
    const clock=createScheduler();
    for(const t of [0,3099,3100,25099,25100,120000,600000]){
      const frame=clock.begin(t,{frameLimit,...legacy,sleeping:t>30000});
      assert.equal(frame.hz,frameLimit);
      assert(frame.dt<=.025);
    }
  }
});
test('one visible minute runs at the target with no activity required',()=>{
  for(const frameLimit of [50,60]){
    const clock=createScheduler();
    let count=0;
    for(let t=0;t<60000;count++){
      clock.begin(t,{frameLimit});
      t+=3+Math.ceil(clock.delay(t+3));
    }
    assert.equal(count,frameLimit*60);
  }
});
test('switching limits starts a fresh deadline and invalid limits fall back to 60',()=>{
  const clock=createScheduler();
  clock.begin(0);
  assert.equal(clock.begin(17,{frameLimit:50}).hz,50);
  close(clock.delay(20),17);
  for(const frameLimit of [0,20,30,Infinity,'50',90])assert.equal(clock.begin(55,{frameLimit}).hz,60);
});

test('hidden time never advances the solver, nor schedules any frames', () => {
  const clock = createScheduler();
  clock.begin(0);
  assert.deepEqual(clock.begin(100, { running: false }), { hz: 0, dt: 0, late: 0 });
  assert.equal(clock.delay(101), null);
  clock.reset(90000);
  const first = clock.begin(90000);
  assert.equal(first.hz, 60);
  assert.equal(first.late, 0);
  close(first.dt, 1 / 60);
});

test('animation steps follow elapsed time and cap long stalls at either target',()=>{
  for(const frameLimit of [50,60]){
    const clock=createScheduler(),options={frameLimit};
    close(clock.begin(0,options).dt,1/frameLimit);
    close(clock.begin(16,options).dt,.016);
    close(clock.begin(90,options).dt,.025);
    close(clock.begin(111,options).dt,.021);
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
    clock.begin(now);
    const end = now + 3;
    now = end + Math.ceil(clock.delay(end));
  }
  assert.ok(Math.abs(now - 10000) <= 1);
  const lateFrame = clock.begin(10013);
  close(lateFrame.late, 13);
  close(clock.delay(10016), 1000 / 60 - 3);
});

test('a clamped browser timer can borrow spare time from the next frame without accumulating drift',()=>{
  const clock=createScheduler();
  let t=0;
  for(let i=0;i<600;i++){
    clock.begin(t);
    const end=t+(i%5===0?17:6);
    t=end+Math.max(4,Math.round(clock.delay(end)));
  }
  assert(Math.abs(t-10000)<=1);
});

test('brief heavy draws keep yielding, sustained pressure backs off at either limit',()=>{
  for(const frameLimit of [50,60]){
    const clock=createScheduler(),period=1000/frameLimit;
    let t=0;
    for(const gap of [3,3,3,8,8]){
      const {late}=clock.begin(t,{frameLimit});
      close(late,0);
      const end=t+period+7;
      close(clock.delay(end),gap);
      t=end+gap;
    }
    clock.begin(t,{frameLimit});
    t+=period;
    clock.delay(t-period+3);
    clock.begin(t,{frameLimit});
    close(clock.delay(t+period+7),3);
  }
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
