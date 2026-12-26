import koffi from 'koffi';
import {Worker,workerData,parentPort} from 'node:worker_threads';
import { performance } from 'node:perf_hooks';

const ptrSize = koffi.sizeof('void *');
const processEntry = koffi.struct({
  size: 'uint32_t', usage: 'uint32_t', pid: 'uint32_t', defaultHeap: 'uintptr_t',
  module: 'uint32_t', threads: 'uint32_t', parent: 'uint32_t', priority: 'int32_t',
  flags: 'uint32_t', exe: koffi.array('uint16_t', 260)
});
const enumProc = koffi.proto('int __stdcall NiangEnumProc(intptr_t hwnd, intptr_t param)');

function nativeWindows() {
  const user = koffi.load('user32.dll');
  const kernel = koffi.load('kernel32.dll');
  const dwm = koffi.load('dwmapi.dll');
  const snapshot = kernel.func('intptr_t __stdcall CreateToolhelp32Snapshot(uint32_t flags, uint32_t pid)');
  const first = kernel.func('int __stdcall Process32FirstW(intptr_t snap, void *entry)');
  const next = kernel.func('int __stdcall Process32NextW(intptr_t snap, void *entry)');
  const close = kernel.func('int __stdcall CloseHandle(intptr_t handle)');
  const open = kernel.func('intptr_t __stdcall OpenProcess(uint32_t access, int inherit, uint32_t pid)');
  const family = kernel.func('int32_t __stdcall GetPackageFamilyName(intptr_t process, _Inout_ uint32_t *length, void *name)');
  function codexPackage(pid){
    // Recent Microsoft Store builds also use ChatGPT.exe. Only query the
    // app identity of that ambiguous executable, never its title.
    const h=open(0x1000,0,pid); // PROCESS_QUERY_LIMITED_INFORMATION
    if(!Number(h))return false;
    try{
      const n=[128],name=Buffer.alloc(256);
      return family(h,n,name)===0&&n[0]>1&&n[0]<=128&&
        name.toString('utf16le',0,2*(n[0]-1)).toLowerCase()==='openai.codex_2p2nqsd0c76g0';
    }finally{close(h);}
  }
  const enumerate = user.func('int __stdcall EnumWindows(NiangEnumProc *callback, intptr_t param)');
  const foreground = user.func('intptr_t __stdcall GetForegroundWindow()');
  const adjacent = user.func('intptr_t __stdcall GetWindow(intptr_t hwnd, uint32_t direction)');
  const place = user.func('int __stdcall SetWindowPos(intptr_t hwnd, intptr_t after, int x, int y, int w, int h, uint32_t flags)');
  const style = user.func('int32_t __stdcall GetWindowLongW(intptr_t hwnd, int32_t field)');
  const ownerPid = user.func('uint32_t __stdcall GetWindowThreadProcessId(intptr_t hwnd, _Out_ uint32_t *pid)');
  const shown = user.func('int __stdcall IsWindowVisible(intptr_t hwnd)');
  const iconic = user.func('int __stdcall IsIconic(intptr_t hwnd)');
  const zoomed = user.func('int __stdcall IsZoomed(intptr_t hwnd)');
  const shell = user.func('intptr_t __stdcall GetShellWindow()');
  const getClass = user.func('int __stdcall GetClassNameW(intptr_t hwnd, void *name, int capacity)');
  const monitor = user.func('intptr_t __stdcall MonitorFromWindow(intptr_t hwnd, uint32_t flags)');
  const monitorInfo = user.func('int __stdcall GetMonitorInfoW(intptr_t monitor, void *info)');
  const clientRect = user.func('int __stdcall GetClientRect(intptr_t hwnd, void *rect)');
  const toScreen = user.func('int __stdcall ClientToScreen(intptr_t hwnd, void *point)');
  const rect = user.func('int __stdcall GetWindowRect(intptr_t hwnd, void *rect)');
  const attr = dwm.func('int __stdcall DwmGetWindowAttribute(intptr_t hwnd, uint32_t attr, void *data, uint32_t size)');
  const entry = Buffer.alloc(koffi.sizeof(processEntry));
  const pidOffset = koffi.offsetof(processEntry, 'pid');
  const nameOffset = koffi.offsetof(processEntry, 'exe');
  const frame = Buffer.alloc(16), cloak = Buffer.alloc(4);
  const info = Buffer.alloc(40), client = Buffer.alloc(16), className = Buffer.alloc(512);
  function displayed(h) {
    return !!shown(h) && !iconic(h) && (attr(h, 14, cloak, 4) !== 0 || cloak.readUInt32LE() === 0);
  }
  const pinned = h => !!(style(h, -20) & 8); // WS_EX_TOPMOST
  function above(host, self) {
    let h = host;
    for (let i = 0; i < 64; i++) {
      h = Number(adjacent(h, 3)); // GW_HWNDPREV
      if (!h || h === self) return h;
      // Inserting after a topmost window would pin the widget as well.
      if (pinned(h)) return 0;
      if (shown(h) && !iconic(h)) return h;
    }
    return null; // a changing or invalid chain, retry next poll
  }
  return {
    track(self,host,r){
      const display=Number(monitor(host,0));
      if(!display||Number(monitor(self,0))!==display||!rect(self,frame))return null;
      const dx=frame.readInt32LE(0)-r.x,dy=frame.readInt32LE(4)-r.y;
      return next=>{
        // Preserve the measured physical offset during a pure translation.
        // Resizing or crossing a display goes through the regular DIP layout.
        if(r.width!==next.width||r.height!==next.height||
          Number(monitor(host,0))!==display||Number(monitor(self,0))!==display)return false;
        const x=next.x+dx,y=next.y+dy;
        if(!rect(self,frame))return false;
        if(frame.readInt32LE(0)===x&&frame.readInt32LE(4)===y)return true;
        return !!place(self,0,x,y,0,0,0x215); // NOSIZE | NOZORDER | NOACTIVATE | NOOWNERZORDER
      };
    },
    align(self, host) {
      // Change only our own Z position, never activate, move or resize a window.
      const after = h => place(self, h, 0, 0, 0, 0, 0x213);
      if (pinned(self)) after(-2); // HWND_NOTOPMOST
      const prev = above(host, self);
      if (prev === self || prev === null || !displayed(host)) return;
      if (prev && pinned(prev)) return;
      after(prev);
      // Windows can silently keep a non-activating HWND_TOP below the
      // foreground window. Only correct this when Codex itself is on top.
      if (!prev && Number(foreground()) === host && above(host, self) === 0) {
        after(-1);
        after(-2);
      }
      if (pinned(self)) after(-2);
    },
    // TOOLHELP gives executable basenames without opening foreign processes.
    foreground() { return Number(foreground()); },
    candidates() {
      const ids = new Set();
      const snap = snapshot(2, 0); // TH32CS_SNAPPROCESS
      if (Number(snap) === -1) return ids;
      try {
        entry.writeUInt32LE(entry.length);
        for (let ok = first(snap, entry); ok; ok = next(snap, entry)) {
          const pid = entry.readUInt32LE(pidOffset);
          const end = entry.indexOf('\0', nameOffset, 'utf16le');
          if (end > nameOffset && end <= nameOffset + 520 && pid !== process.pid) {
            const name = entry.toString('utf16le', nameOffset, end);
            if (/^Codex\.exe$/i.test(name) || (/^ChatGPT\.exe$/i.test(name) && codexPackage(pid))) ids.add(pid);
          }
        }
      } finally { close(snap); }
      return ids;
    },
    each(visit) {
      enumerate(h => { visit(Number(h)); return 1; }, 0);
    },
    pid(h) {
      const out = [0];
      return ownerPid(h, out) ? out[0] : 0;
    },
    visible(h) {
      return displayed(h) && !Number(adjacent(h, 4)) && !(style(h, -20) & 0x80); // owner / tool
    },
    fullscreenOn(h, widget) {
      if (h === Number(shell()) || !displayed(h)) return false;
      // Borderless F11 can retain WS_MAXIMIZE. Reject ordinary maximized
      // windows that still have a caption or sizing frame.
      if (zoomed(h) && (style(h, -16) & 0x00c40000)) return false; // WS_CAPTION | WS_THICKFRAME
      // Both rectangles are physical pixels. Use the widget's monitor even
      // while hidden, and its entire rcMonitor, not the taskbar-free rcWork.
      const screen = monitor(widget, 0); // MONITOR_DEFAULTTONULL
      info.writeUInt32LE(info.length);
      if (!Number(screen) || !monitorInfo(screen, info) || !clientRect(h, client)) return false;
      const width = client.readInt32LE(8), height = client.readInt32LE(12);
      // GetClientRect starts at (0,0). Convert that POINT in place.
      if (!toScreen(h, client)) return false;
      const x = client.readInt32LE(0), y = client.readInt32LE(4);
      if (x > info.readInt32LE(4) || y > info.readInt32LE(8) ||
          x + width < info.readInt32LE(12) || y + height < info.readInt32LE(16)) return false;
      const n = getClass(h, className, className.length / 2);
      return n > 0 && !/^(Progman|WorkerW|Shell_TrayWnd|Shell_SecondaryTrayWnd)$/i.test(
        className.toString('utf16le', 0, n * 2));
    },
    bounds(h) {
      // DWMWA_EXTENDED_FRAME_BOUNDS excludes invisible resize borders.
      // Fallback GetWindowRect runs on Electron's per-monitor aware main thread.
      if (attr(h, 9, frame, frame.length) !== 0 && !rect(h, frame)) return null;
      const x = frame.readInt32LE(0), y = frame.readInt32LE(4);
      return { x, y, width: frame.readInt32LE(8) - x, height: frame.readInt32LE(12) - y };
    }
  };
}

