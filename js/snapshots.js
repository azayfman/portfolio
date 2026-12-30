import {protect,unlock} from './vault.js';

// Use a folder the user already syncs. Every export gets a new filename, so
// two devices editing offline never intentionally replace one another's files.
const pattern=/^portfolio-\d{13}-[a-f0-9-]{36}\.protected\.json$/;
export async function snapshots(folder) {
  const files=[];
  for await (const file of folder.values()) {
    if (file.kind==='file' && pattern.test(file.name)) files.push(file);
  }
  return files.sort((a,b)=>b.name.localeCompare(a.name));
}

export async function readSnapshot(handle,password) {
  const file=await handle.getFile();
  if (file.size>32*1024*1024) throw Error('File too large');
  return unlock(JSON.parse(await file.text()),password);
}

export async function writeSnapshot(folder,text,password) {
  const body=await protect(text,password);
  const name='portfolio-'+Date.now()+'-'+crypto.randomUUID()+'.protected.json';
  const handle=await folder.getFileHandle(name,{create:true});
  if ((await handle.getFile()).size) throw Error('Existing file');
  const stream=await handle.createWritable();
  try {
    await stream.write(body);
    await stream.close();
  } catch (error) {
    await stream.abort().catch(()=>{});
    throw error;
  }
  if (await readSnapshot(handle,password)!==text) throw Error('Snapshot verification failed');
  return handle;
}
