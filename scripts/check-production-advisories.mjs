#!/usr/bin/env node
/*
 * INVARIANT — the production dependency graph carries no critical advisory, and
 * no high or moderate one that has not been dispositioned in writing.
 *
 * BUG-0052 opened with 17 production advisories, one critical. Getting to zero
 * critical took three corrections to the record, because each disposition had
 * rested on a reachability claim that turned out to be wrong:
 *
 *   - `xlsx` was "export only". The file named contained a `XLSX.read` call
 *     reachable from two authenticated upload endpoints. A reachability claim
 *     must name the **call sites**, not the file.
 *   - `active-win`'s chain "does not ship in the packaged app". The packaged
 *     archive was extracted: all of it shipped, at exactly the advisory
 *     versions. A claim about what ships must name the **artifact**, not the
 *     manifest.
 *
 * So this check does not evaluate reachability at all — it cannot, and the
 * attempts to do so by inspection are what produced two wrong dispositions. It
 * asserts something a machine can actually decide: **nothing is critical, and
 * every survivor is one this repository has written down and can defend.**
 *
 * That is deliberately not a blanket zero-advisory gate, which the record warns
 * against: dev dependencies are noisy and a gate that fires constantly gets
 * disabled. `--omit=dev` and a reasoned allowlist is the version that stays on.
 *
 *   node scripts/check-production-advisories.mjs [--json]
 *
 * Exit codes: 0 clean · 1 an undocumented or critical advisory · 2 audit failed
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluateAdvisories } from './lib/advisory-policy.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const asJson = process.argv.includes('--json');

/**
 * Advisories that survive, why they survive, and what would make us look again.
 *
 * A critical is never allowed here, whatever the reason — the entry would be
 * rejected below. Every one of these is a `--omit=dev` finding whose npm-offered
 * "fix" costs more than the advisory, and each names the record that argues it.
 */
/**
 * A disposition that must be looked at again by a date. Past it, the entry stops
 * counting and the gate fails as if it were undocumented, so an accepted risk
 * cannot quietly become permanent. Most entries above predate this and have no
 * date; new ones should.
 */
const EXPIRES = new Map([
  ['effect', '2027-01-31'],
  // 2026-12-13 dispositions (docs/engineering/security-advisory-review-2026-12-13.md).
  // Individual and time-bound by owner condition: past this date each stops
  // counting and the gate goes red until it is fixed or re-argued.
  ['tar', '2027-01-31'],
  ['unzipper', '2027-01-31'],
  ['archiver', '2027-01-31'],
  ['archiver-utils', '2027-01-31'],
  ['zip-stream', '2027-01-31'],
  ['rimraf', '2027-01-31'],
  // 2026-12-18 (ITEM-0252, docs/engineering/security-advisory-review-2026-12-18.md).
  ['semver', '2027-01-31'],
  ['electron-updater', '2027-01-31'],
]);

const REVIEW_1213 =
  "Owner-approved 2026-12-13 via interactive decision. Conditions: individual time-bound disposition to 2027-01-31, remediation-first, a reachable unmitigated high/critical is a release blocker. Evidence, GHSA ids, attempted fixes and re-review triggers: docs/engineering/security-advisory-review-2026-12-13.md.";

