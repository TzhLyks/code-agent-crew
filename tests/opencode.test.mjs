import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
const repo=fileURLToPath(new URL('../',import.meta.url));
function tmp(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'cac-oc test-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const file=rel=>path.join(root,rel);
  const invoke=(name,...argv)=>spawnSync(process.execPath,[path.join(repo,name),...argv],{
    cwd:root,windowsHide:true,encoding:'utf8',env:{...process.env,CLAUDE_PROJECT_DIR:root}});
  const install=(...args)=>invoke('adapters/opencode/install.mjs',root,'--host=1',...args);
  const read=f=>fs.readFileSync(file(f),'utf8');
  const write=(f,s)=>fs.writeFileSync(file(f),s);
  const hooks=async()=>{
    const r=install();
    assert.equal(r.status,0,r.stderr);
    fs.copyFileSync(file('.opencode/plugins/code-agent-crew.js'),file('.opencode/plugins/test.mjs'));
    const mod=await import(pathToFileURL(file('.opencode/plugins/test.mjs')));
    return mod.CodeAgentCrew({directory:root});
  };
  return {root,read,write,install,file,hooks,invoke};
}
test('installer is scoped, idempotent, preserves custom providers and rejects modified files',t=>{
  const f=tmp(t);
  f.write('opencode.jsonc','// preserve user configuration');
  assert.equal(f.install('--check').status,0);
  assert.equal(fs.existsSync(f.file('.opencode')),false);
  const summary=JSON.parse(f.install().stdout);
  assert.equal(summary.commands,12);
  assert.equal(summary.agents,6);
  assert.equal(JSON.parse(f.install().stdout).changed,0);
  assert.equal(f.read('opencode.jsonc'),'// preserve user configuration');
  for (const name of fs.readdirSync(f.file('.opencode/commands'))) {
    const cmd=f.read('.opencode/commands/'+name);
    assert.doesNotMatch(cmd,/\$\{CLAUDE|SESSION_FROM_ADAPTER|\/code-agent-crew:|mcp__plugin_|\.claude-plugin/);
    for (const [,p] of cmd.matchAll(/\]\((\.opencode\/[^)]+)\)/g)) assert.ok(fs.existsSync(f.file(p)),p);
  }
  assert.doesNotMatch(f.read('.opencode/cac/protocol/recovery.md'),/view":"status|MCP|CAC packet helper/);
  f.write('.opencode/commands/cac-run.md','Local modifications');
  assert.notEqual(f.install('--force-update').status,0);
  assert.equal(f.read('.opencode/commands/cac-run.md'),'Local modifications');
});
test('invalid options fail closed and a test plus pipeline request proposes independent goals',async t=>{
  const f=tmp(t),hooks=await f.hooks(),sessionID='ses_plan';
  const start=args=>hooks['command.execute.before']({sessionID,command:'cac-run',arguments:args},{parts:[]});
  await assert.rejects(start('--resume'),/Could not start CAC/);
  await assert.rejects(start('--task ../escape fix'),/Could not start CAC/);
  await start('--task X2 --swarm Add integration tests and CI pipelines');
  const report=spawnSync(process.execPath,[f.file('.opencode/cac/scripts/run-control.mjs'),'start','X2'],{
    cwd:f.root,encoding:'utf8',env:{...process.env,CLAUDE_CODE_SESSION_ID:sessionID,CLAUDE_PROJECT_DIR:f.root}});
  assert.equal(report.status,0,report.stderr);
  assert.deepEqual(JSON.parse(report.stdout).suggestedPlan.after,{'3':[1,2]});
});
test('native adapter routes parallel workers, charges child actions, and shares card status with Claude',async t=>{
  const f=tmp(t),hooks=await f.hooks();
  const sessionID='ses_parallel';
  const cmd={command:'cac-run',sessionID,arguments:'--task ABC --swarm Add tests and CI'};
  await hooks['command.execute.before'](cmd,{parts:[]});
  await hooks['chat.message']({sessionID},{parts:[]});
  const out={env:{}};
  await hooks['shell.env']({sessionID},out);
  assert.equal(out.env.CLAUDE_CODE_SESSION_ID,sessionID);
  assert.equal(out.env.CLAUDE_PLUGIN_OPTION_MODEL_PROFILE,'balanced');
  for (const n of [1,2]) {
    const args={subagent_type:'cac-scout',prompt:'Look up project files for goal '+n};
    await hooks['tool.execute.before']({sessionID,tool:'task',callID:'a'+n},{args});
    assert.match(args.prompt,/CAC assignment/);
    const child='ses_child'+n;
    await hooks['chat.message']({sessionID:child},{parts:[{type:'text',text:args.prompt}]});
    const input={tool:'read',callID:'child_read',sessionID:child};
    await hooks['tool.execute.before'](input,{args:{filePath:'main.go'}});
    await hooks['tool.execute.after'](input,{output:'package main',metadata:{}});
  }
  for (const n of [1,2]) await hooks['tool.execute.after']({sessionID,callID:'a'+n},{output:'<task_result>Read file</task_result>'});
  await hooks.event({event:{type:'session.idle',properties:{sessionID}}});
  const r=JSON.parse(f.invoke('plugins/code-agent-crew/scripts/status.mjs','ABC').stdout)[0].run;
  assert.equal(r.host,'opencode');
  assert.equal(r.agents.length,3);
  assert.equal(r.efficiency.research,2);
  assert.ok(r.agents.slice(1).every(a=>a.reportReceived));
});
test('OpenCode diagnosis rejects edits and patch tools, permits the local card helper and saves only raw user text',async t=>{
  const f=tmp(t),hooks=await f.hooks(),sessionID='ses_readonly';
  f.invoke('plugins/code-agent-crew/scripts/setup.mjs');
  f.write('.opencode/cac.json',JSON.stringify({promptHistory:true}));
  await hooks['command.execute.before']({sessionID,command:'cac-diagnose',arguments:'--task T9 Why is CI slow?'},{parts:[]});
  await hooks['chat.message']({sessionID},{parts:[{type:'text',text:'expanded instructions'}]});
  for(const tool of ['edit','apply_patch','write']) {
    await assert.rejects(hooks['tool.execute.before']({sessionID,tool,callID:tool},{args:{filePath:'main.go',patchText:'*** Begin Patch\n*** Update File: main.go\n*** End Patch'}}),/Read-only/);
  }
  await hooks['tool.execute.before']({sessionID,tool:'bash',callID:'help'},{args:{command:'node .opencode/cac/scripts/run-control.mjs next'}});
  const entries=fs.readdirSync(f.file('.cac/history')).filter(x=>x.endsWith('.json'));
  assert.equal(entries.length,1);
  assert.equal(JSON.parse(f.read('.cac/history/'+entries[0])).prompt,'/cac-diagnose --task T9 Why is CI slow?');
});
test('after the test and CI writers finish the coordinator verifies without another writer',async ()=>{
  const {specialize,proposePlan,splitWork}=await import('../plugins/code-agent-crew/scripts/core/coordination.mjs');
  assert.equal(proposePlan('Add integration tests for the news service'),undefined);
  assert.deepEqual(proposePlan('Implement a new endpoint and add tests').after,{3:[1,2]});
  const plan=proposePlan('Добавь интеграционные тесты через пайпы');
  const run={mode:'implementation'};
  specialize(run,plan.goals);
  const result=splitWork(run,{writers:2},[{step:1,state:'done'},{step:2,state:'done'},{step:3,state:'ready'}]);
  assert.deepEqual(result.implementation,[]);
  assert.deepEqual(result.verification,[3]);
});

