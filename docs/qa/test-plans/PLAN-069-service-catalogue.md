---
PLAN_ID: PLAN-069
aliases: [PLAN-069]
TITLE: Service catalogue, request types with forms and request submission
AREA: service-catalog
STATUS: CURRENT
MODULES: [services/api/src/modules/service-catalog]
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
VERIFIED_AGAINST_SHA: 92436e3f
---

# PLAN-069 — Service catalogue, request types with forms and request submission

## Scope

The service catalogue (`/service-catalog`): HR shapes items and the request types under them, each type with its own form and the SLA policy and workflow it follows; every employee searches the visible catalogue, fills a form and submits a request, and sees and cancels their own; HR sees every request. Screen `/service-catalog` (WP-13.S4). Excludes routing, assignment and fulfilment of a request (WP-13.S5 owns service cases), the knowledge base (WP-13.S7) and the platform support-case tables, which are not shared.

Default decisions, recorded here and reversible: items are shaped by `service-catalog.manage` (HR and the administrators); a hidden item is invisible on every path to everyone, HR included in the catalogue view, and HR reaches it through the manage view; a request type is retired, never deleted, and an item is hidden, never deleted; the form is a list of fields (text, long text, number, date, choice, tick box) rendered with the shared form controls, because the metadata renderer needs a full entity definition per type and a request form is data, not an entity; the SLA policy and workflow are references the type records and the request copies, nothing here runs them (S5); a minimal ServiceRequest model is added in this slice (deviation from the slice text, which names no table) so that a submission persists, with states SUBMITTED and CANCELLED only; the slice is sold with work management until a dedicated plan key is an owner decision.

## Risks

1. A hidden or retired item or type reachable by list, id, search or submit. 2. A request readable, cancellable or submittable on behalf of someone else, or across tenants. 3. Answers accepted that the form did not ask for, or required answers missing. 4. A request that changes meaning when its type is edited. 5. An SLA policy or workflow from another tenant linked to a type. 6. A catalogue edited by someone without the manage right. 7. Two cancels both succeeding.

## Preconditions

Tenant with WORK_MANAGEMENT; service-catalog.read and .request for every employee-facing role, service-catalog.manage for HR, granted through the matrix; an SLA policy and a workflow in the tenant and one SLA policy in another.

## Test Types

UNIT (form definition and answer rules, search matching, web payload helpers, role reach on the nine roles); API e2e on a real database (service-catalog.e2e-spec, 13 tests, 16 mutations killed); permission propagation backfill; BROWSER_E2E Flow AU on the isolated stack.

## Data Requirements

Every test creates the tenants, people, policies, items, types and requests it asserts on and removes exactly those rows; the browser flow names every item and type with its run id and deletes only those.

## Security Cases

Cross-tenant 404 on item, type, request, update and cancel; a hidden item is 404 by id and absent from every list and search, including a manager's catalogue view; an employee gets 403 on every manage route; an unauthenticated call is 401; a requester, tenant, status or id in a submission body is 400 and writes nothing; a foreign SLA policy or workflow is refused.

## Negative Cases

Missing, mistyped, over-long, unknown and out-of-option answers; an unticked required tick box; a bad, repeated or missing field key or label; a choice without options or with repeated ones; options on a text field; more than thirty fields; a duplicate item or type name differing only in case; cancelling twice.

## State Transitions

Request SUBMITTED to CANCELLED (final). Type active to retired and back; item visible to hidden and back. Editing a form increments the type revision; requests keep their own copy.

## Integration Cases

Two cancels at once: one succeeds, one is 409. A request records the type revision, the form, the answers and the SLA policy and workflow ids as they were at submission.

## Browser Cases

Flow AU (4 tests): HR creates a hidden item with a reason for an empty name, and a request type with a form with a reason for a missing key, a missing label and a choice without options; the employee finds nothing while it is hidden, finds it once visible, is refused until the required answers are given, submits and sees the request, with the stored row holding requester, form snapshot and answers; the manager can neither fetch nor cancel it, HR opens it from all requests and the employee cancels it; widths 390, 768, 1280 with axe, twice, for employee, HR and admin, no console errors. Run twice in a row.

## Regression Links

QA-TENANT-088, QA-TENANT-089.

<!-- GRAPH:BEGIN — generated by scripts/rebuild-qa.mjs; edit the frontmatter, not this block -->

## Related

- Scenarios — [[QA-TENANT-088]], [[QA-TENANT-089]]

<!-- GRAPH:END -->
