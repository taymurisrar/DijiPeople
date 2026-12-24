---
SCENARIO_ID: QA-TENANT-103
aliases: [QA-TENANT-103]
TITLE: Bind a KPI to a source and read its measured evidence through the browser
AREA: work-kpis
MODULE: services/api/src/modules/work-intelligence
TYPE: BROWSER_E2E
RISK: MEDIUM
AUTOMATION_STATUS: AUTOMATED
TEST_REFERENCE: e2e/tests/flow-bb-kpi-measurement.spec.ts
RELATED_BUGS: []
RELATED_REGRESSIONS: []
LAST_RUN: 
LAST_RESULT: NOT_RUN
CREATED_AT: 2026-12-24
UPDATED_AT: 2026-12-24
---

# QA-TENANT-103 — Bind a KPI to a source and read its measured evidence through the browser

## Preconditions

The isolated GUI stack (docs/development/work-gui-stack.md) on a throwaway UTF-8 database, enterprise plan, HR and employee sessions, a draft KPI that is read from a source.

## Steps

1. HR opens KPI measurement, chooses the KPI and the source Work items completed, and saves with no minimum. 2. Enters a minimum of 3 and a weight for a work type, and saves. 3. Publishes the KPI, assigns it, and records two completed items; HR chooses the employee. 4. Records a third item and reloads. 5. The employee opens the page and tries a direct binding write and a look at someone else's result. 6. Widths 390, 768, 1280 with axe, twice, for each role.

## Expected Result

The missing minimum is refused on screen before any request and nothing is stored; the saved binding holds the source, the minimum, the recorded-evidence requirement and the weight. With two items the row reads Not available with Too few observations and 2 of at least 3, never 0; with the third it shows the weighted value, 3 of at least 3, the weight applied and a Recorded label. The employee sees only their own row and no employee picker or source panel; a direct binding write is 403, a look at another person's result is 404. No sideways scroll, no critical or serious axe violation at any width, twice, and no console error.

## Notes

Created 2026-12-24. Browser coverage is Flow BB.
