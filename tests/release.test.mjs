import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { mkdtempSync,readFileSync,writeFileSync,readdirSync,rmSync,unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { onPrompt,onEvent } from '../plugins/code-agent-crew/scripts/run-engine.mjs';
import { parseRequest,reminder } from '../plugins/code-agent-crew/scripts/profiles.mjs';
import { finalEvidence,regression } from '../plugins/code-agent-crew/scripts/regression.mjs';
import { recordCheck } from '../plugins/code-agent-crew/scripts/evidence.mjs';
import { probe } from '../plugins/code-agent-crew/scripts/measurements.mjs';
import { remember,recall } from '../plugins/code-agent-crew/scripts/memory-store.mjs';

const scripts=fileURLToPath(new URL('../plugins/code-agent-crew/scripts/',import.meta.url));
const script=name=>path.join(scripts,name+'.mjs');
const cmd=(command='go test ./...',stdout='ok pkg',exitCode=0)=>({tool_name:'Bash',tool_input:{command},tool_response:{exitCode,stdout}});
const edit={tool_name:'Edit',tool_input:{file_path:'api.go',new_string:'updated'}};
const scout={tool_name:'Agent',tool_input:{subagent_type:'code-agent-crew:scout',prompt:'Find service wiring.'}};
const denied=res=>res?.hookSpecificOutput?.permissionDecision==='deny';
const fields={status:'in progress',done:'Investigate local fixture',files:'none',checks:'pending',remaining:'exercise path'};
const progress={...fields,goals:['Exercise fixture']};
const complete={...fields,status:'complete',results:['Fixture behavior recorded'],remaining:'none'};
const reflection={risk:'The endpoint might leak data',alternative:'Filter at the SQL boundary',decision:'Keep the shared guard',behavior:'Guest received 403 for item seven'};
const isolated={local:'Go 1.24',target:'Go 1.24',dependencies:'match',limits:'match',effects:'isolated'};

async function project(t,request='run --task F7 Fix login',options={}) {
  const root=mkdtempSync(path.join(tmpdir(),'crew 0100 '));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const info={cwd:root,session_id:'session-0100'};
  const env={...process.env,CLAUDE_PROJECT_DIR:root,CLAUDE_CODE_SESSION_ID:info.session_id,...options};
  const cli=(name,args=[],body)=>{
    const res=spawnSync(process.execPath,[script(name),...args],{cwd:root,env,input:JSON.stringify(body),encoding:'utf8',timeout:10000});
    if (res.status!==0) throw new Error(res.stderr || res.error?.message);
    if (res.stdout.trim()) return JSON.parse(res.stdout);
  };
  const asyncCli=(action,body)=>new Promise((resolve,reject)=>{
    const child=execFile(process.execPath,[script('experiment'),action],{cwd:root,env,timeout:15000},(err,out,stderr)=>{
      if (err) reject(new Error(stderr || out || err.message));
      else resolve(JSON.parse(out));
    });
    child.stdin.end(JSON.stringify(body));
  });
  const prompt=text=>onPrompt(root,{...info,prompt:'/code-agent-crew:'+text});
  const pre=e=>onEvent(root,{...info,...e,hook_event_name:'PreToolUse'});
  const post=e=>onEvent(root,{...info,...e,hook_event_name:'PostToolUse'});
  const control=(action,body)=>cli('run-control',action.split(' '),body);
  const report=()=>control('report');
  const log=entry=>control('log',entry);
  const experiment=(action,body)=>cli('experiment',[action],body);
  const memory=(action,body)=>cli('memory',action.split(' '),body);
  const init=text=>cli('record-request',[],{...info,hook_event_name:'UserPromptSubmit',prompt:'/code-agent-crew:'+text});
  init(request);
  return {root,cli,asyncCli,init,prompt,pre,post,control,report,log,experiment,memory};
}

async function local(t) {
  const requests=[];
  const server=createServer((req,res)=>{
    requests.push(req.method);
    if(req.url==='/jump') res.writeHead(302,{location:'/ok'});
    res.end('private-response: fixture-seven');
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>server.close());
  return {requests,input:{url:'http://127.0.0.1:'+server.address().port+'/ok',status:200,contains:'fixture-seven'}};
}

test('leading options preserve the task, intent and explicit strategy',()=>{
  assert.deepEqual(parseRequest('/code-agent-crew:run --profile balanced --solo --task 0001 --implement Fix'),
    {action:'run',profile:'balanced',strategy:'solo',task:'0001',request:'--implement Fix'});
  assert.equal(parseRequest('/code-agent-crew:run --swarm --solo Fix'),undefined);
  assert.equal(parseRequest('/code-agent-crew:run --profile unknown Fix'),undefined);
  assert.equal(parseRequest('/code-agent-crew:memory list'),undefined);
});

test('Solo enforces one reviewer at a time without waiving sensitive reviews',async t=>{
  const f=await project(t,'run --task F7 --solo Fix a migration');
  assert.equal(f.report().schedule.parallel,1);
  assert.ok(denied(await f.pre(scout)));
  await f.post({...edit,tool_input:{file_path:'migrations/up.sql',new_string:'CREATE INDEX lookup ON events(id)'}});
  assert.deepEqual(f.report().requiredReviews,['reviewer','safety-reviewer']);
  const review=role=>({tool_name:'Agent',tool_use_id:role,tool_input:{subagent_type:'code-agent-crew:'+role,
    prompt:'Check changes.\nCrew rules: Preserve every row.\n<crew-steps></crew-steps>'}});
  assert.ok(!denied(await f.pre(review('reviewer'))));
  assert.ok(denied(await f.pre(review('safety-reviewer'))));
});

test('model profile, corporate gateway and explicit overrides compose across hook processes',async t=>{
  const f=await project(t,'run --task F7 --swarm Fix migration',{CLAUDE_PLUGIN_OPTION_MODEL_PROFILE:'custom',
    CLAUDE_PLUGIN_OPTION_CUSTOM_PARALLEL:'4',CLAUDE_PLUGIN_OPTION_CUSTOM_REMINDER:'3',
    CLAUDE_PLUGIN_OPTION_CUSTOM_STRICT:'true',CLAUDE_PLUGIN_OPTION_CORPORATE_MODE:'true'});
  const s=f.report().schedule;
  assert.deepEqual([s.execution,s.modelProfile,s.profile,s.parallel,s.format],['swarm','custom','corporate',2,'strict']);
  f.log({...fields,goals:['Inspect API','Inspect DB']});
  assert.throws(()=>f.log({...fields,finished:[1,2]}),/one verified/);
  f.log({...fields,finished:[1]});
  f.init('run --profile advanced --task F7 Fix migration');
  assert.equal(f.report().schedule.modelProfile,'advanced');
  assert.equal(f.report().schedule.parallel,2);
  await f.prompt('run --profile constrained --task F7 Fix migration');
  assert.equal(f.report().schedule.execution,'solo');
  await f.prompt('run --profile balanced --task F7 Fix migration');
  assert.equal(f.report().schedule.parallel,2);
});

test('phase reminders and strict intervals do not poll or repeat completed steps',()=>{
  const actor={role:'coordinator',calls:1};
  const run={phase:'discovery',mode:'implementation',steps:[{after:[],done:true},{after:[1]}],policy:{modelProfile:'constrained',format:'strict',interval:5}};
  assert.match(reminder(run,actor),/met: 2.*Result, Evidence/);
  actor.calls=5;
  assert.equal(reminder(run,actor),undefined);
  actor.calls=6;
  assert.match(reminder(run,actor),/one action/);
  run.phase='verification';
  assert.match(reminder(run,actor),/verification/);
  assert.equal(reminder(run,{role:'worker',calls:12}),undefined);
});

test('regression evidence matches exact command, cwd and revision, invalidates stale and empty attempts',async t=>{
  const f=await project(t);
  for(const e of [cmd('go test ./... | tail'),cmd('go test ./empty','? pkg [no test files]'),cmd('go test ./partial','')]) await f.post(e);
  assert.equal(f.report().regression.baselines,0);
  await f.post(cmd());
  await f.pre({...cmd(),tool_use_id:'late'});
  await f.post(edit);
  await f.post({...cmd(),tool_use_id:'late'});
  await f.post({...cmd(),cwd:path.join(f.root,'other')});
  assert.equal(f.report().regression.pending,1);
  await f.post(cmd());
  assert.equal(f.report().regression.compared,1);
  await f.post(cmd(undefined,'# tests 0'));
  assert.equal(f.report().regression.pending,1);
  await f.post(cmd());
  await f.post(edit);
  assert.equal(f.report().regression.compared,0);
});

test('existing failures require disclosure and a passing check, new failures block completion',()=>{
  const run={id:'reg',mode:'implementation'};
  const failed=id=>cmd('go test ./...', '--- FAIL: '+id+' (0.01s)\nFAIL pkg',1);
  recordCheck(run,failed('TestOld'));
  run.revision=1;
  recordCheck(run,failed('TestOld'));
  assert.throws(()=>finalEvidence(run,complete),/Regression/);
  recordCheck(run,cmd('go test ./api'));
  assert.throws(()=>finalEvidence(run,complete),/existingFailures/);
  const body={...complete,existingFailures:'Known TestOld on original revision'};
  assert.throws(()=>finalEvidence(run,body),/reflection/);
  assert.match(finalEvidence(run,{...body,reflection}),/Guest received 403/);
  recordCheck(run,failed('TestNew'));
  assert.equal(regression(run).regressions,1);
  assert.throws(()=>finalEvidence(run,{...body,reflection}),/Regression/);
  assert.doesNotMatch(JSON.stringify(run),/TestOld|TestNew|go test/);
});

test('project memory persists verified sources, coalesces facts and excludes stale notes and paths',async t=>{
  const f=await project(t);
  const source='api.go',file=path.join(f.root,source);
  writeFileSync(file,'package api');
  f.cli('setup');
  const dir=path.join(f.root,'.cac/memory');
  for (const name of ['architecture.md','decisions.md','problems.md','conventions.md','verification.md','hot-paths.json']) {
    assert.ok(readdirSync(dir).includes(name));
  }
  const note={topic:'decisions',source,text:'The handler checks access before lookup.'};
  const {id}=f.memory('add',note);
  assert.equal(f.memory('add',note).id,id);
  const read={tool_name:'Read',tool_use_id:'same',tool_input:{file_path:file}};
  await f.post(read);
  await f.post(read);
  f.log({...progress,findings:['api.go:5 handles requests through Service']});
  await f.prompt('run --task F8 Fix lookup');
  const memory=f.control('start F8').memory;
  assert.equal(memory.notes.length,2);
  assert.equal(memory.hotPaths[0].hits,1);
  writeFileSync(file,'package changed');
  assert.deepEqual(f.memory('list'),{notes:[],hotPaths:[]});
  assert.equal(f.memory('check').notes[0].state,'changed');
  assert.equal(f.memory('forget '+id).removed,id);
  unlinkSync(file);
  assert.equal(f.memory('check').notes[0].state,'missing');
});

test('memory handles concurrent writes, expiry, disabled automatic collection and invalid sources',async t=>{
  const f=await project(t,undefined,{CLAUDE_PLUGIN_OPTION_PROJECT_MEMORY:'false'});
  const file=path.join(f.root,'app.js');
  writeFileSync(file,'export default 1');
  const note={topic:'verification',text:'Synthetic checks use loopback',source:'app.js'};
  f.log({...progress,learning:note});
  await f.post({tool_name:'Read',tool_input:{file_path:file}});
  assert.deepEqual(f.memory('list'),{notes:[],hotPaths:[]});
  assert.equal(f.control('start F7').memory,undefined);
  for (const fields of [{text:'token=example'}, {source:'../outside.go'}, {source:'.env'}, {topic:'../bad'}]) {
    assert.throws(()=>f.memory('add',{...note,...fields}));
  }
  await Promise.all([1,2,3].map(i=>remember(f.root,{...note,text:note.text+' '+i})));
  assert.equal((await recall(f.root)).notes.length,3);
  const now=Date.now;
  try {
    Date.now=()=>now()+31*86400000;
    assert.equal((await recall(f.root)).notes.length,0);
    assert.equal((await recall(f.root,true)).notes[0].state,'expired');
  } finally {Date.now=now;}
});

test('debug and e2e require isolation, refuse project edits and distinguish failing reproductions from passing scenarios',async t=>{
  const f=await project(t,'debug --task F7 Reproduce intermittent response');
  assert.ok(denied(await f.pre(edit)));
  assert.ok(denied(await f.pre(scout)));
  assert.ok(denied(await f.pre(cmd())));
  assert.ok(denied(await f.pre(cmd('curl http://example.org'))));
  assert.throws(()=>f.control('benchmark F7'),/Wrong experiment/);
  f.log(progress);
  f.control('preflight',isolated);
  const failing=cmd('go test ./integration','--- FAIL: TestResponse (0.1s)',1);
  await f.post(failing);
  assert.equal(f.report().reproduction,'failed');
  assert.ok(f.control('check','Reproduced the incorrect status.').ok);
  f.log(complete);
  await f.prompt('e2e --task F7 Verify integration');
  f.log(progress);
  f.control('preflight',isolated);
  await f.post(cmd());
  assert.equal(f.report().reproduction,undefined);
  await f.post(failing);
  assert.ok(f.control('check','Status mismatch observed.').ok);
  assert.throws(()=>f.log(complete),/isolated passing/);
  await f.post(cmd('go test ./integration'));
  assert.ok(f.control('check','Observed the expected status.').ok);
  f.log(complete);
});

test('loopback probe checks status and content, never follows redirects or stores the response',async t=>{
  const f=await project(t,'e2e --task F7 Verify the gateway');
  const {input,requests}=await local(t);
  f.log(progress);
  await assert.rejects(f.asyncCli('probe',input),/isolated/);
  f.control('preflight',isolated);
  assert.throws(()=>f.cli('experiment',['probe','other'],input),/inside a Crew session/);
  await assert.rejects(probe({...input,url:'http://example.org:1234/'}),/disposable/);
  await assert.rejects(probe({...input,contains:''}),/contains/);
  await assert.rejects(probe({...input,method:'POST'},true),/GET/);
  assert.equal((await probe({...input,url:input.url.replace('/ok','/jump')})).ok,false);
  assert.equal(requests.length,1);
  const result=await f.asyncCli('probe',{...input,method:'POST',body:{id:'seven'}});
  assert.ok(result.ok);
  assert.equal(requests.at(-1),'POST');
  assert.doesNotMatch(JSON.stringify(result),/fixture-seven|private-response/);
  await assert.rejects(f.asyncCli('probe',{...input,contains:'wrong'}),/"ok":false/);
  assert.equal(f.report().reproduction,'failed');
  assert.ok((await f.asyncCli('probe',input)).ok);
  const report=f.report();
  assert.equal(report.reproduction,'passed');
  assert.doesNotMatch(JSON.stringify(report),/127\.0\.0\.1|fixture-seven|private-response/);
  f.control('preflight',isolated);
  assert.equal(f.report().reproduction,undefined);
});

test('HTTP benchmark checks warm-up and five GETs and rejects invalid comparisons',async t=>{
  const f=await project(t,'benchmark --task F7 baseline API');
  const {input,requests}=await local(t);
  const data={...input,fixture:'node24 items=1 cpus=2'};
  f.control('preflight',{...isolated,limits:'different'});
  await assert.rejects(f.asyncCli('baseline',data),/matching runtime/);
  assert.equal(requests.length,0);
  f.control('preflight',isolated);
  const first=await f.asyncCli('baseline',data);
  assert.equal(first.samples,5);
  assert.equal(requests.length,6);
  const second=await f.asyncCli('compare',data);
  assert.equal(second.baselineMedian,first.median);
  assert.equal(second.unit,'ms');
  await assert.rejects(f.asyncCli('compare',{...data,fixture:'different'}),/differs/);
  assert.equal(f.report().benchmark,undefined);
  await assert.rejects(f.asyncCli('measure',{...data,status:401}),/Warm-up/);
});

test('Go comparison uses a stable task baseline, matching command and fixture, and clears failed drafts',async t=>{
  const f=await project(t,'benchmark --task F7 baseline lookup');
  const command="go test ./store -run '^$' -bench '^BenchmarkLookup$' -count=5";
  const go=(numbers,c=command)=>cmd(c,numbers.map(n=>'BenchmarkLookup-2 1000 '+n+' ns/op').join('\n')+'\nPASS\nok pkg');
  const data={kind:'go',fixture:'Go 1.24, synthetic 1k, 2 CPUs'};
  f.control('preflight',isolated);
  assert.ok(!denied(await f.pre(go([110,121,104]))));
  await f.post(go([110,121,104,107,128]));
  const first=f.experiment('baseline',data);
  assert.equal(first.median,110);
  assert.throws(()=>f.experiment('compare',data),/three/);
  await f.post(go([110,121,104,107,128]));
  assert.throws(()=>f.experiment('baseline',data),/already exists/);
  await f.prompt('benchmark --task F7 compare lookup');
  f.log(progress);
  f.control('preflight',isolated);
  await f.post(go([100,120]));
  assert.throws(()=>f.experiment('compare',data),/three/);
  await f.post(go([100,120,110],command+' -cpu=2'));
  assert.throws(()=>f.experiment('compare',data),/differs/);
  await f.post(go([99,103,100,101,105]));
  const comparison=f.experiment('compare',data);
  assert.equal(comparison.baselineMedian,110);
  assert.equal(comparison.overlap,true);
  assert.equal(comparison.median,101);
  assert.equal(comparison.changePercent.toFixed(2),'-8.18');
  assert.ok(f.control('check','Local timing 101 ns/op. Ranges overlap.').ok);
  f.log(complete);
  await f.post(cmd(command,'FAIL pkg',1));
  assert.equal(f.report().benchmark,undefined);
  assert.throws(()=>f.experiment('measure',data),/three/);
  const dir=path.join(f.root,'.cac/runs');
  const saved=readFileSync(path.join(dir,readdirSync(dir).find(n=>n.startsWith('bench-'))),'utf8');
  assert.doesNotMatch(saved,/BenchmarkLookup|synthetic/);
});

test('a successful-looking reply cannot silently skip the experiment handoff',async t=>{
  const f=await project(t,'e2e --task F7 Verify a local flow');
  f.log(progress);
  const stopped=await onEvent(f.root,{cwd:f.root,session_id:'session-0100',hook_event_name:'Stop',last_assistant_message:'Done.'});
  assert.equal(stopped.decision,'block');
  assert.equal(f.report().quality,'handoff');
  f.log({...fields,status:'blocked',remaining:'Isolate the store'});
  assert.ok(f.control('check','The store is unavailable.').ok);
  assert.equal(await onEvent(f.root,{cwd:f.root,session_id:'session-0100',hook_event_name:'Stop',last_assistant_message:'The store is unavailable.'}),undefined);
  assert.equal(f.cli('status',['F7'])[0].status,'blocked');
});

test('implementation probe uses the latest edited revision and failed assertions prevent completion',async t=>{
  const f=await project(t);
  const {input}=await local(t);
  await f.post(cmd());
  await f.post(edit);
  f.control('preflight',isolated);
  await assert.rejects(f.asyncCli('probe',{...input,status:405}),/"ok":false/);
  assert.throws(()=>finalEvidence(f.report(),{...complete,reflection}),/application probe/);
  assert.ok((await f.asyncCli('probe',input)).ok);
  assert.equal(f.report().reproduction,'passed');
  await f.post(edit);
  assert.equal(f.report().reproduction,undefined);
  await assert.rejects(f.asyncCli('probe',input),/preflight/);
});