// Prefer the active Codex window. Switching to another app keeps the last
// usable host, including its position, until it is minimized or closed.
function hostReader(win, now) {
  let last = null, ids = new Set(), refresh = -Infinity, search = -Infinity;
  let previousFocus = 0;
  function candidate(handle) {
    if (!handle) return null;
    const pid = win.pid(handle);
    if (!ids.has(pid) || !win.visible(handle)) return null;
    const r = win.bounds(handle);
    if (!r || r.width < 320 || r.height < 240 || win.pid(handle) !== pid) return null;
    return { ...r, handle, visible: true };
  }
  return () => {
    const t = now(), active = win.foreground();
    const switched = previousFocus !== active;
    previousFocus = active;
    if (t >= refresh || (switched && active && !ids.has(win.pid(active)))) {
      ids = win.candidates();
      refresh = t + (ids.size ? 5000 : 1000);
    }
    let best = candidate(active) || candidate(last?.handle);
    if (!best && (last?.visible || switched || t >= search)) {
      if (ids.size) win.each(h => {
        const w = candidate(h);
        if (w && (!best || w.width * w.height > best.width * best.height)) best = w;
      });
      search = t + 500;
    }
    if (best) last = best;
    else if (last) last = ids.has(win.pid(last.handle)) ? { ...last, visible: false } : null;
    return last;
  };
}

