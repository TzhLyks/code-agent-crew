# Contributing to Code Agent Crew

Start with a small reproducible case. Use [issues](https://github.com/TzhLyks/code-agent-crew/issues) for bugs and design proposals. Follow [SECURITY.md](SECURITY.md) for private reports.

## Develop locally

Use Node.js 22 or 24 and Git. Install Go and gofmt to exercise the Go fixtures. The runtime uses Node built-ins. No package installation or provider key is required.

```sh
git clone https://github.com/TzhLyks/code-agent-crew.git
cd code-agent-crew
node scripts/check-release.mjs
node --test --test-concurrency=3
```

The tests create temporary Git checkouts, start local processes and use loopback servers. Windows must permit junctions. Test Go changes with a local toolchain. The CI matrix covers Windows, Linux and macOS. For a quick iteration use `node --test tests/opencode.test.mjs` or `node --test tests/state.test.mjs`.

## Where changes belong

| Path | Responsibility |
| --- | --- |
| `plugins/code-agent-crew/scripts/` | Shared policy, state, review, verification and hook handlers |
| `plugins/code-agent-crew/skills/` | Claude Code commands and shared instructions |
| `plugins/code-agent-crew/agents/` | Delegation and reviewer roles |
| `adapters/opencode/` | Generated project installation and host events |
| `tests/` | Synthetic fixtures, regression and integration tests |

Edit the sources here instead of modifying generated files under a target project's `.opencode/`. For real host testing use a disposable checkout, a committed baseline and a provider approved for its contents. Try the steps in [the demo](docs/demo.md).

## Send a pull request

Keep each change focused. Add a failing regression case before changing behavior, then report the checks you ran and any gaps. Include a changelog entry for user-visible changes. Use English for public files and synthetic IDs for examples. Language-specific tests may include prompts in other languages.

Inspect `git diff --cached` before committing. Avoid local paths, company names, task exports, model transcripts and provider configuration. Contributions are distributed under the [MIT license](LICENSE).
