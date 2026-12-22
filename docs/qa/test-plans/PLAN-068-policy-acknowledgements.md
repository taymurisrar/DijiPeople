---
PLAN_ID: PLAN-068
aliases: [PLAN-068]
TITLE: Policy acknowledgement campaigns and acknowledgement capture
AREA: policy-acknowledgements
STATUS: CURRENT
MODULES: [services/api/src/modules/policies]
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
CREATED_AT: 2026-12-22
UPDATED_AT: 2026-12-22
VERIFIED_AGAINST_SHA: af513c8b
---

# PLAN-068 — Policy acknowledgement campaigns and acknowledgement capture

## Scope

Policy acknowledgement campaigns (`/policy-acknowledgements`): HR asks an audience to acknowledge one version of one policy, reminds the people who have not, closes the request or moves it to a newer version; each person sees only the requests addressed to them and records their own acknowledgement, typed or drawn. Screen `/policy-acknowledgements` (WP-13.S3). Excludes authoring policy text (the policy module holds rules, not prose), document signing flows and any legally qualified electronic signature.

Default decisions, recorded here and reversible: a campaign targets a published (ACTIVE) policy version and is launched by `policies.manage` (HR, payroll manager and the administrators); the audience model is the one announcements use (everyone, departments, teams, roles); what people are shown is a copy of the policy as it stood at launch plus the HR summary, hashed with SHA-256, so an acknowledgement is tied to that content even if the policy is edited later; a new version is a new campaign that supersedes the old one and nothing is rewritten; a reminder is allowed once a day per request; the slice is sold with work management until a dedicated plan key is an owner decision.

Owner decisions open: (1) a legally qualified electronic signature is NOT provided or claimed; the record is an internal acknowledgement of who, when, which version and which hash. Whether any document needs more is for the owner and legal. (2) The statement wording ("I have read and understood this policy.") is a PLACEHOLDER pending legal review; the screen and the API response say so, and it is stored verbatim on every acknowledgement. Legal text has not been approved by this slice.

## Risks

1. A request visible to or acknowledgeable by someone it is not addressed to, or across tenants. 2. An acknowledgement written for another person. 3. A second acknowledgement overwriting the first, or two concurrent ones. 4. An acknowledgement not tied to the version and hash that were shown. 5. A closed or superseded request still accepting acknowledgements. 6. Reminders flooding people, or reaching people who already acknowledged. 7. A drawn signature accepted as an arbitrary payload.

## Preconditions

Tenant with WORK_MANAGEMENT; policy-acknowledgements.read and .acknowledge for every employee-facing role, policies.manage for HR, granted through the matrix; an ACTIVE policy; departments and employees in them.

## Test Types

UNIT (canonical hashing, signature validation, overdue, newer-version and reminder rules, web payload helpers, role reach on the nine roles); API e2e on a real database (policy-acknowledgements.e2e-spec, 14 tests, 15 mutations killed); permission propagation backfill; BROWSER_E2E Flow AT on the isolated stack.

## Data Requirements

Every test creates the tenants, people, departments, policies and campaigns it asserts on and removes exactly those rows; the browser flow names every policy and request with its run id, deletes only those, and puts the manager's department back.

## Security Cases

Cross-tenant 404 on get, acknowledge, close and the status list, including for an everyone request; a request not addressed to the caller is 404 by id and cannot be acknowledged; an employee gets 403 on the campaign list, remind and close; a smuggled userId or tenantId in an acknowledgement body is 400 and writes nothing; an unauthenticated call is 401; a foreign policy or audience target is refused.

## Negative Cases

Statement not accepted; name too short; a typed acknowledgement carrying a drawing; a drawn one with none, with a truncated image or an oversize one; a DRAFT policy; a second open request for the same policy; a new version when nothing changed; closing twice; reminding a closed request.

## State Transitions

ACTIVE to CLOSED, or ACTIVE to SUPERSEDED when a new version is launched; both are final. Acknowledgements are never edited or deleted; a superseded request keeps them.

## Integration Cases

Launch emits policy.acknowledgement.requested once to exactly the audience; two reminders at once send one and refuse the other with 429; a reminder reaches only people who have not acknowledged; three concurrent acknowledgements by one person leave one row and one audit entry.

## Browser Cases

Flow AT (5 tests): HR launches a request with a reason for every refusal; the addressed employee is refused until a name is typed and the statement accepted, then acknowledges and the stored row carries signer, method, version, hash and statement while the manager in another department can neither see nor acknowledge it; a drawn-signature acknowledgement; HR sees 1 of N, reminds once, is refused a second reminder, and asks again after the policy moves to version 2 (old request superseded, old acknowledgement kept, employee asked afresh); widths 390, 768, 1280 with axe, twice, for employee, HR and admin, no console errors. Run twice in a row.

## Regression Links

QA-TENANT-086, QA-TENANT-087.

<!-- GRAPH:BEGIN — generated by scripts/rebuild-qa.mjs; edit the frontmatter, not this block -->

## Related

- Scenarios — [[QA-TENANT-086]], [[QA-TENANT-087]]

<!-- GRAPH:END -->
