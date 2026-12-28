import { projectRoot } from './state.mjs';
import { withRun } from './run-store.mjs';
import { probe,compare } from './measurements.mjs';

if (process.argv.length===2 || ['-h','--help','help'].includes(process.argv[2])) {
  console.log('experiment.mjs probe|measure|baseline|compare. Bind a task and record isolated preflight. JSON stdin for Go after a benchmark {"kind":"go","fixture":"..."} or HTTP {"url":"http://127.0.0.1:8091/items","status":200,"contains":"fixture","fixture":"..."}.');
  process.exit(0);
}

try {
  const [action,supplied,...rest]=process.argv.slice(2);
  const session=process.env.CLAUDE_CODE_SESSION_ID || supplied;
  if (!session || rest.length || (supplied && supplied!==session) || !['probe','measure','baseline','compare'].includes(action)) {
    throw new Error('Expected probe, measure, baseline or compare inside a Crew session. Supply JSON on stdin.');
  }
  let raw='';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) {
    raw+=chunk;
    if (raw.length>16000) throw new Error('Experiment request too long.');
  }
  const input=JSON.parse(raw);
  const root=await projectRoot();
  const benchmark=action!=='probe';
  const snapshot=await withRun(root,session,run=>{
    if (!run.bound || !run.task || run.preflight?.effects!=='isolated') throw new Error('Bind a task and verify an isolated preflight first.');
    if (benchmark ? run.mode!=='benchmark' || !run.preflight.comparable : !['e2e','debug','implementation'].includes(run.mode)) {
      throw new Error('Expected the corresponding experiment mode. Measurements require matching runtime, dependencies and limits.');
    }
    delete run.checked;
    delete run.benchmark;
    delete run.currentMeasurement;
    delete run.reproduction;
    run.experimentSeq=(run.experimentSeq || 0)+1;
    return {id:run.id, seq:run.experimentSeq, revision:run.revision, draft:run.benchDraft, preflight:JSON.stringify(run.preflight)};
  });
  if (!snapshot) throw new Error('No active Crew experiment.');
  // Never hold the session lock during a potentially slow request.
  const sample=benchmark && input.kind==='go' ? snapshot.draft : await probe(input,benchmark);
  const result=await withRun(root,session,async run=>{
    if (run.id!==snapshot.id || run.revision!==snapshot.revision || run.experimentSeq!==snapshot.seq || JSON.stringify(run.preflight)!==snapshot.preflight) {
      throw new Error('Experiment superseded. Discarding stale result.');
    }
    if (benchmark) {
      run.benchmark=await compare(root,run.task,action,sample,input.fixture);
      delete run.benchDraft;
      run.currentMeasurement=action==='compare';
      return run.benchmark;
    }
    run.reproduction=sample.ok?'passed':'failed';
    return sample;
  });
  if (!result) throw new Error('Experiment ended. Discarding result.');
  console.log(JSON.stringify(result));
  if (result.ok===false) process.exitCode=1;
} catch(error) {
  console.error('Crew experiment:',error instanceof SyntaxError?'Invalid JSON.':error.code || error.message);
  process.exitCode=1;
}