// Only the default output meter. No audio stream, samples, microphone or timers.
const releaseType = koffi.proto('uint32_t __stdcall NiangRelease(void *self)');
const endpointType = koffi.proto('int32_t __stdcall NiangEndpoint(void *self, int flow, int role, void *out)');
const activateType = koffi.proto('int32_t __stdcall NiangActivate(void *self, void *iid, uint32_t ctx, void *params, void *out)');
const peakType = koffi.proto('int32_t __stdcall NiangPeak(void *self, void *out)');
function method(self, slot, type, ...args) {
  const table = koffi.decode(self, 'void *');
  const fn = koffi.decode(table, slot * ptrSize, 'void *');
  return koffi.call(fn, type, self, ...args);
}
function release(p) {
  if (p) method(p, 2, releaseType);
}
function checked(hr) {
  if (hr < 0) throw new Error('Windows COM call failed');
}
function nativeCom() {
  const ole = koffi.load('ole32.dll');
  const fromString = ole.func('int32_t __stdcall CLSIDFromString(const char16_t *str, void *guid)');
  return {
    initialize: ole.func('int32_t __stdcall CoInitializeEx(void *reserved, uint32_t model)'),
    uninitialize: ole.func('void __stdcall CoUninitialize()'),
    create: ole.func('int32_t __stdcall CoCreateInstance(void *clsid, void *outer, uint32_t ctx, void *iid, void *result)'),
    guid(str) {
      const result = Buffer.alloc(16);
      checked(fromString('{' + str + '}', result));
      return result;
    }
  };
}

