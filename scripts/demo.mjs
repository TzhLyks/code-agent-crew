// An offline, repeatable example. All writes stay in a disposable checkout.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,readFileSync,writeFileSync,rmSync,readdirSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
const cwd=mkdtempSync(path.join(tmpdir(),'cac demo-'));
const file=name=>path.join(cwd,name);
const id='DEMO-42';
const session='demo-session';
const env={...process.env,CLAUDE_PROJECT_DIR:cwd,CLAUDE_CODE_SESSION_ID:session,
  GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null'};
for (const key in env) if (/^CLAUDE_PLUGIN_OPTION_|^GIT_(?:DIR|WORK_TREE|INDEX_FILE|COMMON_DIR)$/i.test(key)) delete env[key];
const exec=(cmd,args,body)=>execFileSync(cmd,args,{cwd,env,encoding:'utf8',timeout:30000,
  stdio:'pipe',windowsHide:true,input:JSON.stringify(body)}).trim();
const install=(...args)=>JSON.parse(exec(process.execPath,[path.join(root,'adapters/opencode/install.mjs'),'.','--host=2',...args]));
const helper=(name,args=[],body)=>exec(process.execPath,[file('.opencode/cac/scripts/'+name+'.mjs'),...args],body);
const base={session_id:session,cwd,crew_host:'opencode'};
try {
  exec('git',['init','-q']);
  writeFileSync(file('README.md'),'# Demo service\n');
  exec('git',['add','README.md']);
  exec('git',['-c','user.name=Demo','-c','user.email=demo@example.invalid','commit','-qm','Example']);
  const preview=install('--check');
  assert.ok(preview.changed>0);
  assert.ok(!existsSync(file('.opencode')));
  const result=install();
  assert.equal(readFileSync(file('.opencode/cac/LICENSE'),'utf8'),readFileSync(path.join(root,'LICENSE'),'utf8'));
  assert.equal(result.commands,12);
  assert.equal(result.agents,6);
  assert.equal(install('--check').changed,0);
  console.log('1  OpenCode 2 installation   %d commands, %d roles, clean repeat install',result.commands,result.agents);
  assert.equal(JSON.parse(helper('setup')).promptHistory,false);
  const request='Add integration tests and wire them into CI';
  helper('record-request',[],{...base,hook_event_name:'UserPromptSubmit',
    prompt:'/code-agent-crew:run --task '+id+' --swarm '+request,original_prompt:'/cac-run --task '+id+' --swarm '+request});
  const start=JSON.parse(helper('run-control',['start',id]));
  const {goals,after}=start.suggestedPlan;
  assert.deepEqual(after[3],[1,2]);
  console.log('2  %s   %s',id,request);
  goals.forEach((goal,i)=>console.log('   %d. %s%s',i+1,goal,after[i+1]?' (after '+after[i+1].join(' and ')+')':''));
  helper('run-control',['log'],{status:'in progress',summary:'Planning the CI change',goals,after,
    done:'Separated test and pipeline work',remaining:'Run the baseline before editing'});
  const status=JSON.parse(helper('status',[id]))[0];
  const run=JSON.parse(helper('stats',['--task',id])).latest[0];
  assert.equal(run.task,id);
  assert.equal(status.status,'in progress');
  assert.equal(readdirSync(file('.cac/history')).filter(f=>f.endsWith('.json')).length,0);
  assert.equal(exec('git',['ls-files','--others','--exclude-standard','--','.cac']),'');
  console.log('3  Saved task   %s  /  %s  /  raw history off',run.task,status.status);
  console.log('4  Next step    Run the baseline before editing');
} finally {
  rmSync(cwd,{recursive:true,force:true});
}
