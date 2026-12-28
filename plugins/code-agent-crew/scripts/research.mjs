import { hash } from './run-store.mjs';
import { checkKinds } from './evidence.mjs';
import { executableText } from './command-policy.mjs';

const shells = new Set(['Bash', 'PowerShell']);
const readers = new Set(['Read', 'Grep', 'Glob', 'LS', 'WebFetch', 'WebSearch']);
const editors = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit']);
const statePath = /(?:^|[\/\s"'=:(])\.(?:cac|repo-crew|go-crew)(?=\/|[\s"']|$)/i;
const normalize = value => String(value || '').replaceAll('\\', '/');
const isolation = 'Crew run isolation: use only context.md and the selected task card. For task lookup use status.mjs. Leave other cards, histories, transcripts and diagnostic exports out of this run.';

// Detect explicit paths only. This is a workflow guard, not a filesystem sandbox.
export function isolationReason(event, task) {
  const { tool_name: tool, tool_input: input = {} } = event;
  if (!shells.has(tool) && !readers.has(tool) && !editors.has(tool)) return;
  const cwd = normalize(event.cwd);
  const paths = shells.has(tool) ? [executableText(input.command)] : [input.file_path, input.notebook_path, input.path, input.glob, input.pattern];
  for (const value of paths) {
    if (!value) continue;
    // Excluding a directory from a broad search is the desired behavior.
    const line=normalize(value);
    // Only ignore literal negated path operands of a simple find invocation.
    // Keep explicit search roots, additional commands and redirects visible.
    const clean=shells.has(tool) && /^\s*find\s/.test(line) && !/[;&|\n$\x60<>]|-(?:exec|ok|delete|fprint)/.test(line)
      ? line.replace(/\s(?:-not|!)\s+-i?path\s+(['"])(?:\*\/|\.\/)?\.(?:cac|repo-crew|go-crew)(?:\/\*{1,2})?\1(?=\s|$)/gi,' ')
      : line;
    const text = clean
      .replace(/(?:^|\s)(?:--exclude-dir[= ]|(?:--glob[= ]|-g\s*)["']?!)(?:["']?)(?:\*\*\/)?\.(?:cac|repo-crew|go-crew)(?:\/\*\*)?["']?(?=\s|$)/gi, ' ')
      .replace(/(?:^|[\s,])!(?:\*\*\/)?\.(?:cac|repo-crew|go-crew)\/\*\*(?=[\s,]|$)/gi, ' ');
    if (/(?:^|[\/\s"'=])\.claude\/projects(?:\/|\b)/i.test(text)) return isolation;
    if (/(?:^|[\s"'=])(?:\.\/)?(?:thinking|diff)\.md(?:$|[\s"'|;&)])/i.test(text)) return isolation;
    if (!statePath.test(text) && statePath.test(cwd)) {
      if (shells.has(tool) || !/^(?:\/|[A-Za-z]:\/)/.test(text)) return isolation;
    }
    for (const match of text.matchAll(/(?:^|[\/\s"'=:(])\.(?:cac|repo-crew|go-crew)(?=\/|[\s"']|$)([^\s"'|;&)]*)/gi)) {
      const suffix = match[1];
      if (suffix === '/context.md' || (task && suffix === '/tasks/' + task + '.md')) continue;
      return isolation;
    }
  }
}

export function classify({ tool_name: tool, tool_input: input = {} }) {
  if (/^mcp__plugin_code-agent-crew_crew-git__(?:inspect|search)$/.test(tool)) return 'research';
  if (tool === 'Read' && statePath.test(normalize(input.file_path)) && /\/tasks\/[^/]+\.md$/.test(normalize(input.file_path))) return 'control';
  if (shells.has(tool)) {
    const command = String(input.command || '');
    if (/\b(?:run-control|task-card|status|experiment|memory|doctor)\.mjs\b|\/scripts[\\/]check\.mjs\b/.test(command.replaceAll('\\','/'))) return 'control';
    if (checkKinds(command).length) return 'check';
    const parts = command.split(/&&|\|\||[;\n|]/).map(s => s.trim());
    const main = parts.find(s => s && !/^(?:cd|pushd|Set-Location|export|set)\s/i.test(s)) || '';
    if (/^(?:(?:\w+=\S+|env)\s+)*(?:go\s+(?:build|test|vet)|golangci-lint|gofmt|pytest|python3?\s+-m\s+(?:pytest|unittest)|node\s+--test|(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test|build|lint)|cargo\s+(?:test|check|build|clippy)|(?:make|task)\s+[\w-]*(?:test|lint|build|verify|check)|(?:\.\/)?(?:mvnw?|gradlew?)\s+(?:test|check|build)|dotnet\s+(?:build|test))\b/i.test(main)) return 'check';
    if (/^(?:git(?:\s+-C\s+\S+)?\s+(?:log|show|diff|status|grep|blame|rev-\S+|branch|ls-files|shortlog|describe|merge-base)|rg|grep|egrep|fgrep|cat|head|tail|wc|pwd|ls|find|fd|tree|stat|nl|cut|sort|awk|more|less|readlink|Get-Content|Get-ChildItem|Select-String|Get-Item|Get-Location|Test-Path|git\s+--no-pager|go\s+(?:list|doc|env))\b/i.test(main) ||
        (/^sed\b/.test(main) && !/\s-\w*i/.test(main))) return 'research';
    return 'other';
  }
  if (readers.has(tool)) return 'research';
  if (editors.has(tool)) return statePath.test(normalize(input.file_path || input.notebook_path)) ? 'control' : 'edit';
  return 'other';
}

function fingerprint(event) {
  const i = event.tool_input || {};
  const command = i.command?.trim().replace(/\s+/g, ' ').replace(/^cd [^;&\n]+&&\s*/i, '');
  return hash(JSON.stringify([event.tool_name, event.cwd, command, i.file_path, i.path,
    i.pattern, i.glob, i.type, i.offset, i.limit, i.pages, i.view, i.page, i.url, i.query, i.output_mode, i['-i']]));
}

export function resetWindow(actor) {
  actor.window = 0;
  actor.recent = [];
}

export function reserve(actor, event, budget) {
  const key = fingerprint(event);
  if (actor.reviewRole && actor.recent.length>=6 && actor.recent.slice(-6).every((v,i,a)=>i<3 || v===a[i-3]) &&
      key===actor.recent.at(-3)) {
    return 'Repeated research: a three-step review loop was detected. Report findings and outstanding evidence now.';
  }
  if (actor.recent.filter(value => value === key).length >= 2) {
    return 'Repeated research: this lookup already ran twice in the last 12 research actions. Reuse the evidence. Record any unresolved question and move to a change, a check or the report. Do not retry the same lookup.';
  }
  const limit = budget + (actor.extended ? 5 : 0);
  if (actor.window >= limit) {
    const extension = event.agent_id || actor.extended ? '' :
      ' For one essential unknown, write the question on the task card and use run-control.mjs extend once in this phase.';
    return 'Research budget reached (' + limit + '). Stop searching. Record findings and the next decision. Implement, verify or report the remaining gap.' + extension;
  }
  actor.window++;
  actor.research++;
  actor.recent.push(key);
  if (actor.recent.length > 12) actor.recent.shift();
}
