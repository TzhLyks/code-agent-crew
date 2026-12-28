const shells = ['Bash', 'PowerShell'];
const diagnostic = /^(?:(?:kubectl|oc)(?:\s+(?:-n|--namespace|--context|--kubeconfig)(?:=|\s+)\S+)*\s+(?:logs|get|describe|version|events|top|diff)|helm\s+(?:status|history|list|version|lint|template)|docker\s+(?:ps|logs|inspect)|git\s+(?:status|log|diff|show|branch --show-current)|go\s+(?:test|vet|build|version)|golangci-lint\s+run|pytest|python3?\s+-m\s+pytest|node\s+--test|(?:npm|pnpm|yarn)\s+(?:run\s+)?(?:test|build|lint)|cargo\s+(?:test|check|build)|dotnet\s+(?:test|build))\b/i;

export function isDiagnostic(line) {
  const cmd = line.trim().replace(/^\$\s+/, '');
  if (!diagnostic.test(cmd)) return false;
  return !/[;&|<>$()\x60\r\n]|\b(?:secrets?|tokens?|exec|apply|delete|destroy|patch|scale|restart|deploy|upgrade|uninstall|create|reset|push|remove)\b|--(?:raw|fix|post-renderer|output-dir|exec|kube-token)\b/i.test(cmd);
}

export function omitDiagnostics(text) {
  return text.replace(/^(?:\x60{3}|~~~)(?:sh|bash|shell|powershell|ps1|zsh)?[ \t]*\r?\n([\s\S]*?)^(?:\x60{3}|~~~)[ \t]*$/gim,
    (block, code) => code.trim() && code.trim().split(/\r?\n/).every(line => !line.trim() || isDiagnostic(line)) ? '' : block)
    .split(/\r?\n/).map(line => {
      const stripped = line.trim().replace(/^(?:[-*]|\d+[.)])\s+/, '')
        .replace(/^(?:(?:please|then|затем)\s+)?(?:run|execute|check|запусти(?:те)?|выполни(?:те)?|проверь(?:те)?)[ :]+/iu, '');
      if (isDiagnostic(stripped.replace(/^\x60([^\x60]+)\x60[.]?$/, '$1'))) return '';
      return line.replace(/\x60([^\x60]+)\x60/g, (match, code) => isDiagnostic(code) ? '' : match);
    }).join('\n');
}

