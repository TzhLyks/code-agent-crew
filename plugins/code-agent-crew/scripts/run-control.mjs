import {reviewPlan,reviewPolicy} from './core/review-policy.mjs';
import {researchLimit,researchStats,splitWork,specialize,updateIssues} from './core/coordination.mjs';
import { actorFor, changePhase, advanceWhenReady } from './run-engine.mjs';
import { hash, metrics, withRun, pendingWork } from './run-store.mjs';
import { matches, packet, packetInfo } from './review-git.mjs';
import { Readable } from 'node:stream';
import { bindCard, cardId, prepareState, projectRoot } from './state.mjs';
import { appendEntry, readEntry } from './card-log.mjs';
import { assess, outstanding, reviewStatus } from './handoff.mjs';
import { environmentIssue, preflight } from './preflight.mjs';
import { goalEntry } from './scope.mjs';
import { claimIssue } from './evidence.mjs';
import { activeAssignments, configure, logPlan, planSummary, schedule } from './orchestration.mjs';
import { readFindings, recordFindings, reviewNotes } from './findings.mjs';
import { owners } from './assignments.mjs';
import { finalEvidence, regression } from './regression.mjs';
import { experiments, benchmarkQuestion } from './profiles.mjs';
import { recall, remember, locatedSource, completionNotes } from './memory-store.mjs';
import { readdir } from 'node:fs/promises';
import path from 'node:path';

const help = [
  'node run-control.mjs ACTION [VALUE]  (uses the current Claude Code session)',
  'start ID | diagnose ID    Bind a card. Diagnosis is read-only.',
  'debug ID | e2e ID | benchmark ID    Bind a local experiment. Keep sources unchanged.',
  'next (compact decision) | report | extend | phase implementation|verification|review',
  'log    Send JSON on stdin or one quoted JSON argument. Minimal start: {"goals":["One verified outcome"],"done":"Started work"}',
  '       Use summary or done. Use files, checks and remaining for handoff.',
  '       Start with status "in progress" and goals ["One original outcome"].',
  '       Optional after {"3":[1,2]} with goals. Log finished [1,2] after checking those results.',
  '       Optional findings ["file and verified observation"] in progress or blocked. No secrets or raw logs.',
  '       Optional learning {"topic":"decisions","source":"main.go","text":"verified observation"}.',
  'report  Show the schedule, ready steps, shared findings, ownership counts and agent activity.',
  'packet  Prepare Git review material before delegation when SubagentStart is unavailable.',
  'owners  Check reservations for {"files":["handler.go","handler_test.go"]} on stdin.',
  '       Use "complete" after check with remaining "none" and results ["Evidence for that outcome"].',
  '       For implementation compare tests before and after, then include reflection with risk, alternative, decision and behavior.',
  '       Use "blocked" with the first unresolved step if a goal or review is missing.',
  'check  Exact reply on stdin as plain text or {"text":"..."}. One quoted JSON argument also works. Inspect ok and reason.',
  'preflight  JSON on stdin, e.g. {"local":"Go 1.24","target":"unknown","dependencies":"unknown","limits":"unknown","effects":"unknown"}',
  'On older clients insert the expanded session ID immediately after ACTION. Never substitute a task name.'
].join('\n');

if (process.argv.length === 2 || process.argv.slice(2).some(arg => ['help','--help','-h'].includes(arg))) {
  console.log(help);
  process.exit(0);
}

if (process.argv[2]==='benchmark' && process.argv.length===3) {
  console.log(JSON.stringify({ask:benchmarkQuestion,actions:['measure','baseline','compare'],required:['action','scenario']}));
  process.exit(0);
}

function currentReview(run){
  return reviewPlan(run,outstanding(run),schedule(run).parallel);
}

