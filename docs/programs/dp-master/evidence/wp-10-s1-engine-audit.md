# WP-10.S1 payroll engine audit and independent fixture baseline

Slice: WP-10.S1, schema impact NONE, base `37f3f6fe`. Evidence class: static code
reading of every calculation path, plus executed independent fixtures
(`services/api/src/modules/tax-rules/tax-calculation.golden.spec.ts`, 23 tests;
`services/api/test/payroll-calculation-golden.e2e-spec.ts`, real database).

Rates used anywhere in this slice are illustrative test parameters. No Pakistan
statutory value is asserted; see `wp-10-s1-source-register.md`.

## 1. Money conventions the engine actually uses

| Topic | Finding |
|---|---|
| Number type | `Prisma.Decimal` (decimal.js) end to end in the run, tax, time and proration paths. Floats appear only in payslip rendering and in bracket validation comparisons (`BUG-4799`). |
| Storage precision | line `amount` and all run-employee totals are `Decimal(12,2)`; line `rate` is `Decimal(12,4)`, `quantity` `Decimal(12,4)`; tax `employeeRate` is `Decimal(8,4)`. |
| Rounding | **There is no explicit rounding anywhere in the calculation.** Intermediate and line amounts are unrounded `Decimal` values; PostgreSQL rounds half away from zero when the row is written. This is the rule the fixtures encode. Only `PayrollExchangeRateService.convert` rounds explicitly (2 places) and the compensation formula language offers `ROUND`. A configurable per-policy rounding rule is S3 scope. |
| Currency | one currency per employee run row; foreign-currency lines are converted to a reporting currency with a per-run locked rate (rate 1 for same currency). Loans in another currency than payroll raise a 400. |
| Totals | `calculateTotals` exists twice (`payroll-run.service.ts` and `tax-calculation.service.ts`) with identical logic. The tax step recomputes the base totals from persisted (rounded) lines, so after calculation `netPay = gross + reimbursements - deductions - taxes` holds on persisted values (verified by the e2e invariant test). |
| Tenant scoping | every read in the audited paths filters `tenantId` from the authenticated user or an explicit argument (checked line by line below). |
| Logging | no payroll amount is written to a log in these paths; amounts go to `AuditService` snapshots and exception `details`, which are tenant data, not logs. |

## 2. Calculation path register

Each row names the code, the formula, rounding, and the verdict. "Fixture" is the
independent coverage added by this slice.

