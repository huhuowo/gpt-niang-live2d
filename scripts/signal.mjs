import { lstatSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { leaseMs, readPacket, sessionFile, signalsDirectory } from '../src/signals.mjs';

const events = ['UserPromptSubmit', 'PermissionRequest', 'PreModelRequest', 'PostModelRequest',
  'Stop', 'Interrupt', 'SessionEnd'];

function hooksConfig(powerShell) {
  const script = fileURLToPath(import.meta.url);
  const exe = process.execPath;
  const quotePS = path => "'" + path.replaceAll("'", "''") + "'";
  if (!powerShell && /[%!\x60$"\r\n]/.test(script + exe)) {
    throw new Error('This installation path requires --hooks-powershell and a PowerShell hook shell.');
  }
  // Absolute paths avoid resolving executables or scripts relative to an untrusted project.
  const command = powerShell
    ? '& ' + quotePS(exe) + ' ' + quotePS(script)
    : (/^[a-z0-9_.:/\\-]+$/i.test(exe) ? exe : '"' + exe + '"') + ' "' + script + '"';
  const hooks = {};
  for (const event of events) {
    hooks[event] = [{ hooks: [{ type: 'command', command: command + ' --hook ' + event, timeout: 3 }] }];
  }
  return { hooks };
}

function publish(dir, file, state, suffix = '') {
  const nonce = randomUUID();
  const temp = join(dir, nonce + '.tmp');
  try {
    writeFileSync(temp, state + ' ' + nonce + suffix, { flag: 'wx', mode: 0o600 });
    renameSync(temp, file);
  } finally {
    try { unlinkSync(temp); } catch {}
  }
}

// Process hook metadata only. Never open transcript_path, use cwd, evaluate
// tool inputs, echo parse errors, or retain any part of the raw event on disk.
async function input() {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of process.stdin) {
    bytes += chunk.length;
    if (bytes <= 2 * 1024 * 1024) chunks.push(chunk);
  }
  if (bytes > 2 * 1024 * 1024) return;
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch {}
}
const tag = (...parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32);
const id = x => typeof x === 'string' && x.length > 0 && x.length <= 512;

// Serialize only hooks for the same session. Other Codex windows never share a lock.
function withLock(file, fn) {
  const lock = file + '.lock';
  for (let i = 0; i < 25; i++) {
    try {
      writeFileSync(lock, '', { flag: 'wx', mode: 0o600 });
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      try {
        const stat = lstatSync(lock);
        if (stat.isFile() && Date.now() - stat.mtimeMs > 15_000) unlinkSync(lock);
      } catch {}
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
      continue;
    }
    try { return fn(); } finally { try { unlinkSync(lock); } catch {} }
  }
}

function collectExpired(dir) {
  for (const name of readdirSync(dir)) {
    if (!sessionFile.test(name)) continue;
    const file = join(dir, name);
    const old = readPacket(file);
    if (old && Date.now() - old.time > 86_400_000) {
      withLock(file, () => {
        if (readPacket(file)?.nonce === old.nonce) unlinkSync(file);
      });
    }
  }
}

function receive(event, data) {
  if (data?.hook_event_name !== event || !id(data.session_id) || data.agent_id != null || data.agent_type != null) return;
  if (event !== 'SessionEnd' && !id(data.turn_id)) return;
  if (event.endsWith('ModelRequest') && data.kind != null && data.kind !== 'sampling') return;
  const dir = signalsDirectory();
  const session = tag('session', data.session_id);
  const file = join(dir, 's-' + session + '.signal');
  const turn = tag(session, data.turn_id);
  const attempt = tag(turn, id(data.request_id) ? data.request_id : '', Number.isSafeInteger(data.attempt_number) ? data.attempt_number : 0);
  withLock(file, () => {
    const prev = readPacket(file);
    if (event === 'SessionEnd') {
      if (prev) unlinkSync(file);
      return;
    }
    const set = (phase, key = attempt) => publish(dir, file, phase, ' ' + turn + ' ' + key);
    if (event === 'UserPromptSubmit') return set('thinking');
    if (!prev || prev.turn !== turn || Date.now() - prev.time > leaseMs) return;
    if (event === 'Interrupt') return set('cancelled');
    if (prev.phase === 'cancelled') return;
    // A retry or another hook requesting a continuation can start a new attempt.
    if (event === 'PreModelRequest') return set('request');
    if (prev.phase === 'failed' || prev.phase === 'done' || prev.phase === 'idle') return;
    if (event === 'PermissionRequest') return set('waiting', prev.attempt);
    if (event === 'PostModelRequest') {
      if (prev.phase !== 'thinking' && prev.attempt !== attempt) return;
      if (data.status === 'cancelled') return set('cancelled');
      if (data.status !== 'completed' || data.error != null) return set('failed');
      // Completion of a request can precede tool approval and more sampling.
      if (prev.phase === 'request') set('ready');
    }
    if (event === 'Stop') {
      const ok = prev.phase === 'ready' && data.error == null &&
        (data.status == null || data.status === 'completed');
      set(ok ? 'done' : 'idle');
    }
  });
  if (event === 'UserPromptSubmit') collectExpired(dir);
}

const [action, event] = process.argv.slice(2);
if (action === '--hook' && events.includes(event)) {
  // The optional indicator never approves, denies, retries, or blocks a prompt.
  try { receive(event, await input()); } catch {}
  if (event === 'Stop') console.log('{}');
} else {
  try {
    if (action === '--hooks' || action === '--hooks-powershell') {
      console.log(JSON.stringify(hooksConfig(action === '--hooks-powershell'), null, 2));
    } else if (['thinking', 'waiting', 'done', 'idle'].includes(action)) {
      const dir = signalsDirectory();
      publish(dir, join(dir, 'current.signal'), action);
      if (action === 'done') console.log('{}');
    } else {
      console.error('Usage: node scripts/signal.mjs thinking|waiting|done|idle|--hooks|--hooks-powershell');
      process.exitCode = 1;
    }
  } catch (error) {
    console.error(error.code ? 'NiangMotionLab: signal unavailable (' + error.code + ')' : error.message);
    process.exitCode = 1;
  }
}
