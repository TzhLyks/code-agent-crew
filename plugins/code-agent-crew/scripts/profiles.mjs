const presets = {
  advanced: {parallel:4, interval:0, format:'free', detail:'full'},
  balanced: {parallel:2, interval:0, format:'structured', detail:'focused'},
  constrained: {parallel:1, interval:5, format:'strict', detail:'short'}
};
const profiles = [...Object.keys(presets),'custom'];
const actions = ['run','diagnose','debug','e2e','benchmark'];
export const experiments = ['debug','e2e','benchmark'];

export function parseRequest(text) {
  const match = /^\/code-agent-crew:([\w-]+)(?:\s+|$)/.exec(text.trim());
  if (!match || !actions.includes(match[1])) return;
  let rest = text.trim().slice(match[0].length);
  const flags = {};
  while (rest.startsWith('--') && !/^--implement(?:\s|$)/.test(rest)) {
    const [key,value] = rest.split(/\s+/,2);
    if (key === '--task' && value && !flags.task) flags.task = value;
    else if (key==='--resume' && match[1]==='run' && !flags.resume) flags.resume=true;
    else if (key === '--resume-review' && match[1]==='run' && !flags.resumeReview) flags.resumeReview=true;
    else if (key === '--profile' && profiles.includes(value) && !flags.profile) flags.profile = value;
    else if (['--solo','--swarm'].includes(key) && !flags.strategy) flags.strategy = key.slice(2);
    else return;
    rest = rest.slice(key.length).trimStart();
    if (['--task','--profile'].includes(key)) rest = rest.slice(value.length).trimStart();
  }
  if (match[1]==='run' && flags.task &&
      /^(?:(?:please\s+)?(?:finish|complete|resume|continue|retry)\s+(?:the\s+)?(?:independent\s+)?(?:code\s+)?review|(?:до)?заверши(?:ть)?\s+ревью|(?:продолжи|возобнови|доделай)\s+(?:независимое\s+)?ревью)[.!\s]*$/iu.test(rest)) flags.resumeReview=true;
  if (match[1]==='run' && flags.task && /^(?:continue|resume|продолжи|возобнови|закончи(?: задачу)?)[.!\s]*$/iu.test(rest)) flags.resume=true;
  if (flags.resume && (flags.resumeReview || (rest && !/^(?:continue|resume|продолжи|возобнови|закончи(?: задачу)?)[.!\s]*$/iu.test(rest)))) return;
  if (flags.resumeReview && (!flags.task || /^--implement\b/.test(rest))) return;
  return {action:match[1],request:rest,...flags};
}

export function profileOptions(flags={}) {
  const option = name => process.env['CLAUDE_PLUGIN_OPTION_'+name];
  const n = (name, fallback, max) => {
    const value = Number(option(name));
    return Number.isInteger(value) && value>=1 && value<=max ? value : fallback;
  };
  const configured = (flags.profile || option('MODEL_PROFILE') || 'advanced').toLowerCase();
  const profile = profiles.includes(configured) ? configured : 'balanced';
  const strategy = flags.strategy || (option('EXECUTION_MODE') || 'auto').toLowerCase();
  const custom = {parallel:n('CUSTOM_PARALLEL',2,4), interval:n('CUSTOM_REMINDER',8,50),
    format:option('CUSTOM_STRICT')==='true'?'strict':'structured', detail:'focused'};
  return {modelProfile:profile, requested:['solo','swarm'].includes(strategy)?strategy:'auto',
    ... (profile==='custom' ? custom : presets[profile])};
}

export function route(run,size,ready) {
  const policy = run.policy || {};
  const strategy = policy.requested || 'auto';
  const solo = strategy === 'solo' || experiments.includes(run.mode) ||
    (strategy === 'auto' && ((size === 1 && policy.reviewMode!=='strict') || policy.modelProfile === 'constrained' ||
      (run.phase!=='review' && policy.reviewMode!=='strict' && !run.risks?.length && run.steps?.length > 1 && ready === 1)));
  return {execution:solo?'solo':'swarm', modelProfile:policy.modelProfile || 'advanced',
    format:policy.format || 'free', detail:policy.detail || 'full',
    parallel:solo ? 1 : Math.min(policy.parallel || 4, policy.corporate ? 2 : size===3 ? 4 : 3)};
}

export function promptStyle(run) {
  if (run.policy?.format === 'strict') return 'Use one action per step. Return four short lines labeled Result, Evidence, Unknowns, Next. Keep any required verdict last.';
  if (run.policy?.format === 'structured') return 'Group the report by outcome, evidence and remaining questions. Keep any required verdict last.';
  return '';
}

export function reminder(run,actor) {
  if (!run.policy || actor.role!=='coordinator' || !run.steps) return;
  const phase = run.policy.modelProfile!=='advanced' && actor.remindedPhase!==run.phase;
  const interval = run.policy.interval && actor.calls-(actor.remindedAt || 0)>=run.policy.interval;
  if (!phase && !interval) return;
  actor.remindedPhase = run.phase;
  actor.remindedAt = actor.calls;
  const ready = run.steps.map((s,i)=>!s.done && s.after.every(n=>run.steps[n-1].done) ? i+1 : null).filter(Boolean);
  return 'Crew '+run.mode+' / '+run.phase+'. Recheck original goals on the selected card. Unfinished steps with prerequisites met: '+
    (ready.join(', ') || 'none')+'. Reuse evidence. Do not repeat completed work. '+promptStyle(run);
}
export const benchmarkQuestion='Ask the user now using AskUserQuestion or one short message. Choose measure (one sample), baseline (save a reference) or compare (same task and fixture), and specify a Go benchmark or isolated HTTP scenario. Do not inspect files, bind a card or run commands until both are known.';