function nextAction(run) {
  if (run.cardStatus!=='blocked' && currentReview(run).exhausted.length && !activeAssignments(run).length) return currentReview(run).action;
  if (run.resume?.reason) return run.resume.reason;
  if (run.resume?.state==='recheck') return 'Changed or incomplete checkout. Inspect the new diff in review mode. No previous test receipts were restored.';
  if (run.issues?.some(i=>i.state==='open') && run.cardStatus!=='blocked') return 'Inspect open issues on the card and log resolved IDs with evidence, or log blocked.';
  if (run.mode==='diagnose' && run.clarify && !run.goalKey) return 'Clarify whether to diagnose or implement before research. Stay read-only.';
  if (run.cardStatus==='blocked') return run.checked?'Send the checked blocked report.':'Check a blocked report with the gap and no operational advice.';
  if (run.cardStatus==='complete' && run.checked) return 'Send the exact checked reply without internal tags.';
  if (!run.goalKey) return 'Register goals with log.';
  if (run.mode==='implementation' && !run.revision) {
    if (activeAssignments(run).length) return 'Collect active assignments before implementation. Do not poll.';
    if (!regression(run).baselines) return 'Capture a baseline with check.mjs before edits.';
    if (!run.located) return 'Log one verified project file:line finding, then implement the first ready goal.';
    return 'Implement the first ready goal. Avoid broad discovery.';
  }
  if (run.mode==='implementation' && planSummary(run).some(s=>s.state==='ready' && run.specialists?.[s.step]==='coordinator'))
    return 'Verify the ready coordinator steps and log finished with observed evidence before review.';
  const reviews=reviewStatus(run);
  if (reviews.running.length) return 'Collect active reviews on notification. Do not poll.';
  if (run.reviewPacket?.coverage?.partial && run.packetRevision===run.revision && !reviews.notStarted.length) return 'Log blocked and disclose partial coverage.';
  if (reviews.missingVerdict.length || reviews.blocked.length) return 'Resolve the coverage gap, request one fresh verdict or log blocked.';
  if (regression(run).pending) return 'Repeat the same foreground test on the current revision.';
  if (outstanding(run).length) return 'Obtain outstanding independent reviews.';
  return run.checked?'Log verified outcomes or the first blocker.':'Verify the current goals and check the exact reply.';
}

// Keep old invocations working, but never let a positional argument select
// a different session when Claude Code has supplied the actual one.
function argumentsFor(args) {
  const action = args.shift();
  const inline=['check','log','preflight','owners'].includes(action) && args.at(-1)?.trimStart().startsWith('{') ? args.pop() : undefined;
  if (!['start','diagnose','phase','next','report','packet','owners','extend','check','preflight','log',...experiments].includes(action)) {
    throw new Error('Unknown action. See run-control.mjs --help.');
  }
  const count = ['start', 'diagnose', 'phase',...experiments].includes(action) ? 1 : 0;
  if (action==='start' && !args.length && process.env.CLAUDE_CODE_SESSION_ID) args.push('');
  const supplied = args.length > count ? args.shift() : undefined;
  const session = process.env.CLAUDE_CODE_SESSION_ID || supplied;
  if (!/^[\w-]{1,128}$/.test(session || '')) throw new Error('Missing session. Run inside Claude Code or use the expanded session placeholder from the skill.');
  if (args.length !== count) throw new Error('Use run-control.mjs ' + action + (count?' '+(action==='phase'?'PHASE':'NAME'):'') + '. Send any JSON on stdin.');
  return { action, session, supplied, value: args[0], inline };
}

async function candidate(inline) {
  if (inline && inline.length<=64000) return inline.trim();
  if (inline) throw new Error('Input too long.');
  process.stdin.setEncoding('utf8');
  let text = '';
  for await (const chunk of process.stdin) {
    text += chunk;
    if (text.length > 64000) throw new Error('Reply too long');
  }
  if (!text.trim()) throw new Error('Expected the proposed reply on stdin');
  return text.trim().replace(/\r\n?/g, '\n');
}

function parseInput(text, action) {
  try { return JSON.parse(text); }
  catch { throw new Error(action + ' expects valid JSON. See run-control.mjs ' + action + ' --help.'); }
}

