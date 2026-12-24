import test from 'node:test';
import assert from 'node:assert/strict';
import { createExcitement } from '../src/excitement.mjs';

const tau = Math.PI * 2;
function path(duration, count, xy, start = 0) {
  return Array.from({ length: count + 1 }, (_, i) => [...xy(i / count), start + i * duration / count]);
}
function circle({ x = .5, y = .5, rx = .23, ry = rx, turns = 1, dir = 1, ms = 520, n = 26, t = 0 } = {}) {
  return path(ms, n, p => [x + rx * Math.cos(tau * turns * p), y + dir * ry * Math.sin(tau * turns * p)], t);
}
function shake({ angle = 0, r = .23, ms = 600, n = 30, t = 0 } = {}) {
  return path(ms, n, p => {
    const a = Math.cos(tau * 2 * p) * r;
    return [.5 + Math.cos(angle) * a, .5 + Math.sin(angle) * a];
  }, t);
}
function run(points, detector = createExcitement(), size = 208) {
  const hits = [];
  for (const [x, y, t, blocked] of points)
    if (detector.sample(x, y, size, t, blocked)) hits.push(detector.direction);
  return hits;
}

test('horizontal, vertical and diagonal shakes, at both polling rates and multiple DIP sizes', () => {
  for (const angle of [0, Math.PI / 2, -Math.PI / 4, 2.5]) {
    for (const size of [104, 208, 416]) {
      assert.deepEqual(run(shake({ angle }), undefined, size), [0]);
      assert.deepEqual(run(shake({ angle, ms: 648, n: 12 }), undefined, size), [0]);
    }
  }
});

test('both directions, off-center oval, outside the canvas and preceded by an approach stroke', () => {
  for (const dir of [-1, 1]) {
    assert.deepEqual(run(circle({ x: .16, y: .25, rx: .185, ry: .12, dir })), [dir]);
    assert.deepEqual(run(circle({ x: 1.1, y: -.08, rx: .16, n: 9, ms: 486, dir })), [dir]);
    const approach = path(120, 5, p => [.2 + .37 * p, .35 + .34 * p]);
    assert.deepEqual(run(approach.concat(circle({ x: .46, y: .69, rx: .11, dir, t: 140 }))), [dir]);
  }
});

test('ignore slow motions, a single sweep, one return, partial circles, jitter and distant gestures', () => {
  for (const points of [
    circle({ ms: 2000, n: 90 }), shake({ ms: 2200, n: 100 }),
    path(300, 20, p => [-.25 + 1.5 * p, .6]),
    path(300, 20, p => [.5 + .24 * Math.cos(tau * p), .4]),
    circle({ turns: .7 }), circle({ x: 1.7 }), shake({ r: .048 }),
    circle({ rx: .045, ms: 260, n: 15 }),
    path(650, 45, p => [.5 + .03 * Math.sin(138 * p), .5 + .04 * Math.cos(92 * p)]),
    path(440, 16, p => [p * 16 % 2 ? 1.1 : -.1, .5]),
    path(96, 12, p => [p * 12 % 2 ? .67 : .27, .5])
  ]) assert.deepEqual(run(points), []);
});

test('drag, rescale, pause, stationary samples, leaving the region and invalid data break a gesture', () => {
  for (const breaker of [
    [.6, .5, 310, true], [1.4, .5, 310], [.5, NaN, 310]
  ]) {
    const p = shake();
    p.splice(16, 0, breaker);
    assert.deepEqual(run(p), []);
  }
  const first = circle().slice(0, 14), second = circle().slice(14);
  assert.deepEqual(run(first.concat(second.map(([x,y,t]) => [x,y,t+300]))), []);
  const still = Array.from({ length: 10 }, (_, i) => [...first.at(-1).slice(0, 2), 280 + 20*i]);
  assert.deepEqual(run(first.concat(still, second.map(([x,y,t]) => [x,y,t+200]))), []);
  const detector = createExcitement();
  assert.deepEqual(run(first, detector, 208), []);
  assert.deepEqual(run(second, detector, 240), []);
  assert.deepEqual(run(shake().map(v => [...v,true])), []);
});

test('cooldown persists across blocked samples, direction is read-only, reset starts fresh', () => {
  const d = createExcitement();
  assert.deepEqual(run(circle(), d), [1]);
  assert.throws(() => { d.direction = 99; }, TypeError);
  assert.equal(d.sample(.2, .3, 208, 680, true), false);
  assert.deepEqual(run(shake({ t: 700 }), d), []);
  assert.equal(d.direction, 1);
  assert.deepEqual(run(circle({ t: 3200, dir: -1 }), d), [-1]);
  d.reset();
  assert.equal(d.direction, 0);
  assert.deepEqual(run(shake({ t: 3880 }), d), [0]);
});

test('a fast poller preserves the full turn at different phases', () => {
  for (const dt of [8, 16, 19, 27, 54]) {
    for (const ms of [320, 480, 640, 760]) {
      for (const dir of [-1, 1]) {
        for (const offset of [.09, .27, .69]) {
          const p = path(ms, Math.round(ms / dt), t => [
            .5 + .23 * Math.cos(tau * (t + offset)),
            .5 + .23 * dir * Math.sin(tau * (t + offset))
          ]);
          assert.deepEqual(run(p), [dir]);
        }
      }
    }
  }
});
