import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { cardId, isDirectory, projectRoot, stateNames, statIfPresent } from './state.mjs';
import { latestMetrics, pendingWork } from './run-store.mjs';

function summarize(id, file, text) {
  let title = '';
  let status = 'unknown';
  let remaining = '';
  let field;
  let fence;
  // Trust append order over timestamps. Ignore examples and quoted user requests.
  for (const line of text.split(/\r?\n/)) {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (marker) {
      if (!fence) fence = marker;
      else if (marker.startsWith(fence)) fence = undefined;
      continue;
    }
    if (fence) continue;
    if (!title && line.startsWith('# ')) title = line.slice(2).trim();
    const label = /^(?:[-*] +)?(?:\*\*)?(Status|Remaining)(?:\*\*)? *[:—–-] *(?:\*\*)? *(.*)$/i.exec(line);
    if (label) {
      field = label[1].toLowerCase();
      if (field === 'status') {
        status = label[2].trim() || 'unknown';
        remaining = '';
      } else remaining = label[2].trim();
    } else if (field && /^\s+\S/.test(line)) {
      if (field === 'status') status += ' ' + line.trim();
      else remaining += ' ' + line.trim();
    } else if (line.trim()) field = undefined;
  }
  const clip = value => value.length > 220 ? value.slice(0, 219) + '…' : value;
  return { id, title: clip(title || id), status: clip(status), remaining: clip(remaining), path: file };
}

async function listCards(root, args) {
  if (!path.isAbsolute(root)) throw new Error('Expected an absolute project directory');
  if (args[0] === '--task') {
    args.shift();
    if (!args.length) throw new Error('Missing task ID');
  }
  if (args.length > 1) throw new Error('Expected at most one task ID');
  const target = args.length ? cardId(args[0]) : undefined;
  const cards = new Map();
  for (const state of stateNames) {
    const base = path.join(root, state);
    const tasks = path.join(base, 'tasks');
    if (!await isDirectory(base) || !await isDirectory(tasks)) continue;
    const names = target ? [target + '.md'] : (await readdir(tasks)).sort();
    for (const name of names) {
      if (!name.endsWith('.md')) continue;
      const id = name.slice(0, -3);
      if (cards.has(id)) continue;
      const file = path.join(tasks, name);
      const info = await statIfPresent(file);
      if (!info) continue;
      if (!info.isFile()) {
        if (target) throw new Error('Expected regular file: ' + file);
        continue;
      }
      const summary = summarize(id, file, await readFile(file, 'utf8'));
      if (target) return [summary];
      cards.set(id, summary);
    }
  }
  return [...cards.values()];
}

try {
  const root = await projectRoot();
  const cards = await listCards(root, process.argv.slice(2));
  const runs = await latestMetrics(root, new Set(cards.map(card => card.id)));
  for (const card of cards) {
    const run = runs.get(card.id);
    if (!run) continue;
    if (card.status==='complete' && (run.coverage?.partial || (!['implementation','review'].includes(run.mode) && await pendingWork(root,card.id)) ||
        (run.mode==='review' && run.handoffStatus!=='complete'))) {
      card.status='blocked';
      card.remaining='Unfinished implementation. Reconcile live work, then use --task '+card.id+' --resume-review.';
    }
    card.run = process.argv.length > 2 ? run : {
      draftRejections:run.totals.draftRejections,latestDraftIssues:run.draftRejections,
      efficiency:run.totals.efficiency,phaseSeconds:run.totals.phaseSeconds,latestCoverage:run.coverage,
      phase: run.phase, elapsedSeconds: run.totals.observedSeconds, compactions: run.totals.compactions,
      calls: run.totals.calls, blocked: run.totals.blocked, gatewayFailures: run.totals.gatewayFailures,
      records: run.totals.records, legacyRecords: run.totals.legacyRecords, gapSeconds: run.totals.gapSeconds
    };
  }
  console.log(JSON.stringify(cards));
} catch (error) {
  console.error('Code Agent Crew status failed:', error.message);
  process.exitCode = 1;
}
