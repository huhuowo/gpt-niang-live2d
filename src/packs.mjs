import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import path from 'node:path';

const MiB = 1024 ** 2;
const CUBISM = '这是 Live2D Cubism 格式，当前播放器仅支持 LangCore。请选择含 pack.json 或 rig.json 的角色文件夹。';
const BAD_PATH = '只能读取选中目录内的本地模型文件，不能使用远程地址、越界路径或链接。';
const BAD_IMAGE = '贴图格式错误，请使用有效的静态 PNG 或 WebP。';
const TOO_LARGE = '模型数据过大，请减少部件、网格或贴图分辨率。';
const isDict = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const dangerous = key => ['__proto__', 'constructor', 'prototype'].includes(key);
class ImportError extends Error {}
function check(pass, message) {
  if (!pass) throw new ImportError(message);
}

// Never expose absolute paths from OS exceptions to renderer messages or logs.
async function guarded(action) {
  try {
    return await action();
  } catch (error) {
    if (error instanceof ImportError) throw error;
    throw new ImportError(error.code === 'ENOENT'
      ? '找不到角色文件或贴图，请保留原目录结构并将模型完整解压。'
      : '无法读取本地模型。请检查文件夹权限和文件完整性。');
  }
}

function component(s) {
  check(s && !/[<>:"|?*\x00-\x1f]|[. ]$/u.test(s)
    && !/^(con|aux|nul|prn|com[1-9¹²³]|lpt[1-9¹²³])(?:[. ]|$)/i.test(s)
    && !/\.asar$/i.test(s), BAD_PATH);
}

// Resolve manifest references without passing them through a URL parser.
function child(base, ref) {
  check(typeof ref === 'string' && ref.length > 0 && ref.length <= 1024 && !/[#%]/.test(ref), BAD_PATH);
  const parts = ref.split(/[\\/]/).filter(s => s !== '.');
  check(parts.length <= 24, BAD_PATH);
  parts.forEach(component);
  return path.join(base, ...parts);
}

// Reject links in every component, including the selection itself. Verify
// regular-file identity again on the open handle before allocating any data.
async function localStat(file) {
  const root = path.parse(file).root;
  let current = root, stat;
  for (const name of file.slice(root.length).split(path.sep)) {
    component(name);
    current = path.join(current, name);
    stat = await lstat(current);
    check(!stat.isSymbolicLink(), BAD_PATH);
  }
  check(!path.relative(file, await realpath(file)), BAD_PATH);
  return stat;
}

async function read(file, limit) {
  const before = await localStat(file);
  check(before.isFile() && before.nlink === 1, BAD_PATH);
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
  try {
    const s = await handle.stat();
    check(s.isFile() && s.nlink === 1 && s.dev === before.dev && s.ino === before.ino, BAD_PATH);
    check(s.size > 0 && s.size <= limit, TOO_LARGE);
    const data = Buffer.alloc(s.size);
    let offset = 0;
    while (offset < data.length) {
      const { bytesRead } = await handle.read(data, offset, data.length - offset, offset);
      check(bytesRead > 0, '读取时文件已改变，请重试。');
      offset += bytesRead;
    }
    return data;
  } finally {
    await handle.close();
  }
}

async function json(file, limit = 512 * 1024) {
  check(/\.json$/i.test(file), '请打开 LangCore 的 JSON 配置文件。');
  const bytes = await read(file, limit);
  let data;
  try {
    data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new ImportError('模型 JSON 解析失败，请检查文件是否完整、编码是否为 UTF-8。');
  }
  check(isDict(data), '模型 JSON 须为对象。');
  check(!data.FileReferences?.Moc && !data.model?.endsWith?.('.moc'), CUBISM);
  // Data only. Reject keys which could become special when the renderer copies objects.
  function validate(value, depth) {
    check(depth <= 40, TOO_LARGE);
    if (value && typeof value === 'object') {
      for (const key of Object.keys(value)) {
        check(!dangerous(key), '配置包含不受支持的属性名。');
        validate(value[key], depth + 1);
      }
    } else if (typeof value === 'number') {
      check(Number.isFinite(value), '模型中存在无效数值。');
    }
  }
  validate(data, 0);
  return data;
}

async function optionalStat(file) {
  try { return await localStat(file); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

async function entry(source) {
  check(typeof source === 'string' && source.trim() && !/^(?:[\\/]{2}|[a-z]+:)/i.test(source.replace(/^[a-z]:[\\/]/i, '')), BAD_PATH);
  const absolute = path.resolve(source);
  check(!/^[\\/]{2}/.test(absolute), BAD_PATH);
  const s = await localStat(absolute);
  if (s.isDirectory()) {
    for (const file of ['langcore.json', 'pack.json', 'rig.json']) {
      const selected = path.join(absolute, file);
      if (await optionalStat(selected)) return selected;
    }
    throw new ImportError('未找到 langcore.json、pack.json 或 rig.json。Cubism 模型不能直接导入。');
  }
  check(!/\.(?:model3?\.json|moc3?)$/i.test(absolute), CUBISM);
  check(s.isFile() && /^(?:langcore|pack|rig)\.json$/i.test(path.basename(absolute)),
    '请选择角色目录、pack.json、rig.json 或包含多个角色的 langcore.json。');
  return absolute;
}

function label(...values) {
  for (let value of values) {
    if (isDict(value)) value = value['zh-CN'] || value.en;
    if (typeof value !== 'string') continue;
    const clean = value.replace(/[<>\x00-\x1f\u202a-\u202e\u2066-\u2069]/g, ' ').trim();
    if (clean) return clean.slice(0, 150);
  }
  return '';
}

function nameOf(pack, rig) {
  return label(pack.i18n?.['zh-CN']?.name, pack.name, rig?.modelName, pack.i18n?.en?.name, pack.id, '未命名角色');
}

async function character(file) {
  const base = path.dirname(file);
  const direct = path.basename(file).toLowerCase() === 'rig.json';
  const sibling = path.join(base, 'pack.json');
  let pack = {};
  if (!direct) pack = await json(file);
  else if (await optionalStat(sibling)) {
    const nearby = await json(sibling);
    if (child(base, nearby.rig ?? 'rig.json') === file) pack = nearby;
  }
  const rigFile = direct ? file : child(base, pack.rig ?? 'rig.json');
  const assetDir = pack.assetBase === undefined ? path.dirname(rigFile) : child(base, pack.assetBase);
  return { pack, rigFile, assetDir };
}

async function list(file) {
  if (path.basename(file).toLowerCase() !== 'langcore.json') return [file];
  const { characters } = await json(file);
  check(Array.isArray(characters) && characters.length, '此 langcore.json 没有可用角色。');
  check(characters.length <= 64, TOO_LARGE);
  const files = [];
  for (const row of characters) {
    const ref = typeof row === 'string' ? row : row?.pack;
    const next = child(path.dirname(file), ref);
    check(/^(?:pack|rig)\.json$/i.test(path.basename(next)), '角色清单须指向 pack.json 或 rig.json。');
    files.push(next);
  }
  return [...new Set(files)];
}

// Main-process picker results. Do not send the local path to a web page.
export async function inspectSource(sourceFileOrDir) {
  return guarded(async () => {
    const rows = [];
    for (const file of await list(await entry(sourceFileOrDir))) {
      const { pack, rigFile } = await character(file);
      const rig = await json(rigFile, 4 * MiB);
      check(Array.isArray(rig.parts) && rig.parts.length, '角色未包含可用的 LangCore 部件。');
      rows.push({ name: nameOf(pack, rig), path: file });
    }
    return rows;
  });
}

// Inspect real image dimensions, not the (often much smaller) rig drawing bounds.
function pngSize(b) {
  check(b.length >= 45 && b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
    && b.readUInt32BE(8) === 13 && b.toString('ascii', 12, 16) === 'IHDR', BAD_IMAGE);
  let image = false;
  for (let i = 33; i + 12 <= b.length;) {
    const end = i + 12 + b.readUInt32BE(i);
    const key = b.toString('latin1', i + 4, i + 8);
    check(end <= b.length && key !== 'acTL' && key !== 'IHDR', BAD_IMAGE);
    if (key === 'IDAT') image = true;
    if (key === 'IEND' && image && end === b.length) return [b.readUInt32BE(16), b.readUInt32BE(20)];
    i = end;
  }
  throw new ImportError(BAD_IMAGE);
}

function webpSize(b) {
  check(b.length >= 25 && b.toString('latin1', 0, 4) === 'RIFF'
    && b.readUInt32LE(4) + 8 === b.length && b.toString('latin1', 8, 12) === 'WEBP', BAD_IMAGE);
  let canvas, frame;
  for (let i = 12; i + 8 <= b.length;) {
    const key = b.toString('latin1', i, i + 4), n = b.readUInt32LE(i + 4);
    i += 8;
    check(i + n <= b.length && !['ANIM', 'ANMF'].includes(key), BAD_IMAGE);
    if (key === 'VP8X') {
      check(!canvas && n === 10 && !(b[i] & 2), BAD_IMAGE);
      canvas = [b.readUIntLE(i + 4, 3) + 1, b.readUIntLE(i + 7, 3) + 1];
    } else if (key === 'VP8L') {
      check(!frame && n >= 5 && b[i] === 0x2f, BAD_IMAGE);
      const dims = b.readUInt32LE(i + 1);
      frame = [(dims & 16383) + 1, ((dims >>> 14) & 16383) + 1];
    } else if (key === 'VP8 ') {
      check(!frame && n >= 10 && b.readUIntBE(i + 3, 3) === 0x9d012a, BAD_IMAGE);
      frame = [b.readUInt16LE(i + 6) & 16383, b.readUInt16LE(i + 8) & 16383];
    }
    i += n + (n & 1);
  }
  check(frame && (!canvas || (canvas[0] === frame[0] && canvas[1] === frame[1])), BAD_IMAGE);
  return frame;
}

function validateRig(rig) {
  check([rig.canvasWidth, rig.canvasHeight].every(x => Number.isFinite(x) && x > 0 && x <= 16384),
    '模型画布尺寸无效或超过 16384 像素。');
  check(Array.isArray(rig.parts) && rig.parts.length, '角色未包含可用的 LangCore 部件。');
  check(rig.parts.length <= 256, TOO_LARGE);
  let vertices = 0;
  const ids = new Set();
  for (const p of rig.parts) {
    check(typeof p?.id === 'string' && p.id && !dangerous(p.id) && !ids.has(p.id), '部件标识缺失或重复。');
    ids.add(p.id);
    check(typeof p.src === 'string' && /\.(png|webp)$/i.test(p.src), BAD_IMAGE);
    check([p.meshCols, p.meshRows].every(n => Number.isInteger(n) && n >= 1), '模型网格参数无效。');
    const count = (p.meshCols + 1) * (p.meshRows + 1);
    vertices += count;
    check(count <= 65535 && vertices <= 600_000, TOO_LARGE);
  }
}

// Only raw JSON and texture bytes cross the renderer boundary. No file handles,
// executable extensions, HTML files, external URLs or fallback network loader.
export async function loadPack(sourceFileOrDir) {
  return guarded(async () => {
    const files = await list(await entry(sourceFileOrDir));
    check(files.length === 1, '此目录有多个角色，请先选择其中一个。');
    const { pack, rigFile, assetDir } = await character(files[0]);
    const rig = await json(rigFile, 4 * MiB);
    validateRig(rig);
    const assets = Object.create(null);
    const sizes = new Map();
    let bytesLeft = 64 * MiB, pixelsLeft = 64 * MiB;
    for (const { src } of rig.parts) {
      if (!sizes.has(src)) {
        const texture = await read(child(assetDir, src), Math.min(bytesLeft, 16 * MiB));
        const [w, h] = /\.png$/i.test(src) ? pngSize(texture) : webpSize(texture);
        check(w && h && w <= 8192 && h <= 8192, TOO_LARGE);
        bytesLeft -= texture.length;
        sizes.set(src, w * h);
        assets[src] = new Uint8Array(texture.buffer, texture.byteOffset, texture.byteLength);
      }
      // A renderer may allocate one texture per part even for a shared file.
      pixelsLeft -= sizes.get(src);
      check(pixelsLeft >= 0, TOO_LARGE);
    }
    const credit = [label(pack.author, pack.credit, pack.credits), label(pack.license)].filter(Boolean).join(' · ');
    return { name: nameOf(pack, rig), rig, render: isDict(pack.render) ? pack.render : {}, assets, credit };
  });
}
