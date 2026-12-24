---
PLAN_ID: PLAN-058
aliases: [PLAN-058]
TITLE: Work management: blockers, routing, downtime, capacity and the operations center
AREA: work-management
STATUS: CURRENT
MODULES: [services/api/src/modules/work-items, services/api/src/modules/work-intelligence, services/api/src/modules/work-operations]
RISK: MEDIUM
COVERAGE_UNIT: GAP
COVERAGE_API: GAP
COVERAGE_DATABASE: GAP
COVERAGE_INTEGRATION: GAP
COVERAGE_E2E: PARTIAL
COVERAGE_BROWSER: GAP
COVERAGE_SECURITY: GAP
COVERAGE_PERFORMANCE: GAP
RELATED_BUGS: [BUG-4780, BUG-4782]
RELATED_REGRESSIONS: [REG-740]
CREATED_AT: 2026-12-17
UPDATED_AT: 2026-12-17
VERIFIED_AGAINST_SHA: 52d93d02
---

# PLAN-058 — Work management: blockers, routing, downtime, capacity and the operations center

## Scope

Work-item blockers (raise, route, escalate, resolve), equipment/asset downtime events, the shared asset register and workforce equipment (issue, transfer, return, purchase cost as a financial privilege: WP-14.S1), and how both reconcile with utilization: net capacity, recognised time and blocked minutes. Excludes the planner workload view, which does not yet read downtime.

## Operations center (WP-18.S2)

The executive operations center (`/work-operations`: overview, accountability, health alerts, timeline, forecast) reads existing lists and figures. It must keep every drillable figure equal to the list it opens, label assumed, partial, old or unreadable evidence rather than show zero, never score or rank a person, never assume a blocker cause nobody judged, and cover only the caller's reach. Covered by `services/api/test/work-operations.e2e-spec.ts` and `operations-rules.spec.ts`; the page itself was not browser-tested. Day boundaries are UTC days, labelled as such; the schedule-timezone rule is not yet applied.

## Risks

1. An outage netted out of recognised effort, or counted twice against capacity. 2. Cause attributed automatically. 3. A blocker or outage visible outside the reader's access scope. 4. Cross-tenant reads.

## Preconditions

Postgres with all migrations, seed:config and seed:demo for the entitlement suites; each work suite creates its own tenant.

## Test Types

UNIT (capacity and utilization math, role reach) and E2E (real database, guards, HTTP) apply. BROWSER_E2E for downtime and routing was not run.

## Data Requirements

Fixtures in services/api/test/work-downtime-routing.e2e-spec.ts: hand-calculated week of 2026-03-02, two tenants.

## Security Cases

Cross-tenant 404 on routing and downtime; manager sees only people in reach; employee role has no downtime key; leak scan of responses.

## Negative Cases

Unknown fields, missing reason, foreign team, owner not on team, closed blocker, outage end before start, no affected people.

## State Transitions

Blocker OPEN to RESOLVED or CANCELLED only; route only while OPEN. Outage ACTIVE to VOIDED, final; an ongoing outage is closed once.

## Integration Cases

Concurrent reroutes land once each (compare-and-set on routeVersion).

## Browser Cases

The asset register (`/work/assets`) is browser-tested by Flow AB (register, assign, maintenance, release, retire) and, from WP-14.S1, Flow AH (`e2e/tests/flow-ah-workforce-equipment.spec.ts`): HR registers a laptop with serial, condition and cost, the manager sees no cost anywhere, HR issues, transfers and takes it back damaged with the history dialog listing each step, and an employee reads only what they hold; 390/768/1280 px sideways-scroll and axe checks twice in a row. The rest of the area (downtime, blockers) was not executed on the isolated stack for WP-38.S3.

From WP-14.S2 the holder side is browser-tested by Flow AI (`e2e/tests/flow-ai-asset-holder.spec.ts`): the employee opens My assets from the menu, confirms receipt, asks for the laptop back with a note; HR sees "Return requested" on the register and records the return, which empties the employee's screen; 390/768/1280 px sideways-scroll and axe checks twice in a row on My assets and the register.

