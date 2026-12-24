---
ID: BUG-4795
aliases: [BUG-4795]
Title: Unpaid leave is deducted by calendar-day overlap and ignores LeaveRequest.totalDays and the proration basis
Status: FIXED
Severity: MEDIUM
Priority: P2
Type: BUG
Source: QA_RUN
DetectedDate: 2026-12-20
DetectedInSha: 37f3f6fe
AffectedModules: [services/api/src/modules/payroll/payroll-run.service.ts, services/api/src/modules/leave]
OwnerAgent: architect
ArchitectDisposition: FIX_NOW
QAReport: 
RegressionId: REG-755
RelatedBacklogItem:
RelatedDecision:
RelatedImplementation:
CreatedAt: 2026-12-20
UpdatedAt: 2026-12-20
ResolvedAt: 2026-12-20
---

# BUG-4795 — Unpaid leave is deducted by calendar-day overlap and ignores LeaveRequest.totalDays and the proration basis

## Summary

buildLeavePayrollInputs counts every calendar day of an approved unpaid leave that falls inside the period (weekends and holidays included) and divides by the calendar days of the period. It never reads LeaveRequest.totalDays (which holds working days and half days) and does not use the time policy proration basis that the no-show deduction uses.

## Expected Behavior

The deduction follows the approved leave days (totalDays, including half days, clipped to the period) and the tenant proration basis (calendar, working days or fixed 30).

## Actual Behavior

A Friday-to-Monday unpaid leave approved as 2 days is deducted as 4 days: 120,000.00 / 31 * 4 = 15,483.87 instead of 7,741.94. A half-day leave is deducted as a full day. An unpaid leave overlapping a no-show row is deducted twice.

## Reproduction

Run `services/api/test/payroll-calculation-golden.e2e-spec.ts`, employee B: leave 2026-01-09 to 2026-01-12 with totalDays 2. Test "DEFECT unpaid leave honours LeaveRequest.totalDays" (it.failing) and the characterisation test showing the 15,483.87 the engine currently persists.

## Evidence

services/api/src/modules/payroll/payroll-run.service.ts buildLeavePayrollInputs, countOverlapDays; prisma LeaveRequest.totalDays Decimal(8,2); independent oracle PK-P01 style proration.

## Root Cause

See Actual Behavior; the code path is named in Evidence.

## Impact

Over-deduction from employees on unpaid leave that spans a weekend or half day; wrong net pay, recoverable only by manual adjustment.

## Affected Areas

services/api/src/modules/payroll/payroll-run.service.ts, services/api/src/modules/leave

## Proposed Resolution

Use approved totalDays clipped to the period and the policy proration basis; detect overlap with no-show inputs. Needs a decision on cross-period leaves (pro-rate totalDays by overlapping working days). Schema impact none expected.

## Acceptance Criteria

The it.failing test named in Reproduction (where one exists) is flipped to a plain it and passes; golden fixtures PK-T01..T20 are unchanged.

## Regression Coverage

REG-755 and QA-PAYROLL-008. The it.failing test (where one existed) was flipped to a plain it.

## Dependencies

Fix is scheduled in WP-10.S5.

## Related Items

WP-10.S1 audit: docs/programs/dp-master/evidence/wp-10-s1-engine-audit.md (finding F3).

## Resolution

Fixed on branch `agent/dp-wp10-fix` (WP-10 defect-fix slice, schema-free), base `0c16383d`. `buildLeavePayrollInputs` now (1) takes the approved `LeaveRequest.totalDays` (half days included) instead of counting calendar days, (2) for a leave crossing a period boundary counts `totalDays * overlappingCalendarDays / leaveCalendarSpan`, so the parts across periods add back to `totalDays` (decision D-WP10-FIX-01, reversible, recorded here), (3) falls back to calendar overlap only when `totalDays` is not positive, and (4) divides base pay by the same time-payroll proration basis the no-show deduction uses (calendar, working days or fixed 30; calendar when no policy matches). The no-show overlap needed no change: time preparation already skips no-show rows on approved-leave dates. The run service now prepares time inputs before leave inputs so the policy and working-day count are available.

**Owner-visible consequence (changes pay results for existing tenants).** An unpaid leave that spans weekends or holidays is now deducted for the approved days only (a Friday to Monday leave approved as 2 days deducts 2 days of a 31-day month, 7,741.94 on base 120,000, instead of 15,483.87). A half-day unpaid leave deducts half a day instead of a full day. Tenants whose time-payroll policy uses FIXED_30_DAYS or WORKING_DAYS see the deduction priced on that basis instead of the calendar month. Net pay rises for employees previously over-deducted, and can change in either direction where the basis differs from calendar days. Only runs calculated after this change; persisted runs and payslips are untouched.

## QA Retest

QA-PAYROLL-008 (automated: `payroll-calculation-golden.e2e-spec.ts` employees B, E, F and `payroll-leave-days.spec.ts`; oracle fixtures PK-P06..PK-P09).

## History

- 2026-12-20 — created from qa run at `37f3f6fe`.
- 2026-12-20 — FIXED on `agent/dp-wp10-fix`; REG-755, QA-PAYROLL-008.

<!-- GRAPH:BEGIN — generated by scripts/rebuild-backlog.mjs; edit the frontmatter, not this block -->

## Related

- Regression — REG-755 (see the regression register)

<!-- GRAPH:END -->
