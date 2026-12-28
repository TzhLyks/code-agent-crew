import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { onPrompt, onEvent } from '../plugins/code-agent-crew/scripts/run-engine.mjs';
import { assess, inspectBrief } from '../plugins/code-agent-crew/scripts/handoff.mjs';
import { languageIssue } from '../plugins/code-agent-crew/scripts/evidence.mjs';
import { preflight } from '../plugins/code-agent-crew/scripts/preflight.mjs';
import { hasInstructions } from '../plugins/code-agent-crew/scripts/tool-guards.mjs';

const script = name => fileURLToPath(new URL('../plugins/code-agent-crew/scripts/' + name + '.mjs', import.meta.url));
const bash = command => ({ tool_name: 'Bash', tool_input: { command } });
const permission = result => result?.hookSpecificOutput?.permissionDecision;
const role = 'code-agent-crew:reviewer';
const reviewer = { agent_id: 'reader', agent_type: role };
const assigned = { tool_name: 'Agent', tool_use_id: 'launch', tool_input: { subagent_type: role,
  prompt: 'Check the service.\nCrew rules: Keep the service port stable.\n<crew-steps></crew-steps>' } };
const fields = { status:'in progress', done:'Checked handlers', files:'none', checks:'read only', remaining:'inspect runtime' };
const local = { local:'Python 3.14', target:'Python 3.11', dependencies:'different', limits:'unknown', effects:'isolated' };
const ok = { exitCode: 0, stdout: 'validated' };

async function fixture(t, request = '/code-agent-crew:run --task TASK-1 Implement and verify startup') {
  const root = mkdtempSync(path.join(tmpdir(), 'crew fresh repo '));
  t.after(() => rmSync(root, { force:true, recursive:true }));
  const env = { ...process.env, CLAUDE_PROJECT_DIR: root, CLAUDE_CODE_SESSION_ID: 'session-A' };
  const state = { cwd:root, session_id:env.CLAUDE_CODE_SESSION_ID };
  function cli(name, args, input, override) {
    const result = spawnSync(process.execPath, [script(name), ...args], {
      cwd: root, env: { ...env, ...override }, encoding: 'utf8', input: JSON.stringify(input), timeout: 9000
    });
    if (result.status !== 0) throw new Error(result.stderr || result.error?.message);
    return result.stdout.trim() ? JSON.parse(result.stdout) : undefined;
  }
  const run = (args, input, override) => cli('run-control', args, input, override);
  const report = () => run(['report']);
  const event = (hook_event_name, extra) => onEvent(root, { ...state, hook_event_name, ...extra });
  const pre = (command, extra) => event('PreToolUse', { ...bash(command), ...extra });
  const start = (prompt, session_id = state.session_id) => onPrompt(root, { ...state, session_id, prompt });
  const file = name => path.join(root, '.cac', name);
  if (request) await start(request);
  return {root, state, env, file, cli, run, report, event, pre, start};
}

test('a fresh run starts before setup without enabling history, even on real hook input', async t => {
  const f = await fixture(t, null);
  const prompt = text => f.cli('record-request', [], { ...f.state, hook_event_name:'UserPromptSubmit', prompt:text });
  prompt('ordinary prompt');
  assert.ok(!existsSync(f.file('')));
  prompt('/code-agent-crew:run Add a route');
  const card = f.run(['start','ROUTE-3']).card;
  assert.equal(card.created, true);
  assert.ok(existsSync(card.path));
  assert.ok(!existsSync(f.file('history')));
  assert.equal(f.report().task,'ROUTE-3');
  for (const name of ['Read','Write']) {
    assert.equal(permission(await f.event('PreToolUse', { tool_name:name, tool_input:{file_path:card.path} })), undefined);
  }
  assert.equal(permission(await f.pre('cat .cac/tasks/other.md')), 'deny');
  f.run(['log'], fields);
  assert.match(readFileSync(card.path, 'utf8'), /Checked handlers/);
});

test('the legacy card helper binds before the first read and fresh logs recover a missing ID', async t => {
  const f = await fixture(t, '/code-agent-crew:run New task');
  f.cli('task-card', ['create','abc']);
  assert.equal(f.report().task, 'abc');
  assert.equal(permission(await f.pre('cat .cac/tasks/abc.md')), undefined);
  await f.start('/code-agent-crew:run Next task');
  const logged = f.run(['log'], fields);
  assert.match(logged.task, /^task-/);
  assert.ok(existsSync(f.file('tasks/' + logged.task + '.md')));
});