const DISPOSITIONED = new Map([
  [
    'prisma',
    "devDependency (the CLI, not shipped runtime code). npm's fix is a downgrade to prisma@6, which cannot run the @prisma/adapter-pg driver-adapter data layer this product is built on — it would break every query to silence a build-tool advisory. BUG-0052.",
  ],
  [
    '@prisma/config',
    'Transitive through the prisma CLI. Same disposition as `prisma`. BUG-0052.',
  ],
  [
    'effect',
    "Owner-approved 2026-11-20; conditionally extended by the owner 2026-12-18 to 2027-01-31, restricted to the verified Prisma CLI path (api -> prisma@7.10.0 -> @prisma/config -> effect@3.20.0, enforced by scripts/production-advisory-scope.json including the install path), reachability revalidated 2026-12-18 (no import of 'effect' anywhere in services, apps or packages), no release-candidate migration and no forced override; Prisma 8 is evaluated as its own work package. Every stable @prisma/config 7.x release up to 7.10.1 still pins effect 3.20.0. Time-bound (see EXPIRES below). GHSA-7589-6fvf-x4pw: ReDoS in Schema.TemplateLiteral's compiled regex, range <=3.22.0. Reached only through the prisma CLI (prisma -> @prisma/config -> effect, pinned exactly to 3.20.0). Nothing in services/api/src or the three apps imports 'effect' (searched 2026-11-20), so no request path reaches it; the only caller is the Prisma CLI reading our own prisma.config.ts at build and migrate time. No fix exists: prisma 7.10.1 still pins 3.20.0, an npm override is ignored for an exact pin, and a hand-edited lockfile fails npm ls. Remove this entry when @prisma/config requires effect >=3.22.1; the stale-disposition check forces that. BUG-0052.",
  ],
  [
    'deepmerge-ts',
    'Transitive through the prisma CLI. Same disposition as `prisma`. BUG-0052.',
  ],
  [
    'mysql2',
    "Transitive through the prisma CLI (@prisma/client -> prisma -> mysql2), which bundles a driver per supported database. This product never opens a MySQL connection: the datasource provider is `postgresql` (schema.prisma), the runtime adapter is `PrismaPg` from @prisma/adapter-pg (common/prisma/prisma.service.ts), and the only occurrence of the string 'mysql' in application source is a CV skill keyword in recruitment/document-parsing.service.ts. Both advisories require connecting to a MySQL server — an auth-plugin downgrade that leaks the password to a malicious server, and unbounded zlib inflate in the compressed protocol — so neither is reachable without a connection this product cannot make. npm's only fix is a downgrade to prisma@6.19.3, which cannot run the driver-adapter data layer, exactly as for `prisma` above. ITEM-0122.",
  ],
  [
    'xlsx',
    'Present but unreachable: every XLSX.read call site moved to ExcelJS in TASK-0010, and no read call remains anywhere in the repository. Only the write path still uses SheetJS, and it consumes data this application produced. Removing the dependency means moving the writer too, which changes the bytes of payroll workbooks that go to banks — deferred as ITEM-0070, not forgotten. BUG-0052.',
  ],
  [
    'exceljs',
    "Reported high since 2026-12-13 only because it depends on unzipper (GHSA-2756-j7rr-9464, see the unzipper entry); moderate through archiver/uuid. npm's fix is a major downgrade from 4.4.0 to 3.4.0 — four majors back, on the library the xlsx containment migrated *toward*; no newer 4.x exists (latest 4.4.0; 4.4.1-prerelease.0 depends on unzipper ^0.11, still affected). BUG-0052; docs/engineering/security-advisory-review-2026-12-13.md.",
  ],
  [
    'uuid',
    'Moderate, transitive through exceljs. Same disposition. BUG-0052.',
  ],
  [
    "glob",
    "Owner-approved 2026-11-03 (disposition requested through the release session; evidence and per-package table: docs/engineering/security-advisory-review-2026-11-03.md). Moderate. ExcelJS 4.4.0 reaches archiver/unzipper only through its streaming WorkbookWriter/WorkbookReader, which this repository never constructs; the glob/minimatch advisories (GHSA-3g3m-2fjr-6pw4, GHSA-c6wh-w8c3-cv3g, GHSA-g3hv-75wg-m249, GHSA-c859-jr93-m5j4) need an attacker-controlled pattern or option and every released glob up to 14.0.5 is affected; the 2026-12-13 re-check found the same call sites and no caller passing request data to either (docs/engineering/security-advisory-review-2026-12-13.md), so no in-range fix exists (npm's only offer is the exceljs 3.4.0 downgrade). Removal trigger: exceljs replaced, or archiver >= 8 with glob >= 14.0.2. Review by 2027-02-03. (also pulled by the active-win chain)",
  ],
  [
    "minimatch",
    "Owner-approved 2026-11-03 (disposition requested through the release session; evidence and per-package table: docs/engineering/security-advisory-review-2026-11-03.md). Moderate. ExcelJS 4.4.0 reaches archiver/unzipper only through its streaming WorkbookWriter/WorkbookReader, which this repository never constructs; the glob/minimatch advisories (GHSA-3g3m-2fjr-6pw4, GHSA-c6wh-w8c3-cv3g, GHSA-g3hv-75wg-m249, GHSA-c859-jr93-m5j4) need an attacker-controlled pattern or option and every released glob up to 14.0.5 is affected; the 2026-12-13 re-check found the same call sites and no caller passing request data to either (docs/engineering/security-advisory-review-2026-12-13.md), so no in-range fix exists (npm's only offer is the exceljs 3.4.0 downgrade). Removal trigger: exceljs replaced, or archiver >= 8 with glob >= 14.0.2. Review by 2027-02-03. (also pulled by the active-win chain)",
  ],
  [
    "node-gyp",
    "Owner-approved 2026-11-03 (same session and evidence). Moderate, install/build-time only: active-win@8 declares node-gyp ^9.3.0 as a runtime dependency but only uses it as a native-build fallback; nothing in apps/agent-desktop/src imports node-gyp, cacache or make-fetch-happen. Removal trigger: migrate to active-win@9 (no dependencies; ESM-only, named export) with a Windows/macOS device check. Review by 2027-02-03.",
  ],
  [
    "make-fetch-happen",
    "Owner-approved 2026-11-03 (same session and evidence). Moderate, install/build-time only: active-win@8 declares node-gyp ^9.3.0 as a runtime dependency but only uses it as a native-build fallback; nothing in apps/agent-desktop/src imports node-gyp, cacache or make-fetch-happen. Removal trigger: migrate to active-win@9 (no dependencies; ESM-only, named export) with a Windows/macOS device check. Review by 2027-02-03.",
  ],
  [
    "cacache",
    "Owner-approved 2026-11-03 (same session and evidence). Moderate, install/build-time only: active-win@8 declares node-gyp ^9.3.0 as a runtime dependency but only uses it as a native-build fallback; nothing in apps/agent-desktop/src imports node-gyp, cacache or make-fetch-happen. Removal trigger: migrate to active-win@9 (no dependencies; ESM-only, named export) with a Windows/macOS device check. Review by 2027-02-03.",
  ],
  [
    "tar",
    "High, 23 GHSA ids on node-tar (full list in the review record; includes GHSA-mhqm-9wj8-w7r4 symlink escape, GHSA-mpg7-vg3p-wc3m PAX newline injection, GHSA-7c32-79xj-j3jp memory exhaustion), every one affecting <8.0.0 or <8.0.2; installed 7.5.22. All are archive-EXTRACTION flaws and need a hostile tarball. Production-graph nodes: node_modules/@mapbox/node-pre-gyp/node_modules/tar and node_modules/node-gyp/node_modules/tar, both pulled by apps/agent-desktop -> active-win@8.2.1 (optional deps). NOT RUN AT RUNTIME: the shipped agent only calls @mapbox/node-pre-gyp's binary.find() (active-win lib/windows-binding.js:5) and a require trace of that call loads zero tar, node-gyp, minizlib or chownr modules (tar is required only by node-pre-gyp lib/install.js, package.js and testpackage.js, CLI commands it loads lazily). node-gyp is excluded from the package (electron-builder.yml '!node_modules/node-gyp/**'); node-pre-gyp's tar is packaged but never loaded. Exposure is build time only: npm install of active-win extracts the prebuilt addon tarball fetched over HTTPS from github.com/sindresorhus/active-win releases (fixed host, pinned version) and node-gyp extracts nodejs.org headers (SHASUMS-verified) - a compromised upstream host, not tenant or user input. NO COMPATIBLE FIX: every 7.x (latest 7.5.24) is affected; tar >=8.0.2 is a major whose tar.extract() without a file now returns a Promise, and @mapbox/node-pre-gyp@2.0.3 (latest stable, pins ^7.4.0) pipes into it - reproduced: 'node-pre-gyp install' with tar 8.1.8 fails with 'dest.on is not a function', the identical run with tar 7.5.22 succeeds; node-gyp@11.5.0 pipes tar.extract() the same way. Real remediation: migrate active-win 8 -> 9.0.0 (no dependencies; removes tar, node-gyp, node-pre-gyp, cacache and make-fetch-happen from the production graph); needs a source change in apps/agent-desktop (activity-tracker.ts:151 and dlp/electron-adapters.ts:21, default import -> named export activeWindow) and a Windows device check. Re-review trigger: active-win 9 migration, a node-pre-gyp release depending on tar >=8, any runtime call of node-pre-gyp install/package, or 2027-01-31. " + REVIEW_1213,
  ],
  [
    "unzipper",
    "High, GHSA-2756-j7rr-9464 (Zip Slip, sibling-prefix bypass), <=0.12.4, patched 0.12.5. Production-graph node: node_modules/exceljs/node_modules/unzipper@0.10.14 (exceljs 4.4.0 pins ^0.10.11). The defect is in unzipper's lib/extract.js (unzipper.Extract) and lib/Open/directory.js, the write-to-disk extractors. NOT REACHABLE: ExcelJS never calls them. Its only use of unzipper is unzip.Parse({forceStream: true}) in lib/stream/xlsx/workbook-reader.js:82 (in-memory entry stream, no file writes), reached only through the streaming WorkbookReader, which nothing in this repository constructs (searched services/api/src, services/api/test and apps/*, 2026-12-13). Both upload paths, ExcelExportService.parseFirstWorksheet (common/excel/excel-export.service.ts:97) and import-analysis.service.ts:395, call workbook.xlsx.load(buffer), which in exceljs lib/xlsx/xlsx.js:279 parses the in-memory buffer with JSZip.loadAsync and writes nothing to disk. NO COMPATIBLE FIX: patched 0.12.5 is outside exceljs's ^0.10.11 range; exceljs 4.4.1-prerelease.0 asks for ^0.11.2 (still affected); a scoped override unzipper@0.12.5 resolves cleanly and xlsx.load (the only used path) is unaffected, but it makes ExcelJS's streaming WorkbookReader fail intermittently: 'Cannot read properties of undefined (reading sheets)' at workbook-reader.js:303 in 6 of ~125 identical runs, versus 0 of 85 with 0.10.14 (clean-room reproduction, review record section 3). A library override that introduces a nondeterministic failure in a documented ExcelJS feature is not applied without the owner accepting it. A code-level guard is feasible if the streaming reader is ever adopted (reject entries whose normalised name leaves the root before parsing) but is moot while it is unused; a source invariant spec modelled on xlsx-write-only.invariant.spec.ts would make 'no WorkbookReader' enforced rather than asserted (recommended follow-up). Re-review trigger: any use of stream.xlsx.WorkbookReader or unzipper in application code, an exceljs release depending on unzipper >=0.12.5, or 2027-01-31. " + REVIEW_1213,
  ],
  [
    "archiver",
    "Moderate, flagged only because it depends on dispositioned glob/minimatch via readdir-glob and archiver-utils (no advisory of its own). Installed 5.3.2 under exceljs 4.4.0 (^5.0.0). Used only by lib/stream/xlsx/workbook-writer.js:2 (the streaming WorkbookWriter, never constructed here) and, even there, to build a zip from server-generated workbook XML; nothing calls archiver.glob()/directory()/file() with a pattern. NO COMPATIBLE FIX: the only newer major, archiver@8.0.0, is ESM-only (CommonJS exceljs would require() an ES module) and a clean-room resolution with it still reports archiver moderate via readdir-glob, so upgrading removes nothing. Re-review trigger: exceljs replaced, an archiver release not depending on glob<=14.0.5, or 2027-01-31. " + REVIEW_1213,
  ],
  [
    "archiver-utils",
    "Moderate, flagged only because every released version (>=0.2.0) depends on glob, which is dispositioned. Installed 2.1.0 and 3.0.4 under archiver/zip-stream. Same reachability as archiver: loaded only by the never-constructed streaming WorkbookWriter, and no attacker-controlled pattern reaches it. No fixed version exists. Re-review trigger as archiver, or 2027-01-31. " + REVIEW_1213,
  ],
  [
    "zip-stream",
    "Moderate, flagged only through archiver-utils -> glob (no advisory of its own). Installed 4.1.1 under archiver 5.3.2. Same reachability as archiver. The patched line (7.x) is offered only through archiver@8, which is ESM-only and still advisory-flagged, so no compatible fix exists. Re-review trigger as archiver, or 2027-01-31. " + REVIEW_1213,
  ],
  [
    "rimraf",
    "Moderate, flagged only through glob (rimraf 2.7.1 -> glob 7.2.3); node_modules/fstream/node_modules/rimraf, pulled by exceljs -> unzipper@0.10.14 -> fstream. fstream calls rimraf only to clean up while unzipper writes extracted files to disk (Extract / Open directory), which ExcelJS never invokes (see the unzipper entry: Parse only, in memory); rimraf is never handed a pattern that came from a request. No compatible fix: fstream pins rimraf ^2 and the patched rimraf is a new major; the dev-only rimraf 2.6.3 under temp is omitted from this gate. It disappears together with unzipper if exceljs moves to unzipper >=0.12 (0.12.x no longer depends on fstream). Re-review trigger: as unzipper, or 2027-01-31. " + REVIEW_1213,
  ],
  /*
   * Removed 2026-11-03, because the gate reported them as matching no advisory any
   * more (a risk acceptance for a package that is no longer vulnerable reads as a
   * live one): the mammoth -> argparse -> sprintf-js chain added for BUG-3862, and,
   * earlier, the multer / @nestjs/platform-express entries (ITEM-0123), whose
   * removal trigger was @nestjs/platform-express 11.2.7 pinning multer 2.4.0.
   * multer 2.4.0 has since acquired its own advisory (DoS, GHSA via 1243083); it is
   * fixed by the root `overrides` entry multer -> 2.5.0, not by a disposition.
   */
  [
    'semver',
    "Moderate, GHSA-rfgr-cjwv-66j6 (node-semver ReDoS in RANGE parsing), >=7.0.0 <7.8.6, CVSS 6.2 AV:L, patched 7.8.6. Production-graph copies still affected: node_modules/electron-updater/node_modules/semver (7.7.4; electron-updater pins ~7.7.3 and its latest release still does) and node_modules/{jsonwebtoken,prebuild-install}/node_modules/semver (7.7.4), plus 7.8.5 under node-gyp, @mapbox/node-pre-gyp and sharp. NOT REACHABLE WITH UNTRUSTED INPUT: the flaw needs an attacker-controlled RANGE string reaching new Range/satisfies/validRange. electron-updater calls only semver.valid/gt/lte/prerelease/rcompare on VERSION strings (GitHubProvider.js:69,201,223-235), none of which parse ranges. jsonwebtoken calls semver.satisfies only with three literal ranges against process.version (lib/psSupported.js, asymmetricKeyDetailsSupported.js, rsaPssKeyDetailsSupported.js). node-gyp and node-pre-gyp are build-time tooling whose ranges are their own constants or the developer's environment (not packaged: electron-builder excludes node-gyp). sharp and prebuild-install use constants from their own package metadata. services/api does not import semver: package-artifact.ts parses versions with its own anchored regex. NO COMPATIBLE FIX: an npm override of electron-updater's semver did not resolve to a valid tree (reproduced, hoisted semver 6.3 selected against ~7.7.3) and is not forced. Re-review trigger: an electron-updater release depending on semver >=7.8.6, sharp/jsonwebtoken/prebuild-install releases doing the same, any code path passing external data to Range/satisfies, or 2027-01-31. Owner-approved 2026-12-18 via interactive decision (ITEM-0252). Conditions: individual time-bound disposition to 2027-01-31, scoped to GHSA-rfgr-cjwv-66j6 only, no override forced, removed once a compatible fix exists; material unmitigated exposure stops and escalates. Evidence: docs/engineering/security-advisory-review-2026-12-18.md.",
  ],
  [
    'electron-updater',
    "Moderate, flagged only because it depends on semver (GHSA-rfgr-cjwv-66j6; no advisory of its own), installed 6.8.11 in apps/agent-desktop (the updater is the shipped agent's self-update path, update-manager.ts). It never parses a version range (see the semver disposition), and the feed is our own authenticated host. Same scope, owner decision and expiry as semver. Re-review trigger: an electron-updater release depending on semver >=7.8.6, or 2027-01-31. Owner-approved 2026-12-18 via interactive decision (ITEM-0252). Conditions: individual time-bound disposition to 2027-01-31, scoped to GHSA-rfgr-cjwv-66j6 only, no override forced, removed once a compatible fix exists; material unmitigated exposure stops and escalates. Evidence: docs/engineering/security-advisory-review-2026-12-18.md.",
  ],
]);


