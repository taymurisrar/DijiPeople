# Production advisory review — 2026-12-13

Source of truth: `npm audit --omit=dev --package-lock-only` on `package-lock.json` and `scripts/check-production-advisories.mjs` (the `check:production-advisories` gate). Node 22.23.5 / npm 11.9.0. Predecessor: [security-advisory-review-2026-11-03.md](security-advisory-review-2026-11-03.md).

## Why this review exists

CI's advisory gate went red **with no code change**: the advisory feed moved. One critical (`cross-spawn`) was fixed in the lockfile (7.0.6 to 7.1.2, `npm update cross-spawn --package-lock-only`, 12 lock lines). Six advisories had no written disposition: `tar` (high), `unzipper` (high), `archiver`, `archiver-utils`, `zip-stream`, `rimraf` (moderate). `exceljs` also changed from moderate to **high** because it depends on `unzipper`.

## Owner decision (binding, 2026-12-13)

Remediation-first and risk-based. Compatible patched upgrades are tried first. An individual, time-bound disposition to **2027-01-31** is allowed only where non-exploitability or effective mitigation is evidenced **and** no compatible fix exists. No blanket exceptions. A reachable, unmitigated high or critical is a release blocker. The gate itself is unchanged: it still fails on any critical, any undocumented advisory, any expired disposition and any stale disposition.

## Result

| | Before | After |
|---|---|---|
| Gate exit code | 1 (6 undocumented + 1 critical) | **0** (`0 critical, 19 dispositioned (9 high, 10 moderate)`) |
| Dependency changes kept | | `cross-spawn` only (lockfile, done before this review). **No override added**; see section 3 |
| Reachable and unmitigated high/critical | | **None found** |

## 1. Per-package record

Versions are the installed ones. Paths from `npm ls --all` and `npm audit --json` `nodes`.

| Package | Severity | Advisory ids | Affected / patched | Production path | Installed |
|---|---|---|---|---|---|
| `tar` | high | 23 GHSA ids, all on node-tar: GHSA-25mm-r35j-6hgm, -mhqm-9wj8-w7r4, -jmj2-9c5q-vw73, -hqgx-p3r3-2cfg, -gvrf-jx37-rjv5, -6wwr-g865-f46r, -4pf9-5fpx-xmr6, -3wwj-8j6r-q339, -98v3-7xjr-fg83, -wpwg-r92p-fjjh, -rgjp-p5j7-w36x, -qv2w-fc3h-pm27, -p96f-8xj2-g85p, -mpg7-vg3p-wc3m, -ffhw-4r4q-5cwv, -7c32-79xj-j3jp, -72fp-85cc-g945, -ph3c-p786-j4rp, -xm6h-2993-3ch9, -9hmx-4f52-v64x, -9239-v992-p74f, -5qxq-cgm8-6j7r, -343g-5v7x-x325 (each prefixed `GHSA-`; URLs `https://github.com/advisories/<id>`) | `<=8.0.1`; the last (GHSA-7c32) needs `>=8.0.2` | `apps/agent-desktop` > `active-win@8.2.1` > `@mapbox/node-pre-gyp@2.0.3` > `node_modules/@mapbox/node-pre-gyp/node_modules/tar`, and > `node-gyp@11.5.0` > `node_modules/node-gyp/node_modules/tar` (both optional) | 7.5.22 |
| `unzipper` | high | GHSA-2756-j7rr-9464 (CVE-2026-59972), Zip Slip, sibling-prefix bypass in `lib/extract.js` and `lib/Open/directory.js` | `<=0.12.4`; patched `0.12.5` | `services/api` > `exceljs@4.4.0` > `node_modules/exceljs/node_modules/unzipper` (exceljs pins `^0.10.11`) | 0.10.14 |
| `archiver` | moderate | none of its own; flagged via `archiver-utils`, `zip-stream` (glob) | `0.20.0 - 7.0.1`; `8.0.0` is itself still flagged | `exceljs` > `archiver@^5.0.0` | 5.3.2 |
| `archiver-utils` | moderate | none of its own; via `glob` | `>=0.2.0` (every release) | `archiver` / `zip-stream` | 2.1.0, 3.0.4 |
| `zip-stream` | moderate | none of its own; via `archiver-utils` | `0.8.0 - 6.0.1`; patched 7.x only via `archiver@8` | `archiver` | 4.1.1 |
| `rimraf` | moderate | none of its own; via `glob` | `2.3.0 - 3.0.2 \|\| 4.2.0 - 6.1.3` | `exceljs` > `unzipper@0.10.14` > `fstream` > `node_modules/fstream/node_modules/rimraf` | 2.7.1 |
| `exceljs` (re-argued) | now high | only through `unzipper`, `archiver`, `uuid` | | `services/api` | 4.4.0 |
| `glob`, `minimatch` (re-argued) | moderate | GHSA-3g3m-2fjr-6pw4, GHSA-c6wh-w8c3-cv3g (glob `<=14.0.5`); GHSA-g3hv-75wg-m249, GHSA-c859-jr93-m5j4 (minimatch `<=11.0.7`) | no patched release reachable | exceljs chain and the active-win chain | see 2026-11-03 |

