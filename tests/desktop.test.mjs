import { test } from 'node:test';
import assert from 'node:assert/strict';
import koffi from 'koffi';
import { createDesktop, createWindowLink } from '../src/desktop.mjs';

test('an attached child restores its own client offset after hide/show without fighting host translation',t=>{
  let parent=0,style=0,placements=0;
  const origin={x:270,y:210},box={x:702,y:656,w:530,h:533};
  const api={
    GetWindow:()=>0,
    GetAncestor:()=>parent,SetParent:(_,h)=>{parent=h;return 0;},
    GetWindowLongW:()=>style,SetWindowLongW:(_,k,v)=>{style=v;return 0;},
    GetWindowDpiAwarenessContext:()=>-4,SetThreadDpiAwarenessContext:()=>-4,
    AreDpiAwarenessContextsEqual:(a,b)=>a===b,IsHungAppWindow:()=>0,
    GetWindowRect(h,b){
      assert.equal(h,12);
      [box.x,box.y,box.x+box.w,box.y+box.h].forEach((v,i)=>b.writeInt32LE(v,4*i));
      return 1;
    },
    ScreenToClient(h,b){
      assert.equal(h,11);
      b.writeInt32LE(b.readInt32LE()-origin.x);
      b.writeInt32LE(b.readInt32LE(4)-origin.y,4);
      return 1;
    },
    SetWindowPos(h,after,x,y,w,height,flags){
      assert.deepEqual([h,after,flags],[12,0,placements?0x214:0x210]);
      Object.assign(box,{x:x+origin.x,y:y+origin.y,w,h:height});
      placements++;return 1;
    }
  };
  t.mock.method(koffi,'load',()=>({func:s=>api[s.match(/(\w+)\(/)[1]]}));
  const link=createWindowLink(),handle=Buffer.alloc(8);
  handle.writeBigUInt64LE(12n);
  assert(link.attach({getNativeWindowHandle:()=>handle},11));
  assert(link.resize(link.bounds(),{width:1500,height:960}));
  const expected=link.bounds();
  for(let i=0;i<60;i++)assert(link.resize(expected,{width:1500,height:960}));
  assert.equal(placements,2);
  box.y+=20;
  assert(link.resize(expected,{width:1500,height:960}));
  assert.equal(placements,3);
  assert.deepEqual(link.bounds(),expected);
  for(const x of [270,-1930,0]){
    box.x+=x-origin.x;origin.x=x;
    const saved={...box},count=placements;
    for(let i=0;i<60;i++)assert(!link.restore());
    assert.equal(placements,count);
    for(let i=0;i<6;i++){
      box.x+=origin.x;box.y+=origin.y;
      assert(link.restore());assert.deepEqual(box,saved);
    }
  }
  box.y+=230;box.w-=1;
  assert(link.restore());assert.equal(box.w,530);assert.equal(box.y,656);
  parent=19;box.y+=230;
  assert(!link.restore());assert.equal(box.y,886);
  parent=11;link.invalidate();assert(!link.restore());
});

test('a stationary widget recovers clicks only from overlapping host input layers',t=>{
  let parent=0,style=0,order=[12],hidden=false;
  const writes=[],windows=new Map();
  const layer=(id,overrides={})=>windows.set(id,{
    owner:8,parent:11,name:'Chrome_RenderWidgetHostHWND',visible:true,ex:0x20,
    box:[-600,40,300,700],...overrides
  });
  const api={
    GetAncestor:h=>h===12?parent:windows.get(h).parent,
    SetParent:(_,h)=>{parent=h;return 0;},
    GetWindowLongW:(h,key)=>h===12?style:key===-20?windows.get(h).ex:0,
    SetWindowLongW:(_,k,v)=>{style=v;return 0;},
    GetWindowDpiAwarenessContext:()=>-4,AreDpiAwarenessContextsEqual:()=>true,IsHungAppWindow:()=>0,
    IsWindowVisible:h=>h===12?!hidden:windows.get(h).visible,
    GetWindow(h,dir){assert.equal(dir,3);return order[order.indexOf(h)-1]||0;},
    GetWindowRect(h,b){
      const r=h===12?[-300,400,-100,650]:windows.get(h).box;
      r.forEach((v,i)=>b.writeInt32LE(v,i*4));return 1;
    },
    ScreenToClient:()=>1,
    GetClassNameW(h,b){return b.write(windows.get(h).name,'utf16le')/2;},
    GetWindowThreadProcessId(h,out){out[0]=h===11?8:windows.get(h).owner;return 1;},
    SetWindowPos(h,after,x,y,w,height,flags){
      assert.equal(h,12);
      if(flags===0x210||flags===0x214)return 1;
      writes.push([after,x,y,w,height,flags]);
      order.splice(order.indexOf(h),1);
      order.splice(after?order.indexOf(after)+1:0,0,h);
      return 1;
    }
  };
  t.mock.method(koffi,'load',()=>({func:s=>api[s.match(/(\w+)\(/)[1]]}));
  const link=createWindowLink(),handle=Buffer.alloc(8);
  handle.writeBigUInt64LE(12n);
  assert(link.attach({getNativeWindowHandle:()=>handle},11));
  assert(link.resize(link.bounds(),{width:900,height:660}));
  for(const change of [{visible:false},{box:[-100,220,300,650]},{owner:22},{parent:66},{ex:0},{name:'Dialog'}]){
    layer(15,change);order=[15,12];assert(!link.restore());
  }
  layer(15);hidden=true;assert(!link.restore());hidden=false;
  assert.deepEqual(writes,[]);
  assert(link.restore());
  assert.deepEqual(order,[12,15]);
  for(let i=0;i<100;i++)assert(!link.restore());
  layer(16,{name:'Dialog'});layer(17,{box:[-120,500,200,600]});layer(18,{visible:false});
  order=[16,17,18,15,12];
  assert(link.restore());
  assert.deepEqual(order,[16,12,17,18,15]);
  assert(!link.restore());
  assert.deepEqual(writes,[[0,0,0,0,0,0x213],[16,0,0,0,0,0x213]]);
  order=[15,16,12];assert(!link.restore()); // never jump across a real dialog
  order=[15,12];assert(link.restore(true)); // missed up while obscured
  assert.deepEqual(order,[12,15]);assert(!link.restore(true));
  parent=99;order=[15,12];assert(!link.restore());
  assert.equal(writes.length,3);
});

test('resume restores only the previously visible input child of this attached widget',t=>{
  let host=0,style=0,child=13,pid=process.pid,owner=12,visible=true,surface=true,fail=false;
  const shown=[];
  let showImmediately=false;
  const api={
    IsWindowVisible:()=>surface,
    GetAncestor:h=>h===12?host:owner,SetParent:(_,h)=>{host=h;return 0;},
    GetWindowLongW:h=>h===12?style:visible?0x10000000:0,
    SetWindowLongW:(_,k,v)=>{style=v;return 0;},
    GetWindowDpiAwarenessContext:()=>-4,AreDpiAwarenessContextsEqual:()=>true,IsHungAppWindow:()=>0,
    GetWindowRect:()=>1,ScreenToClient:()=>1,
    FindWindowExW:(h,after,cls)=>{assert.deepEqual([h,after,cls],[12,0,'Chrome_RenderWidgetHostHWND']);return child;},
    GetWindowThreadProcessId:(h,p)=>{p[0]=pid;return 1;},
    SetWindowPos(h,after,x,y,w,height,flags){
      if(h!==12&&fail)return 0;
      if(h!==12&&showImmediately)visible=true;
      if(h!==12)shown.push([h,after,x,y,w,height,flags]);
      return 1;
    }
  };
  t.mock.method(koffi,'load',()=>({func:s=>api[s.match(/(\w+)\(/)[1]]}));
  const link=createWindowLink(),handle=Buffer.alloc(8);
  handle.writeBigUInt64LE(12n);
  assert(link.attach({getNativeWindowHandle:()=>handle},11));
  link.rememberInput();visible=false;
  assert(link.restoreInput());assert(!link.restoreInput());
  link.rememberInput();assert(!link.restoreInput()); // hidden before the overlay
  visible=true;link.rememberInput();assert(!link.restoreInput());
  for(const change of [()=>child=0,()=>child=14,()=>pid++,()=>owner=19,()=>host=15]){
    visible=true;child=13;pid=process.pid;owner=12;host=11;
    link.rememberInput();visible=false;change();assert(!link.restoreInput());
    visible=true;child=13;pid=process.pid;owner=12;host=11;
    link.rememberInput();visible=false;change();link.rememberInput();
    child=13;pid=process.pid;owner=12;host=11;
    assert(!link.restoreInput()); // never revive a stale child after a mismatch
  }
  assert.deepEqual(shown,[[13,0,0,0,0,0,0x257]]);
  child=13;pid=process.pid;owner=12;host=11;
  assert(!link.restoreInput()); // stale identity after a host mismatch
  for(let i=0;i<3;i++){
    visible=true;
    assert(!link.restoreInput()); // ordinary visible tick, no explicit hide
    visible=false;surface=false;
    assert(!link.restoreInput());
    if(i===1){
      assert(link.detach());assert(!link.restoreInput());
      assert(link.attach({getNativeWindowHandle:()=>handle},11));
    }
    surface=true;fail=true;
    assert(!link.restoreInput());
    fail=false;assert(link.restoreInput());
    assert(!link.restoreInput());
  }
  assert.deepEqual(shown,Array(4).fill([13,0,0,0,0,0,0x257]));
  visible=true;showImmediately=true;assert(!link.restoreInput());
  for(let i=0;i<3;i++){
    visible=false; // hide again before the next poll
    assert(link.restoreInput());assert(visible);
  }
  assert.equal(shown.length,7);
});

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
      if (direction === 3) return counts.order[counts.order.indexOf(h)-1] || 0;
      assert.equal(direction, 4);
      return windows[h]?.owner || 0;
    },
    SetWindowPos(h, after, x, y, w, height, flags) {
      assert.deepEqual([x,y,w,height,flags],[0,0,0,0,0x213]);
      counts.moves.push([h,after]);
      if (!after && counts.ignoreTop) return 1;
      const row=windows[h], order=counts.order;
      order.splice(order.indexOf(h),1);
      if (after===-1) row.exStyle|=8;
      if (after===-2) row.exStyle&=~8;
      const index=after===-1 ? 0 : after>0 ? order.indexOf(after)+1 :
        order.findIndex(id=>!(windows[id].exStyle&8));
      order.splice(index,0,h);
      return 1;
    },
    GetWindowLongW(h, field) {
      if (field === -16) return windows[h].style || 0;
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
    IsZoomed(h) { return windows[h].maximized; },
    GetShellWindow() { return counts.shell || 0; },
    GetClassNameW(h, out) {
      const name = windows[h].className || 'Application';
      out.write(name, 'utf16le');
      return name.length;
    },
    MonitorFromWindow(h, flags) {
      assert.equal(flags, 0);
      return windows[h]?.monitor ? h : 0;
    },
    GetMonitorInfoW(h, out) {
      assert.equal(out.readUInt32LE(), 40);
      const { x, y, width, height } = windows[h].monitor;
      [x, y, x + width, y + height, x, y, x + width, y + height - 48]
        .forEach((v, i) => out.writeInt32LE(v, 4 + 4 * i));
      return 1;
    },
    GetClientRect(h, out) {
      const { width, height } = windows[h].client || windows[h];
      [0, 0, width, height].forEach((v, i) => out.writeInt32LE(v, 4 * i));
      return 1;
    },
    ClientToScreen(h, out) {
      assert.equal(out.readBigInt64LE(), 0n);
      const { x, y } = windows[h].client || windows[h];
      out.writeInt32LE(x, 0);
      out.writeInt32LE(y, 4);
      return 1;
    },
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
    const base = { pid: 777001, name: 'ChatGPT.exe', family: 'OpenAI.Codex_2p2nqsd0c76g0', x: -1280, y: 10, width: 1280, height: 720 };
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

test('packaged Codex is followed even behind ordinary ChatGPT, never the reverse',
  { skip: process.platform !== 'win32' }, t => {
    const w = { x: 10, y: 0, width: 1150, height: 725, name: 'ChatGPT.exe' };
    const windows = { 1: { ...w, pid: 701111, family: 'OpenAI.Codex_2p2nqsd0c76g0' },
      2: { ...w, pid: 702222, width: 2200, family: 'OpenAI.ChatGPT_2p2nqsd0c76g0' } };
    const calls = mockWindows(t, windows);
    const d = createDesktop();
    calls.foreground = 2;
    assert.equal(d.host().handle, 1);
    windows[1].iconic = true;
    assert.equal(d.host().visible, false);
    windows[1].iconic = false;
    assert.equal(d.host().visible, true);
    d.dispose();
  });

test('switching away preserves the last Codex window until it is minimized or closed',
  { skip: process.platform !== 'win32' }, t => {
    const base = { pid: 778001, name: 'CoDeX.ExE', x: -910, y: 18, width: 830, height: 600 };
    const windows = { 1: { ...base, width: 1500 }, 2: { ...base },
      3: { ...base, pid: 778003, name: 'Other.exe' },
      4: { ...base, pid: process.pid, name: 'Widget.exe' } };
    const calls = mockWindows(t, windows);
    let time = 0;
    const d = createDesktop({ now: () => time });
    const focus = id => { calls.foreground = id; return d.host(); };
    assert.equal(focus(3).handle, 1);
    assert.equal(focus(2).handle, 2);
    windows[2].x = 15;
    assert.deepEqual(focus(3), { handle: 2, visible: true, x: 15, y: 18, width: 830, height: 600 });
    assert.equal(focus(4).handle, 2);
    assert.equal(focus(0).handle, 2);
    for (let i = 0; i < 100; i++) { time += 125; assert.equal(focus(3).handle, 2); }
    assert.equal(calls.enumerations, 1, 'no full window scans during steady follow');
    windows[2].iconic = true;
    assert.equal(d.host().handle, 1);
    windows[1].iconic = true;
    assert.equal(d.host().visible, false);
    windows[2].iconic = false; time += 500;
    assert.equal(d.host().handle, 2);
    delete windows[2];
    assert.equal(d.host(), null);
    assert.equal(calls.scans, calls.closed);
    d.dispose();
  });

test('hidden, cloaked, owned, tool and undersized Codex windows cannot keep the widget up',
  { skip: process.platform !== 'win32' }, t => {
    const base = { pid: 779001, name: 'Codex.exe', x: 0, y: 12, width: 1024, height: 680 };
    const windows = { 1: { ...base } };
    const calls = mockWindows(t, windows);
    const d = createDesktop();
    calls.foreground = 1;
    for (const patch of [{ hidden: true }, { iconic: true }, { cloaked: true }, { owner: 8 },
      { exStyle: 0x80 }, { height: 100 }, { width: 160 }]) {
      windows[1] = { ...base };
      assert.equal(d.host().visible, true);
      Object.assign(windows[1], patch);
      assert.equal(d.host().visible, false);
    }
    windows[1] = { ...base, pid: 779002, name: 'Other.exe' };
    assert.equal(d.host(), null, 'a reused HWND is not a Codex window');
    d.dispose();
  });

test('follow only fills the gap above Codex, without changing focus or pinning the widget',
  { skip: process.platform !== 'win32' }, t => {
    const normal={x:20,y:20,width:800,height:480,name:'other.exe',pid:794123};
    const windows={1:{...normal,name:'Codex.exe',pid:794124},2:{...normal,pid:process.pid},
      3:{...normal},4:{...normal,exStyle:8},5:{...normal,hidden:true},6:{...normal}};
    const z=mockWindows(t,windows);
    const d=createDesktop();
    const widget={isDestroyed:()=>false,getNativeWindowHandle:()=>Buffer.from([2,0,0,0])};
    z.moves=[]; z.foreground=3;
    const align=()=>d.alignHost(widget,d.host().handle);
    for (const order of [[4,3,6,1,2],[4,2,3,6,1]]){
      z.order=order;
      align();
      assert.deepEqual(z.order,[4,3,6,2,1]);
      assert.deepEqual(z.moves.pop(),[2,6]);
    }
    z.order=[4,3,2,5,1];
    for(let i=0;i<60;i++)align();
    assert.deepEqual(z.moves,[]);
    z.foreground=1; z.order=[4,1,2,3]; z.ignoreTop=true;
    align();
    assert.deepEqual(z.order,[4,2,1,3]);
    assert.deepEqual(z.moves,[[2,0],[2,-1],[2,-2]]);
    assert.equal(windows[2].exStyle&8,0);
    z.moves=[];z.order=[2,4,3,1];windows[2].exStyle=8;z.foreground=3;
    align();
    assert.deepEqual(z.moves,[[2,-2],[2,3]]);
    assert.deepEqual(z.order,[4,3,2,1]);
    z.moves=[];windows[1].iconic=true;z.order=[4,3,1,2];
    d.alignHost(widget,1);
    d.dispose();
    d.alignHost(widget,1);
    assert.deepEqual(z.moves,[]);
  });

test('only another app covering the widget monitor hides it, tracking F11 without changing HWND',
  { skip: process.platform !== 'win32' }, t => {
    const left = { x: -2560, y: -200, width: 2560, height: 1440 };
    const right = { x: 0, y: 0, width: 1920, height: 1080 };
    const windows = {
      1: { ...left, pid: 794001, name: 'Player.exe' },
      2: { ...left, pid: process.pid, name: 'Widget.exe', monitor: left },
      3: { ...left, pid: 794003, name: 'Codex.exe' },
      4: { ...left, pid: 794004, name: 'ChatGPT.exe', family: 'OpenAI.Codex_2p2nqsd0c76g0' },
      5: { ...left, pid: 794005, name: 'ChatGPT.exe', family: 'OpenAI.ChatGPT_2p2nqsd0c76g0' }
    };
    const calls = mockWindows(t, windows);
    const d = createDesktop();
    const handle = Buffer.alloc(8);
    handle.writeBigUInt64LE(2n);
    const widget = { isDestroyed: () => false, getNativeWindowHandle: () => handle };
    function hides(id = 1) { calls.foreground = id; return d.otherFullscreen(widget); }
    for (const id of [0, 2, 3, 4]) assert.equal(hides(id), false);
    assert.equal(hides(5), true, 'ordinary ChatGPT is a separate app');
    assert.equal(hides(), true);
    windows[2].hidden = true;
    const scans = calls.scans;
    for (let i = 0; i < 20; i++) assert.equal(hides(), true);
    assert.equal(calls.scans, scans, 'no per-frame process snapshots');
    windows[1].client = { ...left, height: left.height - 48 };
    assert.equal(hides(), false, 'work area or window frame alone does not suffice');
    delete windows[1].client;
    assert.equal(hides(), true, 'fullscreen again on the same HWND');
    windows[2].monitor = right;
    assert.equal(hides(), false, 'fullscreen on a different display');
    windows[2].monitor = left;
    calls.shell = 1;
    assert.equal(hides(), false);
    calls.shell = 0;
    const original = windows[1];
    windows[1] = { ...original, maximized: true, style: 0x81000000 };
    assert.equal(hides(), true, 'borderless fullscreen can retain WS_MAXIMIZE');
    for (const change of [{ maximized: true, style: 0x00c00000 }, { maximized: true, style: 0x00040000 },
      { maximized: true, client: { ...left, height: left.height - 48 } },
      { iconic: true }, { hidden: true }, { cloaked: true },
      { className: 'WorkerW' }, { className: 'Progman' }, { className: 'Shell_TrayWnd' }]) {
      windows[1] = { ...original, ...change };
      assert.equal(hides(), false);
    }
    windows[1] = original;
    assert.equal(hides(), true);
    d.dispose();
    assert.equal(hides(), false);
    assert.equal(calls.scans, calls.closed);
  });

test('a changing window owner during a lookup invalidates the result', () => {
  let owner = 780004;
  const win = { foreground: () => 4, pid: () => owner, candidates: () => new Set([780004]),
    visible: () => true, bounds() { owner++; return { x: 0, y: 0, width: 900, height: 700 }; },
    each(visit) { visit(4); } };
  const d = createDesktop({ win });
  assert.equal(d.host(), null);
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
