# A task you can replay

Run `node scripts/demo.mjs` from the CAC checkout with Git and Node.js installed. The example uses a disposable Git repository with a committed baseline. It exercises the installer, shared planner, card writer and status reader. Synthetic host input replaces a real conversation.

```text
1  OpenCode 2 installation   12 commands, 6 roles, clean repeat install
2  DEMO-42   Add integration tests and wire them into CI
   1. Add the requested tests and isolated fixtures
   2. Wire the requested CI pipeline to the test command
   3. Verify the test command and the pipeline contract together (after 1 and 2)
3  Saved task   DEMO-42  /  in progress  /  raw history off
4  Next step    Run the baseline before editing
```

The first two steps can run independently. Joint verification depends on both. The demo stops at planning, so the status stays **in progress**. It checks that no prompt JSON was saved and no new CAC state is visible to Git. The temporary checkout is removed on exit.

## Try a real host

After [installation](../README.md#install), choose a disposable project with a test command and CI workflow. Use a provider approved for the checkout. The host may charge for model calls.

```text
/cac-doctor
/cac-run --task DEMO-42 --swarm Add one integration test for the health handler and wire it into CI. Keep deployment steps unchanged.
/cac-status --task DEMO-42
/cac-stats --task DEMO-42
```

Inspect the changed files, baseline, final check, review outcome and remaining work. If a test environment is missing, an honest blocked result should describe the gap. For an interrupted task, close the first session and inspect the same card in Claude Code with `/code-agent-crew:status --task DEMO-42`.

## What a second review looks like

The 0.15.0 Windows integration exercise used OpenCode 2.6.7, a scripted local provider and a tiny Node.js fixture. The host applied two real patches and ran tests three times. The scripted reviewer blocked revision 1, then approved the corrected sections in revision 2. Inspect the corresponding fields in `node .opencode/cac/scripts/stats.mjs --task DEMO-42` for your own run. The model and task determine the actual number of attempts.