From WP-14.S3 access requests are browser-tested by Flow AJ (`e2e/tests/flow-aj-access-requests.spec.ts`): HR adds a resource owned by the manager and provisioned by HR; the employee asks for it on /work/access; HR sees the request but has no Approve button; the manager approves; HR starts provisioning, reports a failure, then confirms with a reference; the manager removes the access and HR confirms the removal; the history lists every step; HR edits the catalogue entry; 390/768/1280 px sideways-scroll and axe checks twice in a row on both screens.

From WP-14.S4 clearance is browser-tested by Flow AK (`e2e/tests/flow-ak-clearance.spec.ts`): HR opens a clearance for the employee on /work/clearance and the checklist lists the held equipment and the live access; finishing is refused while an item is open and for the employee and the manager; returning the asset clears its item by itself; a waiver without a reason is refused and with one it is recorded; HR finishes the case and it cannot be changed; 390/768/1280 px sideways-scroll and axe checks twice in a row for HR and for the employee.

From WP-14.S5 equipment care is browser-tested by Flow AL (`e2e/tests/flow-al-asset-care.spec.ts`): the employee reports a held laptop damaged with high severity on /work/my-assets (an empty report is refused first), exactly one incident is raised and the asset reads damaged; HR closes the report as repaired on /work/asset-reports (an empty close is refused first) and the asset reads good, while the employee cannot close it; HR adds a maintenance plan on /work/asset-schedules, plans the due maintenance, sees exactly one planned record and switches the plan off; 390/768/1280 px sideways-scroll and axe checks twice in a row on the three screens.

From WP-14.S6 provisioning adapters are browser-tested by Flow AM (`e2e/tests/flow-am-provisioning.spec.ts`): HR adds a catalogue resource that uses the testing provider scripted LOST_RESPONSE then CONFIRMED (the Provider and Answers fields); an employee asks and the manager approves; HR starts provisioning and sends it to the provider; the lost answer shows as No answer and the request is not granted; the second send is confirmed by the provider and the history says Access granted by Provisioning provider; the employee cannot send or read credentials (403). Widths 390/768/1280 and axe pass twice in a row on /work/access and /work/access/catalogue (two consecutive full runs, 4/4 each).

From the WP-14 follow-ups the asset register edit, its Unconfirmed view and the provider credentials screen are browser-tested by Flow AN (`e2e/tests/flow-an-register-credentials.spec.ts`): HR edits an asset (an unchanged save is refused; a save against a version another keeper has since changed is refused with the reload message and overwrites nothing); the Unconfirmed view lists an asset issued ten days ago until its holder confirms; HR adds a credential (the 64 character secret is shown once and is never in the list), rotates it (a new secret, the old one revoked) and revokes it; the employee gets 403 on edit, the unconfirmed list and credentials. Widths 390/768/1280 and axe pass twice in a row on /work/assets and /work/access/credentials (two consecutive full runs, 4/4 each). UI only, no schema or API change.

## WP-14 decisions (adopted recommended defaults)

