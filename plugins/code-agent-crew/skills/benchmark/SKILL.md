---
name: benchmark
description: Collect repeatable local Go or HTTP timings, save a named reference or compare a change with the same fixture. Use when measuring performance or checking a claimed speedup.
argument-hint: "[--task ID] [--profile NAME] measure|baseline|compare scenario"
---

If the action or target is missing, **ask immediately before using any project tool**. Use AskUserQuestion when available or one short question in the user's language. Offer measure (one sample), baseline (save a reference) and compare (against the same task and fixture). Ask for a Go benchmark and package or an isolated HTTP endpoint and expected response. Preserve supplied choices. Do not scan the tree, bind a task, choose a workload or start services while waiting. After selection use the requested task ID or a fresh name. For compare require the reference task ID. The bare helper `run-control.mjs benchmark` only lists choices.

User request: $ARGUMENTS

Follow the [local experiment protocol](../run/experiments.md) in benchmark mode. Use `node "${CLAUDE_PLUGIN_ROOT}/scripts/run-control.mjs" benchmark NAME`. Measure the checked-out version only. Never switch revisions, discard changes or implement the optimization here.

For baseline, record the exact sanitized fixture string, safe command or synthetic request, project-relative working directory, build flags, source revision and dirty state in the selected card. For compare, read that entry before running anything. Verify each input independently. Never execute stored text blindly. If the reference inputs cannot be reconstructed, log blocked. The helper stores a comparison key and numbers only. For Go the PostToolUse hook captures the completed foreground command. If capture is missing, confirm hooks and rerun the single unfiltered benchmark. Never paste results as evidence.

1. Choose `measure` for a standalone sample, `baseline` for an immutable reference, or `compare` after a separate change using the same task ID. Use the requested action exactly. For a requested before/after without a baseline, explain the missing reference. Never present two measurements of the same code as a change.
2. Record source revision and dirty state, runtime, dependencies, dataset, build flags, limits, concurrency and relevant machine conditions. Require comparable preflight and validate correctness before timing. Use the same short `fixture` description of runtime, data and limits for both runs. Keep revision and action outside that string.
3. Pick one supported method. Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/experiment.mjs" ACTION` with literal JSON stdin, replacing ACTION with measure, baseline or compare.
   - **Go** — Run one real foreground benchmark such as `go test ./internal/store -run '^$' -bench '^BenchmarkLookup$' -count=5` without pipes. Require PASS and at least three ns/op rows with the same benchmark name. Immediately pass `{"kind":"go","fixture":"Go 1.24.2, synthetic 1k rows, 2 CPUs"}` to the helper. Use the same cwd and command for comparison.
   - **HTTP** — Start the isolated service as documented. Send `{"url":"http://127.0.0.1:8091/items/7","status":200,"contains":"fixture-seven","fixture":"Node 24, synthetic 1k rows, 2 CPUs"}` with the actual endpoint and fixture. This runs one warm-up and five serial timed GETs with assertions. Match the URL, port and assertions exactly. Probe timings include local connection overhead.
4. Report action, units, sample count, minimum, median, maximum, fixture and limitations. For compare include baseline median and signed percentage change in duration. Negative means less time. Treat small changes or overlapping ranges as inconclusive. Never extrapolate production throughput, claim statistical significance from these samples or reuse old measurements after failure. If inputs differ or the baseline is missing, log blocked and explain which input needs correction.
