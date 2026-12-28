import { researchStats, splitWork } from './core/coordination.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { open, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { selectCard, cardId, isDirectory, prepareDirectory, statIfPresent } from './state.mjs';
import { appendMetrics } from './card-log.mjs';
import { activity, planSummary, schedule } from './orchestration.mjs';
import { regression } from './regression.mjs';

export const hash = value => createHash('sha256').update(value).digest('hex').slice(0, 24);
export const phases = ['discovery', 'implementation', 'verification', 'review'];

async function readRun(file) {
  const info = await statIfPresent(file);
  if (!info) return;
  if (!info.isFile()) throw new Error('Expected a regular run file');
  const run = JSON.parse(await readFile(file, 'utf8'));
  if (run.schema !== 1 || !phases.includes(run.phase) || !/^[a-f0-9-]{36}$/.test(run.id)) {
    throw new Error('Invalid run record');
  }
  if (run.task !== null) cardId(run.task);
  return run;
}

// Concurrent agents share a session. A Windows lock pending deletion can
// transiently return EPERM instead of EEXIST. Keep real permission errors
// visible after a bounded retry. Never wait for a model or test under lock.
export async function lock(file) {
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      const handle = await open(file, 'wx', 0o600);
      await handle.close();
      return;
    } catch (error) {
      if (process.platform==='win32' && ['EPERM','EBUSY','EACCES'].includes(error.code) && attempt<99) {
        await delay(10+Math.random()*20);
        continue;
      }
      if (error.code !== 'EEXIST') throw error;
      const info = await statIfPresent(file);
      if (info && !info.isFile()) throw new Error('Invalid Crew lock');
      if (info && Date.now() - info.mtimeMs > 30000) {
        await unlink(file).catch(e => { if (e.code !== 'ENOENT') throw e; });
      } else await delay(10 + Math.random() * 20);
    }
  }
  throw new Error('Crew session is busy');
}

export async function save(file, run) {
  const temp = file + '.' + randomUUID();
  await writeFile(temp, typeof run === 'string' ? run : JSON.stringify(run) + '\n', { flag: 'wx', mode: 0o600 });
  try {
    await rename(temp, file);
  } catch (error) {
    await unlink(temp).catch(() => {});
    throw error;
  }
}

// A later diagnosis on the same card cannot discharge an unfinished change.
// Never restore approvals, agent identities or untrusted card prose.
export async function pendingWork(root,task,except) {
  const dir=path.join(root,'.cac','runs');
  if (!task || !await isDirectory(path.dirname(dir)) || !await isDirectory(dir)) return;
  let latest;
  for (const name of await readdir(dir)) {
    if (!/^(session-[a-f0-9]{24}|run-[a-f0-9-]{36})\.json$/.test(name)) continue;
    const other=await readRun(path.join(dir,name));
    if (!other || other.id===except || other.task!==task || !other.revision ||
        !['review','implementation'].includes(other.mode)) continue;
    if (!other.endedAt) return {active:true};
    if (!latest || other.startedAt>latest.startedAt) latest=other;
  }
  if(latest && unfinished(latest)) return latest;
}

function unfinished(latest){
  const local=['self-review','format-only'].includes(latest.reviewOutcome);
  return (latest.cardStatus!=='complete' || latest.reopened ||
      (latest.quality && !['passed','draft-checked'].includes(latest.quality)) ||
      (!local && (latest.reviews?.reviewer!=='ok' || ((latest.risks?.length || latest.policy?.reviewMode==='strict') && latest.reviews?.['safety-reviewer']!=='ok'))));
}

export async function runRecords(root,task) {
  const dir=path.join(root,'.cac','runs');
  if(!await isDirectory(path.dirname(dir)) || !await isDirectory(dir))return [];
  const records=[];
  for(const name of await readdir(dir)){
    if(!/^(session-[a-f0-9]{24}|run-[a-f0-9-]{36})\.json$/.test(name)) continue;
    const run=await readRun(path.join(dir,name));
    if(run && (!task || run.task===task))records.push(run);
  }
  return records.sort((a,b)=>b.startedAt-a.startedAt);
}

export async function solePending(root) {
  const latest=new Map();
  for(const run of await runRecords(root)){
    if(!run.task || !run.bound || !['review','implementation'].includes(run.mode))continue;
    if(!run.endedAt)return;
    if(run.revision && !latest.has(run.task))latest.set(run.task,run);
  }
  const pending=[...latest.values()].filter(unfinished);
  if(pending.length===1)return pending[0].task;
}

