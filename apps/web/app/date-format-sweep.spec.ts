/**
 * WP-22.S1 — date-format sweep regression (approved owner item).
 *
 * Two classes of defect, one root: a date rendered from the host's locale or
 * zone instead of the tenant's formatting context.
 *
 *  1. `toLocaleDateString()`, `toLocaleTimeString()` and `Date#toLocaleString()`
 *     with no explicit locale render with the server's locale and zone on the
 *     first pass and the browser's on the second (BUG-4441 React #418). They are
 *     banned everywhere in the app. A number's `toLocaleString()` is out of scope.
 *
 *  2. A client component that calls `formatDate/formatDateTime/formatTime` with
 *     no context argument formats with the module default, which an effect
 *     installs after the first render — the BUG-4789 hydration mismatch. Fixing
 *     every existing call is a sweep of its own (ITEM-0265), so this
 *     is a RATCHET: the per-file count of such calls may fall but never rise,
 *     and a new file may not appear. Pass `useFormattingContext()` as the second
 *     argument and lower the number here when you fix a file.
 *
 * Source is read on purpose: the failure needs a server and a browser with
 * different locales, which no unit environment has.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const APP = path.join(__dirname);
const LIB = path.join(__dirname, "..", "lib");

function walk(dir: string, extensions: RegExp): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === ".next") continue;
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full, extensions));
    else if (extensions.test(name) && !/\.spec\./.test(name)) out.push(full);
  }
  return out;
}

const rel = (file: string) => path.relative(APP, file).split(path.sep).join("/");

const BANNED_DATE_LOCALE = /toLocale(Date|Time)String\((undefined)?\s*[,)]/;
const BANNED_DATETIME_LOCALE = /new Date\([^)]*\)\.toLocaleString\(\s*(undefined)?\s*[,)]/;
const CONTEXTLESS_FORMAT =
  /(?<![.\w])format(?:Date|DateTime|Time)\(((?:[^(),]|\([^()]*\))*)\)/g;

// Known debt, by file. Generated at the sweep; may only shrink.
const CLIENT_CONTEXTLESS_BASELINE: Record<string, number> = {
  "(authenticated)/_components/dlp/employee-dlp-captures.tsx": 2,
  "(authenticated)/_components/notification-bell.tsx": 1,
  "(authenticated)/attendance/exceptions/_components/attendance-exceptions-table.tsx": 4,
  "(authenticated)/attendance/exceptions/_components/location-evidence-panel.tsx": 1,
  "(authenticated)/dlp-review/page.tsx": 2,
  "(authenticated)/payroll/runs/[runId]/_components/payroll-payments-workspace.tsx": 6,
  "(authenticated)/projects/[projectId]/_components/milestones-panel.tsx": 1,
  "(authenticated)/projects/[projectId]/_components/wbs-panel.tsx": 1,
  "(authenticated)/projects/[projectId]/_components/work-board.tsx": 1,
  "(authenticated)/projects/[projectId]/_components/work-item-detail-dialog.tsx": 3,
  "(authenticated)/projects/templates/_components/templates-manager.tsx": 1,
  "(authenticated)/recruitment/_components/job-opening-detail-workspace.tsx": 2,
  "(authenticated)/recruitment/_components/recruitment-applications-board.tsx": 1,
  "(authenticated)/settings/policies/_components/policies-manager.tsx": 2,
  "(authenticated)/settings/work-profiles/_components/work-assignments-panel.tsx": 2,
  "(authenticated)/settings/work-profiles/_components/work-profile-dialog.tsx": 2,
  "(authenticated)/settings/work-profiles/_components/work-profiles-panel.tsx": 1,
  "(authenticated)/timesheets/_components/timesheet-export-panel.tsx": 1,
  "(authenticated)/timesheets/_components/timesheet-monthly-editor.tsx": 2,
  "(authenticated)/work/_components/asset-dialogs.tsx": 2,
  "(authenticated)/work/_components/blocker-dialogs.tsx": 1,
  "(authenticated)/work/_components/blocker-links-dialog.tsx": 2,
  "(authenticated)/work/_components/blockers-manager.tsx": 2,
  "(authenticated)/work/_components/contribution-history-dialog.tsx": 1,
  "(authenticated)/work/_components/contributions-table.tsx": 1,
  "(authenticated)/work/_components/daily-update-editor.tsx": 1,
  "(authenticated)/work/_components/dashboard-manager.tsx": 1,
  "(authenticated)/work/_components/decision-detail-dialog.tsx": 2,
  "(authenticated)/work/_components/decisions-manager.tsx": 1,
  "(authenticated)/work/_components/digest-run-dialog.tsx": 2,
  "(authenticated)/work/_components/digest-runs-panel.tsx": 1,
  "(authenticated)/work/_components/discussion-panel.tsx": 1,
  "(authenticated)/work/_components/downtime-manager.tsx": 2,
  "(authenticated)/work/_components/duty-handovers-panel.tsx": 1,
  "(authenticated)/work/_components/duty-occurrence-dialog.tsx": 1,
  "(authenticated)/work/_components/duty-occurrences-panel.tsx": 2,
  "(authenticated)/work/_components/incident-dialogs.tsx": 2,
  "(authenticated)/work/_components/incidents-manager.tsx": 2,
  "(authenticated)/work/_components/meeting-detail-dialog.tsx": 2,
  "(authenticated)/work/_components/meetings-manager.tsx": 1,
  "(authenticated)/work/_components/my-shifts-panel.tsx": 3,
  "(authenticated)/work/_components/open-actions-panel.tsx": 1,
  "(authenticated)/work/_components/open-shifts-panel.tsx": 1,
  "(authenticated)/work/_components/operations-center.tsx": 2,
  "(authenticated)/work/_components/roster-calendar-panel.tsx": 3,
  "(authenticated)/work/_components/roster-entry-dialog.tsx": 1,
  "(authenticated)/work/_components/swap-request-dialog.tsx": 2,
  "(authenticated)/work/_components/swaps-panel.tsx": 3,
  "(authenticated)/work/_components/team-updates-manager.tsx": 2,
  "(authenticated)/work/_components/utilization-sources-dialog.tsx": 4,
  "(authenticated)/work/_components/work-items-table.tsx": 1,
  "(authenticated)/work/_components/work-queues-manager.tsx": 1,
  "components/attendance-corrections/attendance-corrections-table.tsx": 1,
  "components/runtime/module-widget-renderer.tsx": 1,
  "components/security/mfa-settings-card.tsx": 1,
  "partner/contracts/partner-contract-detail.tsx": 1,
  "partner/contracts/partner-contracts.tsx": 1,
  "partner/leads/partner-leads.tsx": 1,
};

describe("date-format sweep (WP-22.S1)", () => {
  it("renders no date or time from the host default locale or zone", () => {
    const offenders: string[] = [];
    for (const file of [...walk(APP, /\.tsx?$/), ...walk(LIB, /\.tsx?$/)]) {
      readFileSync(file, "utf8")
        .split(/\r?\n/)
        .forEach((line, index) => {
          if (BANNED_DATE_LOCALE.test(line) || BANNED_DATETIME_LOCALE.test(line)) {
            offenders.push(`${rel(file)}:${index + 1}`);
          }
        });
    }
    expect(offenders).toEqual([]);
  });

  it("adds no new client-component date format without a formatting context", () => {
    const counts: Record<string, number> = {};
    for (const file of walk(APP, /\.tsx$/)) {
      const text = readFileSync(file, "utf8");
      if (!/^\s*["']use client["']/m.test(text.slice(0, 300))) continue;
      if (!/formatting-context/.test(text)) continue;
      const matches = [...text.matchAll(CONTEXTLESS_FORMAT)].filter(
        (match) => !match[1].includes(","),
      );
      if (matches.length) counts[rel(file)] = matches.length;
    }
    const regressions = Object.entries(counts)
      .filter(([file, count]) => count > (CLIENT_CONTEXTLESS_BASELINE[file] ?? 0))
      .map(([file, count]) => `${file}: ${count} > ${CLIENT_CONTEXTLESS_BASELINE[file] ?? 0}`);
    expect(regressions).toEqual([]);
  });
});