- D-14.1 Dedicated work-assets keys: work-assets.read / manage / assign replace the borrowed work-downtime keys on the register routes; roles holding the downtime keys got the equivalent grants (HR and managers read, manage and assign; the CEO reads; every other role reads only what it holds). Existing tenants are backfilled by bootstrap (permission-propagation, existing-tenant case).
- D-14.2 Cost is its own financial privilege: entity work-asset-costs (read, write). HR reads and writes, the CEO reads; managers never. A caller without it gets the cost keys absent (not null) and is refused (403) when writing them; the audit trail records a costChanged flag, never the figure.
- D-14.3 A serial number is unique per tenant (409), an asset still has one open assignment (partial unique index), and a return or transfer may quote the assignment the screen showed (409 WORK_ASSET_HOLDER_CHANGED when someone moved it first).
- D-14.4 An employee whose read is SELF sees only the assets they hold now: list, detail and their own history rows; maintenance and every keeper route stay shut.
- D-14.5 (S2) Acknowledging and asking for a return are the holder's own act: key work-assets.acknowledge, matrix work-assets:write at SELF for every role; the holder is looked up from the caller's own open assignment, so no id can reach someone else's. A return request is a durable notification to the asset owner, the holder's manager and the issuer (never the requester), not a separate task model. The unconfirmed period is a per-request parameter (default 7 days), not a tenant setting.
- D-14.6 (S3, coordinator decision) Who decides an access request: the resource owner named on the catalogue entry; HR (access-requests.approve at organisation level or wider) only when no owner is named or the owner is the person the access is for; never the requester or the person it is for. Provisioning is by the named provisioner or, when none is named, a wide access-requests.provision holder, and never by the requester, the beneficiary, the decider, or (for a removal) the person who asked for it. Reversible default: the catalogue entry is where an owner or provisioner is changed. The generic approval-matrix engine is not used: a per-resource owner is not expressible in a matrix, so the module keeps its own guarded transitions, append-only events and audit rows.
- D-14.7 (S4, coordinator decision) Waiving a clearance item is for HR and the administrators only (clearance.waive with organisation reach or wider), needs a written reason of at least 10 characters, is audited with before and after, and is never available to the departing person or to their manager alone, nor for a person's own clearance. Reversible default: the grant is a role permission and can be moved in the role matrix. Opening a case is an explicit, idempotent act (POST /clearance/open, with GET /clearance/pending listing leavers who have none and GET /clearance/by-employee/:id as the read contract for the exit wizard) rather than a hook on terminate, because EmployeesModule and WorkItemsModule would otherwise import each other; completion emits clearance.completed for WP-08 to consume.
- D-14.8 (S5) Maintenance plans, reminders and loss or damage reports are one care service on the existing asset register, not a new module. A plan only adds ordinary planned maintenance rows (unique per plan and date) and never edits a completed one. Each reminder is recorded and enqueued in one transaction, so it is sent once and a reminder with nobody to tell is not recorded. A report records and routes and never touches payroll or pay: whether anyone is charged is a decision outside this module. Severity HIGH or CRITICAL raises one work incident (the existing investigation process); lower severities stay a report. Closing is for keepers with organisation reach; WRITTEN_OFF and REPLACED retire the asset and end its assignment; damage marks the asset damaged immediately. The timer is WORK_ASSET_CARE_ENABLED (off by default); the same pass is POST /work-asset-schedules/run. Reversible default: the warranty window (30 days) and a plan's lead time (default 7, per plan) are constants/fields, not tenant settings.
- D-14.9 (S6) Provisioning is an adapter contract with two providers only: manual (a person confirms, as before) and a scripted testing provider; no real MDM or identity-provider integration is built. One idempotency key per request and operation is shared by every try, so a retry cannot apply a change twice. An unanswered or lost try is UNCERTAIN and is never success; only a confirmed answer moves the request, and the provider is then the recorded actor (no person). Providers receive identifiers only and never request content (content capture stays disabled). The signed callback is the only public route: HMAC-SHA256 over every field, a 300 second clock window, a one-time nonce, a credential scoped to one tenant and one provider, one identical 401 for every authentication problem, and the secret stored encrypted and shown once. The testing provider is offered outside production, and in production only with ACCESS_PROVISIONING_MOCK_ENABLED=true. Owner decision pending, NOT implemented: whether provider integrations should be an Enterprise-only entitlement (proposed; today they follow WORK_MANAGEMENT like the rest of access requests). Reversible default: the clock window (300 seconds) is a constant.

## Regression Links

REG-740, QA-WORK-001, QA-WORK-002.

<!-- GRAPH:BEGIN — generated by scripts/rebuild-qa.mjs; edit the frontmatter, not this block -->

## Related

- Scenarios — [[QA-PLANNING-004]], [[QA-RUNTIME-051]], [[QA-WORK-001]], [[QA-WORK-002]], [[QA-WORK-005]], [[QA-WORK-006]], [[QA-WORK-007]], [[QA-WORK-008]], [[QA-WORK-009]], [[QA-WORK-010]], [[QA-WORK-011]], [[QA-WORK-013]], [[QA-WORK-014]], [[QA-WORK-015]], [[QA-WORK-016]], [[QA-WORK-017]], [[QA-WORK-018]], [[QA-WORK-019]], [[QA-WORK-020]], [[QA-WORK-021]]
- Bugs — [[BUG-4780]], [[BUG-4782]]
- Regressions — REG-740 (see the regression register)

<!-- GRAPH:END -->