// Compare only bounded hashes of request terms. Card prose and transcript
// history never enter the suggestion. Recheck the latest status before use.
export function taskTerms(text) {
  const ignore=/^(?:this|that|with|from|into|only|need|please|change|implement|create|setup|configure|update|настрой|исправь|сделай|добавь|нужно|надо|через|чтобы|поменяй|только|давай|пожалуйста|будет|должны|примерно|который)$/iu;
  const words=text.slice(0,500).split(/[\r\n]/,1)[0].toLowerCase().match(/\p{L}{4,36}/gu) || [];
  return [...new Set(words.filter(w=>!ignore.test(w)).map(w=>hash(w.slice(0,7))))].slice(0,16);
}

export async function relatedTask(root,run) {
  if (!run.terms?.length || run.task || run.mode!=='implementation') return;
  const dir=path.join(root,'.cac','runs');
  const entries=await readdir(dir);
  const candidates=[];
  for (const name of entries.filter(n=>/^run-[a-f0-9-]{36}\.json$/.test(n))) {
    const file=path.join(dir,name);
    const st=await statIfPresent(file);
    if (st?.isFile() && st.nlink===1 && st.size<524288 && Date.now()-st.mtimeMs<30*86400000) candidates.push({file,at:st.mtimeMs});
  }
  const matches=[];
  for (const {file} of candidates.sort((a,b)=>b.at-a.at).slice(0,60)) {
    const other=await readRun(file).catch(()=>null);
    if (!other?.task || !other.revision || !other.endedAt || Date.now()-other.endedAt>30*86400000 || !Array.isArray(other.terms)) continue;
    const score=run.terms.filter(k=>other.terms.includes(k)).length;
    if (score>=2 && (other.cardStatus!=='complete' || other.reopened)) matches.push({task:other.task,score});
  }
  for (const match of matches.sort((a,b)=>b.score-a.score).slice(0,3)) {
    if (!(await selectCard(root,'find',match.task)).exists) continue;
    const unfinished=await pendingWork(root,match.task,run.id);
    if (unfinished && !unfinished.active && unfinished.terms?.filter(k=>run.terms.includes(k)).length>=2) {
      return {task:match.task,sharedTerms:match.score,reviewAvailable:Boolean(unfinished.reviewPacket?.key)};
    }
  }
}

export async function withRun(root, session, action, { start = false } = {}) {
  if (!process.argv[1] || process.execArgv.some(arg => /^(?:--eval|-e|--print|-p|--input-type)(?:=|$)/.test(arg))) {
    throw new Error('Inline state changes are unsupported. Use run-control.mjs.');
  }
  if (!root || !path.isAbsolute(root) || typeof session !== 'string' || !session) return;
  const base = path.join(root, '.cac');
  if (!await isDirectory(base)) return;
  if (start) await prepareDirectory(base, 'runs', ['*', '!.gitignore']);
  const dir = path.join(base, 'runs');
  if (!await isDirectory(dir)) return;
  const file = path.join(dir, 'session-' + hash(session) + '.json');
  if (!start && !await statIfPresent(file)) return;
  await lock(file + '.lock');
  try {
    const now = Date.now();
    let run = await readRun(file);
    if (run?.endedAt) run = undefined;
    if (!run && !start) return;
    run ??= {
      schema: 1, version: '0.15.0', id: randomUUID(), task: null, startedAt: now, phase: 'discovery',
      phases: [{ phase: 'discovery', at: now }], agents: {}, compactCount: 0
    };
    const result = await action(run, now);
    run.updatedAt = now;
    if (run.endedAt && run.task && run.bound) {
      try {
        await appendMetrics(root, run, metrics(run));
        run.metricsSaved = true;
      } catch {
        run.metricsSaved = false;
        console.error('Code Agent Crew: could not append metrics to the selected card.');
      }
    }
    await save(file, run);
    if (run.endedAt) await rename(file, path.join(dir, 'run-' + run.id + '.json'));
    return result;
  } finally {
    await unlink(file + '.lock');
  }
}

const denialLabels={
  isolation:'Outside selected task',review:'Review requirements or snapshot',repeat:'Repeated lookup',
  budget:'Research limit',brief:'Incomplete assignment',retry:'Retry unavailable',helper:'Private state or wrong helper',
  diagnose:'Read-only scope',experiment:'Experiment constraints',safety:'Unsafe operation',schedule:'Agent capacity or dependency',
  ownership:'File reservation',poll:'Repeated polling',startup:'Missing isolation check',process:'Unsafe process control'
};

