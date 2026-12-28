import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { homedir } from 'node:os';
import { projectRoot, isDirectory, statIfPresent, promptHistoryEnabled, historyDirectory } from './state.mjs';
import { hash } from './run-store.mjs';
import { schedule } from './orchestration.mjs';
import { inspectGit } from './review-git.mjs';

// Report narrow configuration signals only. Installed or configured does
// not prove that a host loaded a plugin or executed its hooks.
async function integrationSignals(root) {
  const settings=[];
  const home=process.env.CLAUDE_CONFIG_DIR || path.join(homedir(),'.claude');
  for (const [scope,dir,name] of [['user',home,'settings.json'],['project',path.join(root,'.claude'),'settings.json'],
      ['local',path.join(root,'.claude'),'settings.local.json']]) {
    try {
      if (!path.isAbsolute(dir) || !await isDirectory(dir)) continue;
      const file=path.join(dir,name);
      const st=await statIfPresent(file);
      if (!st) continue;
      if (!st.isFile() || st.nlink!==1 || st.size>524288) throw new Error();
      const config=JSON.parse(await readFile(file,'utf8'));
      const row={scope};
      for (const [key,value] of Object.entries(config.enabledPlugins || {})) {
        const id=key.split('@')[0].toLowerCase();
        if (typeof value!=='boolean') continue;
        if (['oh-my-claudecode','oh-my-claude-code','omc'].includes(id)) row.omcEnabled=value;
        if (id==='code-agent-crew') row.crewEnabled=value;
        if (id==='claude-agent-crew') row.legacyCrewEnabled=value;
      }
      row.omcHookConfigured=Object.values(config.hooks || {}).some(groups=>Array.isArray(groups) &&
        groups.some(group=>Array.isArray(group?.hooks) && group.hooks.some(h=>typeof h?.command==='string' &&
          /oh-my-claude-?code|(?:^|[\\/\s.])omc(?:[\\/\s-]|$)/i.test(h.command))));
      settings.push(row);
    } catch {settings.push({scope,unavailable:true});}
  }
  return {settings,omcMarker:!!(await statIfPresent(path.join(root,'.omc'))),
    possibleOverlap:settings.some(row=>row.omcEnabled || row.omcHookConfigured || row.legacyCrewEnabled),
    hookExecution:'unknown',verification:'Check the host hook list for active integrations.'};
}

const exec=promisify(execFile);
const version=async (file,arg)=>{
  try {return (await exec(file,[arg],{timeout:1800,windowsHide:true,env:{...process.env,GOTOOLCHAIN:'local',GOPROXY:'off'}})).stdout.trim().split('\n')[0];}
  catch {return 'unavailable';}
};
try {
  const root=await projectRoot();
  const plugin=JSON.parse(await readFile(new URL('../.claude-plugin/plugin.json',import.meta.url),'utf8'));
  const hooks=JSON.parse(await readFile(new URL('../hooks/hooks.json',import.meta.url),'utf8'));
  const dir=path.join(root,'.cac');
  const session=process.env.CLAUDE_CODE_SESSION_ID;
  const state={};
  if (await isDirectory(dir)) {
    for (const key of ['runs','history','tasks','memory']) state[key]=await isDirectory(path.join(dir,key));
  }
  let active;
  if (session && state.runs) {
    try {
      const file=path.join(dir,'runs','session-'+hash(session)+'.json');
      const st=await statIfPresent(file);
      if (st && (!st.isFile() || st.nlink!==1 || st.size>4*1024*1024)) throw new Error('Unsafe run record.');
      const run=JSON.parse(await readFile(file,'utf8'));
      active={mode:run.mode,phase:run.phase,schedule:schedule(run),memory:run.policy?.memory,
        preToolObserved:Object.values(run.agents || {}).some(a=>a.calls || a.blocked),
        externalToolAttempt:Boolean(run.externalToolAttempt),coverage:run.reviewPacket?.coverage,
        reviewCoverage:run.reviewPacket?.state || 'unprepared',loopWarnings:run.loopWarnings || 0};
    } catch(error) { if(error.code!=='ENOENT') active={unreadable:true}; }
  }
  const [git,go,gitRoot]=await Promise.all([version('git','--version'),version('go','version'),
    inspectGit(root,'head').then(()=>true,()=>false)]);
  const openCodeVersion=process.env.CAC_OPENCODE_VERSION;
  const v2=openCodeVersion?.startsWith('2.');
  console.log(JSON.stringify({openCodeVersion,host:process.env.CAC_HOST==='opencode'?'opencode':'claude-code',version:plugin.version,node:process.version,git,go,gitRoot,state,active,
    promptHistory:{configured:promptHistoryEnabled(),ready:Boolean(await historyDirectory(root))},
    sessionVariable:Boolean(session),configuredHooks:v2?['session.prompt','tool.execute.before','tool.execute.after','shell.create.before','session.experimental.idle','event.subscribe']:process.env.CAC_HOST==='opencode'?['command.execute.before','chat.message','shell.env','tool.execute.before','tool.execute.after','event']:Object.keys(hooks.hooks),
    integrations:process.env.CAC_HOST==='opencode'?undefined:await integrationSignals(root),expectedSearchTool:process.env.CAC_HOST==='opencode'?'grep':'mcp__plugin_code-agent-crew_crew-git__search',
    expectedGitTool:process.env.CAC_HOST==='opencode'?'packet':'mcp__plugin_code-agent-crew_crew-git__inspect',agentAvailability:'verify in host'}));
} catch(error) {
  console.error('Crew diagnosis failed:',error.code || error.message);
  process.exitCode=1;
}
