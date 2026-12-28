![Code Agent Crew. Task orchestration for Claude Code and OpenCode.](docs/banner.svg)

# Code Agent Crew

**0.15.0 · Public beta** · [MIT](LICENSE) · [Demo](docs/demo.md) · [Reference](docs/guide.md) · [Changelog](CHANGELOG.md)

Give a coding task an ID, run it in Claude Code or OpenCode, then reopen it in either client. CAC keeps a local record of changes, checks, review findings and unfinished work in the same checkout.

For example, a request for integration tests and CI wiring can become two independent assignments. The coordinator checks the combined result before handing it back. Small changes can stay with one agent. The host and model decide which tools and background agents actually run.

## Try it without a model

Use Git and Node.js 22 or 24. From a terminal outside your work repository, run the following commands.

```sh
git clone https://github.com/TzhLyks/code-agent-crew.git
cd code-agent-crew
node scripts/demo.mjs
```

The [offline demo](docs/demo.md) installs the OpenCode adapter into a temporary project, generates a plan and reads back the saved task. It removes the temporary project on exit. No provider credentials or package installation are required.

## Install

Choose one client. For a first run, use a trusted Git checkout with a committed baseline. The plugin runs local code with your permissions. Keep your current provider and choose a model that supports tools.

### OpenCode 2

From the root of **your target project**, clone CAC into a sibling directory and preview the installation.

```sh
git clone https://github.com/TzhLyks/code-agent-crew.git ../code-agent-crew
node ../code-agent-crew/adapters/opencode/install.mjs . --check
node ../code-agent-crew/adapters/opencode/install.mjs .
opencode
```

If you already cloned CAC for the demo, skip the clone and use the actual path to `install.mjs`. The installer writes to `.opencode/` and preserves provider settings. Add `--host=2` if the desktop app has no CLI on PATH. Restart existing sessions.

```text
/cac-doctor
/cac-run --task API-42 Add a regression test for an empty result in the search handler
/cac-status --task API-42
/cac-stats --task API-42
```

To update, pull the new version in the CAC checkout. In the target project repeat both installer commands with `--force-update`. Review any local modifications the installer reports.

### Claude Code

In Claude Code, add the marketplace and install the plugin.

```text
/plugin marketplace add TzhLyks/code-agent-crew
/plugin install code-agent-crew@code-agent-crew-plugins
```

Restart Claude Code in your project with hooks enabled. Run each command separately.

```text
/code-agent-crew:doctor
/code-agent-crew:run --task API-42 Add a regression test for an empty result in the search handler
/code-agent-crew:status --task API-42
```

For a local checkout, use `claude --plugin-dir /path/to/code-agent-crew/plugins/code-agent-crew`. Avoid loading a second copy.

## Pick up unfinished work

Finish or stop the previous session first. In the same checkout, run `/cac-run --task API-42 --resume` or `/code-agent-crew:run --task API-42 --resume`. Recovery checks the working tree against saved evidence. If it has changed, inspect status before continuing.

| Goal | OpenCode | Claude Code |
| --- | --- | --- |
| Map a project | `/cac-setup` | `/code-agent-crew:setup` |
| Investigate without edits | `/cac-diagnose` | `/code-agent-crew:diagnose` |
| Review changes | `/cac-review` | `/code-agent-crew:review` |
| Check a change | `/cac-verify` | `/code-agent-crew:verify` |
| Inspect runs and reviews | `/cac-stats` | `/code-agent-crew:stats` |

See [all 12 commands](docs/guide.md#commands), [review modes](docs/guide.md#review-settings) and [per-role models](docs/guide.md#per-role-models-in-opencode-2).

## Data and settings

**Raw prompt history is off by default, including upgrades.** Optional setup creates a project map. Task cards, project facts, snapshots and metrics can contain private information. Review [what CAC stores](docs/privacy.md) before using it on work projects.

For a corporate gateway, merge these fields into the local `.opencode/cac.json` and restart OpenCode. In Claude Code use the corresponding plugin settings. The host controls provider access.

```json
{
  "profile": "balanced",
  "corporate": true,
  "reviewMode": "auto",
  "promptHistory": false
}
```

## Beta limits

The plugin depends on host hooks, model tool use and permissions. A provider may serialize assignments or omit events. Incomplete evidence can leave a task blocked. Use [doctor and the reference guide](docs/guide.md) to check the active configuration. Go backend projects have additional workflows for tests, modules and benchmarks.

[Contribute](CONTRIBUTING.md) · [Report a bug](https://github.com/TzhLyks/code-agent-crew/issues/new/choose) · [Report a vulnerability privately](SECURITY.md) · [Logo](plugins/code-agent-crew/.claude-plugin/icon.png)
