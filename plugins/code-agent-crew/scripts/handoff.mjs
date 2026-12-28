import {reviewPolicy} from './core/review-policy.mjs';
import { hash } from './run-store.mjs';
import { randomUUID } from 'node:crypto';
import { addRisks, risks, hasInstructions, unsafeSQL } from './tool-guards.mjs';
import { claimIssue, languageIssue } from './evidence.mjs';
import { environmentIssue } from './preflight.mjs';
import { stopActor } from './agent-events.mjs';
import { scopeIssue } from './scope.mjs';

export const reviewRoles = ['reviewer', 'safety-reviewer'];
export const reviewRole = type => reviewRoles.find(role => type === 'code-agent-crew:' + role);
const actorRole = type => reviewRole(type) || reviewRoles.find(role => type === role);
const normalize = text => text.trim().replace(/\r\n?/g, '\n');
const template = /^(?:preserve every legitimate daily event and historical total[.!]?|none|todo|tbd|n\/a|null|unknown|\.{3}|[<[{].+[>\]}]|(?:insert|replace|describe|specify) (?:the )?(?:rules|invariants|business rules).*)$/i;
const format = 'Include a single Crew rules: line with the business invariants and a literal <crew-steps>...</crew-steps> block containing the entire proposed reply if there are manual steps. Leave the block empty for no steps.';

// A review covers one revision AND one manual handoff. Raw advice and business
// rules stay in the agent brief, never in the metrics. Reports pasted into
// UserPromptSubmit do not participate in verdicts.
export function inspectBrief(run, input) {
  const role = reviewRole(input.subagent_type);
  if (!role) return {};
  const prompt = String(input.prompt || '');
  const rules = /^Crew rules:[ \t]*(\S[^\r\n]*)/im.exec(prompt)?.[1];
  const block = /<crew-steps>([\s\S]*?)<\/crew-steps>/i.exec(prompt);
  if (!rules || !block) {
    // Legacy low-risk briefs may still obtain feedback but grant no clearance.
    return run.risks?.length || run.revision || block || rules || role === 'safety-reviewer' ?
      { reason: format } : {};
  }
  if ((prompt.match(/<\/?crew-steps>/gi) || []).length !== 2 ||
      (prompt.match(/^Crew rules:/gim) || []).length !== 1) return { reason: format };
  if (template.test(rules.trim()) || rules.trim().length < 8) {
    return { reason: 'Replace the template with an actual invariant from this request and its affected component.' };
  }
  const other = reviewRoles.find(r => r !== role);
  if (run.reviews?.[other] === 'pending' && run.bundle?.id !== hash(JSON.stringify([run.revision || 0, rules.trim(), normalize(block[1])]))) {
    return { reason: 'The other reviewer has a different brief in flight. Use identical rules and steps, or wait for that review before changing scope.' };
  }
  const steps = normalize(block[1]);
  const issue = unsafeSQL(steps, rules);
  if (issue) return { reason: issue + ' Omit unsafe steps and send the remaining scope for review.' };
  return { role, named: Boolean(input.name || input.team_name), labels: risks(prompt), bundle: {
    id: hash(JSON.stringify([run.revision || 0, rules.trim(), steps])),
    length: steps.length, digest: hash(steps)
  } };
}

export function beginReview(run, brief, toolId) {
  if (!brief.role) return;
  if (run.reviews?.[brief.role]==='missing') (run.missingReplaced ??= {})[brief.role]=true;
  const counts=run.reviewCounts ??= {};
  counts[brief.role]=(counts[brief.role] || 0)+1;
  delete run.lastApproval;
  addRisks(run, brief.labels);
  if (brief.role === 'safety-reviewer') addRisks(run, ['sensitive']);
  if (run.bundle?.id !== brief.bundle.id) {
    run.bundle = brief.bundle;
    run.reviews = {};
    run.receipts = {};
    run.pendingReview = {};
    run.attempts = {};
  }
  const role = brief.role;
  delete run.checked;
  delete (run.receipts ??= {})[role];
  run.reviews[role] = 'pending';
  const attempt = randomUUID();
  (run.reviewEvents ??= []).push({role,revision:run.revision || 0,round:counts[role],startedAt:Date.now(),
    focus:run.reviewPacket?.delta?'delta':'full',result:'pending'});
  run.attempts[role] = attempt;
  run.pendingReview[role] = { id: run.bundle.id, attempt, tool: toolId && hash(toolId), named: brief.named };
}

