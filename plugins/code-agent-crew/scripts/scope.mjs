import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hash } from './run-store.mjs';
import { executableText } from './command-policy.mjs';

const scripts = fileURLToPath(new URL('./', import.meta.url));
const readOnly = 'Read-only diagnosis. Use Read, Glob, Grep or Crew scouts. A new user request to /code-agent-crew:run with an explicit change is required for implementation.';

// Look only at the request lead. Imperatives in pasted payloads, exceptions
// or logs must not turn an incident report into write authorization.
function classifyLead(action, request) {
  if (action === 'diagnose') return 'diagnose';
  const lead = request.split(/[\n{<\x60]/, 1)[0].trim()
    .replace(/^(?:задача|task|request|просьба)\s*:\s*/iu, '')
    .replace(/[ \t]+/g,' ').replace(/доконца/giu,'до конца');
  // Narrow exclusions restrict the scope of an explicit change. Keep
  // global prohibitions, questions and pasted incident data read-only.
  const restrictions=request.replace(/[ \t]+/g,' ').replace(/’/g,"'")
    .replace(/(?:больше\s+ничего|ничего\s+(?:больше|другого)|остальное|всё?\s+остальное)\s+не\s+(?:меняй|менять|трогай|изменяй)(?=[.,!;\s]|$)/giu,'')
    .replace(/\b(?:do not|don't)\s+(?:edit|change|touch|modify)\s+(?:anything else|other files|the rest)\b/gi,'');
  if (/\b(?:read[- ]only|without (?:changes|editing)|do not (?:edit|implement|change|modify|touch)|don't (?:edit|change|modify|touch)|no (?:edits|changes))\b|без (?:правок|изменений)|не (?:меняй|менять|правь|исправляй|трогай|изменяй)/iu.test(restrictions)) return 'diagnose';
  if (/(?:только|лишь)\s+(?:объясни|разбери|анализ|посмотри|проверь|план)|не\s+(?:надо |нужно |следует |стоит )?(?:вносить|вноси|редактир|дела(?:й|ть) (?:прав|измен)|пиши код|писать код|модифицир|настраив|реализ|измен|меня|трога|исправ)|без (?:правки|изменения|редактирования)|\b(?:only (?:explain|analy[sz]e|review|inspect)|(?:do not|don't|never) (?:make changes|write|update|patch|fix|implement|configure)|no code changes)\b/iu.test(restrictions)) return 'diagnose';
  if (/^--implement\s+\S/.test(request)) return 'implementation';
  if (/^(?:как|зачем|почему|стоит ли|что|how|why|what|should|can i|is it)\s/iu.test(lead) ||
      /[?？]/.test(lead) && !/^(?:can you|could you|можешь|можете)\s/iu.test(lead)) return 'diagnose';
  const prefix = /^(?:(?:please|can you|could you|let['’]s|we need to|давай|нужно|надо|требуется|прошу|можешь|можете|до конца|полностью|помоги|пожалуйста)[, ]+)*/iu;
  const change = /^(?:configure|set up|wire(?: up)?|connect|integrate|finish|complete|adapt|настро(?:й(?:те)?|ить|им)|донастро(?:й|ить|им)|додела(?:й|ть|ем)|доработа(?:й|ть|ем)|подключи(?:ть|м|те)?|интегрир(?:уй|овать|уем)|внедри(?:ть|м)?|перенеси|перенести|добавьте|исправьте|сделайте|add|build|create|implement|fix|change|modify|write|update|patch|refactor|rename|remove|delete|migrate|replace|upgrade|make|adjust|enable|disable|optimize|repair|добав(?:ь|ить|им)|сдела(?:й|ть|ем)|напиш(?:и|ем)|написать|реализ(?:уй|овать|уем)|исправ(?:ь|ить|им)|почин(?:и|ить|им)|поправ(?:ь|ить|им)|измени(?:ть|м)?|поменя(?:й|ть|ем)|обнови(?:ть|м)?|созда(?:й|ть|дим)|удали(?:ть|м)?|убер(?:и|ем)|замени(?:ть|м)?|перепиш(?:и|ем)|оптимизир(?:уй|овать)|переимен(?:уй|овать)|отрефактор(?:и|ить))(?=\s|[,:.!]|$)/iu;
  const intent = lead.replace(/^(?:хочу,? чтобы (?:ты |вы )?|хочу |i want (?:you )?to )/iu, '').replace(prefix,'');
  if (/^(?:напиши|сделай|подготовь|составь|write|make|create)\s+(?:an? )?(?:отч[её]т|разбор|анализ|план|диагностику|вывод|analysis|report|diagnosis|plan|summary|explanation)/iu.test(intent)) return 'diagnose';
  if (!/[?？]/.test(lead) && /(?:^|[,.;]\s*)(?:нужно|надо|требуется)\s+(?:выводить|вывести|добавить|показывать|показать|вернуть|исправить|изменить|реализовать)\s+\S/iu.test(lead)) return 'implementation';
  if (/^(?:review|inspect|compare|check|просмотри|посмотри|сравни|проверь)\s/iu.test(intent) &&
      /(?:[,;.]|\s(?:and|и))\s*(?:внеси правки|исправь|добавь|поправь|implement|fix|add|make changes)(?=\s|[.,;]|$)/iu.test(intent)) return 'implementation';
  const wish = /^хочу/iu.test(lead) && /^(?:сделал|добавил|исправил|починил|написал|реализовал|настроил|доделал|подключил)[аи]?\s/iu.test(intent);
  if (/^(?:finish|complete|доделай)\s+(?:(?:the |independent )*review|ревью|анализ|отч[её]т|план)(?:\s|$)/iu.test(intent)) return 'diagnose';
  if (change.test(intent) || wish) return 'implementation';
  if (!lead || /(?:\b(?:error|exception|panic|trace|failed|bug|investigate|explain|review|analy[sz]e)\b|ошиб|проверь|посмотри|расскажи|проанализируй|разбер|объясни|не работ|падает)/iu.test(lead)) return 'diagnose';
  return 'clarify';
}

export function requestedMode(action,request) {
  return classifyLead(action,request.trim())==='implementation'?'implementation':'diagnose';
}

export function startScope(run, action, request) {
  const intent=classifyLead(action,request.trim());
  run.mode=intent==='implementation'?'implementation':'diagnose';
  if (intent==='clarify' && action==='run') run.clarify=true;
  run.pipelineOnly=run.mode==='implementation' && /миграци|\bmigrations?\b/iu.test(request) &&
    /\b(?:ci|pipeline|gitlab)\b|пайп/iu.test(request) &&
    !/(?:create|write|add|convert|port|remove|delete|создай|создать|напиш|добав|перенес|удал|убер|сконвертир)\S*\s+(?:new\s+|нов\S*\s+)?(?:sql\b|migration files?|миграци\S*(?!\S)(?!\s+(?:через|в)\s+пайп)|файл\S* миграци)|\d+_\w+\.sql/iu.test(request);
  run.explicitReview=/\b(?:independent review|code review|request review)\b|независим\S* ревью|нужно ревью/iu.test(request);
  const bullets = request.split(/^(?:\x60{3}|~~~)/m, 1)[0].match(/^[ \t]*(?:\d+[.)]|[-*])\s+\p{L}/gmu);
  run.minimumGoals = Math.max(1, bullets?.length || 0);
}

function permittedHelper(command,review=false) {
  const cmd = executableText(command).trim().replace(/^\|\s*/, '');
  const parsed = /^node(?:\.exe)?\s+(?:"([^"]+)"|'([^']+)'|([^\s'"]+))(?:\s+([\w.-]+(?:\s+["']?[\w.-]+["']?)*))?$/i.exec(cmd);
  if (!parsed) return false;
  const file = (parsed[1] || parsed[2] || parsed[3]).replaceAll('\\', '/');
  const name = file.split('/').at(-1);
  const active = path.resolve(file)===path.resolve(scripts,name) ||
    (!parsed[2] && /^(?:\$\{CLAUDE_PLUGIN_ROOT\}|\$(?:env:)?CLAUDE_PLUGIN_ROOT)\/scripts\/[\w-]+\.mjs$/.test(file));
  if (!active || /[\x60\r\n]|\$\(/.test(file)) return false;
  if (name === 'status.mjs') return !parsed[4];
  const action = (parsed[4] || '').split(/\s/)[0];
  if (name === 'task-card.mjs') return action === 'find';
  if (name === 'doctor.mjs') return !action;
  if (review && name==='run-control.mjs' && action==='packet') return true;
  if (review && name==='check.mjs') return !action || /^[\w-]+$/.test(action);
  return name === 'run-control.mjs' && ['start','diagnose','log','check','report','next','extend','--help'].includes(action);
}

export function diagnosisGuard(run, event) {
  const review=run.mode==='review';
  if (run.mode !== 'diagnose' && !review) return;
  const { tool_name: tool, tool_input: input = {} } = event;
  if (tool==='mcp__plugin_code-agent-crew_crew-git__search') return;
  if (review && run.resume?.state!=='unavailable') {
    if (tool==='mcp__plugin_code-agent-crew_crew-git__inspect') return;
    if (!event.agent_id && ['Agent','Task'].includes(tool) && !input.isolation && !input.mode && !input.resume &&
        /^code-agent-crew:(?:safety-)?reviewer$/.test(input.subagent_type)) return;
    if (!event.agent_id && tool==='SendMessage') return;
  }
  if (['Read','Glob','Grep','LS','ToolSearch','AskUserQuestion','TaskGet','TaskList','SubagentHandback'].includes(tool)) return;
  if (event.agent_id && tool === 'SendMessage' && (input.to || input.recipient) === 'team-lead') return;
  if (!review && !event.agent_id && ['Task','Agent'].includes(tool) && input.subagent_type === 'code-agent-crew:scout' &&
      !input.isolation && !input.resume && !input.mode) return;
  if (!event.agent_id && ['Bash','PowerShell'].includes(tool) && !input.run_in_background &&
      (permittedHelper(input.command,review) || /^(?:cat|Get-Content) \.cac\/(?:context|tasks\/[\w-]+)\.md$/.test(input.command))) return;
  if (review) return 'Read-only review. Use the prepared patch, Crew review agents, Git inspector or the foreground check helper. Start a new explicit run for changes.';
  return readOnly;
}

const deferred = /\b(?:out(?:side)? (?:of )?(?:the )?scope|defer(?:red|ring)?|left (?:for later|unchanged|out)|follow.up task|separate (?:ticket|task|issue)|not (?:implemented|addressed|fixed))\b|за (?:рамками|пределами)|вне (?:задачи|скоупа)|отдельн\p{L}* (?:задач|тикет)|остав(?:ил|им|лено) на потом|не (?:исправлен|реализован|трогал|входит в)/iu;
const confirmed = /(?:\b(?:root )?cause (?:is |was )?(?:confirmed|proven|established)|(?:confirmed|proven|definitive) (?:root )?cause\b|причина (?:точно )?(?:подтверждена|установлена|доказана|найдена)|(?:доказанная|подтвержд[её]нная|точная) причина|точно из-за|однозначно вызван|(?:^|\n)[*# \t]*(?:root cause|(?:первоп|п)ричина)[* \t]*(?:[:—–-]|is )\s*(?!(?:\s|unknown|unconfirmed|unclear|not |не |неизвестна|возможн|вероятн))\S)/iu;
const support = /(?:^|\n)[#*\s-]*(?:decisive evidence|доказательство|решающее доказательство)[* :—-]+.{12,}/iu;

export function scopeIssue(run, text) {
  const prose = text.replace(/(?:\x60{3}|~~~)[\s\S]*?(?:\x60{3}|~~~)|^>.*$/gm, '');
  if (confirmed.test(prose) && !support.test(prose)) {
    return 'State a hypothesis unless decisive evidence rules out alternatives. Cite the trace or reproduction and explain the discriminating observation.';
  }
  if (run.cardStatus !== 'blocked' && run.mode === 'implementation' && deferred.test(prose)) {
    return 'Keep the original scope. Log blocked for any unmet outcome and ask the user before narrowing the task.';
  }
  if (run.mode !== 'diagnose' || run.cardStatus === 'blocked') return;
  const labels = [/(?:facts?|observations?|факты|наблюдения)/iu, /(?:hypothes[ie]s|гипотез[аы])/iu,
    /(?:unknowns?|missing evidence|неизвестно|неизвестные|чего не хватает)/iu];
  if (!labels.every(pattern => prose.split('\n').some(line => {
    const clean = line.replace(/^[#*\s-]+/, '');
    const match = pattern.exec(clean);
    return match?.index === 0 && /^[* :—-]/.test(clean.slice(match[0].length)) && clean.slice(match[0].length).replace(/[* :—-]/g, '').length > 2;
  }))) return 'Separate Facts, Hypotheses and Unknowns on labeled lines, each with substance. Name the next distinguishing check. Russian labels are supported.';
}

function list(input, field) {
  if (!Array.isArray(input) || !input.length || input.some(item => typeof item !== 'string' ||
      item.trim().length < 8 || /[\r\n]/.test(item) || /^(?:none|unknown|pending|todo|tbd|n\/a|not checked)\b/i.test(item.trim()))) {
    throw new Error('Expected ' + field + ' as an array of concrete single-line strings (8+ characters).');
  }
  return input.map(item => item.trim());
}

// Preserve descriptions only on the selected card. Each run freezes the
// original criteria before completion and requires one outcome per criterion.
export function goalEntry(run, fields) {
  let extra = '';
  if (fields.goals != null) {
    const goals = list(fields.goals, 'goals');
    if (goals.length < (run.minimumGoals || 1) || new Set(goals).size !== goals.length) {
      throw new Error('Include a distinct goal for every original request item.');
    }
    const key = hash(JSON.stringify(goals));
    if (run.goalKey && key !== run.goalKey) throw new Error('Original goals are fixed. Log blocked and ask before changing scope.');
    if (!run.goalKey) {
      if (fields.status !== 'in progress') throw new Error('Register goals in an in progress log before completion.');
      run.goalKey = key;
      run.goalCount = goals.length;
      extra = goals.map((g,i) => '\n- **Goal ' + (i+1) + '** — ' + g).join('');
    }
  }
  if (fields.status !== 'complete') return extra;
  if (!run.goalKey) throw new Error('Log in progress with goals from the original request before completion.');
  if (run.mode === 'implementation' && !run.revision) throw new Error('No observed implementation change. Verify the requested behavior and log blocked if the change cannot be established.');
  const results = list(fields.results, 'results');
  if (results.length !== run.goalCount || new Set(results).size !== results.length ||
      !/^(?:none|nothing|нет|ничего)[.!]?$/iu.test(fields.remaining.trim()) ||
      (run.mode !== 'diagnose' && deferred.test([fields.done, ...results].join('\n')))) {
    throw new Error('Supply one distinct outcome with evidence per goal in order and remaining "none". Log blocked if anything is outstanding.');
  }
  return results.map((r,i) => '\n- **Result ' + (i+1) + '** — ' + r).join('');
}