function openMeter(com) {
  const init = com.initialize(null, 2); // COINIT_APARTMENTTHREADED
  // RPC_E_CHANGED_MODE indicates another apartment mode, owned by the application.
  if ((init >>> 0) !== 0x80010106) checked(init);
  const uninit = () => { if (init >= 0) com.uninitialize(); };
  let enumerator, device, meter;
  try {
    const clsid = com.guid('BCDE0395-E52F-467C-8E3D-C4579291692E');
    const iid = com.guid('A95664D2-9614-4F35-A746-DE8DB63617E6');
    const iidMeter = com.guid('C02216F6-8C67-4B5B-9D00-D008E73E0064');
    const output = Buffer.alloc(ptrSize);
    const pointer = hr => {
      checked(hr);
      const p = koffi.decode(output, 'void *');
      output.fill(0);
      if (!p) throw new Error('Null COM interface');
      return p;
    };
    enumerator = pointer(com.create(clsid, null, 1, iid, output));
    device = pointer(method(enumerator, 4, endpointType, 0, 1, output)); // eRender, eMultimedia
    meter = pointer(method(device, 3, activateType, iidMeter, 23, null, output));
    const level = Buffer.alloc(4);
    return {
      read() {
        checked(method(meter, 3, peakType, level));
        return level.readFloatLE();
      },
      close() { release(meter); uninit(); }
    };
  } finally {
    release(device);
    release(enumerator);
    if (!meter) uninit();
  }
}

// Keyboard activity only. No global hook, no GetRawInputData, key codes,
// text or IPC. Ignore both message parameters. Only the idle deadline changes.
export function watchKeyboardIdle(win,activity){
  if(process.platform!=='win32')return null;
  const handle=win.getNativeWindowHandle();
  const register=koffi.load('user32.dll').func('int __stdcall RegisterRawInputDevices(void *device, uint32_t count, uint32_t size)');
  const device=Buffer.alloc(8+ptrSize);
  device.writeUInt16LE(1);device.writeUInt16LE(6,2); // HID keyboard
  device.writeUInt32LE(0x100,4);handle.copy(device,8); // background notification
  win.hookWindowMessage(0xff,()=>activity());
  try{
    if(!register(device,1,device.length)){win.unhookWindowMessage(0xff);return null;}
  }catch{win.unhookWindowMessage(0xff);return null;}
  return ()=>{
    if(!win.isDestroyed())win.unhookWindowMessage(0xff);
    device.fill(0,4);device.writeUInt32LE(1,4); // remove registration
    register(device,1,device.length);
  };
}

function widgetHandle(widget) {
  const handle = widget.getNativeWindowHandle();
  return handle.length === 8 ? Number(handle.readBigUInt64LE()) : handle.readUInt32LE();
}

