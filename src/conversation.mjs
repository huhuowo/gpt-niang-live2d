import { lowQuota } from './interaction.mjs';
import { loadingQuota } from './bubble.mjs';
import { Scene } from '../lib/src/core/scene.mjs';
import { formatQuota } from '../lib/src/core/quota.mjs';

const cacheMs = 30_000;
const historyMs = 180_000;
const recent = (result, time, limit = historyMs) => time >= result.observedAt && time - result.observedAt < limit;
const cached = (result, time) => recent(result,time,cacheMs) &&
  !result.windows.some(w => w.resetsAt > 0 && w.resetsAt * 1000 <= time);

// Only local copy reaches visible text and accessibility labels. Never
// interpolate arbitrary service responses, exceptions or account details.
function quotaIssue(result) {
  const retry = '点 ↻ 重试';
  if (result?.errorCode === 'INVALID_WINDOWS' || (result?.ok && result.queryOk === false)) {
    return { reason: '额度窗口数据不完整', hint: retry, brief: '数据不完整 · ' + retry };
  }
  switch (result?.errorCode) {
    case 'TIMEOUT':
    case 'CLEANUP_TIMEOUT': return { reason: '查询超时', hint: retry };
    case 'NOT_INSTALLED': return { reason: '未找到 Codex 桌面版', hint: '请检查安装', clear: true };
    case 'NO_WINDOWS': return { reason: '当前订阅未提供额度窗口', hint: '请在 Codex 中确认', clear: true };
    case 'INVALID_LIMITS': return { reason: '未返回有效额度', hint: retry, clear: true };
    default: return { reason: '读取失败', hint: '检查登录或点 ↻ 重试', brief: '读取失败，请检查登录' };
  }
}

function emptyQuota(issue) {
  if (!issue) return loadingQuota();
  const header = '暂无法读取';
  const note = issue.reason + '\n' + issue.hint;
  const text = issue.reason + ' · ' + issue.hint;
  return { mode: 'quota', header, note, status: text, tooltip: text, headerTooltip: text, rows: [], low: false };
}

// formatQuota includes its status as the final line of the card tooltip.
// Keep the original window details without leaving a misleading "实时" line.
function annotate(card, header, status) {
  card.header = header;
  card.tooltip = status + '\n' + card.tooltip.slice(0, -card.status.length).trimEnd();
  card.status = status;
  card.headerTooltip = status + '\n' + card.headerTooltip;
  for (const row of card.rows) {
    row.tooltip = [status, row.tooltip].filter(Boolean).join('\n');
  }
}

export function previewQuota() {
  const card = formatQuota(null);
  card.header = '大小预览';
  card.headerTooltip = card.tooltip = '仅预览排版';
  for (const row of card.rows) row.resetText = '重置时间';
  return { mode: 'quota', ...card };
}

export function createConversation({
  publish, readQuota, bench = false, sampleStatus = null, quote = () => '',
  now = Date.now, settings = {},
}) {
  let pending = null;
  const scene = new Scene({ now, quote, quotaPending: () => !!pending, settings: {
    bubbleTapAdvance: false, characterQuoteRepeat: false, ...settings,
  } });
  let status = bench ? sampleStatus : null;
  let issue = null;

  function showCard() {
    if (scene.collapsed) return publish(null);
    if (scene.mode !== 'quota') return publish({ mode: scene.mode, text: scene.text });
    const time = now();
    scene.quotaChangeAt = Infinity;
    if (!bench && status && !recent(status, time)) status = null;
    let reading = status;
    if (!bench && (pending || issue) && status) {
      // Exclude expired values from both the rendered rows and the accessible summary.
      const windows = status.windows.filter(row => !row.resetsAt || row.resetsAt * 1000 > time);
      reading = windows.length ? { ...status, windows } : null;
    }
    if (!bench && !reading) return publish(emptyQuota(pending ? null : issue));
    // A click publishes synchronously before refresh(). Apply the same cache
    // rule to that first frame and to cards still open at the freshness limit.
    const fresh = !bench && !pending && !issue && cached(reading,time);
    if (!bench) {
      scene.quotaChangeAt = reading.observedAt + (fresh ? cacheMs : historyMs);
      for (const row of reading.windows) {
        const reset = row.resetsAt * 1000;
        if (reset > time) scene.quotaChangeAt = Math.min(scene.quotaChangeAt, reset);
      }
    }
    const card = formatQuota(reading, scene.resetTimeMode, time);
    if (bench) {
      annotate(card, '演示额度', '模拟数据 · 未查询账号');
    } else if (pending || issue) {
      card.rows = card.rows.filter(row => row.visible);
      const reason = pending ? '正在刷新' : issue.reason;
      const header = pending ? reason : status.queryOk === false ? '额度不完整' : '上次 ' + card.observedTime;
      const hint = pending ? '显示上次数据' : issue.hint;
      annotate(card, header, reason + ' · ' + hint + ' · 上次 ' + card.observedTime);
      card.note = pending ? '上次 ' + card.observedTime : issue.brief || reason + ' · ' + hint;
    } else if (!fresh) {
      const last = '上次 ' + card.observedTime;
      annotate(card, last, last + ' · 点 ↻ 刷新');
    }
    publish({ mode: 'quota', ...card, low: (bench || fresh) && lowQuota(status,time) });
  }

  async function load() {
    try {
      return await readQuota();
    } catch {
      // Transport exceptions may include private details.
      return null;
    }
  }

  function refresh(force = false) {
    const visible = !scene.collapsed && scene.mode === 'quota';
    if (pending) return pending;
    if (bench) {
      if (force && visible) scene.restart();
      return Promise.resolve();
    }
    const time = now();
    if (!force && status && !issue && cached(status,time)) {
      return Promise.resolve();
    }
    pending = load().then(result => {
      pending = null;
      if (result?.ok && result.queryOk !== false && !result.error && result.windows?.length && recent(result, now())) {
        status = result;
        issue = null;
      } else {
        // Never give an old observation a new timestamp or cache a partial read.
        issue = quotaIssue(result);
        if (issue.clear || status?.queryOk === false) status = null;
        if (!status && result?.ok && result.windows?.length && !issue.clear) {
          status = { ok: true, queryOk: false, observedAt: result.observedAt, windows: result.windows };
        }
      }
      if (scene.collapsed || scene.mode !== 'quota') return;
      // A reopened quota view joins the same query and gets its own full read time.
      scene.restart();
    });
    if (visible) {
      if (force) scene.restart();
      else showCard();
    }
    return pending;
  }

  scene.on('change', showCard);
  scene.on('refresh', () => refresh(true));
  return { scene, refresh, showCard };
}