function replyText(text,strict) {
  if (strict) {
    const object=parseInput(text,'check');
    if (typeof object?.text!=='string' || !object.text.trim() || Object.keys(object).length!==1) throw new Error('check expects {"text":"..."} or plain text on stdin.');
    return object.text.trim().replace(/\r\n?/g,'\n');
  }
  if (!/^(?:\{\s*"text"\s*:|")/.test(text)) return text;
  let data;
  try { data = JSON.parse(text); }
  catch { return text; }
  const reply = typeof data === 'string' ? data : data?.text;
  if (typeof reply !== 'string' || !reply.trim()) throw new Error('check expects a nonempty reply or {"text":"..."}');
  return reply.trim().replace(/\r\n?/g, '\n');
}

try {
  const { action, session, supplied, value, inline } = argumentsFor(process.argv.slice(2));
  const root = await projectRoot();
  const start = ['start','diagnose',...experiments].includes(action);
  const task = start && value && cardId(value);
  const body = action === 'log' ? await readEntry(inline ? Readable.from([inline]) : process.stdin) : undefined;
  const paths = action === 'owners' ? parseInput(await candidate(inline),action) : undefined;
  const reply = action === 'check' ? replyText(await candidate(inline),Boolean(inline)) : undefined;
  const environment = action === 'preflight' ? preflight(parseInput(await candidate(inline), action)) : undefined;
  if (start) await prepareState(root);
  const result = await withRun(root, session, async (run, now) => {
    if (supplied && supplied !== session && supplied !== run.task) {
      throw new Error('Session mismatch. Omit the session argument and use the current run.');
    }
    const actor = actorFor(run, {}, now);
    if (run.mode==='review' && start && (action!=='start' || run.resume?.state==='unavailable')) {
      throw new Error(run.resume?.reason || 'Do not replace this review with another mode.');
    }
    let card;
    if (start) {
      if (experiments.includes(action)) {
        if (run.mode && run.mode!==action) throw new Error('Wrong experiment. Use a new user-issued Crew command.');
        run.mode=action;
      }
      if (action === 'diagnose' && run.mode === 'implementation' && (run.revision || run.goalKey)) {
        throw new Error('Cannot replace active work. Start a fresh /code-agent-crew:diagnose request.');
      }
      if (action === 'diagnose') run.mode = 'diagnose';
      run.mode ??= 'diagnose';
      if (!run.policy) configure(run);
      card = await bindCard(root, run, task || run.task || 'task-'+run.id.slice(0,12));
    } else if (action==='next') {
      return {task:run.task,mode:run.mode,phase:run.phase,next:nextAction(run),ready:planSummary(run).filter(s=>s.state==='ready').map(s=>s.step),
        issues:run.issues || [],researchBudget:researchStats(run),assignments:splitWork(run,schedule(run),planSummary(run)),
        reviewPlan:currentReview(run),reviews:reviewStatus(run),coverage:run.reviewPacket?.coverage,baseline:regression(run).baselines,related:run.related};
    } else if (action==='packet') {
      if (!run.bound || !['implementation','review'].includes(run.mode) || run.resume?.state==='unavailable') throw new Error('A bound implementation or review task is required.');
      const next=await packet(root,run);
      if (run.reviewPacket?.key && run.packetRevision===run.revision && run.reviewPacket.key!==next.key) throw new Error('Stale review. Reconcile the live diff first.');
      run.reviewPacket=next;
      run.packetRevision=run.revision;
    } else if (action === 'owners') {
      return owners(root,run,paths);
    } else if (action === 'preflight') {
      if (experiments.includes(run.mode) || run.mode==='implementation') {
        run.experimentSeq=(run.experimentSeq || 0)+1;
        if (run.mode==='benchmark') {
          delete run.benchmark;
          delete run.currentMeasurement;
        }
        delete run.reproduction;
        delete run.benchDraft;
      }
      run.preflight = environment;
      return environment;
    } else if (action === 'phase') {
      changePhase(run, value, now);
    } else if (action === 'log') {
      if (run.resume?.state==='unavailable') throw new Error(run.resume.reason);
      if (!run.bound) await bindCard(root, run, run.task || 'task-' + run.id.slice(0, 12));
      if (body.status==='complete' && !['implementation','review'].includes(run.mode) &&
          await pendingWork(root,run.task,run.id)) throw new Error('This task has an unfinished implementation. Log blocked and use --task ID --resume-review for independent review.');
      if (body.status==='complete' && run.packetRevision===run.revision && run.reviewPacket?.coverage?.partial) throw new Error('Partial review. Log blocked with the coverage gap.');
      const missing = outstanding(run);
      if (body.status === 'complete' && missing.length) {
        throw new Error('Independent review required: ' + missing.join(', ') + '. If unavailable, log blocked.');
      }
      let extra = goalEntry(run, body.fields) + logPlan(run, body.fields) + recordFindings(run, body.fields) + reviewNotes(run,body.fields);
      specialize(run,body.fields.goals);
      run.totalResearchLimit=Math.max(run.totalResearchLimit || 0,researchLimit(run));
      extra+=updateIssues(run,body.fields);
      if (body.status === 'complete') {
        if (run.checkToken) throw new Error('A check is in progress or was interrupted. Reconcile it and repeat before completion.');
        if (!run.checked || run.checked.blocked) throw new Error('Run check on the final reply before logging complete.');
        if (run.reviewPacket?.key && !await matches(root,run).catch(()=>false)) throw new Error('The reviewed snapshot is stale. Reconcile the live diff and repeat review.');
        extra += finalEvidence(run,body.fields);
        const decision=reviewPolicy(run);
        run.reviewOutcome=decision.focus;
        if (!decision.roles.length) extra+='\n- **Review path** — '+decision.focus;
        if ((experiments.includes(run.mode) || run.reproduction) && (await readdir(path.join(root,'.cac','runs')))
            .some(file=>file.startsWith('child-'+hash(session)+'-'))) {
          throw new Error('Stop the managed child and verify its exit before completing the experiment.');
        }
        const issue = claimIssue(run, body.body + extra) || environmentIssue(run, body.body + extra);
        if (issue) throw new Error(issue);
      }
      await appendEntry(root, run, now, body.body + extra);
      const notes=[];
      let saved=0;
      if (body.fields.learning) notes.push(body.fields.learning);
      for (const text of body.fields.findings || []) {
        const source=await locatedSource(root,text);
        if (source) {
          run.located=true;
          notes.push({topic:'architecture',source,text});
        }
      }
      if (run.policy?.memory) {
        if (body.status==='complete') notes.push(...await completionNotes(root,run,body.fields.files));
        for (const item of notes) {
          try {await remember(root,item);saved++;}
          catch {run.memoryWarning=true;}
        }
      }
      run.cardStatus = body.status;
      delete run.reopened;
      run.loggedAt = now;
      if (body.status === 'in progress') delete run.checked;
      run.bound = true;
      advanceWhenReady(run,now);
      return { task: run.task, phase: run.phase,next:nextAction(run), loggedAt: new Date(now).toISOString(),
        reviewPlan:currentReview(run),assignments:splitWork(run,schedule(run),planSummary(run)),issues:run.issues,researchBudget:researchStats(run),
        schedule:schedule(run), plan:planSummary(run), shared:run.shared?.count || 0, regression:regression(run),
        savedNotes:saved,memoryWarning:run.memoryWarning };
    } else if (action === 'check') {
      const problem = assess(run, reply);
      if (problem) {
        delete run.checked;
        const issues=run.draftIssues ??= {};
        issues[problem.code]=(issues[problem.code] || 0)+1;
      }
      else run.checked = { at: now, key: hash(reply), blocked: run.cardStatus === 'blocked' };
      return problem ? { ok: false, ...problem } : { ok: true };
    } else if (action === 'extend') {
      if (actor.extended) throw new Error('Extension already used. Report the unresolved question.');
      actor.extended = true;
      actor.extensions++;
    }
    run.updatedAt = now;
    return { task: run.task, card, now: new Date(now).toISOString(), reviewStatus: reviewStatus(run),
      reviewPlan:currentReview(run),requiredReviews: outstanding(run), ...metrics(run), findings:await readFindings(root,run),
      reviewPacket:packetInfo(root,run), reviewNotes:await readFindings(root,run,true),
      next:nextAction(run),related:run.related,
      memory:start && run.policy?.memory ? await recall(root,false,run.terms).catch(()=>({unavailable:true})) : undefined };
  }, { start });
  if (!result) throw new Error('No active Crew run for this session. Resume with /code-agent-crew:run --task ID. Do not poll or substitute the card name for a session.');
  console.log(JSON.stringify(result));
} catch (error) {
  const message=error instanceof SyntaxError ? 'Invalid JSON input or run record' : error.message;
  console.error('Code Agent Crew run control:',process.env.CAC_HOST==='opencode'?message.replaceAll('/code-agent-crew:','/cac-'):message);
  process.exitCode = 1;
}
