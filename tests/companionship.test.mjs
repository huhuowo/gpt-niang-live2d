import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCompanionship } from '../src/companionship.mjs';
import { animate } from '../src/motion.mjs';
import { createAttention } from '../src/attention.mjs';

const head = { u: .56, v: .18, x: .1, y: .3, inside: true, near: true, head: true };
const away = { u: -.3, v: .5, x: -.8, y: -.2, inside: false, near: false, head: false };
const on = { touch: true, rub: true, glances: true, followMouse: true, stars: true, naps: true };
function fixture(random = () => 0) {
  const companion = createCompanionship(random);
  function frame(now, cursor = away, options = {}, action = { pose: {}, x: 0, y: 0 }) {
    const ms = companion.update(action, { now, dt: .02, cursor, state: 'idle', features: on, ...options });
    assert(Number.isFinite(ms) && ms >= 0);
    for (const [key, value] of Object.entries(action.pose)) assert(Number.isFinite(value), key);
    return { ms, ...action, ...action.pose };
  }
  return { ...companion, frame };
}

test('a slow approach catches her eye but a jump and an ordinary fly-by do not', () => {
  const { frame } = fixture();
  const move = (now, u) => frame(now, { ...head, head: false, u });
  move(0, .98);
  assert.equal(move(20, .55).ms, 0);
  for (let i = 0; i < 20; i++) move(40 + i * 20, .99 - i * .015);
  const curious = move(440, .68);
  assert(curious.ParamEyeBallY > .1 && curious.ParamBrowLY > .2);
  assert.equal(frame(1500).ms, 0);
});

test('a parked hand gets one squint and one curious peek, never a repeated demand', () => {
  const { frame } = fixture();
  frame(0, head);
  const expect = frame(900, head), peek = frame(1510, head);
  assert(expect.ParamEyeLOpen < .2 && expect.ParamEyeROpen < .2);
  assert(peek.ParamEyeLOpen > .65 && peek.ParamEyeROpen < .2);
  for (const t of [2500, 6000, 51000, 90000]) assert.equal(frame(t, head).ms, 0);
});

test('false starts lose their charm but the memory fades', () => {
  const { frame } = fixture();
  function tease(t) {
    frame(t, head);
    const face = frame(t + 900, head);
    frame(t + 1050);
    frame(t + 1300);
    return face;
  }
  const first = tease(0);
  tease(1600);
  const last = tease(3200);
  assert(last.ParamMouthForm < first.ParamMouthForm * .5);
  assert(last.ParamEyeLOpen > first.ParamEyeLOpen + .3);
  assert(Math.abs(tease(145000).ParamMouthForm - first.ParamMouthForm) < .01);
});

test('strokes invite a stronger nuzzle, and departure gets a single short pursuit', () => {
  const { frame, event } = fixture();
  function stroke(t) {
    event('rub', t);
    return frame(t + 620, head, { gesture: 'rub', age: 620 });
  }
  const a = stroke(0), b = stroke(2800);
  assert(b.ParamCheek > a.ParamCheek && b.ParamBodyPosX > a.ParamBodyPosX);
  frame(3500, away);
  assert(frame(3690, away).ParamEyeBallX < -.1);
  assert.equal(frame(4500, away).ParamEyeBallX, undefined);
  assert.equal(frame(6000, away).ms, 0);
});

test('repeated pats soften the native reaction and reset clears familiarity', () => {
  const { event, frame, reset } = fixture();
  function pat(t) {
    event('pat', t);
    const action = animate({ gesture: 'pat', age: 430 }, { tilt: 12, astra: true });
    return frame(t + 430, head, { gesture: 'pat', age: 430 }, action);
  }
  const first = pat(0);
  pat(550);
  const tired = pat(1100);
  assert(tired.ParamMouthForm < first.ParamMouthForm && tired.ParamEyeLOpen > first.ParamEyeLOpen);
  reset();
  assert.deepEqual(pat(3400).pose, first.pose);
});

test('starry eyes finish first, then a bounded afterglow settles without another trigger', () => {
  const { event, frame } = fixture();
  event('stars', 0);
  event('shake', 300);
  assert.deepEqual(frame(1200, away, { starAge: 1200 }).pose, {});
  assert(frame(2300).ParamCheek > .2);
  assert.equal(frame(3500).ms, 0);
  event('shake', 4000);
  assert(frame(4400).ParamMouthForm > .4);
  assert.equal(frame(5600).ms, 0);
});

