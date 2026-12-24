import { lstatSync, mkdirSync, readFileSync, readdirSync, watch } from 'node:fs';
import { isAbsolute, join } from 'node:path';

export function signalsDirectory() {
  const local = process.env.LOCALAPPDATA;
  if (!local || !isAbsolute(local)) throw new Error('LOCALAPPDATA is unavailable');
  const dir = join(local, 'NiangMotionLab', 'signals');
  mkdirSync(dir, { recursive: true });
  if (!lstatSync(dir).isDirectory()) throw new Error('Signal directory is unavailable');
  return dir;
}

// One atomic snapshot per session, plus the original manual signal channel.
// The two opaque tags distinguish turns and retries without storing their IDs.
export const sessionFile = /^s-[a-f0-9]{32}\.signal$/;
export const leaseMs = 30 * 60_000;
const packet = /^(thinking|waiting|done|idle|request|ready|failed|cancelled) ([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})(?: ([0-9a-f]{32}) ([0-9a-f]{32}))?$/;
export function readPacket(file) {
  try {
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.size > 128) return;
    const match = packet.exec(readFileSync(file, 'utf8'));
    if (!match) return;
    const [, phase, nonce, turn, attempt] = match;
    return { phase, nonce, turn, attempt, time: Math.floor(stat.mtimeMs) };
  } catch {}
}

function snapshot(directory) {
  const packets = new Map();
  for (const name of readdirSync(directory)) {
    const scoped = sessionFile.test(name);
    if (!scoped && name !== 'current.signal') continue;
    const value = readPacket(join(directory, name));
    if (value && scoped === !!value.turn) packets.set(name, value);
  }
  return packets;
}

export function watchSignals(callback, { thinkingMs = leaseMs, waitingMs = thinkingMs, doneMs = 4000 } = {}) {
  let directory, seen;
  try {
    directory = signalsDirectory();
    seen = snapshot(directory); // Do not replay earlier sessions or celebrations at startup.
  } catch {
    return () => {};
  }
  const active = new Map();
  let closed = false, reset, listener, last = 'idle', celebration;
  function check() {
    if (closed) return;
    const now = Date.now();
    let current = seen;
    try { current = snapshot(directory); } catch {} // Expiry still works on an unavailable drive.
    let manual, completed;
    for (const [name, value] of current) {
      if (seen.get(name)?.nonce === value.nonce) continue;
      const { phase, time } = value;
      if (time > now + 1000) continue;
      const state = phase === 'ready' || phase === 'request' ? 'thinking' : phase;
      if (name === 'current.signal') manual = state;
      active.delete(name);
      if (state === 'thinking' || state === 'waiting') {
        active.set(name, { state, until: time + (state === 'waiting' ? waitingMs : thinkingMs) });
      } else if (state === 'done') {
        if (!completed || time > completed.time) completed = { name, time, nonce: value.nonce };
      }
    }
    seen = current;
    let state = 'idle', next = Infinity;
    for (const [name, task] of active) {
      if (!current.has(name) || task.until <= now) {
        active.delete(name);
        continue;
      }
      if (state !== 'waiting') state = task.state;
      next = Math.min(next, task.until);
    }
    // Never replay a finish that occurred while another turn was still active.
    if (completed) celebration = completed;
    if (celebration && (active.size || current.get(celebration.name)?.nonce !== celebration.nonce ||
        celebration.time + doneMs <= now)) celebration = undefined;
    if (celebration) {
      state = 'done';
      next = celebration.time + doneMs;
    }
    clearTimeout(reset);
    if (next < Infinity) {
      reset = setTimeout(check, Math.max(1, next - now));
      reset.unref();
    }
    if (state !== last || manual === state || (state === 'done' && completed)) {
      last = state;
      callback(state);
    }
  }
  try {
    listener = watch(directory, { persistent: false }, (_, name) => {
      if (!name || name === 'current.signal' || sessionFile.test(name)) check();
    });
    listener.on('error', () => listener.close());
  } catch {}
  const fallback = setInterval(check, 3000);
  fallback.unref();
  check();
  return () => {
    closed = true;
    clearTimeout(reset);
    clearInterval(fallback);
    listener?.close();
  };
}