test('the session environment never crosses concurrent tasks or reopens a stopped run', async t => {
  const f = await fixture(t);
  await f.start('/code-agent-crew:run --task TASK-2 Second', 'session-B');
  assert.equal(f.run(['log','TASK-1'], fields).task, 'TASK-1');
  assert.equal(f.run(['report','TASK-1']).task, 'TASK-1');
  const other = { CLAUDE_CODE_SESSION_ID:'session-B' };
  assert.equal(f.run(['report'], undefined, other).task, 'TASK-2');
  assert.throws(() => f.run(['report','session-B']), /mismatch/);
  assert.throws(() => f.run(['log','TASK-2'], fields), /mismatch/);
  assert.throws(() => f.run(['report'], undefined, { CLAUDE_CODE_SESSION_ID:'' }), /Missing session/);
  assert.equal(f.run(['report','session-B'], undefined, { CLAUDE_CODE_SESSION_ID:'' }).task,'TASK-2');
  await f.event('Stop');
  assert.throws(() => f.report(), /No active/);
  assert.equal(f.run(['report'], undefined, other).task,'TASK-2');
});

test('review lifecycle distinguishes pending, missing, blocked and approved without polling', async t => {
  const f = await fixture(t);
  await f.event('PreToolUse', assigned);
  await f.event('SubagentStart', reviewer);
  assert.deepEqual(f.report().reviewStatus.running, ['reviewer']);
  for (const command of ['sleep 45; node run-control.mjs report', 'sleep 60; echo waiting', 'Start-Sleep -Seconds 90']) {
    assert.equal(permission(await f.pre(command)), 'deny');
  }
  assert.equal(permission(await f.pre('sleep 1 && tail -n 4 service.log')), undefined);
  for (let i=0; i<3; i++) assert.equal(permission(await f.pre('node run-control.mjs report')), i === 2 ? 'deny' : undefined);
  await f.event('SubagentStop', { ...reviewer, last_assistant_message:'Reviewed the diff' });
  const status = f.report();
  assert.deepEqual(status.reviewStatus.missingVerdict,['reviewer']);
  assert.deepEqual(status.reviewStatus.running,[]);
  assert.equal(status.agents[1].reportReceived,true);
  assert.equal(permission(await f.pre('node run-control.mjs report')), undefined);
  assert.match(f.run(['check'], 'Ready').reason, /without a valid verdict/);
  const attempt = { ...assigned, tool_use_id:'next' };
  await f.event('PreToolUse', attempt);
  await f.event('PostToolUse',{ ...attempt, tool_response: { content: [{text:'VERDICT: BLOCKED'}] } });
  assert.deepEqual(f.report().reviewStatus.blocked,['reviewer']);
  const last = { ...assigned, tool_use_id:'resolved' };
  await f.event('PreToolUse', last);
  await f.event('PostToolUse',{ ...last, tool_response: { content: [{text:'VERDICT: OK'}] } });
  assert.deepEqual(f.report().reviewStatus.approved,['reviewer']);
});

test('a late synchronous handback supplies a missing verdict for the matching attempt', async t => {
  const f = await fixture(t);
  await f.event('PreToolUse',assigned);
  await f.event('SubagentStart',reviewer);
  await f.event('SubagentStop',reviewer);
  assert.deepEqual(f.report().reviewStatus.missingVerdict,['reviewer']);
  await f.event('PostToolUse',{...assigned,tool_response:{content:[{text:'VERDICT: OK'}]}});
  assert.deepEqual(f.report().reviewStatus.approved,['reviewer']);
});

test('when the registry is terminal and no verdict arrived the coordinator is told to stop waiting', async t => {
  const f = await fixture(t);
  await f.event('PreToolUse',assigned);
  await f.event('SubagentStart',reviewer);
  const decision = await f.event('Stop',{background_tasks:[],last_assistant_message:'Still waiting'});
  assert.equal(decision.decision,'block');
  assert.match(decision.reason,/Do not wait/);
  assert.deepEqual(f.report().reviewStatus.running,[]);
});

