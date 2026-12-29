# Code Agent Crew reference

[Quick start](../README.md) · [Privacy](privacy.md) · [Demo](demo.md) · [Release notes](../CHANGELOG.md)

Code Agent Crew coordinates coding tasks across sessions in [OpenCode](#opencode-quick-start) and [Claude Code](#claude-code-quick-start). Start with `run` for a task. Use `setup` to create a project map. [Raw prompt recording](privacy.md) requires separate opt-in. Code Agent Crew chooses local or parallel work and keeps a local record of the changes, checks, and remaining work.

The plugin uses each project's build and test conventions. Go backends get extra coverage for workspaces, module boundaries, service entry points, and request handling.

## Moving to Code Agent Crew 0.15.0

The project keeps the initials CAC and the existing `.cac/` directory. For Claude Code the new plugin ID is `code-agent-crew` and the marketplace is `code-agent-crew-plugins`.

If you are migrating from Claude Agent Crew in Claude Code, follow these steps.

1. Finish active sessions and disable the previous `claude-agent-crew` plugin in the installation scope you used. Enabling both versions can duplicate hooks and race on shared state.
2. Load this build from its plugin directory or [install the new marketplace entry](#install-from-a-marketplace). Replace the old command prefix with `/code-agent-crew:` in your own shortcuts. Claude Code still provides the `CLAUDE_*` environment variables and reads `.claude-plugin/`.
3. Check `/code-agent-crew:doctor` and reapply your configuration under the new plugin ID if necessary. For a corporate gateway check Corporate gateway mode, Balanced and Auto.
4. Inspect your existing work with `/code-agent-crew:status --task API-123`. Keep the project directory, cards, memory, review snapshots and history in place. There is no need to edit historical prompts or run setup again just for this rename.

## OpenCode quick start

Install [OpenCode 2](https://opencode.ai/docs/) and use Node.js 18+ and Git on your PATH. Extract the release outside the target checkout. In a terminal at the **root of the target project**, replace the path below with the actual extracted folder.

```sh
node "/path/to/code-agent-crew-0.15.0/adapters/opencode/install.mjs" . --check
node "/path/to/code-agent-crew-0.15.0/adapters/opencode/install.mjs" .
opencode
```

The installer detects OpenCode 1 or 2 using `opencode --version`. Use `--host=2` if you run OpenCode Desktop without the CLI on your PATH. The first call is a dry run. The second installs 12 [commands](https://opencode.ai/docs/commands/), six subagents, a [local plugin](https://opencode.ai/docs/plugins/) and the shared runtime under `.opencode/`. Restart existing OpenCode sessions after installation. Trust only reviewed projects. The local plugin executes code from this checkout.

For a personal trial, keep the installation local. In a project with no tracked OpenCode configuration, you can add `/.opencode/` to your local Git exclude file before installation. If the team already shares configuration, exclude only the generated CAC paths locally. Inspect `git status --short` before the first run. Do not commit credentials. Unrelated installation or provider changes can affect review coverage.

Choose an approved [provider](https://opencode.ai/docs/providers/) with `/connect` and a tool-capable [model](https://opencode.ai/docs/models/) with `/models`. Skip connection if the provider is already configured. Keep credentials in OpenCode. A company gateway can use OpenCode's custom provider settings. Check that your provider is authorized to receive the project context. CAC leaves credentials with the host and does not change `opencode.json` or `opencode.jsonc`.

Try these commands one at a time.

```text
/cac-doctor
/cac-setup
/cac-run --task API-123 --swarm Add integration tests for the news API and wire them into the existing CI pipeline
/cac-status --task API-123
/cac-stats --task API-123
```

Check that doctor reports the OpenCode adapter, Node and Git. If the active marker is missing, stop and check project trust and local plugin loading. Setup is optional. It creates a project map and prepares storage. Prompt history stays off unless enabled. Avoid putting sensitive data in prompts. Skip setup to try a named task without enabling history in a fresh project.

For a corporate gateway, optionally create `.opencode/cac.json` and restart OpenCode.

```json
{"profile":"balanced","corporate":true,"execution":"auto","reviewMode":"auto","gatewayRetries":1,"memory":true,"researchLimit":0}
```

OpenCode defaults to Balanced, Auto, memory enabled and corporate mode off. Set `researchLimit` to zero for an adaptive limit or 20–1000 for a fixed total. Profiles govern orchestration. Model selection remains with the host. Balanced permits two concurrent roles. A model or gateway that issues sequential tools may still serialize work. For updates run the new installer with `--force-update --check`, then `--force-update`. Modified files are preserved and halt the update.

### Per-role models in OpenCode 2

Set `models` in `.opencode/cac.json` and restart OpenCode. Use exact `provider/model` IDs from your connected providers. The coordinator and any unlisted roles inherit the host selection.

```json
{
  "profile": "balanced",
  "corporate": true,
  "models": {
    "scout": "my-gateway/fast-model",
    "test-engineer": "my-gateway/coding-model",
    "ci-engineer": "my-gateway/coding-model",
    "reviewer": "my-gateway/review-model",
    "safety-reviewer": "my-gateway/review-model"
  }
}
```

Replace the example IDs. The supported role keys are `scout`, `worker`, `test-engineer`, `ci-engineer`, `reviewer` and `safety-reviewer`. Each role's provider receives that role's task brief and context. OpenCode 1 uses the session model.

### Host compatibility

Claude Code uses the marketplace, skills, hooks and MCP definitions under [plugins/code-agent-crew](../plugins/code-agent-crew). The [OpenCode adapter](../adapters/opencode) translates commands, tool calls, child sessions and lifecycle events to the same Node.js runtime. The installer copies that runtime into the project. Both clients use the same cards, project memory, Git evidence and local history. Finish or stop the previous session before changing clients. Use the same checkout.

OpenCode 2 uses the server plugin API and its native `subagent` and `shell` tools. Subagents run in the background and their reports arrive as separate host events. CAC tracks them by session before recording the report. The coordinator must check and log the handoff. OpenCode can still display an intermediate reply while agents work. A forced process kill can leave a task active. Reconcile ownership before resuming. OpenCode 1.19.6 uses its separate legacy adapter.

## Changes in 0.14.0

### Review settings

Set `reviewMode` in `.opencode/cac.json` or use the Claude Code plugin option `review_mode`. The scheduling profile and the review mode are independent. A Balanced scheduling profile still uses Auto review by default.

| Mode | Eligible low-risk changes | Ordinary changes | Attempts per role per run |
| --- | --- | --- | --- |
| `auto` (default) | Coordinator can check a small documentation change | One reviewer | 2 |
| `minimal` | Coordinator can also check a small test change | One reviewer | 2 |
| `balanced` | One reviewer | One reviewer | 3 |
| `strict` | Both reviewers | Both reviewers | 4 |

Local review requires a complete snapshot of one eligible unstaged file with at most 20 changed lines. Resumed tasks, operational instructions, explicit reviews and unresolved findings require independent review. Sensitive changes, including detected concurrency and idempotency risks, require both roles in every mode. The coordinator can launch both together when scheduling allows. Each role can receive one extra attempt for a missing verdict. Exhaustion leaves the task blocked with open issue IDs.

After a fix, reviewers focus on the changed sections, affected interactions and unresolved findings. Outside Strict mode, a previous approval in the same run can survive formatting alone when the full change contains at most three unstaged Go files and `gofmt` yields the same source for the same paths, modes and HEAD. Repeat the checks. If equivalence cannot be established, collect fresh approval. Partial coverage always prevents completion.

### Run and recovery

- OpenCode 2 recognizes leading whitespace before commands and records native `patch` targets, including moves. Review coverage excludes intact untracked CAC installation files verified against the install manifest. Modified, tracked and unrelated visible paths remain eligible for review.
- `/cac-run --resume` or `/code-agent-crew:run --resume` selects a single eligible pending task. If selection is ambiguous, inspect status and use `--task API-123 --resume`. Restoration still requires matching evidence. Reconcile active agents first.
- A combined request can propose independent implementation and test steps with a joint verification step. A CI-only migration task guards against edits to SQL files. Ask for a schema change explicitly when needed.
- `/cac-stats` and `/code-agent-crew:stats` show up to 15 recent runs. Add `--task API-123` for up to 50 runs on one card. Compare implementation, checks, review attempts and verdicts. Time gaps represent missing observations and can include idle or disconnected periods. Agent durations can overlap. The report includes observed gateway errors such as HTTP 502. Use `gatewayRetries` from 0 to 3 in OpenCode to limit replacement launches.
- Windows integration testing used OpenCode 2.6.7 and a local scripted OpenAI-compatible endpoint. Two native patches, background review, a blocked verdict, a fix, another test and approval exercised the installed adapter. This checks the client integration. Model quality and provider latency depend on the selected service.

## Changes in 0.13.0

- OpenCode 2 support with 11 commands, six subagents and optional model preferences per role.
- The installer selects the host adapter automatically. Run it with `--force-update --check` to inspect an upgrade from 0.12.0 and with `--force-update` to apply it. The migration retires only generated OpenCode 1 command files with their original contents. User edits and provider settings are preserved.
- OpenCode 2.6.7 was tested on Windows against a local OpenAI-compatible fixture. The fixture tests host behavior and model routing without credentials for an external service.

## Changes in 0.12.0

- Resume an interrupted task with `/cac-run --task API-123 --resume` or `/code-agent-crew:run --task API-123 --resume`. Only a complete matching Git snapshot with frozen goals can restore implementation. Eligible prior check results are identified separately. A changed checkout needs a fresh review. Use `--resume-review` for read-only recovery. Always collect new approvals.
- The coordinator can split integration tests and CI into two independent steps followed by joint verification. Test and CI specialists share the same file reservations, dependency checks and cumulative research limit. The model dispatches ready work through the host.
- Review notes receive issue IDs and require closure evidence. Repeat reviews focus on changed sections and unresolved issues. A terminal verdict blocks identical retries without new evidence. Coverage lists excluded untracked ZIP exports named `cac.zip`, `.cac.zip` and `repo-crew.zip` at the project root. Tracked archives stay in scope. Confirm any exclusions before relying on the result.
- Common Go switch labels and templated token references no longer hide otherwise visible code. Redacted or omitted content still blocks full approval. Source-linked memory recognizes more repository paths, Dockerfiles and Makefiles.

## Claude Code quick start

Use a Claude Code session with the project tools needed for your task. The Agent tool enables parallel work. Install Node.js 18 or later on your PATH for state migration, named cards, task summaries and history. Enable Claude Code hooks for run controls, metrics and prompt recording.

Download the repository. From the project you want to work on, launch Claude Code with the path to the plugin:

```sh
claude --plugin-dir "/path/to/code-agent-crew/plugins/code-agent-crew"
```

In the Claude Code session, run:

```text
/code-agent-crew:run --task API-123 Add a cancellation test for the order creation handler
```

Optional `/code-agent-crew:setup` writes the project map to `.cac/context.md`. Run it again after an architecture change to refresh the map. It preserves notes you write outside its marked section.

## Commands

In OpenCode replace `/code-agent-crew:` with `/cac-` throughout the command table. For example, `/code-agent-crew:verify` becomes `/cac-verify`.

| Command | Purpose |
| --- | --- |
| `/code-agent-crew:setup` | Map the project, initialize local state and refresh its context. |
| `/code-agent-crew:run --task API-123 Fix order cancellation` | Coordinate implementation, check the result and save a handoff. Omit the ID for an automatically named task. |
| `/code-agent-crew:diagnose --task INC-42 Why is the latest event missing?` | Trace evidence and suggest a conditional fix without editing source files. |
| `/code-agent-crew:debug` | Reproduce an error on an isolated fixture and identify evidence for the cause. |
| `/code-agent-crew:e2e` | Exercise an application scenario and check resulting state locally. |
| `/code-agent-crew:benchmark` | Measure a Go benchmark or HTTP endpoint and compare with a named baseline. |
| `/code-agent-crew:memory` | List, check, add or forget source-linked project facts. |
| `/code-agent-crew:review` | Inspect the current diff and new files for bugs without applying edits. Supply a base branch, range, paths or review focus to narrow the scope. |
| `/code-agent-crew:verify` | Run relevant build, test and lint checks. Supply a component or set of checks to limit the run. Skip auto-fixes and report skipped steps. |
| `/code-agent-crew:doctor` | Inspect configuration, local toolchains, Git readiness and observed hook availability. |
| `/code-agent-crew:stats` | Compare run times, checks and review history. Filter with `--task API-123`. |
| `/code-agent-crew:status` | List saved tasks and next steps. Use `/code-agent-crew:status --task API-123` to inspect one card without resuming it. |

A project map is optional. Only an explicit implementation request enables edits in the coordinated workflow. In swarm mode, read-only scouts trace implementation and plan tests according to the current schedule. Once discovery is complete, the coordinator assigns independent code and test changes to workers. It reviews the combined changes after writers finish. The task card records who worked on each phase, including any fallback to the coordinator. Each subagent uses additional model requests.

`review`, `verify`, `stats` and `status` leave task cards unchanged. The normal prompt history hook still applies. Verification can produce build artifacts. The status view reflects the last saved entry, which may predate changes in your working tree.

## Changes in 0.11.0

### Shorter discovery on corporate models

Explicit requests to configure or finish a change start implementation, including common English and Russian phrasing. Questions, incident data and general prohibitions stay read-only. For ambiguous intent the coordinator asks for clarification before exploring. A user can explicitly request an edit with `--implement`.

The coordinator registers goals, logs a verified finding with a project path and captures a usable regression baseline. When a step is ready and active assignments have returned, Crew advances to implementation without replenishing the research window. This is a workflow signal. It cannot guarantee a duration on any particular gateway. The [budget table](#configure-a-corporate-gateway) gives the limits for each role.

Use `run-control.mjs next` for a compact decision, or `report` for the evidence and agent registry. The log, check, owners and preflight actions accept a single quoted JSON object as well as literal stdin. Prefer stdin for sensitive text. Check the reply without agent-only markup. A statement that a migration was never executed can pass while unreviewed operating instructions still require review.

### Review mixed changes

A sensitive file no longer stops independent review of the other changes. The Git helper masks recognizable credential assignments and connection strings. For `.env.migrations` it keeps a small set of simple values and variable references. It omits private files such as `.env`, unsafe blocks, binary files and changes that exceed the limits. A partial packet contains coverage counts and reasons. Both required reviewers can report visible issues. Hidden changes prevent full approval, operational handoff and completion. Record a blocked handoff with the coverage gap. Never discard unrelated work to obtain a clean review.

Filtering is best effort and applies to Crew's own snapshots and searches. Other host tools, agent context, old snapshots and raw prompt history have their own exposure. Inspect local artifacts before sharing them.

### Local tools and continuity

- The local `crew-git` server adds `search` for gateways without Grep or Glob. Send a literal query of 2–120 characters and an optional one-based page number. It checks eligible project paths and lines, including non-ignored new Git files. Outside Git it uses a bounded directory walk. It skips private and linked sources and limits the scan to 4,000 files, 512 KiB per file, 32 MiB total and 120 matches. A limited search cannot establish absence.
- With project memory enabled, verified source findings can include `.gitlab-ci.yml`, workflow files and line ranges. After successful implementation, Crew can record verification notes for observed edits listed in the final card. It ranks current notes using request terms. Unnamed requests can suggest a recent unfinished implementation by overlapping term hashes. Suggestions neither open the old card nor grant permission to resume. Explicit IDs take priority.
- Calling `/code-agent-crew:benchmark` without an action or scenario asks for the missing selection before discovery. Choose `measure`, `baseline` or `compare` and specify a Go benchmark or an isolated HTTP request.
- `doctor` distinguishes an OMC directory, enabled plugin settings, configured hooks and observed tool attempts. It checks user, project and local settings without printing commands or credentials. Confirm which hooks actually ran in the host. Crew never disables other plugins.
- `status` reports the share of admitted tool calls used for research, phase durations, edit and check counts, tool failures, denial reasons and review gaps. Phase and agent elapsed times include waits. Concurrent activity can overlap.

## Changes in 0.10.1

### Recover an interrupted review

```text
/code-agent-crew:doctor
/code-agent-crew:status --task API-42
/code-agent-crew:run --task API-42 --resume-review
```

A question from a subagent stays an event. Only an authenticated reviewer handoff can grant a verdict. The coordinator can answer a question without losing the active run. A user interruption leaves a missing verdict visible. Check the host registry for live agents first. A repeated lookup or research limit triggers a request for partial findings. Reviewers receive a checkpoint every ten admitted lookups. Activity depends on tool events. There is no background timer, forced cancellation or automatic replacement of a silent agent.

Use an explicit task ID for recovery. A named request such as “finish the review” also selects this mode. A task with a narrow scope restriction such as “Fix the field, do not change anything else” can still authorize the specified change. A global prohibition keeps the task read-only.

| Recovery state | How the task continues |
| --- | --- |
| `matched` | Restore the frozen goal order, progress, required review roles and before-test fingerprints. Repeat checks, collect fresh verdicts and supply the original evidence before completion. |
| `recheck` | The branch, HEAD or patch differs, or older records lack a matching checkpoint. Review current changes and preserve the original implementation as blocked. |
| `unavailable` | Resolve the missing checkout, unknown card or another active session before continuing. |

The selected card can hold sanitized `reviewNotes` covering an earlier blocker, its fix and the closure test. Reviewers receive these observations along with available Git snapshots and observed check outcomes. A later diagnosis cannot close an unfinished implementation. Status also detects this inconsistency on older cards. For full details see [review recovery](../plugins/code-agent-crew/skills/run/recovery.md).

### Give each reviewer the changes

Crew prepares a Git snapshot at review admission. It includes the current branch, HEAD, working changes, separately staged differences and new unignored text files. On later attempts reviewers receive the original, prior and current snapshots and the patch sections that changed. On a gateway without SubagentStart, the coordinator uses the packet helper before delegation. A changed snapshot prevents stale completion. For best coverage launch Claude Code from the Git root with a committed HEAD. In a non-Git project supply before/after material manually. Oversized, sensitive or incomplete snapshots require local inspection. The automatic snapshot is limited to 2 MiB and 100 changed paths.

**Private data** — `.cac/reviews/` is Git-ignored and contains actual source patches. Include this directory only in exports intended to share that code. Secret detection is best effort. Inspect local state before sharing it. Snapshots remain on disk for recovery. The history setting is independent of review storage.

The plugin includes a local stdio MCP server with `inspect` and `search` tools. The inspector provides fixed status, head, diff, staged and log views without accepting shell commands, arbitrary paths or Git flags. Reviewers retain their read tools and receive no Bash permission. If the current host disables MCP, the prepared snapshot is still available. See [Claude Code plugin MCP servers](https://code.claude.com/docs/en/mcp#plugin-provided-mcp-servers).

### Check execution and configuration

The [foreground check helper](../plugins/code-agent-crew/skills/run/checks.md) takes an argument array and a project-relative directory, streams output, returns the real process exit code and records bounded results per revision. Use the same helper, arguments and directory for both observations. Record the safe recipe in the task card. Tests and build tools execute project code with your existing permissions. For scripts that require shell expansion, prefer one supported native foreground command. Never filter the baseline through a pipeline.

For an initial card entry only `goals` and `done` or `summary` are required. The log helper accepts a single quoted JSON argument or literal stdin. Review outcomes still require the assigned agents. Source-linked findings now accept line ranges and lists such as `handler.go:10-18` and `handler.go:10,17`.

Doctor separates configured hooks, observed hook activity, current task settings and tool availability. It reports the active model profile, execution schedule and corporate mode when visible, without reading provider credentials or launching agents. An absent host event is reported as unknown.

## Changes in 0.10.0

### Let Crew choose the team

`execution_mode` defaults to `auto`. Crew weighs the request, risk indicators and ready steps. A small task starts in Solo. Independent goals can open a swarm. When a plan has only one remaining ready step, the coordinator can finish locally. A sensitive or cross-component task may benefit from several readers even with one original goal. Look at `schedule.execution` after each milestone and the recorded agent list for actual work.

```text
/code-agent-crew:run --task API-42 --solo Fix owner access on the news endpoint
/code-agent-crew:run --task API-43 --swarm --profile balanced Add a read API and update the client
/code-agent-crew:diagnose --profile constrained Why did the event arrive twice?
```

Solo keeps investigation and implementation with the coordinator. Required independent reviews run one at a time. Sensitive changes require a separate safety review. A missing required verdict leaves the handoff blocked. Swarm permits delegation within the applicable limits. It does not guarantee the provider can launch an agent. Put flags before the task description. On v0.15.0 put it immediately before the description. See [updating CAC](../README.md#update-cac).

### Choose a profile for the model

Set `model_profile` in the [plugin configuration](https://code.claude.com/docs/en/plugins/manifest-reference#user-configuration) or supply `--profile` for one request. Hooks snapshot the settings at the start of each run. No automatic provider detection or model switching is involved.

| Profile | Concurrent agents at most | Brief and reporting style | Coordinator reminders |
| --- | ---: | --- | --- |
| `advanced` (default) | 4 | Full context, flexible reports | On context gaps and specific issues |
| `balanced` | 2 | Focused context, outcome, evidence and open questions | On phase changes |
| `constrained` | 1 | Short briefs, strict format, one verified step per log | On phase changes and every five admitted tool calls |
| `custom` | 1–4 | Focused, structured or strict | On phase changes and at the selected interval |

Custom uses `custom_parallel` (default 2), `custom_reminder` (1–50 calls, default 8) and `custom_strict` (default false). Corporate gateway mode is independent. It caps concurrency at two, extends quiet warnings and adjusts research budgets. The smallest applicable limit wins. Try Balanced for a model that handles focused instructions well and Constrained if steps or evidence frequently go missing. Constrained defaults to Solo in auto mode. Short response formats guide the model. Hooks enforce admission and step counts where the host supplies the required events.

### Check a change against the starting point

Before editing, run a representative foreground test. Repeat the exact command with the same tool and working directory after the final edit. Crew pairs observations from the current run. Filtered output, commands run in the background and silent exits cannot establish a passing pair. Missing repeats, new failures and the absence of a passing check prevent completion. For recurring failures, inspect the actual failure messages, record the existing problem and run a focused passing check. Repeated identifiers alone cannot establish a shared cause.

The coordinator revisits the first design and records its risk, an alternative, the decision and an observed behavior in the task card. Exercise the public API, service or integration boundary with a realistic fixture. Report the actual boundary reached and any missing evidence. A recorded observation is a statement by the coordinator. An instrumented probe separately verifies the HTTP status and response marker. Crew cannot attest to arbitrary shell output, isolation or the business meaning of a test. Unsupported check formats may require a different project test runner or a blocked handoff.

### Reproduce, exercise and measure

```text
/code-agent-crew:debug --task BUG-81 Reproduce the duplicate delivery with a local fixture
/code-agent-crew:e2e --task API-42 Verify owner and guest access using a disposable database
/code-agent-crew:benchmark --task PERF-7 baseline Go BenchmarkLookup
/code-agent-crew:run --task PERF-7 Optimize the lookup without changing results
/code-agent-crew:benchmark --task PERF-7 compare Go BenchmarkLookup
```

Use `diagnose` for read-only investigation. Debug, E2E and benchmark operate sequentially without project edits. They can run code. Inspect startup effects, isolate dependencies and verify cleanup. Crew offers a managed local process helper and an HTTP probe for `http://127.0.0.1:PORT` with GET or JSON POST. The probe checks an expected status and body substring and never follows redirects. Use an existing integration harness for authentication, complex assertions or other transports. See the [local experiment protocol](../plugins/code-agent-crew/skills/run/experiments.md).

Benchmark accepts `measure`, `baseline` and `compare`. A reference is immutable for one task ID. Reuse the same task, runtime, settings, data and exact benchmark command or HTTP assertion. Go needs at least three matching ns/op rows from a single foreground benchmark. HTTP uses one warm-up and five timed GETs. Comparisons return sample counts, medians, ranges, overlap and the signed change in duration. A negative value means less time. The numeric reference and comparison key live under `.cac/runs/`. Keep a safe reproduction recipe in the card. Use a new task for a new reference. See [benchmark details](../plugins/code-agent-crew/skills/benchmark/SKILL.md).

### Reuse local project facts

```text
/code-agent-crew:memory list
/code-agent-crew:memory check
/code-agent-crew:memory add conventions internal/store/read.go Lookups use the transaction context
/code-agent-crew:memory forget 0123456789ab
```

Setup initializes `.cac/memory/`. A task can initialize memory on first use. Source-linked findings and explicitly recorded lessons populate `architecture.md`, `decisions.md`, `problems.md`, `conventions.md` and `verification.md`. Successful Read events can contribute paths to `hot-paths.json`. At task start Crew returns up to eight current notes and six frequent paths. It checks the source fingerprint, skips missing or changed files and excludes entries over 30 days old. Use `check` to audit older entries and `forget` with the actual note ID to remove one. Re-adding the same verified fact refreshes its reference.

Set `project_memory` to false to disable automatic collection and recall for new tasks. Existing notes and explicit memory commands remain available. Prompt history is a separate opt-in after setup. Keep personal data, raw output, tokens and operational instructions out of notes. Ignore rules help keep generated data local. Inspect staged files before sharing a repository. Selected facts enter the configured model context.

## Scheduling and recovery since 0.9.0

### Run independent work together

```text
/code-agent-crew:run --task API-72 Add a display field to the profile and account handlers, then test both together
/code-agent-crew:status --task API-72
```

The first log registers the original outcomes as numbered steps. In this example the two handlers can change independently. The integration test needs both changes. The coordinator records `"after":{"3":[1,2]}` with the goals. A writer receives one ready step in a `Crew step: N` line. After inspecting the first two results the coordinator logs `"finished":[1,2]`. Step 3 then becomes ready. In auto mode, the coordinator can finish it in Solo. A returned agent alone cannot mark a goal done. A final log cannot skip prerequisites or close over a live writer.

The [card protocol](../plugins/code-agent-crew/skills/run/card.md) and [assignment rules](../plugins/code-agent-crew/skills/run/orchestration.md) document the helper inputs. Dependencies point to earlier goals, so cycles are invalid. Crew validates the graph provided by the coordinator. A model still has to recognize which changes depend on each other. A new session reads the saved goals, dependencies, finished steps and evidence on the card. Reconcile them against the live diff before registering a fresh plan. Prior approvals and reservations are scoped to their original run.

### Size the team

The schedule estimates complexity from the request length, cross-component or sensitive work, number of goals and risk signals on the diff. Simple requests start with local discovery. Additional independent questions can use a second or third. Actual launches depend on the coordinator, Claude Code permissions and the gateway. The limits count simultaneous work, including launches awaiting a runtime identity. A worker can handle several changes sequentially in one assignment.

| Schedule | Scout limit | Writer limit | Total simultaneous agents | Quiet warning |
| --- | ---: | ---: | ---: | ---: |
| Small (auto Solo) | 0 | 0 | 1 | 120 s |
| Standard | 2 | 2 | 3 | 120 s |
| Complex | 3 | 3 | 4 | 120 s |
| Corporate gateway mode | Up to 2 | Up to 2 | 2 | 300 s |

Writers are also limited by the number of ready steps. Diagnosis has zero writers. Core review requirements still apply. Sensitive changes need both independent reviews. Crew reserves capacity through observed hook events. It cannot start a model or interrupt it on its own. Prefer regular subagents when named teammate events omit identifiers. If dispatch events are missing, use sequential work and report the tracking gap.

### Configure a corporate gateway

Enable **Corporate gateway mode** in the plugin's [configuration options](https://code.claude.com/docs/en/plugins/manifest-reference#user-configuration) before starting a new task. The default is off. The profile limits concurrency, recommends shorter assignments, changes the research windows and waits longer before warning about a quiet agent. It keeps the configured provider, model, credentials and retry limit.

| Research actions per window | Coordinator | Scout | Worker | Reviewer | Safety reviewer |
| --- | ---: | ---: | ---: | ---: | ---: |
| Small or standard | 30 | 30 | 30 | 30 | 30 |
| Complex | 40 | 30 | 40 | 45 | 45 |
| Corporate, small | 14 | 8 | 12 | 16 | 20 |
| Corporate, standard | 24 | 14 | 20 | 26 | 32 |
| Corporate, complex | 36 | 20 | 30 | 40 | 48 |

A role setting of 5–200 takes priority. Zero inherits the general setting. A general value of 30 selects the adaptive table. A different general value from 5 to 200 fixes the inherited budget. To pin a specific role at 30, set its own field to 30. Inspect the effective budget on that agent after its first tool call.

### Coordinate files and findings

- The first admitted built-in edit reserves a canonical file path for its writer under the existing session lock. Competing writers and the coordinator cannot edit it until release. A failed first edit releases its reservation. A later failure preserves a successful writer's ownership. An observed subagent stop, matching idle event, synchronous return or failure releases the writer. A coordinator edit holds the file for that operation only.
- Use `run-control.mjs owners` with `{"files":["api/profile.go","api/account.go"]}` on literal stdin to check specific paths. This is a snapshot. Reservations cover this run only. Other sessions, external editors, hard links, shell scripts and unsupported tools can bypass them. Keep mutating shell commands with the coordinator after writers stop.
- The coordinator can publish a bounded `findings` list in an in-progress log. The latest snapshot stays on the card. New scouts and writers can receive it through [SubagentStart](https://code.claude.com/docs/en/hooks#subagentstart). Reviewers receive no automatic hints. Changes invalidate the snapshot. A missing or modified snapshot yields no hints. Never put secrets or customer data in a finding. Filters cannot guarantee redaction.
- The report shows pending assignments, current steps, agent activity, file counts, conflicts and context deliveries. Run metrics keep counters and temporary matching tokens. The task card holds the human-readable evidence.

### Recover after a quiet period

A quiet warning means other hooks kept arriving while one agent produced no events. Consecutive hooks more than 90 seconds apart count as an observation gap. That interval adds no quiet time. A transport error also breaks continuity. An agent remains `unobserved` until its next event. This is an event-driven check. During a complete outage Crew has no live observations. A gap can mean travel, a slow model, a long tool call or a disconnected gateway.

Inspect the host's current tasks and the saved plan before resuming. A warning never kills a worker, releases its files or starts a replacement. A live assignment can continue when events resume. If the host session ended, reopen the task with its ID and an explicit request to continue the change. Elapsed time still includes waits. No network probing or separate background service is involved.

## Changes in 0.8.2

### Investigate first

```text
/code-agent-crew:diagnose --task INC-42 The sender reports v2 but the database shows v1. Why?
/code-agent-crew:run --task INC-42 Fix stale event handling and add a regression test
```

The second command is a separate user decision. The first command uses file reads, search and optional Crew scouts. The only writes allowed by this workflow are Crew's own tracking records. Provide sanitized local logs. The report separates facts, hypotheses and unknowns, names the next distinguishing observation and suggests a conditional fix. A producer log and a final row alone cannot establish the order in which events were committed. A confirmed cause needs a decisive evidence line.

A plain `run` with an incident description, a clarification or just a task ID defaults to diagnosis. The intent check recognizes common English and Russian change requests. Use `/code-agent-crew:run --task INC-42 --implement DESCRIPTION` to explicitly request implementation in any language. An explicit request for read-only work takes precedence. If Claude Code omits the original skill prompt, Crew defaults to diagnosis. Confirm the reported mode before relying on it.

### Finish against the original request

The first in-progress log registers the original goals. Each numbered or bulleted request item sets a lower bound on coverage. The goal list is fixed for this run. A complete entry needs one distinct result per goal, no remaining work and a successful check of the final reply. Implementation also requires an observed change and the applicable reviews. If a requested consumer still has the original bug, log blocked and ask before narrowing scope. A later edit invalidates the handoff. The [card protocol](../plugins/code-agent-crew/skills/run/card.md) includes JSON examples. These structural checks cannot establish semantic correctness.

Run `node plugins/code-agent-crew/scripts/run-control.mjs --help` from this checkout for syntax. Help and action-specific help work outside Claude Code. The check action accepts literal text or a JSON object with a text field. It flags repeated paragraphs, short unexpected script switches and unsupported claims such as a successful vet or migration check with an ambiguous exit.

### Teammates and timing

Crew matches a named agent to the launch tool ID and runtime agent ID. The same session can deliver a terminal verdict through the assigned reviewer's successful `SendMessage` to `team-lead`. An idle event may link a runtime ID to the original name and team. A pasted message, a role-looking name, idle status or an uncorroborated approval field cannot grant clearance. Missing identity information can require a fresh review or a blocked handoff. Prefer regular Crew subagents when the gateway omits [agent identifiers in hooks](https://code.claude.com/docs/en/hooks).

Crew blocks direct invocations of private state helpers and common attempts to change run files during a task. These checks run under the same operating system account as the tools. They cannot protect against arbitrary code with filesystem access. Use normal repository and host permissions.

An exact checked reply and a terminal card entry allow the final Stop to close a run even when a gateway keeps a stale background registry. If Stop never arrives, a superseding prompt or session end uses the last checked handoff timestamp and labels the result `draft-checked`. Only an observed final answer can receive `passed`. Elapsed time includes earlier waits and disconnections.

| Configuration or behavior | Effect |
| --- | --- |
| Research budget for coordinator, scout, reviewer, safety-reviewer or worker | Set 5–200 actions per role. Zero inherits the general budget. Other worker types share the worker setting and keep independent counts. |
| Polling | Empty sleeps followed by a filler message are blocked. A filter containing a Python comprehension can read a single report. |
| Go code generation | The canonical sqlc Go module with the generate subcommand skips server startup preflight. It invalidates previous review. A chained service start still needs preflight. |

## Changes in 0.8.1

### Sessions and reviews

`run` initializes the private task and run directories on a fresh project. Recording requires setup and explicit opt-in. The coordinator calls `run-control.mjs start NAME` to create or bind a card before reading or writing it. The helper uses [Claude Code's current session](https://code.claude.com/docs/en/env-vars) from `CLAUDE_CODE_SESSION_ID`. Older clients can supply the expanded session ID after the action. Helpers never guess the active session by file age. A task name cannot redirect a call into another session.

A reviewer can finish without providing a usable verdict. The report separates running, unstarted, missing, blocked and approved roles. Completion notifications alone never grant approval. A missing verdict calls for one fresh review or a blocked handoff. Crew stops common sleep-and-poll loops and repeated unchanged reports during review. Both reviewers receive one task-specific rule and the same steps. The old sample rule and common placeholders are rejected.

### Local safety and verification

| Operation | Crew behavior during a run |
| --- | --- |
| Read-only diagnostics, ordinary local checks | Common log, status, build and test suggestions can be included without a manual review block. Existing review requirements for actual changes still apply. |
| Source changes | Independent reviewer checks the diff and business rules. |
| Infrastructure, stored data, money, permissions | Both reviewer roles check the affected contract and operational instructions. |
| Destructive Git or file commands | Recognized operations request confirmation through Claude Code. Keep uncommitted work and prefer a targeted edit. |
| App startup and mutating requests | Inspect runtime, dependencies, limits and external side effects first. Unknown effects block recognized launches. Shared effects require confirmation. A read-only declaration cannot authorize POST requests. |
| Process cleanup | Stop only the background task or a managed child. Crew rejects common mass termination patterns. |

The [runtime checklist](../plugins/code-agent-crew/skills/run/runtime.md) describes the preflight input, chart checks and process helper. A preflight records the coordinator's comparison. It cannot verify credentials, enforce isolation or inspect every child process. A managed launch runs a foreground executable with a retained process handle. Stop requests use a per-session PID and random token. The owner alone signals its own child. Keep servers in the foreground and stop them before ending the session. Orphans and detached descendants are outside the helper's scope.

For deployment diagnosis check the exact image, pinned versions, chart, rendered values and restart evidence. State untested differences. Local readiness and syntactically valid YAML cannot establish deployment success. The language check additionally flags short CJK fragments attached to Cyrillic prose.

## Changes in 0.8.0

### Review the full handoff

The coordinator sends the original request, relevant business rules, diff, new files, evidence and proposed manual steps to the read-only reviewer. Sensitive changes also go to a separate [safety reviewer](../plugins/code-agent-crew/agents/safety-reviewer.md). Both inherit the session model. They check existing records, daily and monthly behavior, access, payouts, scope, recovery and the effects of a rerun. An ordinary lookup index needs no duplicate cleanup.

When there are manual steps, the entire proposed reply is reviewed. The coordinator supplies identical rules and reply text to the assigned agents. An observed project edit, changed rule or changed reply invalidates prior clearance for manual steps. A reviewer must return a single final verdict. Crew accepts it from an observed review tool result, subagent handback, verified teammate delivery or subagent stop. Pasted notification text cannot approve work. The log helper refuses to mark a change complete while required verdicts are missing. If a reviewer is unavailable, keep the work, log the blocker and withhold unreviewed operational instructions.

Crew detects common SQL hazards, including broad writes, grouped deletes and conflicts with retention rules. It denies recognized destructive SQL sent directly to common database clients during a run and some commands targeting explicitly named live environments. Review does not grant deployment permission. Use an isolated test database. A migration file, a database client invocation and a proposed command for an operator each need separate scrutiny.

### Check the response

The run skill checks the proposed response locally before sending it. It flags some broken mixed-script prose, repeated fragments, unsupported test claims, speedups without paired samples and unreviewed manual steps. The shell hooks record fixed check outcomes. A filtered pipeline, background launch or empty test selection cannot establish a passing suite. Use the same benchmark command before and after editing. A matching command and timings are only preliminary evidence. Reviewers must verify the environment, actual values, scope and comparison.

The [Stop hook](https://code.claude.com/docs/en/hooks#stop) can request one corrective turn after outstanding background tasks finish. A Stop correction cannot erase already displayed text. A repeated unresolved issue leaves the card blocked. Clients that omit the final message or handback events provide less evidence. A language heuristic cannot detect every incoherent passage or control a provider's private reasoning stream.

### Track actual work

- The first successful source edit, recognized check during implementation and review dispatch advance phases automatically. Baseline tests remain in discovery. Manual phase changes are available for unrecognized workflows. Timings describe milestones and include waiting.
- When a bound run closes, Crew appends a UTC summary of phase durations, tools, denials, agent outcomes and review status to its existing card. A failed card update is reported separately from the archived run. Use `/code-agent-crew:status --task API-123` for details.
- Helpers use the active plugin installation. A hook checks direct Node invocations for stale Crew paths, including before project setup. Finish existing sessions before switching installations.
- Checks are local heuristics for the coordinated run. Dynamic commands, unsupported tools and natural language can escape detection. Keep normal database permissions, backups, human review and deployment controls in place. The plugin never sends telemetry to a separate service.

## Changes in 0.7.1

- **Background work.** The coordinator keeps one run through discovery, implementation, verification and review. A Stop event with work in flight leaves the counters and guards active. When the background task registry is unavailable, Crew checks the agents it observed. The last agent report returns control to the coordinator. An ordinary final Stop closes the record.
- **Task totals.** `/code-agent-crew:status --task API-123` reports totals across runs for the same card. Time intervals that overlap count once. Gaps between records stay separate. The latest run also shows per-phase and per-agent timing. Earlier 0.7.0 records remain readable. Their missing events cannot be recovered from metrics.
- **Gateway failures.** Set **Gateway retries** in `/config` from 0 to 3. The default is one replacement launch per role and phase after a recognized temporary error. Zero directs the coordinator to local fallback. Only the coordinator can request a replacement. Crew records observed error codes, tool retries and manual resumes separately. A resumed reviewer keeps its assignment. The limit applies to Crew agent launches, outside any retries performed by the model provider or Claude Code itself.
- **Agent briefs.** Crew rejects missing, blank and placeholder prompts before launch. The coordinator supplies the assignment, scope and expected result. A description alone is insufficient.
- **Task log.** The coordinator sends structured progress entries to the Node helper. It appends UTC timestamps from the local system clock and keeps the original card header. Existing timestamps are left as written.

## Run controls in 0.7

Start a task with `/code-agent-crew:run --task API-123 ...`. Use `/code-agent-crew:status --task API-123` for the latest observed phase, wall time, checkpoint and per-agent counters. Use `status` without an ID for the compact list. Older cards work without metrics.

| Control | Default behavior |
| --- | --- |
| Repeat detection | Block the third equivalent lookup within the last 12 admitted research actions by one agent. |
| Research budget | Warn at 80% and deny further exploration at the effective role limit. Edits, checks and task handoff remain available. |
| Context isolation | Limit explicit Crew paths to the selected card and project map. Skip diagnostic exports, other cards, prompt archives and Claude session logs. |
| Checkpoints | Save the phase, counters and pending roles before compaction. Restore a brief reminder afterwards. |
| Independent review | Give the reviewer original requirements and evidence. Flag unapproved changes to access, stored data, reporting dates or payouts. |
| Metrics | Record elapsed time, tool calls, research, edit calls, distinct edited paths, check calls, failures, denials and extensions by agent. |

Set **Research budget** in the plugin configuration to an integer from 5 to 200. The coordinator and each agent have independent windows. A successful project edit through an edit tool or advancement to a new phase resets the window. Card edits, failed edits and compaction preserve it. The coordinator may document a missing fact and request one five-action extension per phase. Workers at the limit return partial findings.

### Scope and limitations

- The [Claude Code hooks](https://code.claude.com/docs/en/hooks) run local Node.js processes. A typed Crew run starts tracking automatically. The [session ID placeholder](https://code.claude.com/docs/en/skills) is available as a fallback. A final stop, top-level API failure, session end or superseding user prompt retires the active record. Waiting alone does not end a run. A runtime stop does not mark the task complete.
- The task card holds the decisions and next step. After an interruption, resume with the same ID. Compare the card against the current diff before acting.
- Detection covers built-in tools, explicit paths and common shell commands. Broad searches, dynamic paths, arbitrary scripts and shell writes can evade classification. Keep sensitive exports outside the repository. This guard is a workflow aid. Review instructions and a filter for a few leading phrases cannot guarantee an unbiased verdict.
- Only observed tool events count. Checks can fail and edits can be reverted. Agent durations can overlap. Time includes waiting. The plugin does not measure token cost or prove that a change is useful. Check the card and diff for verified results.
- Git-ignored `.cac/runs/*.json` records include task IDs, timestamps, counters, roles, risk categories, evidence labels and review outcomes. Active records also use temporary hashes for repeat detection, measurement pairing and handoff comparison. Raw tool inputs and outputs stay out of these records. If enabled, the separate prompt history below records requests verbatim.
- Missing hooks, an unexpanded session ID, unavailable Node.js or a local storage error can disable enforcement. Check `/hooks` and look for observed calls in `status`. The coordinator can still follow the workflow manually.

## Working language

Find **Match question language** in `/config` or open `/plugin` → Installed → Code Agent Crew → Configure options.

| Match question language | Progress updates and agent reports | Questions and final answers |
| --- | --- | --- |
| Off (default) | English | Language of your question |
| On | Language of your question | Language of your question |

The coordinator uses your own words to identify the question language, ignoring code and pasted logs. A task ID alone resumes the language of the original request. Explicit language requests take priority. Commands and raw output retain their original text.

This option replaces the free-text **Response language** preference from 0.5.3. It guides visible messages and handoffs. The model provider controls any separate reasoning stream.

## Running alongside other plugins

Use `/code-agent-crew:run` to start or resume work. Version 0.6 removes the former `autopilot` alias. Keep the same `--task` ID when switching to `run`.

Code Agent Crew supplies two read-only reviewers. Other enabled plugins may still run their own session hooks before a skill starts. To pause [Oh My Claude Code hooks](https://github.com/Yeachan-Heo/oh-my-claudecode/blob/main/docs/HOOKS.md) for a single macOS or Linux session with Crew already installed, start Claude Code from the target repository:

```sh
DISABLE_OMC=1 claude
```

For repeated use, disable unwanted plugins in the Installed tab of `/plugin` and start a new session. Check `/hooks` for separately configured hooks if files keep appearing. Existing state directories can persist across sessions.

## Corporate gateways and self-hosted deployments

Start Claude Code with your organization's usual launcher or configuration, then load the plugin in that session. Model requests follow Claude Code's configured route. The plugin's Node.js helpers only access local project files. The scouts and both reviewers inherit the session model. Claude Code selects the model for implementation workers.

The coordinator uses parallel agents when the schedule and available tools allow it. With a single agent slot it can process assignments sequentially. If delegation fails but the parent session still has the required tools, it completes the outstanding work there and records the execution mode in the task card. If a required check cannot run, the handoff identifies the missing check and its cause.

To check a deployment, run setup in a sample repository, then ask the coordinator to add and run one focused test with a named task card. Confirm that the actual diff, test result, and recorded agent activity agree. In a fresh session, reopen the card by ID. If prompt history is required, confirm a new file appears under the history directory after your next message. Managed policies can disable plugins, agents, shell commands, or hooks independently.

For internally hosted models, compatibility depends on the gateway's protocol and the model's ability to use Claude Code tools. Anthropic's supported gateway configuration covers Claude models. [Claude Code gateway documentation](https://code.claude.com/docs/en/llm-gateway) · [Subagent model selection](https://code.claude.com/docs/en/sub-agents#choose-a-model)

## Resume a task

With `--task API-123`, the coordinator keeps the task in `.cac/tasks/API-123.md`. You can also supply a number such as `007` or a filename such as `payment-timeouts.md`. Omit the flag to generate a name automatically.

Open the same project in a new session and enter:

```text
/code-agent-crew:run --task API-123
```

The card records what changed, which files were affected, what checks ran, and the next step. An ID alone reopens the card for inspection. To continue editing after an interruption, include the requested change again, for example `/code-agent-crew:run --task API-123 Fix the remaining cancellation test`. The coordinator checks the last entry against the working tree first. You can also identify a task by topic, or say `continue` when only one task is unfinished.

## Local request history

After setup and [explicit opt-in](privacy.md), the `UserPromptSubmit` hook saves prompts, including skill calls, in `.cac/history/`. Each JSON file contains the UTC timestamp, session ID, entry kind, and original text. The first setup command runs before the history directory exists. Concurrent sessions write separate files.

Some clients also send agent reports and background notifications through this hook. Recognized envelopes are stored in `history/events/` for diagnostics. The classification uses the text format, so pasting a complete envelope can also file it as an event. Older logs may contain both kinds of entries.

To look up a past decision, explicitly ask to search project history outside a coordinated run. Task cards and prompt files are ignored by Git by default. Prompts are stored verbatim and can contain private information. Git continues to track files that were already committed.

## Upgrading to 0.15.0

Prompt recording now defaults to off. Existing history remains available locally. Review the [history setting](privacy.md) separately in each host.

Finish active Crew sessions and disable older copies before upgrading. Existing 0.6 through 0.14.0 maps and cards need no conversion. Older metrics remain readable. The new filters apply only to newly generated snapshots. Resume may require fresh evidence if an older snapshot used a different layout. Task suggestions use request hashes from new runs only. From the extracted marketplace directory, start `claude --plugin-dir ./plugins/code-agent-crew` to test this version in isolation. When launched in a subdirectory with no local Crew state, the helpers can reuse an initialized Git root within the same checkout.

For earlier versions, run `/code-agent-crew:setup` once in each existing project. When `.cac/` is absent, setup renames the existing `.repo-crew/` directory to `.cac/`, preserving cards, history and notes. It also recognizes `.go-crew/` if no Repo Crew state is available. Creating a new card or initializing run controls can perform the same migration. Looking up a card or recording a prompt alone never moves files.

If several state directories exist, Crew leaves them separate. Card lookup checks `.cac/`, `.repo-crew/`, then `.go-crew/` and resumes the first match in place. New cards go to `.cac/tasks/`. The hook uses the first existing history directory in that order. Update any project-specific ignore rules or scripts that refer to the old paths.

## Local tests

Run `node --test tests/runs.test.mjs tests/state.test.mjs tests/handoff.test.mjs tests/stability.test.mjs tests/diagnosis.test.mjs tests/orchestration.test.mjs tests/release.test.mjs tests/review-resume.test.mjs tests/opencode.test.mjs` from the marketplace root. The tests require Git. The real Go test skips when Go is unavailable. They use temporary projects, synthetic hook events, a temporary loopback HTTP server and a short-lived local Node child process. They do not need a model or a database. Directory redirection tests require permission to create a local junction or symbolic link.

## Install from a marketplace

To install from your local checkout, run these commands in Claude Code:

```text
/plugin marketplace add /path/to/code-agent-crew
/plugin install code-agent-crew@code-agent-crew-plugins
```

You can use `TzhLyks/code-agent-crew` in place of the local path. The skill definitions are in [plugins/code-agent-crew/skills](../plugins/code-agent-crew/skills).

[Claude Code plugins](https://code.claude.com/docs/en/plugins) · [Subagents](https://code.claude.com/docs/en/sub-agents)
