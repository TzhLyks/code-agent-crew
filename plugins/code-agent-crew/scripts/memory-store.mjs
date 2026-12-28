import { open, unlink, mkdir, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { hash, lock, save, taskTerms } from './run-store.mjs';
import { isDirectory, statIfPresent } from './state.mjs';

import { credential,sourcePath,projectBytes } from './source-policy.mjs';

export const topics=['architecture','decisions','problems','conventions','verification'];
const maxAge=30*86400000;
async function readRegular(file,limit=524288) {
  const st=await statIfPresent(file);
  if (!st?.isFile() || st.nlink!==1 || st.size>limit) throw new Error('Missing, linked or oversized memory file or reference.');
  const h=await open(file,constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
  try {
    const actual=await h.stat();
    if (actual.ino!==st.ino || actual.dev!==st.dev || actual.nlink!==1) throw new Error('File changed during inspection.');
    return await h.readFile();
  } finally { await h.close(); }
}

export function localName(root,input) {
  if (typeof input!=='string') return;
  const name=input.trim().replaceAll('\\','/').replace(/^\.\//,'').replace(/:L?\d+(?:[-–,]L?\d+)*$/,'');
  if (!sourcePath(name)) return;
  return name;
}

async function reference(root,input) {
  const source=localName(root,input);
  if (!source) return;
  const bytes=await projectBytes(root,source);
  return {source,fingerprint:hash(bytes)};
}

// Coordinator references may include the checkout name for clarity when
// comparing two services. Never strip an arbitrary neighbour's prefix.
export async function locatedSource(root,raw) {
  const prefix=path.basename(root)+'/';
  const input=raw.replace(/^\x60/,'');
  const label=path.basename(root)+' ';
  const text=input.startsWith(prefix) ? input.slice(prefix.length) :
    input.startsWith(label) ? input.slice(label.length) : input;
  const file=/^((?:[\p{L}\d_./-]+\.\w+|(?:[\p{L}\d_./-]+\/)?(?:Makefile|Dockerfile)))(?::L?\d+(?:[-–,]L?\d+)*)?\x60?(?::?\s|$)/u.exec(text)?.[1];
  const name=localName(root,file);
  if (!name) return;
  if (input.startsWith(prefix) && await reference(root,prefix+name).catch(()=>null)) return prefix+name;
  return (await reference(root,name).catch(()=>null))?.source;
}

export async function completionNotes(root,run,files) {
  const notes=[];
  if (!run.reconsidered || !run.editSources?.length || run.reviewPacket?.coverage?.partial) return notes;
  for (const raw of files.split(/[,;\n]/).slice(0,12)) {
    const source=await locatedSource(root,raw.trim());
    if (!source || !run.editSources.includes(hash(source))) continue;
    notes.push({topic:'verification',source,
      text:'This file changed in an independently reviewed revision with a passing regression check. Revalidate the current behavior before reuse.'});
  }
  return notes;
}

async function folder(root,create) {
  const base=path.join(root,'.cac');
  if (!await isDirectory(base)) return;
  const dir=path.join(base,'memory');
  if (!await isDirectory(dir)) {
    if (!create) return;
    await mkdir(dir,{recursive:true,mode:0o700});
    await isDirectory(dir);
  }
  return dir;
}

async function update(root,fn) {
  const dir=await folder(root,true);
  if (!dir) throw new Error('Initialize Crew first.');
  const mutex=path.join(dir,'.update.lock');
  await lock(mutex);
  try {
    const defaults={'.gitignore':'*\n!.gitignore\n','hot-paths.json':'[]\n'};
    for (const topic of topics) defaults[topic+'.md']='# '+topic[0].toUpperCase()+topic.slice(1)+'\n';
    for (const [name,initial] of Object.entries(defaults)) {
      const file=path.join(dir,name);
      const st=await statIfPresent(file);
      if (!st) await writeFile(file,initial,{flag:'wx',mode:0o600});
      else if (!st.isFile() || st.nlink!==1) throw new Error('Unsafe memory destination.');
    }
    return await fn(dir);
  } finally {await unlink(mutex);}
}

export const initializeMemory=root=>update(root,()=>({ready:true}));

function note(topic,ref,text) {
  if (!topics.includes(topic) || !ref || typeof text!=='string' || credential.test(text) || text.trim().length<8 || text.length>320 ||
      /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}<>]|(?:\b(?:password|secret|api[-_ ]?key|token|authorization)\s*[:=]|\bbearer\s+\S+|-----BEGIN |:\/\/[^ ]+@|VERDICT:|crew-steps)/iu.test(text)) {
    throw new Error('Choose a memory topic, a regular project source and a sanitized single line of 8–320 characters.');
  }
  const fact=text.trim();
  return {id:hash(JSON.stringify([topic,ref.source,fact])).slice(0,12),topic,...ref,text:fact};
}

function line(item) {
  return '- '+item.text+' <!-- '+Buffer.from(JSON.stringify(item)).toString('base64url')+' -->';
}

function parse(lineText,topic) {
  const encoded=/ <!-- ([\w-]+) -->$/.exec(lineText)?.[1];
  if (!encoded) return;
  try {
    const data=JSON.parse(Buffer.from(encoded,'base64url').toString());
    const expected=note(topic,{source:data.source,fingerprint:data.fingerprint},data.text);
    if (data.id===expected.id && data.topic===topic && Number.isFinite(data.at) && line(data)===lineText) return data;
  } catch { /* Human notes and damaged entries are never injected. */ }
}

export async function remember(root,input) {
  const ref=await reference(root,input?.source);
  const item={...note(input?.topic,ref,input?.text),at:Date.now()};
  return update(root,async dir=>{
    const file=path.join(dir,item.topic+'.md');
    const lines=(await readRegular(file)).toString().trimEnd().split(/\r?\n/);
    const kept=lines.filter(s=>parse(s,item.topic)?.id!==item.id);
    const next=[...kept,line(item),''].join('\n');
    if (Buffer.byteLength(next)>524288) throw new Error('Memory topic full. Remove obsolete entries before adding another.');
    await save(file,next);
    return {id:item.id,topic:item.topic};
  });
}

export async function forget(root,id) {
  if (!/^[0-9a-f]{12}$/.test(id || '')) throw new Error('Expected one memory ID.');
  return update(root,async dir=>{
    for (const topic of topics) {
      const file=path.join(dir,topic+'.md');
      const lines=(await readRegular(file)).toString().split(/\r?\n/);
      const kept=lines.filter(s=>parse(s,topic)?.id!==id);
      if (kept.length!==lines.length) {
        await save(file,kept.join('\n'));
        return {removed:id};
      }
    }
    throw new Error('Unknown memory ID.');
  });
}

async function hotList(dir) {
  const items=JSON.parse((await readRegular(path.join(dir,'hot-paths.json'))).toString());
  if (!Array.isArray(items)) throw new Error('Invalid hot paths.');
  return items.filter(x=>typeof x?.source==='string' && Number.isSafeInteger(x.hits) && x.hits>0 && Number.isFinite(x.at)).slice(0,100);
}

export async function trackPath(root,cwd,name) {
  if (typeof name!=='string') return;
  const source=path.relative(root,path.resolve(cwd || root,name)).split(path.sep).join('/');
  const ref=await reference(root,source).catch(()=>null);
  if (!ref) return;
  await update(root,async dir=>{
    const items=await hotList(dir);
    const count=items.find(x=>x.source===source)?.hits || 0;
    const now=Date.now();
    const next=[{...ref,hits:count+1,at:now},...items.filter(x=>x.source!==source && now-x.at<=maxAge)];
    await save(path.join(dir,'hot-paths.json'),next.sort((a,b)=>b.hits-a.hits).slice(0,100));
  });
}

export async function recall(root,includeStale=false,terms=[]) {
  const dir=await folder(root,false);
  const result={notes:[],hotPaths:[]};
  if (!dir) return result;
  const cache=new Map();
  async function status(item) {
    if (Date.now()-item.at>maxAge || item.at>Date.now()+60000) return 'expired';
    if (!cache.has(item.source)) cache.set(item.source,await reference(root,item.source).catch(()=>null));
    const ref=cache.get(item.source);
    return !ref?'missing':ref.fingerprint===item.fingerprint?'current':'changed';
  }
  for (const topic of topics) {
    const file=path.join(dir,topic+'.md');
    if (!await statIfPresent(file)) continue;
    const lines=(await readRegular(file)).toString().split(/\r?\n/);
    for (const row of lines.reverse()) {
      const item=parse(row,topic);
      if (!item) continue;
      const state=await status(item);
      if (includeStale || state==='current') result.notes.push({id:item.id,topic,source:item.source,text:item.text,state});
      if (!includeStale && result.notes.length>=(terms.length?40:8)) break;
    }
    if (!includeStale && result.notes.length>=(terms.length?40:8)) break;
  }
  if (!includeStale && terms.length) {
    const score=item=>taskTerms(item.source+' '+item.text).filter(k=>terms.includes(k)).length;
    result.notes=result.notes.sort((a,b)=>score(b)-score(a)).slice(0,8);
  }
  if (await statIfPresent(path.join(dir,'hot-paths.json'))) {
    for (const entry of await hotList(dir)) {
      const state=await status(entry);
      if (includeStale || state==='current') result.hotPaths.push({source:entry.source,hits:entry.hits,state});
      if (!includeStale && result.hotPaths.length>=6) break;
    }
  }
  return result;
}