| # | Path | Where | Formula and inputs | Rounding | Verdict | Fixture |
|---|---|---|---|---|---|---|
| 1 | Gross: compensation lines | `payroll-run.service.ts` `buildLineItems` | one line per `EmployeeCompensationComponent.calculatedAmount`; if no components, one `Base Compensation` line of `baseAmount` | none (column rounds) | components path correct; fallback line is non-taxable (`BUG-4793`) | e2e A, C |
| 2 | Component amounts | `compensation-formula.service.ts` | expression language (MIN, MAX, ROUND, CEIL, FLOOR) over `Decimal` | explicit only through `ROUND` | correct; not changed | existing `compensation-formula.service.spec.ts` |
| 3 | Unpaid leave | `buildLeavePayrollInputs` | `baseAmount / periodCalendarDays * overlapCalendarDays` | none | ignores `LeaveRequest.totalDays`, half days and proration basis (`BUG-4795`) | PK-P01..P05, e2e B |
| 4 | No-show deduction | `buildTimePayrollInputs`, `resolveDailyRate` | `base / (30 or working days or calendar days) * absenceDays` | none | formula correct per basis; may double-count with path 3 (`BUG-4795`) | PK-P01..P05 |
| 5 | Overtime earning | `buildTimePayrollInputs` | `hourly = base / (stdDays * stdHours or calendarDays * stdHours); amount = hours * hourly * multiplier` | none | arithmetic correct; no cap, rounding or night premium (S5); line is `isTaxable false` so it is outside income tax (policy decision for S3, recorded in plan items) | PK-O01, PK-O02 |
| 6 | Overtime hours | `time-payroll-preparation.service.ts` `calculateOvertime` | `max(0, regularHours - threshold)` per attendance day | `Decimal` of ms / 3,600,000 | correct per day; no weekly or monthly caps (S5) | static |
| 7 | Claims | `buildClaimPayrollInputs` | `approvedAmount ?? amount` per unconsumed line approved before cutoff; REIMBURSEMENT | none | consumed by marking `payrollRunEmployeeId`; guarded `payrollRunEmployeeId null` on write, but the read is not locked (plan item P2) | `payroll-run.claim.spec.ts` (existing) |
| 8 | Business-trip allowances | `buildTadaPayrollInputs` | `allowance.amount` of unconsumed rows | none | same consumption pattern as claims (plan item P2) | static |
| 9 | Loans | `buildLoanPayrollInputs` | scheduled installments due on or before period end, DEDUCTION | none | correct; installment marked after run; currency mismatch rejected | `payroll-run.loan.spec.ts` (existing) |
| 10 | Manual adjustments | `buildAdjustmentPayrollInputs` | approved `PayrollAdjustment.amount` by category | none | correct; approval flow outside this slice | static |
| 11 | Benefits | `BenefitsService.resolvePayrollBenefits` | eligibility and contribution lines | per benefit service | not re-derived in S1; WP-34 owns | static |
| 12 | Totals | `calculateTotals` (x2) | see section 1 | none | correct; duplicated (plan item P3) | PK-TOT01, PK-TOT02, e2e invariant |
| 13 | Reporting-currency totals | `calculateDraftPayrollRun` | totals of converted lines | `convert` rounds 2 places | stale after tax (`BUG-4794`) | e2e A |
| 14 | Tax: rule selection | `tax-rule-resolver.service.ts` | every active rule effective on period end whose scope matches; assigned profile rule wins | n/a | overlapping same-type rules stack (`BUG-4797`) | static |
| 15 | Tax: taxable base | `isTaxableForRule`, `resolveTaxableBase` | sum of positive non-TAX, non-DEDUCTION lines that are mapped or flagged taxable; minus profile exemption, floored at 0 | none | deductions (unpaid leave, no-show) are not netted from the taxable base; policy question for S3, recorded as plan item P4 | e2e |
| 16 | Tax: methods ZERO, EXTERNAL, FIXED, PERCENTAGE, FORMULA | `calculateRuleAmounts` | as named; FORMULA accepts only `taxableBase * n[%] [+ m]` | none | matches the oracle | PK-T09, T10, T11, T15, T17, T18, T20 |
| 17 | Tax: BRACKET progressive and base-plus-excess | `calculateRuleAmounts`, `calculateBracketSide` | band is `[min, max)`; progressive sums every band; base-plus-excess uses the applied band fixed amount and `excessOver ?? min`; `minimumTax` and `maximumTax` clamp the employee side of the applied band only | none | matches the oracle including boundaries and clamps; employer side is never clamped | PK-T01..T08, T12, T13, T16 |
| 18 | Tax: profile composition | `calculateTaxesForPayrollRunEmployee` | `final = max(0, tax - credit + additionalTax)` | none | matches the oracle (credit larger than tax floors at 0) | PK-T14, T19 |
| 19 | Tax: annualisation, year-to-date, mid-year join or leave | not implemented | the engine is periodic (`calculationStrategy: 'PERIODIC'`); `previousEmployerTaxableIncome` is stored in the snapshot but never used in the amount | n/a | functional gap versus salaried annual-slab regimes (plan item P1, scheduled S3) | oracle annualised scenarios are S3 work |
| 20 | Tax: effective dating | resolver + bracket include | rule-level dates honoured; bracket-level dates ignored (`BUG-4798`) | n/a | gap | static |
| 21 | Employer contributions | tax rules with `employerRate` or `fixedEmployerAmount` | EMPLOYER_CONTRIBUTION lines | none | arithmetic correct; excluded from cost allocation (`BUG-4796`) | PK-T09, T16 |
| 22 | Cost allocation | `payroll-cost-allocation.service.ts` | percentage of `gross + employerContributions` taken before the tax step | `convert` | see `BUG-4796` | static |
| 23 | Payslip rendering | `payslips.service.ts` | `Number()` over stored Decimals | JS double | display only, see `BUG-4799` | static |

Tenant isolation spot checks: `calculateDraftPayrollRun`, `calculateTaxesForRun`,
`calculateTaxesForPayrollRunEmployee`, every `build*PayrollInputs` method, the
tax resolver and the totals recompute all carry `tenantId` in their `where`
clauses. The pre-existing `payroll-cross-tenant.e2e-spec.ts` covers the HTTP
surface. No new finding.

## 3. Findings and classification

| Key | Record | Severity | Classification | Scheduled in |
|---|---|---|---|---|
| F1 | BUG-4793 | HIGH | FIX_NOW | S3 (taxable base and annualisation) |
| F2 | BUG-4794 | MEDIUM | FIX_NOW | S3 |
| F3 | BUG-4795 | MEDIUM | FIX_NOW | S5 (approved inputs, leave and time) |
| F4 | BUG-4796 | LOW | PLAN_REQUIRED | S4 and S8 |
| F5 | BUG-4797 | MEDIUM | FIX_NOW | S2 (versioned policies) |
| F6 | BUG-4798 | LOW | FIX_NOW | S2 |
| F7 | BUG-4799 | LOW | PLAN_REQUIRED | S7 |