export function bindReview(run, actor, event, tool) {
  const role = actorRole(event.agent_type);
  const pending = run.pendingReview?.[role];
  if (!role || !pending || !event.agent_id || actor.reviewAttempt ||
      ((pending.named || tool) && pending.tool !== tool) || (pending.named && !tool)) return;
  actor.reviewId = pending.id;
  actor.reviewAttempt = pending.attempt;
  actor.reviewTool = pending.tool;
  actor.reviewRole = role;
  delete run.pendingReview[role];
}

export function verdict(text) {
  if (typeof text !== 'string') return;
  const lines = text.match(/^VERDICT:[ \t]*(?:OK|BLOCKED)[ \t]*$/gim);
  if (!lines?.length) return;
  return lines.length === 1 && /(?:^|\n)VERDICT:[ \t]*OK\s*$/i.test(text) && !languageIssue(text) ? 'ok' : 'blocked';
}

function receipt(run, role) {
  if (!run.bundle?.id || !run.attempts?.[role]) return;
  return hash(JSON.stringify([run.id, run.revision, run.bundle.id, role, run.attempts[role]]));
}

function recordVerdict(run, role, result) {
  if (!result || ['failed','blocked'].includes(run.reviews[role])) return;
  if (result==='ok' && run.reviewPacket?.coverage?.partial) result='blocked';
  run.reviews[role] = result;
  const entry=run.reviewEvents?.findLast(item=>item.role===role);
  if(entry){entry.result=result;entry.endedAt=Date.now();}
  if (run.reviewHistory?.[role]) run.reviewHistory[role].verdict=result;
  if (result === 'ok') (run.receipts ??= {})[role] = receipt(run, role);
  else {
    delete run.receipts?.[role];
    delete run.checked;
  }
}

export function approved(run, role) {
  return !run.reviewPacket?.coverage?.partial && run.reviews?.[role] === 'ok' && Boolean(run.receipts?.[role]) && run.receipts[role] === receipt(run, role);
}

export function receiveReview(run, actor, text) {
  const role = actor.reviewRole;
  if (!role || actor.reviewId !== run.bundle?.id || actor.reviewAttempt !== run.attempts?.[role] ||
      ['failed', 'blocked'].includes(run.reviews[role])) return;
  recordVerdict(run, role, verdict(text));
}

export function finishReview(run, actor) {
  const role = actor.reviewRole;
  if (role && actor.reviewAttempt === run.attempts?.[role] && run.reviews?.[role] === 'pending') {
    run.reviews[role] = 'missing';
    const item=run.reviewEvents?.findLast(entry=>entry.role===role);
    if(item){item.result='missing';item.endedAt=Date.now();}
  }
}

export function reviewStatus(run) {
  const result = { running: [], missingVerdict: [], blocked: [], notStarted: [], approved: [] };
  for (const role of reviewRoles) {
    const state = run.reviews?.[role];
    const agent = Object.values(run.agents || {}).find(a => a.reviewRole === role && a.reviewAttempt === run.attempts?.[role]);
    if (approved(run, role)) result.approved.push(role);
    else if (state === 'blocked' || state === 'failed') result.blocked.push(role);
    else if (state === 'pending' && (run.pendingReview?.[role] || (agent && !agent.endedAt))) result.running.push(role);
    else if (state) result.missingVerdict.push(role);
    else if (outstanding(run).includes(role)) result.notStarted.push(role);
  }
  return result;
}

export function syncReview(run, event, now) {
  const role = reviewRole(event.tool_input?.subagent_type);
  const pending = run.pendingReview?.[role];
  if (!role || !event.tool_use_id) return;
  const tool = hash(event.tool_use_id);
  const actor = Object.values(run.agents).find(a => a.reviewRole === role && a.reviewTool === tool);
  if (pending?.tool !== tool && !actor) return;
  const result = event.tool_response;
  const content = result?.content ?? result;
  const text = Array.isArray(content) ? content.map(c => c?.text).join('\n') : content;
  if (result?.isAsync || ['async_launched','teammate_spawned'].includes(result?.status)) return;
  if (actor) {
    if (actor.reviewAttempt !== run.attempts?.[role]) return;
    if (!actor.endedAt) stopActor(actor, now, event.hook_event_name === 'PostToolUseFailure' ? 'failed' : 'stopped');
    if (event.hook_event_name === 'PostToolUseFailure') run.reviews[role] = 'failed';
    else {
      actor.reportReceived ||= Boolean(text);
      receiveReview(run, actor, text);
      finishReview(run, actor);
    }
    return;
  }
  recordVerdict(run, role, event.hook_event_name === 'PostToolUseFailure' ? 'failed' : verdict(text) || 'unknown');
  delete run.pendingReview[role];
}

