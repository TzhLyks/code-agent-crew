import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import path from 'node:path';
import { cardId, isDirectory, stateNames, statIfPresent } from './state.mjs';

// Read before taking the session lock. Only the fixed fields below are written.
// Timestamps and phase headings always come from the runtime.
export async function readEntry(stream) {
  stream.setEncoding('utf8');
  let text = '';
  for await (const chunk of stream) {
    text += chunk;
    if (text.length > 16000) throw new Error('Task entry is too long');
  }
  let fields;
  try { fields = JSON.parse(text); }
  catch { throw new Error('log requires one JSON object on stdin. See run-control.mjs log --help.'); }
  if (fields && typeof fields==='object' && !Array.isArray(fields)) {
    if (fields.status==='in_progress' || (!fields.status && fields.goals)) fields.status='in progress';
    fields.done ??= fields.summary;
    for (const key of ['files','checks']) {
      if (Array.isArray(fields[key]) && fields[key].every(s=>typeof s==='string')) fields[key]=fields[key].join(', ');
    }
    if (fields.status==='blocked') {
      fields.files ??= 'not reported';
      fields.checks ??= 'not reported';
    }
    if (fields.status==='in progress') {
      fields.files ??= 'not reported';
      fields.checks ??= 'not reported';
      fields.remaining ??= 'Verify the outstanding goals';
    }
    if (fields.status==='complete') fields.remaining ??= 'none';
  }
  const keys = ['status', 'done', 'files', 'checks', 'remaining'];
  if (!['in progress', 'blocked', 'complete'].includes(fields?.status)) {
    throw new Error('Expected status in progress, blocked or complete');
  }
  const body = keys.map(key => {
    const value = fields[key];
    if (typeof value !== 'string' || !value.trim()) throw new Error('Missing entry field: ' + key);
    const title = key[0].toUpperCase() + key.slice(1);
    return '- **' + title + '** — ' + value.trim().replace(/[\r\n]+/g, ' ');
  }).join('\n');
  return { body, fields, status: fields.status };
}

export async function appendMetrics(root, run, summary) {
  const sum = key => summary.agents.reduce((n, a) => n + (Number(a[key]) || 0), 0);
  const clean = value => String(value).replace(/[^a-z0-9_-]/gi, '').slice(0, 32);
  const actors = summary.agents.map(a => clean(a.role) + ' (' + clean(a.outcome) + ')');
  const timing = summary.phases.map(p => clean(p.phase) + ' ' + p.elapsedSeconds + 's');
  const reviews = Object.entries(summary.reviews).map(([role, state]) => clean(role) + ' ' + clean(state));
  const lines = [
    '- **Run metrics** — ' + summary.elapsedSeconds + 's elapsed including waits. ' + timing.join(', ') + '.',
    '- **Tools** — ' + sum('calls') + ' admitted, ' + sum('research') + ' research, ' +
      sum('edits') + ' successful edits, ' + sum('checks') + ' check calls, ' + sum('blocked') +
      ' denials, ' + sum('failures') + ' failures.',
    '- **Agents** — ' + actors.join(', ') + '.',
    '- **Review outcomes** — ' + (reviews.join(', ') || 'none recorded') + '. Final check ' +
      clean(run.quality || 'unavailable') + ', ' + summary.corrections + ' corrections requested.'
  ];
  if (summary.coverage?.partial) lines.push('- **Partial review** — '+summary.coverage.redacted+' redacted, '+summary.coverage.omitted+' omitted. Full approval withheld.');
  if (summary.efficiency.researchPercent!=null) lines.push('- **Research** — '+summary.efficiency.researchPercent+'% of admitted tool calls.');
  if (summary.coordination) {
    const c = summary.coordination;
    lines.push('- **Coordination** — ' + clean(summary.schedule.profile) + ', ' + clean(summary.schedule.complexity) +
      ', ' + c.fileConflicts + ' file conflicts, ' + c.sharedDeliveries + ' context deliveries, ' +
      c.gaps + ' gaps between hooks (' + c.gapSeconds + 's).');
    if (summary.plan.length) lines.push('- **Plan** — ' + summary.plan.map(s=>s.step+' '+s.state).join(', ') + '.');
    lines.push('- **Latest schedule** — '+summary.schedule.execution+', '+summary.schedule.modelProfile+'.');
    if (summary.checkResults?.length) lines.push('- **Foreground exits** — '+summary.checkResults.map(c=>
      'r'+c.revision+' '+c.kinds.join('/')+' '+c.exitCode).join(', ')+'.');
    if (summary.mode==='implementation' || summary.mode==='review') {
      const r=summary.regression;
      lines.push('- **Regression** — '+r.compared+'/'+r.baselines+' compared, '+r.pending+' pending, '+
        r.regressions+' regressions, '+r.unchangedFailures+' recurring failure IDs. Design review recorded: '+summary.reconsidered+'.');
    }
    if (summary.reproduction) lines.push('- **Scenario** — '+summary.reproduction+'.');
    if (summary.benchmark) {
      const b=summary.benchmark;
      lines.push('- **Benchmark** — '+b.action+', '+b.samples+' samples, median '+b.median+' '+b.unit+
        (b.action==='compare'?', change '+b.changePercent.toFixed(2)+'%':'')+'.');
    }
  }
  if (run.quality && !['passed','draft-checked'].includes(run.quality)) {
    lines.push('- **Status** — blocked', '- **Remaining** — Resolve the final check (' + clean(run.quality) + ') before using the handoff.');
  } else if (run.reopened) {
    lines.push('- **Status** — in progress', '- **Remaining** — Recheck the changes made after the last handoff.');
  }
  await appendEntry(root, run, run.endedAt, lines.join('\n'));
}

export async function appendEntry(root, run, now, body) {
  const name = cardId(run.task) + '.md';
  for (const state of stateNames) {
    const base = path.join(root, state);
    const tasks = path.join(base, 'tasks');
    if (!await isDirectory(base) || !await isDirectory(tasks)) continue;
    const file = path.join(tasks, name);
    const info = await statIfPresent(file);
    if (!info) continue;
    if (!info.isFile() || info.nlink !== 1) throw new Error('Expected an unlinked regular card');
    const handle = await open(file, constants.O_WRONLY | constants.O_APPEND | (constants.O_NOFOLLOW || 0));
    try {
      const actual = await handle.stat();
      if (actual.dev !== info.dev || actual.ino !== info.ino || actual.nlink !== 1) {
        throw new Error('The task card changed during the update');
      }
      await handle.writeFile('\n\n### ' + new Date(now).toISOString() + ' — ' + run.phase + '\n' + body + '\n');
      return;
    } finally {
      await handle.close();
    }
  }
  throw new Error('Create the selected task card before logging progress');
}
