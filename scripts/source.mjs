// Build a source-only ZIP. Use a fixed manifest; never add the working directory recursively.
import {readFileSync, lstatSync, mkdirSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {crc32,deflateRawSync} from 'node:zlib';
const root=fileURLToPath(new URL('../',import.meta.url));
const files=[
  'tests/typing.test.mjs','tests/wink.test.mjs',
  'runtime.sha256','src/launch.mjs','src/update-bundle.mjs','src/updater.mjs','src/update-feed.mjs',
  'scripts/runtime.mjs','tests/update-bundle.test.mjs','tests/updater.test.mjs','tests/update-feed.test.mjs',
  '.gitignore','package.json','package-lock.json','LICENSE','README.md','THIRD_PARTY_NOTICES.md','start.cmd',
  'docs/HOOKS.zh-CN.md','docs/GUIDE.zh-CN.md','scripts/WatchCodex.cs','src/startup.mjs','tests/startup.test.mjs',
  'lib/LICENSE','lib/runtime/plan.mjs','lib/src/core/layout.mjs','lib/src/core/quota.mjs','lib/src/core/scene.mjs',
  'scripts/compare.py','scripts/report-motion.py','scripts/sampler.py','scripts/signal.mjs','scripts/source.mjs',
  ...['attention','character','desktop','excitement','legacy','main','motion','packs','position','render','signals','usage','verify'].map(x=>'src/'+x+'.mjs'),
  'src/behavior.mjs','tests/behavior.test.mjs','src/tray.mjs','tests/tray.test.mjs',
  ...['scheduler','companionship','interaction'].flatMap(x=>['src/'+x+'.mjs','tests/'+x+'.test.mjs']),
  'src/contour.mjs','tests/contour.test.mjs','src/pacing.mjs','src/widget.mjs','src/menu.mjs','tests/menu.test.mjs',
  'src/index.html','src/style.css','src/preload.cjs',
  'src/default-model.mjs','src/astra-files.json','src/model-setup.mjs','src/model-setup-preload.cjs',
  'src/model-setup.html','tests/default-model.test.mjs',
  'src/panel-host.mjs','src/panel-preload.cjs','src/panel.html','src/panel.css','src/panel.mjs','src/settings.mjs',
  'src/quote-layout.mjs','src/clicks.mjs','tests/clicks.test.mjs',
  'lib/src/core/quote-values.mjs','src/quotes.mjs','src/expressions.mjs',
  'src/bubble.mjs','src/bubble-layout.mjs','src/conversation.mjs',
  'tests/bubble.test.mjs','tests/settings.test.mjs','tests/conversation.test.mjs',
  ...['desktop','excitement','motion','packs','signals','usage'].map(x=>'tests/'+x+'.test.mjs')
];
const data=[],central=[];
let start=0;
for(const file of files){
  let path=root;
  for(const name of file.split('/')){
    path=join(path,name);
    if(lstatSync(path).isSymbolicLink())throw Error('Symlink in '+file);
  }
  if(!lstatSync(path).isFile())throw Error(file);
  // Keep the source archive text-only. The video link above the repository
  // screenshot remains available even in a checkout without the artwork.
  const bytes=readFileSync(path);
  const text=file==='README.md'
    ?Buffer.from(bytes.toString('utf8').replace(/^<p align="center">[^\r\n]*src="docs\/quota-preview\.png"[^\r\n]*<\/p>\r?\n\r?\n/m,''))
    :bytes;
  if(text.includes(0)||/[a-z]:[\\/]+(?:Users|Projects)[\\/]+|(?:gh[pousr]_|github_pat_|sk-)[\w-]{24}|BEGIN (?:RSA |OPENSSH )?PRIVATE KEY/i.test(text.toString()))
    throw Error('Review local content in '+file);
  const name=Buffer.from('niang-motion-lab/'+file),compressed=deflateRawSync(text);
  const record=Buffer.alloc(30);
  record.writeUInt32LE(0x04034b50);
  record.writeUInt16LE(20,4);record.writeUInt16LE(0x800,6);record.writeUInt16LE(8,8);
  record.writeUInt16LE(0x21,12);record.writeUInt32LE(crc32(text),14);
  record.writeUInt32LE(compressed.length,18);record.writeUInt32LE(text.length,22);record.writeUInt16LE(name.length,26);
  const link=Buffer.alloc(46);link.writeUInt32LE(0x02014b50);link.writeUInt16LE(20,4);
  record.copy(link,6,4);link.writeUInt32LE(start,42);
  data.push(record,name,compressed);central.push(link,name);
  start+=record.length+name.length+compressed.length;
}
const directory=Buffer.concat(central),end=Buffer.alloc(22);
end.writeUInt32LE(0x06054b50);end.writeUInt16LE(files.length,8);end.writeUInt16LE(files.length,10);
end.writeUInt32LE(directory.length,12);end.writeUInt32LE(start,16);
mkdirSync(join(root,'artifacts'),{recursive:true});
writeFileSync(join(root,'artifacts','niang-motion-lab-source.zip'),Buffer.concat([...data,directory,end]));
console.log(files.length+' source files packed.');