## 2. Reachability, with evidence

### 2a. `unzipper`, `archiver`, `archiver-utils`, `zip-stream`, `rimraf` (all through ExcelJS in `services/api`)

**Verdict: not reachable.**

- The vulnerable code is the write-to-disk extractors. The advisory names `unzipper.Extract` (`lib/extract.js`) and `lib/Open/directory.js`. A search of `node_modules/exceljs/lib` for `unzipper`/`archiver` finds exactly two lines:
  - `lib/stream/xlsx/workbook-reader.js:5` `const unzip = require('unzipper')` and `:82` `unzip.Parse({forceStream: true})` — an in-memory entry stream; it writes nothing to disk.
  - `lib/stream/xlsx/workbook-writer.js:2` `const Archiver = require('archiver')` and `:50` `Archiver('zip', …)` — the writer builds a zip from workbook XML it generates.
  - Neither `Extract` nor `Open` is referenced anywhere in ExcelJS.
- Both files are reached only through the **streaming** `stream.xlsx.WorkbookReader` / `WorkbookWriter`. A search of `services/api/src`, `services/api/test` and `apps/*` finds no construction of either, no `stream.xlsx`, and no `unzipper`/`archiver` import (2026-12-13).
- Every ExcelJS use in the API is `ExcelJS.Workbook`:
  - `common/excel/excel-export.service.ts:97` `parseFirstWorksheet` — `workbook.xlsx.load(buffer)`.
  - `modules/data-management/import-analysis.service.ts:395` — `workbook.xlsx.load(file.buffer)`; reached from authenticated data-import uploads.
  - `exceljs/lib/xlsx/xlsx.js:279` — `load` parses the in-memory buffer with `JSZip.loadAsync(buffer)`. No `unzipper`, no filesystem write, no entry name is ever used as a path.
- So an authenticated (or anonymous) uploaded `.xlsx` is parsed by JSZip in memory. It cannot trigger the unzipper zip-slip write: the code that writes `extractPath = path.join(opts.path, entry.path)` is never invoked by this product.
- `rimraf` is invoked by `fstream`, which unzipper's disk extractors use for cleanup; it inherits the same unreachability and is never handed a request-derived pattern.
- Not verified, stated honestly: ExcelJS's `lib/exceljs.nodejs.js:6-7` requires both stream modules at import time, so `unzipper` and `archiver` are loaded (not called) in the API process.

**Code-level mitigation, if the owner wants defence in depth:** feasible and small. Add a source-invariant spec next to `common/excel/xlsx-write-only.invariant.spec.ts` that fails if any application file references `stream.xlsx`, `WorkbookReader`, `unzipper` or `Open.`/`Extract`. That turns "the streaming reader is never used" from an assertion into enforcement, which is the BUG-0052 lesson. A path-traversal pre-filter on entry names would only matter if the streaming reader were adopted. Not done here: outside the files this task may edit.

### 2b. `tar` (and the `node-gyp`/`cacache`/`make-fetch-happen` chain already dispositioned)

**Verdict: not reachable at runtime; build-time exposure over HTTPS from fixed hosts.**