const gitLoss = /(?:^|[\s;&|("'\/])git(?:\.exe)?(?:\s+(?:-C|--git-dir|--work-tree)(?:=|\s+)(?:"[^"]+"|'[^']+'|[^\s]+))*\s+(?:checkout\s+(?:[^\n;&|]*?\s)?--\s|checkout\s+(?:-f|--force|\.\s*(?:$|[;&|]))|restore\b(?!\s+--help)|reset\s+[^\n;&|]*--hard|clean\s+(?=[^\n;&|]*(?:-\w*f|--force))(?![^\n;&|]*(?:-\w*n|--dry-run))|stash\s+(?:drop|clear)|switch\s+(?:-f|--discard-changes))/i;
const bulkKill = /(?:^|[\s;&|("'\/])(?:pkill|killall|Stop-Process\s+-(?:Name|ProcessName)|taskkill(?:\.exe)?\s+.*\/im|xargs\s+[^;\n|]*\bkill|kill\s+(?:-9|-KILL)|kill\s+(?:\$\(|\x60)|Get-Process\b[^\n]*\|\s*Stop-Process)(?=\s|$|[("'$])/i;
const app = /(?:^|[\s;&|\/])(?:python(?:3(?:\.\d+)?)?(?:\.exe)?\s+(?:-m\s+)?(?:[\w.\/-]*\/)?(?:main\.py|app\.py|server\.py|manage\.py\s+runserver|uvicorn|flask\s+run)|uvicorn|gunicorn|go\s+run|(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:start|dev|serve)|node\s+(?:\.\/)?(?:server|main|app)\.[cm]?js|docker(?:\s+|-)compose\s+up|(?:make|task)\s+(?:run|serve|start)|local-process\.mjs["']?\s+run)(?:\s|$)/i;
const request = /\b(?:curl(?:\.exe)?|Invoke-(?:RestMethod|WebRequest))\b[^\n;&|]*(?:\s(?:-X\s*|--request[= ]|-Method\s+)(?:POST|PUT|DELETE|PATCH)\b|\s(?:-d|--data(?:-\w+)?|-F|--form|--json|--upload-file)(?:\s|=))/i;

export function operational(text) {
  // Only exempt a recognized generator invocation. Scan the rest of the line
  // as usual so a chained service start still needs preflight.
  const normalized = text.replaceAll('\\', '/').replace(
    /(^|[\s;&|])go\s+run\s+github\.com\/(?:sqlc-dev|kyleconroy)\/sqlc\/cmd\/sqlc(?:@[\w.+-]+)?\s+generate(?=\s|$|[;&|])/gi, '$1sqlc generate');
  return bulkKill.test(text) || request.test(text) || app.test(normalized);
}

// Remove literal stdin only for the Crew helper. Leave shell scripts, active
// substitutions, redirections and subsequent commands visible to the guards.
export function executableText(input) {
  return String(input || '')
    .replace(/(run-control\.mjs["']?\s+(?:log|check|preflight|owners))\s+(?:<<<\s*)?'(\{[^'\r\n]*\})'(?=\s*$)/i,'$1')
    .replace(/^printf\s+'%s(?:\\n)?'\s+'\{[^'\r\n]*\}'\s*\|\s*(?=node\s+[^|;\n]*run-control\.mjs["']?\s+(?:log|check|preflight|owners)\s*$)/i,'')
    .replace(/(check\.mjs["']?\s*)<<\s*'(\w+)'[ \t]*\r?\n[\s\S]*?^\2[ \t]*$/gim,'$1')
    .replace(/@'\r?\n[\s\S]*?^'@(?=\s*\|\s*node\s+[^|;\n]*check\.mjs["']?\s*$)/gim,'')
    .replace(/((?:run-control|experiment|memory)\.mjs["']?\s+(?:check|log|preflight|owners|probe|measure|baseline|compare|add)\b[^;&|<>\n]*?)<<\s*'(\w+)'[ \t]*\r?\n[\s\S]*?^\2[ \t]*$/gim, '$1')
    .replace(/@'\r?\n[\s\S]*?^'@(?=\s*\|\s*node\s+[^|;\n]*(?:run-control|experiment|memory)\.mjs["']?\s+(?:check|log|preflight|owners|probe|measure|baseline|compare|add)\b)/gim, '');
}

export function commandPolicy(run, event, actor) {
  if (!shells.includes(event.tool_name)) return;
  const command = executableText(event.tool_input?.command);
  const report = /run-control\.mjs["']?\s+(?:report|next)\b/i.test(command);
  const actions = command.trim().split(/(?:&&|\|\||[;\n|])/).map(s => s.trim()).filter(Boolean);
  const sleep = actions.some(s => /^(?:\/(?:usr\/)?bin\/)?(?:sleep|Start-Sleep)\s+/i.test(s));
  const filler = actions.every(s => /^(?:sleep|Start-Sleep|echo|printf|Write-(?:Output|Host)|true|date|(?:\/(?:usr\/)?bin\/)sleep)(?:\s|$)/i.test(s));
  const loop = actions.some(s => /^(?:while|until|for(?:each)?)(?:\s|\()/i.test(s));
  const tracking = run.phase === 'review' || Object.values(run.agents).some(a => a !== actor && !a.endedAt);
  if ((sleep && (report || filler || (tracking && /\b(?:agent|reviewer|waiting)\b/i.test(command)))) ||
      (report && loop)) {
    return { category: 'poll', reason: 'Do not sleep or poll for agents. A missing verdict is terminal. Wait for a live notification only while the role is running.' };
  }
  if (report && tracking) {
    const key = JSON.stringify([run.revision, run.reviews, run.clock?.epoch, run.steps,
      Object.values(run.agents).map(a => [a.endedAt, a.reportReceived, a.warnedAt])]);
    if (actor.pollKey !== key) {
      actor.pollKey = key;
      actor.pollCount = 0;
    }
    if (++actor.pollCount > 2) return { category: 'poll', reason: 'No new agent event. Use the previous reviewStatus. Do not repeat this report until an agent changes state.' };
  }
  if (gitLoss.test(command) || /\bgit\s+checkout\s+(?:HEAD\s+|\.{1,2}[\\/]|[^\s;&|]+\.\w+(?:\s|$))/i.test(command)) {
    return { category: 'git', ask: true, reason: 'This Git operation can discard staged or unstaged work. Preserve the diff and apply a targeted edit. Confirm only if the affected paths may be discarded.' };
  }
  if (bulkKill.test(command)) return { category: 'process', reason: 'Do not terminate processes by pattern or force. Stop the exact background task or use the PID returned by local-process.mjs.' };
  if (/\b(?:terraform\s+destroy|kubectl\s+(?:-[^\n;&|]*?\s+)?delete|rm\s+(?:-[a-z]*r[a-z]*f|-[a-z]*f[a-z]*r|--recursive)|Remove-Item\s+.*-Recurse)\b/i.test(command)) {
    return { category: 'destructive', ask: true, reason: 'Confirm the exact deletion target and recovery plan before proceeding.' };
  }
  if (!operational(command)) return;
  const risk = run.preflight?.effects;
  if (risk === 'read-only' && request.test(command)) {
    return { category: 'startup', reason: 'A read-only startup assessment cannot authorize a mutating request. Verify isolation or confirm shared effects separately.' };
  }
  if (!risk || risk === 'unknown') return { category: 'startup', reason: 'Check for startup jobs and writes through configured services, even on localhost. Send runtime, dependency, limit and side-effect findings to run-control.mjs preflight before starting or sending a mutating request.' };
  if (risk === 'shared' || (request.test(command) && /\b(?:prod|production|live|stage|staging)\b/i.test(command))) {
    return { category: 'startup', ask: true, reason: 'This test may change shared state or reach live services. Prefer isolated fixtures. Confirm this operation and its side effects.' };
  }
}