test('drowsiness never keeps high frame rate on, waking opens one eye before straightening', () => {
  const { event, frame } = fixture();
  const sleepy = frame(2000, away, { drowsiness: .94 });
  assert(sleepy.ParamEyeLOpen < .6 && sleepy.ms === 0);
  assert.deepEqual(frame(2400, away, { state: 'sleep' }).pose, {});
  event('wake', 3000);
  const peek = frame(3290), awake = frame(3870);
  assert(peek.ParamEyeLOpen > .7 && peek.ParamEyeROpen < .1 && peek.y < -.25);
  assert(awake.ParamEyeLOpen === 1 && awake.ParamEyeROpen === 1 && Math.abs(awake.y) < .1);
  assert.equal(frame(4300).ms, 0);
});

test('an invitation makes one quiet movement and will not repeat if ignored', () => {
  const { frame } = fixture();
  assert.equal(frame(0).ms, 0);
  assert.equal(frame(47000).ms, 0);
  assert(frame(48000).ms > 0);
  assert(frame(48500).ParamAngleZ > 2);
  for (const t of [50000, 100000, 200000]) assert.equal(frame(t).ms, 0);
});

test('explicit invitation works during scripted previews and yields to touch without replay', () => {
  const { frame, event } = fixture(() => assert.fail('manual preview needs no randomness'));
  const options = { scripted: true };
  event('invite', 0);
  assert.equal(frame(0, away, options).ms, 1670);
  assert(frame(550, away, options).ParamMouthForm > .45);
  assert.equal(frame(1700, away, options).ms, 0);
  event('invite', 2100);
  event('rub', 2450);
  event('invite', 2480);
  const touch = frame(2860, head, { ...options, gesture: 'rub', age: 410 });
  assert(touch.ParamCheek > .2 && touch.ParamBrowLY === undefined);
  assert.equal(frame(5100, head, options).ms, 0);
  assert.equal(frame(6200, away, options).ms, 0);
  event('invite', 7000);
  assert.equal(frame(7400, away, { ...options, drowsiness: .75 }).ms, 0);
  assert.equal(frame(7700, away, options).ms, 0);
});

test('release can lead the pointer once, even without a sampled head exit', () => {
  const { frame, event } = fixture();
  event('rub', 0);
  frame(700);
  event('release', 960);
  const glance = frame(1160);
  assert(glance.ParamEyeBallX < -.1);
  event('release', 1480);
  assert.equal(frame(1810).ParamEyeBallX, undefined);
});

test('blocking contexts and disabled options do not trigger or replay reactions', () => {
  for (const state of ['thinking', 'done', 'sleep', 'waiting']) {
    const { frame, event } = fixture();
    event('rub', 0);
    assert.deepEqual(frame(350, head, { state }).pose, {});
    assert.equal(frame(490).ms, 0);
  }
  for (const options of [{ acting: true }, { busy: true }, { features: { ...on, followMouse: false } },
    { features: { ...on, touch: false, rub: false } }]) {
    const { frame } = fixture();
    assert.equal(frame(0, head, options).ms, 0);
    assert.equal(frame(950, head, options).ms, 0);
  }
  const { frame } = fixture(() => assert.fail('no spontaneous interaction'));
  for (const options of [{ scripted: true }, { features: { ...on, glances: false } }]) {
    assert.equal(frame(0, away, options).ms, 0);
    assert.equal(frame(60000, away, options).ms, 0);
  }
  for (const [name, key] of [['rub', 'rub'], ['pat', 'touch'], ['shake', 'followMouse'], ['stars', 'stars']]) {
    const f = fixture();
    f.event(name, 0);
    assert.equal(f.frame(name === 'stars' ? 2400 : 410, away, { features: { ...on, [key]: false } }).ms, 0);
  }
});

test('the composed interaction stays inside gaze, jaw and wing travel limits', () => {
  const { event, update } = fixture(), focus = createAttention();
  for (let now = 0; now < 6500; now += 20) {
    if (now === 400) event('rub', now);
    if (now === 3000) event('shake', now);
    const action = animate({ x: 1, y: 1 }, { astra: true });
    const context = { now, dt: .02, state: 'idle', age: 0, scripted: true,
      cursor: now < 1900 ? head : away, features: { ...on, followStrength: 1.2 } };
    focus(action, { ...context, strength: 1.2 });
    update(action, context);
    const p = action.pose;
    assert(action.x === 0 && action.y * 18 < 8.2);
    assert(Math.abs(p.ParamBodyPosX) <= .26 && Math.abs(p.ParamBodyPosY) <= .39);
    assert(Math.abs(p.ParamEyeBallX) <= 1 && Math.abs(p.ParamEyeBallY) <= 1);
    assert(!('ParamAngleX' in p || 'ParamAngleY' in p));
  }
});
