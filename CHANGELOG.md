# Changelog

## 0.15.0 · First public beta

### Upgrade note

Raw prompt and agent event history now defaults to **off** in both hosts, even when an older history directory exists. Existing files stay in place. To keep recording, [enable prompt history](docs/privacy.md) separately for each host and verify the result with doctor. Task cards and review evidence still work with raw history disabled.

### Added

- Independent `promptHistory` and `prompt_history` settings in OpenCode and Claude Code respectively. Setup reports the setting. Doctor reports opt-in and readiness.
- Local ignore rules for the CAC state directory, including the project map. Already tracked files require separate review.
- MIT license, GitHub marketplace instructions, offline demo, contributor and security guides, bug and feature templates, and cross-platform CI.
- Regression checks for upgrades, ordinary prompts, agent events, malformed settings, task continuity and local Git visibility.

## 0.14.0 · Review control

- Added four review modes, per-role attempt limits, focused follow-up reviews, conditional Go formatting reuse and task statistics.
- Tracked OpenCode 2 patch operations and gateway interruptions. Added single-task recovery and CI scope checks.

## 0.13.0 · OpenCode 2

- Added a native OpenCode 2 adapter, background agent event tracking and optional role-specific model settings.

## 0.12.0 · Code Agent Crew

- Added an OpenCode adapter alongside Claude Code. Preserved the shared `.cac` project state and added snapshot-based recovery.

See the [reference](docs/guide.md) for earlier development milestones and migration instructions.
