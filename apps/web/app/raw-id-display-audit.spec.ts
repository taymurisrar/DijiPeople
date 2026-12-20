/**
 * WP-22.S1 — raw-id display audit (S05: "no raw UUID as display value").
 *
 * A screen that shows `employeeId.slice(0, 8)` or `Employee {row.employeeId}`
 * tells a person nothing and invites them to read an identifier aloud. The audit
 * below found the sites listed in BASELINE; each is a backlog item
 * (ITEM-0261 to ITEM-0264), not a defect fixed here, because the fix needs a lookup
 * label from the owning API in every case.
 *
 * This is a RATCHET: a file's count may fall as a lookup label replaces the id,
 * and a file that is not listed may not start showing one. Lower the number (or
 * delete the line) when you fix a site.
 *
 * Source is read on purpose: a rendered check needs the data that triggers the
 * fallback, and apps/web has no jsdom.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const ROOT = __dirname;

const SLICED_ID = /\b[A-Za-z.?]*(Id|\.id)\.slice\(0, ?\d+\)/g;
const LABELLED_ID =
  /\b(Employee|User|Manager|Owner|Approver|Department|Team|Project|Candidate|Application|Job)\s*:?\s*\{[\w.?]*(employeeId|userId|managerId|ownerId|projectId|candidateId|applicationId|jobOpeningId|departmentId|teamId)\}/g;

const BASELINE: Record<string, number> = {
  "(authenticated)/dlp-review/page.tsx": 2,
  "(authenticated)/payroll/runs/[runId]/page.tsx": 3,
  "(authenticated)/payroll/runs/[runId]/_components/payroll-payments-workspace.tsx": 1,
  "(authenticated)/recruitment/employee-drafts/[employeeId]/page.tsx": 3,
  "(authenticated)/settings/daily-updates/_components/daily-update-scope-policies.tsx": 1,
  "(authenticated)/settings/work-profiles/_components/work-assignments-panel.tsx": 2,
  "(authenticated)/work/_components/work-items-table.tsx": 1,
};

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === ".next") continue;
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (/\.tsx$/.test(name) && !/\.spec\./.test(name)) out.push(full);
  }
  return out;
}

describe("raw id display audit (WP-22.S1)", () => {
  it("shows no more raw identifiers than the recorded baseline, per file", () => {
    const regressions: string[] = [];
    for (const file of walk(ROOT)) {
      const text = readFileSync(file, "utf8");
      const count =
        (text.match(SLICED_ID)?.length ?? 0) + (text.match(LABELLED_ID)?.length ?? 0);
      const key = path.relative(ROOT, file).split(path.sep).join("/");
      const allowed = BASELINE[key] ?? 0;
      if (count > allowed) regressions.push(`${key}: ${count} > ${allowed}`);
    }
    expect(regressions).toEqual([]);
  });

  it("keeps the baseline honest: every listed file still has the count it claims", () => {
    const stale: string[] = [];
    for (const [key, claimed] of Object.entries(BASELINE)) {
      const text = readFileSync(path.join(ROOT, key), "utf8");
      const count =
        (text.match(SLICED_ID)?.length ?? 0) + (text.match(LABELLED_ID)?.length ?? 0);
      if (count < claimed) stale.push(`${key}: ${count} < ${claimed} (lower the baseline)`);
    }
    expect(stale).toEqual([]);
  });
});
