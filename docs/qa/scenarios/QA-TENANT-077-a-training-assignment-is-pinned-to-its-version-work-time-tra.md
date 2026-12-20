---
SCENARIO_ID: QA-TENANT-077
aliases: [QA-TENANT-077]
TITLE: A training assignment is pinned to its version, work-time training needs another person's approval and is recognised once, rules and reminders run exactly once, and everything is tenant- and reach-scoped
AREA: work-training
MODULE: services/api/src/modules/work-intelligence
TYPE: E2E
RISK: HIGH
AUTOMATION_STATUS: AUTOMATED
TEST_REFERENCE: services/api/test/training-assignments.e2e-spec.ts
RELATED_BUGS: []
RELATED_REGRESSIONS: []
LAST_RUN: 2026-12-20
LAST_RESULT: PASS
CREATED_AT: 2026-12-20
UPDATED_AT: 2026-12-20
---

# QA-TENANT-077 — A training assignment is pinned to its version, work-time training needs another person's approval and is recognised once, rules and reminders run exactly once, and everything is tenant- and reach-scoped

## Preconditions

One tenant with a published course (two content items) and people mia (training.assign, employees WRITE at tenant level), lim (training.assign, employee scope only herself), sam (an assigner who is also an employee), ana, bo, cy, dee (employees with training.read), hana (HR, manages the catalogue); a second tenant with its own assigner and course. WORK_MANAGEMENT entitled.

## Steps

1. mia assigns the course to ana with a due date and mandatory; a second assignment of the same course is skipped; hana publishes v2; ana still reads v1. A body carrying tenantId or status, a malformed or non-existent calendar date and an empty list are refused. ana, lim and the other tenant try to assign, list or approve; the other tenant also tries its own course on this tenant's person.
2. ana starts, is refused a submit with no evidence, marks both items done, submits, and cannot submit or start again; bo cannot read or act on ana's assignment.
3. mia assigns work-time training to cy; cy submits without minutes (refused) then with 90 minutes; cy, lim and the other tenant try to approve; mia sends it back with and without a reason, cy resubmits, mia approves, and approves again; two approvals race on a second assignment. sam submits his own work-time training and tries to approve and reject it.
4. mia creates rules (no audience is refused; another tenant's course is refused), applies a role rule and a level-plus-joiner-window rule on a fixed clock, applies them again, completes the assignment and applies again, then archives a rule.
5. Four assignments with due dates 4 days out, 3 days out, today and yesterday on the clock 2026-12-10 12:00Z are swept, swept again and swept a day later; the overdue filter is read by mia and by lim; completed assignments are swept.

## Expected Result

An assignment is pinned to the published version at the time it was made: v2 does not change it. A repeat assignment is a skipped result naming the existing assignment, never a second row. tenantId and status in a body are 400; 2026-02-30 is 400 TRAINING_INVALID_DATE; a person without training.assign is 403 on assign, list, approve and rules; lim, who reaches only herself, and the other tenant get 404 for anyone else's person or assignment and nothing is written. Without evidence a submit is 400 TRAINING_EVIDENCE_REQUIRED; with every item done it completes and a second submit or start is 409; work-time training always requires approval and minutes (400 TRAINING_MINUTES_REQUIRED). Approval by the employee is 403 (and 403 TRAINING_SELF_APPROVAL for an assigner on his own submission); send-back needs a reason, returns the assignment to IN_PROGRESS with the reason visible, and approval completes it and creates exactly one training entry: INTERVAL, VERIFIED, source SUPERVISOR, dedupe key training-assignment:<id>, reviewed by the approver, 90 minutes between start and end. A second approval is 409 and a race has one 201 and one 409 with one entry. A rule assigns each matching person exactly once, ever, with due = clock + dueInDays (2026-12-17 for 7 days from 2026-12-10), never to someone hired before the joiner window, and an archived rule assigns nobody. Reminders: 4 days out sends none, 3 days DUE_SOON, today DUE_TODAY, yesterday OVERDUE; a second sweep sends none; a day later exactly the two new stages; a completed assignment gets none. Overdue lists only open assignments past their due day inside the caller's reach.

## Notes

Created 2026-12-20. Automated in `services/api/test/training-assignments.e2e-spec.ts` (25 tests) with 12 mutations proven applied and killed (self-approval check removed, work time not forced to need approval, no contribution entry on approval, tenant dropped from the reach where, employee scope ignored, duplicate open assignment allowed, evidence document ownership unchecked, approval not guarded on the current status, due-soon window off by one, reminder row never recorded, joiner window inverted; the first run also let two survive, closed by a cross-tenant own-course assertion and a concurrent-approval test). A relation filter of an empty object on a tenant-wide scope returned nothing inside an OR, found by the first run and closed by spelling the tenant out. A due date that matched the shape but was not a day (2026-02-30) reached the database and is now refused. Browser coverage: Flow AG, recorded in PLAN-062.

<!-- GRAPH:BEGIN — generated by scripts/rebuild-qa.mjs; edit the frontmatter, not this block -->

## Related

- Test plan — [[PLAN-062]]

<!-- GRAPH:END -->
