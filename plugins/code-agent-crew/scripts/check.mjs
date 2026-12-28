// One foreground process. Never evaluate shell text or infer status from a pipe.
import { spawn } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { projectRoot } from './state.mjs';
import { withRun } from './run-store.mjs';
import { recordCheck, checkKinds } from './evidence.mjs';
import { regression } from './regression.mjs';
import { matches, verifiedKey } from './review-git.mjs';
import { changePhase,advanceWhenReady } from './run-engine.mjs';

const usage='Send JSON on stdin, e.g. {"argv":["go","test","-count=1","./..."],"cwd":"."}. Use one project check without filters.';
if (['-h','--help','help'].includes(process.argv[2])) {console.log(usage);process.exit(0);}
function validate(argv) {
  if (!Array.isArray(argv) || !argv.length || argv.length>128 ||
      argv.some(a=>typeof a!=='string' || !a || /[\s;&|<>\x60]/.test(a))) throw new Error(usage);
  const command=argv.join(' ');
  if (!/^(?:go (?:test|vet|build)|node --test|pytest|python3? -m (?:pytest|unittest)|cargo (?:test|build)|dotnet (?:test|build)|golangci-lint run|(?:npm|pnpm|yarn|bun) (?:run )?test)(?: |$)/.test(command) ||
      / (?:-exec|-toolexec|-overlay|-o|--output|--fix|--update-snapshots|-c|--eval|--require|--import|--loader|--test-update-snapshots)(?:=| |$)/.test(command) ||
      !checkKinds(command).length) throw new Error(usage);
  return command;
}

async function execute(argv,cwd) {
  const child=spawn(argv[0],argv.slice(1),{cwd,shell:false,windowsHide:true,stdio:['ignore','pipe','pipe']});
  let size=0,stdout='',stderr='',overflow=false;
  for (const stream of [child.stdout,child.stderr]) {
    stream.setEncoding('utf8');
    stream.on('data',chunk=>{
      size+=Buffer.byteLength(chunk);
      if (size>8*1024*1024) overflow=true;
      else if (stream===child.stdout) stdout+=chunk;
      else stderr+=chunk;
      (stream===child.stdout?process.stdout:process.stderr).write(chunk);
    });
  }
  return new Promise(resolve=>{
    let failure;
    child.on('error',err=>{failure=err.code;});
    child.once('close',(code,signal)=>resolve({exitCode:failure?127:code??1,stdout,stderr,signal,overflow,failure}));
  });
}

try {
  const session=process.env.CLAUDE_CODE_SESSION_ID || process.argv[2];
  if (!session || process.argv.length>4 || (process.argv[2] && process.argv[2]!==session)) throw new Error('Missing or mismatched Crew session.');
  let raw='';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) {
    raw+=chunk;
    if (raw.length>16000) throw new Error(usage);
  }
  const {argv,cwd:where='.'}=JSON.parse(raw);
  const command=validate(argv);
  const root=await realpath(await projectRoot());
  if (typeof where!=='string' || path.isAbsolute(where)) throw new Error('Use a project-relative cwd.');
  const cwd=await realpath(path.resolve(root,where));
  const rel=path.relative(root,cwd);
  if (path.isAbsolute(rel) || /^(?:\.\.|\.cac|\.git)(?:[\\/]|$)/i.test(rel)) throw new Error('Check cwd must be inside the project.');
  const token=randomUUID();
  const initial=await withRun(root,session,async (run,now)=>{
    if (!run.bound || !['implementation','review','debug','e2e','benchmark'].includes(run.mode)) throw new Error('Bind a task with execution enabled first.');
    if (run.mode==='review' && !await matches(root,run)) throw new Error('Review snapshot changed. Reconcile it first.');
    if (['debug','e2e','benchmark'].includes(run.mode) && run.preflight?.effects!=='isolated') throw new Error('An isolated preflight is required.');
    if (run.phase==='implementation' && run.revision) changePhase(run,'verification',now,'check');
    delete run.checked;
    run.checkToken=token;
    const actor=run.agents.coordinator;
    if (actor) actor.checks++;
    const key=run.revision ? await verifiedKey(root).catch(()=>undefined) : undefined;
    return {key,id:run.id,revision:run.revision,preflight:JSON.stringify(run.preflight)};
  });
  if (!initial) throw new Error('No active Crew task.');
  const result=await execute(argv,cwd);
  const summary=await withRun(root,session,async (run,now)=>{
    if (run.id!==initial.id || run.revision!==initial.revision || run.checkToken!==token ||
        JSON.stringify(run.preflight)!==initial.preflight || (run.mode==='review' && !await matches(root,run))) {
      throw new Error('Check superseded or files changed. Repeat on the current revision.');
    }
    delete run.checkToken;
    if (initial.key && initial.key!==await verifiedKey(root).catch(()=>undefined)) {
      delete run.verifiedKey;
      delete run.evidence;
      return {exitCode:1,reason:'Git changed while checking. Repeat the check.'};
    }
    run.verifiedKey=initial.key;
    delete run.checked;
    recordCheck(run,{hook_event_name:result.exitCode?'PostToolUseFailure':'PostToolUse',
      tool_name:'CrewCheck',cwd,tool_input:{command},tool_response:{...result,isAsync:result.overflow}});
    run.checkResults ??= [];
    run.checkResults.push({revision:run.revision || 0,kinds:checkKinds(command),exitCode:result.exitCode,
      signal:result.signal,outputTooLarge:result.overflow});
    if (run.checkResults.length>24) run.checkResults.shift();
    return {next:advanceWhenReady(run,now),phase:run.phase,exitCode:result.exitCode,signal:result.signal,launchError:result.failure,outputTooLarge:result.overflow,
      evidence:run.evidence,regression:regression(run)};
  });
  if (!summary) throw new Error('Run ended before the check completed.');
  console.log('\n'+JSON.stringify(summary));
  process.exitCode=summary.exitCode;
} catch(error) {
  console.error('Crew check:',error instanceof SyntaxError?usage:error.code || error.message);
  process.exitCode=1;
}
