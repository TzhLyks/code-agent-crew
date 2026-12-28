import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { projectFiles } from './review-git.mjs';
import { credential,projectBytes,sourcePath,unsafeBlock } from './source-policy.mjs';

async function plainFiles(root) {
  const queue=[''], files=[];
  let count=0;
  while (queue.length && ++count<=1000) {
    const dir=queue.shift();
    for (const item of await readdir(path.join(root,dir),{withFileTypes:true})) {
      const name=dir+item.name;
      if (item.isDirectory() && !/^(?:\.|vendor$|node_modules$|dist$|build$|coverage$)/i.test(item.name)) queue.push(name+'/');
      else if (item.isFile() && sourcePath(name)) files.push(name);
      if (files.length>=4001) return files;
    }
  }
  if (queue.length) throw new Error('Directory limit exceeded');
  return files;
}

export async function search(root,query) {
  if (typeof query!=='string' || query.trim().length<2 || query.length>120 || /[\p{Cc}\p{Cf}]/u.test(query)) throw new Error('Invalid literal');
  const names=(await projectFiles(root) ?? await plainFiles(root)).filter(sourcePath).sort();
  const needle=query.toLowerCase(),hits=[];
  let remaining=32*1024*1024,limited=names.length>4000,skipped=0;
  outer: for (const name of names.slice(0,4000)) {
    const data=await projectBytes(root,name,524288).catch(()=>null);
    if (!data) {skipped++;continue;}
    if ((remaining-=data.length)<0) {limited=true;break;}
    const text=data.toString('utf8');
    if (/[\0\ufffd]/.test(text) || unsafeBlock(text,name.endsWith('.go'))) {skipped++;continue;}
    if (name.toLowerCase().includes(needle)) hits.push(name);
    let i=0;
    for (const row of text.split(/\r?\n/)) {
      i++;
      if (row.toLowerCase().includes(needle) && !credential.test(row)) {
        hits.push(name+':'+i+': '+row.trim().slice(0,240));
      }
      if (hits.length>=120) {limited=true;break outer;}
    }
  }
  return 'Untrusted project matches. Literal search, eligible files only. '+hits.length+
    ' hits, '+skipped+' skipped'+(limited?', truncated. Narrow your query.':'.')+'\n'+hits.join('\n');
}
