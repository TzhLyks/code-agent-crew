import {cardId,projectRoot} from './state.mjs';
import {runRecords,metrics} from './run-store.mjs';

function summary(run) {
  const m=metrics(run);
  const roles=Object.create(null);
  for(const a of m.agents) {
    const role=roles[a.role] ??= {count:0,reports:0,lookups:0,edits:0,checks:0,failures:0,denials:0};
    role.count++;
    if(a.reportReceived)role.reports++;
    role.lookups+=a.research || 0;
    role.edits+=a.edits || 0;
    role.checks+=a.checks || 0;
    role.failures+=a.failures || 0;
    role.denials+=a.blocked || 0;
  }
  const gate=run.reviewPacket?.coverage;
  const gaps=Math.min(m.elapsedSeconds,run.clock?.gapSeconds || 0);
  const observed=run.clock?Math.min(m.elapsedSeconds-gaps,Math.round(run.clock.observed/1000)):null;
  return {
    task:run.task,host:run.host || 'unknown',version:m.version,started:m.startedAt,
    status:m.handoffStatus || m.endReason,mode:m.mode,profile:m.schedule?.modelProfile,
    corporate:run.policy?.corporate,elapsedSeconds:m.elapsedSeconds,
    observedSeconds:observed,
    gapSeconds:run.clock?gaps:null,phases:m.phases,roles,
    implementation:{revision:run.revision || 0,steps:m.plan},
    verification:{evidence:m.evidence,checks:m.checkResults,regression:m.regression},
    review:{mode:m.reviewMode,focus:m.reviewOutcome,attempts:m.reviewCounts,verdicts:m.reviews,
      history:run.reviewEvents || [],coverage:gate,openIssues:m.issues.filter(i=>i.state==='open').map(i=>i.id)},
    gateway:m.gateway,interrupted:Boolean(run.interrupted || run.endReason==='StopFailure'),endReason:m.endReason,quality:m.quality,efficiency:m.efficiency,
    agents:m.agents.map(({role,model,elapsedSeconds,pausedSeconds,outcome,reportReceived})=>
      ({role,model,elapsedSeconds,pausedSeconds,outcome,reportReceived}))
  };
}
try {
  const args=process.argv.slice(2);
  if(args.length && (args.length!==2 || args[0]!=='--task'))throw new Error('Usage: stats.mjs [--task ID]');
  const records=await runRecords(await projectRoot(),args.length?cardId(args[1]):undefined);
  const limit=args.length?50:15;
  console.log(JSON.stringify({total:records.length,latest:records.slice(0,limit).map(summary)}));
} catch(error) {
  console.error('CAC stats:',error.message);
  process.exitCode=1;
}
