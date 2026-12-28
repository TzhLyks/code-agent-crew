import {roleLimit} from './review-policy.mjs';
// The host controls task execution. These decisions are shared by both adapters.
import {createHash} from 'node:crypto';
const key=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0,24);

export function researchLimit(run) {
  const configured=Number(process.env.CLAUDE_PLUGIN_OPTION_TOTAL_RESEARCH);
  if (Number.isInteger(configured) && configured>=20 && configured<=1000) return configured;
  const size=Math.max(run.policy?.size || 1,run.goalCount || 1,run.risks?.length?3:1);
  return (run.policy?.corporate?[65,108,160]:[90,150,220])[Math.min(size,3)-1];
}
export function researchStats(run) {
  const used=Object.values(run.agents || {}).reduce((sum,a)=>sum+(a.research || 0),run.carriedResearch || 0);
  const limit=run.totalResearchLimit || researchLimit(run);
  return {used,limit,remaining:Math.max(0,limit-used)};
}
// A proposed dependency graph never authorizes edits or replaces the user's actual goals.
export function proposePlan(request) {
  const tests=/\b(?:tests?|testing|fixtures?|gonkey|coverage)\b|тест|фикстур/iu.test(request);
  const behavior=/(?:\b(?:implement|create|add|fix|update|build)\s+(?:(?:a|an|the|new)\s+){0,2}(?:api|handler|middleware|implementation|endpoint|service|backend)\b|(?:реализ|сдела|исправ|добав|напиш)\S*\s+(?:нов\S*\s+)?(?:ручк|обработчик|мидл|сервис|api|эндпоинт))/iu.test(request);
  if (tests && behavior && !/pipeline|\bci\b|пайп|gitlab/iu.test(request)){
    return {goals:['Implement the requested behavior within the existing contract','Add regression tests covering the requested behavior','Verify the combined behavior and test results'],after:{3:[1,2]}};
  }
  if (!tests ||
      !/\b(?:pipelines?|ci|gitlab|workflows?)\b|пайп|воркфло/iu.test(request)) return;
  return {goals:['Add the requested tests and isolated fixtures','Wire the requested CI pipeline to the test command',
    'Verify the test command and the pipeline contract together'],after:{3:[1,2]}};
}
export function splitWork(run,schedule,steps) {
  const plan=[];
  if (run.mode==='implementation' && schedule.execution==='swarm' && !run.revision && run.phase==='discovery') {
    if (schedule.scouts>0) plan.push({role:'scout',scope:'Trace the entry point and existing product contract. Identify changed paths.'});
    if (schedule.scouts>1) plan.push({role:'scout',scope:'Identify test patterns, reference service and CI requirements. Return one baseline command.'});
  }
  const ready=steps.filter(s=>s.state==='ready');
  const verification=ready.filter(s=>run.specialists?.[s.step]==='coordinator').map(s=>s.step);
  for (const step of ready.filter(s=>!verification.includes(s.step)).slice(0,schedule.writers)) {
    const role=run.specialists?.[step.step] || 'worker';
    plan.push({role,step:step.step,scope:'Implement only this goal after baseline and scout results. Reserve disjoint files.'});
  }
  return {verification,discovery:plan.filter(x=>!x.step),implementation:plan.filter(x=>x.step),
    parallelReviews:schedule.parallel>1 && schedule.reviews>1};
}
export function specialize(run,goals) {
  if (!goals || run.specialists) return;
  run.specialists={};
  for (const [i,goal] of goals.entries()) {
    if (/^\s*(?:(?:verify|validate|check|confirm)\b|проверь(?:те)?\s|проверить\s)/iu.test(goal)) run.specialists[i+1]='coordinator';
    else if (/\b(?:pipelines?|ci|gitlab|dockerfile|makefile|deployment|workflows?)\b|пайп|депло/iu.test(goal)) run.specialists[i+1]='ci-engineer';
    else if (/\b(?:tests?|suite|fixtures?|gonkey|coverage)\b|тест|фикстур/iu.test(goal)) run.specialists[i+1]='test-engineer';
  }
}
export function reviewKey(run,role,packet,brief) {
  return key([role,packet.key,brief.bundle.digest,run.evidence,run.resolutionEpoch || 0]);
}

export function admitEvidence(run,role,packet,brief) {
  if ((run.reviewCounts?.[role] || 0)>=roleLimit(run,role))
    return 'Review round limit reached for '+role+'. Save each unresolved finding and log blocked.';
  if (!packet.key) return;
  const evidence=reviewKey(run,role,packet,brief);
  const prior=run.reviewHistory?.[role];
  if (prior?.evidence===evidence && ['ok','blocked'].includes(prior.verdict) &&
      (prior.verdict==='blocked' || run.bundle?.id===brief.bundle.id)) {
    return 'No new evidence for '+role+'. Reuse the verdict. Fix the issue, add verified closure evidence or log blocked.';
  }
  (run.reviewHistory ??= {})[role]={evidence};
}

// Keep issue text on the selected card. Run records store IDs and state only.
export function updateIssues(run,fields) {
  let extra='';
  const issues=run.issues ??= [];
  for (const text of fields.reviewNotes || []) {
    const id=key(text.trim()).slice(0,10);
    if (!issues.some(i=>i.id===id)) {
      issues.push({id,state:'open',revision:run.revision || 0});
      extra+='\n- **Review issue '+id+'** — open';
    }
  }
  if (fields.resolved!=null) {
    if (!Array.isArray(fields.resolved) || fields.status!=='in progress') throw new Error('Use resolved in an in progress entry with issue IDs and evidence.');
    for (const item of fields.resolved) {
      const issue=issues.find(i=>i.id===item?.id && i.state==='open');
      if (!issue || typeof item.evidence!=='string' || item.evidence.trim().length<12 || item.evidence.length>240 ||
          /[\r\n<>]|password|token|secret|bearer|:\/\/\S+@/i.test(item.evidence)) throw new Error('Expected an open issue ID and sanitized closure evidence.');
      issue.state='addressed';
      issue.atRevision=run.revision || 0;
      run.resolutionEpoch=(run.resolutionEpoch || 0)+1;
      extra+='\n- **Review issue '+issue.id+'** — addressed. '+item.evidence.trim();
    }
  }
  if (fields.status==='complete' && issues.some(i=>i.state==='open')) throw new Error('Resolve open review issues with evidence or log blocked.');
  return extra;
}
