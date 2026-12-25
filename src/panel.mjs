import { budgets } from './motion.mjs';
import { validOption,wingRoom,timingKeys } from './settings.mjs';

import {linkedScale} from './position.mjs';
const api = window.settings;
const $ = id => document.getElementById(id);
const controls = $('controls');
const fields = [...controls.querySelectorAll('input,select')];
let state = null, revision = 0, pending = false;

function stats({ fps, low, cpu, memory, visible, adapter, reason } = {}) {
  $('adapter').textContent=adapter||'';
  const number = (n, places) => Number.isFinite(n) && n >= 0 ? n.toFixed(places) : '—';
  $('fps').textContent = number(fps, 1);
  $('low').textContent = number(low, 1);
  $('cpu').textContent = number(cpu, 1);
  $('memory').textContent = number(memory, 0);
  const status = $('visibility');
  const text = visible === false ? (reason || '隐藏停绘') : visible === true ? '挂件可见' : '等待数据';
  if (status.textContent !== text) status.textContent = text;
  status.classList.toggle('active', visible === true);
}

function percentLabel(field) {
  const value = field.id !== 'trim' ? Math.round(field.valueAsNumber * 100) : field.valueAsNumber;
  const text = timingKeys.includes(field.id) ? field.valueAsNumber+' 秒' : value + '%';
  $(field.id + 'Value').textContent = text;
  field.setAttribute('aria-valuetext', text);
}

function cameraHints(){
  const trim=$('trim').valueAsNumber,lens=$('lens').valueAsNumber;
  const blocked=!state?.astra?'仅龙娘可用':state.whole?'全身取景已锁定':'';
  $('lens').disabled=$('trim').disabled=!!blocked;
  $('lensHint').textContent=blocked||'推荐 100%';
  $('trimHint').textContent=blocked||(trim>=40?'胸像':trim>=26?'半身':trim>=14?'腰部':trim>6?'收短':'推荐 3%');
  const wide = state?.astra && state.zoom === 0;
  $('zoomHint').textContent = wide && !wingRoom({trim,lens}) ? '翼尖可能被裁' : '';
  $('wingMotion').disabled = !wide || !wingRoom({trim,lens});
  $('wingMotionHint').textContent = !state?.astra ? '仅龙娘可用'
    : wide && !wingRoom({trim,lens}) ? '镜头 ≤100%，底裁 ≤6% 时恢复' : wide ? '互动时展翅，打盹时收翼' : '仅完整双翼取景可用';
}
function busy() {
  controls.disabled = pending || !state || state.loading === true;
  $('retry').disabled = pending;
  const text = state?.loading ? '正在加载模型…' : pending ? (state ? '正在应用…' : '正在读取设置…') : '';
  if ($('progress').textContent !== text) $('progress').textContent = text;
  controls.setAttribute('aria-busy', String(!!text));
}

function paint() {
  if (state) {
    for (const field of fields) {
      if (field.type === 'checkbox') field.checked = state[field.id];
      else field.value = String(state[field.id]);
      if (field.type === 'range') percentLabel(field);
    }
    $('sizeHint').textContent = state.bubbleFit === 'manual' ? '独立调整' : '跟随人物';
    const status = state.updateStatus || '仅稳定版 · 下次启动生效';
    if ($('updateStatus').textContent !== status) $('updateStatus').textContent = status;
    $('zoomWide').disabled = $('zoomWide').hidden = !state.astra;
    for (const id of ['companion', 'quotaLook', 'reactions', 'glances', 'naps']) $(id).disabled = !state.astra;
    $('followStrength').disabled = !state.astra || !state.followMouse;
    $('typingGlance').disabled=!state.astra||!state.companion;
    $('rhythm').disabled=!state.astra;
    $('rhythmHint').textContent=state.rhythm==='auto'?'最近五轮均值，退出清空':'拖动滑块可自定义';
    for(const k of timingKeys)$(k).disabled=!state.astra||(k!=='interactionGap'&&(!state.companion||!state.typingGlance));
    cameraHints();
    $('idleHint').textContent = state.idleMode === 'saver' ? budgets[state.mode].saver + ' FPS'
      : state.idleMode === 'constant' ? state.frameLimit + ' FPS' : '30 → 20 FPS';
    $('modeHint').textContent = state.mode === 'lite' ? '节省显存' : '高清渲染';
  }
  busy();
}

function accept(next) {
  if (!next || !['lite', 'full'].includes(next.mode) || !Number.isFinite(next.scale) ||
      !validOption('zoom', next.zoom) || !validOption('idleMode', next.idleMode) ||
      !Number.isInteger(next.trim) || next.trim < 0 || next.trim > 50 ||
      fields.some(f => f.type === 'checkbox' && typeof next[f.id] !== 'boolean')) {
    throw new Error('Invalid settings response');
  }
  state = next;
  revision++;
  $('problem').hidden = true;
  paint();
}

function showError(message) {
  $('error').textContent = message;
  $('problem').hidden = false;
  paint();
}

async function request(field = null, reset = false) {
  if (pending || (field && (!state || state.loading || field.disabled))) return paint();
  const value = field?.type === 'range' ? field.valueAsNumber
    : field?.type === 'checkbox' ? field.checked : ['frameLimit', 'zoom'].includes(field?.id) ? Number(field.value) : field?.value;
  if (field && state[field.id] === value) return paint();
  const focus = document.activeElement;
  pending = true;
  busy();
  const version = revision;
  try {
    let reply = reset ? await api.set('resetDefaults', true)
      : field ? await api.set(field.id, value) : await api.read();
    if (revision === version) {
      accept(reply);
    } else if (field && (state[field.id] !== reply?.[field.id] || state.loading !== reply?.loading)) {
      // A tray edit or model reload crossed this IPC reply. Read the latest snapshot.
      const seen = revision;
      reply = await api.read();
      if (revision === seen) accept(reply);
    }
  } catch {
    if (field || reset || revision === version) showError(field || reset ? '设置未能应用，请重试。' : '暂时无法读取设置。');
  } finally {
    pending = false;
    paint();
    if (field && !controls.disabled && focus === field && document.activeElement === document.body)
      field.focus({ preventScroll: true });
  }
}

for (const field of fields) {
  if (field.type === 'range') field.addEventListener('input', () => {
    percentLabel(field);
    if (field.id === 'scale' && state?.bubbleFit !== 'manual') {
      $('bubbleScale').value=linkedScale(field.valueAsNumber,state?.bubbleFit);
      percentLabel($('bubbleScale'));
    }
    if (field.id === 'bubbleScale') {
      $('bubbleFit').value='manual';
      $('sizeHint').textContent='独立调整';
    }
    if (field.id === 'trim' || field.id === 'lens') cameraHints();
    if(field.id!=='followStrength'&&!timingKeys.includes(field.id))api.preview(field.id,field.valueAsNumber);
  });
  field.addEventListener('change', () => request(field));
}
$('retry').addEventListener('click', () => request());
$('reset').addEventListener('click', () => $('resetDialog').showModal());
$('cancelReset').addEventListener('click', () => $('resetDialog').close());
$('confirmReset').addEventListener('click', async () => {
  $('resetDialog').close();
  await request(null,true);
});
if (api) {
  api.onStats(stats);
  api.onChange(next => {
    try { accept(next); } catch { showError('状态更新失败，请重新读取。'); }
  });
  request();
} else {
  showError('设置面板连接失败，请重新打开。');
  $('retry').hidden = true;
}
