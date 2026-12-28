import {reviewMode,reviewPolicy} from './core/review-policy.mjs';
import { profileOptions, route } from './profiles.mjs';
// Scheduling is local to one Crew run. The host executes the Agent calls.
// Keep plans numeric here. Goal and evidence text belong on the selected card.
const readers = ['scout', 'Explore', 'Plan', 'reviewer', 'safety-reviewer'];
const workRole = role => ['Explore','Plan'].includes(role) ? 'scout' :
  readers.includes(role) || role === 'coordinator' ? role : 'worker';
export const lane = role => ['reviewer','safety-reviewer'].includes(role) ? 'reviews' :
  readers.includes(role) ? 'scouts' : 'writers';

export function configure(run, request = '', flags = {}) {
  const corporate = process.env.CLAUDE_PLUGIN_OPTION_CORPORATE_MODE === 'true';
  const size = request.length >= 600 || /\b(?:schema|migrations?|auth|payments?|backfill|distributed|concurrency|permissions?)\b|миграци|плат[её]ж|авторизац|конкурентн/iu.test(request)
    ? 3 : request.length > 100 || /\b(?:and|across|integration|refactor)\b|\sи\s|рефактор/iu.test(request) ? 2 : 1;
  run.policy = { reviewMode:reviewMode(), corporate, size, threshold: corporate ? 300 : 120, ...profileOptions(flags),
    memory:process.env.CLAUDE_PLUGIN_OPTION_PROJECT_MEMORY !== 'false' };
  run.clock = { at:run.startedAt, observed:0, gaps:0, gapSeconds:0, epoch:0 };
}

export function schedule(run) {
  const policy = run.policy || {};
  const count = Math.max(run.minimumGoals || 1, run.goalCount || 1);
  const size = Math.max(policy.size || 1, Math.min(3, count), run.risks?.length ? 3 : 1);
  const ready = run.steps ? run.steps.filter(s => available(run,s)).length : count;
  const routing = route(run,size,ready);
  const solo = routing.execution==='solo';
  const width = policy.requested==='swarm' ? Math.max(size,2) : size;
  return {
    profile:policy.corporate ? 'corporate' : 'standard',
    complexity:['small','standard','complex'][size-1],
    ...routing, scouts:solo ? 0 : Math.min(width,routing.parallel),
    writers:solo || run.mode !== 'implementation' ? 0 : Math.min(width,routing.parallel,ready),
    reviews:!['implementation','review'].includes(run.mode) ? 0 : reviewPolicy(run).roles.length,
    quietSeconds:policy.threshold || 120
  };
}

export function budget(run, role) {
  const type = workRole(role);
  const custom = Number(process.env['CLAUDE_PLUGIN_OPTION_RESEARCH_BUDGET_' + type.toUpperCase().replaceAll('-', '_')]);
  const valid = n => Number.isInteger(n) && n >= 5 && n <= 200;
  if (valid(custom)) return custom;
  const n = Number(process.env.CLAUDE_PLUGIN_OPTION_RESEARCH_BUDGET);
  if (valid(n) && n !== 30) return n;
  const complexity=schedule(run).complexity;
  if (run.policy?.corporate && run.policy.size) {
    const limits={small:[14,8,12,16,20],standard:[24,14,20,26,32],complex:[36,20,30,40,48]};
    return limits[complexity][['coordinator','scout','worker','reviewer','safety-reviewer'].indexOf(type)];
  }
  if (run.policy?.corporate) {
    return ({ coordinator:60, scout:25, worker:40, reviewer:45, 'safety-reviewer':60 })[type] || 25;
  }
  if (complexity !== 'complex') return 30;
  return lane(type) === 'scouts' ? 30 : lane(type) === 'reviews' ? 45 : 40;
}

// Advance only on hook observations. A long silence or a transport failure
// starts a new observation window. Report calls cannot manufacture activity.
export function observe(run, now, interrupted = false) {
  const clock = run.clock;
  if (!clock) return;
  const delta = Math.max(0, now - clock.at);
  const gap = delta > 90000;
  if (gap) {
    clock.gaps++;
    clock.gapSeconds += Math.round(delta / 1000);
  } else if (!interrupted) clock.observed += delta;
  if (gap || interrupted) clock.epoch++;
  clock.at = now;
}
export function touch(run, actor, now) {
  if (!run.clock) return;
  actor.lastEvent = now;
  actor.observation = run.clock.observed;
  actor.epoch = run.clock.epoch;
}

export function activity(run, actor, now) {
  if (!run.clock || !actor.lastEvent) return {};
  const unknown = now - run.clock.at > 90000 || actor.epoch !== run.clock.epoch;
  const quiet = Math.max(0, run.clock.observed - actor.observation);
  const state = actor.endedAt ? 'finished' : run.endedAt ? 'closed' :
    unknown ? 'unobserved' : quiet >= (run.policy?.threshold || 120)*1000 ? 'quiet' : 'active';
  return { lastEvent:new Date(actor.lastEvent).toISOString(), activity:state,
    observedQuietSeconds:unknown ? undefined : Math.floor(quiet/1000) };
}

