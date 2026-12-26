const sizes = [.6, .65, .8, .85, .9, 1, 1.2, 1.4, 1.6, 1.8, 2];
const intervals = [60, 300, 900];
const percent = value => Math.round(value * 100) + '%';
const divider = () => ({ type: 'separator' });
const group = (label, submenu) => ({ label, submenu });

export function updateSummary(updater, installed) {
  // An updated main.mjs can still be hosted by an older launcher. Its entry
  // identifies the verified runtime, while app.getVersion() names the base.
  const version = updater?.version ?? (updater?.external
    ? /[\\/]\.niang-updates[\\/](\d+\.\d+\.\d+)-[a-f0-9]{64}[\\/]src[\\/]main\.mjs$/.exec(updater.entry)?.[1]
    : installed);
  const current = version ? '当前 v' + version : '当前版本未知';
  const trial = updater?.trial ? '（试运行）' : '';
  let status = updater?.status ?? '验证模式';
  if (status === '已关闭') status = '自动更新已关闭';
  const prefix = 'v' + version + ' · ';
  if (status.startsWith(prefix)) status = status.slice(prefix.length);
  return current + trial + ' · ' + status;
}

// Build a snapshot on each popup. Only the host executes commands or changes settings.
export function widgetMenu({
  s, who, credit, manualHide, scene, view, isAstra, music, clicksAvailable,
  legacyAvailable, command, fromPanel=false,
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
  const clickSound = { ...toggle('点击音效', 'soundOn', !!(s.soundOn && clicksAvailable)), enabled: !!clicksAvailable };
  const showingQuota = !scene.collapsed && scene.mode === 'quota';

  const links=[
    toggle('随 Codex 启动','autoStart',s.autoStart!==false),
    toggle('自动更新稳定版','autoUpdate',s.autoUpdate!==false),
    toggle('显示托盘图标','showTray',s.showTray===true),
  ];
  const adjustable=(label,key,values,format=percent)=>group(label,presets(key,values,format,s[key]));
  const personality=isAstra?[
    group('互动',[
      toggle('打字偷看','typingGlance'),toggle('陪伴动作','companion'),toggle('打盹','naps'),
      adjustable('跟随幅度','followStrength',[0,.6,.8,1,1.1,1.2]),
      group('主动频率',choices('rhythm',[['自适应','auto'],['安静','quiet'],['日常','calm'],['活跃','lively']])),
      adjustable('表情频率','expressionChance',[0,25,55,80,100],v=>v+'%'),
      adjustable('表情幅度','expressionStrength',[0,50,100,125,150],v=>v+'%'),
    ]),
    group('自动探头',[
      adjustable('左右偏移','peekPosition',[-100,-50,0,50,100],v=>v===0?'居中':v+'%'),
      adjustable('露出高度','peekHeight',[55,75,100,120,140],v=>v+'%'),
      adjustable('过渡时间','peekSpeed',[250,450,650,950,1400],v=>v+' 毫秒'),
      adjustable('停笔后返回','peekHold',[1,2,3,5,8,12],v=>v+' 秒'),
      adjustable('闲置多久下沉','peekIdle',[5,15,30,60,120],v=>v+' 秒'),
    ])
  ]:[];
  const shortcuts = [
    action(showingQuota ? '收起额度' : '查看额度', 'quota'),
    action('换一句台词', 'quote'),
  ];
  const model = group('更换形象', [
    { label: who || '龙娘 · 实时挂件', toolTip: credit || '', enabled: false },
    action('导入角色文件…', 'choose', false),
    action('导入角色目录…', 'choose', true),
  ]);
  const quotes = group('自动语录', [
    toggle('开启自动语录', 'autoQuoteEnabled'),
    divider(),
    ...presets('autoQuoteIntervalSeconds', intervals,
      n => n % 60 ? n + ' 秒' : n / 60 + ' 分钟', s.autoQuoteIntervalSeconds ?? 60),
  ]);
  const previews = group('动作预览', [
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
    divider(),
    action('Codex 联动说明', 'hooks'),
  ]);
  const about = action('关于与署名', 'about');
  const session = [
    action(manualHide ? '显示挂件' : '隐藏并暂停', 'hide'),
    action('退出实时挂件', 'quit'),
  ];
  // The panel only needs its shortcuts. Avoid creating tray-only submenus on every popup.
  if (fromPanel) return [
    ...shortcuts, divider(),
    group('偏好', [...links, divider(), clickSound, quotes, ...personality]),
    previews, model, divider(),
    about, ...session,
  ];

  const zoom = choices('zoom', [
    ...(isAstra ? [['默认 · 完整双翼', 0]] : []),
    ['整个模型', 1], ['半身', 1.94], ['近景', 2.25], ['特写', 2.6],
  ], isAstra && view.wide ? 0 : view.base ?? s.zoom ?? view.zoom);
  return [
    action('设置与实时占用…', 'panel'),
    ...shortcuts,
    group('更多', [
      action('刷新额度', 'refresh'),
      group('画质与帧率', [
        ...choices('mode', [['完整版（默认）', 'full'], ['轻量版', 'lite']], s.mode ?? 'full'),
        divider(),
        ...choices('frameLimit', [['60 FPS', 60], ['50 FPS', 50]], s.frameLimit ?? 60),
        divider(),
        toggle('优先独显（重启挂件生效）', 'preferDiscrete', s.preferDiscrete !== false),
      ]),
      divider(),
      model,
      group('外观设置', [
        sizeMenu('人物大小', 'scale', .8),
        sizeMenu('气泡大小', 'bubbleScale', .6),
        group('气泡缩放方式', choices('bubbleFit', [
          ['推荐比例 · 随人物缩放（80% → 60%）', 'balanced'],
          ['同比例 · 1:1', 'equal'],
          ['独立调整', 'manual'],
        ], s.bubbleFit ?? 'balanced')),
        action('恢复推荐比例', 'defaults'),
        divider(),
        group('取景', zoom),
      ]),
      group('声音与点击', [
        clickSound,
        divider(),
        group('音量', presets('soundVolume', Array.from({length:11},(_,i)=>i/10),percent,s.soundVolume??.9)),
        toggle('点角色也切换内容', 'bubbleTapAdvance'),
        toggle('随播放音量律动（仅本次）', 'music', music),
      ]),
      quotes,
      group('显示与位置', [
        ...links,
        ...choices('followHost', [['跟随 Codex 窗口', true], ['整个桌面自由拖动', false]]),
        divider(),
        { ...action('沿用旧挂件位置和大小（只读）', 'legacy'), enabled: legacyAvailable },
        action('移到桌面右下角', 'corner'),
      ]),
      ...(isAstra?[group('个性化',[
        ...personality,
        group('动作开关',[
          toggle('跟随鼠标','followMouse'),toggle('闲时张望','glances'),toggle('摸头','rub'),
          toggle('点击表情','touch'),toggle('星星眼','stars'),toggle('展翅','wingMotion'),
          toggle('任务联动','signals'),toggle('语录表情','reactions'),toggle('看额度','quotaLook')
        ]),
        group('表情风格',choices('expressionStyle',[['自然','natural'],['俏皮','playful'],['安静','calm']])),
        group('自定义节奏',[
          adjustable('打字后偷看','typingDelay',[1.5,2,3,4,5,6],v=>v+' 秒'),
          adjustable('停笔后回看','returnDelay',[.7,1,1.5,2,3],v=>v+' 秒'),
          adjustable('主动间隔','interactionGap',[10,20,45,60,90,120],v=>v+' 秒'),
        ]),
        {...adjustable('镜头远近','lens',[.75,1,1.15,1.3]),enabled:s.zoom!==1},
        {...adjustable('底部裁切','trim',[0,3,6,15,30,46,50],v=>v+'%'),enabled:s.zoom!==1},
      ])]:[]),
      previews,
      divider(),
      about,
    ]),
    divider(),
    ...session,
  ];
}
