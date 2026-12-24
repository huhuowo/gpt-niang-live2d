import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { createClicks } from '../src/clicks.mjs';

// No decoder, audio device or real file. The bytes are distinct test markers.
function fixture(t, options = {}) {
  const pet = new EventTarget(), card = new EventTarget();
  const reports = [], media = [], revoked = [];
  const previous = { window: globalThis.window, document: globalThis.document };
  globalThis.window = new EventTarget();
  globalThis.document = { createElement(tag) {
    assert.equal(tag, 'audio');
    const player = {
      play() { return new Promise((_, reject) => { this.reject = reject; }); },
      pause() { this.paused = true; },
      removeAttribute(key) { delete this[key]; },
      load() { this.unloaded = this.paused && !this.src; },
    };
    media.push(player);
    return player;
  } };
  let seq = 0;
  t.mock.method(URL, 'createObjectURL', () => 'blob:mock-' + ++seq);
  t.mock.method(URL, 'revokeObjectURL', url => revoked.push(url));
  const clicks = createClicks({
    press: Uint8Array.of(1), release: Uint8Array.of(2), volume: .32, muted: true,
    enabled: true, report: kind => reports.push(kind), ...options,
  });
  clicks.bind(pet);
  clicks.bind(card);
  t.after(() => {
    clicks.destroy();
    Object.assign(globalThis, previous);
  });
  function send(target, type, pointerId = 1, button = 0) {
    target.dispatchEvent(Object.assign(new Event(type), { pointerId, button }));
  }
  return { clicks, pet, card, media, reports, revoked,
    down: (target = pet, id, button) => send(target, 'pointerdown', id, button),
    up: id => send(window, 'pointerup', id),
    cancel: id => send(window, 'pointercancel', id),
  };
}

test('a short click queues release through startup and press playback, reporting only playing events', t => {
  const { down, up, reports, media } = fixture(t);
  down();
  up();
  up();
  assert.equal(media.length, 1);
  assert.equal(media[0].muted, true);
  assert.equal(media[0].volume, .32);
  assert.deepEqual(reports, []);
  media[0].onplaying();
  media[0].onended();
  assert.ok(media[0].unloaded);
  assert.equal(media.length, 2);
  assert.deepEqual(reports, ['press']);
  media[1].onplaying();
  media[1].onended();
  assert.deepEqual(reports, ['press', 'release']);
  assert.ok(media[1].unloaded);
});

test('holding the card waits for the matching pointerup and ignores other buttons', t => {
  const { clicks, card, media, down, up, cancel } = fixture(t);
  clicks.bind(card);
  down(card, 1, 2);
  up();
  assert.equal(media.length, 0);
  down(card, 7);
  media[0].onended();
  cancel(2);
  up(2);
  assert.equal(media.length, 1);
  up(7);
  assert.equal(media.length, 2);
});

test('a new press supersedes queued release, stale failures, and ongoing release', async t => {
  const { card, media, down, up, reports } = fixture(t);
  down();
  up();
  const { onended, onplaying, reject, src } = media[0];
  down(card);
  up();
  assert.ok(media[0].unloaded);
  assert.equal(media[1].src, src);
  onplaying();
  onended();
  reject(new Error('late abort'));
  await Promise.resolve();
  assert.deepEqual(reports, []);
  assert.equal(media.length, 2);
  media[1].onended();
  assert.equal(media.length, 3);
  down();
  assert.ok(media[2].unloaded);
  assert.equal(media.length, 4);
});

test('cancel, disable and teardown discard pending playback and release resources', t => {
  const { clicks, media, pet, card, down, up, cancel, revoked } = fixture(t, { enabled: false });
  down();
  assert.equal(media.length, 0);
  clicks.enable(true);
  down();
  cancel();
  up();
  assert.ok(media[0].unloaded);
  assert.equal(media.length, 1);
  down();
  up();
  clicks.enable(false);
  assert.ok(media[1].unloaded);
  assert.deepEqual(revoked, ['blob:mock-1']);
  clicks.enable(true);
  down();
  up();
  media[2].onended();
  clicks.destroy();
  clicks.destroy();
  assert.ok(media[3].unloaded);
  assert.deepEqual(revoked, ['blob:mock-1', 'blob:mock-2', 'blob:mock-3']);
  for (const target of [pet, card]) assert.equal(getEventListeners(target, 'pointerdown').length, 0);
  for (const type of ['pointerup', 'pointercancel']) assert.equal(getEventListeners(window, type).length, 0);
});

test('missing or unplayable press does not suppress release', async t => {
  const { media, reports, down, up } = fixture(t);
  down();
  up();
  media[0].reject(new Error('blocked'));
  await Promise.resolve();
  media[1].onplaying();
  assert.deepEqual(reports, ['release']);
  down();
  media[2].onerror();
  up();
  assert.equal(media.length, 4);
});

test('a standalone release only plays on a matching click', t => {
  const { media, reports, down, up } = fixture(t, { press: null });
  up();
  down();
  assert.equal(media.length, 0);
  up();
  media[0].onplaying();
  assert.deepEqual(reports, ['release']);
});
