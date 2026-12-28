---
name: doctor
description: Diagnose active Crew settings, hook delivery, Git review readiness and available host tools without starting a task.
---

Reply in the user's language. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/doctor.mjs"` from the open project. Do not start a run, create files, change settings, print environment variables or contact providers.

1. Report the loaded version, Node, Git, Go when relevant, project state and session detection. A missing Go toolchain is only relevant for a Go project. Explain when the project is below the checkout root or lacks a committed HEAD.
2. Compare the settings delivered by the Crew prompt hook with the active schedule. Separate the model profile, execution policy, corporate mode, effective concurrency and automatic memory. Report the `promptHistory` opt-in and directory readiness separately from observed hook activity. If the hook context is missing, say which settings are unknown. The defaults alone do not establish the live configuration.
3. Inspect the current host tool list for Agent or Task, Read, Grep, Glob, SendMessage and a shell. Check the optional Crew Git inspector with the head view when available. Report only availability, never the hash or repository details. An installed hook is different from an observed hook event. Never launch an agent just to test access.
4. Check `expectedSearchTool` against the host list. Separate the local MCP search from Grep and Glob. Report `integrations` by scope. An OMC directory is a marker only. An enabled setting, a configured hook and a tool attempt are separate signals. Confirm actual hook activity only from the host. When legacyCrewEnabled is true, flag possible overlap with the older Crew installation. Mention possible overlap, respect project settings and never disable anything automatically.
5. Report the first actionable obstacle and a focused remedy. If the gateway hides tools, keep missing capabilities explicit and explain packet-based review. A live task remains active.
