# Local storage and model access

## Start with a map only

Run `/cac-setup` in OpenCode or `/code-agent-crew:setup` in Claude Code. This initializes the project map and state. **Raw prompt recording is off by default in 0.15.0, including upgrades.** This setting is independent of project memory and task cards.

| Location | What may be stored |
| --- | --- |
| `.cac/context.md` | Project map, commands and handwritten notes |
| `.cac/tasks/` | Goals, changes, checks, findings and next steps |
| `.cac/runs/` | Session and task identifiers, timing, roles and review outcomes |
| `.cac/memory/` | Project facts and source references |
| `.cac/` review files | Snapshots, diffs and review evidence that may include source text |
| `.cac/history/` and `history/events/` | Original prompts, session IDs and received event text when enabled |

A card or a snapshot can contain sensitive content even with raw history disabled. This switch does not change chat storage in your editor, model provider, gateway, terminal or other plugins.

## Opt in or turn recording off

**OpenCode** — merge `"promptHistory": true` into the local `.opencode/cac.json`. Set it to `false` to stop. Use a JSON boolean. Inspect this file before trusting a shared project.

**Claude Code** — change **Record raw prompts after setup** (`prompt_history`) in the plugin configuration. Turn it off to stop.

Restart the host, run setup if the project has no history directory and check `/cac-doctor` or `/code-agent-crew:doctor`. The configured flag describes opt-in. Readiness also requires a history directory. Send a harmless sample message to verify hook delivery. A directory alone is insufficient. Check each host separately if you use both.

With opt-in, ordinary messages and commands received by the hook may be written verbatim. Recognized agent events can also be stored. Redaction applied to review packets does not apply to prompt history. Never paste credentials into prompts.

## Keep data local

CAC prepares Git ignore rules for new state. Git ignores do not untrack previously committed files. Check `git status --short` and `git ls-files .cac .repo-crew .go-crew .opencode` before sharing. Include legacy directories in your review. Disabling history preserves existing files. To remove old history, stop active sessions, inspect the history directories and remove only the entries you intend to discard. Check backups and sync tools separately.

The host sends the task context and selected project material to the configured provider. A role with a model override can send its brief to another provider. The corporate profile tunes scheduling. It does not choose a private endpoint or enforce your organization's data policy.
