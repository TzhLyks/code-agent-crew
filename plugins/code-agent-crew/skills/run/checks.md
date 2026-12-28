# Foreground verification

Use the bundled helper for baseline and after checks. Inspect the repository test harness and dependencies first. Tests execute project code with the caller's permissions. Never use shared services for a disposable test.

From the open project root, send one JSON object through literal stdin. Each argument is a separate array item. Set cwd relative to the project root, even if Claude was launched from a nested folder. On older clients without a session variable pass the expanded session ID after the script path.

```sh
node "${CLAUDE_PLUGIN_ROOT}/scripts/check.mjs" <<'JSON'
{"argv":["go","test","-count=1","./internal/service/..."],"cwd":"."}
JSON
```

For PowerShell use a single-quoted literal here-string piped to Node. Use separate calls for build, vet, lint and tests. Pass the exact same argv and cwd for both test observations. Save the safe recipe in the card. Do not pass secrets, shell strings, cd, tail, grep, pipes, output filters or background commands. Do not mix a helper run and a native shell run as a pair. The helper preserves process exit status. A failing command still reports evidence. Inspect the final JSON summary, including baselines, compared, pending and regressions. Fix launch failures or empty selections before editing. An unrecognized or oversized result cannot prove success. If interrupted, check the host process first, then repeat the same check.

For other project runners use a single recognized foreground command directly, unfiltered and from the same working directory, during implementation. If the same command cannot be safely repeated in recovery, disclose the missing evidence and log blocked.
