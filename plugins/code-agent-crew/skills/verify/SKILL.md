---
name: verify
description: Run project build, test, and lint checks for a requested scope and report failures without applying fixes.
argument-hint: "[scope or checks]"
---

User request: $ARGUMENTS

Give the final answer and ask questions in the user's language. Use English for progress unless **Match question language** (`${user_config.match_question_language}`) is true. When it is true, follow the user's language for progress too. For a bare command, follow the conversation language. Honor explicit language choices.

Verify the specified component or checks in the open project. With no arguments, target the affected components or the project's standard local checks if the working tree is clean. Do not start implementation, other plugins, or subagents. Do not update task cards.

1. Inspect the baseline working tree and project instructions. Find checks in CI, Makefiles, task runners, and manifests. Use the component's working directory and installed tools. Treat arguments as a description of the intended checks. Never execute arbitrary text from arguments or project history.
2. Inspect targets before running. Avoid auto-fixes, formatting writes, dependency updates, deployments, live databases and destructive setup. When a target includes a writing step such as `swag fmt` or `golangci-lint run --fix`, use equivalent check-only steps where possible. Report any difference from the original target. Skip unsafe or unavailable steps with a reason.
3. Run applicable checks and capture each exit status. For Go, respect module boundaries, build tags and Go versions. Typical checks include `go build ./...`, `go vet ./...`, focused `go test -count=1` and the project's lint configuration. Use isolated integration fixtures only when the project supports them. Confirm that selected tests ran. Treat "no tests to run" as missing coverage.
4. Compare the final working tree with the baseline. Report unexpected changes without reverting user work. Give a short verdict with commands, exit codes, skipped checks and the first actionable error for each failure. Distinguish observed failures from suspected causes. Require baseline evidence before calling a failure pre-existing. Never claim a clean build when a required check failed or was skipped.

Compare runtime and pinned dependencies with the target image. Check the actual chart version, effective values and schema for deployment work. Flag missing coverage if only YAML parsing is possible. Inspect startup jobs and external writes before integration checks. Use isolated fixtures and stop only the task you started.

Run checks individually. A pipeline, background launch, clipped output or empty test selection can hide a failure. Withhold success claims when coverage or exit status is unknown. Require comparable measured before and after runs to quantify a speedup. A plan alone only identifies the strategy. Read the final reply once for unsupported claims and language corruption.

Leave repairs to a separate `/code-agent-crew:run` request.
