import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { onEvent, onPrompt } from '../plugins/code-agent-crew/scripts/run-engine.mjs';
import { prepareState } from '../plugins/code-agent-crew/scripts/state.mjs';
import { classify } from '../plugins/code-agent-crew/scripts/research.mjs';

const plugin = fileURLToPath(new URL('../plugins/code-agent-crew/', import.meta.url));
const hooks = JSON.parse(readFileSync(path.join(plugin, 'hooks/hooks.json'))).hooks;
const session = 'test-session';
const start = '/code-agent-crew:run --task API-123 --swarm Fix a bug';
const denied = r => r?.hookSpecificOutput?.permissionDecision === 'deny';
const bash = command => ({ tool_name: 'Bash', tool_input: { command } });
const read = file_path => ({ tool_name: 'Read', tool_input: { file_path } });
const edit = file_path => ({ tool_name: 'Edit', tool_input: { file_path } });

async function fixture(t, active = true) {
  const root = mkdtempSync(path.join(tmpdir(), 'crew project-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  await prepareState(root, { setup: true });
  writeFileSync(path.join(root, '.cac/tasks/API-123.md'), '# Example\nStatus: in progress');
  function cli(script, args = [], event, options = {}) {
    const result = spawnSync(process.execPath, [path.join(plugin, 'scripts', script + '.mjs'), ...args], {
      cwd: root, input: JSON.stringify(event), encoding: 'utf8',
      env: { ...process.env, CLAUDE_CODE_SESSION_ID: '', CLAUDE_PROJECT_DIR: root, ...options }
    });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.startsWith('{') || result.stdout.startsWith('[') ? JSON.parse(result.stdout) : result.stdout;
  }
  const base = { session_id: session, cwd: root };
  const event = (hook_event_name, extra) => onEvent(root, { ...base, hook_event_name, ...extra });
  const pre = (tool, extra) => event('PreToolUse', { ...tool, ...extra });
  const prompt = text => onPrompt(root, { ...base, prompt: text });
  const report = () => cli('run-control', ['report', session]);
  if (active) await prompt(start);
  return { root, cli, event, pre, prompt, report, base };
}

test('inactive sessions and non-run commands leave tools alone', async t => {
  const { root, prompt, pre, event } = await fixture(t, false);
  for (const text of ['normal prompt', '/code-agent-crew:status', '/code-agent-crew:review', '/code-agent-crew:verify']) {
    await prompt(text);
    assert.equal(await pre(read('.cac/thinking.md')), undefined);
  }
  assert.equal(await event('PreCompact'), undefined);
  assert.equal(readdirSync(path.join(root, '.cac')).includes('runs'), false);
  await prompt(start);
  assert.equal(await pre(read('.cac/thinking.md'), { session_id: 'other' }), undefined);
  await prompt('unrelated next request');
  assert.equal(await pre(read('.cac/thinking.md')), undefined);
});

test('explicit exports, unselected cards, transcript paths and broad state reads are denied', async t => {
  const { pre, report } = await fixture(t);
  for (const tool of [
    bash('cd app && cat .cac/context.md && cat .cac/thinking.md'),
    bash("sed -n '1,240p' .cac/diff.md"), bash('cat .cac/tasks/*.md'),
    read('C:\\repo\\.repo-crew\\tasks\\other.md'), read('.go-crew/history/old.json'),
    read('/repo/.cac/runs/session-private.json'), bash('cat ~/.claude/projects/a/session.jsonl'),
    { tool_name: 'Grep', tool_input: { path: './.cac', pattern: 'history' } },
    { tool_name: 'Glob', tool_input: { pattern: '**/.cac/**' } },
    edit('.cac/tasks/not-my-task.md')
  ]) assert.equal(denied(await pre(tool)), true, JSON.stringify(tool));
  assert.equal(report().agents[0].blocked, 10);
  for (const tool of [read('.cac/context.md'), read('.cac/tasks/API-123.md'), bash('git diff -- src'), edit('.cac/tasks/API-123.md'),
    bash("rg --glob '!**/.cac/**' symbol ."), bash('grep -R --exclude-dir=.cac key .'), read('docs/diff.md')]) {
    assert.equal(denied(await pre(tool)), false);
  }
});

test('third matching read is blocked, retries are idempotent, only real tool edits reset', async t => {
  const { pre, event, report } = await fixture(t);
  const lookup = bash('cd my-app && git log --all --oneline');
  const first = { tool_use_id: 'first' };
  await pre(lookup, first);
  await pre(lookup, first);
  await pre(bash('git  log --all --oneline'));
  for (const id of ['third', 'third']) assert.ok(denied(await pre(lookup, { tool_use_id: id })));
  assert.equal(report().agents[0].blocked, 1);
  await event('PostToolUse', edit('.cac/tasks/API-123.md'));
  await event('PostToolUseFailure', edit('main.go'));
  assert.ok(denied(await pre(lookup)));
  const written = { ...edit('main.go'), tool_use_id: 'write' };
  await event('PostToolUse', written);
  await event('PostToolUse', written);
  assert.ok(!denied(await pre(lookup)));
  assert.equal(report().agents[0].edits, 1);
  assert.equal(report().agents[0].editedFiles, 1);
  assert.equal(report().agents[0].denials.repeat, 2);
  assert.equal(report().agents[0].failures, 1);
});

test('default limit, warning, one extension and phase transition', async t => {
  const { cli, pre, report } = await fixture(t);
  for (let i = 1; i <= 30; i++) {
    const r = await pre(bash('cd ./app && grep -R key' + i + ' .'));
    assert.ok(!denied(r));
    if (i === 24) assert.match(r.hookSpecificOutput.additionalContext, /80%/);
  }
  assert.ok(denied(await pre(read('another.go'))));
  for (const tool of [edit('main.go'), read('.cac/tasks/API-123.md'), bash('cd repo && go test ./...')]) {
    assert.ok(!denied(await pre(tool)));
  }
  cli('run-control', ['extend', session]);
  for (let i = 0; i < 5; i++) assert.ok(!denied(await pre(read('extra' + i))));
  assert.ok(denied(await pre(read('extra5'))));
  assert.throws(() => cli('run-control', ['extend', session]), /already used/);
  cli('run-control', ['start', session, 'API-123']);
  assert.ok(denied(await pre(read('extra6'))));
  cli('run-control', ['phase', session, 'implementation']);
  assert.ok(!denied(await pre(read('extra6'))));
  assert.throws(() => cli('run-control', ['phase', session, 'discovery']), /rewind/);
  assert.equal(report().agents[0].research, 36);
  assert.equal(report().agents[0].checks, 1);
});

test('concurrent subagents have separate budgets, checkpoints survive compaction, status shows time', async t => {
  const { pre, event, report, cli } = await fixture(t);
  const worker = i => ({ agent_id: 'scout' + i, agent_type: 'code-agent-crew:scout' });
  await Promise.all([1, 2].map(i => event('SubagentStart', worker(i))));
  await Promise.all(Array.from({ length: 12 }, (_, i) => pre(read('source' + i), worker(1 + i % 2))));
  await event('SubagentStop', worker(1));
  const tool = read('repeated.go');
  await pre(tool);
  await pre(tool);
  const checkpoint = await event('PreCompact', { trigger: 'auto' });
  assert.match(checkpoint, /API-123/);
  assert.deepEqual(report().checkpoint.pending, ['scout']);
  const restore = await event('SessionStart', { source: 'compact' });
  assert.match(restore.hookSpecificOutput.additionalContext, /discovery/);
  assert.ok(denied(await pre(tool)));
  assert.ok(!denied(await pre(tool, worker(2))));
  await event('SubagentStop', worker(2));
  await event('Stop');
  assert.equal(await pre(read('.cac/thinking.md')), undefined);
  const [card] = cli('status', ['API-123']);
  assert.equal(card.run.endReason, 'Stop');
  assert.equal(card.status, 'in progress');
  assert.equal(card.run.compactions, 1);
  assert.ok(card.run.elapsedSeconds >= 0);
  assert.deepEqual(card.run.agents.map(a => a.research).sort(), [2, 6, 7]);
});

test('reviewer receives independent instructions and biased delegation is rejected', async t => {
  const { pre, event } = await fixture(t);
  const agent_type = 'code-agent-crew:reviewer';
  const brief = prompt => ({ tool_name: 'Agent', tool_input: { subagent_type: agent_type, prompt } });
  assert.ok(denied(await pre(brief('Flag only if the code contradicts the documented rule.'))));
  assert.ok(!denied(await pre(brief('Check whether changing logged_at affects monthly payouts.'))));
  const result = await event('SubagentStart', { agent_id: 'r1', agent_type });
  assert.match(result.hookSpecificOutput.additionalContext, /independently/);
});

test('registered hook processes accept real input shapes and protect metric privacy', async t => {
  const { cli, base, root } = await fixture(t, false);
  const options = { CLAUDE_PLUGIN_OPTION_RESEARCH_BUDGET: '5' };
  function dispatch(hook_event_name, fields = {}) {
    const event = { ...base, hook_event_name, ...fields };
    const handler = hooks[hook_event_name].at(-1).hooks[0];
    const script = path.basename(handler.args[0], '.mjs');
    return cli(script, [], event, options);
  }
  dispatch('UserPromptSubmit', { prompt: start + ' sensitive prompt' });
  for (let i = 0; i < 5; i++) dispatch('PreToolUse', bash('rg secret-symbol-' + i));
  dispatch('UserPromptSubmit', { prompt: '<task-notification><task-id>42</task-id></task-notification>' });
  assert.ok(denied(dispatch('PreToolUse', read('sixth'))));
  dispatch('PreCompact');
  assert.match(dispatch('SessionStart', { source: 'compact' }).hookSpecificOutput.additionalContext, /API-123/);
  dispatch('PostToolUse', { ...edit('private.go'), tool_response: 'sensitive code' });
  dispatch('StopFailure', { error: 'api_error' });
  const dir = path.join(root, '.cac/runs');
  const files = readdirSync(dir).filter(f => f.endsWith('.json'));
  assert.equal(files.length, 1);
  const saved = readFileSync(path.join(dir, files[0]), 'utf8');
  assert.doesNotMatch(saved, /sensitive|secret-symbol|private\.go|test-session/);
  assert.equal(JSON.parse(saved).endReason, 'StopFailure');
  const [card] = cli('status', ['API-123']);
  assert.equal(card.run.agents[0].denials.budget, 1);
  assert.equal(card.run.agents[0].editedFiles, 1);
  assert.equal(dispatch('PreToolUse', read('.cac/diff.md')), '');
});

test('automatic names bind via the helper, completed runs archive separately', async t => {
  const { prompt, cli, event, pre, root } = await fixture(t, false);
  await prompt('/code-agent-crew:run Fix something');
  cli('run-control', ['start', session, 'API-123']);
  assert.ok(!denied(await pre(read('.cac/tasks/API-123.md'))));
  await event('SessionEnd');
  await prompt(start);
  await event('Stop');
  assert.equal(readdirSync(path.join(root, '.cac/runs')).filter(f => f.endsWith('.json')).length, 2);
});

test('shell classification handles Go and other project checks', () => {
  for (const cmd of ['go test -count=1 ./...', 'cd src && npm test', 'cargo check', 'python -m pytest', 'make lint', 'go vet ./...']) {
    assert.equal(classify(bash(cmd)), 'check', cmd);
  }
  for (const cmd of ['git blame main.go', 'sed -n "2,3p" file', 'rg key', 'Get-Content README.md', 'git show HEAD']) {
    assert.equal(classify(bash(cmd)), 'research', cmd);
  }
});

test('a nested working directory shares the Git root run until a checkout boundary', async t => {
  const { root, cli, base } = await fixture(t);
  const sub = path.join(root, 'integration');
  mkdirSync(path.join(root, '.git'));
  mkdirSync(sub);
  const options = { CLAUDE_PROJECT_DIR: sub };
  const input = { ...base, cwd: sub, hook_event_name: 'PreToolUse', ...read('../.cac/thinking.md') };
  assert.ok(denied(cli('run-hook', [], input, options)));
  assert.equal(cli('status', ['API-123'], undefined, options)[0].run.agents[0].blocked, 1);
  mkdirSync(path.join(sub, '.git'));
  assert.equal(cli('run-hook', [], input, options), '');
  assert.deepEqual(cli('status', [], undefined, options), []);
});

const launch = (prompt, subagent_type = 'code-agent-crew:reviewer') => ({
  tool_name: 'Agent', tool_input: { prompt, subagent_type }
});

function notify(f, prompt) {
  return f.cli('record-request', [], { ...f.base, hook_event_name: 'UserPromptSubmit', prompt });
}

const failure = (id, tool, code) => '<task-notification>\n<task-id>' + id + '</task-id>\n<tool-use-id>' + tool +
  '</tool-use-id>\n<status>failed</status>\n<summary>Agent failed: API Error: ' + code +
  ' (sensitive details)</summary>\n</task-notification>';

test('a single run survives three coordinator stops, preserves budgets and counts late results', async t => {
  const f = await fixture(t);
  const scout = { agent_id: 'first', agent_type: 'code-agent-crew:scout' };
  const writer = { agent_id: 'second', agent_type: 'general-purpose' };
  const reviewer = { agent_id: 'last', agent_type: 'code-agent-crew:reviewer' };
  const phase = name => f.cli('run-control', ['phase', session, name]);
  await f.event('SubagentStart', scout);
  await f.pre(read('main.go'), scout);
  await f.pre(read('main.go'), scout);
  await f.event('Stop'); // older client, registry unavailable
  assert.ok(denied(await f.pre(read('main.go'), scout)));
  assert.ok(denied(await f.pre(read('.cac/thinking.md'), scout)));
  await f.event('SubagentStop', scout);
  phase('implementation');
  await f.event('SubagentStart', writer);
  await f.event('Stop', { background_tasks: [{ type: 'subagent', status: 'running', id: 'second' }] });
  await f.event('PostToolUse', { ...writer, ...edit('service.go') });
  notify(f, '<agent-message from="second">\n[Subagent hand-back] Ready</agent-message>');
  phase('verification');
  await f.pre(bash('go test ./...'));
  phase('review');
  await f.event('SubagentStart', reviewer);
  await f.event('Stop', { background_tasks: [{ type: 'subagent', status: 'running' }] });
  await f.event('SubagentStop', reviewer);
  assert.equal(f.report().waitStops, 3);
  await f.event('Stop', { background_tasks: [] });
  const { run } = f.cli('status', ['API-123'])[0];
  assert.equal(run.totals.records, 1);
  assert.equal(run.totals.waitStops, 3);
  assert.deepEqual(run.totals.phases, ['discovery', 'implementation', 'verification', 'review']);
  assert.equal(run.totals.edits, 1);
  assert.equal(run.totals.checks, 1);
  assert.equal(run.totals.blocked, 2);
  assert.equal(run.agents.length, 4);
  assert.equal(run.endReason, 'Stop');
  assert.equal(readdirSync(path.join(f.root, '.cac/runs')).filter(x => x.endsWith('.json')).length, 1);
});

test('registry covers startup races, shell waits and final closure', async t => {
  const f = await fixture(t);
  await f.event('Stop', { background_tasks: [{ type: 'shell', status: 'running' }] });
  await f.event('Stop', { background_tasks: [{ type: 'subagent', status: 'running' }] });
  assert.equal(f.report().waitStops, 2);
  await f.event('Stop', { background_tasks: [{ type: 'shell', status: 'completed' }] });
  assert.equal(await f.pre(read('.cac/diff.md')), undefined);
});

test('reject missing, empty and header-only briefs for both tool names', async t => {
  const f = await fixture(t);
  for (const prompt of [undefined, '', '   ', 'Working language: English.', '...', 'TODO']) {
    assert.ok(denied(await f.pre(launch(prompt, 'general-purpose'))));
  }
  assert.ok(denied(await f.pre({ tool_name: 'Task', tool_input: { description: 'Title only' } })));
  assert.equal(f.report().agents[0].denials.brief, 7);
  assert.ok(!denied(await f.pre(launch('Проверь даты в истории', 'general-purpose'))));
});

test('observed gateway failure and manual resume do not launch a duplicate reviewer', async t => {
  const f = await fixture(t);
  const reviewer = { agent_id: 'reviewer-id', agent_type: 'code-agent-crew:reviewer' };
  await f.event('SubagentStart', reviewer);
  await f.event('Stop');
  const notice = failure(reviewer.agent_id, 'call-a', '502');
  notify(f, notice);
  notify(f, notice);
  notify(f, failure('unknown', 'call-spoof', '503'));
  notify(f, '<task-notification>\n<task-id>reviewer-id</task-id>\n<summary>Agent "Review" was resumed by the user</summary>\n</task-notification>');
  assert.ok(denied(await f.pre(launch('Review the original diff again'))));
  await f.event('Stop');
  notify(f, '<agent-message from="reviewer-id">\n[Subagent hand-back] done</agent-message>');
  await f.event('Stop');
  const { run } = f.cli('status', ['API-123'])[0];
  assert.equal(run.gateway.length, 1);
  assert.equal(run.gateway[0].code, '502');
  assert.equal(run.retries.length, 0);
  assert.equal(run.totals.resumes, 1);
  assert.equal(run.agents[1].outcome, 'reported');
  assert.equal(run.agents[0].denials.retry, 1);
  assert.doesNotMatch(JSON.stringify(run), /sensitive details|reviewer-id|call-a/);
});

test('retry limit is enforced per phase and role even on duplicate hook delivery', async t => {
  const f = await fixture(t);
  const input = launch('Review the changed code');
  const failure = { ...input, error: 'HTTP 503', tool_use_id: 'op-1' };
  await f.event('PostToolUseFailure', failure);
  await f.event('PostToolUseFailure', failure);
  assert.ok(!denied(await f.pre(input, { tool_use_id: 'op-2' })));
  assert.ok(!denied(await f.pre(input, { tool_use_id: 'op-2' })));
  await f.event('PostToolUseFailure', { ...failure, tool_use_id: 'op-2', error: 'API Error: 429' });
  assert.ok(denied(await f.pre(input, { tool_use_id: 'op-3' })));
  assert.ok(!denied(await f.pre(launch('Fix the tests', 'general-purpose'))));
  assert.equal(f.report().retries.length, 1);
  assert.equal(f.report().gateway.length, 2);
  f.cli('run-control', ['phase', session, 'implementation']);
  assert.ok(!denied(await f.pre(input)));
});

test('zero retry setting and subagent StopFailure leave the parent in control', async t => {
  const f = await fixture(t);
  const worker = { agent_id: 'writer', agent_type: 'general-purpose' };
  await f.event('SubagentStart', worker);
  await f.event('StopFailure', { ...worker, error: 'server_error', error_details: 'HTTP 502' });
  const attempt = { ...f.base, hook_event_name: 'PreToolUse', ...launch('Implement changes', 'general-purpose') };
  assert.ok(denied(f.cli('run-hook', [], attempt, { CLAUDE_PLUGIN_OPTION_GATEWAY_RETRIES: '0' })));
  assert.ok(!denied(await f.pre(edit('main.go'))));
  assert.equal(f.report().gateway[0].code, '502');
});

test('log appends fixed fields with a live UTC timestamp and preserves the header', async t => {
  const f = await fixture(t);
  const fields = {
    status: 'in progress', done: 'scout finished', files: 'none',
    checks: 'none', remaining: 'review', timestamp: '2000-01-01'
  };
  const before = Date.now();
  const { loggedAt } = f.cli('run-control', ['log', session], fields);
  assert.ok(Date.parse(loggedAt) >= before && Date.parse(loggedAt) <= Date.now());
  const file = path.join(f.root, '.cac/tasks/API-123.md');
  const text = readFileSync(file, 'utf8');
  assert.ok(text.startsWith('# Example'));
  assert.ok(text.includes('### ' + loggedAt + ' — discovery'));
  assert.doesNotMatch(text, /2000-01-01/);
  assert.equal(f.cli('status', ['API-123'])[0].remaining, 'review');
  assert.throws(() => f.cli('run-control', ['log', session], { ...fields, remaining: '' }), /Missing entry/);
  assert.equal(readFileSync(file, 'utf8'), text);
});

test('status merges old fragments without double counting overlapping wall time', async t => {
  const f = await fixture(t, false);
  const dir = path.join(f.root, '.cac/runs');
  mkdirSync(dir);
  for (const [i, start, end, phase] of [[1, 1, 11, 'discovery'], [2, 5, 15, 'implementation'], [3, 25, 33, 'review']]) {
    const id = '00000000-0000-4000-8000-00000000000' + i;
    const row = {
      schema: 1, task: 'API-123', id, startedAt: start * 1000, endedAt: end * 1000, phase,
      endReason: 'Stop', phases: [{ at: start * 1000, phase }], compactCount: 0,
      agents: { coordinator: { startedAt: start * 1000, role: 'coordinator', editedFiles: 0, calls: i } }
    };
    writeFileSync(path.join(dir, 'run-' + id + '.json'), JSON.stringify(row));
  }
  const summary = f.cli('status', ['API-123'])[0].run.totals;
  assert.equal(summary.legacyRecords, 3);
  assert.equal(summary.calls, 6);
  assert.equal(summary.observedSeconds, 22);
  assert.equal(summary.gapSeconds, 10);
  assert.equal(f.cli('status')[0].run.elapsedSeconds, 22);
});
