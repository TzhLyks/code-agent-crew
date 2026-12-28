import { realpathSync } from 'node:fs';
import path from 'node:path';
import { hash } from './run-store.mjs';
import { lane, activeAssignments, touch } from './orchestration.mjs';
import { stopActor } from './agent-events.mjs';

// A ticket reserves capacity between PreToolUse and the first attributable
// lifecycle event. Never guess which of two identical launches started first.
export function dispatch(run, event, ticket, now) {
  if (!event.tool_use_id) return;
  const key = hash(event.tool_use_id);
  (run.dispatches ??= {})[key] = {...ticket, startedAt:now};
}

export function connect(run, actor, event, now) {
  if (!event.agent_id || actor.dispatch || !run.dispatches) return;
  const tool = event.tool_use_id && hash(event.tool_use_id);
  const candidates = Object.keys(run.dispatches).filter(key => {
    const ticket = run.dispatches[key];
    return !ticket.uncertain && (tool ? key === tool : ticket.role === actor.role);
  });
  if (candidates.length !== 1) return;
  const key = candidates[0];
  const ticket = run.dispatches[key];
  if (actor.role !== ticket.role && actor.role !== 'worker') return;
  actor.dispatch = key;
  actor.role = ticket.role;
  actor.step = ticket.step;
  touch(run,actor,now);
  delete run.dispatches[key];
}

export function returned(run, event, now, actorFor) {
  if (!event.tool_use_id) return;
  const key = hash(event.tool_use_id);
  const ticket = run.dispatches?.[key];
  const result = event.tool_response || {};
  const failed = event.hook_event_name === 'PostToolUseFailure' || result.is_error || result.isError || result.success === false;
  const asyncLaunch = !failed && (result.isAsync || ['async_launched','teammate_spawned'].includes(result.status) ||
    event.tool_input?.team_name);
  if (ticket && asyncLaunch && !ticket.uncertain) {
    const name = result.teammate_name || result.name || event.tool_input?.name;
    const team = result.team_name || result.teamName || event.tool_input?.team_name;
    const id = result.agentId || result.agent_id || (name && team && name + '@' + team);
    if (id) {
      const info = {agent_id:String(id), agent_type:ticket.role, tool_use_id:event.tool_use_id};
      // Named reviewer and scout mapping is validated by matchLaunch.
      const actor = run.agents[hash(String(id))] || (lane(ticket.role)==='writers' && actorFor(run,info,now));
      if (actor && !actor.endedAt) connect(run,actor,info,now);
    }
  }
  if (!asyncLaunch) {
    const actor = Object.values(run.agents).find(a=>a.dispatch===key);
    if (actor) {
      if (!actor.endedAt) stopActor(actor,now,failed?'failed':'stopped');
      release(actor);
    }
  }
  if (run.dispatches && (!asyncLaunch || ticket && lane(ticket.role)!=='writers')) delete run.dispatches[key];
}

function targetKey(run, event) {
  const file = event.tool_input?.file_path || event.tool_input?.notebook_path;
  if (!file || typeof file!=='string') return;
  let cursor = path.resolve(event.cwd || '.',file);
  const suffix = [];
  // Canonicalize the deepest existing parent too, including new files under
  // an aliased directory. Keep only a run-specific token in telemetry.
  for (;;) {
    try {
      const target = path.join(realpathSync.native(cursor), ...suffix);
      return hash(run.id + (['win32','darwin'].includes(process.platform) ? target.toLowerCase() : target));
    } catch (error) {
      if (error.code !== 'ENOENT' || path.dirname(cursor) === cursor) return;
      suffix.unshift(path.basename(cursor));
      cursor = path.dirname(cursor);
    }
  }
}

export function reserveFile(run, actor, event) {
  if (actor.role !== 'coordinator' && lane(actor.role)!=='writers') return 'Crew scouts and reviewers cannot edit files.';
  if (actor.endedAt) return 'This assignment is closed. Resume the worker before editing.';
  const file = targetKey(run,event);
  if (!file) return 'Cannot identify the file for this edit. Use a single resolvable file path.';
  const owner = Object.values(run.agents).find(a => a !== actor && a.claims?.[file]);
  if (owner) {
    run.fileConflicts = (run.fileConflicts || 0)+1;
    return 'File reserved by ' + owner.role + (owner.step ? ' for step ' + owner.step : '') +
      '. Coordinate a handoff and reread it after release. Never overwrite or retry in a loop.';
  }
  const claim = (actor.claims ??= {})[file] ??= {pending:[]};
  const token = event.tool_use_id ? hash(event.tool_use_id) : 'legacy';
  if (!claim.pending.includes(token)) claim.pending.push(token);
}

// Reveal only the files the coordinator already knows about. Neither the
// queried paths nor the ownership tokens are included in report or status.
export function owners(root, run, input) {
  if (!Array.isArray(input?.files) || !input.files.length || input.files.length>40 ||
      input.files.some(file=>typeof file!=='string' || !file.trim() || file.length>4096 || /[\x00-\x1f]/.test(file))) {
    throw new Error('owners expects {"files":["relative/path"]} on stdin, up to 40 project paths.');
  }
  return input.files.map(file=>{
    const relative = path.relative(root,path.resolve(root,file));
    if (relative==='..' || relative.startsWith('..'+path.sep) || path.isAbsolute(relative)) {
      throw new Error('Check only project paths.');
    }
    const key = targetKey(run,{cwd:root,tool_input:{file_path:file}});
    if (!key) return {file,state:'unknown'};
    const actor = Object.values(run.agents).find(a=>a.claims?.[key]);
    return actor ? {file,state:'reserved',role:actor.role,step:actor.step} : {file,state:'free'};
  });
}

export function settleFile(run,actor,event) {
  if (!actor.claims) return;
  const token = event.tool_use_id ? hash(event.tool_use_id) : 'legacy';
  const key = event.tool_use_id ? Object.keys(actor.claims).find(k => actor.claims[k].pending.includes(token)) :
    targetKey(run,event);
  const claim = actor.claims[key];
  if (!claim) return;
  claim.pending = claim.pending.filter(item=>item!==token);
  if (event.hook_event_name === 'PostToolUse' && actor.role !== 'coordinator') claim.written = true;
  if (!claim.written && !claim.pending.length) delete actor.claims[key];
}

export function shellConflict(run, actor) {
  if (actor.role !== 'coordinator' || activeAssignments(run).some(a=>lane(a.role)==='writers') ||
      Object.values(run.agents).some(a=>Object.keys(a.claims || {}).length)) {
    return 'Use an edit tool for tracked writes. Only the coordinator can run a mutating shell operation once all writers have stopped.';
  }
}

export function release(actor) {
  delete actor.claims;
  delete actor.dispatch;
}
