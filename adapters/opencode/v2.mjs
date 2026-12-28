// OpenCode 2 server plugin. Plugin.define is an identity function in 2.6.7.
// A plain default export keeps project installs free of package downloads.
import {readFileSync,readdirSync,existsSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {CodeAgentCrew} from '../cac/bridge.mjs';

const base=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../cac');
const aliases={shell:'bash',subagent:'task',patch:'apply_patch'};
const roles=['worker','scout','test-engineer','ci-engineer','reviewer','safety-reviewer'];
const commandDir=path.join(base,'commands');
const templates=new Map(readdirSync(commandDir).filter(n=>/^cac-[a-z0-9]+\.md$/.test(n)).map(n=>{
  const raw=readFileSync(path.join(commandDir,n),'utf8');
  return [n.slice(0,-3),{description:raw.match(/^description: (.+)$/m)?.[1],text:raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/,'')}];
}));
function models(directory) {
  const file=path.join(directory,'.opencode','cac.json');
  const map=existsSync(file)?JSON.parse(readFileSync(file,'utf8')).models ?? {}:{};
  if (!map || typeof map!=='object' || Array.isArray(map) || Object.entries(map).some(([role,model])=>
    !roles.includes(role) || typeof model!=='string' || !/^[\w.-]+\/[\w./:-]+(?:#[\w.-]+)?$/.test(model)))
    throw new Error('Invalid CAC models. Use a known role and provider/model ID.');
  return map;
}
export default {id:'code-agent-crew',async setup(ctx){
  const directory=ctx.location.directory;
  const hooks=await CodeAgentCrew({directory});
  const managed=new Set(), coordinated=new Set(), links=new Map(), running=new Map(), shells=new Map(), launches=new Map();
  const route=models(directory);
  const invoke=e=>({sessionID:e.sessionID,tool:aliases[e.tool]||e.tool,callID:e.id});
  const callKey=e=>e.sessionID+':'+e.callID;
  const hasChildren=id=>[...launches.values()].some(job=>job.origin.sessionID===id && !job.finished);
  function forget(job) {
    job.finished=true;
    if(job.childID) running.delete(job.childID);
    if(job.received) launches.delete(callKey(job.origin));
  }
  function terminate(id,failed=false,error='') {
    managed.delete(id);
    coordinated.delete(id);
    for(const [key,job] of launches) if(job.origin.sessionID===id){
      forget(job);
      launches.delete(key);
    }
    for(const [child,job] of links) if(job.origin.sessionID===id && !failed) links.delete(child);
    for(const [key,job] of shells) if(job.sessionID===id) shells.delete(key);
    return hooks.event({event:{type:failed?'session.error':'session.idle',properties:{sessionID:id,error}}});
  }
  // Command selection in the TUI and raw slash prompts from "opencode run"
  // both enter the same session prompt hook exactly once.
  await ctx.command.transform(editor=>{
    for(const [name,t] of templates) editor.add({name,description:t.description,execute:async({sessionID,prompt,delivery})=>{
      await ctx.session.prompt({...prompt,sessionID,delivery,text:'/'+name+' '+(prompt.text || '')});
    }});
  });
  await ctx.session.hook('prompt',async({sessionID,prompt})=>{
    const text=prompt.text || '';
    const tag=/\[CAC assignment ([a-f0-9-]+)\]/.exec(text)?.[1];
    const childJob=tag && [...launches.values()].find(job=>job.tag===tag && !job.childID && !job.finished);
    if(childJob && !managed.has(sessionID)){
      childJob.childID=sessionID;
      links.set(sessionID,childJob);
      running.set(sessionID,childJob);
      await hooks['chat.message']({sessionID},{parts:[{type:'text',text}]});
      return;
    }
    if(links.has(sessionID)) return;
    const match=/^\s*\/(cac-[a-z0-9]+)(?:\s+|$)/.exec(text);
    if(!match || !templates.has(match[1])) {
      await hooks['chat.message']({sessionID},{parts:[{type:'text',text}]});
      return;
    }
    if(hasChildren(sessionID)) throw new Error('CAC background agents are still running. Wait for their results.');
    const command=match[1],args=text.slice(match[0].length);
    const out={parts:[]};
    await hooks['command.execute.before']({command,sessionID,arguments:args},out);
    await hooks['chat.message']({sessionID},{parts:[]});
    managed.add(sessionID);
    if(['cac-run','cac-diagnose','cac-debug','cac-e2e','cac-benchmark'].includes(command)) coordinated.add(sessionID);
    prompt.text=templates.get(command).text.replace('$ARGUMENTS',()=>args)+'\n'+out.parts.map(p=>p.text).join('\n');
  });
  await ctx.tool.hook('execute.before',async e=>{
    const id=e.sessionID,job=links.get(id);
    if(!managed.has(id) && !job) return;
    if(job && (!managed.has(job.origin.sessionID) || job.finished)) throw new Error('CAC parent is no longer active.');
    const input=e.input || {};
    const args={...input,filePath:input.path??input.filePath};
    if(e.tool==='subagent' && (coordinated.has(id) || job)){
      if(job || input.sessionID || input.model || !roles.some(r=>input.agent==='cac-'+r))
        throw new Error('Use a new named CAC agent without sessionID or model. Configure role models in .opencode/cac.json.');
      args.subagent_type=input.agent;
    }
    if(e.tool==='shell' && (coordinated.has(id) || job) && input.background) throw new Error('CAC checks require foreground shell calls.');
    if(e.tool==='shell' && input.workdir && path.resolve(directory,input.workdir)!==path.resolve(directory))
      throw new Error('Run CAC from the project root. Use check.mjs with a relative cwd for a nested test command.');
    if(e.tool==='execute' && (coordinated.has(id) || job)) throw new Error('Use direct tools during CAC runs for attributable checks and file ownership.');
    if(e.tool==='subagent' && coordinated.has(id)) args.crewModel=route[input.agent.slice(4)];
    await hooks['tool.execute.before'](invoke(e),{args});
    if(e.tool==='subagent' && coordinated.has(id)){
      const tag=/\[CAC assignment ([a-f0-9-]+)\]/.exec(args.prompt)?.[1];
      if(tag) launches.set(callKey(invoke(e)),{tag,origin:invoke(e)});
      input.prompt=args.prompt;
      const model=route[input.agent.slice(4)];
      if(model) input.model=model;
    }
    // create.before lacks a session ID. Correlate each individual command
    // using a nonce removed before execution. Never infer a global session.
    if(e.tool==='shell' && typeof input.command==='string'){
      const token=randomUUID();
      shells.set(token,invoke(e));
      input.command+='\n# cac-call-'+token;
    }
  });
  await ctx.shell.hook('create.before',async e=>{
    const marker=/\n# cac-call-([a-f0-9-]+)$/.exec(e.command);
    if(!marker || !shells.has(marker[1]))return;
    const origin=shells.get(marker[1]);
    shells.delete(marker[1]);
    e.command=e.command.slice(0,marker.index);
    const out={env:{}};
    await hooks['shell.env'](origin,out);
    Object.assign(e.env,out.env,{CAC_OPENCODE_VERSION:ctx.app.version});
  });
  await ctx.tool.hook('execute.after',async e=>{
    if(!managed.has(e.sessionID) && !links.has(e.sessionID))return;
    for(const [key,s] of shells) if(s.callID===e.id && s.sessionID===e.sessionID) shells.delete(key);
    const result=e.result || {},out=result.output || {},meta=result.metadata || {};
    const failed=e.status!=='completed' || meta.status==='failed';
    const launch=launches.get(callKey(invoke(e)));
    if(launch){
      launch.received=true;
      if(launch.finished){forget(launch);return;}
      const child=meta.sessionID || out.sessionID;
      if(!failed && child && (!launch.childID || launch.childID===child)){
        launch.childID=child;
        running.set(child,launch);
        return; // A launch receipt cannot complete a child assignment.
      }
      forget(launch);
    }
    const text=result.content?.filter(p=>p.type==='text').map(p=>p.text).join('\n') || out.output || '';
    const data={output:text,metadata:{exit:meta.exit??out.exitCode,error:failed || e.tool==='subagent' || meta.truncated || out.truncated}};
    await hooks['tool.execute.after'](invoke(e),data);
    if(data.output!==text && result.content) result.content.push({type:'text',text:data.output.slice(text.length)});
  });
  await ctx.session.hook('experimental.idle',async({sessionID,background=[]})=>{
    if(!managed.has(sessionID) || hasChildren(sessionID) || background.some(x=>x.sessionID===sessionID))return;
    await terminate(sessionID);
  });
  async function accept({type,data}){
    const id=data?.sessionID;
    // A child can fail before the host posts a generic inbox notification.
    // Keep only the HTTP status and wait for the authenticated child receipt.
    const job=running.get(id);
    if(job && type==='session.execution.failed'){
      const error=JSON.stringify(data.error || data.reason || '');
      const code=/(?:\bHTTP(?: error)?|\bAPI error|["']?status(?:Code)?["']?)\s*[:=]?\s*(429|5\d\d)\b/i.exec(error)?.[1];
      if(code)job.failure='HTTP '+code;
      return;
    }
    if(!managed.has(id))return;
    if(['session.execution.failed','session.execution.interrupted','session.deleted'].includes(type))return terminate(id,true,JSON.stringify(data.error || data.reason || ''));
    if(type!=='session.inbox.enqueued' || data.item?.type!=='synthetic')return;
    const {text,metadata:m}=data.item.payload || {};
    if(m?.source!=='subagent')return;
    const ref=running.get(m.childID);
    if(!ref || ref.origin.sessionID!==id || ref.finished)return;
    const report=/^<background-result\b[^>]*>([\s\S]*)<\/background-result>\s*$/.exec(text)?.[1]?.trim();
    forget(ref);
    await hooks['tool.execute.after'](ref.origin,{output:report || '',metadata:{error:m.state!=='completed'||!report,detail:m.state==='failed'?(ref.failure || report):undefined}});
  }
  const controller=new AbortController();
  void (async()=>{
    for await(const event of ctx.event.subscribe({signal:controller.signal})){
      try {await accept(event);}catch{console.error('CAC could not reconcile a background event. Check /cac-status.');}
    }
  })().catch(()=>{if(!controller.signal.aborted)console.error('CAC event subscription stopped.');});
  return ()=>controller.abort();
}};