- Chain: `apps/agent-desktop` `dependencies` has `active-win@^8.2.1`; `active-win` declares `@mapbox/node-pre-gyp` and `node-gyp` as optional dependencies, so they are in the production graph. `electron-builder`, `app-builder-lib` and `@electron/rebuild` (devDependencies) carry their own `tar` copies; those are dev-only and are omitted by `--omit=dev`.
- Packaging (`apps/agent-desktop/electron-builder.yml`): `!node_modules/node-gyp/**` removes node-gyp and its nested `tar`. `@mapbox/node-pre-gyp` and its nested `tar@7.5.22` are **packaged** (the file comment records that node-pre-gyp is needed at run time and tar is not excluded). I did not build or extract an installer in this review; "ships" is therefore derived from the manifest and the exclusion list, and is the conservative reading.
- Runtime: `active-win/lib/windows-binding.js:5` calls `binary.find(...)` only. I executed exactly that call in the repo tree and inspected `require.cache`: it returned the addon path and loaded **zero** modules matching `tar|node-gyp|unzipper|minizlib|chownr` (loaded: `lib/pre-binding.js`, `lib/util/versioning.js`, `napi.js`, `log.js`, `nopt`, `semver`, `abbrev`). `tar` is required only by `node-pre-gyp/lib/install.js:17`, `package.js:13` and `testpackage.js:14`, loaded lazily by `lib/node-pre-gyp.js:71` for CLI commands. Nothing in `apps/agent-desktop/src` imports `tar` or `node-gyp`.
- Build time: `npm install` of `active-win` runs `node-pre-gyp install --fallback-to-build`, which downloads the prebuilt addon from `https://github.com/sindresorhus/active-win/releases/download/v{version}` (`active-win/package.json` `binary.host`; fixed host, pinned version) and extracts it with `tar`. `node-gyp` extracts the Node headers tarball from nodejs.org and verifies the SHASUMS. The attacker model is a compromised upstream release host or a TLS-intercepting build network; no tenant or end-user input reaches `tar`. On a developer or CI machine the worst advisory (PAX newline injection to path overwrite, GHSA-mpg7-vg3p-wc3m) would apply to a hostile prebuilt tarball.
- Effective mitigations: HTTPS to fixed hosts, version-pinned URLs, lockfile-pinned integrity for every npm package, node-gyp excluded from the installer, and the shipped agent never extracting an archive.

## 3. What was attempted (remediation first)

Everything below was done in scratch directories (`package.json` + lock copies, and clean-room installs with `--ignore-scripts`); no repository dependency was changed. Reproductions: `docs/programs/dp-master/evidence/advisory-2026-12-13-compat.txt`.

| Attempt | Result |
|---|---|
| `npm update tar unzipper archiver zip-stream archiver-utils rimraf --package-lock-only` (scratch) | Moves `tar` 7.5.22 to 7.5.24 and de-duplicates nested copies (19 lock entries removed, 5 added). **Every 7.x is still affected** (advisory ranges are `<8.0.0`), so nothing is fixed. Discarded: churn without a fix. |
| `tar` 7.x newer than 7.5.24 | None exists. 8.0.2+ is the only patched line. |
| Override `tar` to `^8.0.2` (clean room: resolves, `npm ls` clean, `node-pre-gyp` and `node-gyp` get tar 8.1.8; tar 8 needs Node `>=22`, matches the repo) | **Incompatible.** In tar 8, `tar.extract({cwd})` with no `file` returns a **Promise**. `@mapbox/node-pre-gyp@2.0.3` (`lib/install.js:172-186`) pipes a read stream into it. A real `node-pre-gyp install` of a local addon tarball: tar 7.5.22 succeeds, tar 8.1.8 fails with `dest.on is not a function`. `node-gyp@11.5.0` (`lib/install.js:234`) pipes `tar.extract()` into `pipeline` the same way. node-gyp 13.2.0 uses tar 8 but needs Node `^22.22.2 \|\| ^24.15 \|\| >=26`, and node-pre-gyp has no stable release on tar 8 (latest stable 2.0.3; only `2.0.4-pre.0`). Not kept. |
| Override `unzipper` to `0.12.5` under exceljs (clean room) | Resolves and removes `fstream`/`rimraf`. `xlsx.load` (the only path used) is fine. ExcelJS's streaming `WorkbookReader` becomes **intermittently** broken: `Cannot read properties of undefined (reading 'sheets')` at `workbook-reader.js:303`, 6 failures in about 126 runs, versus 0 in 85 with 0.10.14. A nondeterministic failure in a documented library feature, on an override outside exceljs's declared `^0.10.11`. Not kept. |
| Newer exceljs | Latest is 4.4.0. `4.4.1-prerelease.0` declares `unzipper ^0.11.2`, still affected. npm's only offer is the `exceljs@3.4.0` downgrade (rejected under BUG-0052). |
| Override `archiver` to `^8.0.0` | `archiver@8.0.0` is ESM-only (`"type": "module"`) under CommonJS exceljs, and a clean-room `npm audit` with it still reports `archiver` moderate (via `readdir-glob`). It removes nothing. Not kept. |
| `rimraf` | `fstream` pins `^2`; patched releases are new majors. Disappears with `unzipper@0.12` (no `fstream`), which is not compatible (above). |
| `active-win@9.0.0` (no dependencies; removes `tar`, `node-gyp`, `node-pre-gyp`, `cacache`, `make-fetch-happen` from the production graph) | **The real fix for the tar and node-gyp chain.** It is a major with a source change in `apps/agent-desktop` (`src/main/activity-tracker.ts:151` and `src/main/dlp/electron-adapters.ts:21`: default import to named `activeWindow`, ESM-only package from a CommonJS build) and needs a Windows device check. Out of scope for a lockfile/gate change; **recommended as the follow-up** and the re-review trigger below. |