test('v2 installer migrates original generated commands and preserves task data and custom provider configuration',t=>{
  const f=tmp(t);
  assert.equal(f.install().status,0);
  const run=f.read('.opencode/commands/cac-run.md');
  f.invoke('plugins/code-agent-crew/scripts/setup.mjs');
  const originalProvider='{"providers":{"local":{"name":"My provider"}}}';
  f.write('opencode.json',originalProvider);
  const migrate=(...flags)=>f.invoke('adapters/opencode/install.mjs',f.root,'--host=2',...flags);
  const preflight=migrate('--force-update','--check');
  assert.equal(preflight.status,0,preflight.stderr);
  assert.equal(JSON.parse(preflight.stdout).retired,12);
  assert.equal(f.read('.opencode/commands/cac-run.md'),run);
  f.write('.opencode/commands/cac-run.md','User changes');
  assert.notEqual(migrate('--force-update').status,0);
  assert.equal(f.read('.opencode/commands/cac-run.md'),'User changes');
  f.write('.opencode/commands/cac-run.md',run);
  const result=migrate('--force-update');
  assert.equal(result.status,0,result.stderr);
  assert.equal(fs.existsSync(f.file('.opencode/commands/cac-run.md')),false);
  assert.match(f.read('.opencode/cac/commands/cac-run.md'),/subagent tool/);
  assert.match(f.read('.opencode/agents/cac-scout.md'),/permissions:[\s\S]*action: shell/);
  assert.equal(f.read('opencode.json'),originalProvider);
  assert.equal(fs.existsSync(f.file('.cac/history')),true);
  assert.equal(JSON.parse(migrate().stdout).changed,0);
});

