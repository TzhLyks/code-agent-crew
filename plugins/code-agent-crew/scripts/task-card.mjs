import { bindCard, projectRoot, selectCard } from './state.mjs';
import { withRun } from './run-store.mjs';

try {
  const [mode, name] = process.argv.slice(2);
  const root = await projectRoot();
  const selected = mode === 'create' && process.env.CLAUDE_CODE_SESSION_ID
    ? await withRun(root, process.env.CLAUDE_CODE_SESSION_ID, run => bindCard(root, run, name))
    : undefined;
  console.log(JSON.stringify(selected || await selectCard(root, mode, name)));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
