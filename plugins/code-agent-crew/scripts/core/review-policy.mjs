const modes=['auto','minimal','balanced','strict'];
export function reviewMode(value=process.env.CLAUDE_PLUGIN_OPTION_REVIEW_MODE){
  return modes.includes(value)?value:'auto';
}

export function roleLimit(run,role){
  const base={minimal:2,auto:2,balanced:3,strict:4}[reviewMode(run.policy?.reviewMode)];
  return base+Number(Boolean(run.missingReplaced?.[role]));
}

export function reviewPolicy(run){
  const mode=reviewMode(run.policy?.reviewMode);
  const snapshot=run.packetRevision===run.revision?run.reviewPacket:undefined;
  const sensitive=Boolean(run.risks?.length);
  const dual=sensitive || mode==='strict';
  const safe=snapshot?.state==='ready' && snapshot.total && !snapshot.coverage.partial &&
    !sensitive && !run.bundle && !run.issues?.length && !run.reviewHistory && !run.reviewCounts &&
    run.mode==='implementation' && !run.resume && !run.explicitReview;
  const local=safe && ((mode==='auto' && snapshot.small==='docs') ||
    (mode==='minimal' && snapshot.small));
  const roles=dual?['reviewer','safety-reviewer']:['reviewer'];
  const reused=mode!=='strict' && snapshot?.formatKey && !snapshot.coverage.partial &&
    !run.bundle && !run.issues?.some(issue=>issue.state==='open') &&
    run.lastApproval?.formatKey===snapshot.formatKey && roles.every(r=>run.lastApproval.roles.includes(r));
  return {mode,roles:local||reused?[]:roles,focus:reused?'format-only':local?'self-review':snapshot?.delta?'delta':'full'};
}

export function reviewPlan(run,required,parallel){
  const {mode,focus}=reviewPolicy(run);
  const limit=roleLimit(run);
  const pending=required.filter(role=>run.reviews?.[role]==='pending');
  const ready=required.filter(role=>!pending.includes(role));
  const exhausted=required.filter(role=>(run.reviewCounts?.[role] || 0)>=roleLimit(run,role) && run.reviews?.[role]!=='pending');
  const unresolved=(run.issues || []).filter(i=>i.state==='open').map(i=>i.id);
  return {mode,focus,limit,attempts:run.reviewCounts || {},pending,required:ready,exhausted,unresolved,
    parallel:parallel>1 && ready.length>1 && !exhausted.length,
    action:exhausted.length?'Save unresolved findings and log blocked. Do not retry.':
      focus==='format-only'?'Preserve the earlier approval and repeat checks.':
      focus==='self-review'?'Inspect the full small change locally and record checks.':
      focus==='delta'?'Review changed sections, interactions and unresolved issue IDs.':'Check the current snapshot.'};
}
