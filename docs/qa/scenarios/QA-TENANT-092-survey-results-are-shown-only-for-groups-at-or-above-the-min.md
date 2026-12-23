---
SCENARIO_ID: QA-TENANT-092
aliases: [QA-TENANT-092]
TITLE: Survey results are shown only for groups at or above the minimum and never per person
AREA: surveys
MODULE: services/api/src/modules/surveys
TYPE: SECURITY
RISK: HIGH
AUTOMATION_STATUS: AUTOMATED
TEST_REFERENCE: services/api/test/surveys.e2e-spec.ts
RELATED_BUGS: []
RELATED_REGRESSIONS: []
LAST_RUN: 2026-12-23
LAST_RESULT: PASS
CREATED_AT: 2026-12-23
UPDATED_AT: 2026-12-23
---

# QA-TENANT-092 — Survey results are shown only for groups at or above the minimum and never per person

## Preconditions

A tenant with WORK_MANAGEMENT and the minimum set to 3, an HR actor, a manager and seven people across two departments, a second tenant.

## Steps

1. HR creates and opens an anonymous survey with a department cut; people answer, each once; a second answer from the same person is tried.
2. A manager and an employee ask for results; HR asks while the survey is open.
3. HR closes it and reads results with groups above and below the minimum; the minimum is raised and results read again.
4. HR reminds twice inside 24 hours; the answered people are checked against the reminder recipients.

## Expected Result

A second answer is 409; the stored answer has no user id and the participation row has no answer or timestamp; manager and employee are 403 and results while open are 409; a question or department group under the minimum is suppressed and a remainder smaller than the minimum hides the next smallest group too, so subtracting cuts reveals nothing; the tenant minimum can only raise the threshold and never below 3; the second reminder is 429 and reminders reach only people who have not answered; every write is audited without answers; the 13 recorded mutations of threshold, suppression, close, once-only, identity, department, audience, reminder and tenant rules each fail this suite (unit or API e2e).

## Notes

Created 2026-12-23 at `7e58c088`.
