// The quota window normalization below is adapted from GPT-Niang's
// runtime/usage.mjs. No identity check, history scan or snapshot cache is used.
/*
MIT License

Copyright (c) 2026 T7moris
Copyright (c) 2026 GPT-Niang contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
import { spawn } from 'node:child_process';
import { lstatSync, realpathSync } from 'node:fs';
import { win32 as path } from 'node:path';
import { identifyPlan, quotaWindowLabel } from '../lib/runtime/plan.mjs';

function failure(error, errorCode = 'UNAVAILABLE', now = Date.now()) {
  return { ok: false, queryOk: false, observedAt: now, source: 'official',
    ...identifyPlan(null, null), windows: [], errorCode, error };
}

const resetTime = v => Number.isFinite(v) && v > 0 && v <= 253402271999 ? v : null;
function amount(v) {
  if (typeof v === 'string' && /^\d+(?:\.\d+)?$/.test(v.trim())) v = Number(v);
  return Number.isFinite(v) && v >= 0 ? v : null;
}
const percent = v => Number.isFinite(v) && v >= 0 && v <= 100;

function individual(raw) {
  const total = amount(raw.limit), amountUsed = amount(raw.used);
  const remaining = raw.remainingPercent ??
    (total > 0 && amountUsed !== null ? Math.max(0, 100 * (1 - amountUsed / total)) : null);
  if (!percent(remaining)) return null;
  return { kind: 'individual', label: '个人额度', minutes: null, remaining, used: 100 - remaining,
    resetsAt: resetTime(raw.resetsAt), total, amountUsed,
    amountRemaining: total !== null && amountUsed !== null ? Math.max(0, total - amountUsed) : null };
}

export function normalizeLimits(result, now = Date.now()) {
  // Never substitute another product's bucket for Codex.
  const limit = result?.rateLimitsByLimitId != null
    ? result.rateLimitsByLimitId.codex : result?.rateLimits;
  if (!limit || typeof limit !== 'object' || Array.isArray(limit)) {
    return failure('Codex 未返回有效额度数据', 'INVALID_LIMITS', now);
  }
  const windows = [];
  let invalid = false;
  for (const raw of [limit.primary, limit.secondary]) {
    if (raw == null) continue;
    const minutes = raw.windowDurationMins, used = raw.usedPercent;
    if (!Number.isSafeInteger(minutes) || minutes <= 0 || !percent(used)
        || windows.some(w => w.minutes === minutes)) {
      invalid = true;
      continue;
    }
    windows.push({ label: quotaWindowLabel(minutes), minutes, used, remaining: 100 - used,
      resetsAt: resetTime(raw.resetsAt) });
  }
  windows.sort((a, b) => a.minutes - b.minutes);
  if (limit.individualLimit != null) {
    const personal = individual(limit.individualLimit);
    if (personal) windows.unshift(personal);
    else invalid = true;
  }
  const plan = identifyPlan(null, limit.planType);
  const info = plan.planKnown ? plan : identifyPlan(null, null);
  const status = { ok: windows.length > 0, queryOk: !invalid, source: 'official',
    observedAt: now, ...info, windows };
  if (invalid) return { ...status, errorCode: 'INVALID_WINDOWS', error: '额度窗口数据不完整' };
  if (!windows.length) return { ...status, errorCode: 'NO_WINDOWS', error: '当前订阅未提供额度窗口' };
  return status;
}

const family = 'OpenAI.Codex_2p2nqsd0c76g0';
const packageName = /^OpenAI\.Codex_\d+\.\d+\.\d+\.\d+_(?:x64|arm64)__2p2nqsd0c76g0$/i;

export function officialCliPath(fullName, root) {
  if (!packageName.test(fullName) || !/^[A-Z]:\\(?:Program Files\\)?WindowsApps$/i.test(path.dirname(root))
      || path.basename(root) !== fullName) return null;
  return path.join(root, 'app', 'resources', 'codex.exe');
}

// Resolve the registered Windows desktop package for the current user on each
// refresh. No shell, PATH search, user-writable binary cache or override path.
export async function installedCodex() {
  if (process.platform !== 'win32') return null;
  const { default: koffi } = await import('koffi');
  const kernel = koffi.load('kernel32.dll');
  const enumerate = kernel.func('int32_t __stdcall GetPackagesByPackageFamily(str16 family, _Inout_ uint32_t *count, void *names, _Inout_ uint32_t *length, void *buffer)');
  const locate = kernel.func('int32_t __stdcall GetPackagePathByFullName(str16 name, _Inout_ uint32_t *length, void *buffer)');
  const count = [0], length = [0];
  const insufficient = 122;
  if (enumerate(family, count, null, length, null) !== insufficient ||
      count[0] > 64 || length[0] > 16384) return null;
  const pointers = Buffer.alloc(count[0] * koffi.sizeof('void *'));
  const names = Buffer.alloc(length[0] * 2);
  if (enumerate(family, count, pointers, length, names) !== 0) return null;
  const packages = names.toString('utf16le').split('\0').filter(n => packageName.test(n))
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
  for (const name of packages) {
    const size = [0];
    if (locate(name, size, null) !== insufficient || size[0] > 32768) continue;
    const buffer = Buffer.alloc(size[0] * 2);
    if (locate(name, size, buffer) !== 0) continue;
    const root = buffer.toString('utf16le').split('\0')[0];
    const file = officialCliPath(name, root);
    if (!file) continue;
    try {
      const dirs = [root, path.join(root, 'app'), path.dirname(file)];
      if (dirs.every(dir => lstatSync(dir).isDirectory()) && lstatSync(file).isFile()
          && !path.relative(file, realpathSync.native(file))) return file;
    } catch { /* The package may have been replaced by a desktop update. */ }
  }
  return null;
}

