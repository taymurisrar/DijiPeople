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

## Addendum 2026-12-18 — gate scoping and the `effect` expiry

### The gate no longer trusts a package name

`scripts/check-production-advisories.mjs` used to treat a disposition as covering
a package: once `tar` was accepted, any later advisory on `tar` was accepted
with it, unread. The accepted set is now
`scripts/production-advisory-scope.json`: per package, the exact advisory id,
the affected dependency and the affected version range (`id|dependency|range`),
plus, for packages flagged only through another package, the exact `via` edges.
The decision logic is `scripts/lib/advisory-policy.mjs`, tested by
`scripts/advisory-policy.test.mjs` (in `test:governance`).

Fails closed on: an unknown package; a **new advisory id** on a dispositioned
package; the **same id with a widened range** or on a **different dependency**;
a dispositioned package that starts depending on a **new flagged package**; an
expired disposition; a critical. Also fails on a stale accepted advisory or
`via` edge the audit no longer reports, so an acceptance cannot outlive its
advisory. Mutation check: dropping the range from the key fails 2 of 11 tests.

Adding an accepted advisory is a deliberate edit of the JSON plus the written
argument and the owner decision, never a side effect of a feed update.

### `effect` expires 2026-12-20 — not extended

GHSA-7589-6fvf-x4pw (`effect <=3.22.0`, ReDoS in `Schema.TemplateLiteral`) is
reached only through `prisma -> @prisma/config -> effect`, pinned exactly to
3.20.0.

Checked 2026-12-18 against the registry: every stable `@prisma/config` 7.x
release (7.0.0 – 7.10.1, the last published) still pins `effect` 3.20.0. The
only release line that could differ is `prisma@8.0.0-rc.45` (`latest` dist-tag),
a **major release candidate** for a data layer built on the 7.x driver-adapter
API — not a compatible upgrade and not adopted. No override can lift an exact
pin (reproduced in the 2026-11-20 review).

Nothing in `services/api/src` or the apps imports `effect`; the only caller is
the Prisma CLI reading our own `prisma.config.ts` at build and migrate time.

**Owner decision (2026-12-18, binding): conditionally extended to 2027-01-31.**
Restricted to the verified Prisma CLI path (`api -> prisma@7.10.0 -> @prisma/config -> effect@3.20.0`);
the gate now also pins the install path (`node_modules/effect`), so a second copy
of `effect` anywhere else fails closed. Reachability was revalidated 2026-12-18:
no `effect` import exists in `services/`, `apps/` or `packages/`. No
release-candidate migration and no forced override. Prisma 8 is evaluated
separately as its own work package (compatibility with the `@prisma/adapter-pg`
driver-adapter data layer, migrations, generated client); until then the expiry
stays 2027-01-31 and the gate goes red on it. Re-review triggers: a stable
`@prisma/config` release depending on `effect >=3.22.1`, any application
import of `effect`, or 2027-01-31.

