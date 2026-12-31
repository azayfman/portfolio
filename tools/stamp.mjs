// Keep a digest for each offline asset, so the worker can safely reuse an
// existing response even when other assets changed in the same release.
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';

const root=new URL('../',import.meta.url),sw=new URL('sw.js',root);
const text=readFileSync(sw,'utf8');
const files=[...text.match(/const FILES = \[([\s\S]*?)\]/)[1].matchAll(/'(.*?)'/g)].map(m=>m[1]);
if (!files.length||new Set(files).size!==files.length) throw Error('Invalid offline file list');
const digests=Object.fromEntries(files.map(file=>[file,
  createHash('sha256').update(readFileSync(new URL(file,root))).digest('base64')]));
const data=/const DIGESTS = \{[\s\S]*?\};/;
if (!data.test(text)) throw Error('Missing offline asset digests');
const manifest=text.replace(data,'const DIGESTS = '+JSON.stringify(digests,null,2)+';');
const stamp=/const VERSION = '.*?'/;
const version=createHash('sha256').update(manifest.replace(stamp,'')).digest('hex').slice(0,12);
const next=manifest.replace(stamp,`const VERSION = '${version}'`);
if (process.argv.includes('--check')) {
  if (text!==next) { console.error('sw.js is out of date. Run: node tools/stamp.mjs'); process.exit(1); }
} else {
  writeFileSync(sw,next);
  console.log(version);
}