const active = new Set();
let generation = 0;
export function stopQuota() {
  generation++;
  for (const cancel of active) cancel();
}

// Accept an already-open child for independent protocol testing. Only the
// production readQuota entry point starts a process.
export function exchangeQuota(child, timeout = 15000, grace = 300) {
  return new Promise(resolve => {
    let pending = '', expected = 1, settled = false, result, escalation, hardStop;
    const timer = setTimeout(() => finish(failure('查询超时，请稍后重试', 'TIMEOUT')), timeout);
    const kill = () => {
      try { child.kill('SIGKILL'); } catch { /* Process already closed. */ }
    };
    function cancel() {
      finish(failure('额度查询已停止', 'CANCELLED'));
      if (!settled) kill();
    }
    function done() {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(escalation);
      clearTimeout(hardStop);
      active.delete(cancel);
      process.off('exit', kill);
      resolve(result ?? failure('Codex 额度服务已结束'));
    }
    function finish(value) {
      if (settled || result) return;
      result = value;
      pending = '';
      clearTimeout(timer);
      // Closing stdin lets the server exit normally; a stalled server must
      // never remain attached to the desktop widget or prevent shutdown.
      escalation = setTimeout(() => {
        hardStop = setTimeout(() => {
          result = failure('额度服务退出超时', 'CLEANUP_TIMEOUT');
          child.stdout.destroy();
          child.stdin.destroy();
          kill();
          done();
        }, grace);
        kill();
      }, grace);
      try { child.stdin.end(); } catch { kill(); }
    }
    function disconnected() { finish(failure('Codex 额度连接已断开')); }
    function send(data) {
      if (result || settled) return;
      try { child.stdin.write(JSON.stringify(data) + '\n'); } catch { disconnected(); }
    }
    function receive(line) {
      let m;
      try { m = JSON.parse(line); } catch { return; }
      if (m?.id !== expected || m.method != null) return;
      if (m.error || !m.result) {
        finish(failure('暂时无法读取订阅额度，请检查 Codex 登录状态或稍后重试'));
      } else if (expected === 1) {
        expected = 2;
        send({ method: 'initialized', params: {} });
        send({ id: 2, method: 'account/rateLimits/read', params: {} });
      } else {
        finish(normalizeLimits(m.result));
      }
    }
    active.add(cancel);
    process.once('exit', kill);
    child.once('close', done);
    child.on('error', disconnected);
    child.stdin.on('error', disconnected);
    child.stdout.on('error', disconnected);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      if (result || settled) return;
      pending += chunk;
      if (pending.length > 2 * 1024 * 1024) return finish(failure('额度服务返回数据过大'));
      while (!result && !settled) {
        const end = pending.indexOf('\n');
        if (end === -1) break;
        const line = pending.slice(0, end);
        pending = pending.slice(end + 1);
        receive(line);
      }
    });
    send({ id: 1, method: 'initialize', params: {
      clientInfo: { name: 'niang_motion_lab', title: '额度挂件', version: '0.2.0' },
    } });
  });
}

let inflight;
export async function readQuota() {
  if (!inflight) {
    const requested = generation;
    inflight = (async () => {
      const cli = await installedCodex();
      if (requested !== generation) return failure('额度查询已停止', 'CANCELLED');
      if (!cli) return failure('未找到受支持的 Windows 版 Codex，请检查桌面应用安装', 'NOT_INSTALLED');
      const child = spawn(cli, ['app-server', '--stdio', '-c', 'features.plugins=false'], {
        shell: false, windowsHide: true, cwd: path.dirname(cli), stdio: ['pipe', 'pipe', 'ignore'],
      });
      return exchangeQuota(child);
    })().catch(() => failure('无法启动 Codex 额度服务')).finally(() => { inflight = undefined; });
  }
  return inflight;
}
