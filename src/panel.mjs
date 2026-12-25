import {validOption} from './settings.mjs';

const api = window.settings;
const $ = id => document.getElementById(id);
const controls = $('controls');
const fields = [...controls.querySelectorAll('input,select')];
let state = null, revision = 0, pending = false;

function stats({ fps, cpu, memory, visible, reason } = {}) {
  const number = (n, places) => Number.isFinite(n) && n >= 0 ? n.toFixed(places) : '—';
  $('fps').textContent = number(fps, 1);
  $('cpu').textContent = number(cpu, 1);
  $('memory').textContent = number(memory, 0);
  const status = $('visibility');
  const text = visible === false ? (reason || '隐藏停绘') : visible === true ? '挂件可见' : '';
  if (status.textContent !== text) status.textContent = text;
  status.classList.toggle('active', visible === true);
}

function sizeLabel() {
  const text = Math.round($('scale').valueAsNumber * 100) + '%';
  $('scaleValue').textContent = text;
  $('scale').setAttribute('aria-valuetext', text);
}

function busy() {
  controls.disabled = pending || !state || state.loading === true;
  $('retry').disabled = pending;
  $('reset').disabled = controls.disabled;
  $('more').disabled = pending || !api;
  const text = state?.loading ? '正在加载模型…' : pending && state ? '正在应用…' : '';
  if ($('progress').textContent !== text) $('progress').textContent = text;
  controls.setAttribute('aria-busy', String(controls.disabled));
}

function paint() {
  if (state) {
    for (const field of fields) {
      if (field.type === 'checkbox') field.checked = state[field.id];
      else field.value = String(state[field.id]);
    }
    sizeLabel();
    const reason = !state.astra ? '仅龙娘可用' : !state.followHost ? '需跟随 Codex 窗口' : state.whole ? '全身取景不可用' : '';
    $('typingAvoid').disabled = $('idlePeek').disabled = !!reason;
    $('typingHint').textContent = reason || (state.typingAvoid ? '停笔 ' + state.peekHold + ' 秒后回来' : '');
    $('idleHint').textContent = !reason && state.idlePeek ? '闲置 ' + state.peekIdle + ' 秒后' : '';
  }
  busy();
}

function accept(next) {
  if (!next || fields.some(field => !validOption(field.id, next[field.id]))) {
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
    : field?.type === 'checkbox' ? field.checked : field?.value;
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


$('scale').addEventListener('input', () => {
  sizeLabel();
  api.preview('scale', $('scale').valueAsNumber);
});
for (const field of fields) field.addEventListener('change', () => request(field));
$('retry').addEventListener('click', () => request());
function dismiss(){
  if(api?.dismiss)api.dismiss();
  else window.close();
}
$('dismiss').addEventListener('click',dismiss);
document.addEventListener('keydown',event=>{
  if(event.key==='Escape'&&!event.defaultPrevented&&!$('resetDialog').open){
    event.preventDefault();dismiss();
  }
});
document.addEventListener('visibilitychange',()=>{
  if(document.hidden)stats();
});
$('more').addEventListener('click', async () => {
  try { await api.more(); } catch { showError('更多操作暂时不可用。'); }
});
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
  request().finally(() => api.ready?.());
} else {
  showError('设置面板连接失败，请重新打开。');
  $('retry').hidden = true;
}