// A child HWND is translated by the compositor as part of the host, without
// waiting for a JavaScript timer. Never change the host's styles or position.
export function createWindowLink(){
  const user=koffi.load('user32.dll');
  const parent=user.func('intptr_t __stdcall GetAncestor(intptr_t h, uint32_t flags)');
  const setParent=user.func('intptr_t __stdcall SetParent(intptr_t child, intptr_t parent)');
  const get=user.func('int32_t __stdcall GetWindowLongW(intptr_t h, int field)');
  const set=user.func('int32_t __stdcall SetWindowLongW(intptr_t h, int field, int32_t value)');
  const place=user.func('int __stdcall SetWindowPos(intptr_t h, intptr_t after, int x, int y, int w, int hgt, uint32_t flags)');
  const rect=user.func('int __stdcall GetWindowRect(intptr_t h, void *rect)');
  const client=user.func('int __stdcall ScreenToClient(intptr_t h, void *pt)');
  const context=user.func('intptr_t __stdcall GetWindowDpiAwarenessContext(intptr_t hwnd)');
  const threadContext=user.func('intptr_t __stdcall SetThreadDpiAwarenessContext(intptr_t context)');
  const equal=user.func('int __stdcall AreDpiAwarenessContextsEqual(intptr_t first,intptr_t second)');
  const hung=user.func('int __stdcall IsHungAppWindow(intptr_t h)');
  const adjacent=user.func('intptr_t __stdcall GetWindow(intptr_t h, uint32_t direction)');
  const visible=user.func('int __stdcall IsWindowVisible(intptr_t h)');
  const getClass=user.func('int __stdcall GetClassNameW(intptr_t h, void *name, int capacity)');
  const name=Buffer.alloc(128),other=Buffer.alloc(16);
  const point=Buffer.alloc(16);
  const find=user.func('intptr_t __stdcall FindWindowExW(intptr_t parent, intptr_t after, const char16_t *cls, const char16_t *title)');
  const owner=user.func('uint32_t __stdcall GetWindowThreadProcessId(intptr_t h, _Out_ uint32_t *pid)');
  let self=0,host=0,original=0,layout=null,input=0,inputSurface=0;
  const child=0x40000000,popup=0x80000000,siblings=0x04000000;
  function detach(){
    if(!host)return true;
    if(Number(parent(self,1))===host){
      setParent(self,0);
      if(Number(parent(self,1))===host)return false;
    }
    set(self,-16,(get(self,-16)&~(child|popup|siblings))|original);
    place(self,0,0,0,0,0,0x237);
    // Minimize detaches before hide. The same surface may attach again.
    host=self=0;layout=null;
    return true;
  }
  function resize({x,y,width,height},r){
    // Pulling the portrait down normally changes only the canvas crop.
    // Check the actual HWND too, since Electron may have replayed an offset.
    if(r&&layout&&layout.w===width&&layout.h===height&&
       Number(parent(self,1))===host&&rect(self,point)&&
       point.readInt32LE()===x&&point.readInt32LE(4)===y&&
       point.readInt32LE(8)===x+width&&point.readInt32LE(12)===y+height&&
       client(host,point)&&point.readInt32LE()===layout.left&&point.readInt32LE(4)===layout.top){
      layout.width=r.width;layout.height=r.height;
      return true;
    }
    layout=null;
    point.writeInt32LE(x);point.writeInt32LE(y,4);
    if(!host||!client(host,point))return false;
    const left=point.readInt32LE(),top=point.readInt32LE(4);
    // Set the initial stack on attach. Preserve it during a drag or resize.
    if(!place(self,0,left,top,width,height,r?0x214:0x210))return false;
    if(r)layout={width:r.width,height:r.height,left,top,w:width,h:height};
    return true;
  }
  // Chromium can raise a transparent input sibling without moving the host.
  // Cross only the host's own input layers. Keep dialogs above the widget.
  function restoreOrder(x,y,w,h){
    let above=Number(adjacent(self,3)); // GW_HWNDPREV
    if(!above||!visible(self))return false;
    const pid=[0],peer=[0];
    if(!owner(host,pid))return false;
    let after=null;
    for(let i=0;above&&i<32;i++){
      if(Number(parent(above,1))!==host||above===self)return false;
      const prev=Number(adjacent(above,3));
      if(visible(above)){
        if(!rect(above,other))return false;
        if(other.readInt32LE()<x+w&&other.readInt32LE(4)<y+h&&
           other.readInt32LE(8)>x&&other.readInt32LE(12)>y){
          if(!(get(above,-20)&0x20)||!owner(above,peer)||peer[0]!==pid[0])break;
          const n=getClass(above,name,name.length/2);
          if(name.toString('utf16le',0,n*2)!=='Chrome_RenderWidgetHostHWND')break;
          after=prev;
        }
      }
      above=prev;
    }
    if(after===null||after===self||Number(parent(self,1))!==host||
       (after&&Number(parent(after,1))!==host))return false;
    return !!place(self,after,0,0,0,0,0x213); // no move, resize, activation or owner change
  }
  // Electron can replay a top-level screen origin as child coordinates on
  // visibility changes. Keep the settled client offset, even with a static host.
  function restore(holding=false){
    if(!host||!layout||Number(parent(self,1))!==host||!rect(self,point))return false;
    const {left,top,w,h}=layout;
    const x=point.readInt32LE(),y=point.readInt32LE(4);
    const width=point.readInt32LE(8)-x,height=point.readInt32LE(12)-y;
    // A missing button-up must not block the next down from reaching us.
    if(holding)return restoreOrder(x,y,width,height);
    if(!client(host,point))return false;
    if(point.readInt32LE()!==left||point.readInt32LE(4)!==top||w!==width||h!==height){
      if(!place(self,0,left,top,w,h,0x214))return false;
      if(rect(self,point))restoreOrder(point.readInt32LE(),point.readInt32LE(4),w,h);
      return true;
    }
    return restoreOrder(x,y,w,h);
  }
  // Chromium may hide its input child well after the outer surface returns.
  // Only a visible observation of this exact pair authorizes a repair.
  function ownInput(){
    if(!host||Number(parent(self,1))!==host)return 0;
    const h=Number(find(self,0,'Chrome_RenderWidgetHostHWND',null)),pid=[0];
    return h&&owner(h,pid)&&pid[0]===process.pid&&Number(parent(h,1))===self?h:0;
  }
  function rememberInput(){
    if(!host)return;
    const h=ownInput();
    if(h&&(get(h,-16)&0x10000000)){
      input=h;inputSurface=self;
    }else if(!h||input!==h||inputSurface!==self)input=0;
    else return h; // known pair that has since lost WS_VISIBLE
  }
  function restoreInput(){
    if(!host||!visible(self))return false;
    const h=rememberInput();
    if(!h)return false;
    // If Windows rejected the request, retry on the next visible check.
    if(!place(h,0,0,0,0,0,0x257))return false;
    input=0;
    // The same input may be hidden again before the next visible tick.
    // Re-arm only after observing an actual visible child on our surface.
    rememberInput();
    return true;
  }
  function attach(widget,handle){
    if(handle===host&&host&&Number(parent(self,1))===host)return true;
    if(!detach()||!handle||hung(handle))return false;
    const w=widgetHandle(widget);
    if(!w||w===handle||!equal(context(w),context(handle))||!rect(w,point))return false;
    const x=point.readInt32LE(),y=point.readInt32LE(4);
    const bounds={x,y,width:point.readInt32LE(8)-x,height:point.readInt32LE(12)-y};
    const style=get(w,-16);
    original=style&(child|popup|siblings);
    self=w;host=handle;
    set(w,-16,(style&~popup)|child|siblings);
    if(get(w,-16)&child)setParent(w,handle);
    if(Number(parent(w,1))!==handle||!resize(bounds)){detach();return false;}
    return true;
  }
  function create(handle,make){
    // Limit any DPI change to construction of our own HWND. Never let
    // SetParent force a cross-process change in DPI awareness.
    // With no host yet (including after its last window closes), match the
    // per-monitor v2 context of current Store Codex when the OS supports it.
    const ctx=handle?context(handle):-4;
    const previous=ctx&&(equal(ctx,-4)||equal(ctx,-3))&&threadContext(ctx);
    try{return make();}
    finally{if(previous)threadContext(previous);}
  }
  function bounds(){
    if(!host||!rect(self,point))return null;
    const x=point.readInt32LE(),y=point.readInt32LE(4);
    return {x,y,width:point.readInt32LE(8)-x,height:point.readInt32LE(12)-y};
  }
  return {attach,detach,resize,restore,rememberInput,restoreInput,create,bounds,get host(){return host;},invalidate(){layout=null;},
    sameSize:r=>!!layout&&layout.width===r.width&&layout.height===r.height};
}

