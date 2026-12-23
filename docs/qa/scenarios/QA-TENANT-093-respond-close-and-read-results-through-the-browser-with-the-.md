---
SCENARIO_ID: QA-TENANT-093
aliases: [QA-TENANT-093]
TITLE: Respond, close and read results through the browser with the identity statement
AREA: surveys
MODULE: services/api/src/modules/surveys
TYPE: BROWSER_E2E
RISK: HIGH
AUTOMATION_STATUS: AUTOMATED
TEST_REFERENCE: e2e/tests/flow-aw-surveys.spec.ts
RELATED_BUGS: []
RELATED_REGRESSIONS: []
LAST_RUN: 2026-12-23
LAST_RESULT: PASS
CREATED_AT: 2026-12-23
UPDATED_AT: 2026-12-23
---

# QA-TENANT-093 — Respond, close and read results through the browser with the identity statement

## Preconditions

The isolated stack with the tenant web app, an HR user, an employee, a manager and an admin on the Growth plan.

## Steps

1. HR builds a survey, with a reason shown for each refused save, and opens it.
2. The employee opens it, reads the identity statement, answers and is refused a second answer.
3. The manager tries the results; HR closes the survey and reads results under the minimum.
4. A confidential survey is answered and the employee reviews their own answers.
5. Employee, HR and admin load /surveys at 390, 768 and 1280 with axe, twice.

## Expected Result

The statement says anonymous or confidential and names its limit; the answer is stored with no respondent id in anonymous mode and with one in confidential mode, and HR cannot see it either way; results under the minimum show suppression, not numbers; no axe violation and no console error at any width, on two consecutive runs.

## Notes

Created 2026-12-23 at `7e58c088`.
