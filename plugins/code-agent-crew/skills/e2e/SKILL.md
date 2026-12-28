---
name: e2e
description: Exercise an application or API end to end on an isolated local stack. Use to verify user-visible behavior and resulting state across components.
argument-hint: "[--task ID] [--profile NAME] scenario"
---

User request: $ARGUMENTS

Follow the [local experiment protocol](../run/experiments.md) in e2e mode. Use `node "${CLAUDE_PLUGIN_ROOT}/scripts/run-control.mjs" e2e NAME`. Define concrete inputs, expected output, state transitions and failure cases first.

- Choose the real public entry point. Identify every external dependency. Use an existing disposable harness, or provision a separate local stack only after verifying isolation. For Compose use a unique project, separate volumes and loopback ports. Exclude external networks, reused containers, shared volumes and exposed credentials. Never alter the user's running stack.
- Seed a minimal synthetic fixture. Start the actual service, verify readiness and exercise the scenario through `experiment.mjs probe` or a foreground integration, acceptance or E2E suite identified by its command. Include the relevant negative case, repeat request and readback. Check ownership boundaries, persisted state, queue handling or cache invalidation when applicable. Readiness alone never proves the scenario.
- Compare expected and actual results for every step. Keep failed cases visible even when another probe succeeds. Stop what you started and remove only disposable resources created for this run. Describe any mocked boundary and untested production conditions. Log blocked for failed cases or incomplete cleanup.
