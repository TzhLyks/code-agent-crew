import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { executableText, omitDiagnostics, operational } from './command-policy.mjs';

const installed = fileURLToPath(new URL('./', import.meta.url));
const shell = event => ['Bash', 'PowerShell'].includes(event.tool_name);

export function privateState(event) {
  const input = event.tool_input || {};
  const deny = 'Crew runtime state is private. Use run-control.mjs report, check or log. Only the assigned reviewer can supply a verdict.';
  if (shell(event)) {
    const cmd = executableText(input.command).replaceAll('\\', '/');
    if (/\b(?:withRun|beginReview|receiveReview|bindReview|syncReview)\b|\b(?:run-store|run-engine|run-hook|record-request|agent-events|card-log|handoff)\.mjs\b|\.cac\/+runs\b|\bCLAUDE_CODE_SESSION_ID\s*=/i.test(cmd)) return deny;
    if (/(?:(?:code|claude)-agent-crew|CLAUDE_PLUGIN_ROOT)[^;&|\n]*\/(?:scripts|hooks)\/|\.(?:cac|repo-crew|go-crew)\/(?:tasks|context)/i.test(cmd) &&
        /(?:\b(?:sed\s+-\S*i|tee|mv|cp|rm|Set-Content|Add-Content|Remove-Item)\s|>\s*["']?[^&\s])/i.test(cmd)) return deny;
    if (/\bmemory\.mjs["']?\s+(?:forget|add|init)\b/i.test(cmd) ||
        (event.agent_id && /\b(?:run-control|task-card|setup|memory|experiment|check|doctor)\.mjs\b/i.test(cmd))) return deny;
  } else if (['Edit','MultiEdit','Write','NotebookEdit'].includes(event.tool_name)) {
    const file = String(input.file_path || input.notebook_path || '').replaceAll('\\', '/');
    if (/(?:^|\/)\.cac\/memory(?:\/|$)/i.test(file) ||
        /(?:(?:code|claude)-agent-crew|CLAUDE_PLUGIN_ROOT)[^;]*\/(?:scripts|hooks)\//i.test(file) ||
        path.resolve(event.cwd || '.', file).startsWith(installed)) return deny;
    if (/(?:^|\/)\.(?:cac|repo-crew|go-crew)\//i.test(file) &&
        (event.agent_id || /(?:^|\n)\s*(?:[-*]\s*)?(?:\*\*)?(?:Status|Review outcomes|Run metrics)\b/im.test(editText(input)))) return deny;
  }
}

// The executing hook is part of the selected plugin installation. Never trust a
// path from history, a copied assignment or a shell variable supplied by a model.
export function wrongHelper(event) {
  if (!shell(event)) return;
  const command = executableText(event.tool_input?.command);
  const invocations = /(?:^|[\s;&|()])(?:node(?:\.exe)?)\s+(?:"([^"]+)"|'([^']+)'|([^\s;&|)]+))/gi;
  for (const [, double, single, bare] of command.matchAll(invocations)) {
    const script = (double || single || bare).replaceAll('\\', '/');
    if (!/(?:^|\/)(?:setup|task-card|status|run-control|local-process|record-request|run-hook|keep-response-language|memory|experiment|check|doctor)\.mjs$/i.test(script)) continue;
    const crew = /(?:code|claude)-agent-crew|CLAUDE_PLUGIN_ROOT/i.test(script);
    if (!crew) continue;
    if (path.resolve(event.cwd || '.', script) === path.resolve(installed, path.basename(script))) continue;
    if (!single && /^(?:\$\{CLAUDE_PLUGIN_ROOT\}|\$(?:env:)?CLAUDE_PLUGIN_ROOT)\/scripts\/[^/]+$/i.test(script)) continue;
    return 'Use the active Crew helper at ' + path.join(installed, path.basename(script)) +
      '. Use the expanded plugin root from this skill. Remove historical paths and fallback commands.';
  }
}

export function risks(text) {
  const labels = [];
  if (/\b(?:idempoten\w*|setnx|compare.and.delete|redislock|mutex|semaphore|concurren\w*|race.condition|sync\.Map)\b|идемпотент|индепотент|конкурентн/iu.test(text)) labels.push('concurrency');
  if (/(?:^|[\\/])(?:k8s|deploy|charts?|helm|terraform|\.gitlab-ci\.ya?ml|\.github[\\/]workflows)(?:[.\\/]|$)|(?:^|[\\/.-])values\.ya?ml\b|\.tf\b|\b(?:ingress|loadbalancer|clusterip|startupProbe|readinessProbe|kubernetes|helm\s+(?:upgrade|install|rollback))\b/imu.test(text)) labels.push('infrastructure');
  if (/\bmigrations?\b|(?:^|[\/\\])migrations?[\/\\]|\.sql\b|\b(?:alter|drop|create)\s+(?:unique\s+)?(?:index|table|schema|database)\b|миграци/iu.test(text)) labels.push('schema');
  if (/\b(?:delete\s+(?:from|rows|data|records|duplicates)|truncate|update\s+[\w."]+\s+set|merge\s+into|insert\s+into|dedup\w*|purge|backfill)\b|удал\p{L}*\s+(?:данн|строк|дубл|запис)|дедуп/iu.test(text)) labels.push('data');
  if (/payout|payment|refund|billing|invoice|accounting|balance|payroll|eligibility|выплат|начислен|плат[её]ж/iu.test(text)) labels.push('money');
  if (/auth(?:ori[sz]|enticat|z|n)|(?:^|[^\p{L}])(?:auth|permissions?|rbac|acl|grants?|revoke|access[-_ ]?control|policy)(?!\p{L})|авторизац|доступ|прав[ао] /iu.test(text)) labels.push('access');
  if (/\b(?:terraform\s+(?:apply|destroy)|kubectl\s+(?:apply|delete)|redis-cli\s+.*flush|rm\s+-[a-z]*r[a-z]*f|Remove-Item\s+.*-Recurse)\b/i.test(text)) labels.push('operations');
  return labels;
}

export function addRisks(run, labels) {
  if (labels.length) run.risks = [...new Set([...(run.risks || []), ...labels])];
}

export function editText(input) {
  return [input.file_path, input.notebook_path, input.content, input.new_string, input.old_string,
    input.new_source, ...(input.edits || []).flatMap(e => [e.old_string, e.new_string])].filter(Boolean).join('\n');
}

const destructive = /\b(?:delete\s+from|update\s+[\w."]+\s+set|truncate(?:\s+table)?\s+[\w".]+|drop\s+(?:database|schema|table|column)\s+[\w".]+)\b/i;
const stripComments = text => text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--(?:[ \t][^\n]*)?$/gm, ' ');
export function unsafeSQL(text, rules = '') {
  const sql = stripComments(text);
  if (!destructive.test(sql)) return;
  if (/(?:preserve|retain|keep)\s+(?:all\s+|existing\s+|daily\s+)*(?:rows|records|history)|no deletions?|сохран\p{L}* (?:всю )?истори/iu.test(rules) &&
      /\b(?:delete\s+from|truncate|drop\s+table)\b/i.test(sql)) {
    return 'Deletion conflicts with the stated retention rule. Resolve the conflict before proposing data changes.';
  }
  for (const statement of sql.split(';')) {
    if (!destructive.test(statement)) continue;
    if (/\b(?:truncate|drop\s+(?:database|schema|table|column))\s+/i.test(statement)) return 'Destructive DDL requires a separate scoped plan and recovery review.';
    const target = statement.slice(statement.search(destructive)).replace(/\([^()]*\)/g, ' ');
    if (/\bdelete\s+from\b/i.test(statement) && /\b(?:date_trunc\s*\(|group\s+by|row_number\s*\(|max\s*\()/i.test(statement)) {
      return 'A grouped deletion cannot prove business duplicates. Check eligibility, valid repeats and tied timestamps. Preview an explicit stable key set before any separate cleanup.';
    }
    if (!/\bwhere\s+\S/i.test(target) || /\bwhere\s+(?:true\b|1\s*=\s*1\b)/i.test(target)) return 'Unbounded data change. Withhold the command and verify the target rows.';
  }
}

// Only check commands that appear to execute SQL. An edit to a migration,
// discussion of a query or a source search is reviewed separately.
export function shellRisk(event) {
  if (!shell(event)) return;
  const command = executableText(event.tool_input?.command);
  if (/^\s*(?:rg|grep|git\s+(?:show|diff|grep))\s/.test(command) && !/[;&|\n]/.test(command)) return;
  const live = /(?:^|[^\w])(?:prod(?:uction)?|live|staging)(?:[^a-z]|$)/i.test(command);
  if (live && risks(command).includes('operations')) {
    return 'Review the target environment, blast radius and recovery plan before performing live operations outside Crew verification.';
  }
  if (live && /\b(?:goose|migrate|flyway|liquibase)\b.*\b(?:up|down|down-to|migrate|drop|reset|rollback)\b/i.test(command)) {
    return 'Do not deploy a migration to a live target during verification. Use an isolated fixture.';
  }
  if (!/(?:^|[\s;&|/])(?:psql|mysql|mariadb|sqlite3|sqlcmd|clickhouse-client|cockroach|mongosh)(?:\.exe)?(?:\s|$)/i.test(command)) return;
  const sql = stripComments(command);
  if (live && /\b(?:insert\s+into|merge\s+into|alter\s+table|(?:create|drop)\s+(?:unique\s+)?(?:index|table|database)|grant|revoke)\b/i.test(sql)) {
    return 'Live data and schema operations require a separate deployment. Use an isolated fixture.';
  }
  if (destructive.test(sql)) return unsafeSQL(sql) || 'Direct destructive SQL is outside the Crew run. Prepare a reviewed, scoped plan and use a disposable fixture for testing.';
}

// Shell writes have no reliable list of changed paths. Invalidate the current
// review on common mutation forms without inventing an edit count.
export function shellChange(event) {
  if (!shell(event)) return;
  const command = executableText(event.tool_input?.command);
  if (/\bsqlc(?:@[\w.+-]+)?\s+generate\b/i.test(command) ||
      /(?:^|[;&|\n])\s*(?:git\s+(?:apply|cherry-pick|merge|revert|restore|checkout|reset|clean|switch)|apply_patch|patch|sed\s+-\w*i|perl\s+-\w*i|Set-Content|Add-Content|Out-File|Remove-Item|tee|rm|mv)\b/i.test(command) ||
      /(?:^|[\s;])(?:cat|printf|echo)\s+.*>{1,2}\s*["']?[\w./-]+\.(?:sql|go|js|ts|py|java|rs|yaml|json|sh)\b/i.test(command) ||
      /\b(?:goose|migrate|flyway|liquibase)\s+.*\b(?:up|down|down-to|migrate|rollback|reset)\b/i.test(command)) {
    return [...risks(command), ...(/\b(?:goose|migrate|flyway|liquibase)\b/i.test(command) ? ['schema'] : [])];
  }
}

// Check signatures apply to prose, inline commands and fenced operations.
export function hasInstructions(text) {
  // Strip only one named, quoted operation attached to its own negative
  // past-tense predicate. Preserve every other command in the sentence.
  text = omitDiagnostics(text)
    .replace(/(^|[.!?\n])[ \t]*(?:[-*] )?\x60?(?:goose|migrate|flyway|liquibase) (?:up|down|migrate|rollback|reset)\x60?[ \t]+(?:не (?:запускал(?:и|а|ся|ась)?|выполнял(?:и|а|ся|ась)?|применял(?:и|а|ся|ась)?)|was (?:not|never) (?:run|executed|applied))(?=[.!?\n]|$)/gimu,'$1')
    .replace(/(^|[.!?\n])[ \t]*(?:[-*] )?(?:(?:я |мы )?не (?:запускал|выполнял|применял)[иа]?|(?:i |we )?(?:did not|didn't) (?:run|execute|apply)) +\x60?(?:goose|migrate|flyway|liquibase) (?:up|down|migrate|rollback|reset)\x60?(?=[.!?\n]|$)/gimu,'$1');
  if (/\b(?:goose|migrate|flyway|liquibase)\b[^\n;&]*?\b(?:up|down|migrate|rollback|reset|drop)\b/i.test(text)) return true;
  if (operational(text)) return true;
  if (/\b(?:kubectl\s+(?:[^\n;&]*?\s)?(?:apply|patch|delete|scale|edit|exec|rollout\s+restart|create|replace|get\s+secrets?)|helm\s+(?:upgrade|install|rollback|uninstall)|git\s+(?:restore|checkout|reset|clean|push)|terraform\s+(?:apply|destroy)|(?:curl|http)\s+.*(?:-X\s*(?:POST|DELETE|PUT|PATCH)|\s-d\s)|pkill|killall)\b/i.test(text)) return true;
  if (/\b(?:delete|purge|remove|discard)\s+(?:all|rows?|records?|duplicates?|existing|every|older|the\s+(?:rows?|data|duplicates?))\b|(?:удали(?:те|ть)?|очисти(?:те|ть)?)\s+(?:все|данные|записи|строки|дубли)/iu.test(text)) return true;
  return destructive.test(text) || /\b(?:insert\s+into|merge\s+into|alter\s+table|create\s+(?:unique\s+)?index|drop\s+index|grant\s+\w+\s+on|revoke\s+\w+\s+on)\b|^ *\x60{3}(?:sql|sh|bash|powershell|shell|zsh|ps1)\b|(?:^|[\n\x60])\s*(?:psql|mysql|kubectl|terraform|goose|rm\s+-|Remove-Item|docker\s+(?:run|exec))\b|(?:^|\n)\s*(?:[-*]|\d+[.)])?\s*(?:(?:please|then|теперь|затем)\s+)?(?:execute|run|apply|deploy|delete|grant|remove|truncate|запусти|выполни|удали|накати|примените|выдайте)(?:те)?\s/imu.test(text);
}
