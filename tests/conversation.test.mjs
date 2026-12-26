import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createConversation, previewQuota } from '../src/conversation.mjs';
import { formatQuota } from '../lib/src/core/quota.mjs';

test('size preview has no account numbers or network dependency',()=>{
  const card=previewQuota();
  assert.equal(card.mode,'quota');assert.equal(card.header,'大小预览');
  assert.equal(card.rows.length,2);assert(card.rows.every(r=>r.leftText==='—'&&r.visible));
});

const start = 1_800_000_000_000;
function quota(used = 20, observedAt = start, reset = 3600) {
  return { ok: true, queryOk: true, observedAt, windows: [
    { minutes: 300, used, remaining: 100 - used, resetsAt: observedAt / 1000 + reset },
  ] };
}

test('the quota timestamp stays local and zero-padded, including midnight',()=>{
  for(const hour of [0,1,12,23]){
    const t=new Date(2026,0,10,hour,4,8).getTime();
    const card=formatQuota(quota(25,t),'countdown',t);
    assert(card.tooltip.includes(String(hour).padStart(2,'0')+':04:08'));
  }
});

function fixture(options = {}) {
  const cards = [];
  let time = start;
  let calls = 0;
  const app = createConversation({
    publish: card => cards.push(card), now: () => time, quote: () => '一条语录',
    readQuota: () => quota(++calls, time), ...options,
  });
  return { ...app, cards, current: () => cards.at(-1), advance: ms => { time += ms; } };
}

test('default character clicks extend quota, bubble clicks show a quote then hide', () => {
  const { scene, current, advance } = fixture();
  scene.characterClick();
  assert.equal(current().header, '正在读取');
  const revision = scene.revision;
  advance(1000);
  scene.characterClick();
  assert.equal(current().mode, 'quota');
  assert.equal(scene.revision, revision);
  assert.equal(scene.deadline, start + 6000);
  scene.bubbleClick();
  assert.deepEqual(current(), { mode: 'quote', text: '一条语录' });
  scene.bubbleClick();
  assert.equal(current(), null);
  scene.show('completion', { text: '完成' });
  assert.deepEqual(current(), { mode: 'completion', text: '完成' });
  scene.characterClick();
  assert.equal(current().mode, 'quota');
});

test('opt-in character quote repeat and tap advance still use the upstream scene', () => {
  for (const key of ['characterQuoteRepeat', 'bubbleTapAdvance']) {
    const { scene, current } = fixture({ settings: { [key]: true } });
    scene.characterClick();
    scene.characterClick();
    assert.equal(current().mode, 'quote');
    scene.characterClick();
    assert.equal(current()?.mode, key === 'characterQuoteRepeat' ? 'quote' : undefined);
  }
});

test('cache lasts 30 seconds, force refresh bypasses it but keeps previous values', async () => {
  const { scene, refresh, current, advance } = fixture();
  scene.characterClick();
  await refresh();
  assert.equal(current().rows[0].leftText, '99%');
  advance(29_999);
  await refresh();
  assert.equal(current().rows[0].leftText, '99%');
  advance(1);
  await refresh();
  assert.equal(current().rows[0].leftText, '98%');
  const job = refresh(true);
  assert.equal(refresh(true), job);
  assert.equal(current().rows[0].leftText, '98%');
  assert.match(current().status, /正在刷新/);
  await job;
  assert.equal(current().rows[0].leftText, '97%');
});

test('an expired cache is marked historical in every publication, even before refresh starts', async () => {
  const wait = Promise.withResolvers();
  let calls = 0;
  const {scene,refresh,current,advance,cards}=fixture({
    readQuota:()=>++calls===1 ? quota(95) : wait.promise,
  });
  scene.characterClick();
  await refresh();
  scene.hide();
  advance(29_999);
  scene.characterClick();
  await refresh();
  assert.equal(calls,1);
  assert.equal(current().header,'剩余额度');
  assert.equal(current().low,true);
  advance(1);
  scene.tick();
  assert.match(current().header,/上次 \d\d:\d\d:\d\d/);
  assert.equal(current().low,false);
  scene.hide();
  const first=cards.length;
  scene.characterClick();
  const job=refresh();
  scene.characterClick();
  assert.equal(refresh(),job);
  assert.equal(calls,2);
  for(const card of cards.slice(first)) {
    assert.equal(card.rows[0].leftText,'5%');
    assert.match(card.status,/上次 \d\d:\d\d:\d\d/);
    assert.doesNotMatch(JSON.stringify(card),/实时|读取失败|不完整/);
    assert.equal(card.low,false);
  }
  wait.resolve(quota(23,start+30_000));
  await job;
  assert.equal(current().header,'剩余额度');
  assert.equal(current().rows[0].leftText,'77%');
  assert.match(current().status,/实时/);
});

