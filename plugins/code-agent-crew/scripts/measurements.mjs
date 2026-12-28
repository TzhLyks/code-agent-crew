import { hash, lock, save } from './run-store.mjs';
import path from 'node:path';
import { readFile, unlink } from 'node:fs/promises';
import { statIfPresent } from './state.mjs';
import { request } from 'node:http';

function summarize(series,unit,key) {
  const sorted=[...series].sort((a,b)=>a-b);
  const i=Math.floor(sorted.length/2);
  return {samples:sorted.length, unit, median:sorted.length%2?sorted[i]:(sorted[i-1]+sorted[i])/2,
    min:sorted[0],max:sorted.at(-1),key};
}

export function goSample(run,event,output) {
  const command=event.tool_input?.command || '';
  if (run.mode!=='benchmark' || !/^go test\s/.test(command) || event.tool_input?.run_in_background) return;
  delete run.benchDraft;
  if (!run.preflight?.comparable || run.preflight.effects!=='isolated' || run.evidence?.benchmark!=='passed' ||
      !/^PASS\s*$/m.test(output) || /[;&|]/.test(command)) return;
  const rows=[...output.matchAll(/^(Benchmark\S+)\s+\d+\s+([\d.]+)\s+ns\/op\b/gm)];
  if (rows.length<3 || new Set(rows.map(r=>r[1])).size!==1 ||
      rows.some(r=>!Number.isFinite(Number(r[2])) || Number(r[2])<=0)) return;
  const key=hash(JSON.stringify([event.cwd,command,rows[0][1],process.platform,process.arch]));
  run.benchDraft=summarize(rows.map(r=>Number(r[2])),'ns/op',key);
}

function parseProbe(input,benchmark) {
  const url=new URL(input.url);
  const method=input.method ?? 'GET';
  if (url.protocol!=='http:' || url.hostname!=='127.0.0.1' || !url.port || url.username || url.password ||
      url.hash || !['GET','POST'].includes(method) || (benchmark && method!=='GET')) {
    throw new Error('Use a disposable http://127.0.0.1:PORT endpoint. Benchmarks require GET.');
  }
  if (!Number.isInteger(input.status) || input.status<100 || input.status>599 ||
      typeof input.contains!=='string' || !input.contains.trim() || input.contains.length>512) {
    throw new Error('Expected numeric status and a meaningful nonempty contains assertion.');
  }
  const data=method==='POST' && input.body!==undefined ? JSON.stringify(input.body) : undefined;
  return {url,method,data};
}

async function once(input,options) {
  const start=performance.now();
  return new Promise((resolve,reject)=>{
    const req=request(options.url,{method:options.method,agent:false,signal:AbortSignal.timeout(5000),
      headers:options.data ? {'Content-Type':'application/json'} : {}},res=>{
      let body='';
      res.setEncoding('utf8');
      res.on('data',chunk=>{
        body+=chunk;
        if (body.length>1048576) res.destroy(new Error('Probe response too large.'));
      });
      res.on('error',reject);
      res.on('end',()=>resolve({ok:res.statusCode===input.status && body.includes(input.contains),
        status:res.statusCode,elapsed:performance.now()-start}));
    });
    req.on('error',reject);
    req.end(options.data);
  });
}

export async function probe(input,benchmark=false) {
  const options=parseProbe(input,benchmark);
  const first=await once(input,options);
  if (!benchmark) return first;
  if (!first.ok) throw new Error('Warm-up assertion failed.');
  const samples=[];
  for (let i=0;i<5;i++) {
    const next=await once(input,options);
    if (!next.ok) throw new Error('Benchmark response failed its assertion.');
    samples.push(next.elapsed);
  }
  return summarize(samples,'ms',hash(JSON.stringify([options.url.href,input.status,input.contains,process.version,process.platform,process.arch])));
}

// Baselines are immutable within a task. Keep only numeric results and a
// comparison key. Requiring the same fixture is a declaration, not attestation.
export async function compare(root,task,action,sample,fixture) {
  if (!sample || !sample.samples) throw new Error('Expected one completed Go benchmark with at least three matching ns/op samples.');
  if (typeof fixture!=='string' || !fixture.trim() || fixture.length>160) throw new Error('Name the runtime, fixture and limits in fixture.');
  const {key,...data}=sample;
  const identity=hash(JSON.stringify([task,key,fixture.trim()]));
  const file=path.join(root,'.cac','runs','bench-'+hash(task)+'.json');
  if (action==='measure') return {action,...data};
  await lock(file+'.lock');
  try {
    const st=await statIfPresent(file);
    if (action==='baseline') {
      if (st) throw new Error('Baseline already exists. Use compare or select a new task.');
      await save(file,{identity,...data});
      return {action,...data};
    }
    if (!st?.isFile() || st.nlink!==1 || st.size>2048) throw new Error('Missing or unsafe baseline for this task.');
    const previous=JSON.parse(await readFile(file,'utf8'));
    if (previous.identity!==identity || previous.unit!==sample.unit || !Number.isFinite(previous.median) || previous.median<=0) {
      throw new Error('Baseline differs. Keep the same task, command or endpoint, runtime and fixture.');
    }
    return {action,...data,baselineMedian:previous.median,baselineMin:previous.min,baselineMax:previous.max,
      baselineSamples:previous.samples,overlap:sample.min<=previous.max && previous.min<=sample.max,
      changePercent:100*(sample.median/previous.median-1)};
  } finally {await unlink(file+'.lock');}
}
