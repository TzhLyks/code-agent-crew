import { onEvent } from './run-engine.mjs';
import { projectRoot } from './state.mjs';

try {
  process.stdin.setEncoding('utf8');
  let input = '';
  for await (const chunk of process.stdin) input += chunk;
  const event = JSON.parse(input);
  if (!process.env.CLAUDE_PROJECT_DIR && !event.cwd) throw new Error('Missing project directory');
  const result = await onEvent(await projectRoot(event.cwd), event);
  if (result) console.log(typeof result === 'string' ? result : JSON.stringify(result));
} catch (error) {
  // A local telemetry problem must not disable tools for unrelated work.
  console.error('Code Agent Crew: run controls unavailable:', error.code || error.name);
  process.exitCode = 1;
}
