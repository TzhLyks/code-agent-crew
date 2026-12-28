import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scripts = fileURLToPath(new URL('../plugins/code-agent-crew/scripts/', import.meta.url));

function project(t, setting = 'true') {
  const root = mkdtempSync(path.join(tmpdir(), 'cac test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = name => path.join(root, name);
  const read = name => readFileSync(file(name), 'utf8');
  function write(name, content) {
    mkdirSync(path.dirname(file(name)), { recursive: true });
    writeFileSync(file(name), content);
  }
  function run(script, args = [], event) {
    const result = spawnSync(process.execPath, [path.join(scripts, script + '.mjs'), ...args], {
      env: { ...process.env, CLAUDE_PLUGIN_OPTION_PROMPT_HISTORY: setting || undefined, CLAUDE_CODE_SESSION_ID: '', CLAUDE_PROJECT_DIR: root },
      input: JSON.stringify(event), encoding: 'utf8', cwd: root
    });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout && JSON.parse(result.stdout);
  }
  const card = (...args) => run('task-card', args);
  const prompt = text => run('record-request', [], {
    hook_event_name: 'UserPromptSubmit', session_id: 'session', prompt: text, cwd: file('nested')
  });
  return { file, read, write, run, card, prompt };
}

test('history needs explicit opt-in even after setup or an upgrade', t => {
  for (const mode of [null, 'false', 'yes']) {
    const { file, read, write, run, prompt } = project(t, mode);
    write('.cac/history/old.json','{}');
    assert.equal(run('setup').promptHistory, false);
    assert.deepEqual(run('doctor').promptHistory, {configured:false,ready:false});
    prompt('private request');
    prompt('<agent-message>private handback</agent-message>');
    prompt('/code-agent-crew:run --task ABC Fix a handler');
    assert.equal(run('stats',['--task','ABC']).latest[0].task,'ABC');
    assert.equal(read('.cac/history/old.json'),'{}');
    assert.deepEqual(readdirSync(file('.cac/history')).sort(), ['.gitignore','old.json']);
  }
});

test('setup ignores new local state and preserves custom Git rules', t => {
  const {file, read, write, run} = project(t);
  assert.equal(spawnSync('git',['init','-q'],{cwd:file('.')}).status,0);
  write('.cac/.gitignore','custom');
  run('setup');
  run('setup');
  write('.cac/context.md','fixture project map');
  assert.equal(read('.cac/.gitignore'),'custom\n*\n');
  assert.equal(spawnSync('git',['status','--porcelain','--untracked-files=all'],{cwd:file('.'),encoding:'utf8'}).stdout,'');
});

test('opted-in setup separates prompts from agent events', t => {
  const { file, read, run, prompt } = project(t);
  assert.equal(prompt('before setup'), '');
  assert.equal(existsSync(file('.cac')), false);
  assert.equal(run('setup').base, file('.cac'));
  run('setup');
  assert.equal(read('.cac/history/.gitignore'), '*.json\nevents/\n');
  assert.equal(read('.cac/tasks/.gitignore'), '*.md\n');
  assert.equal(prompt('test 123').hookSpecificOutput.hookEventName, 'UserPromptSubmit');
  prompt('<task-notification><task-id>1</task-id></task-notification>');
  prompt('<agent-message from="scout">[Subagent hand-back] OK</agent-message>');
  const names = readdirSync(file('.cac/history')).filter(name => name.endsWith('.json'));
  assert.equal(names.length, 1);
  assert.equal(JSON.parse(read('.cac/history/' + names[0])).prompt, 'test 123');
  assert.equal(readdirSync(file('.cac/history/events')).length, 2);
  assert.deepEqual(readdirSync(file('.')), ['.cac']);
});

test('run without setup creates a private card and leaves history disabled', t => {
  const { file, card, prompt, read } = project(t);
  assert.equal(card('find', '007').exists, false);
  assert.equal(existsSync(file('.cac')), false);
  assert.deepEqual(card('create', '007.md'), {
    path: file('.cac/tasks/007.md'), exists: false, created: true
  });
  assert.equal(read('.cac/tasks/.gitignore'), '*.md\n');
  assert.equal(prompt('still private'), '');
  assert.equal(existsSync(file('.cac/history')), false);
});

for (const legacy of ['.repo-crew', '.go-crew']) {
  test('setup preserves ' + legacy + ' cards, history, notes and custom ignores', t => {
    const { file, read, write, card, run, prompt } = project(t);
    write(legacy + '/context.md', 'personal notes');
    write(legacy + '/tasks/ABC-42.md', 'previous result');
    write(legacy + '/tasks/.gitignore', 'private/');
    write(legacy + '/history/old.json', '{}');
    prompt('before upgrade');
    assert.equal(card('find', 'ABC-42').path, file(legacy + '/tasks/ABC-42.md'));
    assert.equal(existsSync(file('.cac')), false);
    assert.equal(run('setup').migratedFrom, legacy);
    assert.equal(existsSync(file(legacy)), false);
    assert.equal(read('.cac/context.md'), 'personal notes');
    assert.equal(read('.cac/history/old.json'), '{}');
    assert.equal(read('.cac/tasks/.gitignore'), 'private/\n*.md\n');
    assert.equal(card('create', 'ABC-42').exists, true);
    assert.equal(read('.cac/tasks/ABC-42.md'), 'previous result');
    assert.equal(card('find', 'ABC-42').path, file('.cac/tasks/ABC-42.md'));
    prompt('after upgrade');
    assert.equal(readdirSync(file('.cac/history')).filter(n => n.endsWith('.json')).length, 3);
  });
}

test('multiple existing roots keep distinct cards and prefer .cac on collisions', t => {
  const { file, write, card, run, read, prompt } = project(t);
  write('.go-crew/tasks/001.md', 'first');
  write('.repo-crew/tasks/001.md', 'second');
  write('.repo-crew/tasks/002.md', 'legacy only');
  write('.repo-crew/history/old.json', '{}');
  write('.cac/tasks/001.md', 'latest');
  run('setup');
  assert.equal(card('find', '001').path, file('.cac/tasks/001.md'));
  assert.equal(card('create', '002').path, file('.repo-crew/tasks/002.md'));
  assert.equal(card('create', '003').path, file('.cac/tasks/003.md'));
  assert.equal(read('.go-crew/tasks/001.md'), 'first');
  assert.equal(read('.repo-crew/tasks/001.md'), 'second');
  prompt('new prompt');
  assert.deepEqual(readdirSync(file('.repo-crew/history')), ['old.json']);
  assert.equal(readdirSync(file('.cac/history')).filter(n => n.endsWith('.json')).length, 1);
});

test('creating a new task upgrades previous state without losing the original', t => {
  const { write, read, card, file } = project(t);
  write('.repo-crew/tasks/007.md', 'saved');
  assert.equal(card('create', '008').path, file('.cac/tasks/008.md'));
  assert.equal(read('.cac/tasks/007.md'), 'saved');
  assert.equal(existsSync(file('.repo-crew')), false);
});

test('reject invalid names before migrating anything', t => {
  const { file, write, card } = project(t);
  write('.repo-crew/context.md', 'old map');
  for (const name of ['../escape', 'NUL', 'file.txt', '-flag']) {
    assert.throws(() => card('create', name), /Use a task ID/);
  }
  assert.equal(existsSync(file('.cac')), false);
});

test('reject redirected state directories', t => {
  const { file, run, card, prompt } = project(t);
  mkdirSync(file('other'));
  symlinkSync(file('other'), file('.cac'), 'junction');
  assert.throws(() => run('setup'), /Expected local directory/);
  assert.throws(() => card('create', '123'), /Expected local directory/);
  assert.throws(() => prompt('private'), /history write failed/);
  assert.deepEqual(readdirSync(file('other')), []);
});

test('status lists the latest entry without migrating legacy state or replaying prompts', t => {
  const { file, run, write } = project(t);
  assert.deepEqual(run('status'), []);
  write('.repo-crew/tasks/007.md', [
    '# Fix cancellation', '- **Status** — in progress', '- **Remaining** — investigate',
    '### Update', '- **Status** — blocked', '- **Remaining** — request',
    '  a test fixture', '> Status: complete', '~~~', 'Status: complete', '~~~'
  ].join('\n'));
  write('.repo-crew/history/fake.json', 'untrusted prompt');
  const [item] = run('status');
  assert.equal(item.id, '007');
  assert.equal(item.title, 'Fix cancellation');
  assert.equal(item.status, 'blocked');
  assert.equal(item.remaining, 'request a test fixture');
  assert.deepEqual(run('status', ['--task', '007.md']), [item]);
  assert.deepEqual(run('status', ['other']), []);
  assert.equal(existsSync(file('.cac')), false);
});

test('status honors task lookup priority and rejects unsafe IDs', t => {
  const { write, run } = project(t);
  write('.cac/tasks/ID.md', 'Status: in progress');
  write('.repo-crew/tasks/ID.md', 'Status: complete');
  write('.go-crew/tasks/009.md', '# No saved status yet');
  const rows = run('status');
  assert.equal(rows.length, 2);
  assert.equal(rows.find(row => row.id === 'ID').status, 'in progress');
  assert.equal(rows.find(row => row.id === '009').status, 'unknown');
  assert.throws(() => run('status', ['--task']), /Missing task ID/);
  assert.throws(() => run('status', ['../escape']), /Use a task ID/);
});