export function quietNotice(run, now) {
  const quiet = [];
  for (const actor of Object.values(run.agents)) {
    if (actor.role === 'coordinator' || actor.reportReceived || actor.warnedAt === actor.lastEvent) continue;
    if (activity(run, actor, now).activity !== 'quiet') continue;
    actor.warnedAt = actor.lastEvent;
    quiet.push(actor.role + (actor.step ? ' step ' + actor.step : ''));
  }
  if (quiet.length) return 'Crew has seen no recent tool activity from ' + quiet.join(', ') +
    ' while other hooks remain active. Check status and partial work once. Do not assume failure, unlock files or duplicate the assignment.';
}

function available(run, step) {
  return !step.done && step.after.every(n => run.steps[n-1].done);
}

export function activeAssignments(run) {
  if (run.endedAt) return [];
  const active = Object.values(run.dispatches || {});
  const pending = active.map(a=>a.role);
  for (const actor of Object.values(run.agents || {})) {
    if (actor.endedAt || actor.role === 'coordinator') continue;
    // Concurrent starts without a tool ID cannot be individually bound yet.
    // Count each once for capacity without guessing a step or reviewer.
    const slot = !actor.dispatch ? pending.indexOf(actor.role) : -1;
    if (slot >= 0) pending.splice(slot,1);
    else active.push(actor);
  }
  return active;
}

export function planSummary(run) {
  const active = activeAssignments(run);
  return (run.steps || []).map((step,i) => ({
    step:i+1, after:step.after,
    state:step.done ? 'done' : !available(run,step) ? 'waiting' :
      active.some(a => a.step === i+1) ? 'running' : 'ready'
  }));
}

export function logPlan(run, fields) {
  if (fields.after != null && (!fields.goals || run.steps)) {
    throw new Error('Set after only once with the original goals.');
  }
  let extra = '';
  if (fields.goals && !run.steps) {
    const dependencies = fields.after ?? {};
    if (typeof dependencies !== 'object' || Array.isArray(dependencies) ||
        Object.keys(dependencies).some(k => !/^[1-9]\d*$/.test(k) || Number(k) > run.goalCount)) {
      throw new Error('Use an after object keyed by 1-based goal numbers.');
    }
    run.steps = fields.goals.map((_, i) => {
      const after = Object.hasOwn(dependencies,i+1) ? dependencies[i+1] : [];
      if (!Array.isArray(after) || after.some(n => !Number.isInteger(n) || n < 1 || n > i) ||
          after.length !== new Set(after).size) throw new Error('Each dependency must name a distinct earlier goal. Order prerequisites first.');
      if (after.length) extra += '\n- **Step ' + (i+1) + '** — after ' + after.join(', ');
      return {after, done:false};
    });
  }
  if (!run.steps) {
    if (fields.finished != null) throw new Error('Register goals before finishing steps.');
    return extra;
  }
  const active = activeAssignments(run);
  const final = fields.status === 'complete';
  if (final && active.some(a => lane(a.role)==='writers')) throw new Error('Reconcile active writers before completion.');
  const open = planSummary(run).filter(s => s.state !== 'done');
  const finished = final ? open.map(s=>s.step) : fields.finished ?? [];
  if (run.policy?.format==='strict' && finished.length>1) {
    throw new Error('Strict profile requires one verified step per log. Record each prerequisite separately.');
  }
  if (finished.length && active.some(a=>lane(a.role)==='writers' && !a.step)) {
    throw new Error('Wait for the unassigned writer to finish before closing any step.');
  }
  if (!Array.isArray(finished) || new Set(finished).size !== finished.length ||
      finished.some(n=>!Number.isInteger(n) || !open.some(s=>s.step===n && s.state==='ready'))) {
    throw new Error('Finish only ready steps. Wait for their writers and log prerequisites separately.');
  }
  if (finished.length) {
    for (const n of finished) run.steps[n-1].done = true;
    extra += '\n- **Finished steps** — ' + finished.join(', ');
  }
  return extra;
}

export function assignment(run, input, role) {
  const policy = schedule(run);
  const active = activeAssignments(run);
  const group = lane(role);
  const result = { role };
  if (policy.execution==='solo' && group!=='reviews') {
    return {reason:'Solo mode. Work locally and request only the required independent reviews, one at a time.'};
  }
  if (group === 'writers' && run.steps) {
    const tags = [...String(input.prompt || '').matchAll(/^Crew step:[ \t]*(\d+)[ \t]*$/gim)];
    const step = tags.length === 1 ? Number(tags[0][1]) : !tags.length && run.steps.length === 1 ? 1 : 0;
    if (planSummary(run)[step-1]?.state !== 'ready') {
      return {reason:'Use a single Crew step: N line for a ready, unassigned goal. Finish prerequisites first.'};
    }
    result.step = step;
  }
  // Two distinct reviews can be required for a proposed operational handoff
  // even before a source edit has established the sensitive risk category.
  const limit = group === 'reviews' ? 2 : policy[group];
  if (active.length >= policy.parallel || active.filter(a=>lane(a.role)===group).length >= limit) {
    return {reason:'Crew concurrency limit reached for ' + group + '. Reuse current assignments. Wait for a handoff without polling.'};
  }
  return result;
}
