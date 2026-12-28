// Reinforce the coordinator's choice when a Crew tool call returns.
// Agent output may contain source text in several languages.
const crewAgents = new Set(['code-agent-crew:test-engineer','code-agent-crew:ci-engineer','code-agent-crew:scout', 'code-agent-crew:reviewer', 'code-agent-crew:safety-reviewer']);

async function remind() {
  process.stdin.setEncoding('utf8');
  let input = '';
  for await (const chunk of process.stdin) input += chunk;
  const event = JSON.parse(input);
  if (event.hook_event_name !== 'PostToolUse' || !crewAgents.has(event.tool_input?.subagent_type)) return;

  const matchQuestion = process.env.CLAUDE_PLUGIN_OPTION_MATCH_QUESTION_LANGUAGE === 'true';
  const workingLanguage = matchQuestion ? "the language of the user's original question" : 'English';
  console.log(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PostToolUse',
      additionalContext: `Continue progress updates and agent handoffs in ${workingLanguage}. Ask questions and give the final answer in the user's language. Honor explicit user language choices. Preserve literal code and tool output.`
    }
  }));
}

remind().catch(() => {
  console.error('Code Agent Crew: unable to read the agent hook event.');
  process.exitCode = 1;
});