export function changed(run, labels) {
  if (run.bundle && !run.bundle.length && run.reviewPacket?.formatKey && !run.reviewPacket.coverage.partial) {
    const roles=reviewRoles.filter(role=>approved(run,role));
    if (roles.length && !outstanding(run).length) run.lastApproval={roles,formatKey:run.reviewPacket.formatKey};
  }
  delete run.reviewOutcome;
  if (run.cardStatus === 'complete') {
    run.reopened = true;
    for (const step of run.steps || []) step.done = false;
  }
  delete run.verifiedKey;
  delete run.shared;
  delete run.reconsidered;
  delete run.reproduction;
  run.revision = (run.revision || 0) + 1;
  addRisks(run, labels);
  delete run.bundle;
  delete run.reviews;
  delete run.pendingReview;
  delete run.attempts;
  delete run.receipts;
  delete run.checked;
  delete run.cardStatus;
  delete run.evidence;
  delete run.currentMeasurement;
  delete run.preflight;
  delete run.chartVerified;
}

export function outstanding(run) {
  if (!run.revision && !run.risks?.length && !run.bundle) return [];
  const {roles}=reviewPolicy(run);
  return roles.filter(role => !approved(run, role));
}

export function assess(run, message) {
  const text = normalize(message);
  if (/<\/?crew-steps\b/i.test(text)) return {code:'internal', reason:'Remove internal review tags from the final answer. Keep only the reviewed text. Never print the brief.'};
  if (run.reviewPacket?.coverage?.partial && run.cardStatus!=='blocked') return {code:'coverage',reason:'Partial review only. Log blocked, disclose the missing coverage and withhold operational steps.'};
  if (languageIssue(text)) return { code: 'language', reason: 'Remove repeated paragraphs and rewrite the garbled passage in the requested answer language. Keep literal code and quotations intact.' };
  const issue = unsafeSQL(text);
  if (issue) return { code: 'unsafe', reason: issue };
  const { length, digest } = run.bundle || {};
  const exact = !run.reviewPacket?.coverage?.partial && length && text.length === length && hash(text) === digest;
  const advice = !exact && hasInstructions(text);
  if (advice || (length && !exact && run.cardStatus !== 'blocked')) {
    return { code: 'steps', reason: 'Unreviewed instructions or changed reply. Review the exact draft in the internal agent brief only. Otherwise log blocked and omit operational advice. Do not print review tags.' };
  }
  const claim = environmentIssue(run, text) || claimIssue(run, text.replace(/(?:\x60{3}|~~~)[\s\S]*?(?:\x60{3}|~~~)/g, ''));
  if (claim) return { code: 'evidence', reason: claim };
  const scope = scopeIssue(run, text);
  if (scope) return { code: 'scope', reason: scope };
  const missing = outstanding(run);
  if (missing.length && (exact || run.cardStatus !== 'blocked')) {
    const status = reviewStatus(run);
    if (status.missingVerdict.length) return { code: 'review', reason: 'Review ended without a valid verdict from ' +
      status.missingVerdict.join(', ') + '. Do not wait or poll. Obtain a fresh verdict once or log blocked and withhold operational advice.' };
    return { code: 'review', reason: 'Missing independent verdict from ' + missing.join(', ') +
      '. Request review with the same rules and steps. If unavailable, log status blocked, omit operational steps and disclose the missing review.' };
  }
}

export function stopCheck(run, event) {
  const text = event.last_assistant_message;
  if (typeof text !== 'string' || !text.trim()) return;
  const needsHandoff = run.mode!=='diagnose' && (run.revision || run.goalKey) &&
    (!['blocked','complete'].includes(run.cardStatus) || !run.checked);
  const problem = assess(run, text) || (needsHandoff && {
    code:'handoff',reason:'Finish the current task card before stopping. Check the exact reply and log complete with current evidence. For missing evidence log blocked first and check the revised reply.'
  });
  if (!problem) {
    run.quality = 'passed';
    return;
  }
  run.quality = problem.code;
  // At most one corrective turn, even when a client omits stop_hook_active.
  if (event.stop_hook_active || run.corrections) return;
  run.corrections = 1;
  return { decision: 'block', reason: 'Crew final check. ' + problem.reason +
    ' Correct the previous response explicitly. Do not repeat rejected instructions. Validate the new reply with run-control.mjs check before stopping.' };
}
