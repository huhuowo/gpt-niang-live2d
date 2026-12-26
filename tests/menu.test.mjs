import { test } from 'node:test';
import assert from 'node:assert/strict';
import { updateSummary, widgetMenu } from '../src/menu.mjs';

function fixture({ s, ...overrides } = {}) {
  const calls = [];
  const menu = widgetMenu({
    s: Object.freeze({ scale: .8, bubbleScale: .6, bubbleFit: 'balanced', frameLimit: 60, followHost: true,
      mode: 'full', soundOn: true, autoQuoteIntervalSeconds: 60, followMouse: true, ...s }),
    who: '演示角色', credit: '测试署名', manualHide: false,
    scene: { collapsed: true, mode: 'quota' }, view: { wide: false, zoom: 2.25 },
    isAstra: true, music: false, clicksAvailable: true, legacyAvailable: true,
    command: (name, value) => calls.push([name, value]), ...overrides,
  });
  function find(...path) {
    let item = { submenu: menu };
    for (const label of path) {
      item = item.submenu.find(node => node.label === label);
      assert.ok(item, label);
    }
    return item;
  }
  return { menu, calls, find };
}

test('quota and quote stay visible with refresh under More, with collapse available only on the open quota', () => {
  for (const [collapsed, mode, label] of [
    [true, 'quota', '查看额度'], [false, 'quota', '收起额度'],
    [false, 'quote', '查看额度'], [false, 'completion', '查看额度'],
  ]) {
    const { menu, calls, find } = fixture({ scene: { collapsed, mode } });
    assert.deepEqual(menu.slice(1, 3).map(x => x.label), [label, '换一句台词']);
    assert.equal(calls.length, 0);
    menu[1].click(); find('更多', '刷新额度').click(); menu[2].click();
    assert.deepEqual(calls.map(([name]) => name), ['quota', 'refresh', 'quote']);
  }
});

test('the shared size presets mark only the recommended 80% character and 60% bubble', () => {
  const { find, calls } = fixture();
  for (const [label, key, recommended] of [
    ['人物大小', 'scale', '80% · 默认'], ['气泡大小', 'bubbleScale', '60% · 默认'],
  ]) {
    const { submenu } = find('更多', '外观设置', label);
    assert.deepEqual(submenu.filter(x => x.checked).map(x => x.label), [recommended]);
    assert.deepEqual(submenu.filter(x => x.label.includes('默认')).map(x => x.label), [recommended]);
    for (const item of submenu) item.click();
    assert.deepEqual(calls.splice(0), [.6, .65, .8, .85, .9, 1, 1.2, 1.4, 1.6, 1.8, 2]
      .map(value => ['set', { key, value }]));
  }
  find('更多', '外观设置', '恢复推荐比例').click();
  assert.deepEqual(calls, [['defaults', undefined]]);
});

test('bubble fitting selects exactly one of recommended, equal or manual', () => {
  const modes = ['balanced', 'equal', 'manual'];
  for (const bubbleFit of modes) {
    const { find, calls } = fixture({ s: { bubbleFit } });
    const { submenu } = find('更多', '外观设置', '气泡缩放方式');
    assert.ok(submenu.every(item => item.type === 'radio'));
    assert.deepEqual(submenu.map(item => item.checked), modes.map(value => value === bubbleFit));
    assert.match(submenu[0].label, /80%.*60%/);
    assert.match(submenu[1].label, /1:1/);
    for (const item of submenu) item.click();
    assert.deepEqual(calls, modes.map(value => ['set', { key: 'bubbleFit', value }]));
  }
});

test('panel stays first and advanced controls are absent from the six top-level commands', () => {
  const { menu, find, calls } = fixture({ s: { mode: undefined, frameLimit: undefined } });
  const shortcuts = ['设置与实时占用…', '画质与帧率'];
  assert.deepEqual(menu.filter(item=>item.label).map(item=>item.label),
    ['设置与实时占用…','查看额度','换一句台词','更多','隐藏并暂停','退出实时挂件']);
  menu[0].click();
  assert.deepEqual(calls,[['panel',undefined]]);
  assert.ok(!find('更多', '外观设置').submenu.some(item => shortcuts.includes(item.label)));
  const { submenu } = find('更多', '画质与帧率');
  assert.deepEqual(submenu.filter(item => item.type === 'radio' && item.checked).map(item => item.label),
    ['完整版（默认）', '60 FPS']);
});

test('quality and numeric frame limits form separate native radio groups', () => {
  for (const mode of ['full', 'lite']) for (const frameLimit of [50, 60]) {
    const { find, calls } = fixture({ s: { frameLimit, mode } });
    const { submenu } = find('更多', '画质与帧率');
    assert.deepEqual(submenu.map(item => item.type),
      ['radio', 'radio', 'separator', 'radio', 'radio', 'separator', 'checkbox']);
    assert.deepEqual(submenu.slice(0, 2).map(item => item.label), ['完整版（默认）', '轻量版']);
    assert.deepEqual(submenu.slice(0, 2).map(item => item.checked), [mode === 'full', mode === 'lite']);
    assert.deepEqual(submenu.slice(3, 5).map(item => item.checked), [frameLimit === 60, frameLimit === 50]);
    assert.equal(submenu.at(-1).checked, true);
    submenu[3].click();
    submenu[4].click();
    assert.deepEqual(calls, [60, 50].map(value => ['set', { key: 'frameLimit', value }]));
  }
});

