import { hash, withRun } from './run-store.mjs';
import { lane, observe } from './orchestration.mjs';

export const isLaunch = event => ['Agent', 'Task'].includes(event.tool_name);
export const roleOf = type => {
  const role = String(type || 'general-purpose').split(':').pop();
  return /^(reviewer|safety-reviewer|scout|test-engineer|ci-engineer|general-purpose|Explore|Plan)$/.test(role) ? role : 'worker';
};

export function emptyBrief(input) {
  const text = typeof input.prompt === 'string' ? input.prompt : '';
  const brief = text.replace(/^\s*Working language:\s*[^.\n]+[.\n]?/i, '').trim();
  return !/[\p{L}\p{N}]/u.test(brief) || /^(?:todo|tbd|null|undefined|n\/a)$/i.test(brief);
}

function retries() {
  const value = process.env.CLAUDE_PLUGIN_OPTION_GATEWAY_RETRIES;
  return /^[0-3]$/.test(value || '') ? Number(value) : 1;
}

// Keep short, fixed diagnostic labels only. Provider messages can contain secrets.
function failureCode(error) {
  const text = String(error || '');
  const status = /(?:\bHTTP(?: error)?|\bAPI error|status(?: code)?|["\']statusCode["\']|^)\s*[:=]?\s*(429|5\d\d)\b/i.exec(text);
  if (status) return status[1];
  if (/\b(?:rate_limit|server_error)\b/i.test(text)) return 'temporary';
  if (/\b(?:gateway timeout|upstream (?:API )?is unavailable|ECONNRESET|ETIMEDOUT)\b/i.test(text)) return 'transport';
}

export function gatewayFailure(run, role, error, now, key) {
  const code = failureCode(error);
  if (!code) return;
  const incidents = run.gateway ??= [];
  if (key && incidents.some(item => item.key === key)) return;
  incidents.push({ phase: run.phase, role, at: now, code, key });
  if (code === 'transport' || /^5\d\d$/.test(code)) observe(run,now,true);
}

function pending(run, role) {
  return Object.values(run.agents).some(a => a.role === role && !a.endedAt);
}

// Hooks gate the coordinator's launches. They never contact the provider or
// execute a replacement themselves. User-initiated resumes remain independent.
export function admitLaunch(run, input) {
  const role = roleOf(input.subagent_type);
  if (['reviewer', 'safety-reviewer'].includes(role) && (pending(run, role) || run.pendingReview?.[role])) {
    return 'An independent reviewer is already active. Wait for its result. Do not start another reviewer.';
  }
  const failure = run.gateway?.findLast(item => item.phase === run.phase && item.role === role);
  if (!failure) return;
  if (run.reviewEvents?.some(item=>item.role===role && item.endedAt>=failure.at && ['ok','blocked'].includes(item.result))) return;
  if (pending(run, role)) {
    return 'An agent in this role is still active after a gateway failure. Reconcile its result before retrying.';
  }
  const launches = run.retries ??= [];
  const used = launches.filter(item => item.phase === run.phase && item.role === role).length;
  if (used >= retries()) {
    return 'Crew gateway retry limit reached. Check partial changes and finish locally if permitted. Report missing independent approval as blocked.';
  }
  launches.push({ phase: run.phase, role, at: Date.now() });
}

export function stopActor(actor, now, outcome) {
  actor.endedAt ??= now;
  actor.outcome = outcome;
}

export function resumeActor(actor, now) {
  if (!actor.endedAt) return;
  actor.pausedMs = (actor.pausedMs || 0) + Math.max(0, now - actor.endedAt);
  actor.resumes = (actor.resumes || 0) + 1;
  delete actor.endedAt;
  delete actor.outcome;
  delete actor.reportReceived;
}

const terminal = /^(completed|failed|killed|cancelled|canceled|stopped|done|finished|success|error)$/i;

export function waitingForWork(run, event) {
  // The registry is authoritative when available. It also covers a launch
  // racing ahead of SubagentStart, and shell tasks without a subagent ID.
  if (Array.isArray(event.background_tasks)) {
    return event.background_tasks.some(task => task && !terminal.test(task.status));
  }
  return Object.keys(run.dispatches || {}).length > 0 ||
    Object.entries(run.agents).some(([id, actor]) => id !== 'coordinator' && !actor.endedAt);
}

// A checked handoff may outlive a stale teammate registry. Never treat it
// as permission to abandon an observed writer or a background shell task.
export function pendingWriter(run, event) {
  if (Object.values(run.dispatches || {}).some(ticket=>lane(ticket.role)==='writers')) return true;
  if (Array.isArray(event.background_tasks) &&
      event.background_tasks.some(task => task && /shell|bash|^(?:background_)?process$/i.test(task.type) && !terminal.test(task.status))) return true;
  return Object.values(run.agents).some(actor =>
    !actor.endedAt && !actor.reportReceived && !['coordinator','reviewer','safety-reviewer','scout','Explore','Plan'].includes(actor.role));
}

// These envelopes can be pasted. Match only previously observed agent IDs,
// never execute their contents or attach excerpts to metrics or instructions.
export async function observeNotice(root, event, kind) {
  if (kind === 'teammate-message') return;
  const text = event.prompt.trim();
  if (kind==='agent-message') {
    const sender=/^<agent-message from="([\w-]+)">/.exec(text)?.[1];
    if (!sender || !event.session_id || event.agent_id) return;
    return withRun(root,event.session_id,(run,now)=>{
      const actor=run.agents[hash(sender)];
      if (!actor || actor.endedAt) return;
      actor.messages=(actor.messages || 0)+1;
      if (actor.reviewRole) run.lastReviewEvent=now;
    });
  }
  const report = kind === 'agent-report';
  const id = (report ? /^<agent-message from="([\w-]+)">/ :
    /^<task-notification>\s*<task-id>([\w-]+)<\/task-id>/).exec(text)?.[1];
  if (!id || !event.session_id || event.agent_id) return;
  const header = text.split(/<(?:result|note)>/, 1)[0];
  const summary = /<summary>([^<]*)<\/summary>/.exec(header)?.[1] || '';
  const status = /<status>(\w+)<\/status>/.exec(header)?.[1];
  const resumed = !report && /was resumed by the user/i.test(summary);
  if (!report && !resumed && !terminal.test(status)) return;
  return withRun(root, event.session_id, (run, now) => {
    const key = hash(id);
    const actor = run.agents[key];
    if (!actor) return;
    const seen = run.notices ??= [];
    const token = hash(text);
    if (seen.includes(token)) return;
    seen.push(token);
    if (seen.length > 64) seen.shift();
    if (resumed) {
      resumeActor(actor, now);
      return;
    }
    if (report) actor.reportReceived = true;
    if (status === 'failed') {
      const tool = /<tool-use-id>([^<]+)<\/tool-use-id>/.exec(header)?.[1];
      gatewayFailure(run, actor.role, summary, now, tool ? hash(tool) : token);
    }
    stopActor(actor, now, report ? 'reported' : status);
    if (actor.reviewRole && actor.reviewAttempt===run.attempts?.[actor.reviewRole] &&
        /^(?:killed|cancelled|canceled|failed|error)$/i.test(status || '') && run.reviews?.[actor.reviewRole]==='pending') {
      run.reviews[actor.reviewRole]='missing';
      delete run.checked;
    }
  });
}