## 4. Decisions

All six are individual, time-bound dispositions in `scripts/check-production-advisories.mjs` (`DISPOSITIONED` and `EXPIRES`, `2027-01-31`). The gate fails after that date.

| Package | Decision | Mitigation / why accepted | Expiry | Re-review trigger |
|---|---|---|---|---|
| `tar` | Disposition (high) | Not loaded at runtime (2b trace); node-gyp excluded from the installer; build-time only, fixed HTTPS hosts; no compatible fix (tar 8 breaks node-pre-gyp) | 2027-01-31 | `active-win@9` migration; node-pre-gyp release on tar `>=8`; any runtime `node-pre-gyp install/package` call |
| `unzipper` | Disposition (high) | Vulnerable extractors never called; uploads go through JSZip in memory (2a); no compatible fix | 2027-01-31 | any use of `stream.xlsx.WorkbookReader` or `unzipper` in application code; exceljs release on `unzipper >=0.12.5` |
| `archiver` | Disposition | Writer-only, never constructed; no advisory of its own | 2027-01-31 | exceljs replaced; archiver release not on glob `<=14.0.5` |
| `archiver-utils` | Disposition | Same | 2027-01-31 | same |
| `zip-stream` | Disposition | Same | 2027-01-31 | same |
| `rimraf` | Disposition | Only inside unzipper's disk-extract cleanup; never reached | 2027-01-31 | as `unzipper` |

`exceljs`, `glob` and `minimatch` keep their existing dispositions; their text now names the new GHSA ids and the 2026-12-13 re-check (the glob/minimatch dispositions still carry their own `Review by 2027-02-03`, and `exceljs` has no `EXPIRES` entry, as before).

## 5. Verification

| Command | Exit |
|---|---|
| `npm run check:production-advisories` | 0 (`0 critical, 19 dispositioned (9 high, 10 moderate)`) |
| `npm run check:overrides-applied` | 0 |
| `npm run check:declared-dependencies` | 0 |
| `npm run check:env-registered` | 0 |
| API unit specs touching ExcelJS (`src/common/excel`, `import-sheet-layout.spec.ts`, `payroll-export.providers.spec.ts`), Node 22.23.5 | 0 (3 suites, 10 tests) |

No application dependency was changed by this review, so the ExcelJS e2e suites and the agent-desktop build were not re-run for it.

## 6. Follow-ups for the owner

1. Plan the `active-win@9` migration (device check on Windows). It removes the whole `tar`/`node-gyp`/`cacache`/`make-fetch-happen` chain and four dispositions at once.
2. Add the `stream.xlsx` / `unzipper` source-invariant spec described in 2a.
3. Decide before 2027-01-31 whether to replace ExcelJS (it holds `unzipper`, `archiver`, `uuid` and the glob chain); otherwise re-review these dispositions on that date.
4. The gate is time-boxed; it will go red on 2027-01-31 by design.