test('a normal reset clears personal amounts and unlisted windows from every quota label', async () => {
  const at=start/1000+3.5;
  const result=quota(21);
  result.windows.unshift({kind:'individual',minutes:null,used:94,remaining:6,resetsAt:at,
    total:1250,amountUsed:1175,amountRemaining:75});
  result.windows.push({minutes:10080,used:93,remaining:7,resetsAt:at});
  const {scene,advance,refresh,current}=fixture({readQuota:()=>result});
  scene.characterClick();
  await refresh();
  assert.match(current().tooltip,/额度上限 1250/);
  assert.match(current().tooltip,/93%/);
  advance(2_000);
  scene.tick();
  advance(1_500);
  scene.tick();
  assert.equal(current().rows[0].leftText,'—');
  assert.equal(current().rows[0].bar,0);
  assert.match(current().rows[0].resetText,/重置已到/);
  assert.equal(current().rows[1].leftText,'79%');
  assert.match(current().tooltip,/21%/);
  assert.doesNotMatch(JSON.stringify(current()),/94%|93%|1250|1175|剩余 75|实时/);
  assert.equal(current().low,false);
});

test('failed or incomplete refresh keeps the last observation, warns, and retries immediately', async () => {
  const results = [quota(22), { ok: false, error: '读取失败' },
    { ...quota(1), queryOk: false, error: '额度窗口数据不完整' }, quota(33)];
  const { scene, refresh, current, advance } = fixture({ readQuota: () => results.shift() });
  scene.characterClick();
  await refresh();
  const at = current().status.split(' ')[0];
  advance(5000);
  for (const failure of ['读取失败', '额度窗口数据不完整']) {
    await refresh(failure === '读取失败');
    assert.match(current().header, /上次/);
    assert.ok(current().status.includes(at));
    assert.ok(current().tooltip.includes(failure));
    assert.doesNotMatch(current().tooltip, /实时/);
    assert.equal(current().rows[0].leftText, '78%');
  }
  await refresh();
  assert.equal(current().header, '剩余额度');
  assert.equal(current().rows[0].leftText, '67%');
});

test('a thrown read cannot expose exception details or block later reads', async () => {
  let first = true;
  const { scene, refresh, current } = fixture({ readQuota: () => {
    if (first) { first = false; throw new Error('private debug text'); }
    return quota();
  } });
  scene.characterClick();
  await refresh();
  assert.equal(current().header, '暂无法读取');
  assert.doesNotMatch(JSON.stringify(current()), /private debug text/);
  await refresh();
  assert.equal(current().rows[0].leftText, '80%');
});

test('a slow first query and a timed-out refresh each leave five seconds to read the result', async () => {
  const first = Promise.withResolvers(), retry = Promise.withResolvers();
  let calls = 0;
  const { scene, advance, current, refresh } = fixture({
    readQuota: () => (++calls === 1 ? first : retry).promise,
  });
  scene.characterClick();
  const reading = refresh();
  advance(6_000);
  scene.tick();
  assert.equal(current().header, '正在读取');
  first.resolve(quota(10, start + 6_000));
  await reading;
  advance(4_999);
  scene.tick();
  assert.equal(current().rows[0].leftText, '90%');
  scene.refreshInside();
  const refreshing = refresh(true);
  advance(20_000);
  scene.tick();
  assert.equal(current().header, '正在刷新');
  retry.resolve({ok: false, errorCode: 'TIMEOUT', error: 'private details'});
  await refreshing;
  assert.match(current().note, /查询超时/);
  assert.doesNotMatch(JSON.stringify(current()), /private/);
  assert.equal(calls, 2);
  advance(4_999);
  scene.tick();
  assert.equal(current().rows[0].leftText, '90%');
  advance(1);
  scene.tick();
  assert.equal(current(), null);
});

test('reopening joins the single outstanding read without pinning a quote or completion', async () => {
  for (const mode of ['quote', 'completion', 'hidden']) {
    let calls = 0;
    const wait = Promise.withResolvers();
    const { scene, advance, refresh, current } = fixture({
      readQuota: () => { calls++; return wait.promise; },
    });
    scene.characterClick();
    const job = refresh();
    if (mode === 'hidden') scene.hide();
    else scene.show(mode);
    advance(6_000);
    scene.tick();
    assert.equal(current(), null);
    scene.characterClick();
    assert.equal(refresh(), job);
    advance(3_000);
    scene.characterClick();
    assert.equal(refresh(true), job);
    advance(6_000);
    scene.tick();
    assert.equal(current().header, '正在读取');
    wait.resolve(quota(22, start + 15_000));
    await job;
    assert.equal(calls, 1);
    advance(4_999);
    scene.tick();
    assert.equal(current().rows[0].leftText, '78%');
    advance(1);
    scene.tick();
    assert.equal(current(), null);
  }
});

