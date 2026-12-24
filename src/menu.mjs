const sizes = [.6, .65, .8, .85, .9, 1, 1.2, 1.4, 1.6, 1.8, 2];
const intervals = [60, 300, 900];
const percent = value => Math.round(value * 100) + '%';
const divider = () => ({ type: 'separator' });
const group = (label, submenu) => ({ label, submenu });

// Build a snapshot on each popup. Only the host executes commands or changes settings.
export function widgetMenu({
  s, who, credit, manualHide, scene, view, isAstra, music, clicksAvailable,
  legacyAvailable, command,
}) {
  const action = (label, ...args) => ({ label, click: () => command(...args) });
  const toggle = (label, key, checked = s[key]) => ({
    ...action(label, 'set', { key, value: !checked }), type: 'checkbox', checked: !!checked,
  });
  const choices = (key, entries, current = s[key]) => entries.map(([label, value]) => ({
    ...action(label, 'set', { key, value }), type: 'radio', checked: value === current,
  }));
  // A native radio group otherwise selects its first entry for an imported custom value.
  const presets = (key, values, format, current) => {
    const items = choices(key, values.map(v => [format(v), v]), current);
    if (!values.includes(current)) {
      items.unshift({ label: format(current) + ' · 当前', type: 'radio', checked: true, enabled: false });
    }
    return items;
  };
  const sizeMenu = (label, key, recommended) => group(label, presets(key, sizes,
    n => percent(n) + (n === recommended ? ' · 默认' : ''), s[key] ?? recommended));
  const preview = (label, value) => action(label, 'preview', value);
  const showingQuota = !scene.collapsed && scene.mode === 'quota';
  const zoom = choices('zoom', [
    ...(isAstra ? [['默认 · 完整双翼', 0]] : []),
    ['整个模型', 1], ['半身', 1.94], ['近景', 2.25], ['特写', 2.6],
  ], isAstra && view.wide ? 0 : view.base ?? s.zoom ?? view.zoom);

  return [
    action(showingQuota ? '收起额度' : '查看额度', 'quota'),
    action('刷新额度', 'refresh'),
    action('换一句台词', 'quote'),
    divider(),
    group('更换形象', [
      { label: who || '龙娘 · 实时挂件', toolTip: credit || '', enabled: false },
      action('导入角色文件…', 'choose', false),
      action('导入角色目录…', 'choose', true),
    ]),
    group('外观设置', [
      sizeMenu('人物大小', 'scale', .85),
      sizeMenu('气泡大小', 'bubbleScale', .65),
      group('气泡缩放方式', choices('bubbleFit', [
        ['推荐比例 · 随人物缩放（85% → 65%）', 'balanced'],
        ['同比例 · 1:1', 'equal'],
        ['独立调整', 'manual'],
      ], s.bubbleFit ?? 'balanced')),
      action('恢复推荐比例', 'defaults'),
      divider(),
      group('取景', zoom),
      group('画质与帧率', [
        ...choices('mode', [['轻量 · 压缩大贴图', 'lite'], ['完整 · 原始贴图', 'full']]),
        divider(),
        ...choices('frameLimit', [['50 帧/秒', 50], ['60 帧/秒', 60]], s.frameLimit ?? 60),
        divider(),
        { ...toggle('自适应帧率 · 空闲 30 → 20 帧', 'adaptive', s.adaptive !== false), enabled: !s.saver },
        toggle('深度节能 · 优先降至 4 或 8 帧', 'saver'),
        toggle('优先独显（重启挂件生效）','preferDiscrete',s.preferDiscrete!==false),
      ]),
    ]),
    group('声音与点击', [
      { ...toggle('点击音效', 'soundOn', s.soundOn && clicksAvailable), enabled: clicksAvailable },
      divider(),
      group('音量', presets('soundVolume', Array.from({length:11},(_,i)=>i/10),percent,s.soundVolume??.9)),
      toggle('点角色也切换内容', 'bubbleTapAdvance'),
      toggle('随播放音量律动（仅本次）', 'music', music),
    ]),
    group('自动语录', [
      toggle('开启自动语录', 'autoQuoteEnabled'),
      divider(),
      ...presets('autoQuoteIntervalSeconds', intervals,
        n => n % 60 ? n + ' 秒' : n / 60 + ' 分钟', s.autoQuoteIntervalSeconds ?? 60),
    ]),
    group('显示与位置', [
      toggle('随 Codex 启动', 'autoStart', s.autoStart !== false),
      ...choices('followHost', [['跟随 Codex 窗口', true], ['整个桌面自由拖动', false]]),
      divider(),
      { ...action('沿用旧挂件位置和大小（只读）', 'legacy'), enabled: legacyAvailable },
      action('移到桌面右下角', 'corner'),
    ]),
    group('Live2D 互动', [
      toggle('跟随桌面鼠标', 'followMouse'),
      ...(isAstra?[group('跟随幅度', presets('followStrength', [0,.5,.8,1,1.2],
        v=>v===0?'0% · 只动眼睛':percent(v)+(v===1?' · 默认':''),s.followStrength??1))]:[]),
      ...(isAstra ? [
        toggle('陪伴动作', 'companion', s.companion !== false),
        { ...toggle('翅膀动作', 'wingMotion', s.wingMotion !== false), enabled: !!view.wide && view.wingRoom !== false },
        toggle('看向额度', 'quotaLook', s.quotaLook !== false),
        toggle('空闲打盹 · 2–5 分钟', 'naps'),
      ] : []),
      group('动作预览', [
        preview('低头思考', 'thinking'), preview('抬头微笑', 'done'),
        ...(isAstra ? [
          preview('等待确认', 'waiting'), preview('忙完伸懒腰', 'stretch'),
          preview('悄悄打招呼', 'invite'), preview('闭眼打盹', 'sleep'),
        ] : []),
        preview('恢复跟随', 'idle'),
        divider(),
        ...(isAstra && view.wide && view.wingRoom !== false && s.wingMotion !== false ? [preview('展开翅膀', 'wings')] : []),
        preview('星星眼', 'stars'), preview('眨左眼', 'winkLeft'),
        preview('眨右眼', 'winkRight'), preview('摸摸头', 'rub'),
      ]),
      action('Codex 联动说明', 'hooks'),
    ]),
    divider(),
    action('设置与实时占用…', 'panel'),
    action('关于与署名', 'about'),
    action(manualHide ? '显示挂件' : '隐藏并暂停', 'hide'),
    action('退出实时挂件', 'quit'),
  ];
}
