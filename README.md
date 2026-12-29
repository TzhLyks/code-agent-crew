![Code Agent Crew. Task orchestration for Claude Code and OpenCode.](docs/banner.svg)

# Code Agent Crew

**0.15.0 · Public beta** · [MIT](LICENSE) · [Demo](docs/demo.md) · [Reference](docs/guide.md) · [Changelog](CHANGELOG.md)

Give a coding task an ID, run it in Claude Code or OpenCode, then reopen it in either client. CAC keeps a local record of changes, checks, review findings and unfinished work in the same checkout.

For example, a request for integration tests and CI wiring can become two independent assignments. The coordinator checks the combined result before handing it back. Small changes can stay with one agent. The host and model decide which tools and background agents actually run.

## Find your way around

[How CAC works inside each host, how to edit skills, and how to tune agent coordination](docs/internals.md)

CAC connects the coding client you already use to a shared task history in the project you are changing. For a first task, run `doctor` to check the installation, then `run --task API-42` followed by your request. Use `status` to find the next step and `stats` to understand how much work the agents and reviewers did. Add the client prefix shown in the [command reference](docs/guide.md#commands).

| Where | What you will find |
| --- | --- |
| CAC source checkout | The repository you clone to install, update or contribute to CAC. Start with the [offline demo](docs/demo.md). |
| Target project | The application or service where you launch the client and make the requested changes. |
| Target project's `.opencode/` | The installed OpenCode adapter and generated commands. Project settings such as `profile`, `reviewMode` and `promptHistory` go in `.opencode/cac.json`. |
| Target project's `.cac/` | State shared by both clients in this checkout. Read `context.md` for the project map and `tasks/<ID>.md` for changes, checks and remaining work. Raw history requires opt-in. See [data handling](docs/privacy.md). |

### Follow one task

1. **Map the project.** Optional `setup` records entry points and test commands. You can start a named task directly.
2. **Implement and check.** The coordinator interprets the request, records goals and captures a baseline. A scout can locate relevant code. A worker, test engineer or CI engineer can take a defined piece of work. The coordinator verifies their combined changes.
3. **Review and hand off.** An independent reviewer checks the diff when required. Sensitive work can also require a safety reviewer. Inspect `status --task API-42` for open issues and `stats --task API-42` for individual review attempts.
4. **Continue later.** Close the previous session and use `run --task API-42 --resume` in the same checkout. CAC checks the saved evidence against the working tree.

### Find the implementation

| In the CAC repository | Start here when you want to understand… |
| --- | --- |
| [Skills](plugins/code-agent-crew/skills) and [agents](plugins/code-agent-crew/agents) | The instructions for commands and specialist roles. |
| [Hook registrations](plugins/code-agent-crew/hooks/hooks.json) and [shared runtime](plugins/code-agent-crew/scripts) | How prompts and tool events start a run, update a card, enforce review and record verification. |
| [OpenCode adapter](adapters/opencode) | How the installer generates project files and translates OpenCode events for the shared runtime. |
| [Marketplace manifest](.claude-plugin/marketplace.json) and [plugin manifest](plugins/code-agent-crew/.claude-plugin/plugin.json) | How Claude Code discovers CAC and exposes its settings. |
| [Tests](tests) and [CI](.github/workflows/ci.yml) | Examples of expected behavior and the checks that run on each platform. |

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

For an existing installation, follow [Update CAC](#update-cac).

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

## Update CAC

**OpenCode** installs a copy in each target project. Close that project's OpenCode session. With the sibling clone layout above, run these commands from the target project.

```sh
git -C ../code-agent-crew pull --ff-only
node ../code-agent-crew/adapters/opencode/install.mjs . --force-update --check
node ../code-agent-crew/adapters/opencode/install.mjs . --force-update
opencode
```

Run the second installer command after reviewing the preview. If you use release ZIPs, extract the new ZIP outside the target repository and use its installer path for both commands. For Desktop without the CLI on PATH, add `--host=2`. Run `/cac-doctor` to verify the loaded version.

**Claude Code** marketplace installations can be updated from the terminal.

```sh
claude plugin marketplace update code-agent-crew-plugins
claude plugin update code-agent-crew@code-agent-crew-plugins
```

For a project-scoped installation, run the update in that project with `--scope project`. Restart the session and run `/code-agent-crew:doctor`. If you launch with `--plugin-dir`, update the source checkout or extract the new release, then restart with its plugin directory. See the [Claude Code plugin documentation](https://code.claude.com/docs/en/plugins/install).

## Request an implementation

Enter the full slash command in the OpenCode chat input. Supply the change you want after the flags.

```text
/cac-run --implement Add an empty-result test for search
/cac-run --task API-42 --swarm --implement Add an empty-result test for search
```

If v0.15.0 reports `Check command flags`, check the spelling of `--implement` (including the **n**) and place it after the other flags. Both examples above work with this order. The task description is required for implementation. In a terminal, quote the whole prompt as one argument, for example `opencode run "/cac-run --implement Add an empty-result test for search"`.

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