const draftLabels={
  language:'Response language or repetition',internal:'Internal markup in reply',coverage:'Incomplete review coverage',
  unsafe:'Unsafe operation',steps:'Unreviewed instructions or changed draft',evidence:'Unsupported claim',
  scope:'Scope or diagnosis requirements',review:'Missing independent verdict'
};

function rejectedDrafts(run) {
  return Object.entries(draftLabels).filter(([code])=>run.draftIssues?.[code]>0)
    .map(([code,reason])=>({code,reason,count:run.draftIssues[code]}));
}

export function efficiency(agents) {
  const sum=field=>agents.reduce((n,a)=>n+(a[field] || 0),0);
  const calls=sum('calls'),research=sum('research');
  const grouped=new Map();
  for (const actor of agents) for (const [code,n] of Object.entries(actor.denials || {})) {
    if (n>0 && Object.hasOwn(denialLabels,code)) grouped.set(code,(grouped.get(code) || 0)+n);
  }
  const denials=[...grouped].map(([code,count])=>({code,count,reason:denialLabels[code]})).sort((a,b)=>b.count-a.count);
  return {calls,research,researchPercent:calls?Math.round(100*research/calls):null,
    successfulEdits:sum('edits'),checkAttempts:sum('checks'),toolFailures:sum('failures'),blocked:sum('blocked'),denials};
}

export function metrics(run) {
  const end = run.endedAt || Date.now();
  const seconds = start => Math.max(0, Math.round((end - start) / 1000));
  const agents = Object.entries(run.agents).map(([key, actor]) => ({
    id: key === 'coordinator' ? key : key.slice(0, 8),
    role: actor.role, model:actor.model, budget: actor.budget, outcome: actor.outcome || (actor.endedAt ? 'stopped' : run.endReason || 'open'),
    reportReceived: Boolean(actor.reportReceived), messages:actor.messages || 0, needsReport:Boolean(actor.needsReport && !actor.endedAt),
    step:actor.step, reservedFiles:Object.keys(actor.claims || {}).length, ...activity(run,actor,end),
    startedAt: new Date(actor.startedAt).toISOString(),
    endedAt: actor.endedAt ? new Date(actor.endedAt).toISOString() : undefined,
    elapsedSeconds: Math.max(0, Math.round(((actor.endedAt || end) - actor.startedAt) / 1000)),
    pausedSeconds: Math.round((actor.pausedMs || 0) / 1000), resumes: actor.resumes || 0,
    calls: actor.calls, research: actor.research, edits: actor.edits, checks: actor.checks,
    editedFiles: actor.editedFiles ?? actor.editTargets.length, denials: actor.denials,
    failures: actor.failures, blocked: actor.blocked, extensions: actor.extensions
  }));
  return {
    host:run.host,reviewEvents:run.reviewEvents,previousInterruption:run.previousInterruption,reviewMode:run.policy?.reviewMode,reviewOutcome:run.reviewOutcome,reviewCounts:run.reviewCounts,
    scopeGuard:run.pipelineOnly?'pipeline-only':undefined,suggestedPlan:run.goalCount?undefined:run.suggestedPlan,researchBudget:researchStats(run),issues:run.issues || [],assignments:run.policy && splitWork(run,schedule(run),planSummary(run)),
    efficiency:efficiency(agents),draftRejections:rejectedDrafts(run),coverage:run.reviewPacket?.coverage, intentClarification:run.clarify || undefined,
    phase: run.phase, mode: run.mode, minimumGoals: run.minimumGoals, goalCount: run.goalCount,
    handoffStatus:run.reopened?'in progress':run.cardStatus,
    schedule:run.policy && schedule(run), plan:planSummary(run),
    resume:run.resume, reviewCoverage:run.reviewPacket?.state, memoryWarning:run.memoryWarning,
    progress:{loopWarnings:run.loopWarnings || 0, lastReviewEvent:run.lastReviewEvent},
    regression:regression(run), reconsidered:Boolean(run.reconsidered),
    reproduction:run.reproduction, benchmark:run.benchmark,
    coordination:run.policy && {fileConflicts:run.fileConflicts || 0, sharedFindings:run.published || 0,
      sharedDeliveries:run.sharedDeliveries || 0, gaps:run.clock?.gaps || 0, gapSeconds:run.clock?.gapSeconds || 0,
      pendingLaunches:Object.keys(run.dispatches || {}).length},
    startedAt: new Date(run.startedAt).toISOString(),
    observedUntil: new Date(end).toISOString(), waitStops: run.waitStops || 0,
    version: run.version, risks: run.risks || [], reviews: run.reviews || {},
    preflight: run.preflight, chartVerified: run.chartVerified, confirmations: run.confirmations || 0,
    evidence: run.evidence || {}, checkResults:run.checkResults || [], measurements: run.measurements || 0,
    quality: run.quality, corrections: run.corrections || 0, metricsSaved: run.metricsSaved,
    phases: run.phases.map(({phase, at, source}, i) => ({
      phase, source, at: new Date(at).toISOString(),
      elapsedSeconds: Math.max(0, Math.round(((run.phases[i + 1]?.at ?? end) - at) / 1000))
    })),
    gateway: (run.gateway || []).map(({ role, phase, at, code }) => ({ role, phase, code, at: new Date(at).toISOString() })),
    retries: (run.retries || []).map(({ role, phase, at }) => ({ role, phase, at: new Date(at).toISOString() })),
    endReason: run.endReason || 'open', elapsedSeconds: seconds(run.startedAt),
    compactions: run.compactCount, checkpoint: run.checkpoint, agents, legacy: !run.version
  };
}

