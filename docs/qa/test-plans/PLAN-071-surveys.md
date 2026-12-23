---
PLAN_ID: PLAN-071
aliases: [PLAN-071]
TITLE: Surveys and pulse checks with anonymity thresholds
AREA: surveys
STATUS: CURRENT
MODULES: [services/api/src/modules/surveys]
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
VERIFIED_AGAINST_SHA: 7e58c088
---

# PLAN-071 — Surveys and pulse checks with anonymity thresholds

## Scope

Surveys and pulse checks (`/surveys`): HR drafts a survey or a one to three question pulse, addresses it to everyone, a department, a team or a role, opens it, reminds the people who have not answered, closes it and reads combined results; employees answer once. Anonymous mode stores no user id with an answer; confidential mode stores it so the employee can review their own answers, and says so. Results are released only after close, only as aggregates, and groups smaller than the tenant minimum (default 5, never below 3) are suppressed, including by cross-filtering. Excludes per-person answer views for anyone but the respondent, exports, scoring and branching. Screen `/surveys` (WP-13.S8).

Default decisions, recorded here and reversible: results only after close and a closed survey is never reopened; the tenant minimum is a floor of 3 and applies to a survey from its open (snapshot) or the current tenant setting, whichever is larger; the department cut is stored only when the survey asks for it; the slice is sold with work management until a dedicated plan key is an owner decision; anonymity is stated honestly, as limited by the minimum group size, never as a guarantee.

## Risks

1. An answer linked to a person in anonymous mode, by a column, a timestamp or the audit log. 2. A small group's answers readable, directly or by differencing two cuts. 3. A person answering twice. 4. Results read while the survey is open. 5. A manager or HR reading one person's answers. 6. Reminders reaching people who have answered, or sent faster than the throttle. 7. A survey readable or answerable outside its audience or tenant.

## Preconditions

Tenant with WORK_MANAGEMENT; surveys.read and surveys.respond for every employee-facing role and surveys.manage and surveys.results for HR, granted through the matrix; the tenant minimum set to 3 in the API suite; HR, a manager, seven people in two departments and an outsider in another tenant.

## Test Types

UNIT (statements, threshold, reminder throttle, answer validation, complementary suppression, results building, web payload helpers, role reach on the nine roles); API e2e on a real database (surveys.e2e-spec, 16 tests, 13 mutations killed, 1 equivalent mutant noted); permission propagation backfill; BROWSER_E2E Flow AW on the isolated stack.

## Data Requirements

Every test creates the tenants, people and surveys it asserts on and removes exactly those rows; the browser flow titles every survey with its run id and deletes only those.

## Security Cases

Cross-tenant 404 on get, manage get, update, open, close, remind and results; an employee and a manager get 403 on every manage and results route; an unauthenticated call is 401; a tenant id in a body is 400; a survey outside the caller's audience is 404; the participation row and the answer row share no key or timestamp; the audit log carries no answers.

## Negative Cases

No questions, too many questions, a choice question with fewer than two options, an answer to an unknown question, a missing required answer, an audience naming another tenant's department, answering twice, answering a draft or closed survey, results while open, a second reminder inside 24 hours, a minimum below 3.

## State Transitions

Survey DRAFT to OPEN to CLOSED (final); only a draft is editable; answers only while open; results only when closed. A reminder is allowed only while open and at most once in 24 hours.

## Integration Cases

Opening and reminding enqueue notifications in the same transaction as the state change; two reminders racing claim the throttle once; two answers racing from one person create one response.

## Browser Cases

Flow AW (5 tests): HR builds an anonymous survey with a reason for each refusal and opens it; the employee is told it is anonymous, answers once and the stored answer carries no identity; the manager cannot read results, HR closes it and is shown nothing under the minimum; a confidential survey says identity is kept and shows the employee their own answers; widths 390, 768 and 1280 with axe, twice, for employee, HR and admin, no console errors. Run twice in a row.

## Regression Links

QA-TENANT-092, QA-TENANT-093.