import { projectRoot,prepareState } from './state.mjs';
import { forget,initializeMemory,recall,remember } from './memory-store.mjs';
try {
  const [action='list',id,...rest]=process.argv.slice(2);
  const root=await projectRoot();
  if (rest.length || (action!=='forget' && id)) throw new Error('Expected list, check, init, add or forget ID.');
  let result;
  if (['list','check'].includes(action)) result=await recall(root,action==='check');
  else if (action==='forget') result=await forget(root,id);
  else if (action==='init' || action==='add') {
    await prepareState(root);
    if (action==='init') result=await initializeMemory(root);
    else {
      let data='';
      process.stdin.setEncoding('utf8');
      for await (const chunk of process.stdin) {
        data+=chunk;
        if (data.length>2000) throw new Error('Memory input too long.');
      }
      result=await remember(root,JSON.parse(data));
    }
  } else throw new Error('Expected list, check, init, add or forget ID.');
  console.log(JSON.stringify(result));
} catch (error) {
  console.error('Crew memory:',error instanceof SyntaxError?'Invalid JSON.':error.code || error.message);
  process.exitCode=1;
}