export function createDesktop({ win, com, now = () => performance.now() } = {}) {
  let disposed = false, enabled = false, find = null;
  let checkedPid = 0, codex = false, recheck = -Infinity;
  let meter = null, refresh = -Infinity;
  function stop() {
    meter?.close();
    meter = null;
    refresh = -Infinity;
  }
  return {
    windowExists(handle) { return !!(handle && !disposed && win?.pid(handle)); },
    foregroundIs(handle) { return !!(handle && !disposed && win?.foreground() === handle); },
    trackWidget(widget,host,r){
      return !disposed&&host&&r?win.track(widgetHandle(widget),host,r):null;
    },
    trackedBounds(handle) {
      if (!handle || disposed || !win || !win.visible(handle)) return null;
      const r = win.bounds(handle);
      return r && r.width >= 320 && r.height >= 240 ? r : null;
    },
    alignHost(widget, host) {
      if (disposed || !host || !win || !widget || widget.isDestroyed()) return;
      const self = widgetHandle(widget);
      if (self && self !== host && win.pid(host)) win.align(self, host);
    },
    host() {
      if (disposed || (!win && process.platform !== 'win32')) return null;
      win ??= nativeWindows();
      find ??= hostReader(win, now);
      return find();
    },
    otherFullscreen(widget) {
      if (disposed || !widget || widget.isDestroyed() || (!win && process.platform !== 'win32')) return false;
      win ??= nativeWindows();
      const h = win.foreground(), pid = h && win.pid(h);
      if (!pid || pid === process.pid) return false;
      const self = widgetHandle(widget);
      if (!self || !win.fullscreenOn(h, self)) return false;
      // Geometry must be live (F11 need not change HWND). Cache only process identity.
      const t = now();
      if (pid !== checkedPid || t >= recheck) {
        codex = win.candidates().has(pid);
        checkedPid = pid;
        recheck = t + 5000;
      }
      return !codex && win.foreground() === h && win.pid(h) === pid;
    },
    setMusicEnabled(value) {
      enabled = !disposed && value === true;
      if (!enabled) stop();
    },
    peak() {
      if (!enabled || disposed || (!com && process.platform !== 'win32')) return null;
      const t = now();
      try {
        // Recheck the default output after device changes even if the old one still works.
        if (t >= refresh) {
          stop();
          com ??= nativeCom();
          meter = openMeter(com);
          refresh = t + 5000;
        }
        if (!meter) return null;
        const level = meter.read();
        return Number.isFinite(level) ? Math.min(1, Math.max(0, level)) : null;
      } catch {
        stop();
        refresh = t + 1500;
        return null;
      }
    },
    dispose() {
      disposed = true;
      enabled = false;
      find = null;
      stop();
    }
  };
}

