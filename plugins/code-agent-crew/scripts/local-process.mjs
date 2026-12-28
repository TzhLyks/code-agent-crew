// Run as a background Bash/PowerShell task. The parent retains the ChildProcess
// handle. A stop request names a PID but cannot signal any OS process directly.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { hash, withRun } from './run-store.mjs';
import { isDirectory, projectRoot, statIfPresent } from './state.mjs';

async function main() {
  const [action, ...args] = process.argv.slice(2);
  const session = process.env.CLAUDE_CODE_SESSION_ID;
  if (!session) throw new Error('Missing Claude session. Use the native background task handle instead.');
  const root = await projectRoot();
  const base = path.join(root, '.cac');
  const runs = path.join(base, 'runs');
  if (!await isDirectory(base) || !await isDirectory(runs)) throw new Error('No Crew state');
  const record = pid => path.join(runs, 'child-' + hash(session) + '-' + pid);
  if (action === 'stop') {
    if (args.length !== 1 || !/^[1-9]\d{0,9}$/.test(args[0])) throw new Error('Expected one tracked PID');
    const owner = record(args[0]);
    const info = await statIfPresent(owner);
    if (!info?.isFile() || info.nlink !== 1 || info.size !== 36) throw new Error('No tracked child for this session and PID');
    const token = await readFile(owner, 'utf8');
    if (!/^[0-9a-f-]{36}$/.test(token)) throw new Error('Invalid child record');
    await writeFile(owner + '.' + token + '.stop', '', { flag: 'wx', mode: 0o600 });
    for (let i = 0; i < 40; i++) {
      await delay(100);
      const current = await statIfPresent(owner);
      if (!current || current.ino !== info.ino) {
        console.log(JSON.stringify({ pid: Number(args[0]), state: 'exited' }));
        return;
      }
    }
    throw new Error('Stop requested. Exit is unconfirmed. Check the background task before continuing.');
  }
  if (action !== 'run' || !args.length) throw new Error('Expected run PROGRAM [ARGS...] or stop PID');
  const effects = await withRun(root, session, run => run.preflight?.effects);
  if (!['isolated', 'read-only'].includes(effects)) throw new Error('Managed launch requires an isolated or read-only preflight.');
  const child = spawn(args[0], args.slice(1), { shell: false, stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true });
  const end = new Promise(resolve => {
    child.once('error', () => resolve({ failed: true }));
    child.once('exit', (code, signal) => resolve({ code, signal }));
  });
  if (!child.pid) throw new Error('Could not launch the executable');
  const owner = record(child.pid);
  const token = randomUUID();
  const request = owner + '.' + token + '.stop';
  let stopping = false;
  const stop = () => {
    if (child.exitCode === null && child.signalCode === null && !stopping) stopping = child.kill('SIGTERM');
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  let created = false;
  try {
    await writeFile(owner, token, { flag: 'wx', mode: 0o600 });
    created = true;
    console.log(JSON.stringify({ pid: child.pid, state: 'started' }));
    const check = async () => {
      while (child.exitCode === null && child.signalCode === null && !stopping) {
        await delay(150, undefined, { ref: false });
        if ((await statIfPresent(request))?.isFile()) stop();
      }
      return end;
    };
    const result = await Promise.race([end, check()]);
    if (result.failed || (!stopping && result.code !== 0)) throw new Error('Child failed or exited unexpectedly');
  } finally {
    stop();
    if (created) {
      await unlink(request).catch(() => {});
      await unlink(owner);
    }
  }
}
main().catch(error => {
  console.error('Code Agent Crew local process:', error.code || error.message);
  process.exitCode = 1;
});