Plan items without a bug record (a functional gap or a decision, not a defect):

* P1 annualised tax, year-to-date true-up, mid-year join or leave: S3.
* P2 claim, trip-allowance and time-input consumption reads the unconsumed rows
  first and marks them after the employee's lines are written; the writes are
  guarded `payrollRunEmployeeId: null` but the count is not checked, so two runs
  for overlapping periods could both include a line. Needs a transactional claim
  with a count assertion: S5 (approved inputs applied exactly once).
* P3 one shared `calculateTotals`: S3 with F2.
* P4 whether unpaid-leave and no-show deductions reduce the taxable base, and
  whether overtime is taxable by default, are tax-policy decisions for the
  reviewer named in D-WP10-01; the engine must make them explicit per policy (S3).
* P5 explicit, configurable rounding rule per policy and currency: S3.

Accepted risk: none. Nothing was classified `ACCEPTED_RISK`.

## 4. Independent fixtures

* Oracle: `services/api/test/fixtures/payroll-golden/independent-oracle.cjs`,
  BigInt rationals, imports nothing from the engine, Prisma or decimal.js.
* Fixtures: `payroll-golden.fixtures.json`, 20 tax and contribution scenarios
  (all five engine methods, band edges, clamps, profile credit and exemption,
  four-decimal rate, half-up boundaries), 5 proration scenarios, 2 overtime
  scenarios, 2 totals scenarios. Each carries a one-line hand derivation.
* Hand verification: PK-T03 5% x 25,250.55 = 1,262.5275; PK-T05 2,500 + 15% x
  85,000.99 = 15,250.1485; PK-T07 42,500 + 30% x 112,345.67 = 76,203.701; PK-T09
  8.5% x 123,456.78 = 10,493.8263 and 12.25% x 123,456.78 = 15,123.45555; PK-T16
  1,000 + 1,700.0198 = 2,700.0198; PK-TOT02 three 10.005 deductions persist as
  10.01 each and the three lines sum to 30.03 whereas rounding the unrounded sum
  would give 30.02, which is why the invariant is asserted on persisted lines.
* Engine versus oracle: the unit spec feeds the engine's pure
  `calculateRuleAmounts` and compares exact decimal strings; the e2e drives the
  real HTTP calculate route against a database and compares persisted rows.

## 5. Result of the audit for downstream slices

The tax and contribution arithmetic (paths 16 to 18, 21) is correct on every
independent fixture, so S2 may migrate existing `TaxRule` rows as version 1 and
keep PK-T01..T20 as the "results unchanged" golden. The defects are in what
feeds the arithmetic (taxable base, deductions, leave days) and in totals
reported after it, which is where S3 and S5 must spend their effort.

## 6. Decisions adopted and owner-gated items

* D-WP10-01 (owner-gated, open): who supplies or verifies current Pakistan
  statutory rates. Adopted default: the owner nominates a qualified reviewer;
  S2 to S9 continue with DRAFT policies and illustrative fixtures until reviewed.
  Not a blocker for unrelated work. Nothing in this slice asserts a statutory
  value as verified.
* D-WP10-02 (adopted, reversible): rounding is recorded as "2 decimal places,
  half away from zero at persistence" for fixtures until S3 makes it a per-policy
  setting; the oracle states the rule in its header.
* D-WP10-03 (adopted): defects that are proven by a database test are kept as
  `it.failing` tests that assert the correct behaviour, so the slice that fixes
  one sees an unexpectedly-passing test and flips it, instead of the defect
  living only in a record.

## 7. Where S2 stops

WP-10.S2 needs `StatutoryPolicy`, `StatutoryPolicyVersion` and a `TaxRule` link
(schema impact EXPAND, single schema writer). It was not started in this branch.

## 8. Fix status (branch agent/dp-wp10-fix)

F1 BUG-4793, F2 BUG-4794, F3 BUG-4795 and F6 BUG-4798 are FIXED schema-free on
`agent/dp-wp10-fix` (REG-753..REG-756, QA-PAYROLL-006..009); the three
`it.failing` tests are plain tests. F4 BUG-4796, F5 BUG-4797 and F7 BUG-4799 are
untouched. Decisions adopted (reversible): base pay is taxable; reporting totals
are recomputed from persisted lines with the run's locked rate; unpaid leave uses
approved totalDays, pro-rated by calendar overlap across a period boundary, priced
on the time-payroll proration basis; bracket dates are evaluated at the period end,
inclusive. Pay-result changes for existing tenants are recorded in each bug record.
