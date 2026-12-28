# Runtime checks

Before starting a service or sending a mutating request, inspect its entry point, dependency locks, deployment image, resource limits, startup jobs, external clients and request handlers. Check for writes, migrations, queue consumption, telemetry, downloads and paid services. A localhost address can still use shared databases. Keep credentials out of commands, reports and the card.

Prefer disposable stores, mocks or read-only credentials. Avoid inherited shared credentials. Use a verified non-writing readiness path. Reassess before a POST even if starting the process was read-only. If the target is unknown, stop that operation and identify what is missing. For shared writes obtain explicit confirmation covering scope and cleanup first. Never infer permission from auto mode.

For requested diagnostic suggestions, use plain placeholders such as NAMESPACE, POD and CONTAINER. Suggest previous container logs and pod events without contacting a cluster. Report observed HTTP status separately from test suite results. Give requested diagnostics to the reviewers as evidence even when the operational block is empty.

Send a JSON object on literal stdin to `node "${CLAUDE_PLUGIN_ROOT}/scripts/run-control.mjs" preflight` after inspection and again after a source edit or environment change.

| Field | Value |
| --- | --- |
| local, target | Actual and deployed runtime family and version at the same precision, or unknown |
| dependencies, limits | Each is match, different or unknown |
| effects | isolated, read-only, shared or unknown |

Only comparisons and the effects label persist. Keep unmatched versions visible in the result. Verify the actual pinned image if available. Distinguish local readiness, endpoint response, downstream writes and deployment success. Require direct evidence for each. Check exit reasons and previous container logs before attributing a restart to a probe or timeout.

For isolated or read-only smoke tests run `node "${CLAUDE_PLUGIN_ROOT}/scripts/local-process.mjs" run PROGRAM ARG...` as a background tool task. Use a foreground executable without daemonization, pipes or shell syntax. Record the returned PID. Check readiness separately. Stop with `node "${CLAUDE_PLUGIN_ROOT}/scripts/local-process.mjs" stop PID` from the same session and confirm exit. For other processes use only their own Claude task handle. Never select processes by matching names or force-kill a list.

For deployments compare the actual chart release, values schema, dependency versions, image and environment with the reference service. Validate with the target chart and effective values via Helm lint or template. Inspect rendered service ports, ingress, TLS, probes and rollback. If the chart is unavailable mark schema verification missing. Plain YAML parsing cannot substitute for it. Never deploy merely to verify a diagnosis.
