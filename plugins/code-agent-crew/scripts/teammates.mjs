import { hash } from './run-store.mjs';
import { bindReview, finishReview, receiveReview, verdict } from './handoff.mjs';
import { roleOf, stopActor } from './agent-events.mjs';
import { release } from './assignments.mjs';

// Only a coordinator launch and a matching runtime response can assign a
// named teammate. A display name, pasted envelope or idle event cannot vote.
export function rememberLaunch(run, event) {
  if (event.agent_id || !event.tool_use_id) return;
  const input = event.tool_input;
  const role = roleOf(input.subagent_type);
  const writer = role === 'general-purpose' && (!input.subagent_type || input.subagent_type === role);
  if (!writer && (input.subagent_type !== 'code-agent-crew:' + role || role === 'worker')) return;
  const tool = hash(event.tool_use_id);
  (run.launches ??= {})[tool] = {
    role, writer, name: input.name && hash(input.name), team: input.team_name && hash(input.team_name)
  };
}

function deliverPending(run, actor) {
  const delivery = actor.delivery;
  if (actor.reviewRole && delivery && delivery.attempts[actor.reviewRole] === actor.reviewAttempt) {
    receiveReview(run, actor, 'VERDICT: ' + delivery.value.toUpperCase());
  }
  delete actor.delivery;
}

export function matchLaunch(run, event, now, actorFor) {
  const tool = event.tool_use_id && hash(event.tool_use_id);
  const launch = run.launches?.[tool];
  if (!launch) return false;
  delete run.launches[tool];
  const result = event.tool_response || {};
  const input = event.tool_input;
  const id = result.agentId || result.agent_id;
  const name = result.teammate_name || result.name || input.name;
  const team = result.team_name || result.teamName || input.team_name;
  const named = Boolean(launch.team || team || result.status === 'teammate_spawned');
  const missing = () => {
    if (launch.writer && run.dispatches?.[tool]) run.dispatches[tool].uncertain = true;
    if (run.pendingReview?.[launch.role]?.tool === tool) {
      delete run.pendingReview[launch.role];
      run.reviews[launch.role] = 'missing';
    }
    return true;
  };
  const expected = launch.writer ? launch.role : 'code-agent-crew:' + launch.role;
  if (event.agent_id || (input.subagent_type || 'general-purpose') !== expected ||
      (launch.name && (!name || launch.name !== hash(name))) ||
      (launch.team && (!team || launch.team !== hash(team))) ||
      result.success === false || result.is_error || result.isError || result.error) return missing();
  if (!(named || result.isAsync || result.status === 'async_launched')) return false;
  const member = name && team && hash(name + '@' + team);
  if (!id && (!member || result.status !== 'teammate_spawned' || !(result.team_name || result.teamName))) return missing();
  const key = id ? hash(String(id)) : member;
  const known = run.agents[key];
  if (known?.endedAt || (known?.reviewAttempt && known.reviewTool !== tool) ||
      (known && !['worker',launch.role].includes(known.role))) return missing();
  const agent = { agent_id: id || name + '@' + team, agent_type: expected };
  const actor = actorFor(run, agent, now);
  bindReview(run, actor, agent, tool);
  deliverPending(run, actor);
  if (member) (run.members ??= {})[member] = key;
  return true;
}

export function sentMessage(run, actor, event) {
  const input = event.tool_input || {};
  const result = event.tool_response;
  const to = input.to ?? input.recipient;
  const text = input.message ?? input.content;
  if (!event.agent_id || actor.endedAt || to !== 'team-lead' ||
      (input.recipient && input.recipient !== to) || (input.type && input.type !== 'message') ||
      !result || typeof result !== 'object' || result.is_error || result.isError || result.error || result.success === false ||
      (result.status && /^(?:error|failed|denied)$/i.test(result.status)) ||
      typeof text !== 'string' || !text.trim()) return;
  const role = roleOf(event.agent_type || 'worker');
  if (role !== 'worker' && role !== actor.role) return;
    if ((actor.reviewRole || ['reviewer','safety-reviewer'].includes(actor.role)) && !verdict(text)) return;
  actor.reportReceived = true;
  // Some gateways expose an opaque agent ID until TeammateIdle supplies
  // the link to name@team. Hold only a label and the current attempts.
  if (!actor.reviewRole && verdict(text)) {
    if (actor.delivery?.value !== 'blocked') actor.delivery = { value: verdict(text), attempts: { ...run.attempts } };
    return;
  }
  receiveReview(run, actor, text);
}

export function teammateIdle(run, event, now, actorFor) {
  if (!event.agent_id || !event.teammate_name || !event.team_name) return;
  const member = hash(event.teammate_name + '@' + event.team_name);
  const key = run.members?.[member];
  const assigned = run.agents[key];
  if (!assigned || assigned.endedAt) return;
  const actual = hash(event.agent_id);
  const actor = actorFor(run, event, now);
  if (actor !== assigned) {
    // Reconcile only a name-based placeholder with no observed activity.
    if (key !== member || assigned.calls || assigned.reportReceived || actor.reviewAttempt ||
        actor.endedAt || !['worker',assigned.role].includes(actor.role)) return;
    if (actor.dispatch && assigned.dispatch && actor.dispatch !== assigned.dispatch) return;
    for (const field of ['role','reviewId','reviewAttempt','reviewTool','reviewRole','step','dispatch']) {
      if (assigned[field] !== undefined) actor[field] = assigned[field];
    }
    actor.startedAt = Math.min(actor.startedAt, assigned.startedAt);
    delete run.agents[key];
    run.members[member] = actual;
  }
  deliverPending(run, actor);
  finishReview(run, actor);
  release(actor);
  stopActor(actor, now, actor.reportReceived ? 'reported' : 'idle');
}
