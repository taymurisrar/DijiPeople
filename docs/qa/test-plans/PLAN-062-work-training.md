---
PLAN_ID: PLAN-062
aliases: [PLAN-062]
TITLE: Work training catalogue and assignments
AREA: work-training
STATUS: CURRENT
MODULES: [services/api/src/modules/work-intelligence]
RISK: MEDIUM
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
CREATED_AT: 2026-12-20
UPDATED_AT: 2026-12-20
VERIFIED_AGAINST_SHA: a12c6f99
---

# PLAN-062 — Work training catalogue and assignments

## Scope

The training catalogue (`/training/courses`): courses, immutable versions, content references (a document of the documents module, a video link or an https link), audience targeting by role, level, team and site, skill outcomes linked to the skill catalogue, archive and restore. Screens `/work/training` and `/work/training/:id` in the work-intelligence module (WP-12.S3). Also (WP-12.S4) assignments pinned to a version (`/training/assignments`), self-reported progress, submission and approval, mandatory and work-time training with recognition in the contribution ledger, auto-assignment rules (`/training/rules`) and due-soon, due-today and overdue reminders (a sweep with durable workflow enqueue, event `training.assignment.reminder`); screen `/work/training/assignments`. Also (WP-12.S5) one quiz per course (`/training/quizzes`, taking and history under `/training/assignments/:id/quiz`), graded on the server with no partial credit, a pass gating assignment submission, attempts kept; Flow AN. Excludes certifications (S6, PLAN-063) and employee file access through the documents module (the course lists the document reference; opening it follows the documents module rules).

## Risks

1. A hidden course leaking through list, search or id. 2. A published version changing under an assignment. 3. A foreign tenant course, document, level, team, site or skill read or referenced. 4. An unsafe link opened by every assignee. 5. A client setting the published pointer, tenant or status. 6. A null audience array hiding an open course. 7. Authoring open to employees.

## Preconditions

Tenant with WORK_MANAGEMENT; demo roles employee, manager, hr, admin; keys training.read and training.manage granted by the matrix (existing tenants through bootstrapTenantRbac, covered by permission-propagation). Decisions recorded: D-12.2 reuse WORK_MANAGEMENT for training; a dedicated learning feature key is a commercial (D04) decision, owner-gated and not made here. D-12.3 audience dimensions are alternatives and an empty audience is everyone. D-12.4 a revision is a copy of the newest version and only one draft may be open. D-12.5 training time counts as work time only when the assignment is marked work-time, the employee states the minutes and someone other than the employee approves; it is never a rating input. D-12.6 progress is self-reported and never timed. D-12.7 one open assignment per person and course; a rule assigns each person exactly once, ever. D-12.8 reminders are in-app through the notification catalogue, one per stage per assignment, read in the tenant zone.

## Test Types

UNIT (training-audience, role reach on the nine system roles, entitlement tiers, web helpers); API e2e on a real database (training-courses.e2e-spec, 14 tests, 10 mutations killed; permission-propagation existing-tenant backfill); tenant-erasure order spec; BROWSER_E2E (Flow AF, 6 tests, isolated stack, twice consecutively). S4: API e2e training-assignments.e2e-spec (25 tests, 12 mutations killed, fixed-clock reminder and rule arithmetic), training-dates and role-reach units, web helpers, workflow-registry and notification catalogue invariants; BROWSER_E2E Flow AG. S5: API e2e training-quizzes.e2e-spec (12 tests, 12 mutations killed), grading arithmetic unit spec, web helper spec; BROWSER_E2E Flow AN. No load test.

## Data Requirements

Every test creates the tenants, people, levels, teams, site, documents and courses it asserts on and removes exactly those rows in afterAll, reporting cleanup failures. Flow AF tags rows with RUN. No credentials.

## Security Cases

Cross-tenant 404 on read, edit, version, archive and publish; another tenant document, level, team, site or skill refused as a reference; employee and manager writes 403; anonymous 401; unknown request fields (tenantId, publishedVersionId) 400; the employee payload never carries the audience definition; hidden courses answer exactly as a missing id.

## Negative Cases

Duplicate title; empty title; http, javascript or credentialed link; document with a link or link with a document; archived or unknown skill; target level beyond the scale; unknown audience reference; publishing with no content; publishing after a referenced document was archived; editing a published version; a second open draft; revising or publishing an archived course; repeated archive.

## State Transitions

Course active, archived, restored. Version draft then published (never back); the course points at its newest published version; a draft is copied from the newest version.

## Integration Cases

None external. The documents module is only read for existence, tenant and archive state. An audit row with before and after is asserted for create, publish, revise, edit draft.

## Browser Cases

Flow AF passed on the isolated stack on two consecutive runs: HR authors a course (empty title and plain http link refused), publishes v1, revises it into v2 and publishes it with v1 untouched; the employee sees the course with no authoring controls; a course for another audience is not listed for the employee and is 404 by id; archive and restore; training list and course pages at 390, 768 and 1280 px for HR and the employee, twice each, with no horizontal overflow, no critical or serious axe violations and no console errors. The manager page and a keyboard-only pass were not audited separately.

## Regression Links

Scenario QA-TENANT-076. No REG entry: no defect in delivered code was found. During build the first API e2e run found that an audience array left unspecified on create was stored as NULL, which the open-audience filter did not match; the columns now default to an empty array.

## Related

- Scenarios — [[QA-TENANT-076]]

<!-- GRAPH:END -->

<!-- GRAPH:BEGIN — generated by scripts/rebuild-qa.mjs; edit the frontmatter, not this block -->

## Related

- Scenarios — [[QA-TENANT-076]], [[QA-TENANT-077]], [[QA-TENANT-079]]

<!-- GRAPH:END -->
