---
PLAN_ID: PLAN-074
aliases: [PLAN-074]
TITLE: Service cases: routing, SLA clock, comments and attachments
AREA: service-cases
STATUS: CURRENT
MODULES: [services/api/src/modules/service-cases]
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
VERIFIED_AGAINST_SHA: 40e3c811
---

# PLAN-074 — Service cases: routing, SLA clock, comments and attachments

## Scope

Service cases (`/service-cases`, WP-13.S5): a submitted service request becomes a numbered case, routed to a queue (the type's route, else the default queue, else unrouted), tracked against an SLA clock, commented on, given files and resolved. The requester sees their own cases; a handler sees the cases of the queues they belong to; a manager shapes queues, members and routes, sees every case and re-queues. Excludes confidential cases (WP-13.S6), the knowledge base and surveys, the platform support-case tables (not shared), and approval gating by the workflow a type names (S5 records the workflow id on the case; no step is executed).

Default decisions, recorded here and reversible: the clock is business time on the tenant's default holiday calendar (zone, weekend days, holidays) and the queue's working hours, computed on the server only; it pauses while the case waits on the requester and resumes when they answer; resolving stops it and a reopen restarts it with the minutes already used; escalation levels are the existing sla module's levels and notify the queue's leads (all members when there is no lead); case files are Document rows with no link and no public route, readable only through the case; the slice is sold with work management until a dedicated plan key is an owner decision.

## Risks

1. An internal note, internal file, routing detail or handler name reaching the requester. 2. A handler reading or acting on a case outside their queues, or on one they raised themselves. 3. A clock that drifts across pause, resume, weekends and holidays. 4. A breach or escalation notified twice, or lost with the transaction. 5. A case file reachable through the generic documents routes or another case. 6. Two submissions taking the same case number. 7. A case acted on after it is closed or cancelled.

## Preconditions

Tenant with WORK_MANAGEMENT; service-cases.read and .respond for every employee-facing role, .handle for HR, payroll and the administrators, .manage for HR and the administrators, through the matrix; a default holiday calendar; an SLA policy with an enabled RECORD rule and one escalation level; seeded notification events.

## Test Types

UNIT (status transitions, business calendar and clock arithmetic, escalation levels, role reach on the nine roles, the documents route refusing case files); API e2e on a real database (service-cases.e2e-spec, 12 tests, 17 mutations killed); permission propagation backfill; BROWSER_E2E Flow AZ on the isolated stack.

## Data Requirements

Every test creates the tenants, people, calendar, policy, queues, items and cases it asserts on and removes exactly those rows; the browser flow names every item, type and queue with its run id and deletes only those.

## Security Cases

Cross-tenant 404 on case, queue, member and route; a handler outside the queue gets 404 and an employee 403 on every handler route; an internal comment and file are absent from the requester's payload and download; a handler cannot open or act on their own case; a queue member from another tenant is refused; the generic documents download is refused for a case file without service-cases.manage.

## Negative Cases

Resolving without a note; claiming a claimed or closed case; assigning to someone outside the queue; confirming twice; commenting on a closed case; a working day that ends before it starts; a duplicate queue name; a person listed twice.

## State Transitions

OPEN to IN_PROGRESS to PENDING_REQUESTER and back; to RESOLVED, then CLOSED by the requester or back to IN_PROGRESS on reopen; any live status to CANCELLED with the request. The clock: RUNNING, PAUSED, RUNNING, STOPPED, RUNNING again on reopen.

## Integration Cases

Submission creates the request and the case in one transaction. Cancelling the request cancels the case and stops its clock. The sweep breaches once and escalates once per level and a second pass does nothing; the notification is written in the claiming transaction and mirrored in the sla module's tracking and event log.

## Browser Cases

Flow AZ (4 tests): HR creates the default queue with a reason for a bad working day; the employee's request becomes a case; HR takes it, replies, writes an internal note, waits for the requester and resolves; the employee sees the reply and not the note, answers, and confirms; the manager is refused the queue and the case; widths 390, 768, 1280 with axe, twice, for employee, HR and admin, no console errors.

## Regression Links

QA-TENANT-098, QA-TENANT-099.

<!-- GRAPH:BEGIN — generated by scripts/rebuild-qa.mjs; edit the frontmatter, not this block -->

## Related

- Scenarios — [[QA-TENANT-098]], [[QA-TENANT-099]]

<!-- GRAPH:END -->