test('custom settings do not mark an unrelated preset', () => {
  const { find } = fixture({ s: { scale: .7, bubbleScale: 1.15, autoQuoteIntervalSeconds: 85 },
    view: { wide: true, zoom: 2.25 / 1.28 } });
  for (const [group, expected] of [
    [find('更多', '外观设置', '人物大小'), '70% · 当前'], [find('更多', '外观设置', '气泡大小'), '115% · 当前'],
    [find('更多', '自动语录'), '85 秒 · 当前'],
  ]) {
    const checked = group.submenu.filter(item => item.checked);
    assert.equal(checked.length, 1);
    assert.equal(checked[0].label, expected);
    assert.equal(checked[0].enabled, false);
  }
});

test('one framing group includes the selectable default even with a custom lens', () => {
  const values = [0, 1, 1.94, 2.25, 2.6];
  for (const selected of values) {
    const base = selected || 2.25 / 1.28;
    const { find, calls } = fixture({ view: { wide: selected === 0, base, zoom: base * 1.12 } });
    assert.ok(!find('更多', '外观设置').submenu.some(x => x.label === '完整翼尖'));
    const { submenu } = find('更多', '外观设置', '取景');
    assert.deepEqual(submenu.map(x => x.label), ['默认 · 完整双翼', '整个模型', '半身', '近景', '特写']);
    assert.deepEqual(submenu.map(x => x.checked), values.map(x => x === selected));
    assert.ok(submenu.every(x => x.type === 'radio' && x.enabled !== false));
    submenu.forEach(x => x.click());
    assert.deepEqual(calls, values.map(value => ['set', { key: 'zoom', value }]));
  }
});

test('one preview menu respects framing and interaction choices without duplicating switches', () => {
  for (const wide of [true, false]) for (const wingMotion of [true, false]) {
    const { find, menu, calls } = fixture({ s: { wingMotion }, view: { wide, zoom: 2.25 } });
    assert(!menu.some(x=>x.label==='Live2D 互动'));
    const previews=find('更多', '动作预览').submenu;
    assert(!previews.some(x=>x.type==='checkbox'));
    const wings=previews.find(x=>x.label==='展开翅膀');
    assert.equal(!!wings, wide && wingMotion);
    if(wings){
      wings.click();
      assert.deepEqual(calls,[['preview','wings']]);
    }
  }
});

test('legacy power flags do not expose a separate idle control',()=>{
  const {find}=fixture({s:{adaptive:true,saver:true}});
  const labels=find('更多', '画质与帧率').submenu.map(item=>item.label);
  assert(!labels.some(label=>/空闲|节能|保持目标/.test(label)));
});

test('changing click volume does not unmute or change render mode',()=>{
  const {find,calls}=fixture({s:{soundOn:false,soundVolume:.4}});
  assert(!find('更多', '声音与点击').submenu.some(x=>x.type==='radio'));
  assert.equal(find('更多', '声音与点击','点击音效').checked,false);
  assert.equal(find('更多', '声音与点击','音量','40%').checked,true);
  find('更多', '声音与点击','音量','60%').click();
  assert.deepEqual(calls,[['set',{key:'soundVolume',value:.6}]]);
});

test('panel and tray only offer click sounds when the sound assets are available', () => {
  for (const clicksAvailable of [false, true]) for (const soundOn of [false, true]) {
    for (const fromPanel of [false, true]) {
      const { find, calls } = fixture({ fromPanel, clicksAvailable, s: { soundOn } });
      const sound = fromPanel ? find('偏好', '点击音效') : find('更多', '声音与点击', '点击音效');
      assert.equal(sound.enabled, clicksAvailable);
      assert.equal(sound.checked, clicksAvailable && soundOn);
      if (sound.enabled) {
        sound.click();
        assert.deepEqual(calls, [['set', { key: 'soundOn', value: !soundOn }]]);
      }
    }
  }
});

test('runtime availability controls sound, legacy position, wing options and tray visibility', () => {
  const { find, calls } = fixture({
    clicksAvailable: false, legacyAvailable: false, manualHide: true, isAstra: false, music: true,
  });
  const sound = find('更多', '声音与点击', '点击音效');
  assert.equal(sound.enabled, false);
  assert.equal(sound.checked, false);
  assert.equal(find('更多', '显示与位置', '沿用旧挂件位置和大小（只读）').enabled, false);
  assert.ok(!find('更多', '外观设置').submenu.some(x => x.label === '完整翼尖'));
  assert.equal(find('更多', '外观设置', '取景').submenu.length, 4);
  assert.ok(!find('更多', '动作预览').submenu.some(x => ['等待确认', '忙完伸懒腰', '悄悄打招呼', '展开翅膀'].includes(x.label)));
  find('更多', '声音与点击', '随播放音量律动（仅本次）').click();
  find('显示挂件').click();
  assert.deepEqual(calls, [['set', { key: 'music', value: false }], ['hide', undefined]]);
});

