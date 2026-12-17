# Production advisory review — 2026-12-18

Source of truth: `npm audit --omit=dev` and `scripts/check-production-advisories.mjs`.
Continues [security-advisory-review-2026-12-13.md](security-advisory-review-2026-12-13.md).

## Why this review exists

CI's advisory gate went red with no code change: the feed published
GHSA-rfgr-cjwv-66j6 (node-semver ReDoS in range parsing, `>=7.0.0 <7.8.6`,
moderate, CVSS 6.2, `AV:L`), which flags `semver` and, through it,
`electron-updater`.

## Owner decision (binding, 2026-12-18, ITEM-0252)

A time-bound disposition for `semver` and `electron-updater`, expiring
**2027-01-31**, on these conditions: verify exploitability; scope to the exact
advisory and dependencies; do not weaken the global gate; no forced
incompatible override and no unnecessary lockfile churn; track upstream and
remove the exception once a compatible fix exists; validate the desktop updater
and CI on the exact integration SHA; **stop and escalate if material exposure
remains unmitigated.**

## Remediation tried first

- `npm update semver` (lockfile only) moved every hoistable copy to 7.8.6/5.7.3/6.3.2.
- `electron-updater/node_modules/semver` stays at 7.7.4: electron-updater (latest
  6.8.11) depends on `semver@~7.7.3`, so no compatible release exists.
- An npm `overrides` entry did not produce a valid tree (the nested edge resolved
  to the hoisted semver 6.3, which violates `~7.7.3`). It was reverted, not forced.
- Net lockfile change from this review: none.

## Reachability

The flaw needs an attacker-controlled **range** string reaching `new Range`,
`satisfies` or `validRange`.

| Consumer | Calls | Input | Verdict |
|---|---|---|---|
| `electron-updater` (shipped agent self-update) | `valid`, `gt`, `lte`, `prerelease`, `rcompare` (GitHubProvider.js) | version strings | no range parsing: not reachable |
| `jsonwebtoken` (api) | `satisfies` x3 | literal ranges vs `process.version` | constant input: not reachable |
| `node-gyp`, `@mapbox/node-pre-gyp` | `Range`, `satisfies` | tool constants / developer environment | build time only, not packaged |
| `sharp`, `prebuild-install` | constants from package metadata | n/a | not reachable |
| `services/api` own code | none (anchored regex in `package-artifact.ts`) | n/a | not affected |

**No reachable, unmitigated exposure was found**, so the escalation condition is not met.

## Re-review triggers

An electron-updater release depending on `semver >=7.8.6`; sharp, jsonwebtoken
or prebuild-install doing the same; any code path passing external data to
`Range`/`satisfies`; or 2027-01-31 (the gate goes red on expiry).
