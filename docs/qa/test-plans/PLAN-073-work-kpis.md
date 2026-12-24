---
PLAN_ID: PLAN-073
aliases: [PLAN-073]
TITLE: KPI definitions, the controlled-expression engine, KPI assignment and measurement sources
AREA: work-kpis
STATUS: CURRENT
MODULES: [services/api/src/modules/work-intelligence, services/api/src/common/expression]
RISK: HIGH
COVERAGE_UNIT: GAP
COVERAGE_API: GAP
COVERAGE_DATABASE: GAP
COVERAGE_INTEGRATION: GAP
COVERAGE_E2E: GAP
COVERAGE_BROWSER: GAP
COVERAGE_SECURITY: GAP
COVERAGE_PERFORMANCE: GAP
RELATED_BUGS: []
RELATED_REGRESSIONS: []
CREATED_AT: 2026-12-23
UPDATED_AT: 2026-12-23
VERIFIED_AGAINST_SHA: 3157c2e8
---

# PLAN-073 — KPI definitions and the controlled-expression engine

## Scope

KPI definitions (`/kpi/definitions`, `/kpi/metrics`, `/kpi/formulas/check`) and the controlled-expression engine in `services/api/src/common/expression` (WP-31.S1). A definition carries a name and a sensitivity; every changeable property lives on an immutable-once-published version (draft, published, retired). Formulas are a typed AST over an allow-list derived from the reporting metric registry. Screen `/work/kpis`. WP-31.S2 adds assignment: a scorecard is the set of KPIs an employee carries for a dated window (`/kpi/assignments`, `/kpi/scorecards`, `/kpi/eligibility`), each row pinning the published version with a weight and a threshold/target/stretch band; weights total 100, windows never overlap, a change starts a new window. Screen `/work/kpi-assignments`. WP-31.S3 adds measurement sources (`/kpi/sources`): a version read from a source (`MEASUREMENT_SOURCE`) is bound to one approved work, quality or utilization source with the evidence that may count, a minimum sample size and explicit complexity or capacity normalization, and a measurement returns the evidence for a person and period, or Not available with a typed reason. Screen `/work/kpi-measurement`. Excludes scoring, snapshots, corrections and formula evaluation over reporting metrics (WP-31.S4 onward); preview evaluates caller-supplied sample values only.

## Risks

1. A formula reaching code execution or the prototype chain. 2. A missing input or zero divisor silently becoming zero. 3. A published version edited in place so a past period cannot be explained. 4. A unit error (minutes plus a headcount) discovered after publication. 5. Financial definitions visible or editable without the project-costs privilege or the work-intelligence entitlement. 6. Private telemetry (desktop) offered as a performance measure. 7. A draft or archived definition visible to employees; cross-tenant reads and writes.

## Preconditions

Tenant with WORK_MANAGEMENT; keys kpi.read and kpi.manage (every role reads, HR and the administrators manage); financial definitions additionally need project-costs read or manage and WORK_INTELLIGENCE.

## Test Types

UNIT (expression engine 63 tests including a seeded property generator, catalogue and rules, role reach on the nine roles, entitlement tier, web helpers); API e2e on a real database (kpi-definitions.e2e-spec, 36 tests); permission propagation backfill; BROWSER_E2E Flow AY on the isolated stack. fast-check is only a transitive dev dependency, so the property tests use a seeded generator rather than a new declared dependency.

## Data Requirements

Every test creates the tenants, people and definitions it asserts on and removes exactly those rows; the browser flow names every record with its run id and restores the tenant plan.

## Security Cases

Cross-tenant 404 on every route; financial definitions 404 for callers without project-costs read, counted but not named in the list, refused at write (403) without project-costs manage and refused where the plan lacks work intelligence; employees get 403 on every write and never see drafts or archived definitions; prototype keys, homoglyphs, template literals, statements, deep nesting and oversize formulas are refused or saved only as a non-publishable draft; unknown fields are 400.

## Negative Cases

Duplicate name however spelled; empty name or formula; unit mismatch inside a formula and between formula and declared unit; unknown or desktop metric; comparison used as a number; bad dates and sample sizes; second open draft; edit after publish; publish twice at once.

## State Transitions

Version DRAFT to PUBLISHED to RETIRED, never back; a published version is never written; one open draft per definition; definition active and archived (restored); first draft cannot be discarded.

## Integration Cases

The metric catalogue is derived from the reporting registry and excludes desktop sources and RESTRICTED metrics; evaluation reads no tenant data, so it cannot widen a caller's row-level reach.

## Browser Cases

Flow AY: HR creates a KPI with a reason for every refusal and publishes it, tries sample values (zero divisor and missing value read Not available, never zero), publishes a second version that retires the first untouched; the employee reads the published definition, sees no draft and cannot write; widths 390, 768 and 1280 with axe, twice, for the employee, manager and HR, no console errors.

## Assignment cases (WP-31.S2)

Weights must total 100 in hundredths; no start in the past; no overlapping windows (explicit replace ends the earlier one the day before, cancels a later one); pinned version never changes; eligibility by level, team or work profile; bulk saves count out-of-reach people without naming them; financial assignments need project-costs; employees see only their own non-financial assignments; concurrent saves leave one window. API e2e kpi-assignments (25 tests), rules unit spec, role reach on the nine roles, backfill, Flow BA.

## Measurement cases (WP-31.S3)

Only registry sources bind; private telemetry, captured content, window titles and protected attributes are refused by name; recorded evidence cannot be required to be verified; a binding is written only on a draft, copied onto the next draft and never changed once published; a missing, retired or too-weak source and a sample below the minimum read Not available with a typed reason and no value (never zero), and exactly the minimum is available; the complexity weights and capacity hours applied are returned beside the value; reviews by the person themselves never count; a result has no score, total or rank; a person reads only their own non-financial results, an assigner only inside their reach. API e2e kpi-sources, registry and arithmetic unit specs, role reach on the nine roles, Flow BB.

## Regression Links

QA-TENANT-096, QA-TENANT-097, QA-TENANT-100, QA-TENANT-101, QA-TENANT-102 and QA-TENANT-103.

<!-- GRAPH:BEGIN — generated by scripts/rebuild-qa.mjs; edit the frontmatter, not this block -->

## Related

- Scenarios — [[QA-TENANT-096]], [[QA-TENANT-097]], [[QA-TENANT-100]], [[QA-TENANT-101]], [[QA-TENANT-102]], [[QA-TENANT-103]]

<!-- GRAPH:END -->
