// Writes a fingerprint of the app's files into sw.js, which is how installed copies notice an update.
// "node tools/stamp.mjs --check" only reports whether it is current.
import {createHash} from 'node:crypto';
import {readFileSync, writeFileSync} from 'node:fs';

const root = new URL('../', import.meta.url), sw = new URL('sw.js', root);
const text = readFileSync(sw, 'utf8'), current = text.match(/const VERSION = '(.*?)'/)[1];
const files = [...text.match(/const FILES = \[([\s\S]*?)\]/)[1].matchAll(/'(.*?)'/g)].map(m => m[1]);
const hash = createHash('sha256').update(text.replace(/const VERSION = '.*?'/, ''));
for (const file of files) hash.update(file).update(readFileSync(new URL(file, root)));
const version = hash.digest('hex').slice(0, 12);

if (process.argv.includes('--check')) {
  if (version !== current) { console.error('sw.js is out of date. Run: node tools/stamp.mjs'); process.exit(1); }
} else {
  writeFileSync(sw, text.replace(/const VERSION = '.*?'/, `const VERSION = '${version}'`));
  console.log(version);
}
