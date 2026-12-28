---
name: debug
description: Reproduce a bug in isolation, trace its cause and narrow competing explanations without changing project sources. Use for active debugging when execution is requested.
argument-hint: "[--task ID] [--profile NAME] symptom"
---

User request: $ARGUMENTS

Follow the [local experiment protocol](../run/experiments.md) in debug mode. Use `node "${CLAUDE_PLUGIN_ROOT}/scripts/run-control.mjs" debug NAME`. For analysis without execution follow [diagnose](../diagnose/SKILL.md) in a fresh diagnosis request.

1. Write the expected and observed behavior, inputs, timeline and smallest falsifiable hypothesis. Trace the failing boundary through the code. Identify at least one competing explanation.
2. Reproduce using a focused existing foreground test or the local experiment probe with a synthetic fixture. Distinguish an assertion failure from a broken harness, a timeout or a missing dependency. A passing control alone cannot demonstrate the bug. If the symptom cannot be reproduced, record the exact gap and log blocked.
3. Change one input or condition at a time. Check a negative control. Repeat the decisive case last. Relate the observation to the exact location in code and say what would disprove the explanation.
4. Separate reproduced behavior, likely cause, unknowns and the smallest proposed fix. Include cleanup. Never patch as part of debugging. A user can request implementation via `/code-agent-crew:run --task ID Fix ...`.
