import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { buildBundle, runtimeFingerprint } from '../src/update-bundle.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const bytes=buildBundle(root);
const {version,files}=JSON.parse(gunzipSync(bytes));
const fingerprint=runtimeFingerprint(root);
if(createHash('sha256').update(JSON.stringify(files)).digest('hex')!==fingerprint)
  throw Error('Runtime files changed while packing');

const artifacts=join(root,'artifacts');
mkdirSync(artifacts,{recursive:true});
if(!lstatSync(artifacts).isDirectory())throw Error('Unsafe artifacts directory');
function output(path,data){
  const stat=lstatSync(path,{throwIfNoEntry:false});
  if(stat&&(!stat.isFile()||stat.nlink!==1))throw Error('Unsafe output path');
  writeFileSync(path,data);
}
const name='niang-runtime-'+version+'.json.gz';
output(join(artifacts,name),bytes);
output(join(root,'runtime.sha256'),fingerprint+'\n');
console.log(name,bytes.length+' bytes',createHash('sha256').update(bytes).digest('hex'));
console.log('runtime.sha256',fingerprint);