test('all actions and setting keys dispatch through command without Electron', () => {
  const { menu, calls } = fixture({ view: { wide: true, zoom: 2.25 / 1.28 } });
  function walk(items) {
    for (const item of items) {
      if (item.submenu) walk(item.submenu);
      else if (item.enabled !== false && item.type !== 'separator') item.click();
    }
  }
  walk(menu);
  assert.deepEqual(new Set(calls.map(([name]) => name)), new Set([
    'quota', 'refresh', 'quote', 'set', 'choose', 'legacy', 'corner', 'preview',
    'hooks', 'panel', 'about', 'hide', 'quit', 'defaults',
  ]));
  const values = name => calls.filter(([key]) => key === name).map(([, value]) => value);
  assert.deepEqual(values('choose'), [false, true]);
  assert.deepEqual(values('preview'), ['thinking', 'done', 'waiting', 'stretch', 'invite', 'sleep', 'idle', 'wings', 'stars', 'winkLeft', 'winkRight', 'rub']);
  const settings = values('set');
  assert.deepEqual(new Set(settings.map(v => v.key)), new Set([
    'mode', 'followHost', 'music', 'preferDiscrete', 'scale', 'bubbleScale', 'bubbleFit', 'frameLimit',
    'soundOn', 'soundVolume', 'autoQuoteEnabled', 'bubbleTapAdvance', 'autoQuoteIntervalSeconds', 'autoStart', 'zoom',
    'showTray','autoUpdate','typingGlance','companion','naps','followStrength','rhythm','expressionChance','expressionStrength',
    'peekPosition','peekHeight','peekSpeed','peekHold','peekIdle',
    'followMouse','glances','rub','touch','stars','wingMotion','signals','reactions','quotaLook',
    'expressionStyle','typingDelay','returnDelay','interactionGap','lens','trim',
  ]));
  const options = key => settings.filter(v => v.key === key).map(v => v.value);
  assert.deepEqual(options('autoQuoteIntervalSeconds'), [60, 300, 900]);
  assert.deepEqual(options('zoom'), [0, 1, 1.94, 2.25, 2.6]);
  assert.deepEqual(options('mode'), ['full', 'lite']);
  assert.deepEqual(options('followHost'), [true, false]);
  assert.deepEqual(options('bubbleTapAdvance'), [true]);
});

test('panel actions omit repeated settings and preserve the updater and tray switches',()=>{
  const {menu,find,calls}=fixture({fromPanel:true,s:{showTray:false,autoUpdate:true}});
  assert(menu.filter(item=>item.label).length<=8);
  assert(!menu.some(item=>item.label?.includes('设置')));
  find('偏好','自动更新稳定版').click();find('偏好','显示托盘图标').click();
  assert.deepEqual(calls,[['set',{key:'autoUpdate',value:false}],['set',{key:'showTray',value:true}]]);
});

test('tray groups Astra preferences once, with the same shortcuts in panel preferences',()=>{
  for(const fromPanel of [false,true]){
    const {find,calls}=fixture({fromPanel,s:{typingGlance:true,peekHold:3}});
    const path=fromPanel?['偏好']:['更多','个性化'];
    if(!fromPanel)assert(!find('更多').submenu.some(i=>['互动','自动探头'].includes(i.label)));
    find(...path,'互动','打字偷看').click();
    find(...path,'自动探头','停笔后返回','5 秒').click();
    find(...(fromPanel?[]:['更多']),'关于与署名').click();
    assert.deepEqual(calls,[['set',{key:'typingGlance',value:false}],['set',{key:'peekHold',value:5}],['about',undefined]]);
    const other=fixture({fromPanel,isAstra:false});
    assert(!other.find(...(fromPanel?['偏好']:['更多'])).submenu.some(i=>['互动','自动探头','个性化'].includes(i.label)));
  }
});

test('About reads the verified runtime of older launchers without displaying local paths',()=>{
  for(const slash of ['\\','/']){
    const entry=['private','.niang-updates','0.3.4-'+'a'.repeat(64),'src','main.mjs'].join(slash);
    const old={external:true,entry,trial:true,status:'v0.3.4 · 仅稳定版'};
    assert.equal(updateSummary(old,'0.3.2'),'当前 v0.3.4（试运行） · 仅稳定版');
    assert.equal(updateSummary({...old,trial:false,status:'已关闭'},'0.3.3'),'当前 v0.3.4 · 自动更新已关闭');
    assert.equal(updateSummary({...old,trial:false,status:'v0.3.5 已备好，下次启动生效'},'0.3.3'),
      '当前 v0.3.4 · v0.3.5 已备好，下次启动生效');
  }
  assert.equal(updateSummary({external:false,status:'v0.3.3 · 暂无新版'},'0.3.3'),'当前 v0.3.3 · 暂无新版');
  assert.equal(updateSummary({external:true,entry:'private',status:'离线启动'},'0.3.3'),'当前版本未知 · 离线启动');
  assert.equal(updateSummary(undefined,'0.3.4'),'当前 v0.3.4 · 验证模式');
});
