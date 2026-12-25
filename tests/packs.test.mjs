import { test } from 'node:test';
import assert from 'node:assert/strict';
import { link, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { inspectSource, loadPack } from '../src/packs.mjs';

// Standalone 1x1 image fixtures. No character assets or live installation needed.
const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const webp = Buffer.from('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==', 'base64');

function rig(src = 'parts/a.png') {
  return {
    schema: 2, modelName: '示例', canvasWidth: 32, canvasHeight: 64,
    headPivot: [16, 16], eyeLCenter: [12, 12], eyeRCenter: [20, 12], mouthCenter: [16, 18],
    parts: [{ id: 'head', group: 'body', pivot: [16, 16], zIndex: 0, meshCols: 2,
      meshRows: 2, bounds: { x: 0, y: 0, w: 32, h: 32 }, src }],
  };
}

async function fixture(t) {
  const home = await mkdtemp(path.join(tmpdir(), 'pack-test-'));
  const folder = path.join(home, '本地 模型');
  await mkdir(folder);
  t.after(async () => {
    assert.equal(path.dirname(home), path.resolve(tmpdir()));
    assert.match(path.basename(home), /^pack-test-[a-zA-Z0-9]+$/);
    await rm(home, { recursive: true, force: true });
  });
  const file = name => path.join(folder, name);
  async function put(name, content) {
    await mkdir(path.dirname(file(name)), { recursive: true });
    await writeFile(file(name), Buffer.isBuffer(content) || typeof content === 'string'
      ? content : JSON.stringify(content));
  }
  return { file, folder, put };
}

test('folder, pack.json and rig.json yield the same role, shared images and local render options', async t => {
  const { file, folder, put } = await fixture(t);
  const doc = rig();
  doc.parts.push({ ...doc.parts[0], id: 'eye' });
  await put('rig.json', '\uFEFF' + JSON.stringify(doc));
  await put('pack.json', { id: 'demo', i18n: { 'zh-CN': { name: '测试角色' } },
    author: 'Example', license: 'demo', render: { lashBend: true }, assetBase: '.',
    rig: './rig.json', script: 'ignored.js', html: 'ignored.html' });
  await put('parts/a.png', pixel);
  for (const source of [folder, file('pack.json'), file('rig.json')]) {
    const [choice] = await inspectSource(source);
    assert.equal(choice.name, '测试角色');
    assert.ok(path.isAbsolute(choice.path));
    const pack = await loadPack(choice.path);
    assert.equal(pack.credit, 'Example · demo');
    assert.equal(pack.render.lashBend, true);
    assert.equal(pack.name, choice.name);
    assert.deepEqual(pack.rig, doc);
    assert.deepEqual(Object.keys(pack.assets), ['parts/a.png']);
    assert.deepEqual(pack.assets['parts/a.png'], Uint8Array.from(pixel));
    assert.equal(pack.assets['parts/a.png'].buffer.byteLength, pixel.length);
    assert.ok(!('script' in pack) && !('html' in pack) && !('path' in pack));
  }
});

test('literal # and % work in local profile folders but not in model references', async t => {
  const { file, put } = await fixture(t);
  await put('角色 #100%/rig.json', rig());
  await put('角色 #100%/parts/a.png', pixel);
  assert.equal((await loadPack(file('角色 #100%'))).name, '示例');
  await put('角色 #100%/rig.json', rig('parts/a#1.png'));
  await assert.rejects(loadPack(file('角色 #100%')), /本地模型/);
});

test('standalone rig and static WebP work, including non-ASCII names', async t => {
  const { folder, put } = await fixture(t);
  await put('rig.json', rig('素材/身体.webp'));
  await put('素材/身体.webp', webp);
  const pack = await loadPack(folder);
  assert.equal(pack.name, '示例');
  assert.deepEqual(pack.render, {});
  assert.deepEqual(pack.assets['素材/身体.webp'], Uint8Array.from(webp));
});

test('catalogue offers individual choices and only loads selected textures', async t => {
  const { file, folder, put } = await fixture(t);
  await put('langcore.json', { schema: 1, characters: [
    { id: 'a', pack: './characters/a/pack.json' },
    { id: 'b', pack: 'characters/b/pack.json' },
  ] });
  for (const id of ['a', 'b']) {
    await put('characters/' + id + '/pack.json', { name: id, rig: 'model/rig.json', assetBase: 'images' });
    await put('characters/' + id + '/model/rig.json', rig());
  }
  await put('characters/b/images/parts/a.png', pixel);
  const choices = await inspectSource(folder);
  assert.deepEqual(choices, await inspectSource(file('langcore.json')));
  assert.deepEqual(choices.map(x => x.name), ['a', 'b']);
  await assert.rejects(loadPack(folder), /多个角色/);
  assert.equal((await loadPack(choices[1].path)).name, 'b');
  await assert.rejects(loadPack(choices[0].path), err =>
    err.message.includes('贴图') && !err.message.includes(folder));
});

test('rejects outside references, URLs, devices, and markup even in nested manifests', async t => {
  const { folder, put } = await fixture(t);
  for (const src of ['../outside.png', '..\\outside.png', 'https://example.invalid/a.png',
    'file:///outside.png', 'data:image/png;base64,AA==', 'a.svg', 'a.html', 'x.js',
    'C:\\outside.png', '\\\\server\\share\\file.png', 'a.txt:b.png', '/a.png', 'NUL.png',
    'a%2fb.png', 'foo./a.png', 'foo../.. /a.png', 'x.asar/a.png']) {
    await put('rig.json', rig(src));
    await assert.rejects(loadPack(folder), /本地模型|静态 PNG/);
  }
  await put('pack.json', { rig: '../other.json' });
  await assert.rejects(loadPack(folder), /本地模型/);
  await put('pack.json', { assetBase: '../textures' });
  await assert.rejects(loadPack(folder), /本地模型/);
  await put('langcore.json', { characters: [{ pack: 'https://example.invalid/pack.json' }] });
  await assert.rejects(inspectSource(folder), /本地模型/);
});

test('rejects links and rechecks files between picker and load', async t => {
  const { file, folder, put } = await fixture(t);
  await put('rig.json', rig());
  const [{ path: selected }] = await inspectSource(folder);
  await put('../outside/a.png', pixel);
  await symlink(file('../outside'), file('parts'), process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(loadPack(selected), /链接/);
  await put('rig.json', rig('hard.png'));
  await link(file('../outside/a.png'), file('hard.png'));
  await assert.rejects(loadPack(folder), /链接/);
});

test('rejects corrupt data, reserved JSON keys and oversized layouts or images', async t => {
  const { folder, put } = await fixture(t);
  await put('rig.json', 'not-json');
  await assert.rejects(loadPack(folder), /JSON/);
  await put('rig.json', '{"__proto__":{"polluted":true}}');
  await assert.rejects(loadPack(folder), /属性名/);
  assert.equal({}.polluted, undefined);
  await put('rig.json', { ...rig(), canvasWidth: 100000 });
  await assert.rejects(loadPack(folder), /画布/);
  const doc = rig();
  doc.parts[0].meshCols = 65535;
  await put('rig.json', doc);
  await assert.rejects(loadPack(folder), /过大/);
  await put('rig.json', rig());
  await put('parts/a.png', '<script>not an image</script>');
  await assert.rejects(loadPack(folder), /贴图格式/);
  const huge = Buffer.from(pixel);
  huge.writeUInt32BE(100000, 16);
  await put('parts/a.png', huge);
  await assert.rejects(loadPack(folder), /过大/);
  huge.writeUInt32BE(8192, 16);
  huge.writeUInt32BE(8192, 20);
  await put('parts/a.png', huge);
  const shared = rig();
  shared.parts.push({ ...shared.parts[0], id: 'another' });
  await put('rig.json', shared);
  await assert.rejects(loadPack(folder), /过大/);
});

test('explains Cubism compatibility for files, folders and renamed manifests', async t => {
  const { file, folder, put } = await fixture(t);
  await put('example.model3.json', { FileReferences: { Moc: 'example.moc3' } });
  await assert.rejects(loadPack(file('example.model3.json')), /Cubism.*LangCore/);
  await assert.rejects(inspectSource(folder), /Cubism/);
  await put('rig.json', { FileReferences: { Moc: 'example.moc3' } });
  await assert.rejects(loadPack(folder), /Cubism.*LangCore/);
});
