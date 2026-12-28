// OpenCode 1.x local plugin. Each call passes a private environment to Node.
// No provider configuration, message history or secret values are forwarded to a model by this adapter.
import {randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {existsSync,readFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const names={bash:'Bash',read:'Read',edit:'Edit',write:'Write',multiedit:'MultiEdit',grep:'Grep',glob:'Glob',
  list:'LS',task:'Agent',question:'AskUserQuestion',webfetch:'WebFetch',websearch:'WebSearch'};
const roles=['scout','test-engineer','ci-engineer','reviewer','safety-reviewer','worker'];
const runs=new Set(['run','diagnose','debug','benchmark','e2e']);
const unquote=s=>{
  if (/^"[^"]*"$/.test(s)) return s.slice(1,-1);
  return s;
};
const commandName=s=>s.replace(/^cac-/,'');
const runtime=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../cac');
const settings=dir=>{
  const file=path.join(dir,'.opencode','cac.json');
  const opts=existsSync(file)?JSON.parse(readFileSync(file,'utf8')):{};
  return {CLAUDE_PLUGIN_OPTION_PROMPT_HISTORY:String(opts.promptHistory===true),
    CLAUDE_PLUGIN_OPTION_GATEWAY_RETRIES:String(opts.gatewayRetries ?? 1),
    CLAUDE_PLUGIN_OPTION_REVIEW_MODE:opts.reviewMode || 'auto',
    CLAUDE_PLUGIN_OPTION_MODEL_PROFILE:opts.profile || 'balanced',
    CLAUDE_PLUGIN_OPTION_CORPORATE_MODE:String(opts.corporate===true),
    CLAUDE_PLUGIN_OPTION_PROJECT_MEMORY:String(opts.memory!==false),
    CLAUDE_PLUGIN_OPTION_EXECUTION_MODE:opts.execution || 'auto',
    CLAUDE_PLUGIN_OPTION_TOTAL_RESEARCH:String(opts.researchLimit || 0)};
};
function call(directory,session,script,event) {
  const result=spawnSync('node',[path.join(runtime,'scripts',script+'.mjs')],{cwd:directory,
    env:{...process.env,...settings(directory),CLAUDE_PROJECT_DIR:directory,CLAUDE_CODE_SESSION_ID:session,CLAUDE_PLUGIN_ROOT:runtime,CAC_HOST:'opencode'},
    windowsHide:true,input:JSON.stringify({...event,cwd:directory,session_id:session,crew_host:'opencode'}),
    encoding:'utf8',timeout:18000,maxBuffer:1024*1024});
  if (result.stderr?.includes('CAC_TASK_SELECTION')) throw new Error('Could not start CAC. Use /cac-status, then /cac-run --task ID --resume.');
  if (result.stderr?.includes('could not activate run controls')) throw new Error('Could not start CAC. Check command flags, --task ID and project state.');
  if (result.status!==0) throw new Error('CAC hook failed. Verify Node.js, .opencode/cac.json and the project directory.');
  return result.stdout.trim()?JSON.parse(result.stdout):{};
}

function translated(tool,args) {
  if (tool==='apply_patch') {
    const headers=String(args.patchText || '').split(/\r?\n/).filter(line=>/^\s*\*\*\* (?:Add File|Update File|Delete File|Move to):/.test(line));
    const edits=headers.map(line=>/^\s*\*\*\* (?:Add File|Update File|Delete File|Move to):\s*(.+?)\s*$/.exec(line));
    if(edits.some(m=>!m)) throw new Error('Invalid CAC patch path.');
    if (!edits.length) throw new Error('CAC cannot determine patch paths. Use edit or write.');
    return [...new Set(edits.map(m=>m[1].trim()))].map(file_path=>({tool_name:'Edit',tool_input:{file_path,new_string:args.patchText}}));
  }
  if (tool==='task') {
    const role=String(args.subagent_type || '').replace(/^cac-/,'');
    if (!roles.includes(role) || args.subagent_type!=='cac-'+role || args.task_id) throw new Error('Use a fresh named cac-* subagent for this run.');
    return [{tool_name:'Agent',tool_input:{prompt:args.prompt,subagent_type:'code-agent-crew:'+role}}];
  }
  return [{tool_name:names[tool] || 'mcp__'+tool,tool_input:{...args,file_path:args.filePath,
    new_string:args.newString,old_string:args.oldString,edits:args.edits?.map(e=>({new_string:e.newString,old_string:e.oldString}))}}];
}

export const CodeAgentCrew=async({directory})=>{
  const managed=new Set(), active=new Set(), commands=new Set(), delegated=new Map(), children=new Map(), pending=new Map();
  const hook=(id,e)=>call(directory,id,'run-hook',e).hookSpecificOutput || {};
  const end=(id,failed=false,error='')=>{
    managed.delete(id);
    if (!active.has(id)) return;
    hook(id,{hook_event_name:failed?'StopFailure':'SessionEnd',error});
    active.delete(id);
    for (const [k,v] of children) if (v.id===id) children.delete(k);
    for (const [k,v] of delegated) if (v.id===id) delegated.delete(k);
    for (const [k,v] of pending) if (v.id===id) pending.delete(k);
  };
  function finish(sessionID,callID,output,failed) {
    const key=sessionID+':'+callID;
    const job=pending.get(key);
    if (!job) return;
    pending.delete(key);
    const {id,events,child}=job;
    let msg=String(output.output || '');
    if (child) {
      const report=/^\s*(?:<task\b[^>]*>\s*)?<task_result>([\s\S]*)<\/task_result>(?:\s*<\/task>)?\s*$/.exec(msg)?.[1]?.trim();
      msg=report || msg.trim();
      delegated.delete(child.agent_id);
      hook(id,{...child,hook_event_name:failed?'StopFailure':'SubagentStop',error:failed?output.metadata?.detail:undefined,last_assistant_message:failed?'':msg});
    }
    for (const e of events) {
      const exit=output.metadata?.exit;
      const response=child?msg:{stdout:msg.slice(0,64000),exitCode:exit,isAsync:msg.length>64000};
      const result=hook(id,{...e,hook_event_name:failed || (typeof exit==='number' && exit!==0)?'PostToolUseFailure':'PostToolUse',tool_response:response});
      if (result.additionalContext && !failed) output.output+='\n'+result.additionalContext;
    }
  }
  return {
    'command.execute.before':async({command,sessionID,arguments:raw},out)=>{
      if (!command.startsWith('cac-')) return;
      const action=commandName(command),args=unquote((raw || '').trim());
      if (!['doctor','stats'].includes(action)) end(sessionID);
      const result=call(directory,sessionID,'record-request',{hook_event_name:'UserPromptSubmit',
        prompt:'/code-agent-crew:'+action+' '+args,original_prompt:'/'+command+' '+args});
      managed.add(sessionID);
      commands.add(sessionID);
      const context=result.hookSpecificOutput?.additionalContext || '';
      if (runs.has(action) && !(action==='benchmark' && context.includes('AskUserQuestion'))) {
        active.add(sessionID);
      }
      out.parts.push({type:'text',text:'OpenCode CAC adapter active. Session '+sessionID+'. '+context.replaceAll('/code-agent-crew:','/cac-')});
    },
    'chat.message':async({sessionID},out)=>{
      if (commands.delete(sessionID)) return;
      const text=out.parts.filter(p=>p.type==='text' && !p.synthetic).map(p=>p.text).join('\n');
      const tag=/\[CAC assignment ([a-f0-9-]+)\]/.exec(text)?.[1];
      if (tag && delegated.has(tag)) {children.set(sessionID,delegated.get(tag));return;}
      if (children.has(sessionID) || !text || !existsSync(path.join(directory,'.cac','history'))) return;
      if (settings(directory).CLAUDE_PLUGIN_OPTION_PROMPT_HISTORY==='true')
        call(directory,sessionID,'record-request',{hook_event_name:'UserPromptSubmit',prompt:text,history_only:true});
    },
    'shell.env':async({sessionID},out)=>{
      if (!sessionID || !managed.has(sessionID) && !children.has(sessionID)) return;
      Object.assign(out.env,settings(directory),{CLAUDE_CODE_SESSION_ID:children.get(sessionID)?.id || sessionID,
        CLAUDE_PROJECT_DIR:directory,CLAUDE_PLUGIN_ROOT:runtime,CAC_HOST:'opencode'});
    },
    'tool.execute.before':async({sessionID,tool,callID},out)=>{
      const linked=children.get(sessionID);
      const id=linked?.id || sessionID;
      if (!active.has(id)) return;
      const events=translated(tool,out.args).map((e,index)=>({...e,...linked?.child,tool_use_id:callID+'-'+index}));
      const job={id,events:[]};
      pending.set(sessionID+':'+callID,job);
      try {
        for (const e of events) {
          if (linked && tool==='task') throw new Error('Only the coordinator delegates tasks.');
          if (e.tool_input.file_path && ['Edit','Write','MultiEdit'].includes(e.tool_name) &&
              path.resolve(directory,e.tool_input.file_path).startsWith(path.join(directory,'.opencode')+path.sep))
            throw new Error('Do not edit the active CAC installation.');
          const result=hook(id,{...e,hook_event_name:'PreToolUse'});
          if (result.permissionDecision && result.permissionDecision!=='allow') throw new Error(result.permissionDecisionReason || 'CAC requires confirmation outside this run.');
          job.events.push(e);
          if (tool==='task') {
            const child={agent_id:randomUUID(),agent_type:e.tool_input.subagent_type};
            job.child=child;
            delegated.set(child.agent_id,{id,child});
            const context=hook(id,{...child,tool_use_id:e.tool_use_id,hook_event_name:'SubagentStart',crew_model:out.args.crewModel});
            out.args.prompt='[CAC assignment '+child.agent_id+']\n'+out.args.prompt+'\n'+(context.additionalContext || '');
          }
        }
      } catch(err) {finish(sessionID,callID,{},true);throw err;}
    },
    'tool.execute.after':async({sessionID,callID},output)=>finish(sessionID,callID,output,Boolean(output.metadata?.error)),
    event:async({event})=>{
      const p=event.properties || {};
      if (event.type==='message.part.updated' && p.part?.type==='tool' && p.part.state?.status==='error')
        finish(p.part.sessionID,p.part.callID,{},true);
      if (event.type==='session.idle' || event.type==='session.error' || event.type==='session.deleted')
        end(p.sessionID || p.info?.id,event.type==='session.error',p.error);
    }
  };
};
