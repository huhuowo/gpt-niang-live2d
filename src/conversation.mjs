import { lowQuota } from './interaction.mjs';
import { Scene } from '../lib/src/core/scene.mjs';
import { formatQuota } from '../lib/src/core/quota.mjs';

const cacheMs = 30_000;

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
  const scene = new Scene({ now, quote, settings: {
    bubbleTapAdvance: false, characterQuoteRepeat: false, ...settings,
  } });
  let status = bench ? sampleStatus : null;
  let lastGood = null;
  let pending = null;

  function showCard() {
    if (scene.collapsed) return publish(null);
    if (scene.mode !== 'quota') return publish({ mode: scene.mode, text: scene.text });
    const card = formatQuota(status, scene.resetTimeMode, now());
    if (bench) {
      annotate(card, '演示额度', '模拟数据 · 未查询账号');
    } else if (pending && status?.ok) {
      annotate(card, '正在刷新', '正在刷新 · 显示上次数据');
    } else if (status?.error) {
      if (lastGood) {
        annotate(card, card.header, card.status + ' · ' + status.error + ' · 点击 ↻ 重试');
      } else {
        annotate(card, status.ok ? '额度不完整' : card.header, status.error + ' · 点击 ↻ 重试');
      }
    }
    publish({ mode: 'quota', ...card, low: !pending && lowQuota(status,now()) });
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
    if (!force && status && status === lastGood && time >= status.observedAt
        && time - status.observedAt < cacheMs
        && !status.windows.some(w => w.resetsAt > 0 && w.resetsAt * 1000 <= time)) {
      return Promise.resolve();
    }
    const revision = scene.revision;
    pending = load().then(result => {
      pending = null;
      if (result?.ok && result.queryOk !== false && !result.error && result.windows?.length) {
        lastGood = status = result;
      } else {
        // Never give an old observation a new timestamp or cache a partial read.
        const error = result?.error || '暂时无法读取额度';
        status = lastGood ? { ...lastGood, error }
          : result?.ok && result.windows?.length ? { ...result, error }
          : { ok: false, queryOk: false, error, windows: [] };
      }
      if (scene.collapsed || scene.mode !== 'quota') return;
      if (scene.revision === revision) scene.restart();
      else showCard();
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