test('destructive Git and file operations require confirmation even when chained', async t => {
  const f = await fixture(t);
  for (const command of ['git checkout HEAD -- deploy/values.yml && git status', 'git checkout -- file', 'cd app && git restore .',
    'git -C repo reset --hard HEAD', 'git clean -fd', 'git stash drop', 'rm -rf build', 'kubectl delete pod sample']) {
    assert.equal(permission(await f.pre(command)), 'ask', command);
  }
  for (const command of ['git diff HEAD -- file','git status --short','git checkout -b new','git clean -nd','git show HEAD:main.go']) {
    assert.equal(permission(await f.pre(command)), undefined, command);
  }
  for (const command of ['pkill -f "main.py"', 'ps aux | grep main | xargs -r kill -9','killall server','Stop-Process -Name worker','kill -9 100']) {
    assert.equal(permission(await f.pre(command)), 'deny', command);
  }
  const duplicate = { tool_use_id:'once' };
  for (let i=0;i<2;i++) assert.equal(permission(await f.pre('git restore .',duplicate)),'ask');
  assert.equal(f.report().confirmations,9);
});

test('read-only diagnostics and ordinary checks are allowed, mixed instructions stay reviewable', () => {
  const ticks = String.fromCharCode(96).repeat(3);
  for (const text of ['kubectl logs api --previous', 'kubectl -n demo describe pod api',
    'Run go test ./...', 'Выполните kubectl get events', 'Проверь ' + String.fromCharCode(96) + 'kubectl logs pod' + String.fromCharCode(96),
    ticks + 'bash\nkubectl logs pod\nkubectl describe pod app\n' + ticks, 'git diff', 'helm template . -f values.yml']) {
    assert.equal(assess({}, text),undefined,text);
  }
  for (const text of ['kubectl get secrets -o yaml', 'kubectl logs pod; kubectl delete pod api', 'kubectl exec api -- sh',
    'helm upgrade api .', ticks + 'bash\nkubectl logs pod\nrm -rf data\n' + ticks, 'git checkout HEAD -- file', 'curl -X POST http://localhost']) {
    assert.equal(hasInstructions(text),true,text);
  }
  assert.equal(assess({ revision:1 },'kubectl logs api').code,'review');
});

test('sample business rules and blank fields cannot clear a sensitive review', () => {
  for (const value of ['TODO','N/A','<replace me>','Preserve every legitimate daily event and historical total.']) {
    const prompt = 'Crew rules: ' + value + '\n<crew-steps></crew-steps>';
    assert.ok(inspectBrief({ revision:1 },{subagent_type:role,prompt}).reason);
  }
  assert.ok(inspectBrief({revision:1}, assigned.tool_input).role);
});

test('detect brief embedded language fragments without flagging quoted logs and standalone CJK', () => {
  assert.ok(languageIssue('Могу начать с任何一个 — скажи.'));
  assert.ok(languageIssue('Обзор локального запуска и方向的 диагностики.'));
  assert.ok(languageIssue('слово слово слово слово слово слово'));
  for (const t of ['Проверил API и HTTP 200.', '中文结果正常', 'Используйте перевод «任何一个».',
    '> Вывод и方向的 диагностики', 'Example: ' + String.fromCharCode(96) + 'с任何一个' + String.fromCharCode(96)]) assert.equal(languageIssue(t),false);
});

test('preflight separates read-only diagnostics, shared effects and target equivalence', async t => {
  const f = await fixture(t);
  for (const cmd of ['python main.py','./venv/bin/python main.py --config dev.json','go run ./cmd/server','curl -s -X POST http://localhost','npm start']) {
    assert.equal(permission(await f.pre(cmd)),'deny',cmd);
  }
  assert.equal(permission(await f.pre('go test ./...')),undefined);
  assert.equal(permission(await f.pre('curl http://localhost/health')),undefined);
  f.run(['preflight'], {...local, effects:'read-only'});
  assert.equal(permission(await f.pre('curl -X POST http://localhost')), 'deny');
  assert.throws(()=>preflight({effects:'safe'}),/Expected/);
  const r = f.run(['preflight'],local);
  assert.equal(r.runtime,'different');
  assert.equal(r.comparable,false);
  assert.equal(permission(await f.pre('python main.py')),undefined);
  assert.equal(permission(await f.pre('curl -X POST https://prod.example.test')), 'ask');
  assert.equal(f.run(['check'],'Production parity verified').code,'evidence');
  assert.equal(f.run(['check'],'Local response received. Production remains unverified.').ok,true);
  f.run(['preflight'],{...local,effects:'shared'});
  assert.equal(permission(await f.pre('curl -X POST http://localhost')), 'ask');
  f.run(['preflight'],{...local,effects:'unknown'});
  assert.equal(permission(await f.pre('go run ./cmd/app')), 'deny');
  await f.event('PostToolUse',{tool_name:'Edit',tool_input:{file_path:'main.go'}});
  assert.equal(f.report().preflight,undefined);
});

