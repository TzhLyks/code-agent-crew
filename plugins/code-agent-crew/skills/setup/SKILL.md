---
name: setup
description: Create or refresh a project map with the entry points, component boundaries, and commands needed for future tasks.
---

Use English for progress updates unless **Match question language** (`${user_config.match_question_language}`) is true. When enabled, use the user's language for progress too. In both modes, ask questions and deliver the final reply in the user's language. For a bare command, follow the conversation language or session preference. Honor explicit language requests. Preserve commands and paths, and follow project documentation conventions in the map.

Work from the open project root (`CLAUDE_PROJECT_DIR`). Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/setup.mjs"` there. Use the returned `base` for the project map and report any `migratedFrom` directory. Report the returned `promptHistory` flag. Recording is off by default. It requires explicit opt-in and a working hook. Disabling it preserves earlier files. The helper initializes `.cac/tasks/` and `.cac/history/` with Git ignore rules. When `.cac/` is absent it can rename an existing Crew directory, preserving its contents. Never merge directories manually or follow symbolic links when writing.

If Node.js is unavailable or initialization fails, preserve existing state, explain the failure and stop. An empty history directory alone does not mean recording is active.

1. Inspect the file tree respecting Git ignore rules. Look for package and workspace manifests, the README, project instructions, CI workflows, Makefiles, and Taskfiles. Skip vendored dependencies, caches, build output, private keys, live environment files, and secret values. Use configuration schemas or examples to identify setting names.
2. Identify languages, component boundaries, and build commands from manifests, source, and CI. For Go, inspect `go.work` and `go.mod`, including nested modules and Go versions. For other stacks, use their manifests and lockfiles. Record references outside the project without traversing them. For an empty project, record that its stack has yet to be chosen.
3. Locate application, CLI, or library entry points. For Go services, trace dependency wiring from `main` to handler or worker registration. For each service, identify its entry point and transport. Trace one representative request or message to storage or an external client, naming the path and symbol at each step. For a library, start with its exported API.
4. List observed run, test, and code generation commands with their working directories and source files. Include integration test dependencies found in CI or tests. Identify any gaps.
5. Write a concise map to `.cac/context.md` using project-relative paths. Place it between `<!-- cac:start -->` and `<!-- cac:end -->`. Replace one existing block in place, including a legacy `repo-crew` or `go-crew` pair, preserving all surrounding notes. Append a block only when no markers exist. If markers are malformed or ambiguous, preserve the file and report the issue. Report the map path, components found, and open questions.

Setup also initializes project memory. Preserve existing facts. Report its location and point to [memory](../memory/SKILL.md) for stale entries. Keep credentials, personal information and raw output out of the project map and memory.
