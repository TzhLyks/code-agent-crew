# Review, interruption and recovery

For `--task ID --resume` inspect the returned mode. Only a matched implementation may continue editing. Keep its frozen goals and outstanding issues. Reuse check results only when `resume.restoredChecks` is true and the environment still applies. Identify these as previous observations. Rerun the original checks after any change. For review mode follow the states below. A shared research budget carries over across explicit recovery. Never restore reviewer approval.

For `--resume-review` require the exact task ID. Bind with the normal start helper. Read only the selected card and current project. Preserve the original request and every acceptance criterion. Check the host registry once. Never launch a replacement while the previous owner might still be working. A progress question or a transport gap does not constitute a terminal verdict. Use the active credentials, permissions and model.

## Resume states

- **matched** — the checkout and the frozen goals match the prior run. Use its returned plan and the original goals on the card. Do not register replacement goals. Keep the binding and source unchanged. Use the existing test harness for required boundary cases. Do not start another experiment. Repeat the original [foreground checks](checks.md) on the current content with the same relative directory and argv. Resolve each ready step with its evidence. Obtain fresh independent verdicts from every required role. Never inherit a verdict or claim that a previous successful test ran again.
- **recheck** — there is a fresh diff but the old snapshot or goals are unavailable or different. This includes exports from older versions. Compare both snapshots when available. Register the original goals from the card, collect fresh independent reviews and report discrepancies. Log blocked for the original implementation because its continuity or baseline is unverified. Never manufacture a before-test by testing the current code twice.
- **unavailable** — follow the specific reason. If a different session still owns the task, reconcile that session first. Do not bind a different task or close a pending change as a diagnosis. When no review can run, state the exact gap.

Review mode permits reading, independent reviews, the fixed Git inspector, card helpers and the foreground check helper. Keep source files unchanged. An edit requires a new explicit implementation request. If an agent is killed mid-run, check the live registry and `report` once. A terminal agent without a verdict needs a new independent review. Report partial coverage when the host cannot supply one.

## Review inputs

At admission the plugin automatically captures the current HEAD, branch, staged, working and new file changes. The review agent gets the exact patch path in SubagentStart. On clients missing that hook the coordinator must first run `node "${CLAUDE_PLUGIN_ROOT}/scripts/run-control.mjs" packet` and pass the returned `reviewPacket` paths explicitly to both reviewers. For a live Git view call `mcp__plugin_code-agent-crew_crew-git__inspect` with `{"view":"status"}`. Other views are head, diff, staged and log. Optional page numbers start at 1. If MCP is unavailable use the patch with Read. Never give a reviewer the instruction to run shell commands or retrieve arbitrary Crew files. For a non-Git project provide the actual before/after material in the brief. Check `reviewPacket.coverage` before handoff. With partial coverage, request independent inspection of the visible scope. Keep both reviews for sensitive changes. Redacted or omitted content prevents full clearance. List the counts and reasons, save useful findings, log blocked and check a report without operational instructions. Never ask for raw secrets, remove unrelated changes or retry the same packet to clear the block. If capture itself fails, disclose the missing evidence.

After a blocker, record the sanitized concern, fix and specific test for closing it as `reviewNotes` in an in-progress log. Use one to five single-line strings of 8–240 characters. Example

```json
{"status":"in progress","done":"Fixed the history projection and checked both call sites","reviewNotes":["History exposed a target without progress. Verify hidden progress remains empty in both history paths and the card still has its target."]}
```

Report any `coverage.excludedExports` separately. For a task about an excluded archive, log the gap. On repeat review, the plugin supplies the current, original and previous patch paths, the sections that changed, notes and observed check labels. Start with changed sections and open issues. Respect the reduced lookup limit (at most 12 per delta reviewer). Do not retry a terminal verdict without changed evidence. Include the actual comparison, any unresolved requirements and the criteria for closing each issue in the brief. Keep identical business rules and manual steps for both roles. If a budget or repeated lookup warning occurs, request a concise handoff once. Do not poll, duplicate agents or infer failure from elapsed time.

## Completion

Use the original results order, verify all current requirements and follow the [card protocol](card.md). In a matched review include the design review and observed behavior in the final entry, with a current passing test and comparable baseline. A change outside the reviewed snapshot requires fresh review. Log blocked before checking a partial reply. A pending implementation must remain visible even after a later diagnosis.
