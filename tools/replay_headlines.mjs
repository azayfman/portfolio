// Consume line-delimited metadata. Send only event classifications and an
// input fingerprint to the historical replay. No article text is needed.
import {readFileSync} from 'node:fs';
import {createInterface} from 'node:readline';
import {createHash} from 'node:crypto';
import {companyIndex,eventKey,phase,rumorLead} from '../js/events.js';

const companies=JSON.parse(readFileSync(process.argv[2],'utf8'));
const index=companyIndex(Object.values(companies).map(c=>({symbol:c.ticker.replace('-','.'),name:c.title})));
const digest=createHash('sha256'), events=[];
let input=0;
for await (const line of createInterface({input:process.stdin,crlfDelay:Infinity})) {
  digest.update(line+'\n');
  input++;
  const {title,report_date,symbols}=JSON.parse(line);
  const step=phase(title);
  if (!['rumor','announcement','ended','denial'].includes(step)) continue;
  const topic=eventKey(title);
  if (!topic || (step==='rumor' && !rumorLead(title))) continue;
  const named=index({t:title});
  for (const symbol of symbols) if (named.has(symbol.replace('-','.'))) events.push([report_date,symbol,topic,step]);
}
process.stdout.write(JSON.stringify({input,headlineHash:digest.digest('hex'),events}));
