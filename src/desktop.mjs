import koffi from 'koffi';
import { performance } from 'node:perf_hooks';

const hostName = /^(?:ChatGPT|Codex)\.exe$/i;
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
    // app identity of that ambiguous foreground executable, never its title.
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
    behind(widget, host) {
      const prev = 3; // GW_HWNDPREV, towards the top of the Z order
      if (Number(adjacent(host, prev)) === widget) return false;
      // HWNDs can disappear or change order during traversal. Only act on a
      // positive match, and don't fight a host pinned by the user.
      let h = widget;
      for (let i = 0; h && i < 64; i++) {
        h = Number(adjacent(h, prev));
        if (h === host) return !(style(host, -20) & 8); // GWL_EXSTYLE, WS_EX_TOPMOST
      }
      return false;
    },
    candidates(targetPid = 0) {
      const ids = new Set();
      const snap = snapshot(2, 0); // TH32CS_SNAPPROCESS
      if (Number(snap) === -1) return targetPid ? null : ids;
      try {
        entry.writeUInt32LE(entry.length);
        for (let ok = first(snap, entry); ok; ok = next(snap, entry)) {
          const pid = entry.readUInt32LE(pidOffset);
          if (targetPid && pid !== targetPid) continue;
          const end = entry.indexOf('\0', nameOffset, 'utf16le');
          if (end > nameOffset && end <= nameOffset + 520 && pid !== process.pid) {
            const name = entry.toString('utf16le', nameOffset, end);
            if (targetPid ? /^Codex\.exe$/i.test(name) || (/^ChatGPT\.exe$/i.test(name) && codexPackage(pid))
                          : hostName.test(name)) ids.add(pid);
          }
          if (targetPid) break;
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
      return !!shown(h) && !iconic(h) &&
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

// Only the foreground HWND matters here. Never substitute a larger window or
// a background ChatGPT window. Keep this history separate from host() scans.
function foregroundReader(win, now) {
  let last = null, checkedPid = 0, codex = false, recheck = -Infinity;
  return () => {
    const active = win.foreground();
    const owner = active && win.pid(active);
    const ownMenu = owner === process.pid;
    const previous = last;
    last = null;
    if (!owner || (ownMenu && !previous)) return null;
    const handle = ownMenu ? previous.handle : active;
    const pid = ownMenu ? win.pid(handle) : owner;
    if (!pid || (ownMenu && pid !== previous.pid)) return null;

    // Check HWND ownership on every tick. Only decode the target executable's
    // basename on a PID change or periodic retry, including while hidden.
    const t = now();
    if (pid !== checkedPid || t >= recheck) {
      const ids = win.candidates(pid);
      checkedPid = pid;
      codex = ids?.has(pid) === true;
      recheck = t + (ids == null ? 1000 : codex ? 5000 : 15000);
    }
    if (!codex || !win.visible(handle)) return null;
    const r = win.bounds(handle);
    if (!r || r.width < 320 || r.height < 240) return null;
    // Foreground or handle ownership can change while taking the snapshot.
    if (win.foreground() !== active || win.pid(handle) !== pid) return null;
    last = { handle, pid };
    return { ...r, visible: true, handle };
  };
}

function hostReader(win, now) {
  let last = null, lastPid = 0, refresh = -Infinity;
  return () => {
    const t = now();
    const valid = last && win.pid(last.handle) === lastPid;
    if (!valid) last = null;
    let best = null, owner = 0;
    function consider(handle, pid) {
      if (!win.visible(handle)) return;
      const r = win.bounds(handle);
      if (!r || r.width < 320 || r.height < 240) return;
      const area = r.width * r.height;
      if (!best || area > best.width * best.height ||
          (area === best.width * best.height && handle === last?.handle)) {
        best = { ...r, visible: true, handle };
        owner = pid;
      }
    }
    // Query moving windows on every poll and rescan periodically or on host loss.
    if (valid && t < refresh) consider(last.handle, lastPid);
    if (t >= refresh || (!best && last?.visible) || (!valid && lastPid)) {
      best = null;
      const ids = win.candidates();
      if (ids.size) win.each(h => {
        const pid = win.pid(h);
        if (ids.has(pid)) consider(h, pid);
      });
      if (!ids.has(lastPid)) last = null;
      refresh = t + 1000;
    }
    last = best ?? (last && { ...last, visible: false });
    lastPid = best ? owner : last ? lastPid : 0;
    return last && { ...last };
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
  let disposed = false, enabled = false, find = null, activeHost = null;
  let liftedHost = 0, retryLift = 0;
  let meter = null, refresh = -Infinity;
  function stop() {
    meter?.close();
    meter = null;
    refresh = -Infinity;
  }
  return {
    windowExists(handle) { return !!(handle && !disposed && win?.pid(handle)); },
    ensureAboveHost(widget, host) {
      if (disposed || !host || !win || win.foreground() !== host) return;
      const t = now();
      if (host === liftedHost && t < retryLift) return;
      const raw = widget.getNativeWindowHandle();
      const handle = raw.length === 8 ? Number(raw.readBigUInt64LE()) : raw.readUInt32LE();
      if (!win.behind(handle, host) || win.foreground() !== host) return;
      // moveTop() can leave a non-activating window behind the foreground app.
      // Return immediately to the normal band, without activating the widget.
      liftedHost = host;
      retryLift = t + 750;
      try { widget.setAlwaysOnTop(true); }
      finally { widget.setAlwaysOnTop(false); }
    },
    host(requireForeground = false) {
      if (disposed || (!win && process.platform !== 'win32')) return null;
      win ??= nativeWindows();
      if (requireForeground) {
        activeHost ??= foregroundReader(win, now);
        return activeHost();
      }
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
      find = activeHost = null;
      stop();
    }
  };
}