// Preserve individual runs for auditing. Count overlapping time intervals only
// once, and never fill gaps in 0.7.0 records with invented tool activity.
function taskTotals(records) {
  const totals = {
    records: records.length, legacyRecords: 0, phases: [], calls: 0, research: 0,
    edits: 0, checks: 0, failures: 0, blocked: 0, compactions: 0, waitStops: 0,
    gatewayFailures: 0, retries: 0, resumes: 0
  };
  let covered = 0;
  let until = 0;
  for (const record of records) {
    const start = Date.parse(record.startedAt);
    const end = Date.parse(record.observedUntil);
    covered += Math.max(0, end - Math.max(start, until));
    until = Math.max(until, end);
    if (record.legacy) totals.legacyRecords++;
    for (const { phase } of record.phases) {
      if (!totals.phases.includes(phase)) totals.phases.push(phase);
    }
    totals.compactions += record.compactions;
    totals.waitStops += record.waitStops;
    totals.gatewayFailures += record.gateway.length;
    totals.retries += record.retries.length;
    for (const actor of record.agents) {
      for (const key of ['calls', 'research', 'edits', 'checks', 'failures', 'blocked', 'resumes']) {
        totals[key] += actor[key] || 0;
      }
    }
  }
  totals.efficiency=efficiency(records.flatMap(r=>r.agents));
  totals.draftRejections=records.reduce((n,r)=>n+r.draftRejections.reduce((sum,x)=>sum+x.count,0),0);
  totals.phaseSeconds={};
  for (const {phases} of records) for (const {phase,elapsedSeconds} of phases) {
    if (['discovery','implementation','verification','review'].includes(phase)) totals.phaseSeconds[phase]=(totals.phaseSeconds[phase] || 0)+elapsedSeconds;
  }
  totals.observedSeconds = Math.round(covered / 1000);
  totals.gapSeconds = Math.max(0, Math.round((until - Date.parse(records[0].startedAt) - covered) / 1000));
  return totals;
}

export async function latestMetrics(root, ids) {
  const results = new Map();
  const groups = new Map();
  const seen = new Set();
  const base = path.join(root, '.cac');
  const dir = path.join(base, 'runs');
  if (!ids.size || !await isDirectory(base) || !await isDirectory(dir)) return results;
  for (const name of await readdir(dir)) {
    if (!/^(session-[a-f0-9]{24}|run-[a-f0-9-]{36})\.json$/.test(name)) continue;
    try {
      const run = await readRun(path.join(dir, name));
      if (!run || !ids.has(run.task) || seen.has(run.id)) continue;
      const summary = metrics(run);
      seen.add(run.id);
      if (!groups.has(run.task)) groups.set(run.task, []);
      groups.get(run.task).push(summary);
    } catch {
      // A damaged or incomplete metrics file must never hide a task card.
      console.error('Code Agent Crew: skipped an unreadable metrics record.');
    }
  }
  for (const [id, records] of groups) {
    records.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
    results.set(id, { ...records.at(-1), totals: taskTotals(records) });
  }
  return results;
}
