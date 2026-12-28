import { hash } from './run-store.mjs';

// Only compare foreground test commands at one cwd. Never store command
// lines, file names, client logs or test names in the run record.
export function observeTests(run, event, output, ambiguous, state) {
  const command = String(event.tool_input?.command || '').trim();
  if (!command ||
      /[;&|\r\n]|(?:^|\s)(?:--collect-only|--listTests|-list|-bench|--no-run)(?:[=\s]|$)/i.test(command)) return;
  const rev = run.revision || 0;
  const key = hash(JSON.stringify([run.baselineId || run.id,event.cwd,event.tool_name,command]));
  const failures = [...new Set([...output.matchAll(/^[ \t]*(?:--- FAIL:[ \t]+|FAILED[ \t]+|not ok \d+ - )([^\r\n]+)/gm)]
    .map(m=>hash((run.baselineId || run.id)+m[1].replace(/\s+\([\d.]+s\)\s*$/,'').trim())))].sort();
  const observed = /^(?:ok[ \t]+\S+|[#ℹ] pass [1-9]\d*|.*\b[1-9]\d* (?:tests? )?passed\b|PASS\b|test result: ok\. [1-9]|Ran [1-9]\d* tests? in )/im.test(output) &&
    !/^[#ℹ] pass 0\b|^Ran 0 tests?\b/im.test(output);
  const result = ambiguous || event.tool_response?.interrupted ? 'unknown' : state==='passed' && observed ? 'passed' :
    state==='failed' && failures.length ? 'failed' : 'unknown';
  if (['debug','e2e'].includes(run.mode)) {
    if (run.preflight?.effects==='isolated' && (run.mode==='debug' ||
        /(?:e2e|end[-_]?to[-_]?end|integration|acceptance|system[-_]?test)/i.test(command))) {
      run.experimentSeq=(run.experimentSeq || 0)+1;
      run.reproduction = result;
    }
    return;
  }
  if (!['implementation','review'].includes(run.mode)) return;
  const rows = run.testPairs ??= {};
  if (!rows[key] && Object.keys(rows).length>=40) return;
  const row = rows[key] ??= {};
  const sample = {result, failures:failures.slice(0,100), truncated:failures.length>100};
  if (!rev) {
    // Never replace a usable baseline with a different set of failures.
    if (!row.before || row.before.result==='unknown') row.before = sample;
  } else {
    row.after = sample;
    row.revision = rev;
  }
}

export function regression(run) {
  if (run.regressionSummary) return run.regressionSummary;
  const report = {baselines:0, compared:0, passed:0, unchangedFailures:0, regressions:0, pending:0};
  for (const row of Object.values(run.testPairs || {})) {
    const usable = row.before && row.before.result!=='unknown';
    const current = run.revision && row.revision===run.revision && row.after;
    if (usable) report.baselines++;
    if (current?.result==='passed') report.passed++;
    if (current?.result==='unknown') {
      if (!usable) report.pending++;
    } else if (current?.result==='failed') {
      if (usable && !current.truncated && !row.before.truncated &&
          current.failures.every(id=>row.before.failures.includes(id))) {
        report.unchangedFailures += current.failures.length;
      } else report.regressions++;
    }
    if (!usable) continue;
    if (!current || current.result==='unknown') report.pending++;
    else report.compared++;
  }
  return report;
}

export function finalEvidence(run, fields) {
  if (fields.status!=='complete') return '';
  if (run.mode==='debug' && !['passed','failed'].includes(run.reproduction)) {
    throw new Error('Reproduce the symptom on an isolated fixture with a test or probe. Otherwise log blocked.');
  }
  if (run.mode==='e2e' && run.reproduction!=='passed') throw new Error('An isolated passing scenario or asserted local probe is required.');
  if (run.mode==='benchmark' && !run.benchmark?.samples) throw new Error('Run the local benchmark helper before completion.');
  if (!['implementation','review'].includes(run.mode)) return '';
  if (run.mode==='review' && run.resume?.state!=='matched') throw new Error('Prior worktree or baseline cannot be authenticated. Record the new review and log blocked for the original implementation.');
  if (run.reproduction==='failed') throw new Error('The application probe failed. Correct the behavior and repeat it or log blocked.');
  const r=regression(run);
  if (!r.baselines || !r.compared || r.pending || r.regressions || !r.passed) {
    throw new Error('Regression evidence missing or failing. Run a real test before editing and repeat the exact command in the same directory after the last edit. Inspect report. Log blocked if unavailable.');
  }
  if (r.unchangedFailures && !fields.existingFailures?.trim?.()) throw new Error('Disclose existing failures in existingFailures and the final answer.');
  const keys=['risk','alternative','decision','behavior'];
  if (keys.some(k=>typeof fields.reflection?.[k]!=='string' || fields.reflection[k].trim().length<10 ||
      /[\r\n]/.test(fields.reflection[k])) || new Set(keys.map(k=>fields.reflection[k].trim())).size!==keys.length) {
    throw new Error('Review the first implementation. Supply reflection with distinct risk, alternative, decision and observed behavior strings (10+ characters each).');
  }
  run.reconsidered = true;
  const notes=keys.map(k=>'\n- **'+k[0].toUpperCase()+k.slice(1)+'** — '+fields.reflection[k].trim());
  if (r.unchangedFailures) notes.push('\n- **Existing failures** — '+fields.existingFailures.replace(/[\r\n]+/g,' '));
  return notes.join('');
}
