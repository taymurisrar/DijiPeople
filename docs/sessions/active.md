# Active Sessions

> **Generated file — do not edit by hand.** Rebuild with `node scripts/rebuild-sessions.mjs`.

What is running **now**. The Architect reads this before planning, so that
two sessions do not plan work over the same ground.

This file is durable state committed to Git. The *live* view — heartbeats,
leases actually held this minute, the develop merge queue — comes from
`node scripts/session.mjs list`, which reads the shared Git directory and
therefore sees sibling worktrees without anybody having pushed.

| Session | Task | Title | Status | Branch | Target | Leases | Heartbeat |
|---|---|---|---|---|---|---|---|
| [SESSION-0139](../../docs/sessions/SESSION-0139-dp-master-continuation-wp-15-s2-wp-38-s3-wp-18-s2-wp-37-secu.md) | — | DP-MASTER continuation: WP-15.S2, WP-38.S3, WP-18.S2, WP-37, security dispositions | ACTIVE | `agent/dp-master-continue` | `develop` | — | 2026-12-17T19:53:59.697Z |
| [SESSION-0138](../../docs/sessions/SESSION-0138-dp-master-wp-01-baseline-traceability-and-r1-foundation-slic.md) | — | DP-MASTER WP-01 baseline, traceability and R1 foundation slices | ACTIVE | `agent/dp-master-wp01-baseline` | `develop` | — | 2026-11-24T17:59:57.122Z |
| [SESSION-0137](../../docs/sessions/SESSION-0137-dependency-alert-remediation-111-dependabot-alerts-p0-exposu.md) | — | Dependency alert remediation: 111 Dependabot alerts, P0 exposure triage | ACTIVE | `agent/dependency-alert-remediation` | `develop` | — | 2026-11-21T14:45:15.125Z |
| [SESSION-0130](../../docs/sessions/SESSION-0130-starter-go-live-remediation-dp-qa-002-010-011-012-005-and-p2.md) | — | Starter go-live remediation: DP-QA-002/010/011/012/005 and P2/P3 | ACTIVE | `agent/starter-golive-remediation` | `develop` | — | 2026-10-30T19:14:29.947Z |