// Resolve only the rectangle of the focused, non-password edit. UI Automation
// can block on another process, so keep COM off Electron's event thread. The
// worker is created only on a typing burst in the already identified host.
const getType=koffi.proto('int32_t __stdcall (void *self, void *result)');
const fromHwnd=koffi.proto('int32_t __stdcall (void *self, intptr_t hwnd, void *result)');
const viaProperty=koffi.proto('int32_t __stdcall (void *self, int id, void *variant, void *result)');
const andConditions=koffi.proto('int32_t __stdcall (void *self, void *left, void *right, void *result)');
const firstMatch=koffi.proto('int32_t __stdcall (void *self, int scope, void *condition, void *result)');
function focusedEdit(hwnd){
  const user=koffi.load('user32.dll');
  const foreground=user.func('intptr_t __stdcall GetForegroundWindow()');
  const owner=user.func('uint32_t __stdcall GetWindowThreadProcessId(intptr_t h, _Out_ uint32_t *pid)');
  const pid=[0];
  if(Number(foreground())!==hwnd||!owner(hwnd,pid))return null;
  const com=nativeCom();
  checked(com.initialize(null,0)); // MTA, owned by this worker
  let automation,element,root,condition,focused,owned;
  try{
    const out=Buffer.alloc(16),get=(obj,slot)=>{
      out.fill(0);
      checked(method(obj,slot,getType,out));
      return out.readInt32LE();
    };
    checked(com.create(com.guid('ff48dba4-60ef-4201-aa87-54103eef594e'),null,1,
      com.guid('30cbe57d-d9d0-452a-ab13-7ac5ac4825ee'),out));
    automation=koffi.decode(out,'void *');
    if(!automation||Number(foreground())!==hwnd)return null;
    // Never search the desktop. On Win64 the 24-byte VARIANT value is passed
    // indirectly. Match HasKeyboardFocus within this Codex window only.
    checked(method(automation,6,fromHwnd,hwnd,out));
    root=koffi.decode(out,'void *');
    if(!root)return null;
    const yes=Buffer.alloc(24);
    yes.writeUInt16LE(11);yes.writeInt16LE(-1,8); // VT_BOOL, VARIANT_TRUE
    checked(method(automation,23,viaProperty,30008,yes,out));
    focused=koffi.decode(out,'void *');
    if(!focused)return null;
    // An attached Electron child may itself report HasKeyboardFocus.
    // Filter by the actual host process *before* FindFirst, otherwise
    // the widget can mask the editor even while the user is typing.
    const processId=Buffer.alloc(24);
    processId.writeUInt16LE(3);processId.writeUInt32LE(pid[0],8); // VT_I4
    checked(method(automation,23,viaProperty,30002,processId,out)); // UIA_ProcessIdPropertyId
    owned=koffi.decode(out,'void *');
    if(!owned)return null;
    checked(method(automation,25,andConditions,focused,owned,out));
    condition=koffi.decode(out,'void *');
    if(!condition)return null;
    checked(method(root,5,firstMatch,4,condition,out)); // TreeScope_Descendants
    element=koffi.decode(out,'void *');
    if(!element||get(element,20)!==pid[0]||Number(foreground())!==hwnd)return null;
    // IUIAutomationElement: ControlType, HasKeyboardFocus, IsPassword.
    if(get(element,21)!==50004||!get(element,26)||get(element,35))return null;
    get(element,43); // CurrentBoundingRectangle, physical screen pixels
    const [left,top,right,bottom]=[0,4,8,12].map(i=>out.readInt32LE(i));
    if(Number(foreground())!==hwnd||right<=left||bottom<=top)return null;
    return {left,top,right,bottom};
  }finally{
    release(element);release(condition);release(owned);release(focused);release(root);release(automation);com.uninitialize();
  }
}
if(workerData==='niang-focused-edit'){
  let warmHost=0;
  parentPort.on('message',async hwnd=>{
    try{
      let rect=focusedEdit(hwnd);
      // Electron can expose its accessibility tree just after the first query.
      if(hwnd&&warmHost!==hwnd&&!rect){
        await new Promise(resolve=>setTimeout(resolve,240));
        rect=focusedEdit(hwnd);
      }
      warmHost=rect?hwnd:0;
      parentPort.postMessage(rect);
    }catch{
      // The focused control can disappear between property calls.
      parentPort.postMessage(undefined);
    }
  });
}
export function createEditProbe(){
  let worker,pending,expiry;
  function stop(){
    clearTimeout(expiry);
    const old=worker;worker=null;
    const done=pending;pending=null;
    old?.terminate();done?.(undefined);
  }
  function read(hwnd,done){
    if(pending||process.platform!=='win32'||process.arch!=='x64'){done(null);return;}
    if(!worker){
      const child=new Worker(new URL(import.meta.url),{workerData:'niang-focused-edit',execArgv:[]});
      worker=child;
      child.on('message',rect=>{
        if(worker!==child)return;
        clearTimeout(expiry);
        expiry=setTimeout(stop,25000);
        const reply=pending;pending=null;reply(rect);
      });
      child.on('error',()=>{if(worker===child)stop();});
      child.on('exit',()=>{if(worker===child)stop();});
      child.unref();
    }
    clearTimeout(expiry);
    pending=done;expiry=setTimeout(stop,1800);
    worker.postMessage(hwnd);
  }
  return {read,stop};
}