test('a reset invalidates a visible row after fixed time, even during a stalled refresh', async () => {
  for (const stall of [false, true]) {
    const wait = Promise.withResolvers();
    const results = [quota(95, start, 4), wait.promise];
    const { scene, advance, refresh, current } = fixture({readQuota: () => results.shift()});
    scene.characterClick();
    await refresh();
    const job = stall ? refresh(true) : null;
    advance(2_000);
    scene.tick();
    assert.equal(current().rows[0].leftText, '5%');
    advance(2_000);
    scene.tick();
    assert.ok(current().rows.every(row => row.leftText === '—'));
    assert.equal(current().low, false);
    if (stall) {
      wait.resolve({ok: false, errorCode: 'TIMEOUT'});
      await job;
      assert.equal(current().rows.length, 0);
      assert.match(current().note, /查询超时/);
    }
  }
});

test('history expires in a visible bubble and cannot survive a missing subscription or desktop app', async () => {
  for (const code of ['TIMEOUT', 'NO_WINDOWS', 'NOT_INSTALLED', 'INVALID_LIMITS']) {
    const results = [quota(35), {ok: false, errorCode: code}];
    const { scene, advance, refresh, current } = fixture({readQuota: () => results.shift()});
    scene.characterClick();
    await refresh();
    advance(179_000);
    scene.tick();
    scene.characterClick();
    await refresh();
    if (code === 'TIMEOUT') {
      assert.match(current().header, /上次 \d\d:\d\d:\d\d/);
      assert.equal(current().rows[0].leftText, '65%');
      advance(1_000);
      scene.tick();
    }
    assert.equal(current().rows.length, 0);
    assert.doesNotMatch(JSON.stringify(current()), /65%|重置/);
  }
});

test('a historical card removes only the window that reset, including its accessible description', async () => {
  const both = quota(95, start, 3);
  both.windows.push({minutes: 10080, used: 22, remaining: 78, resetsAt: start / 1000 + 86400});
  const results = [both, {ok: false, errorCode: 'TIMEOUT'}];
  const { scene, advance, refresh, current } = fixture({readQuota: () => results.shift()});
  scene.characterClick();
  await refresh();
  await refresh(true);
  assert.equal(current().rows.length, 2);
  advance(3_000);
  scene.tick();
  assert.deepEqual(current().rows.map(r => r.leftText), ['78%']);
  assert.doesNotMatch(current().tooltip, /95%|5 小时/);
  assert.match(current().header, /上次/);
  assert.match(current().note, /查询超时/);
});

test('a partial first read does not invent a missing row, expose service details or suppress a retry', async () => {
  const results = [
    {...quota(95), queryOk: false, errorCode: 'INVALID_WINDOWS', error: 'private diagnostic'},
    quota(20),
  ];
  const { scene, refresh, current } = fixture({readQuota: () => results.shift()});
  scene.characterClick();
  await refresh();
  assert.match(current().header, /不完整/);
  assert.deepEqual(current().rows.map(r => r.leftText), ['5%']);
  assert.doesNotMatch(JSON.stringify(current()), /private|每周|实时/);
  assert.equal(current().low, false);
  await refresh();
  assert.equal(current().header, '剩余额度');
  assert.equal(current().rows[0].leftText, '80%');
});

test('late quota results do not replace a quote, completion or dismissed bubble', async () => {
  for (const mode of ['quote', 'completion', 'hidden']) {
    let finish;
    const { scene, refresh, cards, current } = fixture({
      readQuota: () => new Promise(resolve => { finish = resolve; }),
    });
    scene.characterClick();
    const job = refresh();
    if (mode === 'hidden') scene.hide();
    else scene.show(mode);
    const count = cards.length;
    finish(quota());
    await job;
    assert.equal(cards.length, count);
    assert.equal(current()?.mode ?? 'hidden', mode);
    scene.characterClick();
    assert.equal(current().rows[0].leftText, '80%');
  }
});

test('low quota, reset countdown, fixed time and expiry use the upstream formatter', async () => {
  let calls = 0;
  const { scene, current, refresh, advance, showCard } = fixture({
    readQuota: () => ++calls === 1 ? quota(95, start, 4) : quota(80, start + 4000),
  });
  scene.characterClick();
  await refresh();
  const low = current().rows[0];
  assert.equal(low.valueColor, '#B74839');
  assert.equal(low.barColor, '#D77659');
  assert.equal(low.bar, 5);
  assert.match(low.resetText, /分钟后/);
  advance(2000);
  scene.tick();
  assert.match(current().rows[0].resetText, /\d\d:\d\d 重置/);
  advance(2000);
  showCard();
  assert.equal(current().rows[0].leftText, '—');
  await refresh();
  assert.equal(current().rows[0].valueColor, '#A06C1C');
  advance(5000);
  scene.tick();
  assert.equal(current(), null);
});

test('demo labels every tooltip and manual refresh never reads live quota', async () => {
  let calls = 0;
  const { scene, refresh, current } = fixture({
    bench: true, sampleStatus: quota(), readQuota: () => { calls++; },
  });
  scene.characterClick();
  await refresh(true);
  scene.refreshInside();
  assert.equal(calls, 0);
  assert.equal(current().header, '演示额度');
  for (const text of [current().status, current().tooltip, current().headerTooltip,
    current().rows[0].tooltip]) {
    assert.match(text, /模拟/);
    assert.doesNotMatch(text, /实时/);
  }
});
