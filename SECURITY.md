# Security policy

The latest public beta is the supported release. Reproduce reports on a disposable checkout with synthetic inputs.

## Reporting privately

Use [Report a vulnerability](https://github.com/TzhLyks/code-agent-crew/security/advisories/new) when available. If private reporting is unavailable, ask for a private contact channel in a new issue without including any vulnerability details. Wait for a private channel before sharing reproduction steps.

Include the affected release, operating system, host, relevant settings, expected behavior, actual behavior and a minimal example. Omit secrets, provider URLs, real customer data, prompts, raw diffs and session exports. Do not upload a project or any of its hidden directories.

## Trust boundaries

- Install from a source you trust. Hooks and the OpenCode project plugin run local code with your user's permissions. Project test commands can execute other code. Inspect changes and run experiments in isolated environments.
- Keep host permissions enabled. Task limits, path checks, redaction and reviewer verdicts help coordinate work. They cannot isolate an untrusted checkout, plugin or agent running under the same OS account.
- Keep credentials in your host's provider configuration. Models selected for individual roles can receive different parts of the task. Use providers authorized for the repository.
- CAC stores task cards, review material, project facts and counters under `.cac/`. Raw prompt recording requires opt-in starting in 0.15.0. Previously saved data stays on disk. See [data handling](docs/privacy.md).
- If a credential was exposed, revoke or rotate it through its provider. Clean up affected local and shared copies according to your organization's policy.