/** Locate `npm-cli.js` beside the running Node, falling back to `npm_execpath`. */
function npmCliPath() {
  const fromEnv = process.env.npm_execpath;
  if (fromEnv && fromEnv.endsWith('.js') && existsSync(fromEnv)) return fromEnv;

  const nodeDir = dirname(process.execPath);
  const candidates = [
    join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    join(nodeDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }

  throw new Error(
    'could not locate npm-cli.js beside node — set npm_execpath, or run this through npm',
  );
}

let report;
try {
  // npm's own cli.js under this Node, rather than the `npm` shim. On Windows the
  // shim is a `.cmd` that Node refuses to spawn directly since the EINVAL
  // hardening in 18.20/20.12, and the `shell: true` workaround emits DEP0190 on
  // every run. Running the cli directly avoids both and pins the npm that ships
  // with the Node this repository declares.
  const stdout = execFileSync(
    process.execPath,
    [npmCliPath(), 'audit', '--omit=dev', '--package-lock-only', '--json'],
    { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  report = JSON.parse(stdout);
} catch (error) {
  // `npm audit` exits non-zero whenever it finds anything, so a non-zero exit is
  // the normal case and its stdout is still the report. Only an unparseable
  // stdout is a real failure.
  const stdout = error?.stdout;
  try {
    report = JSON.parse(String(stdout));
  } catch {
    console.error('check-production-advisories: npm audit produced no report.');
    console.error(error?.message ?? error);
    process.exit(2);
  }
}

const scope = JSON.parse(
  readFileSync(join(ROOT, 'scripts', 'production-advisory-scope.json'), 'utf8'),
).packages;

const found = Object.entries(report.vulnerabilities ?? {});
const { criticals, undocumented, unscoped, staleDispositions, staleAdvisories } =
  evaluateAdvisories({
    report,
    accepted: scope,
    prose: new Set(DISPOSITIONED.keys()),
    expires: EXPIRES,
    today: new Date().toISOString().slice(0, 10),
  });

// A disposition that no longer matches anything is worse than none: it reads as
// a live risk acceptance for a package that has since been fixed or removed,
// and it hides the fact that the argument was never revisited.
const stale = staleDispositions;

if (asJson) {
  console.log(
    JSON.stringify(
      {
        totals: report.metadata?.vulnerabilities ?? {},
        criticals,
        undocumented,
        unscoped,
        stale,
        staleAdvisories,
      },
      null,
      2,
    ),
  );
}

let failed = false;

if (criticals.length > 0) {
  failed = true;
  console.error(
    'check-production-advisories: a CRITICAL advisory is present in the\n' +
      'production dependency graph. There is no disposition for a critical —\n' +
      'fix it, or remove the dependency.\n',
  );
  for (const name of criticals) console.error(`  ${name}`);
}

if (undocumented.length > 0) {
  failed = true;
  console.error(
    `\ncheck-production-advisories: ${undocumented.length} production advisory(ies)\n` +
      'with no written disposition. Either fix it, or add it to DISPOSITIONED in\n' +
      'this file with the reason and the record that argues it. An advisory with\n' +
      'no argument behind it is an advisory nobody decided about.\n',
  );
  for (const entry of undocumented) console.error(`  ${entry}`);
}

if (unscoped.length > 0) {
  failed = true;
  console.error(
    `\ncheck-production-advisories: ${unscoped.length} advisory(ies) outside the accepted\n` +
      'scope. A disposition covers the advisory ids, affected dependency and version\n' +
      'range recorded in scripts/production-advisory-scope.json, not the package\n' +
      'name. A new or widened advisory on a dispositioned package is unknown, and\n' +
      'unknown fails closed: fix it, or have the owner accept it by id.\n',
  );
  for (const entry of unscoped) console.error(`  ${entry}`);
}

if (staleAdvisories.length > 0) {
  failed = true;
  console.error(
    `\ncheck-production-advisories: ${staleAdvisories.length} accepted advisory(ies) the audit no\n` +
      'longer reports. Remove them from scripts/production-advisory-scope.json.\n',
  );
  for (const entry of staleAdvisories) console.error(`  ${entry}`);
}

if (stale.length > 0) {
  failed = true;
  console.error(
    `\ncheck-production-advisories: ${stale.length} disposition(s) no longer match\n` +
      'any advisory. Remove them — a risk acceptance for a package that is no\n' +
      'longer vulnerable reads as a live one.\n',
  );
  for (const name of stale) console.error(`  ${name}`);
}

if (failed) process.exit(1);

const totals = report.metadata?.vulnerabilities ?? {};
if (!asJson) {
  console.log(
    `check-production-advisories: 0 critical, ${found.length} dispositioned ` +
      `(${totals.high ?? 0} high, ${totals.moderate ?? 0} moderate).`,
  );
}
