---
ID: BUG-4793
aliases: [BUG-4793]
Title: Compensation without components is never taxed because Base Compensation is a non-taxable line
Status: FIXED
Severity: HIGH
Priority: P1
Type: BUG
Source: QA_RUN
DetectedDate: 2026-12-20
DetectedInSha: 37f3f6fe
AffectedModules: [services/api/src/modules/payroll/payroll-run.service.ts, services/api/src/modules/tax-rules/tax-calculation.service.ts]
OwnerAgent: architect
ArchitectDisposition: FIX_NOW
QAReport: 
RegressionId: REG-753
RelatedBacklogItem:
RelatedDecision:
RelatedImplementation:
CreatedAt: 2026-12-20
UpdatedAt: 2026-12-20
ResolvedAt: 2026-12-20
---

# BUG-4793 — Compensation without components is never taxed because Base Compensation is a non-taxable line

## Summary

When an employee compensation has no component rows, the run builds one line labelled Base Compensation with isTaxable false and no pay component. The tax step then treats the line as outside every income-tax rule, so the employee is paid with no tax withheld.

## Expected Behavior

Base pay is taxable income unless a policy says otherwise. A rule that selects lines by the isTaxable flag, or by pay-component mapping, must include base pay.

## Actual Behavior

buildLineItems() emits `isTaxable: false, payComponentId: null` for the fallback line. isTaxableForRule() returns false for it when the rule has no component mapping (flag false) and when it has a mapping (no component id), so taxableBase is 0 and no TAX line is created.

## Reproduction

Run the e2e `services/api/test/payroll-calculation-golden.e2e-spec.ts`: employee C has baseAmount 80000.00 and no components under an INCOME_TAX bracket rule. Expected tax per the independent oracle is 1,500.00 (5% of 30,000 over the illustrative 50,000 band edge); the run persists totalTaxes 0.00. Test: "DEFECT base-only compensation (no components) is taxed under an income-tax rule" (it.failing).

## Evidence

services/api/src/modules/payroll/payroll-run.service.ts buildLineItems (fallback line, isTaxable false); services/api/src/modules/tax-rules/tax-calculation.service.ts isTaxableForRule and resolveTaxableBase; services/api/test/payroll-calculation-golden.e2e-spec.ts. Slab values in the fixture are illustrative, not statutory.

## Root Cause

See Actual Behavior; the code path is named in Evidence.

## Impact

Silent under-withholding for any tenant whose employees carry base-only compensation. Reachable in production wherever compensation history is created without components. Money and compliance risk; no error is raised.

## Affected Areas

services/api/src/modules/payroll/payroll-run.service.ts, services/api/src/modules/tax-rules/tax-calculation.service.ts

## Proposed Resolution

Make the fallback line taxable (or carry an explicit per-tenant default), and add an exception when an income-tax rule exists and the taxable base is 0 for a positive-pay employee. Fix in WP-10.S3 together with annualised computation; golden fixture PK-T05 family must stay unchanged.

## Acceptance Criteria

The it.failing test named in Reproduction (where one exists) is flipped to a plain it and passes; golden fixtures PK-T01..T20 are unchanged.

## Regression Coverage

REG-753 and QA-PAYROLL-006. The it.failing test (where one existed) was flipped to a plain it.

## Dependencies

Fix is scheduled in WP-10.S3.

## Related Items

WP-10.S1 audit: docs/programs/dp-master/evidence/wp-10-s1-engine-audit.md (finding F1).

## Resolution

Fixed on branch `agent/dp-wp10-fix` (WP-10 defect-fix slice, schema-free), base `0c16383d`. `buildLineItems` now emits the fallback `Base Compensation` line with `isTaxable: true`. Income-tax rules that select lines by flag now see base pay. Deliberately not done: the proposed "exception when an income-tax rule exists and the taxable base is 0" is a new behaviour, not part of the defect, and is left for WP-10.S3 policy work.

**Owner-visible consequence (changes pay results for existing tenants).** Any employee whose active compensation has no component rows (base amount only) was paid with no income tax withheld by an income-tax rule that selects taxable lines by flag. From the next calculation of a draft run those employees get a TAX line on their payslip and a lower net pay; gross pay is unchanged. Employees with components are unaffected. Rules that map specific pay components still never match this line (it has no pay component), so such a rule continues to tax nothing for base-only employees; that is a configuration matter the tenant must resolve by giving the employee components. Persisted historical runs and payslips are not touched and are not recalculated; only runs calculated or recalculated after this change. Tenants should review base-only employees before their next payroll run. No statutory rate is asserted or changed (all rates stay UNVERIFIED).

## QA Retest

QA-PAYROLL-006 (automated: `payroll-calculation-golden.e2e-spec.ts`, employee C taxed 1,500.00 per the independent oracle). No browser retest.

## History

- 2026-12-20 — created from qa run at `37f3f6fe`.
- 2026-12-20 — FIXED on `agent/dp-wp10-fix`; REG-753, QA-PAYROLL-006.

<!-- GRAPH:BEGIN — generated by scripts/rebuild-backlog.mjs; edit the frontmatter, not this block -->

## Related

- Regression — REG-753 (see the regression register)

<!-- GRAPH:END -->