test('Helm needs the intended values and target chart, YAML parsing alone is insufficient', async t => {
  const f = await fixture(t);
  await f.event('PostToolUse',{tool_name:'Edit',tool_input:{file_path:'deploy/api/values.yml'}});
  assert.deepEqual(f.report().requiredReviews,['reviewer','safety-reviewer']);
  for (const cmd of ['python validate_yaml.py','helm lint .','helm template api repo/chart --version 10 -f app.yml --skip-schema-validation']) {
    await f.event('PostToolUse',{...bash(cmd),tool_response:ok});
    assert.equal(f.run(['check'],'Chart schema validated.').code,'evidence');
  }
  const validation = bash('helm template api repo/chart --version 10 -f app.yml');
  await f.event('PostToolUse',{...validation,tool_response:ok});
  assert.equal(f.report().chartVerified,true);
  await f.event('PostToolUseFailure',validation);
  assert.equal(f.report().chartVerified,false);
});

test('managed startup uses a real owned child, rejects foreign PIDs and cleans up', {timeout:14000}, async t => {
  const f = await fixture(t);
  assert.throws(()=>f.cli('local-process',['run',process.execPath,'-v']),/preflight/);
  f.run(['preflight'],local);
  writeFileSync(path.join(f.root,'worker.js'),'setTimeout(()=>{},6000)');
  const child = spawn(process.execPath,[script('local-process'),'run',process.execPath,'worker.js'],
    {cwd:f.root,env:f.env,windowsHide:true,stdio:['ignore','pipe','pipe']});
  const end = once(child,'exit');
  const [chunk] = await once(child.stdout, 'data');
  const { pid } = JSON.parse(chunk.toString());
  assert.notEqual(pid,process.pid);
  assert.throws(()=>f.cli('local-process',['stop',String(process.pid)]),/No tracked child/);
  assert.throws(()=>f.cli('local-process',['stop',String(pid)],undefined,{CLAUDE_CODE_SESSION_ID:'other'}),/No tracked child/);
  assert.equal(f.cli('local-process',['stop',String(pid)]).state,'exited');
  assert.equal((await end)[0],0);
  assert.ok(!readdirSync(f.file('runs')).some(s=>s.startsWith('child-')));
  assert.throws(()=>f.cli('local-process',['stop',String(pid)]),/No tracked child/);
});

test('a synchronous missing verdict is terminal and permits another review', async t => {
  const f = await fixture(t);
  await f.event('PreToolUse', assigned);
  await f.event('SubagentStart', reviewer);
  await f.event('PostToolUse', { ...assigned, tool_response:{ content:[{text:'Coverage partial'}] } });
  assert.deepEqual(f.report().reviewStatus.missingVerdict,['reviewer']);
  assert.equal(permission(await f.event('PreToolUse', { ...assigned, tool_use_id:'retry' })), undefined);
});

test('only literal control input is exempt from path and command guards', async t => {
  const f = await fixture(t);
  const cmd = "node run-control.mjs check <<'REPLY'\nCard .cac/tasks/TASK-1.md.\nDo not use git checkout HEAD -- file.\nREPLY";
  assert.equal(permission(await f.pre(cmd)), undefined);
  assert.equal(permission(await f.pre(cmd + '\ncat .cac/tasks/OTHER.md')), 'deny');
  assert.equal(permission(await f.pre(cmd + '\ngit restore .')), 'ask');
  assert.equal(permission(await f.pre("bash <<'SCRIPT'\ngit restore .\nSCRIPT")), 'ask');
  const ps = "@'\nCard .cac/tasks/TASK-1.md.\n'@ | node run-control.mjs check";
  assert.equal(permission(await f.pre(ps, {tool_name:'PowerShell'})),undefined);
});
