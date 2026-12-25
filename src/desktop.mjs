import koffi from 'koffi';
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
  const style = user.func('int32_t __stdcall GetWindowLongW(intptr_t hwnd, int32_t field)');
  const ownerPid = user.func('uint32_t __stdcall GetWindowThreadProcessId(intptr_t hwnd, _Out_ uint32_t *pid)');
  const shown = user.func('int __stdcall IsWindowVisible(intptr_t hwnd)');
  const iconic = user.func('int __stdcall IsIconic(intptr_t hwnd)');
  const rect = user.func('int __stdcall GetWindowRect(intptr_t hwnd, void *rect)');
  const attr = dwm.func('int __stdcall DwmGetWindowAttribute(intptr_t hwnd, uint32_t attr, void *data, uint32_t size)');
  const entry = Buffer.alloc(koffi.sizeof(processEntry));
  const pidOffset = koffi.offsetof(processEntry, 'pid');
  const nameOffset = koffi.offsetof(processEntry, 'exe');
  const frame = Buffer.alloc(16), cloak = Buffer.alloc(4);
  return {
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
      return !!shown(h) && !iconic(h) && !Number(adjacent(h, 4)) && // GW_OWNER
        !(style(h, -20) & 0x80) && // WS_EX_TOOLWINDOW
        (attr(h, 14, cloak, 4) !== 0 || cloak.readUInt32LE() === 0);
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
  if (hr < 0) throw new Error('Windows endpoint unavailable');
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

export function createDesktop({ win, com, now = () => performance.now() } = {}) {
  let disposed = false, enabled = false, find = null;
  let meter = null, refresh = -Infinity;
  function stop() {
    meter?.close();
    meter = null;
    refresh = -Infinity;
  }
  return {
    windowExists(handle) { return !!(handle && !disposed && win?.pid(handle)); },
    host() {
      if (disposed || (!win && process.platform !== 'win32')) return null;
      win ??= nativeWindows();
      find ??= hostReader(win, now);
      return find();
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
