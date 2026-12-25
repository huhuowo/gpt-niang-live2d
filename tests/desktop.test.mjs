import { test } from 'node:test';
import assert from 'node:assert/strict';
import koffi from 'koffi';
import { createDesktop } from '../src/desktop.mjs';

function mockWindows(t, windows) {
  let cursor = 0;
  const counts = { scans: 0, closed: 0, enumerations: 0, foreground: 0 };
  const rows = () => Object.values(windows);
  function read(_, entry) {
    const row = rows()[cursor++];
    if (!row) return 0;
    const wide = koffi.sizeof('void *') === 8;
    assert.equal(entry.readUInt32LE(0), wide ? 568 : 556);
    entry.writeUInt32LE(row.pid, 8);
    entry.write(row.name + '\0', wide ? 44 : 36, 'utf16le');
    return 1;
  }
  const bindings = {
    CreateToolhelp32Snapshot() { counts.scans++; return 7; },
    Process32FirstW(...args) { cursor = 0; return read(...args); },
    Process32NextW: read,
    OpenProcess(access,inherit,pid) {
      assert.equal(access,0x1000);assert.equal(inherit,0);
      return rows().find(w=>w.pid===pid)?.family ? pid : 0;
    },
    GetPackageFamilyName(pid,n,out){
      const name=rows().find(w=>w.pid===pid)?.family;
      n[0]=name.length+1;out.write(name+'\0','utf16le');return 0;
    },
    CloseHandle(h) { if(h===7)counts.closed++; },
    GetForegroundWindow() { return counts.foreground; },
    GetWindow(h, direction) {
      assert.equal(direction, 3);
      counts.steps = (counts.steps || 0) + 1;
      if (counts.switchAt === h) counts.foreground = 99;
      return windows[h]?.above || 0;
    },
    GetWindowLongW(h, field) {
      assert.equal(field, -20);
      return windows[h].exStyle || 0;
    },
    EnumWindows(cb) {
      counts.enumerations++;
      for (const key of Object.keys(windows)) cb(+key);
      return 1;
    },
    GetWindowThreadProcessId(h, out) { out[0] = windows[h]?.pid; return out[0] || 0; },
    IsWindowVisible(h) { return !windows[h].hidden; },
    IsIconic(h) { return windows[h].iconic; },
    DwmGetWindowAttribute(h, id, out) {
      const w = windows[h];
      if (id === 14) { out.writeUInt32LE(w.cloaked ? 1 : 0); return 0; }
      assert.equal(id, 9);
      const { x, y, width, height } = w;
      [x, y, x + width, y + height].forEach((v, i) => out.writeInt32LE(v, 4 * i));
      return 0;
    },
    GetWindowRect() { throw new Error('unexpected fallback'); }
  };
  t.mock.method(koffi, 'load', () => ({
    func(signature) {
      const name = signature.match(/\b(\w+)\(/)[1];
      assert.ok(bindings[name], 'unexpected native access ' + name);
      return bindings[name];
    }
  }));
  return counts;
}

test('top-level windows: filter executable, visibility, size and self; follow movement and host loss',
  { skip: process.platform !== 'win32' }, t => {
    const base = { pid: 777001, name: 'ChatGPT.exe', x: -1280, y: 10, width: 1280, height: 720 };
    const windows = {
      1: { ...base, width: 2800, pid: 777002, name: 'other-ChatGPT.exe' },
      2: { ...base, height: 22 },
      3: { ...base, width: 2600, pid: process.pid },
      4: { ...base, width: 2200, hidden: true },
      5: { ...base, width: 2000, cloaked: true },
      6: { ...base },
      7: { ...base, width: 900, pid: 777003, name: 'cOdeX.ExE' }
    };
    const counts = mockWindows(t, windows);
    let time = 10;
    const desktop = createDesktop({ now: () => time });
    assert.deepEqual(desktop.host(), { x: -1280, y: 10, width: 1280, height: 720, visible: true, handle: 6 });
    windows[6].x = -987;
    assert.equal(desktop.host().x, -987);
    assert.equal(counts.scans, 1);
    windows[6].iconic = true;
    assert.equal(desktop.host().handle, 7);
    windows[7].iconic = true;
    assert.equal(desktop.host().visible, false);
    windows[7].iconic = false;
    assert.equal(desktop.host().visible, true);
    windows[7].pid = 777004;
    windows[7].name = 'Elsewhere.exe';
    assert.equal(desktop.host(), null);
    windows[6].iconic = false;
    time += 1000;
    assert.equal(desktop.host().handle, 6);
    assert.equal(counts.scans, counts.closed);
    desktop.dispose();
    assert.equal(desktop.host(), null);
  });

test('packaged Codex and ordinary ChatGPT can share an executable basename', {skip:process.platform!=='win32'}, t=>{
  const w={x:10,y:0,width:1150,height:725,name:'ChatGPT.exe'};
  const calls=mockWindows(t,{1:{...w,pid:701111,family:'OpenAI.Codex_2p2nqsd0c76g0'},
    2:{...w,pid:702222,family:'OpenAI.ChatGPT_2p2nqsd0c76g0'}});
  const d=createDesktop();
  calls.foreground=1;assert.equal(d.host(true).handle,1);
  calls.foreground=2;assert.equal(d.host(true),null);
  calls.foreground=1;assert.equal(d.host(true).handle,1);
  d.dispose();
});
test('foreground follow selects the active Codex window, never ChatGPT or the largest window',
  { skip: process.platform !== 'win32' }, t => {
    const base = { pid: 778001, name: 'CoDeX.ExE', x: -910, y: 18, width: 830, height: 600 };
    const windows = {
      1: { ...base, width: 1500 },
      2: { ...base },
      3: { ...base, pid: 778002, name: 'ChatGPT.exe', width: 2400 },
      4: { ...base, pid: 778003, name: 'OtherCodex.exe' },
      5: { ...base, pid: process.pid, name: 'Widget.exe' },
    };
    const calls = mockWindows(t, windows);
    let time = 0;
    const d = createDesktop({ now: () => time });
    assert.equal(d.host(true), null);
    calls.foreground = 5;
    assert.equal(d.host(true), null);
    calls.foreground = 2;
    assert.deepEqual(d.host(true), { handle: 2, visible: true, x: -910, y: 18, width: 830, height: 600 });
    windows[2].x = -727;
    assert.equal(d.host(true).x, -727);
    calls.foreground = 1;
    assert.equal(d.host(true).handle, 1);
    assert.equal(calls.scans, 1);
    calls.foreground = 3;
    assert.equal(d.host(true), null);
    calls.foreground = 4;
    for (let i = 0; i < 30; i++) {
      time += 400;
      assert.equal(d.host(true), null);
    }
    assert.equal(calls.scans, 3);
    assert.equal(calls.enumerations, 0);
    assert.equal(d.host().handle, 3, 'legacy reader still picks the largest eligible host');
    assert.equal(d.host(true), null);
    assert.equal(calls.scans, calls.closed);
    d.dispose();
    assert.equal(d.host(true), null);
  });

test('foreground follow keeps an own menu attached only to the last valid Codex window',
  { skip: process.platform !== 'win32' }, t => {
    const base = { pid: 779001, name: 'Codex.exe', x: 0, y: 12, width: 1024, height: 680 };
    const windows = {
      1: { ...base },
      2: { ...base, pid: process.pid, name: 'Widget.exe' },
      3: { ...base, pid: 779003, name: 'Other.exe' },
    };
    const calls = mockWindows(t, windows);
    const d = createDesktop({ now: () => 0 });
    const focus = id => { calls.foreground = id; return d.host(true); };
    assert.equal(focus(1).handle, 1);
    windows[1].y = 60;
    assert.equal(focus(2).y, 60);
    assert.equal(focus(2).handle, 1);
    assert.equal(focus(3), null);
    assert.equal(focus(2), null, 'tray must not bring Codex over an unrelated application');
    for (const item of [{ hidden: true }, { iconic: true }, { cloaked: true }, { height: 100 }, { width: 160 }]) {
      windows[1] = { ...base };
      assert.equal(focus(1).handle, 1);
      Object.assign(windows[1], item);
      assert.equal(focus(2), null);
      assert.equal(focus(1), null);
    }
    windows[1] = { ...base };
    assert.equal(focus(1).handle, 1);
    windows[1] = { ...base, pid: 779002, name: 'Other.exe' };
    assert.equal(focus(2), null, 'reused HWND must not be mistaken for the previous host');
    assert.equal(focus(1), null);
    delete windows[1];
    assert.equal(focus(1), null);
    assert.equal(calls.enumerations, 0);
    assert.equal(calls.scans, calls.closed);
    d.dispose();
  });

test('a visible widget covered by foreground Codex is lifted once without keeping topmost',
  { skip: process.platform !== 'win32' }, t => {
    const host = { pid: 789101, name: 'Codex.exe', x: 0, y: 0, width: 1100, height: 700 };
    const windows = { 1: host, 2: { pid: process.pid, name: 'Widget.exe', above: 3 },
      3: { pid: 789103, name: 'Other.exe', above: 1 } };
    const calls = mockWindows(t, windows);
    let time = 0;
    const d = createDesktop({ now: () => time });
    calls.foreground = 1;
    const active = d.host(true).handle;
    const changes = [];
    const widget = { getNativeWindowHandle: () => Buffer.from([2, 0, 0, 0, 0, 0, 0, 0]),
      setAlwaysOnTop: value => changes.push(value) };
    const check = () => d.ensureAboveHost(widget, active);
    check();
    assert.deepEqual(changes, [true, false]);
    check();
    assert.equal(changes.length, 2, 'no repeated lifts every tick');
    time += 1000;
    host.above = 2; windows[2].above = 0;
    check();
    host.above = 0; windows[2].above = 3;
    calls.foreground = 2; check(); // own menu
    calls.foreground = 1; host.exStyle = 8; check(); // pinned host
    host.exStyle = 0; calls.switchAt = 3; check();
    assert.equal(calls.foreground, 99);
    calls.foreground = 1; calls.switchAt = 0;
    windows[3].above = 2; calls.steps = 0; check(); // order changed during the scan
    assert.ok(calls.steps <= 65);
    assert.equal(changes.length, 2);
    windows[3].above = 1; check();
    assert.deepEqual(changes, [true, false, true, false]);
    d.dispose();
  });

test('foreground follow rejects a focus change while checking executable membership', () => {
  let active = 4;
  const win = {
    foreground: () => active,
    pid: h => 780000 + h,
    candidates(pid) { active = 8; return new Set([pid]); },
    visible: () => true,
    bounds: () => ({ x: 0, y: 0, width: 900, height: 700 }),
  };
  const d = createDesktop({ win });
  assert.equal(d.host(true), null);
  d.dispose();
});

// Synthetic COM vtables exercise Koffi's actual calling convention. No audio
// endpoint is opened, even for tests which explicitly turn the feature on.
function mockCom(t) {
  const stats = { initialized: 0, balanced: 0, released: 0, reads: 0, flow: null, role: null };
  const state = { init: 1, next: 0.375, error: 0, activateError: 0 };
  const keep = [], callbacks = [];
  const size = koffi.sizeof('void *');
  function callback(type, fn) {
    const cb = koffi.register(fn, koffi.pointer(type));
    callbacks.push(cb);
    return cb;
  }
  const release = callback('NiangRelease', () => { stats.released++; return 0; });
  function object(slot, type, impl) {
    const table = Buffer.alloc(5 * size);
    const self = Buffer.alloc(size);
    koffi.encode(table, 2 * size, 'void *', release);
    koffi.encode(table, slot * size, 'void *', callback(type, impl));
    koffi.encode(self, 'void *', koffi.address(table));
    keep.push(table, self);
    return koffi.address(self);
  }
  t.after(() => {
    callbacks.forEach(cb => koffi.unregister(cb));
    keep.length = 0;
  });
  const meter = object(3, 'NiangPeak', (_, out) => {
    stats.reads++;
    koffi.encode(out, 'float', state.next);
    return state.error;
  });
  const device = object(3, 'NiangActivate', (_, iid, ctx, params, out) => {
    if (!state.activateError) koffi.encode(out, 'void *', meter);
    return state.activateError;
  });
  const enumerator = object(4, 'NiangEndpoint', (_, flow, role, out) => {
    stats.flow = flow;
    stats.role = role;
    koffi.encode(out, 'void *', device);
    return 0;
  });
  const com = {
    guid() { return Buffer.alloc(16); },
    initialize() { stats.initialized++; return state.init; },
    uninitialize() { stats.balanced++; },
    create(_, outer, ctx, iid, out) { koffi.encode(out, 'void *', enumerator); return 0; }
  };
  return { stats, state, com };
}

test('no COM until explicit opt-in, render endpoint only, silence vs unavailable, deterministic cleanup', t => {
  const { stats, state, com } = mockCom(t);
  const d = createDesktop({ com });
  d.setMusicEnabled('true');
  assert.equal(d.peak(), null);
  assert.equal(stats.initialized, 0);
  d.setMusicEnabled(true);
  assert.equal(d.peak(), 0.375);
  assert.deepEqual([stats.flow, stats.role], [0, 1]);
  state.next = 0;
  assert.equal(d.peak(), 0);
  state.next = 1.125;
  assert.equal(d.peak(), 1);
  state.next = NaN;
  assert.equal(d.peak(), null);
  d.setMusicEnabled(false);
  assert.equal(d.peak(), null);
  assert.deepEqual([stats.reads, stats.released, stats.balanced], [4, 3, 1]);
  d.dispose();
  d.setMusicEnabled(true);
  assert.equal(d.peak(), null);
  assert.equal(stats.initialized, 1);
});

test('device loss backs off, reacquires default output, and preserves existing COM apartment', t => {
  const { stats, state, com } = mockCom(t);
  let time = 0;
  const d = createDesktop({ com, now: () => time });
  state.init = 0x80010106 | 0;
  state.activateError = -1;
  d.setMusicEnabled(true);
  assert.equal(d.peak(), null);
  assert.equal(stats.released, 2);
  state.activateError = 0;
  time = 100;
  assert.equal(d.peak(), null);
  assert.equal(stats.initialized, 1);
  time = 1600;
  assert.equal(d.peak(), 0.375);
  time = 6700;
  state.error = -1;
  assert.equal(d.peak(), null);
  assert.equal(stats.initialized, 3);
  assert.equal(stats.released, 8);
  d.dispose();
  assert.equal(stats.balanced, 0);
});
