// Store only comparisons. Paths, endpoints, environment values and credentials
// do not belong in the metrics. This is a declaration, not a sandbox.
const comparison = ['match', 'different', 'unknown'];
const clean = version => String(version || '').trim().toLowerCase().replace(/\s+/g, '');
export function preflight(input) {
  if (!input || !comparison.includes(input.dependencies) || !comparison.includes(input.limits) ||
      !['isolated', 'read-only', 'shared', 'unknown'].includes(input.effects)) {
    throw new Error('Expected local, target, dependencies and limits (match/different/unknown), effects (isolated/read-only/shared/unknown).');
  }
  const local = clean(input.local);
  const target = clean(input.target);
  const known = version => /\d/.test(version) && !/unknown|latest/.test(version);
  const runtime = known(local) && known(target) ? (local === target ? 'match' : 'different') : 'unknown';
  return { runtime, dependencies: input.dependencies, limits: input.limits, effects: input.effects,
    comparable: [runtime, input.dependencies, input.limits].every(v => v === 'match') };
}

export function environmentIssue(run, text) {
  if (run.preflight && !run.preflight.comparable &&
      /(?:production (?:parity|equivalence) (?:verified|confirmed)|(?:identical to|matches) (?:the )?prod(?:uction)?\b|прод\p{L}* (?:проверен|полностью совпада)|проблема (?:точно )?в окружении|код (?:точно )?ни при ч[её]м)/iu.test(text)) {
    return 'The runtime, pinned dependencies or resource limits differ or are unknown. Report the local result and name the untested production conditions.';
  }
  if (run.risks?.includes('infrastructure') && !run.chartVerified &&
      /(?:helm (?:chart |schema )?(?:passed|validated|verified)|chart schema (?:passed|validated)|схема чарт[а-я]* (?:проверена|прошла)|чарт (?:проверен|прош[её]л))/iu.test(text)) {
    return 'Plain YAML parsing cannot validate the deployed chart. Run Helm validation with the target version and values or report the gap.';
  }
}

export function rememberChart(run, event) {
  const cmd = event.tool_input?.command || '';
  if (!/\bhelm\s+(?:lint|template)\b/i.test(cmd)) return;
  const result = event.tool_response;
  run.chartVerified = event.hook_event_name === 'PostToolUse' &&
    !/[|;\n]|--skip-schema-validation/.test(cmd) && /(?:^|\s)(?:-f|--values)(?:=|\s)/.test(cmd) &&
    (/\s--version(?:=|\s)/.test(cmd) || /\bhelm\s+(?:lint|template)\s+(?:\S+\s+)?(?:\.\/|\.\s|\/|[^\s]+\.tgz\b)/.test(cmd)) &&
    !result?.interrupted && !result?.isAsync && !event.tool_input?.run_in_background &&
    (result?.exitCode === 0 || (result?.exitCode == null && result?.interrupted === false && typeof result.stdout === 'string'));
}