test('v2 maps native shell sessions and keeps the coordinator open through early child completion',async t=>{
  const f=tmp(t);
  const result=f.invoke('adapters/opencode/install.mjs',f.root,'--host=2');
  assert.equal(result.status,0,result.stderr);
  f.write('.opencode/cac.json',JSON.stringify({models:{scout:'mock/reader'}}));
  fs.copyFileSync(f.file('.opencode/plugins/code-agent-crew.js'),f.file('.opencode/plugins/test.mjs'));
  const plugin=(await import(pathToFileURL(f.file('.opencode/plugins/test.mjs')))).default;
  const session={},tool={},shell={},commands=new Map();
  let deliver;
  const idle=(sessionID,background=[])=>session['experimental.idle']({sessionID,background});
  const ctx={app:{version:'2.6.7'},location:{directory:f.root},
    command:{transform:fn=>fn({add:row=>commands.set(row.name,row)})},
    session:{hook:(key,fn)=>session[key]=fn,prompt:({sessionID,delivery,...prompt})=>session.prompt({sessionID,delivery,prompt})},
    tool:{hook:(key,fn)=>tool[key]=fn},shell:{hook:(key,fn)=>shell[key]=fn},
    event:{subscribe:()=>({[Symbol.asyncIterator]:()=>({next:()=>new Promise(resolve=>deliver=resolve)})})}};
  const stop=await plugin.setup(ctx);
  t.after(()=>{stop();deliver?.({done:true});});
  const id='ses_test';
  const command={sessionID:id,prompt:{text:'--task T2 --swarm Fix lookup behavior'}};
  await commands.get('cac-run').execute(command);
  assert.equal(commands.size,12);
  const launch={sessionID:id,tool:'subagent',id:'call1',input:{agent:'cac-scout',prompt:'Read code for a location.'}};
  await tool['execute.before'](launch);
  assert.equal(launch.input.model,'mock/reader');
  await session.prompt({sessionID:'ses_child',prompt:{text:launch.input.prompt}});
  await idle(id);
  const event={sessionID:id,tool:'shell',id:'s1',input:{command:'node .opencode/cac/scripts/run-control.mjs next'}};
  await tool['execute.before'](event);
  const shellEnv={command:event.input.command,env:{}};
  await shell['create.before'](shellEnv);
  assert.equal(shellEnv.command,'node .opencode/cac/scripts/run-control.mjs next');
  assert.equal(shellEnv.env.CLAUDE_CODE_SESSION_ID,id);
  assert.equal(shellEnv.env.CAC_OPENCODE_VERSION,'2.6.7');
  deliver({value:{type:'session.inbox.enqueued',data:{sessionID:id,item:{type:'synthetic',payload:{
    metadata:{source:'subagent',childID:'ses_child',state:'completed'},text:'<background-result>Read the project</background-result>'
  }}}}});
  await new Promise(resolve=>setImmediate(resolve));
  await tool['execute.after']({...launch,status:'completed',result:{metadata:{sessionID:'ses_child'}}});
  await session.prompt({sessionID:'ses_err',prompt:{text:'  /cac-run --task ERR14 --swarm Fix lookup behavior'}});
  const scout={sessionID:'ses_err',tool:'subagent',id:'c2',input:{agent:'cac-scout',prompt:'Identify the package entry point.'}};
  await tool['execute.before'](scout);
  await session.prompt({sessionID:'ses_err_child',prompt:{text:scout.input.prompt}});
  await tool['execute.after']({...scout,status:'completed',result:{metadata:{sessionID:'ses_err_child'}}});
  deliver({value:{type:'session.execution.failed',data:{sessionID:'ses_err_child',error:{statusCode:502,message:'private-provider-text'}}}});
  await new Promise(resolve=>setImmediate(resolve));
  deliver({value:{type:'session.inbox.enqueued',data:{sessionID:'ses_err',item:{type:'synthetic',payload:{
    metadata:{source:'subagent',childID:'ses_err_child',state:'failed'},text:'<background-result>Failed</background-result>'
  }}}}});
  await new Promise(resolve=>setImmediate(resolve));
  await idle('ses_err');
  const stats=f.invoke('plugins/code-agent-crew/scripts/stats.mjs','--task','ERR14').stdout;
  assert.doesNotMatch(stats,/private-provider-text/);
  assert.deepEqual(JSON.parse(stats).latest[0].gateway.map(e=>e.code),['502']);
  const patch={sessionID:id,id:'p1',tool:'patch',input:{patchText:'*** Begin Patch\n*** Update File: demo.go\n*** Move to: moved.go\n@@\n-x\n+y\n*** End Patch'}};
  await tool['execute.before'](patch);
  await tool['execute.after']({...patch,status:'completed',result:{content:[{type:'text',text:'OK'}]}});
  await idle(id);
  const state=JSON.parse(f.invoke('plugins/code-agent-crew/scripts/status.mjs','T2').stdout)[0].run;
  assert.equal(state.host,'opencode');
  assert.equal(state.agents[1].reportReceived,true);
  assert.equal(state.efficiency.successfulEdits,2);
});
test('OpenCode toggles raw prompts independently of setup, memory and task tracking',async t=>{
  const f=tmp(t),hooks=await f.hooks(),sessionID='ses_privacy';
  assert.equal(f.invoke('plugins/code-agent-crew/scripts/setup.mjs').status,0);
  const ordinary=text=>hooks['chat.message']({sessionID},{parts:[{type:'text',text}]});
  const history=()=>fs.readdirSync(f.file('.cac/history')).filter(n=>n.endsWith('.json'));
  await ordinary('private before');
  f.write('.opencode/cac.json',JSON.stringify({promptHistory:'true'}));
  await ordinary('invalid value');
  assert.equal(history().length,0);
  f.write('.opencode/cac.json',JSON.stringify({promptHistory:true,memory:false}));
  await ordinary('opted in');
  f.write('.opencode/cac.json',JSON.stringify({promptHistory:false,memory:true}));
  await ordinary('private after');
  const out={parts:[]};
  await hooks['command.execute.before']({sessionID,command:'cac-run',arguments:'--task T10 Fix lookup'},out);
  assert.match(out.parts[0].text,/adapter active/);
  assert.equal(history().length,1);
  assert.equal(JSON.parse(f.read('.cac/history/'+history()[0])).prompt,'opted in');
});
