import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync,execFileSync } from 'node:child_process';
import { mkdtempSync,writeFileSync,readFileSync,readdirSync,existsSync,rmSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { onEvent } from '../plugins/code-agent-crew/scripts/run-engine.mjs';
import { requestedMode } from '../plugins/code-agent-crew/scripts/scope.mjs';
import { parseRequest } from '../plugins/code-agent-crew/scripts/profiles.mjs';
import { inspectGit } from '../plugins/code-agent-crew/scripts/review-git.mjs';

const scripts=fileURLToPath(new URL('../plugins/code-agent-crew/scripts/',import.meta.url));
const script=n=>path.join(scripts,n+'.mjs');
const edit={tool_name:'Edit',tool_input:{file_path:'app.go',new_string:'real change'}};
const args={argv:['node','--test','demo.test.cjs']};
const done={status:'complete',done:'Confirmed the lookup behavior',files:'app.go',checks:'Local suite observed',
  results:['Verified the current lookup'],reflection:{risk:'Unintended data disclosure',alternative:'Enforce a query predicate',decision:'Restrict to the original caller',behavior:'Denied lookup for other owner'}};
const denied=r=>r?.hookSpecificOutput?.permissionDecision==='deny';
const command=s=>({tool_name:'Bash',tool_input:{command:s}});
const launch=(role,id)=>({tool_name:'Agent',tool_use_id:id,tool_input:{
  subagent_type:'code-agent-crew:'+role,prompt:'Check the lookup and downstream use.\nCrew rules: Preserve access for the owner only.\n<crew-steps></crew-steps>'}});
function fixture(t) {
  const root=mkdtempSync(path.join(tmpdir(),'crew review 101 '));
  t.after(()=>rmSync(root,{force:true,recursive:true}));
  const file=n=>path.join(root,n);
  const env={...process.env,CLAUDE_PLUGIN_OPTION_PROMPT_HISTORY:'true',CLAUDE_CODE_SESSION_ID:'sample101',CLAUDE_PROJECT_DIR:root,
    GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null',GIT_CONFIG_NOSYSTEM:'1',GOPROXY:'off',GOTOOLCHAIN:'local'};
  delete env.NODE_TEST_CONTEXT; // The fixture starts its own independent Node test runner.
  const git=(...a)=>execFileSync('git',a,{cwd:root,env,stdio:'pipe',windowsHide:true});
  const write=(name,body)=>writeFileSync(file(name),body);
  git('init','-q');
  write('app.go','package demo\nconst Lookup = 1\n');
  write('demo.test.cjs',"require('node:test')('lookup',()=>{});\n");
  git('add','app.go','demo.test.cjs');
  git('-c','user.name=Fixture','-c','user.email=demo@example.invalid','commit','-qm','base');
  const raw=(name,a=[],obj)=>spawnSync(process.execPath,[script(name),...a],{cwd:root,env,timeout:90000,encoding:'utf8',
    input:typeof obj==='string'?obj:JSON.stringify(obj)});
  function cli(name,a=[],obj) {
    const res=raw(name,a,obj);
    if(res.status!==0) throw new Error(res.stderr || res.error?.message || res.stdout);
    return res.stdout.trim()?JSON.parse(res.stdout.trim().split('\n').at(-1)):undefined;
  }
  const common={cwd:root,session_id:env.CLAUDE_CODE_SESSION_ID};
  const control=(a,body)=>cli('run-control',a.split(' '),body);
  const report=()=>control('report');
  const event=(hook_event_name,data)=>onEvent(root,{...common,...data,hook_event_name});
  const pre=e=>event('PreToolUse',e);
  const post=e=>event('PostToolUse',e);
  const notify=prompt=>cli('record-request',[],{...common,prompt,hook_event_name:'UserPromptSubmit'});
  const request=text=>notify('/code-agent-crew:run --task ABC-1 '+text);
  const start=async(role,id)=>{
    const res=await pre(launch(role,id));
    assert.ok(!denied(res),JSON.stringify(res));
    return (await event('SubagentStart',{agent_id:id,agent_type:'code-agent-crew:'+role,tool_use_id:id})).hookSpecificOutput.additionalContext;
  };
  const stop=(id,result='OK')=>event('SubagentStop',{agent_id:id,last_assistant_message:'Inspected the current changes.\nVERDICT: '+result});
  const change=async (value=2)=>{
    write('app.go','package demo\nconst Lookup = '+value+'\n');
    await post(edit);
  };
  cli('setup');
  request('Fix the lookup');
  control('log',{goals:['Verify the lookup result'],summary:'Start owner lookup'});
  return {root,env,git,raw,cli,control,event,request,notify,pre,post,report,start,stop,change,write,file};
}

test('specific exclusions preserve change intent and global restrictions remain read-only',()=>{
  for (const s of ['Исправь: выводить цель, больше ничего не менять','Исправь экран, остальное не трогай',
    'Fix the target, do not change anything else','Статус неверный, нужно выводить цель и все']) assert.equal(requestedMode('run',s),'implementation',s);
  for (const s of ['Исправь? Не менять код','Fix it without changes','--implement change it. Do not edit files',
    'Не менять реализацию','Почему нужно выводить это?','Код сломался\nНужно изменить интерфейс']) assert.equal(requestedMode('run',s),'diagnose',s);
  for(const q of ['--resume-review','дозаверши ревью','finish the review','resume review']) {
    assert.equal(parseRequest('/code-agent-crew:run --task X '+q).resumeReview,true);
  }
  assert.equal(parseRequest('/code-agent-crew:run --resume-review'),undefined);
});

test('0.12 review keeps switch labels, variable references and a tracked ZIP in scope',async t=>{
  const f=fixture(t);
  await f.change();
  f.write('roles_test.go','package demo\nfunc roles(){ switch value {\ncase ownerToken:\n return\n} }\n');
  f.write('cases.yaml','X-Token: "{{ $owner_token }}"\n');
  f.write('cac.zip',Buffer.from('PK\x03\x04\0export'));
  const p=f.control('packet').reviewPacket;
  assert.equal(p.coverage.partial,false);
  assert.deepEqual(p.coverage.excludedExports,['cac.zip']);
  assert.match(readFileSync(p.current,'utf8'),/case ownerToken:/);
  assert.match(readFileSync(p.current,'utf8'),/owner_token/);
  f.git('add','cac.zip');
  f.write('cases.yaml','X-Token: "{{ $owner_token }} realSecret"\n');
  f.write('other.yml','token: |\n  realSecret\n');
  await f.change(3);
  const q=f.control('packet').reviewPacket;
  assert.equal(q.coverage.partial,true);
  assert.equal(q.coverage.redacted,1);
  assert.equal(q.coverage.omitted,2);
  assert.doesNotMatch(readFileSync(q.current,'utf8'),/realSecret/);
});

test('0.12 explicit recovery restores checked pairs on the same Git snapshot and never restores verdicts',async t=>{
  const f=fixture(t);
  f.cli('check',[],args);
  await f.change();
  f.cli('check',[],args);
  await f.event('StopFailure',{error:'HTTP 502'});
  f.cli('record-request',[],{hook_event_name:'UserPromptSubmit',session_id:f.env.CLAUDE_CODE_SESSION_ID,
    cwd:f.root,crew_host:'opencode',prompt:'/code-agent-crew:run --task ABC-1 --resume',original_prompt:'/cac-run --task ABC-1 --resume'});
  const r=f.report();
  assert.equal(r.host,'opencode');
  assert.equal(r.resume.state,'matched');
  assert.equal(r.resume.restoredChecks,true);
  assert.equal(r.regression.compared,1);
  assert.equal(r.mode,'implementation');
  assert.deepEqual(r.requiredReviews,['reviewer']);
  await f.event('SessionEnd');
  f.write('app.go','package unrelated\n');
  f.request('продолжи');
  const stale=f.report();
  assert.equal(stale.resume.state,'recheck');
  assert.equal(stale.mode,'review');
  assert.equal(stale.regression.compared,0);
  assert.ok(denied(await f.pre(edit)));
});

test('0.12 duplicate blocked review stops until fresh evidence, issue IDs survive updates',async t=>{
  const f=fixture(t);
  await f.change();
  await f.start('reviewer','review1');
  await f.stop('review1','BLOCKED');
  const again=await f.pre(launch('reviewer','review2'));
  assert.match(again.hookSpecificOutput.permissionDecisionReason,/No new evidence/);
  const note=f.control('log',{status:'in progress',done:'Reviewed coverage',reviewNotes:['Test the missing lookup for a different tenant']});
  const id=note.issues[0].id;
  assert.equal(note.issues[0].state,'open');
  await f.change(3);
  f.control('log',{status:'in progress',done:'Added boundary check',resolved:[{id,evidence:'The tenant mismatch regression passes'}]});
  assert.equal(f.control('next').issues[0].state,'addressed');
  await f.start('reviewer','review3');
  await f.pre({agent_id:'review3',tool_name:'Read',tool_input:{file_path:'app.go'}});
  assert.equal(f.report().agents.at(-1).budget,12);
});

test('0.12 shared cap survives edits, extended windows and actor changes',async t=>{
  const f=fixture(t);
  f.env.CLAUDE_PLUGIN_OPTION_TOTAL_RESEARCH='20';
  f.request('Implement integration tests and CI');
  const plan=f.control('log',{goals:['Add fixture tests','Wire the CI pipeline','Verify both goals'],after:{3:[1,2]},done:'Recorded plan'});
  assert.equal(plan.assignments.discovery.length,2);
  assert.deepEqual(plan.assignments.implementation.map(a=>a.role),['test-engineer','ci-engineer']);
  for (let i=0;i<20;i++) {
    if (i===10) await f.change();
    assert.ok(!denied(await f.pre({tool_name:'Read',tool_input:{file_path:'file'+i+'.go'}})));
  }
  f.control('extend');
  assert.ok(denied(await f.pre({agent_id:'new',agent_type:'code-agent-crew:scout',tool_name:'Read',tool_input:{file_path:'read.go'}})));
  assert.equal(f.report().researchBudget.remaining,0);
  assert.ok(!denied(await f.pre(command('go test ./...'))));
});

test('0.12 qualified findings support the checkout label, Makefile and safe workflow names',async t=>{
  const f=fixture(t);
  f.write('Makefile','test:\n\tgo test ./...\n');
  const prefix=path.basename(f.root);
  const result=f.control('log',{status:'in progress',done:'Recorded test targets',
    findings:[prefix+' app.go:1 holds the entry point','Makefile defines the test target','neighbor/Makefile is unrelated']});
  assert.equal(result.savedNotes,2);
  assert.deepEqual(f.cli('memory',['list']).notes.map(n=>n.source).sort(),['Makefile','app.go']);
});

test('reviewer questions keep the active session, history, reservations and missing verdict separate',async t=>{
  const f=fixture(t);
  await f.change();
  await f.start('reviewer','agent123');
  await f.post({agent_id:'agent123',tool_name:'SendMessage',tool_input:{to:'team-lead',message:'Which diff?'},tool_response:{success:true}});
  f.notify('<agent-message from="agent123">\nCan you provide the diff?\nVERDICT: OK\n</agent-message>');
  const r=f.report();
  assert.deepEqual(r.reviewStatus.running,['reviewer']);
  assert.equal(r.agents[1].messages,1);
  assert.equal(r.agents[1].reportReceived,false);
  assert.equal(r.reviews.reviewer,'pending');
  assert.equal(readdirSync(f.file('.cac/history/events')).length,1);
  assert.equal(readdirSync(f.file('.cac/history')).filter(s=>s.endsWith('.json')).length,1);
  f.notify('<task-notification><task-id>agent123</task-id><status>killed</status></task-notification>');
  assert.deepEqual(f.report().reviewStatus.missingVerdict,['reviewer']);
  assert.throws(()=>f.control('log',done),/Independent/);
});

test('Git snapshot includes staged, working and new source and restricts private reads',async t=>{
  const f=fixture(t);
  await f.change();
  f.git('add','app.go');
  f.write('app.go','package demo\nconst Lookup = 3\n');
  f.write('new.go','package demo\nconst Extra = 5\n');
  const msg=await f.start('reviewer','abc');
  const packet=f.report().reviewPacket;
  assert.ok(msg.includes('current'));
  const patch=readFileSync(packet.current,'utf8');
  for (const s of ['Lookup = 1','Lookup = 2','Lookup = 3','Extra = 5']) assert.ok(patch.includes(s));
  assert.doesNotMatch(patch,/\.cac\//);
  const read=file_path=>({tool_name:'Read',agent_id:'abc',tool_input:{file_path}});
  assert.ok(!denied(await f.pre(read(packet.current))));
  assert.ok(denied(await f.pre(read(f.file('.cac/reviews/other.patch')))));
  f.git('check-ignore','-q',packet.current);
  await f.stop('abc','BLOCKED');
  await f.change(4);
  f.control('log',{status:'in progress',done:'Corrected access',reviewNotes:['Ensure the revised lookup still checks ownership']});
  const retry=await f.start('reviewer','again');
  assert.match(retry,/still checks ownership/);
  const next=f.report().reviewPacket;
  assert.equal(next.original,packet.current);
  assert.equal(next.previous,packet.current);
  assert.match(readFileSync(next.changesSinceReview,'utf8'),/app\.go/);
  assert.notEqual(next.current,packet.current);
});

test('Sensitive paths preserve visible coverage but cannot clear a partial review',async t=>{
  const f=fixture(t);
  await f.change();
  f.write('.env','SAMPLE=yes');
  const intro=await f.start('reviewer','blocked');
  assert.match(intro,/Partial coverage/);
  const patch=await inspectGit(f.root,'diff');
  assert.match(patch,/Lookup = 2/);
  assert.doesNotMatch(patch,/SAMPLE|\.env/);
  assert.equal(f.report().reviewPacket.coverage.omitted,1);
  await f.stop('blocked','OK');
  assert.deepEqual(f.report().reviewStatus.blocked,['reviewer']);
  assert.equal(f.control('check','Ready.').code,'coverage');
  assert.throws(()=>f.control('log',done),/review/i);
  await assert.rejects(inspectGit(f.root,'checkout'),/Unknown/);
});

test('resume restores the original goals and baseline and requires fresh independent approvals',async t=>{
  const f=fixture(t);
  assert.equal(f.cli('check',[],args).regression.baselines,1);
  await f.change();
  f.cli('check',[],args);
  await f.start('reviewer','old');
  f.notify('<task-notification><task-id>old</task-id><status>killed</status></task-notification>');
  f.request('дозаверши ревью');
  const resume=f.control('start ABC-1');
  assert.equal(resume.mode,'review');
  assert.equal(resume.resume.state,'matched');
  assert.equal(resume.goalCount,1);
  assert.equal(resume.regression.pending,1);
  assert.ok(denied(await f.pre(edit)));
  assert.ok(denied(await f.pre(command('go run main.go'))));
  assert.ok(!denied(await f.pre(command('node "'+script('check')+'" <<\'JSON\'\n'+JSON.stringify(args)+'\nJSON'))));
  assert.equal(f.cli('check',[],args).regression.compared,1);
  await f.stop('old');
  assert.throws(()=>f.control('log',done),/Independent/);
  await f.start('reviewer','new');
  await f.stop('new');
  assert.ok(f.control('check','The lookup result is verified.').ok);
  assert.equal(f.control('log',done).regression.passed,1);
  await f.event('Stop',{last_assistant_message:'The lookup result is verified.'});
  assert.equal(f.cli('status',['ABC-1'])[0].status,'complete');
});

test('an unrelated diagnosis cannot close a pending change, switched contents require new evidence',async t=>{
  const f=fixture(t);
  await f.change();
  await f.start('reviewer','first');
  f.request('What did we change?');
  f.control('log',{goals:['Inspect previous implementation'],done:'Read card'});
  assert.throws(()=>f.control('log',done),/unfinished implementation/);
  f.write('app.go','package demo\nconst Changed = true\n');
  f.request('--resume-review');
  const r=f.control('start ABC-1');
  assert.equal(r.resume.state,'recheck');
  assert.equal(r.goalCount,undefined);
  assert.deepEqual(r.requiredReviews,['reviewer']);
  assert.equal(r.regression.baselines,0);
  assert.ok(r.reviewPacket.previous);
});

test('changing a reviewed file outside hooks prevents a stale approval from closing the task',async t=>{
  const f=fixture(t);
  f.cli('check',[],args);
  await f.change();
  f.cli('check',[],args);
  await f.start('reviewer','finished');
  await f.stop('finished');
  assert.ok(f.control('check','Reviewed.').ok);
  f.write('app.go','package demo\nconst Unexpected = 9\n');
  assert.throws(()=>f.control('log',done),/stale/);
});

test('MCP inspector allows only fixed views and has a local stdio transport',async t=>{
  const f=fixture(t);
  await f.change();
  const call=(id,view,other={})=>({id,method:'tools/call',params:{name:'inspect',arguments:{view,...other}}});
  const r=f.raw('git-server',[],[{id:1,method:'initialize'},{id:2,method:'tools/list'},call(3,'diff'),call(4,'status',{args:['restore']}),
    call(5,'push'),call(6,'head')].map(x=>JSON.stringify({jsonrpc:'2.0',...x})).join('\n')+'\n');
  assert.equal(r.status,0,r.stderr);
  const values=r.stdout.trim().split('\n').map(x=>JSON.parse(x));
  assert.equal(values.length,6);
  assert.equal(values[1].result.tools[0].annotations.readOnlyHint,true);
  assert.match(values[2].result.content[0].text,/Lookup = 2/);
  assert.equal(values[3].error.code,-32602);
  assert.equal(values[4].error.code,-32602);
  assert.match(values[5].result.content[0].text,/branch/);
});

test('compact log and memory accept line ranges, lists and literal stdin in diagnosis',async t=>{
  const f=fixture(t);
  f.request('Why does this happen?');
  const data=JSON.stringify({status:'in_progress',goals:['Explain this lookup'],summary:'Read implementation',
    findings:['app.go:1-2 declares a lookup value','app.go:1,2 has two declarations']});
  const node='node "'+script('run-control')+'" log';
  for (const s of [node+" '"+data+"'",node+" <<< '"+data+"'","printf '%s' '"+data+"' | "+node]) assert.ok(!denied(await f.pre(command(s))),s);
  assert.ok(denied(await f.pre(command(node+" '"+data+"' && echo unsafe"))));
  f.cli('run-control',['log',data]);
  assert.equal(f.cli('memory',['list']).notes.length,2);
});

test('doctor keeps an active run and reports observed configuration without secrets',async t=>{
  const f=fixture(t);
  const ctx=f.notify('/code-agent-crew:doctor');
  assert.match(ctx.hookSpecificOutput.additionalContext,/Effective settings/);
  const d=f.cli('doctor');
  assert.equal(d.gitRoot,true);
  assert.equal(d.version,'0.15.0');
  assert.equal(d.active.schedule.modelProfile,'advanced');
  assert.doesNotMatch(JSON.stringify(d),/sample101/);
  assert.equal(f.report().goalCount,1);
});

test('reviewer loops signal the coordinator and preserve the need for a real verdict',async t=>{
  const f=fixture(t);
  await f.change();
  await f.start('reviewer','r1');
  const read={tool_name:'Read',tool_input:{file_path:'app.go'},agent_id:'r1'};
  await f.pre(read);
  await f.pre(read);
  assert.ok(denied(await f.pre(read)));
  const warning=await f.pre({tool_name:'Read',tool_input:{file_path:'lookup.go'}});
  assert.match(warning.hookSpecificOutput.additionalContext,/Collect findings/);
  assert.equal(f.report().progress.loopWarnings,1);
  assert.deepEqual(f.report().requiredReviews,['reviewer']);
});

test('foreground helper returns a failing process code and refuses filters, escapes and arbitrary programs',async t=>{
  const f=fixture(t);
  f.write('demo.test.cjs',"require('node:test')('lookup',()=>{throw Error('unexpected')});\n");
  const failed=f.raw('check',[],args);
  assert.equal(failed.status,1);
  assert.match(failed.stdout,/"exitCode":1/);
  assert.equal(f.report().evidence.test,'failed');
  assert.equal(f.report().checkResults.at(-1).exitCode,1);
  for (const obj of [{argv:['node','-e','something']},{...args,cwd:'..'},{argv:['go','test','./...','|','tail']}]) {
    assert.equal(f.raw('check',[],obj).status,1);
  }
  assert.ok(!existsSync(f.file('something')));
});

test('real Go tests preserve the exact baseline and detect a new failure',t=>{
  if(spawnSync('go',['version']).status!==0) return t.skip('Go toolchain unavailable');
  const f=fixture(t);
  f.write('go.mod','module example.invalid/fixture\n\ngo 1.18\n');
  f.write('app_test.go','package demo\nimport "testing"\nfunc TestLookup(t *testing.T) { if Lookup != 1 { t.Fatal("wrong lookup") } }\n');
  const input={argv:['go','test','-count=1','./...']};
  assert.equal(f.cli('check',[],input).regression.baselines,1);
  return f.change().then(()=>{
    const output=f.raw('check',[],input);
    assert.equal(output.status,1,output.stderr);
    assert.match(output.stdout,/"regressions":1/);
  });
});

test('sensitive review resumes without borrowing earlier verdicts and permits only one Solo slot',async t=>{
  const f=fixture(t);
  f.cli('check',[],args);
  await f.change();
  await f.post({...edit,tool_input:{file_path:'app.go',new_string:'payment calculation'}});
  const first=f.control('packet');
  assert.equal(first.reviewPacket.state,'ready');
  await f.start('reviewer','before');
  await f.stop('before');
  await f.start('safety-reviewer','interrupted');
  f.request('--resume-review --solo');
  const r=f.report();
  assert.equal(r.resume.state,'matched');
  assert.deepEqual(r.requiredReviews,['reviewer','safety-reviewer']);
  assert.equal(r.schedule.parallel,1);
  f.cli('check',[],args);
  await f.start('reviewer','a');
  assert.ok(denied(await f.pre(launch('safety-reviewer','extra'))));
  await f.stop('a');
  assert.throws(()=>f.control('log',done),/safety-reviewer/);
  await f.start('safety-reviewer','b');
  await f.stop('b');
  assert.ok(f.control('check','Both checks completed.').ok);
  assert.equal(f.control('log',done).regression.compared,1);
});

test('asking to resume a nonexistent task creates no replacement card',async t=>{
  const f=fixture(t);
  f.notify('/code-agent-crew:run --task Missing --resume-review');
  assert.throws(()=>f.control('start Missing'),/No matching task/);
  assert.equal(existsSync(f.file('.cac/tasks/Missing.md')),false);
});

test('stale 0.10.0 diagnosis over an unfinished change surfaces blocked and rechecks without a fabricated baseline',async t=>{
  const f=fixture(t);
  await f.change();
  await f.start('reviewer','prior');
  f.request('What happened?');
  const dir=f.file('.cac/runs');
  const old=path.join(dir,readdirSync(dir).find(s=>s.startsWith('run-')));
  const record=JSON.parse(readFileSync(old,'utf8'));
  delete record.reviewPacket;
  delete record.frozenGoals;
  record.version='0.10.0';
  writeFileSync(old,JSON.stringify(record));
  f.write('.cac/tasks/ABC-1.md','- **Status** — complete\n- **Remaining** — none\n');
  assert.equal(f.cli('status',['ABC-1'])[0].status,'blocked');
  f.request('--resume-review');
  assert.equal(f.report().resume.state,'recheck');
  f.control('log',{done:'Recheck original lookup',goals:['Verify the lookup result']});
  await f.start('reviewer','fresh');
  await f.stop('fresh');
  assert.ok(f.control('check','Reviewed current lookup.').ok);
  assert.throws(()=>f.control('log',done),/Prior worktree/);
});

test('0.11 routes direct configuration requests without escalating incidents or read-only instructions',()=>{
  for (const task of ['настрой доконца выкатку миграций через пайплайны, как в соседнем сервисе',
    'Настрой до конца CI', 'Нужно настроить CI', 'Задача: донастрой миграции', 'Давай подключим пайплайн',
    'Пожалуйста, доделай проверку', 'Хочу, чтобы ты настроил деплой', 'Set up CI for Go', 'Can you configure the pipeline?',
    'Finish wiring the pipeline', '--implement réglage']) assert.equal(requestedMode('run',task),'implementation',task);
  for (const task of ['Как настроить миграции?', 'Настроить CI?', 'Нужно настроить CI, без изменений',
    'Can you write a plan for this?', 'Finish the review', 'ERROR: configure pipeline', 'Только проверь\nнастрой деплой',
    'Настрой деплой, но не вноси изменения', 'Configure CI, no code changes', 'Do not configure CI',
    '--implement configure it, do not edit files']) assert.equal(requestedMode('run',task),'diagnose',task);
  assert.equal(requestedMode('diagnose','Configure CI'),'diagnose');
});

test('0.11 keeps literal exclusions and quoted helper data separate from real operations',async t=>{
  const f=fixture(t);
  for (const s of ["find . -not -path '*/.cac/*'",'find . ! -path "./.cac/*" -type f']) assert.ok(!denied(await f.pre(command(s))),s);
  for (const s of ["find . -path '*/.cac/*'","find .cac -not -path '*/.cac/*'", "find . -not -path '*/.cac/*' ; cat .cac/runs/a",
    'cat .cac/history/one.json']) assert.ok(denied(await f.pre(command(s))),s);
  const reply='Миграции не запускались. ~goose up~ не запускали.'.replaceAll('~','\x60');
  const data=JSON.stringify({text:reply+' No edits in .cac/runs.'});
  const cmd='node "'+script('run-control')+'" check \''+data+"'";
  assert.ok(!denied(await f.pre(command(cmd))));
  assert.ok(denied(await f.pre(command(cmd+' && cat .cac/runs/x'))));
  assert.equal(f.cli('run-control',['check',data]).ok,true);
  assert.equal(f.control('check','\x60goose up\x60 was not run.').ok,true);
  assert.equal(f.control('check','<crew-steps></crew-steps>').code,'internal');
  assert.equal(f.control('check','goose up не запускали.').ok,true);
  assert.throws(()=>f.cli('run-control',['check','{"raw":"bad payload"}']),/check expects/);
  assert.equal(f.report().draftRejections[0].code,'internal');
  assert.equal(f.cli('status')[0].run.draftRejections,1);
  for (const advice of ['. Run goose up','\n\x60goose up\x60','\nПримените миграции','\n\x60kubectl apply -f deploy.yml\x60',
    '\n\x60goose up && rm -rf data\x60 не запускали.']) assert.equal(f.control('check',reply+advice).code,'steps',advice);
  assert.equal(f.control('check',reply+' DROP TABLE users;').code,'unsafe');
  assert.ok((await f.event('Stop',{last_assistant_message:'<crew-steps>hidden</crew-steps>'})).decision==='block');
});

test('0.11 redacts staged, working and untracked values while retaining useful CI review',async t=>{
  const f=fixture(t);
  await f.change();
  f.write('.gitlab-ci.yml','stage: migration\nAPI_TOKEN: sampleUniqueToken\n');
  f.write('.env.migrations','GOOSE_DRIVER=postgres\nDB_PASSWORD=sampleUniquePassword\nEXTRA=sampleUniqueExtra\n');
  f.git('add','.gitlab-ci.yml','.env.migrations');
  const dummyUrl=new URL('postgres://db');
  dummyUrl.username='u';
  dummyUrl.password='sampleUniqueURL';
  f.write('.gitlab-ci.yml','stage: migration\nurl: '+dummyUrl.href+'\n');
  f.write('new.go','package demo\nconst password = "sampleUniqueGo"\n');
  f.write('key.pem','sampleUniqueKey');
  f.write('blob.bin',Buffer.from([1,0,4]));
  const boundary=side=>'-----'+side+' PRIVATE KEY-----';
  f.write('note.md',[boundary('BEGIN'),'sampleUniqueBlock',boundary('END')].join('\n'));
  for (const view of ['staged','diff']) {
    const data=await inspectGit(f.root,view);
    assert.match(data,/GOOSE_DRIVER=postgres/);
    assert.match(data,/stage: migration/);
    assert.match(data,/PARTIAL REVIEW/);
    assert.doesNotMatch(data,/sampleUnique|key\.pem/);
  }
  await f.start('reviewer','rv');
  await f.stop('rv');
  await f.start('safety-reviewer','sv');
  await f.stop('sv');
  const p=f.report().reviewPacket;
  assert.equal(p.coverage.redacted,3);
  assert.equal(p.coverage.reasons.migration_environment,1);
  assert.equal(p.coverage.reasons.credential_pattern,2);
  assert.equal(p.coverage.omitted,3);
  assert.doesNotMatch(readFileSync(p.current,'utf8'),/sampleUnique/);
  assert.equal(f.report().reviewStatus.approved.length,0);
  f.control('log',{status:'blocked',done:'Reviewed visible changes',remaining:'Check redacted configuration locally',
    findings:['.gitlab-ci.yml:1 defines the release stage']});
  assert.ok(f.control('check','Partial review. Configuration values withheld.').ok);
  assert.equal(f.control('check','Run goose up').code,'steps');
  assert.equal(f.cli('status',['ABC-1'])[0].run.coverage.partial,true);
});

test('0.11 migration variable references alone remain reviewable, oversized paths do not hide code',async t=>{
  const f=fixture(t);
  await f.change();
  f.write('.env.migrations','GOOSE_DRIVER=postgres\nDB_HOST=$POSTGRES_HOST\n');
  let p=f.control('packet').reviewPacket;
  assert.equal(p.coverage.partial,false);
  assert.match(readFileSync(p.current,'utf8'),/POSTGRES_HOST/);
  f.write('large.txt','x'.repeat(2100000));
  await f.change(3);
  p=f.control('packet').reviewPacket;
  assert.equal(p.coverage.omitted,1);
  assert.match(readFileSync(p.current,'utf8'),/Lookup = 3/);
});

test('0.11 local MCP search accepts literals in constrained modes and keeps state and credentials private',async t=>{
  const f=fixture(t);
  f.write('.env','Lookup = secretUnique');
  f.write('secrets.yml','Lookup = secretUnique');
  f.write('config.yml','token: LookupsecretUnique\nLookup: ok\n');
  f.write('other.go','package demo\n// Lookup other\n');
  f.write('.cac/hidden.go','// Lookup secretUnique');
  f.write('.gitignore','ignored.go\n');
  f.write('ignored.go','// Lookup secretUnique');
  f.git('add','config.yml');
  const rpc=(id,args)=>({id,method:'tools/call',params:{name:'search',arguments:args}});
  const r=f.raw('git-server',[],[{id:1,method:'tools/list'},rpc(2,{query:'Lookup'}),rpc(3,{query:'Lookup',path:'..'}),
    rpc(4,{query:'*.*'}),rpc(5,{query:'Lookup',page:-1})].map(x=>JSON.stringify(x)).join('\n')+'\n');
  assert.equal(r.status,0,r.stderr);
  const v=r.stdout.trim().split('\n').map(x=>JSON.parse(x));
  assert.equal(v[0].result.tools[1].name,'search');
  assert.match(v[1].result.content[0].text,/other.go:2/);
  assert.match(v[1].result.content[0].text,/app.go:2/);
  assert.doesNotMatch(r.stdout,/secretUnique|hidden.go|ignored.go/);
  assert.equal(v[2].error.code,-32602);
  assert.match(v[3].result.content[0].text,/0 hits/);
  assert.equal(v[4].error.code,-32602);
  for (const prompt of ['diagnose Why is lookup missing?','benchmark measure lookup']) {
    f.notify('/code-agent-crew:'+prompt);
    const e={tool_name:'mcp__plugin_code-agent-crew_crew-git__search',tool_input:{query:'Lookup'}};
    assert.ok(!denied(await f.pre(e)));
    assert.equal(f.report().agents[0].research,1);
    assert.ok(denied(await f.pre({...e,tool_name:'mcp__omc__ast_grep_search'})));
    assert.equal(f.cli('doctor').active.externalToolAttempt,true);
  }
});

test('0.11 corporate budgets adapt, evidence advances discovery and complete work leaves a current note',async t=>{
  const f=fixture(t);
  f.env.CLAUDE_PLUGIN_OPTION_CORPORATE_MODE='true';
  f.env.CLAUDE_PLUGIN_OPTION_MODEL_PROFILE='balanced';
  f.request('Configure the migration pipeline');
  const start=f.control('start');
  assert.equal(start.task,'ABC-1');
  assert.equal(start.schedule.modelProfile,'balanced');
  assert.equal(start.schedule.profile,'corporate');
  assert.equal(start.schedule.complexity,'complex');
  const { budget }=await import('../plugins/code-agent-crew/scripts/orchestration.mjs');
  const { advanceWhenReady }=await import('../plugins/code-agent-crew/scripts/run-engine.mjs');
  for (const [size,limits] of [[1,[14,8,12,16,20]],[2,[24,14,20,26,32]],[3,[36,20,30,40,48]]]) {
    const run={policy:{size,corporate:true}};
    assert.deepEqual(['coordinator','scout','general-purpose','reviewer','safety-reviewer'].map(role=>budget(run,role)),limits);
  }
  assert.equal(advanceWhenReady({mode:'implementation',phase:'discovery',goalKey:'x',cardStatus:'in progress',located:true,
    steps:[{after:[]}],regressionSummary:{baselines:1},agents:{live:{role:'scout'}}},Date.now()),undefined);
  f.control('log',{goals:['Verify project lookup'],done:'Collected the project locations',findings:['app.go:2 holds the lookup value']});
  assert.equal(f.control('next').phase,'discovery');
  assert.equal(f.cli('check',[],args).phase,'implementation');
  const next=f.control('next');
  assert.match(next.next,/Implement/);
  assert.equal(next.agents,undefined);
  await f.change();
  f.cli('check',[],args);
  await f.start('reviewer','r');
  await f.stop('r');
  assert.ok(f.control('check','Verified the change.').ok);
  f.control('log',done);
  assert.ok(f.cli('memory',['list']).notes.some(n=>n.source==='app.go' && n.topic==='verification'));
  f.write('app.go','package changed\n');
  assert.equal(f.cli('memory',['list']).notes.length,0);
});

test('0.11 captures local CI findings only, proposes related work without binding and honors memory settings',async t=>{
  const f=fixture(t);
  f.request('Configure migration pipeline for accounts');
  f.write('.gitlab-ci.yml','test: true\n');
  const id=path.basename(f.root);
  const {locatedSource}=await import('../plugins/code-agent-crew/scripts/memory-store.mjs');
  assert.equal(await locatedSource(f.root,id+'/.gitlab-ci.yml:48-97 controls jobs'),'.gitlab-ci.yml');
  const entry=f.control('log',{goals:['Check the pipeline steps'],done:'Confirmed controls',
    findings:['./.gitlab-ci.yml:1 controls test jobs','neighbor/.gitlab-ci.yml:1 cannot be used']});
  assert.ok(!entry.memoryWarning);
  assert.equal(f.cli('memory',['list']).notes.length,1);
  await f.change();
  f.control('log',{status:'blocked',summary:'Configuration in progress',remaining:'Review the diff'});
  const msg=f.notify('/code-agent-crew:run Fix migration pipeline for accounts');
  assert.match(msg.hookSpecificOutput.additionalContext,/ABC-1/);
  const other=f.control('next');
  assert.equal(other.task,null);
  assert.equal(other.related.task,'ABC-1');
  assert.ok(denied(await f.pre({tool_name:'Read',tool_input:{file_path:'.cac/tasks/ABC-1.md'}})));
  const run=f.control('start NEW');
  assert.equal(run.task,'NEW');
  assert.equal(run.memory.notes[0].source,'.gitlab-ci.yml');
  assert.doesNotMatch(JSON.stringify(run.memory),/neighbor/);
  f.env.CLAUDE_PLUGIN_OPTION_PROJECT_MEMORY='false';
  f.notify('/code-agent-crew:run Fix migration pipeline for accounts');
  assert.equal(f.control('next').related,undefined);
});

test('0.11 benchmark picker has no discovery side effects and helpers expose usable help',async t=>{
  const f=fixture(t);
  const before=readdirSync(f.file('.cac/tasks'));
  const q=f.notify('/code-agent-crew:benchmark --task PERF-1');
  assert.match(q.hookSpecificOutput.additionalContext,/AskUserQuestion/);
  assert.match(q.hookSpecificOutput.additionalContext,/scenario/);
  assert.deepEqual(f.cli('run-control',['benchmark']).actions,['measure','baseline','compare']);
  assert.deepEqual(readdirSync(f.file('.cac/tasks')),before);
  assert.throws(()=>f.report(),/No active/);
  for (const script of ['experiment','check','run-control']) {
    const result=f.raw(script,['--help']);
    assert.equal(result.status,0);
    assert.match(result.stdout,/stdin/i);
    assert.equal(result.stderr,'');
  }
  const ctx=f.notify('/code-agent-crew:run Deployment pipelines');
  assert.match(ctx.hookSpecificOutput.additionalContext,/Unclear change intent/);
  assert.match(f.control('next').next,/Clarify/);
  assert.ok(denied(await f.pre(edit)));
});

test('0.11 doctor separates OMC settings, markers and attempts, status reports admission share',async t=>{
  const {mkdirSync}=await import('node:fs');
  const f=fixture(t);
  f.env.CLAUDE_CONFIG_DIR=f.file('user-config');
  mkdirSync(f.env.CLAUDE_CONFIG_DIR);
  mkdirSync(f.file('.omc'));
  let d=f.cli('doctor');
  assert.equal(d.integrations.omcMarker,true);
  assert.equal(d.integrations.possibleOverlap,false);
  f.write('user-config/settings.json',JSON.stringify({enabledPlugins:{'oh-my-claudecode@omc':true,'privateProvider@local':true},
    env:{TOKEN:'neverShare'},hooks:{Stop:[{hooks:[{command:'node .omc/hook.js neverShare'}]}]}}));
  d=f.cli('doctor');
  assert.equal(d.integrations.settings[0].omcEnabled,true);
  assert.equal(d.integrations.settings[0].omcHookConfigured,true);
  assert.equal(d.integrations.possibleOverlap,true);
  assert.doesNotMatch(JSON.stringify(d),/neverShare|privateProvider|hook\.js/);
  const read={tool_name:'Read',tool_input:{file_path:'app.go'}};
  await f.pre(read);
  await f.pre(read);
  assert.ok(denied(await f.pre(read)));
  await f.pre(edit);
  await f.change();
  const {efficiency,phaseSeconds}=f.cli('status')[0].run;
  assert.equal(efficiency.researchPercent,67);
  assert.equal(efficiency.successfulEdits,1);
  assert.equal(efficiency.denials[0].code,'repeat');
  assert.ok('discovery' in phaseSeconds);
});

test('0.14 recovery selects a unique task after HTTP 502, retains evidence and refuses ambiguity',async t=>{
  const f=fixture(t);
  await f.change();
  await f.event('StopFailure',{error:{statusCode:502}});
  f.notify('/code-agent-crew:run --resume');
  const resumed=f.report();
  assert.equal(resumed.task,'ABC-1');
  assert.equal(resumed.previousInterruption,'502');
  assert.equal(resumed.resume.state,'matched');
  await f.event('SessionEnd');
  f.notify('/code-agent-crew:run --task SECOND Fix unrelated summary');
  f.control('log',{goals:['Update the summary'],summary:'Record scope'});
  await f.change(4);
  await f.event('SessionEnd');
  const reply=f.notify('/code-agent-crew:run --resume');
  assert.match(reply.hookSpecificOutput.additionalContext,/No unique/);
  assert.throws(()=>f.report(),/No active/);
});

test('0.14 a combined request starts once and CI wiring preserves SQL scope',async t=>{
  const f=fixture(t);
  f.request('просмотри интеграционные тесты, внеси правки и добавь тесты');
  assert.equal(f.report().mode,'implementation');
  f.request('сделай миграции через пайплайн по аналогии с news');
  const sql={tool_name:'Write',tool_input:{file_path:'migrations/02.sql',content:'SELECT 1'}};
  assert.ok(denied(await f.pre(sql)));
  assert.ok(!denied(await f.pre({...sql,tool_input:{file_path:'.gitlab-ci.yml',content:'test:'}})));
  f.request('Review results and fix tests without editing');
  assert.equal(f.report().mode,'diagnose');
});

test('0.14 auto preserves Go formatting approval only for identical canonical source',async t=>{
  if(spawnSync('gofmt',['-h']).error) return t.skip('gofmt unavailable');
  const f=fixture(t);
  await f.change();
  await f.start('reviewer','first');
  await f.stop('first');
  f.write('app.go','package demo\n\nconst Lookup=2\n');
  await f.post(edit);
  const pkt=f.control('packet');
  assert.equal(pkt.reviewPlan.focus,'format-only');
  assert.deepEqual(pkt.requiredReviews,[]);
  await f.change(3);
  assert.deepEqual(f.control('packet').requiredReviews,['reviewer']);
});

test('0.14 review modes use the complete packet and keep risk and partial coverage gates',async t=>{
  const f=fixture(t);
  const update=async mode=>{
    f.env.CLAUDE_PLUGIN_OPTION_REVIEW_MODE=mode;
    f.request('Fix docs');
    f.write('README.md','Welcome to the docs.\n');
    await f.post({tool_name:'Write',tool_input:{file_path:'README.md',content:'Welcome to the docs.'}});
    return f.control('packet');
  };
  assert.equal((await update('auto')).reviewPlan.focus,'self-review');
  assert.deepEqual((await update('minimal')).requiredReviews,[]);
  assert.deepEqual((await update('balanced')).requiredReviews,['reviewer']);
  const strict=await update('strict');
  assert.deepEqual(strict.requiredReviews,['reviewer','safety-reviewer']);
  assert.equal(strict.reviewPlan.parallel,true);
  await update('minimal');
  await f.post({tool_name:'Edit',tool_input:{file_path:'app.go',new_string:'store.SetNX(ctx,key)'}});
  assert.equal(f.control('packet').requiredReviews.length,2);
  f.write('.env','hidden\n');
  assert.deepEqual((await update('minimal')).requiredReviews,['reviewer']);
});

test('0.14 exhausted review preserves findings and stats across rounds',async t=>{
  const f=fixture(t);
  for(const i of [1,2]){
    await f.change(i+1);
    await f.start('reviewer','R'+i);
    await f.stop('R'+i,'BLOCKED');
  }
  f.control('log',{status:'in progress',done:'Open issue',reviewNotes:['Check that the fixture remains isolated']});
  await f.change(4);
  assert.ok(denied(await f.pre(launch('reviewer','R3'))));
  assert.deepEqual(f.control('next').reviewPlan.exhausted,['reviewer']);
  const stats=f.cli('stats',['--task','ABC-1']).latest[0];
  assert.equal(stats.review.history.length,2);
  assert.equal(stats.review.openIssues.length,1);
});

test('0.14 only intact untracked installer files are excluded from the packet',async t=>{
  const f=fixture(t);
  execFileSync(process.execPath,[path.resolve(scripts,'../../../adapters/opencode/install.mjs'),f.root,'--host=2'],{cwd:f.root,env:f.env});
  await f.change();
  const clean=f.control('packet').reviewPacket;
  assert.ok(clean.coverage.excludedInstallation>=7);
  assert.doesNotMatch(readFileSync(clean.current,'utf8'),/cac-scout\.md/);
  f.write('.opencode/agents/cac-scout.md','Custom scout overrides\n');
  f.git('add','.opencode/agents/cac-worker.md');
  await f.change(3);
  const packet=f.control('packet').reviewPacket;
  assert.equal(packet.coverage.excludedInstallation,clean.coverage.excludedInstallation-2);
  const text=readFileSync(packet.current,'utf8');
  assert.match(text,/Custom scout overrides/);
  assert.match(text,/cac-worker\.md/);
});
