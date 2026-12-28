import { prepareState, projectRoot, promptHistoryEnabled } from './state.mjs';
import { initializeMemory } from './memory-store.mjs';

try {
  const root = await projectRoot();
  const state = await prepareState(root, { setup: true });
  await initializeMemory(root);
  console.log(JSON.stringify({...state,promptHistory:promptHistoryEnabled()}));
} catch (error) {
  console.error('Code Agent Crew setup failed:', error.message);
  process.exitCode = 1;
}
