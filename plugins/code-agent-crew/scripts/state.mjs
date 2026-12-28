import { appendFile, lstat, mkdir, open, readFile, rename } from 'node:fs/promises';
import path from 'node:path';

export const stateNames = ['.cac', '.repo-crew', '.go-crew'];

// An editor can start Claude in e.g. integration/ while the task lives at the
// repository root. Reuse that state only inside the same Git checkout.
export async function projectRoot(start = process.cwd()) {
  const dir = process.env.CLAUDE_PROJECT_DIR || start;
  if (!path.isAbsolute(dir)) throw new Error('Expected an absolute project directory');
  for (const name of stateNames) {
    if (await statIfPresent(path.join(dir, name))) return dir;
  }
  for (let cursor = dir; ; cursor = path.dirname(cursor)) {
    if (await statIfPresent(path.join(cursor, '.git'))) {
      if (cursor === dir) return dir;
      for (const name of stateNames) {
        const state = path.join(cursor, name);
        if (await isDirectory(state) && await isDirectory(path.join(state, 'tasks'))) return cursor;
      }
      return dir;
    }
    if (cursor === path.dirname(cursor)) return dir;
  }
}

export function cardId(name) {
  const stem = name?.replace(/\.md$/i, '');
  if (!stem || !/^[\p{L}\d][\p{L}\d_-]{0,99}$/u.test(stem) ||
      /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(stem)) {
    throw new Error('Use a task ID or name of up to 100 letters, digits, hyphens, or underscores. Start with a letter or digit and avoid reserved device names.');
  }
  return stem;
}

export async function statIfPresent(file) {
  try {
    return await lstat(file);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

export async function isDirectory(dir) {
  const info = await statIfPresent(dir);
  if (info && !info.isDirectory()) throw new Error('Expected local directory: ' + dir);
  return Boolean(info);
}

async function checkFile(file) {
  const info = await statIfPresent(file);
  if (info && !info.isFile()) throw new Error('Expected regular file: ' + file);
  return Boolean(info);
}

// Both hosts must explicitly opt in. A previous install may have left a history directory.
export function promptHistoryEnabled() {
  return process.env.CLAUDE_PLUGIN_OPTION_PROMPT_HISTORY === 'true';
}

export async function historyDirectory(root) {
  if (!promptHistoryEnabled()) return;
  for (const name of stateNames) {
    const base = path.join(root, name);
    const dir = path.join(base, 'history');
    if (await isDirectory(base) && await isDirectory(dir)) return dir;
  }
}

export async function prepareDirectory(base, name, rules) {
  const dir = path.join(base, name);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await isDirectory(dir);
  const file = path.join(dir, '.gitignore');
  const content = await checkFile(file) ? await readFile(file, 'utf8') : '';
  const lines = new Set(content.split(/\r?\n/));
  const missing = rules.filter(rule => !lines.has(rule));
  if (missing.length) {
    const prefix = content && !content.endsWith('\n') ? '\n' : '';
    await appendFile(file, prefix + missing.join('\n') + '\n');
  }
}

// Only explicit setup or a Crew task may initialize or move state.
export async function prepareState(root, { setup = false } = {}) {
  if (!root || !path.isAbsolute(root)) throw new Error('Expected an absolute project directory');
  const base = path.join(root, stateNames[0]);
  let migratedFrom;
  if (!await isDirectory(base)) {
    for (const name of stateNames.slice(1)) {
      const legacy = path.join(root, name);
      if (!await isDirectory(legacy)) continue;
      const context = await checkFile(path.join(legacy, 'context.md'));
      const tasks = await isDirectory(path.join(legacy, 'tasks'));
      const history = await isDirectory(path.join(legacy, 'history'));
      if (!context && !tasks && !history) continue;
      await rename(legacy, base);
      migratedFrom = name;
      break;
    }
    if (!migratedFrom) await mkdir(base, { recursive: true, mode: 0o700 });
  }
  await isDirectory(base);
  await checkFile(path.join(base, 'context.md'));
  await prepareDirectory(base, '.', ['*']);
  await prepareDirectory(base, 'tasks', ['*.md']);
  if (setup || await isDirectory(path.join(base, 'history'))) {
    await prepareDirectory(base, 'history', ['*.json', 'events/']);
  }
  return { base, migratedFrom };
}

export async function selectCard(root, mode, name) {
  const stem = cardId(name);
  if (!['find', 'create'].includes(mode)) throw new Error('Expected find or create');
  if (!path.isAbsolute(root)) throw new Error('Expected an absolute project directory');
  if (mode === 'create') await prepareState(root);
  const filename = stem + '.md';
  for (const state of stateNames) {
    const base = path.join(root, state);
    const tasks = path.join(base, 'tasks');
    if (!await isDirectory(base) || !await isDirectory(tasks)) continue;
    const file = path.join(tasks, filename);
    if (await checkFile(file)) return { path: file, exists: true };
  }
  const file = path.join(root, stateNames[0], 'tasks', filename);
  if (mode === 'find') return { path: file, exists: false };
  try {
    const handle = await open(file, 'wx', 0o600);
    await handle.close();
    return { path: file, exists: false, created: true };
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    return selectCard(root, 'find', name);
  }
}

export async function bindCard(root, run, name) {
  const id = cardId(name);
  if (run.task && run.task !== id) throw new Error('Different active task in this session');
  const card = await selectCard(root, 'create', id);
  run.task = id;
  run.bound = true;
  return card;
}
