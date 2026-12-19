# DP-MASTER slice decomposition (proposal)

Planning artefact for the program at base `5ccb9273` (integrated `37d071b2`). It decomposes the 17 work packages that had no slices. It does not change `program-state.json`; the coordinator merges it. Machine-readable twin: [slice-decomposition.json](slice-decomposition.json). Program entry: [README.md](README.md). Plan: [MASTER-PLAN.md](MASTER-PLAN.md).

Conventions: ids `WP-NN.Sn`; effort is agent-sessions (one focused session is about one slice, `estimateUnit` in program state); releases follow each WP target in the plan (R3, R5, R6, R7), with WP-19.S1 and S2 pulled forward to R3 because WP-07 needs actions. Every slice honours tenant isolation by hand, both permission systems (legacy key and matrix entity, role proofs with `roleCanReach`, existing-tenant backfill), entitlement gating, reuse of existing models, and the rule that DLP content capture stays disabled until `OD-DLP-POLICY-TEXT` is resolved. Legal review items are rollout gates, never blockers for unrelated slices. No PROD change is planned.

## Counts and effort

| WP | Title | Release | Slices | Effort (sessions) | Previous estimate |
|---|---|---|---|---|---|
| WP-12 | Skills, learning and certifications | R5 | 8 | 10-14 | 6-10 |
| WP-14 | Workforce assets and access lifecycle | R3 | 6 | 8-9 | 5-9 |
| WP-07 | ATS and candidate experience | R3 | 11 | 18-22 | 10-16 |
| WP-13 | Employee experience and service management | R3 | 9 | 10-17 | 8-14 |
| WP-10 | Payroll localization and financial controls | R5 | 11 | 16-22 | 10-18 |
| WP-31 | KPI definitions and scorecards | R5 | 7 | 11-12 | 6-10 |
| WP-11 | Continuous performance management | R5 | 7 | 10-13 | 6-10 |
| WP-32 | Review and appraisal cycles | R5 | 8 | 12-15 | 8-12 |
| WP-33 | Compensation, bonus/increment and promotion cycles | R5 | 7 | 10-14 | 6-10 |
| WP-34 | Benefits, rewards and total compensation | R5 | 8 | 11-16 | 8-12 |
| WP-16 | Existing Windows desktop agent | R6 | 7 | 12-14 | 6-10 |
| WP-22 | Web/desktop experience and future mobile readiness | R6 | 7 | 10-13 | 6-10 |
| WP-23 | Integration and data management center | R6 | 8 | 14-16 | 8-14 |
| WP-19 | Advanced automation | R7 | 11 | 17-21 | 10-18 |
| WP-20 | Workflow and BPF designers | R7 | 10 | 16-20 | 10-16 |
| WP-24 | AI and process intelligence | R7 | 8 | 13-17 | 8-14 |
| WP-25 | Industry packages and commercial alignment | R7 | 7 | 13-15 | 6-10 |
| **Total** | | | **140** | **211-270** | 127-213 |

## Proposed nextExecutable

Owner order: WP-12, then WP-14, then WP-07, with dependency-ready non-schema work in the other lanes. Only one schema writer at a time; the lease covers the migration commit.

| # | Lane | Slice | Why now |
|---|---|---|---|
| 1 | A (schema writer) | WP-12.S1 | Skill catalogue and skills screens (owner priority 1; absorbs ITEM-0258 skills screens) |
| 2 | B | WP-13.S1 | Employee workspace (no schema; starts immediately beside S1) |
| 3 | C | WP-10.S1 | Payroll engine audit and independent fixtures (no schema) |
| 4 | A (next lease) | WP-14.S1 | Workforce equipment on the existing asset register (owner priority 2) |
| 5 | B | WP-16.S3 | Agent auth, refresh and revocation hardening (no schema; Electron) |
| 6 | A (next lease) | WP-07.S1 | Hiring requisitions and headcount (owner priority 3) |
| 7 | C | WP-22.S1 | Web UI quality baseline and date-format sweep regressions (no schema) |
| 8 | A (next lease) | WP-12.S2 | Skill requirements and matrix |

Dependency-ready at 5ccb9273 (all deps integrated): WP-12.S1, WP-14.S1, WP-07.S1, WP-13.S1, WP-10.S1, WP-31.S1, WP-16.S1, WP-16.S3, WP-22.S1, WP-22.S4, WP-23.S1, WP-25.S1. In-progress residuals (WP-03.S6, WP-15.S2, WP-18.S2, WP-26.S3) are not blocked by this list; slices that need them name them as dependencies (for example WP-07.S9, WP-12.S6, WP-13.S5 need WP-03.S6).

Suggested lane pattern for the following rounds: schema lane alternates WP-12 and WP-14 and WP-07 migrations (S2/S3 of each), while lanes B and C take WP-13.S2-S4, WP-10.S2-S4, WP-16.S4-S5, WP-22.S4-S5 and WP-31.S1 (library first).

## Remaining effort vs throughput

- Decomposed scope: **140 slices, 211-270 sessions** (the earlier plan range for these WPs was lower because it predates audit depth).
- At the observed 2.63 slices/day: 80.2-102.7 calendar days.
- At a conservative 1.58 slices/day (observed rate included many small residuals, and CI is serial at 17-21 minutes per exact-SHA gate): 133.7-171.1 days, roughly five to six months from late December 2026 for this subset alone.
- This subset overlaps the program-wide remaining forecast (206-378 sessions) and replaces its estimates for these WPs; it does not add the rest of the program (WP-08 lifecycle, WP-21 ALM and other partly-started WPs are not re-sliced here).
- R3 (WP-07, WP-13, WP-14: 26 slices, 36-48 sessions) cannot finish inside Feb-Mar 2027 unless two to three lanes run continuously; plan to re-baseline R3 or move WP-13.S7-S9 to R4.

## Genuine owner decisions

Each has a recommended default; slices proceed on the default unless the owner says otherwise.

- WP-12.S1: Proficiency scale: fixed five levels or tenant-configurable? Recommended: tenant-configurable with a five-level default that maps to the existing SkillProficiency enum.
- WP-12.S3: New learning feature key and plan placement. Recommended: key learning, Growth + Enterprise, confirmed at the D04 commercial review.
- WP-12.S4: Does training time count toward utilization/working time by default? Recommended: only when the assignment is marked work-time and approved.
- WP-12.S7: Default for new tenants: enforce or warn-only? Recommended: warn-only until the tenant switches a work type to enforce.
- WP-12.S8: May a current manager see an employee expression of interest? Recommended: no, unless the employee opts in.
- WP-14.S1: Dedicated work-assets keys (open since WP-38.S3). Recommended: approve dedicated keys now.
- WP-14.S3: Should HR approve all requests by default or the resource owner? Recommended: resource owner, with HR as fallback.
- WP-14.S4: Who may waive an unreturned asset? Recommended: HR plus the asset owner.
- WP-07.S1: Is a requisition mandatory before an opening for every tenant? Recommended: tenant setting, default optional.
- WP-07.S3: Candidate data retention default. Recommended: 12 months after closure, configurable; jurisdiction review is a later gate, not a blocker.
- WP-07.S6: Show interviewer names to the candidate? Recommended: tenant setting, default hidden.
- WP-07.S8: Should offer letters be generated from legal-reviewed templates? Recommended: use the existing documents/letters mechanism; template wording is tenant-owned and not a blocker.
- WP-13.S3: Is legally qualified e-signature required for any document? Recommended: no for R3; internal acknowledgement only, legal review for enforceability tracked separately and not blocking.
- WP-13.S6: Who administers confidential case access? Recommended: designated HR roles only, never tenant admin by default.
- WP-13.S8: Anonymity threshold default. Recommended: 5 respondents.
- WP-10.S1: Who supplies or verifies current Pakistan statutory rates? Recommended: owner nominates a qualified reviewer; slices continue with DRAFT policies and fixtures until reviewed. Not a blocker for unrelated work.
- WP-11.S5: Minimum rater threshold. Recommended: 3.
- WP-11.S6: Succession plan visibility to the named successors. Recommended: hidden.
- WP-16.S2: Run the cleanup against production? Recommended: separate owner-authorized release task, outside this program.
- WP-22.S2: Identification method: PIN, badge or both. Recommended: PIN default, badge optional.
- WP-20.S3: Use a graph library or build on SVG? Recommended: justify the smallest dependency in the ADR before adding any.
- WP-24.S1: Which model provider(s) are allowed? Recommended: owner chooses; build behind the provider interface.
- WP-25.S6: Client identity method: magic link or external user accounts. Recommended: magic link with short sessions for the first release.

## Risks

- Single migration writer: 84 slices need schema, so the schema lane is the critical path. Mitigation: split migration commits from API and UI work, keep migrations small and additive.
- Unaudited ground (WP-10, WP-16, WP-22, WP-23 were keyword-only): WP-10.S1 and WP-22.S1 are audits that may reorder their WPs.
- Regulatory and privacy exposure: Pakistan statutory rates, health benefits, e-signature, retention, succession and confidential cases need qualified review before rollout. Slices ship as DRAFT or off by default; they do not block unrelated work.
- WP-16 and DLP: the agent must not widen capture; WP-16 slices carry an assertion that capture stays off while OD-DLP-POLICY-TEXT is open. WP-16.S2 is destructive and needs an ExecPlan and an owner gate; no PROD change under this program.
- Dependency on in-progress residuals (WP-03.S6 for durable enqueue) gates several notification-heavy slices; schedule them after it lands.
- Shared hot files: work-operations assignment (WP-12.S7), the approvals and notification catalogues (WP-07, WP-13) and the permission matrix; run session.mjs check before each slice.
- Estimate quality: ranges are assumption-based; R1 was missed. Reforecast after the first eight slices.
- Entitlement placement is proposed, not decided: confirm at the D04 commercial review before any of these ships.

## Slices

### WP-12 Skills, learning and certifications

#### WP-12.S1 Skill catalogue, proficiency scale and skills management screens (absorbs ITEM-0258 skills screens)

- Release R5, workstream A, effort 1-2 sessions. Depends on: WP-04.S1, WP-08.S0b.
- Schema: EXPAND (SkillDefinition (new); EmployeeSkill (nullable skillId; the free-text skill column is kept for compatibility)). Schema writer needed: Schema writer needed (migration), lease only for the migration commit; UI and e2e are lease-free. Do first (owner priority).
- Entitlement: Growth + Enterprise (work-management feature key).
- Permissions: New legacy keys skills.read/skills.manage plus matrix entity SKILLS; the existing /employee-skills routes keep employees.read and gain skills.manage for catalogue writes; both systems, 9 roles proved with roleCanReach, existing-tenant backfill.
- Acceptance:
  - Tenant admin creates, edits, archives (never deletes) skill definitions with category and a configurable proficiency scale; unique key per tenant
  - EmployeeSkill rows link to a definition; legacy free-text rows keep working and can be mapped in bulk with an audited, reversible backfill
  - Employee, manager and HR skills screens (list, add, verify, expire) respect EMPLOYEES scope; verification needs a different person than the employee
  - No cross-tenant read or write; validation errors are field-level; every state change audited
- QA and browser: Playwright journey: HR defines a skill, manager verifies it for a scoped employee, an out-of-scope manager gets 403/empty; axe at 390/768/1280.
- Owner decision: Proficiency scale: fixed five levels or tenant-configurable? Recommended: tenant-configurable with a five-level default that maps to the existing SkillProficiency enum.

#### WP-12.S2 Role and level skill requirements with skills-matrix and gap view

- Release R5, workstream A, effort 1-1 sessions. Depends on: WP-12.S1, WP-02.S1.
- Schema: EXPAND (SkillRequirement (new; by employee level, job title or work profile)). Schema writer needed: Schema writer needed (small migration). Parallel with any non-schema slice.
- Entitlement: Growth + Enterprise (work-management feature key).
- Permissions: skills.read/manage (S1); matrix view scoped by EMPLOYEES access level.
- Acceptance:
  - Required skill and minimum level can be set per employee level, job title or work profile; mandatory vs desired
  - Matrix endpoint returns per-employee gap with pagination at the database; out-of-scope employees are counted, not named
  - Gap reads Unavailable (never zero) when no skill record exists and the requirement is mandatory only after a configurable grace period
  - Matrix export respects field security and is audited
- QA and browser: Playwright journey: matrix page filtered by team and level; export; scoped manager sees only their reports.

#### WP-12.S3 Training catalogue: courses, versions and content references

- Release R5, workstream A, effort 1-2 sessions. Depends on: WP-12.S1.
- Schema: EXPAND (TrainingCourse (new); TrainingCourseVersion (new; immutable once published); TrainingContentItem (new; reuses Document/DocumentLink for files, external links for video)). Schema writer needed: Schema writer needed.
- Entitlement: Growth + Enterprise (work-management feature key); proposed new feature key learning gated in the catalog.
- Permissions: New legacy keys training.read/training.manage plus matrix entity TRAINING; employees read published courses they are audience for.
- Acceptance:
  - Course versions are immutable once published; in-flight assignments stay pinned to their version
  - Content is a document reference or an external video link; no paid LMS dependency and no file stored outside the documents module
  - Audience targeting by role, level, team and site; hidden courses do not leak through search
  - Course skills outcome links to SkillDefinition
- QA and browser: Playwright journey: author a course, publish v1, edit to v2, assignee stays on v1.
- Owner decision: New learning feature key and plan placement. Recommended: key learning, Growth + Enterprise, confirmed at the D04 commercial review.

#### WP-12.S4 Training assignment, progress, mandatory courses and training-time recognition

- Release R5, workstream A, effort 2-2 sessions. Depends on: WP-12.S3, WP-03.S5, WP-30.S1.
- Schema: EXPAND (TrainingAssignment (new); TrainingProgress (new); TrainingAssignmentRule (new; auto-assign by role, level, joiner event)). Schema writer needed: Schema writer needed. Depends on durable enqueue residual only for reminders (WP-03.S6 recommended but not blocking: reminders use the existing notification path).
- Entitlement: Growth + Enterprise (work-management feature key).
- Permissions: training.assign for managers/HR within scope; employees act only on their own assignments.
- Acceptance:
  - Mandatory courses auto-assigned exactly once per rule and employee (idempotent) with due dates and reminders through the notification catalogue
  - Completion needs evidence (progress, quiz result or attachment) and optional approval by someone other than the employee
  - Approved training time is recorded in the contribution ledger as authorized training time, not as an automatic rating input
  - Overdue assignments visible to the manager; no covert tracking of content consumption
- QA and browser: Playwright journey: joiner event assigns mandatory course, employee completes, manager approves, overdue reminder fires (mock delivery).
- Owner decision: Does training time count toward utilization/working time by default? Recommended: only when the assignment is marked work-time and approved.

#### WP-12.S5 Quizzes and assessments with attempt history

- Release R5, workstream A, effort 1-1 sessions. Depends on: WP-12.S4.
- Schema: EXPAND (QuizDefinition (new); QuizQuestion (new); QuizAttempt (new)). Schema writer needed: Schema writer needed.
- Entitlement: Growth + Enterprise (work-management feature key).
- Permissions: training.manage authors; attempt rows readable by the employee and scoped managers; answer keys never returned to employees.
- Acceptance:
  - Server-side scoring with pass mark; answer key never sent to the client
  - Attempt limits, cooldown and retake audit trail
  - Pass result feeds assignment completion; failure does not auto-penalize or rate the employee
  - Question bank edits create a new version; old attempts keep the version they took
- QA and browser: API e2e plus one Playwright attempt journey (pass and fail).

#### WP-12.S6 Certifications: types, employee certificates, evidence, expiry and renewal reminders

- Release R5, workstream A, effort 1-2 sessions. Depends on: WP-12.S1, WP-04.S3, WP-03.S6.
- Schema: EXPAND (CertificationType (new); EmployeeCertification (new; evidence via DocumentReference)). Schema writer needed: Schema writer needed.
- Entitlement: Growth + Enterprise (work-management feature key).
- Permissions: certifications.read/manage; employee may submit own evidence; verification by a different person.
- Acceptance:
  - Certificates have issuer, number (field-secured), issue, expiry and verification state; evidence is a restricted document
  - Renewal reminders at configurable offsets use the notification catalogue and are enqueued durably
  - Expired or revoked certificates are visible immediately and never silently renewed
  - Audited verification; no self-verification
- QA and browser: Playwright journey: upload evidence, verify, expiry reminder fires (mock mail), expired badge.

#### WP-12.S7 Eligibility gate: expired or missing qualification blocks assignment where configured; onboarding link

- Release R5, workstream B, effort 2-2 sessions. Depends on: WP-12.S2, WP-12.S6, WP-06.S1, WP-38.S3.
- Schema: EXPAND (WorkTypeSkillRequirement (new) or nullable requirement columns on the work-type model; decided in the slice after reading WP-35 schema). Schema writer needed: Schema writer needed; touches work-operations assignment paths (conflicts with other work-operations sessions: run session.mjs check).
- Entitlement: Growth + Enterprise (work-management feature key).
- Permissions: Reuses skills.manage and work-management keys; override needs a dedicated eligibility.override privilege with reason.
- Acceptance:
  - When a work type or duty is configured to require a skill or certification, assigning an ineligible employee returns a structured 409 listing what is missing
  - Override requires a reason, a different approver and is audited
  - Onboarding templates can add training and certification tasks
  - Planner and roster show eligibility without exposing expiry detail to out-of-scope viewers
- QA and browser: Playwright journey: assign blocked, override with approval, planner shows eligible pool.
- Owner decision: Default for new tenants: enforce or warn-only? Recommended: warn-only until the tenant switches a work type to enforce.

#### WP-12.S8 Development plans and internal opportunities marketplace with human review

- Release R5, workstream A, effort 1-2 sessions. Depends on: WP-12.S2, WP-12.S4.
- Schema: EXPAND (DevelopmentPlan (new); DevelopmentPlanItem (new); InternalOpportunity (new); OpportunityInterest (new)). Schema writer needed: Schema writer needed.
- Entitlement: Growth + Enterprise (work-management feature key).
- Permissions: development-plans.read/manage (own plan editable by employee, manager scoped); opportunities.publish for HR/managers.
- Acceptance:
  - Employee and manager co-edit a development plan; items link to courses, skills and certifications; follow-up dates generate tasks
  - Internal opportunities (vacancies, projects, training) are published with eligibility; matches are suggestions only, never auto-selection
  - Expressions of interest are visible to HR and the owner only, never to the employee's current manager unless the employee allows it
  - WP-11 interface: plans can be referenced by review cycles through a read contract
- QA and browser: Playwright journey: plan creation, opportunity publish, confidential interest.
- Owner decision: May a current manager see an employee expression of interest? Recommended: no, unless the employee opts in.


### WP-14 Workforce assets and access lifecycle

#### WP-14.S1 Workforce equipment on the existing asset register: classification, serial, condition, employee issue, return and transfer with history

- Release R3, workstream A, effort 2-2 sessions. Depends on: WP-38.S3, WP-04.S3, WP-03.S5.
- Schema: EXPAND (WorkAsset (nullable kind, serialNumber, condition, purchase fields); WorkAssetAssignment (acknowledgedAt, returnedAt condition note, transferFromId)). Schema writer needed: Schema writer needed. Second in the schema queue (after WP-12.S1).
- Entitlement: Growth + Enterprise (work-management feature key).
- Permissions: Dedicated work-assets.read/manage/assign keys in both systems, replacing the borrowed work-downtime keys for new routes; existing tenants backfilled; cost fields behind a financial privilege.
- Acceptance:
  - Issue, return and transfer to an employee, team or site are API operations with append-only history; one open assignment per asset is still enforced by the partial unique index
  - Purchase price and cost fields are hidden unless the caller holds the financial privilege
  - Workforce equipment and operational downtime assets share one register (no duplicate model); existing downtime links keep working
  - All writes audited; retired assets are never deleted
- QA and browser: API e2e (concurrent issue: one 201 one 409, transfer history) and Playwright journey: issue, transfer, return.
- Owner decision: Dedicated work-assets keys (open since WP-38.S3). Recommended: approve dedicated keys now.

#### WP-14.S2 Asset register and my-assets screens: edit dialog, acknowledgement of receipt, return request

- Release R3, workstream B, effort 1-1 sessions. Depends on: WP-14.S1.
- Schema: NONE. Schema writer not needed: No schema writer; runs in the UI lane beside any schema slice.
- Entitlement: Growth + Enterprise (work-management feature key).
- Permissions: work-assets.* (S1); employees see only assets assigned to them.
- Acceptance:
  - Edit dialog with compare-and-set conflict message; retired assets read-only
  - Employee acknowledges receipt with timestamp; unacknowledged assets surface to the owner after a configurable period
  - Employee raises a return request which creates a manager task
  - Loading, empty and error states; keyboard and 390 px layouts pass axe
- QA and browser: Playwright journey: issue, employee acknowledges, return request, manager confirms return (also closes the missing browser test noted on WP-38.S3).

#### WP-14.S3 Access catalogue and access requests with manual-confirmation provisioning

- Release R3, workstream A, effort 2-2 sessions. Depends on: WP-14.S1, WP-02.S1.
- Schema: EXPAND (AccessResource (new); AccessRequest (new); AccessRequestEvent (new; append-only)). Schema writer needed: Schema writer needed.
- Entitlement: Growth + Enterprise (work-management feature key).
- Permissions: access-requests.read/request/approve/provision; provisioner cannot approve the same request.
- Acceptance:
  - Requests move REQUESTED, APPROVED, PROVISION_PENDING, PROVISIONED only after explicit confirmation (never inferred), REVOKE_PENDING, REVOKED
  - Approval uses the approvals module with separation of duties and least-privilege justification
  - External provisioning is not reported complete before confirmation; failure is visible and retryable
  - Every transition audited, immutable event history
- QA and browser: Playwright journey: request, approve, provisioner confirms, later revoke.
- Owner decision: Should HR approve all requests by default or the resource owner? Recommended: resource owner, with HR as fallback.

#### WP-14.S4 Joiner, mover and leaver clearance: outstanding returns and access detected at separation

- Release R3, workstream A, effort 1-2 sessions. Depends on: WP-14.S1, WP-14.S3, WP-08.S0b.
- Schema: EXPAND (ClearanceItem (new); ClearanceException (new)). Schema writer needed: Schema writer needed.
- Entitlement: Growth + Enterprise (work-management feature key).
- Permissions: clearance.read/manage/waive; waive needs reason and a second approver.
- Acceptance:
  - Termination or transfer produces a clearance checklist from open assets and access (idempotent per separation event)
  - Unreturned assets and active access block final clearance unless waived with reason
  - Interface contract for the WP-08 exit wizard is a read endpoint plus a completion event; no coupling to unsliced WP-08 work
  - Terminated employees keep no access (WP-08.S0 behaviour is asserted in the test)
- QA and browser: Playwright journey: terminate, checklist appears, return asset, revoke access, clearance completes.
- Owner decision: Who may waive an unreturned asset? Recommended: HR plus the asset owner.

#### WP-14.S5 Maintenance schedules, warranty reminders, loss and damage reports

- Release R3, workstream A, effort 1-1 sessions. Depends on: WP-14.S1, WP-03.S6.
- Schema: EXPAND (WorkAssetMaintenance (schedule columns); WorkAssetIncidentReport or reuse WorkIncident asset link (decided after reading WP-37.S2)). Schema writer needed: Schema writer needed (small).
- Entitlement: Growth + Enterprise (work-management feature key).
- Permissions: work-assets.manage; damage reports by the holder.
- Acceptance:
  - Recurring maintenance schedules create due items idempotently with reminders
  - Loss or damage report links to the existing incident record when severity warrants; no automatic payroll deduction
  - Warranty and expiry reminders durable
  - Maintenance remains immutable once completed (existing rule)
- QA and browser: API e2e plus short Playwright journey for a schedule and a damage report.

#### WP-14.S6 Provisioning adapter contract for MDM and identity providers (manual provider and mock only)

- Release R3, workstream A, effort 1-1 sessions. Depends on: WP-14.S3, WP-03.S6.
- Schema: EXPAND (AccessProvisioningAttempt (new)). Schema writer needed: Schema writer needed (small); can slip to R6 with WP-23.
- Entitlement: Enterprise (proposed; generic integration framework WP-23 gates real connectors).
- Permissions: access-requests.provision; signed confirmation callback uses a scoped credential.
- Acceptance:
  - Provider interface with idempotent provision and revoke operations and a manual-confirmation provider
  - Mock provider proves retries, uncertain delivery and signed confirmation with replay protection
  - No real MDM or IdP integration is shipped or claimed ready without credentials and contract tests
  - DLP content capture stays disabled; adapters never request content
- QA and browser: API e2e with synthetic provider failures; no UI beyond the status badge.


### WP-07 ATS and candidate experience

#### WP-07.S1 Hiring requisitions with headcount budget and approval

- Release R3, workstream A, effort 2-2 sessions. Depends on: WP-03.S5, WP-04.S3.
- Schema: EXPAND (HiringRequisition (new); HeadcountBudget (new); JobOpening (nullable requisitionId)). Schema writer needed: Schema writer needed (third in the queue after WP-12.S1 and WP-14.S1).
- Entitlement: Growth + Enterprise (existing recruitment feature key; proposed, confirmed at the D04 commercial review).
- Permissions: recruitment.requisition.read/create/approve (legacy) plus matrix entity REQUISITIONS; approver is never the requester.
- Acceptance:
  - Requisition has position, count, site, budget band, justification and a versioned approval chain through the approvals module
  - Approved headcount cannot be exceeded by openings without an explicit override
  - Opening is created from an approved requisition exactly once
  - Scope follows business-unit and team access; all transitions audited
- QA and browser: Playwright journey: requisition, approval, opening created; over-headcount blocked.
- Owner decision: Is a requisition mandatory before an opening for every tenant? Recommended: tenant setting, default optional.

#### WP-07.S2 Opening publication lifecycle and branded career portal (public)

- Release R3, workstream B, effort 2-2 sessions. Depends on: WP-07.S1, WP-05.S1.
- Schema: EXPAND (CareerSiteConfig (new); JobOpening (publishedAt, closesAt, slug, visibility)). Schema writer needed: Schema writer needed (small); UI is lease-free.
- Entitlement: Growth + Enterprise (existing recruitment feature key; proposed, confirmed at the D04 commercial review).
- Permissions: recruitment.publish; public endpoints marked @Public with PublicRateLimitGuard.
- Acceptance:
  - Public openings list and detail by tenant domain, no tenant enumeration, no internal fields (budget, requisition, evaluations)
  - Branding from tenant settings; SSR with explicit formatting context
  - Close and expiry hide the posting immediately; closed postings return 404, not 403
  - Rate limits and input validation proven by e2e
- QA and browser: Playwright journey on a tenant host: publish, view anonymously, close, 404; axe on mobile.

#### WP-07.S3 Application intake, candidate deduplication and reapplication safety; candidate status link

- Release R3, workstream A, effort 2-2 sessions. Depends on: WP-07.S2, WP-04.S3.
- Schema: EXPAND (CandidatePortalToken (new; hashed, expiring); ApplicationConsent (new)). Schema writer needed: Schema writer needed.
- Entitlement: Growth + Enterprise (existing recruitment feature key; proposed, confirmed at the D04 commercial review).
- Permissions: Public intake; candidate token grants only own application status; no new tenant permission.
- Acceptance:
  - Duplicate submissions and reapplications reuse CandidateIdentity and create at most one active application per opening
  - Consent and retention stored; resume stored as a restricted document reference
  - Confirmation email is sent through the notification catalogue with a recipient-specific template
  - Status link reveals stage label only, never evaluations or internal notes; token hashed, expiring, rate limited
- QA and browser: Playwright journey: apply twice, one application, status link, expired link rejected.
- Owner decision: Candidate data retention default. Recommended: 12 months after closure, configurable; jurisdiction review is a later gate, not a blocker.

#### WP-07.S4 Sources, employee referrals and talent pools

- Release R3, workstream A, effort 1-2 sessions. Depends on: WP-07.S3.
- Schema: EXPAND (ApplicationSource (new); EmployeeReferral (new); TalentPool (new); TalentPoolMember (new)). Schema writer needed: Schema writer needed.
- Entitlement: Growth + Enterprise (existing recruitment feature key; proposed, confirmed at the D04 commercial review).
- Permissions: recruitment.sources.manage; referral submit for any employee; pool access for recruiters only.
- Acceptance:
  - Source captured on every application (portal, referral, agency, manual)
  - Employee referral links the referrer; referrer sees status label only
  - Talent pools hold candidates with consent and expiry; removal honours erasure requests
  - Dedup uses CandidateIdentity rules
- QA and browser: API e2e plus a Playwright referral and talent-pool journey.

#### WP-07.S5 Pipeline gates, rejection and withdrawal reasons, bulk actions; advisory-only resume match

- Release R3, workstream B, effort 1-2 sessions. Depends on: WP-07.S3.
- Schema: EXPAND (RecruitmentPipelineStage (gate configuration); Application (reject/withdraw reason columns)). Schema writer needed: Schema writer needed (small).
- Entitlement: Growth + Enterprise (existing recruitment feature key; proposed, confirmed at the D04 commercial review).
- Permissions: recruitment.advance (existing); gate override needs recruitment.manage.
- Acceptance:
  - Stage gates (required fields, required evaluation, approval) are enforced server-side on transition
  - Rejection and withdrawal require a reason code; both are reversible only by recruitment.manage with audit
  - Resume parsing and matching are advisory with visible explanation; no automatic rejection
  - Bulk move is permission- and scope-checked per row with a per-row result
- QA and browser: Playwright journey: gated move blocked then allowed, bulk reject with reasons.

#### WP-07.S6 Interview panels and scheduling: schedule, reschedule, cancel, conflict check and calendar invite file

- Release R3, workstream A, effort 2-2 sessions. Depends on: WP-07.S5, WP-09.S2.
- Schema: EXPAND (Interview (new); InterviewParticipant (new); InterviewScheduleHistory (new)). Schema writer needed: Schema writer needed.
- Entitlement: Growth + Enterprise (existing recruitment feature key; proposed, confirmed at the D04 commercial review).
- Permissions: recruitment.interview.schedule; panelists see only their interviews.
- Acceptance:
  - Schedule, reschedule and cancel are separate business events with append-only history; a stage change alone never means an interview is scheduled
  - Conflict check against leave and the shared schedule resolver; override is audited
  - ICS invite sent to authorized participants through the notification path; external calendar sync is explicitly out of scope until WP-23
  - Candidate sees time and place only, no panel names unless configured
- QA and browser: Playwright journey: schedule, conflict warning, reschedule, cancel; mock mail asserted per recipient.
- Owner decision: Show interviewer names to the candidate? Recommended: tenant setting, default hidden.

#### WP-07.S7 Private interview feedback and assessments

- Release R3, workstream A, effort 1-2 sessions. Depends on: WP-07.S6.
- Schema: EXPAND (InterviewFeedback (new); AssessmentRecord (new); CandidateEvaluation (retained, mapped for legacy reads)). Schema writer needed: Schema writer needed.
- Entitlement: Growth + Enterprise (existing recruitment feature key; proposed, confirmed at the D04 commercial review).
- Permissions: recruitment.feedback.submit (panelists), recruitment.feedback.read (HR/recruiter, hiring manager after submission).
- Acceptance:
  - Feedback is hidden from other panelists until the author submits (blind until submit)
  - Evaluation content never appears in candidate-facing responses, emails or broad dashboards
  - Structured criteria with ratings; no composite auto-reject
  - Legacy CandidateEvaluation rows remain readable and are not rewritten
- QA and browser: API e2e disclosure matrix plus a Playwright panelist journey.

#### WP-07.S8 Offers: versions, approval, acceptance and expiry

- Release R3, workstream A, effort 2-2 sessions. Depends on: WP-07.S7, WP-07.S1, WP-04.S3.
- Schema: EXPAND (Offer (new); OfferVersion (new; immutable); OfferEvent (new)). Schema writer needed: Schema writer needed.
- Entitlement: Growth + Enterprise (existing recruitment feature key; proposed, confirmed at the D04 commercial review).
- Permissions: recruitment.offer.manage/approve; compensation figures behind a field-security policy; approver is not the author.
- Acceptance:
  - Every edit creates a new OfferVersion; sent versions are immutable
  - Approval chain via the approvals module; maker-checker
  - Candidate accepts, declines or lets expire through a hashed token link; late acceptance is rejected
  - Salary figures hidden from users without the compensation privilege
- QA and browser: Playwright journey: draft, approve, send, accept; expired link rejected; hidden salary check.
- Owner decision: Should offer letters be generated from legal-reviewed templates? Recommended: use the existing documents/letters mechanism; template wording is tenant-owned and not a blocker.

#### WP-07.S9 Recruitment notification matrix: business events to recipients, templates and channels

- Release R3, workstream B, effort 2-2 sessions. Depends on: WP-07.S6, WP-07.S8, WP-03.S6, WP-04.S3.
- Schema: EXPAND (NotificationRule (event catalogue rows only; reuses existing models)). Schema writer needed: Seed/catalogue rows only; coordinate with the schema writer for the seed migration. Needs WP-03.S6 integrated.
- Entitlement: Growth + Enterprise (existing recruitment feature key; proposed, confirmed at the D04 commercial review).
- Permissions: Reuses notification and workflow privileges.
- Acceptance:
  - Events InterviewScheduled, InterviewCancelled, FeedbackSubmitted, OfferSent, OfferAccepted, Rejected, Hired are in the catalogue and selectable in the existing workflow builder
  - Per-event recipient set (candidate, interviewers, recruiter, hiring manager, HR, executives, teams, authorized external) with per-recipient template and channel
  - Mock delivery proves each recipient gets its own template and no private evaluation text leaks
  - Retries are idempotent; enqueue is atomic with the domain change
- QA and browser: API e2e with mock-delivery assertions per recipient; one Playwright journey selecting an event in the builder.

#### WP-07.S10 Candidate-to-employee hire handoff exactly once

- Release R3, workstream A, effort 2-2 sessions. Depends on: WP-07.S8, WP-08.S0b.
- Schema: EXPAND (Application (hiredEmployeeId, handoffKey); EmployeeOnboarding link (existing; read contract)). Schema writer needed: Schema writer needed.
- Entitlement: Growth + Enterprise (existing recruitment feature key; proposed, confirmed at the D04 commercial review) with onboarding.
- Permissions: recruitment.hire; creates a single draft employee and onboarding case.
- Acceptance:
  - Accepting an approved offer creates exactly one draft employee and one onboarding case (idempotency key), safe under retry and concurrent clicks
  - Withdrawal after hire and reapplication of a rejected candidate are handled without duplicate employees
  - Rejected or withdrawn candidates produce no employee
  - Interface to WP-08 onboarding is a documented contract, not an implementation of unsliced WP-08 work
- QA and browser: Playwright end-to-end journey: requisition to hire (part of the cross-industry scenario), concurrency e2e.

#### WP-07.S11 Recruitment screens and browser journeys; funnel and time-to-hire reporting

- Release R3, workstream C, effort 1-2 sessions. Depends on: WP-07.S10, WP-07.S9.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: Growth + Enterprise (existing recruitment feature key; proposed, confirmed at the D04 commercial review).
- Permissions: recruitment.read; funnel respects scope.
- Acceptance:
  - Requisition, pipeline board, interview and offer screens complete with loading, empty and error states
  - Funnel counts and time-to-stage metrics come from stage history and are reproducible
  - Accessibility at 390/768/1280
  - Cross-industry scenario recruitment leg documented in QA
- QA and browser: Full requisition-to-hire Playwright flow plus plan entitlement regression.


### WP-13 Employee experience and service management

#### WP-13.S1 Role-aware employee workspace and unified inbox extension

- Release R3, workstream B, effort 1-2 sessions. Depends on: WP-02.S1, WP-04.S3.
- Schema: NONE. Schema writer not needed: No schema writer; can start immediately in the UI lane.
- Entitlement: All plans (core employee experience; no new gate).
- Permissions: Reuses existing read privileges; shows only what the caller can already reach.
- Acceptance:
  - Workspace shows my tasks, requests, payslip link, approvals and announcements only when the module is entitled and the privilege held
  - Inbox aggregates approvals and work items with pagination and unread state
  - No irrelevant module links for a frontline employee
  - No new server data model: composed from existing services
- QA and browser: Playwright journeys for employee, manager and HR roles.

#### WP-13.S2 Announcements with audience targeting and read receipts

- Release R3, workstream A, effort 1-2 sessions. Depends on: WP-13.S1.
- Schema: EXPAND (Announcement (new); AnnouncementAudience (new); AnnouncementRead (new)). Schema writer needed: Schema writer needed.
- Entitlement: Growth + Enterprise (proposed).
- Permissions: announcements.read; announcements.manage for HR/communications.
- Acceptance:
  - Audience by role, team, site and level; employees outside the audience cannot fetch it by id
  - Schedule, expiry and pinning; edits recorded
  - Read receipts visible to the author in aggregate, per person only to HR
  - Delivery through the notification catalogue, not direct email
- QA and browser: Playwright journey: publish to a team, member sees, non-member does not.

#### WP-13.S3 Policy acknowledgement campaigns and e-signature capture

- Release R3, workstream A, effort 1-2 sessions. Depends on: WP-13.S1.
- Schema: EXPAND (PolicyAcknowledgementCampaign (new); PolicyAcknowledgement (extend or reuse LegalDocumentAcknowledgement pattern)). Schema writer needed: Schema writer needed.
- Entitlement: Growth + Enterprise (proposed).
- Permissions: policies.manage campaigns; employees acknowledge own.
- Acceptance:
  - Campaign pins a PolicySnapshot; acknowledgement stores identity, time, version and client metadata
  - Reminders and overdue list for HR
  - Re-acknowledgement on a new version without erasing history
  - E-signature here means typed or drawn acceptance recorded for internal records; legal enforceability is not claimed
- QA and browser: Playwright journey: campaign, acknowledge, new version prompts again.
- Owner decision: Is legally qualified e-signature required for any document? Recommended: no for R3; internal acknowledgement only, legal review for enforceability tracked separately and not blocking.

#### WP-13.S4 Service catalogue and request types with forms

- Release R3, workstream A, effort 1-2 sessions. Depends on: WP-13.S1, WP-35.S1.
- Schema: EXPAND (ServiceCatalogItem (new); ServiceRequestType (new; form via existing metadata forms)). Schema writer needed: Schema writer needed.
- Entitlement: Growth + Enterprise (proposed).
- Permissions: service-catalog.read; service-catalog.manage.
- Acceptance:
  - HR, IT and admin catalogue items with category, audience and a form built with the metadata form renderer
  - Request types reference a workflow or approval route and an SLA policy
  - Hidden items do not leak through search
  - Distinct from platform SupportCase (no shared tables)
- QA and browser: Playwright journey: HR defines a request type; employee sees and submits.

#### WP-13.S5 Service cases: routing, SLA, escalation, comments and attachments

- Release R3, workstream A, effort 2-2 sessions. Depends on: WP-13.S4, WP-03.S6.
- Schema: EXPAND (ServiceCase (new); ServiceCaseEvent (new); ServiceCaseAttachment (new; via documents)). Schema writer needed: Schema writer needed.
- Entitlement: Growth + Enterprise (proposed).
- Permissions: service-cases.read/handle/manage; requester sees own cases.
- Acceptance:
  - Employee submits, follows and resolves a request; owner, SLA and approvals recorded
  - Escalation on SLA breach uses the existing sla module and durable notifications
  - Handlers see only queues they belong to
  - Attachments are scoped and malware-scan hook ready
- QA and browser: Playwright journey: submit, assign, comment, resolve, SLA breach.

#### WP-13.S6 Confidential cases: grievances and disciplinary records

- Release R3, workstream A, effort 1-2 sessions. Depends on: WP-13.S5, WP-37.S2.
- Schema: EXPAND (ServiceCase (confidential flag, restricted access list); ConfidentialCaseAccessLog (new)). Schema writer needed: Schema writer needed. Aligns with the approved WP-37 incident confidentiality decisions.
- Entitlement: Growth + Enterprise (proposed).
- Permissions: confidential-cases.handle with explicit per-case access list; no broad privilege reads them.
- Acceptance:
  - Confidential cases are excluded from every broad dashboard, search and export
  - Identity of the reporter is restricted, access logged and audited; no false anonymity promise where identity is retained
  - Case access list is explicit and changes are audited
  - Retention configurable; legal review of jurisdiction rules is a separate gate
- QA and browser: API e2e disclosure matrix plus a Playwright restricted-access journey.
- Owner decision: Who administers confidential case access? Recommended: designated HR roles only, never tenant admin by default.

#### WP-13.S7 Knowledge base: articles, versions and audience

- Release R3, workstream A, effort 1-1 sessions. Depends on: WP-13.S1.
- Schema: EXPAND (KnowledgeArticle (new); KnowledgeArticleVersion (new)). Schema writer needed: Schema writer needed.
- Entitlement: Growth + Enterprise (proposed).
- Permissions: knowledge.read; knowledge.manage.
- Acceptance:
  - Versioned articles with draft, publish and archive; audience targeting
  - Search is tenant- and audience-scoped
  - Linked from catalogue items and cases
  - No external content fetching
- QA and browser: Playwright journey: author, publish, search as employee.

#### WP-13.S8 Surveys and pulse checks with anonymity thresholds

- Release R3, workstream A, effort 1-2 sessions. Depends on: WP-13.S1, WP-03.S6.
- Schema: EXPAND (Survey (new); SurveyQuestion (new); SurveyResponse (new)). Schema writer needed: Schema writer needed.
- Entitlement: Enterprise (proposed).
- Permissions: surveys.manage; employees respond; results restricted.
- Acceptance:
  - Responses stored without identity when the survey is anonymous; the UI states clearly when identity is retained
  - Results hidden below a minimum respondent threshold
  - One response per invited employee enforced without storing the link in anonymous mode
  - Reminders via notifications
- QA and browser: Playwright journey: create, respond, results hidden under threshold.
- Owner decision: Anonymity threshold default. Recommended: 5 respondents.

#### WP-13.S9 Recognition and feedback, plus employee-experience journeys

- Release R3, workstream C, effort 1-2 sessions. Depends on: WP-13.S2, WP-13.S5.
- Schema: EXPAND (Recognition (new)). Schema writer needed: Small migration, then QA; schema writer briefly.
- Entitlement: Growth + Enterprise (proposed).
- Permissions: recognition.give (all employees), recognition.manage.
- Acceptance:
  - Peer recognition visible to the audience chosen by the sender
  - No effect on pay or ratings; not a rating input
  - Moderation and removal audited
  - Full employee-experience Playwright suite (workspace, announcement, request, acknowledgement)
- QA and browser: Playwright suite across the WP-13 journeys plus entitlement regression.


### WP-10 Payroll localization and financial controls

#### WP-10.S1 Payroll engine audit, authoritative source register and independent fixture baseline

- Release R5, workstream C, effort 2-2 sessions. Depends on: WP-01.S1.
- Schema: NONE. Schema writer not needed: No schema writer; safe parallel start in the QA lane.
- Entitlement: Enterprise financial values per D04/ITEM-0258 pattern; payroll feature key payroll (existing plan placement unchanged).
- Permissions: None (tests, docs, bug records).
- Acceptance:
  - Every calculation path (gross, deductions, tax, contributions, loans, claims, overtime) read and listed with defects recorded as BUG records
  - Authoritative policy sources recorded with date and access status; unverified rates are marked, never assumed
  - Independent fixtures computed outside the engine (second implementation or spreadsheet evidence) for at least ten Pakistan scenarios, Decimal only
  - Findings classified: fix now (feeds S2-S6), plan, or accepted risk
- QA and browser: No browser; API-level fixture e2e and evidence under docs/programs/dp-master/evidence.
- Owner decision: Who supplies or verifies current Pakistan statutory rates? Recommended: owner nominates a qualified reviewer; slices continue with DRAFT policies and fixtures until reviewed. Not a blocker for unrelated work.

#### WP-10.S2 Effective-dated statutory policy versions with source citation and review state

- Release R5, workstream A, effort 2-2 sessions. Depends on: WP-10.S1.
- Schema: EXPAND (StatutoryPolicy (new); StatutoryPolicyVersion (new; effective from/to, source, reviewStatus); TaxRule (link to version, existing rows kept)). Schema writer needed: Schema writer needed.
- Entitlement: Enterprise financial values per D04/ITEM-0258 pattern; payroll feature key payroll (existing plan placement unchanged).
- Permissions: payroll.statutory.read/manage; publishing needs a second approver; qualified-review flag cannot be set by the author.
- Acceptance:
  - Policy versions are immutable once published and applied by payroll period effective date
  - DRAFT policies can be simulated but cannot finalize a run in a production-flagged tenant
  - Every version cites a source and a reviewer; rate changes audited
  - Existing TaxRule data migrated as published version 1 without changing results (golden fixtures from S1)
- QA and browser: API e2e with S1 golden fixtures unchanged after migration.

#### WP-10.S3 Pakistan income-tax slabs and annualized tax computation

- Release R5, workstream B, effort 2-2 sessions. Depends on: WP-10.S2.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: Enterprise financial values per D04/ITEM-0258 pattern; payroll feature key payroll (existing plan placement unchanged).
- Permissions: payroll.read; engine only.
- Acceptance:
  - Slab computation, annualization, YTD true-up and mid-year join/leave proven against independent fixtures
  - Rounding rule and currency explicit and configurable per policy
  - Tax-year boundary and effective-date change mid-period tested
  - No statutory compliance claim in UI copy; policy shows review state
- QA and browser: Fixture e2e (at least 15 cases) plus payroll preview Playwright check.

#### WP-10.S4 Employer and employee contributions: EOBI, provident fund, provincial social security

- Release R5, workstream B, effort 1-2 sessions. Depends on: WP-10.S2.
- Schema: EXPAND (Contribution rule rows on the existing contributions module (ceilings, rates, wage base)). Schema writer needed: Small schema change; schema writer briefly.
- Entitlement: Enterprise financial values per D04/ITEM-0258 pattern; payroll feature key payroll (existing plan placement unchanged).
- Permissions: payroll.statutory.manage.
- Acceptance:
  - Wage base, ceiling, floor and rate per contribution with effective dates
  - Employer and employee shares reported separately on the run and payslip
  - Exemptions by employee attribute are explicit, never implicit
  - Fixtures independently verified
- QA and browser: Fixture e2e plus payslip rendering check.

#### WP-10.S5 Approved variable inputs applied exactly once; overtime caps, rounding and night premium

- Release R5, workstream A, effort 2-3 sessions. Depends on: WP-10.S1, WP-09.S3, WP-15.S1.
- Schema: EXPAND (PayrollApprovedInput (new; idempotency key per source, period, employee); OvertimePolicy (cap, rounding, night premium columns where missing)). Schema writer needed: Schema writer needed.
- Entitlement: Enterprise financial values per D04/ITEM-0258 pattern; payroll feature key payroll (existing plan placement unchanged).
- Permissions: payroll.inputs.read/approve.
- Acceptance:
  - Approved overtime, bonus, claim and trip inputs are consumed once per period; replays and re-runs never double-pay
  - Overtime respects configured caps, rounding and night premiums without double counting overlapping rules (approved owner decision)
  - Inputs have source link and are immutable after consumption; corrections are new inputs
  - Interface contract for WP-33 approved inputs defined here and tested with a stub
- QA and browser: Fixture e2e (cap, rounding, night, overnight shift crossing a billing boundary) plus run replay test.

#### WP-10.S6 Payroll lock, reopen and reversal with maker-checker and audit

- Release R5, workstream A, effort 2-2 sessions. Depends on: WP-10.S5.
- Schema: EXPAND (PayrollRun (lock/reopen/reversal columns); PayrollReversal (new); PayrollException (state extension)). Schema writer needed: Schema writer needed.
- Entitlement: Enterprise financial values per D04/ITEM-0258 pattern; payroll feature key payroll (existing plan placement unchanged).
- Permissions: payroll.lock, payroll.reopen, payroll.reverse as separate privileges; reopen and reverse need a second approver.
- Acceptance:
  - Locked runs reject edits from every route including imports and adjustments
  - Reopen and reversal require reason and approver and leave a full audit chain
  - Unauthorized payment, edit and export attempts denied and audited
  - Reversal produces compensating lines, never deletes
- QA and browser: Playwright journey: preview, lock, attempt edit (denied), reopen with approval, reverse.

#### WP-10.S7 Payslip versioning and bank export hardening (no funds transfer)

- Release R5, workstream B, effort 1-2 sessions. Depends on: WP-10.S6.
- Schema: EXPAND (PayrollBankExport (template reference, checksum); Payslip version column if missing). Schema writer needed: Small schema change.
- Entitlement: Enterprise financial values per D04/ITEM-0258 pattern; payroll feature key payroll (existing plan placement unchanged).
- Permissions: payroll.export; bank details masked everywhere except the export file.
- Acceptance:
  - Payslips are versioned and regenerated only through a reversal or reopen
  - Configurable bank file templates; export checksum recorded and replay safe
  - Bank account numbers masked in UI, logs and API responses
  - Reconciliation of export lines to the run; no real transfer is performed in QA
- QA and browser: Playwright journey: export, checksum, masked UI; e2e masking assertions.

#### WP-10.S8 GL posting and payroll-to-ledger reconciliation

- Release R5, workstream B, effort 1-2 sessions. Depends on: WP-10.S6.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: Enterprise financial values per D04/ITEM-0258 pattern; payroll feature key payroll (existing plan placement unchanged).
- Permissions: payroll.gl.read/manage (existing keys extended).
- Acceptance:
  - Journal entries balance per run; posting rules versioned
  - Reconciliation report payroll vs journal with variance tolerance and exception list
  - Reposting after reversal creates new entries, no edits
  - Cost allocation consistent with PayrollCostAllocationLine
- QA and browser: API e2e reconciliation fixtures; Playwright report check.

#### WP-10.S9 Loans, claims, trips and deductions: recovery rules and settlement inputs

- Release R5, workstream B, effort 1-2 sessions. Depends on: WP-10.S5.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: Enterprise financial values per D04/ITEM-0258 pattern; payroll feature key payroll (existing plan placement unchanged).
- Permissions: Existing loans/claims/business-trips keys.
- Acceptance:
  - Installment recovery, partial deduction and carry-over fixtures pass
  - Claim and trip approvals flow into approved inputs once only
  - Final-settlement inputs published as a read contract for WP-08 (no WP-08 coupling)
  - Deduction ceiling configurable and tested
- QA and browser: Fixture e2e plus one Playwright claim-to-payslip journey.

#### WP-10.S10 Country extension contract (Qatar, UAE, UK) with honest unsupported status

- Release R5, workstream B, effort 1-1 sessions. Depends on: WP-10.S2.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: Enterprise financial values per D04/ITEM-0258 pattern; payroll feature key payroll (existing plan placement unchanged).
- Permissions: payroll.statutory.manage.
- Acceptance:
  - CountryPayrollProvider interface and registry with Pakistan as the only supported implementation
  - Other countries show Not supported with the missing capabilities, no compliance promise
  - Tenant country selection cannot silently reuse Pakistan rules
  - Documentation of extension steps
- QA and browser: API e2e plus a Playwright check of the unsupported state.

#### WP-10.S11 Payroll journeys, financial QA evidence and release gate

- Release R5, workstream C, effort 1-2 sessions. Depends on: WP-10.S7, WP-10.S8, WP-10.S9.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: Enterprise financial values per D04/ITEM-0258 pattern; payroll feature key payroll (existing plan placement unchanged).
- Permissions: None.
- Acceptance:
  - Full cycle journey (inputs, preview, lock, export, reverse) with synthetic data
  - Independent verification evidence attached for each fixture family
  - Plan entitlement regression and permission-propagation checks pass
  - Known issues and unsupported scope listed in the release manifest
- QA and browser: Full Playwright payroll flow plus financial fixture suite.


### WP-31 KPI definitions and scorecards

#### WP-31.S1 KPI definitions with typed safe expression engine

- Release R5, workstream A, effort 2-2 sessions. Depends on: WP-35.S1, WP-04.S3.
- Schema: EXPAND (KpiDefinition (new); KpiDefinitionVersion (new; immutable once published)). Schema writer needed: Schema writer needed; the expression engine library is lease-free and can start first.
- Entitlement: Growth + Enterprise for definitions and review flows; finance-linked values Enterprise (proposed, confirm at D04 review).
- Permissions: kpi.read/kpi.manage; matrix entity KPI_DEFINITIONS.
- Acceptance:
  - Formulas are a typed AST evaluated by a closed function library; no eval, no scripting; reusable by WP-33/34 as the single controlled-expression engine
  - Definition has source, unit, aggregation, direction, frequency, effective dates; versions immutable
  - Type and unit errors rejected at publish time with field-level messages
  - Property-based tests on the evaluator (division by zero, null, decimal precision)
- QA and browser: API e2e plus Playwright authoring journey.

#### WP-31.S2 KPI assignment: eligibility, targets, ranges, weights and effective dating

- Release R5, workstream A, effort 1-2 sessions. Depends on: WP-31.S1.
- Schema: EXPAND (KpiAssignment (new); KpiTarget (new)). Schema writer needed: Schema writer needed.
- Entitlement: Growth + Enterprise for definitions and review flows; finance-linked values Enterprise (proposed, confirm at D04 review).
- Permissions: kpi.assign; scope follows EMPLOYEES access.
- Acceptance:
  - Eligibility by role, department, site, grade and work profile with explicit overlap resolution
  - Weights must sum to the configured total per scorecard version; validation at save
  - Changes create a new effective-dated version, never an in-place edit of a finalized period
  - Out-of-scope employees counted, not named
- QA and browser: Playwright journey: assign, overlap conflict, weight validation.

#### WP-31.S3 Measurement sources: work, quality, utilization, evidence criteria and context normalization

- Release R5, workstream B, effort 2-2 sessions. Depends on: WP-31.S1, WP-37.S1, WP-15.S1, WP-30.S1.
- Schema: EXPAND (KpiSourceBinding (new)). Schema writer needed: Small schema change.
- Entitlement: Growth + Enterprise for definitions and review flows; finance-linked values Enterprise (proposed, confirm at D04 review).
- Permissions: kpi.manage.
- Acceptance:
  - Source registry binds only to approved metric contracts; DLP content, window titles and private telemetry are not selectable (denylist test)
  - Minimum sample size and evidence criteria; below threshold yields Unavailable with reason, distinct from zero
  - Complexity and context normalization is explicit and shown
  - Protected attributes are not available as inputs
- QA and browser: API e2e over synthetic nurse, BPO, factory, retail datasets.

#### WP-31.S4 Scorecard computation: snapshots, explanations and corrections

- Release R5, workstream A, effort 2-2 sessions. Depends on: WP-31.S2, WP-31.S3.
- Schema: EXPAND (KpiSnapshot (new; immutable); KpiCorrection (new)). Schema writer needed: Schema writer needed.
- Entitlement: Growth + Enterprise for definitions and review flows; finance-linked values Enterprise (proposed, confirm at D04 review).
- Permissions: kpi.read; employees read their own.
- Acceptance:
  - Snapshot stores inputs, formula version and results so recompute reproduces the same value
  - Per-KPI attainment only; no universal employee score and no ranking
  - Corrections are new records with reason; the original is preserved
  - Explanation lists every input and its source
- QA and browser: Reproducibility e2e (recompute equals snapshot) plus Playwright explanation view.

#### WP-31.S5 Scorecard screens by role template, employee self-view and contest path

- Release R5, workstream B, effort 2-2 sessions. Depends on: WP-31.S4, WP-30.S2.
- Schema: EXPAND (KpiContest (new)). Schema writer needed: Small schema change.
- Entitlement: Growth + Enterprise for definitions and review flows; finance-linked values Enterprise (proposed, confirm at D04 review).
- Permissions: kpi.contest for the employee; kpi.review for the reviewer.
- Acceptance:
  - Role templates for nurse, BPO agent, factory operator, property agent, retail, IT and manager
  - Employee sees own scorecard and explanation and may contest a value with evidence
  - Contest is routed to a reviewer who is not the subject; outcome versioned
  - No decision is automated from a scorecard
- QA and browser: Playwright journeys for three templates and a contest.

#### WP-31.S6 Transparent KPI suggestions with mandatory human review

- Release R5, workstream B, effort 1-1 sessions. Depends on: WP-31.S3.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: Growth + Enterprise for definitions and review flows; finance-linked values Enterprise (proposed, confirm at D04 review).
- Permissions: kpi.manage.
- Acceptance:
  - Suggestions are rule-based and show the rule and evidence behind each
  - A suggestion is only a draft until a named authorized reviewer accepts it
  - No LLM dependency; no protected traits as features
  - Accept and dismiss are audited
- QA and browser: API e2e plus Playwright accept and dismiss.

#### WP-31.S7 KPI package component for ALM and QA evidence

- Release R5, workstream C, effort 1-1 sessions. Depends on: WP-31.S5, WP-21.S1.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: Growth + Enterprise for definitions and review flows; finance-linked values Enterprise (proposed, confirm at D04 review).
- Permissions: customization.package privileges (existing).
- Acceptance:
  - KPI definition is a portable .djpkg component with logical keys; no target ids or secrets
  - Round trip DEV to UAT idempotent
  - Scenario evidence for the six industries
  - Traceability rows M-series updated
- QA and browser: Package round-trip e2e plus scenario evidence.


### WP-11 Continuous performance management

#### WP-11.S1 Goals and OKRs with alignment, check-ins and versioning

- Release R5, workstream A, effort 2-2 sessions. Depends on: WP-31.S2, WP-30.S1.
- Schema: EXPAND (Goal (new); GoalKeyResult (new); GoalCheckIn (new); GoalVersion (new)). Schema writer needed: Schema writer needed.
- Entitlement: Growth + Enterprise for definitions and review flows; finance-linked values Enterprise (proposed, confirm at D04 review).
- Permissions: goals.read/manage; employee edits own; visibility levels private, manager, team, company.
- Acceptance:
  - Employee and manager goals with parent alignment and versioned edits
  - Check-ins with progress and confidence; history preserved
  - Visibility controls enforced server-side
  - Closing a goal does not delete it
- QA and browser: Playwright journey: employee goal, manager alignment, check-in.

#### WP-11.S2 Link contributions and work items to goals

- Release R5, workstream B, effort 1-1 sessions. Depends on: WP-11.S1.
- Schema: EXPAND (GoalLink (new)). Schema writer needed: Small schema change.
- Entitlement: Growth + Enterprise for definitions and review flows; finance-linked values Enterprise (proposed, confirm at D04 review).
- Permissions: goals.manage; links only to records the actor can see.
- Acceptance:
  - Goals link to contributions and work items with a progress roll-up that is explainable
  - Hidden records are never exposed through a link
  - Roll-up is not an automatic rating
  - Duplicate links rejected
- QA and browser: API e2e plus Playwright link and roll-up.

#### WP-11.S3 Continuous feedback and one-to-ones reusing the meetings model

- Release R5, workstream A, effort 1-2 sessions. Depends on: WP-11.S1, WP-28.S3.
- Schema: EXPAND (FeedbackEntry (new); WorkMeeting (kind ONE_ON_ONE, confidential visibility)). Schema writer needed: Schema writer needed.
- Entitlement: Growth + Enterprise for definitions and review flows; finance-linked values Enterprise (proposed, confirm at D04 review).
- Permissions: feedback.give/read; one-to-one notes visible to the two participants only.
- Acceptance:
  - Feedback visibility private, manager or shared chosen by the giver; recipients see only what is shared
  - One-to-ones reuse WorkMeeting with a confidential visibility, no second meetings model
  - Agenda and action items link to goals
  - Retention configurable
- QA and browser: Playwright journey: give feedback, one-to-one with agenda.

#### WP-11.S4 Competency framework and role competency profiles

- Release R5, workstream A, effort 1-2 sessions. Depends on: WP-12.S1.
- Schema: EXPAND (Competency (new); CompetencyLevel (new); RoleCompetencyProfile (new)). Schema writer needed: Schema writer needed.
- Entitlement: Growth + Enterprise for definitions and review flows; finance-linked values Enterprise (proposed, confirm at D04 review).
- Permissions: competencies.read/manage.
- Acceptance:
  - Competencies link to skills from the WP-12 catalogue, not a second taxonomy
  - Level descriptors versioned
  - Role profiles by level and work profile
  - Assessments are inputs, not ratings
- QA and browser: Playwright journey: define competency, profile, view gap.

#### WP-11.S5 360 feedback with confidentiality thresholds

- Release R5, workstream A, effort 2-2 sessions. Depends on: WP-11.S3, WP-11.S4.
- Schema: EXPAND (FeedbackRequest (new); FeedbackResponse (new)). Schema writer needed: Schema writer needed.
- Entitlement: Growth + Enterprise for definitions and review flows; finance-linked values Enterprise (proposed, confirm at D04 review).
- Permissions: feedback360.manage; rater identity restricted.
- Acceptance:
  - Raters chosen with approval; minimum rater count before aggregate results appear
  - Peer identity is never shown; the UI states when identity is retained
  - Aggregates only for subject and authorized reviewer
  - No decision automation
- QA and browser: Playwright journey: request, respond, aggregate hidden below threshold.
- Owner decision: Minimum rater threshold. Recommended: 3.

#### WP-11.S6 Improvement plans, succession planning and appeals

- Release R5, workstream A, effort 2-2 sessions. Depends on: WP-11.S1, WP-11.S4.
- Schema: EXPAND (ImprovementPlan (new); ImprovementPlanStep (new); SuccessionPlan (new); SuccessionCandidate (new)). Schema writer needed: Schema writer needed.
- Entitlement: Enterprise (proposed; sensitive).
- Permissions: improvement-plans.manage; succession.manage restricted to HR and executives; appeals tracked.
- Acceptance:
  - Improvement plan steps with dates, evidence and human sign-off; employee can respond and appeal
  - Succession records restricted; candidates never see readiness labels about themselves unless HR chooses
  - Every outcome is a human decision with reason
  - No opaque ranking
- QA and browser: Playwright journey: plan, response, appeal.
- Owner decision: Succession plan visibility to the named successors. Recommended: hidden.

#### WP-11.S7 Performance experience screens and journeys

- Release R5, workstream C, effort 1-2 sessions. Depends on: WP-11.S5, WP-11.S6, WP-11.S2.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: Growth + Enterprise for definitions and review flows; finance-linked values Enterprise (proposed, confirm at D04 review).
- Permissions: Reuses above.
- Acceptance:
  - Employee and manager performance hubs with loading, empty and error states
  - Visibility matrix tested for every role
  - Accessibility at three widths
  - Entitlement regression
- QA and browser: Playwright suite for employee, manager, HR.


### WP-32 Review and appraisal cycles

#### WP-32.S1 Review cycle definitions and templates for every cycle kind

- Release R5, workstream A, effort 2-2 sessions. Depends on: WP-11.S1, WP-31.S2, WP-03.S5.
- Schema: EXPAND (ReviewCycleDefinition (new); ReviewTemplate (new); ReviewTemplateVersion (new)). Schema writer needed: Schema writer needed.
- Entitlement: Growth + Enterprise for definitions and review flows; finance-linked values Enterprise (proposed, confirm at D04 review).
- Permissions: reviews.manage; matrix entity REVIEW_CYCLES.
- Acceptance:
  - Monthly, quarterly, semiannual, annual, probation and ad hoc kinds plus custom cadence
  - Eligibility, join cutoff and proration rules versioned
  - Published template versions are immutable
  - Cycles may overlap and are independent
- QA and browser: Playwright journey: create annual and probation cycles.

#### WP-32.S2 Cycle instances, participants and eligibility resolution

- Release R5, workstream A, effort 2-2 sessions. Depends on: WP-32.S1, WP-08.S0b.
- Schema: EXPAND (ReviewCycle (new); ReviewParticipant (new); ReviewAssignment (new)). Schema writer needed: Schema writer needed.
- Entitlement: Growth + Enterprise for definitions and review flows; finance-linked values Enterprise (proposed, confirm at D04 review).
- Permissions: reviews.manage.
- Acceptance:
  - Generation is idempotent per definition and period
  - New joiners, leavers, leave and manager changes handled with explicit rules and recorded reasons
  - Overlapping cycles for the same employee are allowed and distinct
  - Reviewer routing resolves via current manager with override
- QA and browser: API e2e scenario matrix plus Playwright launch journey.

#### WP-32.S3 Self, manager and peer assessments with late submission

- Release R5, workstream A, effort 2-2 sessions. Depends on: WP-32.S2.
- Schema: EXPAND (ReviewResponse (new); ReviewResponseVersion (new)). Schema writer needed: Schema writer needed.
- Entitlement: Growth + Enterprise for definitions and review flows; finance-linked values Enterprise (proposed, confirm at D04 review).
- Permissions: reviews.respond; submitted responses immutable.
- Acceptance:
  - Forms render from the template version; partial drafts autosave
  - Late submissions flagged and permitted by window rule
  - Partial evidence yields Unavailable sections, not zero
  - Peer responses follow WP-11 confidentiality thresholds
- QA and browser: Playwright journey: self, manager and peer submission.

#### WP-32.S4 Calibration sessions without forced ranking

- Release R5, workstream A, effort 1-2 sessions. Depends on: WP-32.S3.
- Schema: EXPAND (CalibrationSession (new); CalibrationAdjustment (new)). Schema writer needed: Schema writer needed.
- Entitlement: Growth + Enterprise for definitions and review flows; finance-linked values Enterprise (proposed, confirm at D04 review).
- Permissions: reviews.calibrate for designated calibrators.
- Acceptance:
  - Distribution views for calibrators only; adjustments need reason and are versioned
  - No forced distribution; no automatic rating from KPI or AI alone
  - Employee-visible results appear only after approval
  - Audit of every adjustment
- QA and browser: Playwright journey: calibration with adjustment and reason.

#### WP-32.S5 Approval, finalization and immutable snapshots

- Release R5, workstream A, effort 2-2 sessions. Depends on: WP-32.S4, WP-31.S4.
- Schema: EXPAND (ReviewResult (new; versioned); ReviewSnapshot (new; criteria, KPI values)). Schema writer needed: Schema writer needed.
- Entitlement: Growth + Enterprise for definitions and review flows; finance-linked values Enterprise (proposed, confirm at D04 review).
- Permissions: reviews.approve; approver is never the reviewee.
- Acceptance:
  - Finalized cycle is not recomputed when later metric edits occur
  - Ratings are versioned and authorized; corrections are new versions
  - Snapshot freezes criteria, weights and KPI values
  - Workflow engine used for approval routing
- QA and browser: API e2e (late metric edit does not change a finalized result) plus Playwright approval.

#### WP-32.S6 Acknowledgement, dispute and appeal tracking

- Release R5, workstream A, effort 1-2 sessions. Depends on: WP-32.S5.
- Schema: EXPAND (ReviewAcknowledgement (new); ReviewAppeal (new)). Schema writer needed: Schema writer needed.
- Entitlement: Growth + Enterprise for definitions and review flows; finance-linked values Enterprise (proposed, confirm at D04 review).
- Permissions: reviews.acknowledge (own); reviews.appeal.handle.
- Acceptance:
  - Employee acknowledges or disputes with comment; acknowledgement is not agreement
  - Appeal handled by someone outside the review chain with a deadline
  - Outcome versioned with preserved original
  - No retaliation signals leak into manager dashboards
- QA and browser: Playwright journey: dispute and appeal outcome.

#### WP-32.S7 Cycle close, reporting and reward recommendations output

- Release R5, workstream B, effort 1-1 sessions. Depends on: WP-32.S6.
- Schema: EXPAND (ReviewRecommendation (new; recommendation only)). Schema writer needed: Small schema change.
- Entitlement: Growth + Enterprise for definitions and review flows; finance-linked values Enterprise (proposed, confirm at D04 review).
- Permissions: reviews.manage.
- Acceptance:
  - Close freezes the cycle and reports completion, lateness and distribution
  - Reward recommendations are advisory records; they do not create payroll or compensation changes (D13)
  - Interface to WP-33 is a read contract
  - Export respects field security
- QA and browser: API e2e plus Playwright close journey.

#### WP-32.S8 Appraisal journeys and cross-scenario QA

- Release R5, workstream C, effort 1-2 sessions. Depends on: WP-32.S7.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: Growth + Enterprise for definitions and review flows; finance-linked values Enterprise (proposed, confirm at D04 review).
- Permissions: None.
- Acceptance:
  - Employee, manager, HR and calibrator journeys at three widths
  - Overlapping cycle, new joiner and manager-change scenarios in browser
  - Entitlement and permission-propagation regression
  - Traceability rows H-series updated
- QA and browser: Full Playwright suite.


### WP-33 Compensation, bonus/increment and promotion cycles

#### WP-33.S1 Compensation and incentive cycle definitions, pools and eligibility

- Release R5, workstream A, effort 1-2 sessions. Depends on: WP-32.S7, WP-10.S5.
- Schema: EXPAND (CompensationCycle (new); CompensationPool (new); CompensationEligibilityRule (new)). Schema writer needed: Schema writer needed.
- Entitlement: Enterprise (financial values).
- Permissions: compensation.cycles.manage; figures behind compensation privilege.
- Acceptance:
  - Incentive and merit cycles are independent with their own budgets and calendars
  - Eligibility via the controlled-expression engine from WP-31.S1
  - Pool budgets enforced at proposal and approval time
  - Entitlement and field security proven
- QA and browser: Playwright journey: define merit cycle with pool.

#### WP-33.S2 Bonus and increment formulas: fixed, percentage, tiered, prorated, multipliers

- Release R5, workstream B, effort 2-2 sessions. Depends on: WP-33.S1, WP-31.S1.
- Schema: EXPAND (CompensationFormula (new); CompensationFormulaVersion (new)). Schema writer needed: Small schema change.
- Entitlement: Enterprise (financial values).
- Permissions: compensation.formulas.manage.
- Acceptance:
  - Formulas use the single typed expression engine; no scripting
  - Decimal arithmetic with explicit rounding and currency
  - Company, department and individual multipliers composed deterministically
  - Commission and spot awards supported as formula kinds
- QA and browser: Fixture e2e (fixed, tiered, prorated, multiplier combinations).

#### WP-33.S3 Proposals, discretionary adjustments and maker-checker approval

- Release R5, workstream A, effort 2-2 sessions. Depends on: WP-33.S2, WP-32.S5.
- Schema: EXPAND (CompensationProposal (new); CompensationProposalEvent (new)). Schema writer needed: Schema writer needed.
- Entitlement: Enterprise (financial values).
- Permissions: compensation.propose / compensation.approve; approver differs from proposer.
- Acceptance:
  - Manager proposes within the pool; discretionary change needs a reason
  - Maker-checker with budget re-check at approval
  - No decision is created from KPI, appraisal or AI output alone
  - Everything audited, nothing deleted
- QA and browser: Playwright journey: propose, over-budget blocked, approve.

#### WP-33.S4 Preview and simulation without writes

- Release R5, workstream B, effort 1-2 sessions. Depends on: WP-33.S3.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: Enterprise (financial values).
- Permissions: compensation.simulate.
- Acceptance:
  - Simulation computes cost, tax impact and budget use without writing any record
  - Same inputs yield identical output (determinism test)
  - Duplicate payout and budget-overrun fixtures flagged
  - Tax treatment shown as indicative and labelled, pending qualified review
- QA and browser: Fixture e2e plus Playwright simulation screen.

#### WP-33.S5 Effective-dated salary revision and promotion application exactly once

- Release R5, workstream A, effort 2-2 sessions. Depends on: WP-33.S3.
- Schema: EXPAND (CompensationProposal (appliedRevisionId, idempotency key); EmployeeCompensationHistory (existing; written through the service)). Schema writer needed: Schema writer needed.
- Entitlement: Enterprise (financial values).
- Permissions: compensation.apply.
- Acceptance:
  - Approved cycle produces exactly one effective compensation revision per employee, retry and concurrency safe
  - Promotion updates level and position through the employee service, not by direct writes
  - Historical records reproducible and reversal creates a compensating revision
  - Future-dated revisions apply at the effective date by scheduled job
- QA and browser: Concurrency e2e plus Playwright apply journey.

#### WP-33.S6 Payroll handoff of approved bonus inputs and reversals

- Release R5, workstream B, effort 1-2 sessions. Depends on: WP-33.S5, WP-10.S6.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: Enterprise (financial values).
- Permissions: compensation.apply; payroll.inputs.
- Acceptance:
  - Approved awards become payroll approved inputs exactly once per period
  - Duplicate payout fixtures pass; reversal produces a negative input
  - Tax and rounding fixtures pass
  - Locked payroll runs reject late inputs with a clear error
- QA and browser: Cross-module fixture e2e.

#### WP-33.S7 Compensation cycle screens, history and journeys

- Release R5, workstream C, effort 1-2 sessions. Depends on: WP-33.S6, WP-33.S4.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: Enterprise (financial values).
- Permissions: None new.
- Acceptance:
  - Cycle, proposal, simulation and history screens with all states
  - Field security visibility matrix tested
  - Legal and tax review flags visible; not blocking
  - Entitlement regression
- QA and browser: Playwright suite.


### WP-34 Benefits, rewards and total compensation

#### WP-34.S1 Benefit category taxonomy, eligibility, limits, frequency, carry-forward and renewal

- Release R5, workstream A, effort 2-2 sessions. Depends on: WP-10.S2, WP-31.S1.
- Schema: EXPAND (BenefitPolicy (category, eligibility expression, frequency, carryForward, renewal columns); BenefitPolicyVersion (new)). Schema writer needed: Schema writer needed.
- Entitlement: Growth + Enterprise for benefits; contribution and cost values Enterprise (proposed).
- Permissions: benefits.manage (existing) plus benefits.policy.publish.
- Acceptance:
  - Existing policies keep behaviour; new attributes default to current semantics
  - Eligibility per grade, site and employment type via controlled expressions
  - Limits, frequency and carry-forward enforced in the consumption path
  - Published versions immutable
- QA and browser: API e2e regression of existing benefit tests plus Playwright policy editor.

#### WP-34.S2 Dependents and healthcare benefit enrollment with restricted fields

- Release R5, workstream A, effort 2-2 sessions. Depends on: WP-34.S1.
- Schema: EXPAND (EmployeeDependent (new); BenefitEnrollment (extension of EmployeeBenefitAssignment)). Schema writer needed: Schema writer needed. Special-category data: qualified legal/privacy review is a rollout gate for each jurisdiction, not a blocker for building.
- Entitlement: Enterprise (proposed).
- Permissions: benefits.enroll; dependents.read restricted; medical details behind FieldSecurityPolicy.
- Acceptance:
  - Dependents with relationship and eligibility dates; documents restricted
  - Health benefit details visible only to the employee and benefits administrators
  - No medical detail in logs, exports or broad dashboards
  - Retention and erasure honoured
- QA and browser: Disclosure-matrix e2e plus Playwright enrollment.

#### WP-34.S3 Retirement and statutory benefits: provident fund, gratuity, pension records

- Release R5, workstream A, effort 2-2 sessions. Depends on: WP-34.S1, WP-10.S4.
- Schema: EXPAND (RetirementBenefitLedger (new)). Schema writer needed: Schema writer needed.
- Entitlement: Enterprise (proposed).
- Permissions: benefits.manage; ledger read for the employee.
- Acceptance:
  - Accrual ledger with employer and employee shares from contribution rules
  - Gratuity calculation parameters configurable, DRAFT until reviewed
  - No unsupported legal claim in UI
  - Reconciliation to payroll contributions
- QA and browser: Fixture e2e plus Playwright statement view.

#### WP-34.S4 Insurance and medical allowance consumption (OPD, IPD, maternity, dental, life, disability)

- Release R5, workstream B, effort 1-2 sessions. Depends on: WP-34.S2.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: Enterprise (proposed).
- Permissions: benefits.consume / claims existing keys.
- Acceptance:
  - Annual and per-event limits with consumption tracking on the existing BenefitConsumption model
  - Claims link to benefits and reduce balance once
  - Sensitive fields restricted as in S2
  - Expiry and renewal respected
- QA and browser: Fixture e2e plus Playwright claim consumption.

#### WP-34.S5 Allowances flowing to payroll inputs: fuel, mobile, internet, transport, meals, housing, remote equipment

- Release R5, workstream B, effort 1-2 sessions. Depends on: WP-34.S1, WP-10.S5.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: Enterprise (proposed).
- Permissions: benefits.manage.
- Acceptance:
  - Recurring and claim-based allowances produce approved payroll inputs once per period
  - Taxable treatment is a configurable flag with a review state, no built-in legal assumption
  - Proration for joiners and leavers
  - Fixtures for each allowance kind
- QA and browser: Fixture e2e.

#### WP-34.S6 Rewards records: incentives, recognition awards, profit-sharing and stock-option records

- Release R5, workstream A, effort 1-2 sessions. Depends on: WP-34.S1, WP-33.S5.
- Schema: EXPAND (RewardAward (new); EquityGrantRecord (new; record only)). Schema writer needed: Schema writer needed.
- Entitlement: Enterprise (proposed).
- Permissions: rewards.manage; employee reads own.
- Acceptance:
  - Award records with approval and payout link via approved inputs
  - Stock-option records are bookkeeping only, with no valuation or tax computation
  - Learning reimbursement and wellness benefits reuse claims
  - No unsupported legal or tax statement
- QA and browser: API e2e plus Playwright award journey.

#### WP-34.S7 Employee total rewards statement

- Release R5, workstream B, effort 1-2 sessions. Depends on: WP-34.S3, WP-34.S4, WP-34.S5, WP-33.S5.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: Enterprise (proposed).
- Permissions: rewards.statement.read (own); HR for others.
- Acceptance:
  - Statement derived only from approved data, with the data as-of date
  - Sensitive health details summarized, never itemized
  - PDF and screen versions identical in content
  - Not available to employees until HR publishes the cycle
- QA and browser: Playwright journey plus statement content e2e.

#### WP-34.S8 Benefits and rewards journeys, payroll reconciliation evidence

- Release R5, workstream C, effort 1-2 sessions. Depends on: WP-34.S7.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: Enterprise (proposed).
- Permissions: None.
- Acceptance:
  - Different policies per grade and site proven in browser
  - Expiry, limits, renewal, claims and payroll reconciliation fixtures pass
  - Sensitive detail restriction proven for every role
  - Entitlement regression
- QA and browser: Playwright suite plus fixture evidence.


### WP-16 Existing Windows desktop agent

#### WP-16.S1 Client-generated event identity and idempotent ingestion

- Release R6, workstream A, effort 2-2 sessions. Depends on: WP-04.S3, WP-30.S1.
- Schema: EXPAND (ActivityEvent (nullable clientEventId, partial unique per tenant and device)). Schema writer needed: Schema writer needed.
- Entitlement: Desktop agent feature key desktop-agent (existing placement).
- Permissions: None new; agent client auth.
- Acceptance:
  - Agent sends a stable event id; server accepts old agents without it and keeps the existing dedupe key as fallback
  - Same-timestamp samples no longer collapse; replay of an identical batch inserts nothing
  - Contract tested against the existing installer protocol; web-only tenants unaffected
  - DLP content capture stays disabled; no slice here enables or widens capture (OD-DLP-POLICY-TEXT is open).
- QA and browser: API e2e replay matrix; real-Electron smoke on a non-prod stack.

#### WP-16.S2 Historical duplicate analysis and governed cleanup (ITEM-0032)

- Release R6, workstream A, effort 2-2 sessions. Depends on: WP-16.S1.
- Schema: DESTRUCTIVE (ActivityEvent (duplicate rows removed or marked superseded after a dry run)). Schema writer needed: Schema writer needed; destructive, so ExecPlan and owner gate.
- Entitlement: Desktop agent (existing).
- Permissions: Platform-operated script; no tenant API.
- Acceptance:
  - Read-only report quantifies duplicates per tenant before any change
  - ExecPlan with backfill, rollback and expand-contract applies; rows are marked superseded first, never hard-deleted in the same release
  - Non-prod rehearsal on a copy; no PROD change under this program
  - Aggregates recomputed and compared before and after
- QA and browser: Rehearsal evidence; no browser.
- Owner decision: Run the cleanup against production? Recommended: separate owner-authorized release task, outside this program.

#### WP-16.S3 Authentication, refresh and revocation hardening

- Release R6, workstream B, effort 1-2 sessions. Depends on: WP-03.S5.
- Schema: NONE. Schema writer not needed: No schema writer; can start now.
- Entitlement: Desktop agent (existing).
- Permissions: None new.
- Acceptance:
  - Revoked device or session stops uploading within one refresh interval; proven with a test clock
  - Refresh token rotation and reuse detection tested
  - Session integrity on clock skew and restart
  - No tokens or content in logs
- QA and browser: API e2e plus real-Electron revocation smoke.

#### WP-16.S4 Offline queue, backoff and recovery with bounded storage

- Release R6, workstream B, effort 2-2 sessions. Depends on: WP-16.S1.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: Desktop agent (existing).
- Permissions: None.
- Acceptance:
  - Queue persists across restart and replays without duplicates
  - Storage and traffic are bounded with oldest-aggregate eviction and a visible diagnostic
  - Exponential backoff with jitter; no thundering herd after an outage
  - Sensitive content never queued
- QA and browser: Electron unit and smoke tests with simulated offline.

#### WP-16.S5 Secure updates and configuration delivery

- Release R6, workstream B, effort 2-2 sessions. Depends on: WP-16.S3.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: Desktop agent (existing).
- Permissions: app-releases existing keys.
- Acceptance:
  - Update manifest and installer verified (signature or pinned hash) before install
  - Config is versioned and signed or server-authenticated; downgrade refused
  - Existing installers keep working (compatibility test non-prod)
  - No auto-update to an unreviewed channel
- QA and browser: Local non-prod installer compatibility run.

#### WP-16.S6 Agent health, diagnostics, visible status and unsupported-capability reporting

- Release R6, workstream B, effort 1-2 sessions. Depends on: WP-16.S4, WP-17.S2.
- Schema: EXPAND (EmployeeDevice (health snapshot columns)). Schema writer needed: Small schema change.
- Entitlement: Desktop agent (existing).
- Permissions: agent diagnostics read for admins in scope.
- Acceptance:
  - Employee-visible status shows what is and is not collected
  - Unsupported capability is diagnosed visibly rather than failing silently
  - Logs are redacted and bounded
  - DLP content capture stays disabled; no slice here enables or widens capture (OD-DLP-POLICY-TEXT is open).
- QA and browser: Electron smoke plus admin diagnostics Playwright check.

#### WP-16.S7 Activity classification, aggregated summaries and retention

- Release R6, workstream A, effort 2-2 sessions. Depends on: WP-16.S4, WP-30.S1.
- Schema: EXPAND (ActivitySummary (new aggregate rows); AgentTrackingSettings (retention fields)). Schema writer needed: Schema writer needed.
- Entitlement: Desktop agent (existing).
- Permissions: Existing agent/DLP privileges; employee reads own summary.
- Acceptance:
  - Classification is rule-based and tenant-configurable; summaries minimized and aggregated
  - Retention job deletes detail beyond policy; proven by test
  - Employees see their own summary; no monitoring content feeds ratings
  - DLP content capture stays disabled; no slice here enables or widens capture (OD-DLP-POLICY-TEXT is open).
- QA and browser: API e2e plus Playwright employee summary.


### WP-22 Web/desktop experience and future mobile readiness

#### WP-22.S1 Web UI quality baseline: accessible tables and forms, bulk actions, lookup labels

- Release R6, workstream C, effort 2-2 sessions. Depends on: WP-04.S3, WP-05.S1.
- Schema: NONE. Schema writer not needed: No schema writer; start any time.
- Entitlement: All plans.
- Permissions: None.
- Acceptance:
  - Audit finds screens that show raw ids instead of lookup labels and records them as backlog items
  - Bulk actions check permission and scope per row
  - axe pass on the ten highest-traffic screens at three widths
  - Targeted date-format sweep regression tests included (approved owner item)
- QA and browser: Playwright axe sweep.

#### WP-22.S2 Shared-browser and kiosk duty and check-in workflows with appropriate identity

- Release R6, workstream A, effort 2-2 sessions. Depends on: WP-22.S1, WP-36.S3, WP-09.S3.
- Schema: EXPAND (KioskDevice (new); KioskSession (new; short lived)). Schema writer needed: Schema writer needed.
- Entitlement: Growth + Enterprise (proposed).
- Permissions: kiosk.manage; kiosk actions use a scoped, short-lived identity.
- Acceptance:
  - Kiosk actions require employee identification (badge or PIN) and expire fast
  - Session isolation: previous employee data is gone after logout or timeout
  - Allowed actions limited to duty checklist, check-in and acknowledgement
  - Device registered and revocable
- QA and browser: Playwright shared-device journey.
- Owner decision: Identification method: PIN, badge or both. Recommended: PIN default, badge optional.

#### WP-22.S3 Device management and shared-device logout isolation

- Release R6, workstream B, effort 1-1 sessions. Depends on: WP-22.S2.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: Growth + Enterprise (proposed).
- Permissions: kiosk.manage.
- Acceptance:
  - Admin lists, renames and revokes registered browsers
  - Revoked device is rejected on the next request
  - Idle timeout configurable
  - Audit of revocation
- QA and browser: Playwright journey.

#### WP-22.S4 Offline-compatible API contracts: idempotency keys, conflict semantics and ETags

- Release R6, workstream A, effort 2-2 sessions. Depends on: WP-04.S3.
- Schema: EXPAND (IdempotencyRecord (new, if no existing shared store is reusable)). Schema writer needed: Schema writer needed (small).
- Entitlement: All plans.
- Permissions: None.
- Acceptance:
  - Mutating frontline endpoints accept an idempotency key and replay returns the original result
  - Conflict detection returns structured 409 with server state
  - Contract documented and tested; no native code or dependency added
  - Retention of idempotency records bounded
- QA and browser: API contract e2e.

#### WP-22.S5 Localization and timezone completeness, RTL assessment

- Release R6, workstream B, effort 1-2 sessions. Depends on: WP-22.S1.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: All plans.
- Permissions: None.
- Acceptance:
  - Schedule-timezone bucketing used consistently in new surfaces (shared with WP-18.S2)
  - Tenant and user locale applied to date, number and currency
  - RTL feasibility assessment with findings recorded, no promise of Arabic support
  - Regression tests for the date-format sweep
- QA and browser: Playwright timezone and locale checks.

#### WP-22.S6 Secure attachment API and future push seam

- Release R6, workstream B, effort 1-2 sessions. Depends on: WP-22.S4.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: All plans.
- Permissions: documents existing.
- Acceptance:
  - Upload type and size limits, scan hook and signed short-lived download links
  - Attachments follow the owning record scope
  - Push seam is an interface and event contract only, no vendor SDK
  - Tests for oversize and wrong type
- QA and browser: API e2e.

#### WP-22.S7 Frontline journeys: keyboard, responsive and portal scope

- Release R6, workstream C, effort 1-2 sessions. Depends on: WP-22.S3, WP-22.S6.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: All plans.
- Permissions: None.
- Acceptance:
  - Keyboard-only completion of duty, leave and attendance flows
  - Portal access scoped to the right data
  - Shared device logout proven
  - No native mobile code or dependency present (guard test)
- QA and browser: Playwright suite at 390 px.


### WP-23 Integration and data management center

#### WP-23.S1 Integration connection registry with encrypted credentials and environment references

- Release R6, workstream A, effort 2-2 sessions. Depends on: WP-21.S1, WP-05.S1.
- Schema: EXPAND (IntegrationConnection (new); IntegrationConnectionHealth (new)). Schema writer needed: Schema writer needed.
- Entitlement: Enterprise (proposed; basic import/export stays Growth).
- Permissions: integrations.read/manage; secrets only via SecretEncryptionService.
- Acceptance:
  - Connections are reusable, tenant-scoped and reference environment, not secrets
  - Secrets never returned or logged; redaction test
  - Health check recorded; failures do not leak credentials
  - Existing attendance integrations unchanged
- QA and browser: API e2e redaction plus Playwright management page.

#### WP-23.S2 Scoped API clients, versioning policy and documented public contracts

- Release R6, workstream A, effort 2-2 sessions. Depends on: WP-23.S1.
- Schema: EXPAND (ApiClient (new; hashed secret); ApiClientScope (new)). Schema writer needed: Schema writer needed.
- Entitlement: Enterprise (proposed).
- Permissions: integrations.api.manage.
- Acceptance:
  - Client credentials grant narrow scopes mapped to existing privileges
  - Rate limits per client
  - OpenAPI for the selected resources is generated and checked in CI
  - Cross-tenant access denied in tests
- QA and browser: API e2e scope matrix.

#### WP-23.S3 Inbound webhooks and signed callbacks with replay protection

- Release R6, workstream B, effort 1-2 sessions. Depends on: WP-23.S2.
- Schema: EXPAND (WebhookEvent (new)). Schema writer needed: Small schema change.
- Entitlement: Enterprise (proposed).
- Permissions: Public routes with signature; integrations.manage.
- Acceptance:
  - HMAC, timestamp window and nonce store
  - Idempotent processing keyed by provider event id
  - Failures logged without payload secrets
  - Rate limited, no tenant enumeration
- QA and browser: Signature and replay e2e.

#### WP-23.S4 Outbound webhooks with retries and dead-letter

- Release R6, workstream A, effort 2-2 sessions. Depends on: WP-23.S2, WP-03.S6.
- Schema: EXPAND (WebhookSubscription (new); WebhookDelivery (new)). Schema writer needed: Schema writer needed.
- Entitlement: Enterprise (proposed).
- Permissions: integrations.manage.
- Acceptance:
  - Subscriptions per event type; payloads signed
  - Delivery uses the transactional outbox; retries with backoff and a dead-letter state
  - Replay of a delivery is manual and audited
  - SSRF guard on destination URLs
- QA and browser: API e2e with failing endpoint fixture.

#### WP-23.S5 Saved mappings, transforms, validation and dry run

- Release R6, workstream B, effort 2-2 sessions. Depends on: WP-23.S1.
- Schema: EXPAND (DataMappingProfile (transform columns)). Schema writer needed: Small schema change.
- Entitlement: Growth (basic) + Enterprise (advanced transforms; proposed).
- Permissions: data-management existing keys.
- Acceptance:
  - Transform library is closed and typed
  - Dry run reports row-level errors without writes
  - Mapping versions pinned to jobs
  - Mapping validation covers type, required and lookup
- QA and browser: API e2e plus Playwright mapping editor.

#### WP-23.S6 Batch and scheduled jobs, idempotent reimport, deduplication

- Release R6, workstream B, effort 2-2 sessions. Depends on: WP-23.S5.
- Schema: EXPAND (DataJob (schedule columns)). Schema writer needed: Small schema change.
- Entitlement: Growth + Enterprise (proposed).
- Permissions: data-management existing keys.
- Acceptance:
  - Rerunning a job on the same source creates no duplicates
  - Scheduling is tenant-scoped with a bounded concurrency
  - Row errors downloadable
  - Large file within the performance budget
- QA and browser: Idempotency e2e.

#### WP-23.S7 Integration center: monitoring, logs, rate limits and secret redaction UI

- Release R6, workstream B, effort 2-2 sessions. Depends on: WP-23.S4, WP-23.S6.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: Enterprise (proposed).
- Permissions: integrations.read.
- Acceptance:
  - One page lists connections, jobs, webhooks and failures with filters
  - Redaction verified in rendered output
  - Alerts for repeated failures through the notification catalogue
  - Loading, empty and error states
- QA and browser: Playwright journey.

#### WP-23.S8 Generic REST connector with synthetic data and failure fixtures

- Release R6, workstream C, effort 1-2 sessions. Depends on: WP-23.S7.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: Enterprise (proposed).
- Permissions: integrations.use.
- Acceptance:
  - Connector pulls and pushes synthetic records with mapping and dedup
  - Failure fixtures: timeout, 429, malformed payload, partial success
  - No individual third-party connector is declared ready without credentials and contract tests
  - Manual import alternative remains available
- QA and browser: Contract e2e plus Playwright run.


### WP-19 Advanced automation

#### WP-19.S1 Typed action-provider registry v2 (contract and entitlement-aware selection)

- Release R3, workstream A, effort 2-2 sessions. Depends on: WP-03.S6, WP-04.S3.
- Schema: NONE. Schema writer not needed: No schema writer; early (R3) because WP-07 depends on actions.
- Entitlement: Growth + Enterprise (workflow engine entitlement unchanged).
- Permissions: Execution identity per action; workflow.manage unchanged.
- Acceptance:
  - Each provider declares schema, entitlement, required privileges, execution identity and allowed transaction stages
  - Inaccessible or incompatible actions are not selectable in the builder
  - Registry has exactly one home (extends the typed action registry completed under WP-03.S6)
  - Unit tests prove stage compatibility rules
- QA and browser: API e2e; builder Playwright selection check.

#### WP-19.S2 Early domain action providers: recruitment, lifecycle tasks, digests

- Release R3, workstream B, effort 1-2 sessions. Depends on: WP-19.S1, WP-07.S9.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: Growth + Enterprise.
- Permissions: Per provider.
- Acceptance:
  - CREATE_TASK, NOTIFY_ROLE, REQUEST_APPROVAL and START_ONBOARDING_TASKS are available as providers
  - Digests can be triggered from a workflow without bypassing recipient eligibility
  - Each provider is idempotent per run step
  - Failures are reported honestly in the run ledger
- QA and browser: API e2e with mock delivery.

#### WP-19.S3 Graph definition schema v2: nested conditions, branches and switch

- Release R7, workstream A, effort 2-2 sessions. Depends on: WP-19.S1, WP-03.S2.
- Schema: EXPAND (WorkflowVersion (graph definition column, v1 read-compatible)). Schema writer needed: Schema writer needed.
- Entitlement: Growth + Enterprise.
- Permissions: workflow.manage.
- Acceptance:
  - v1 workflows execute unchanged and convert losslessly
  - Branch and switch evaluate fail-closed (existing WP-03.S1 rule)
  - Validation rejects unreachable nodes and cycles outside bounded loops
  - Version pinning for in-flight runs
- QA and browser: API e2e conversion and branch matrix.

#### WP-19.S4 Durable waits, timeouts and schedules

- Release R7, workstream A, effort 2-2 sessions. Depends on: WP-19.S3, WP-03.S3.
- Schema: EXPAND (WorkflowRunStep (wakeAt, waitKind); WorkflowTimer (new)). Schema writer needed: Schema writer needed.
- Entitlement: Growth + Enterprise.
- Permissions: workflow.manage.
- Acceptance:
  - A run waiting on a timer survives restart and version publish
  - Timeout path executes exactly once
  - Scheduled triggers are timezone-aware
  - Timer sweep is bounded and observable
- QA and browser: Restart-survival e2e.

#### WP-19.S5 Parallel paths, bounded loops, fan-out and child workflows with execution budgets

- Release R7, workstream A, effort 2-2 sessions. Depends on: WP-19.S4.
- Schema: EXPAND (WorkflowRun (parentRunId, budget counters)). Schema writer needed: Schema writer needed.
- Entitlement: Growth + Enterprise.
- Permissions: workflow.manage.
- Acceptance:
  - Fan-out bounded by configured limits per tenant
  - Recursion depth and total step budgets enforced with a clear failure
  - Child runs cancel with parent
  - Budgets visible in run history
- QA and browser: Budget and recursion e2e.

#### WP-19.S6 Selective retry, cancellation and compensation

- Release R7, workstream A, effort 2-2 sessions. Depends on: WP-19.S5.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: Growth + Enterprise.
- Permissions: workflow.run.manage.
- Acceptance:
  - Retry reruns only failed steps with preserved outputs
  - Cancellation stops pending steps and runs registered compensation
  - Compensation failure is surfaced, never swallowed
  - Audit of every manual action
- QA and browser: API e2e plus Playwright run-detail actions.

#### WP-19.S7 Manual and webhook triggers with replay protection

- Release R7, workstream B, effort 1-2 sessions. Depends on: WP-19.S3.
- Schema: EXPAND (WorkflowTriggerCredential (new; hashed secret)). Schema writer needed: Small schema change.
- Entitlement: Enterprise (webhook triggers; proposed).
- Permissions: workflow.trigger.manage; public webhook route @Public with rate limit and signature.
- Acceptance:
  - Signed requests with timestamp window and nonce replay protection
  - Secrets hashed and shown once; rotation supported
  - Manual trigger respects the invoking user privileges
  - No tenant enumeration on failure
- QA and browser: Signature and replay e2e.

#### WP-19.S8 Transactional data actions through domain services

- Release R7, workstream A, effort 2-2 sessions. Depends on: WP-19.S1, WP-19.S3.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: Enterprise (proposed).
- Permissions: Per target entity privilege evaluated for the execution identity.
- Acceptance:
  - Create and update actions call existing domain services only; no raw SQL or scripts
  - Transaction stage compatibility enforced; unsafe external actions refused in synchronous stages
  - Execution identity privileges are checked per action
  - Failed action rolls back with the domain transaction where in-transaction
- QA and browser: API e2e including rollback and privilege denial.

#### WP-19.S9 Approval, task and escalation actions

- Release R7, workstream B, effort 1-2 sessions. Depends on: WP-19.S4, WP-19.S2.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: Growth + Enterprise.
- Permissions: Per provider.
- Acceptance:
  - Approval step waits durably and resumes on decision
  - Escalation after timeout re-routes with audit
  - Task actions integrate with the work queue
  - Cancellation cleans up pending approvals
- QA and browser: API e2e plus approval Playwright.

#### WP-19.S10 Connector action seam for integration framework

- Release R7, workstream B, effort 1-1 sessions. Depends on: WP-19.S8, WP-23.S4.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: Enterprise (proposed).
- Permissions: integrations.use.
- Acceptance:
  - Actions call outbound connections via the registry only
  - Never inside a synchronous domain transaction
  - Retries and idempotency keys applied
  - Secrets never appear in run history
- QA and browser: API e2e with synthetic connector.

#### WP-19.S11 Run history, observability and load tests

- Release R7, workstream C, effort 1-2 sessions. Depends on: WP-19.S6, WP-19.S9.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: Growth + Enterprise.
- Permissions: workflow.run.read.
- Acceptance:
  - Run list and detail with step timeline and filtering
  - Complex process survives restart and version change (end-to-end evidence)
  - Load test at the performance budget
  - Traceability A-series updated
- QA and browser: Full engine e2e and Playwright run detail.


### WP-20 Workflow and BPF designers

#### WP-20.S1 Shared definition model, validation and dry-run simulation service

- Release R7, workstream A, effort 2-2 sessions. Depends on: WP-19.S3, WP-21.S1.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: Growth + Enterprise.
- Permissions: workflow.manage.
- Acceptance:
  - One definition format serves simple and advanced views
  - Dry run executes with sample payload and produces no side effects (asserted)
  - Validation messages are node-addressable
  - No second engine
- QA and browser: API e2e dry-run no-effects assertion.

#### WP-20.S2 Simple rule builder completion: multi-recipient rules for non-technical HR

- Release R7, workstream B, effort 2-2 sessions. Depends on: WP-20.S1, WP-03.S4.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: Growth + Enterprise.
- Permissions: workflow.manage.
- Acceptance:
  - HR creates a multi-recipient rule without code
  - Only accessible and compatible actions appear
  - Preview shows resolved recipients and template
  - Existing rules open unchanged
- QA and browser: Playwright journey for a nontechnical rule.

#### WP-20.S3 Advanced graph view over the same definition

- Release R7, workstream B, effort 2-3 sessions. Depends on: WP-20.S2.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: Enterprise (proposed).
- Permissions: workflow.manage.
- Acceptance:
  - Graph and simple view edit the same stored definition
  - Keyboard-accessible node editing; no new heavy dependency without justification
  - Invalid graphs cannot be activated
  - Undo and draft autosave
- QA and browser: Playwright journey plus axe.
- Owner decision: Use a graph library or build on SVG? Recommended: justify the smallest dependency in the ADR before adding any.

#### WP-20.S4 Publish, activate and deactivate lifecycle with version diff

- Release R7, workstream B, effort 1-1 sessions. Depends on: WP-20.S1.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: Growth + Enterprise.
- Permissions: workflow.publish.
- Acceptance:
  - Publishing needs validation to pass
  - Deactivate stops new runs; in-flight runs follow the pinned version
  - Version diff shows structural changes
  - Audit of publish and deactivate
- QA and browser: Playwright journey.

#### WP-20.S5 Run history and step troubleshooting UI

- Release R7, workstream B, effort 1-2 sessions. Depends on: WP-19.S6, WP-20.S4.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: Growth + Enterprise.
- Permissions: workflow.run.read.
- Acceptance:
  - Step-level status, inputs and outputs with redaction
  - Failed step shows reason and retry action for privileged users
  - Filtering by definition, status and time
  - Pagination at the database
- QA and browser: Playwright journey.

#### WP-20.S6 Simulation UI with sample payload and no-effect proof

- Release R7, workstream B, effort 1-1 sessions. Depends on: WP-20.S1, WP-20.S3.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: Growth + Enterprise.
- Permissions: workflow.manage.
- Acceptance:
  - Pick sample record or paste payload; sees path taken
  - Banner and server flag prove no effects
  - Missing data highlighted
  - Rate limited
- QA and browser: Playwright journey.

#### WP-20.S7 Business process flow definitions: stages, required fields, checklists, guards

- Release R7, workstream A, effort 2-2 sessions. Depends on: WP-20.S1, WP-35.S1.
- Schema: EXPAND (BusinessProcessFlow (new); BusinessProcessFlowVersion (new); BusinessProcessStage (new)). Schema writer needed: Schema writer needed.
- Entitlement: Enterprise (proposed).
- Permissions: bpf.manage; matrix entity BPF.
- Acceptance:
  - Stages with required fields, checklist, role and ownership, transition guards and conditional stages
  - Published versions immutable
  - Definition shares the guard expression engine with workflows
  - Validation rejects unreachable stages
- QA and browser: Playwright authoring journey.

#### WP-20.S8 BPF runtime state engine with transactional validation and history

- Release R7, workstream A, effort 2-3 sessions. Depends on: WP-20.S7.
- Schema: EXPAND (BusinessProcessInstance (new); BusinessProcessTransition (new; append-only)). Schema writer needed: Schema writer needed.
- Entitlement: Enterprise (proposed).
- Permissions: bpf.advance on the bound record; guards evaluated server-side.
- Acceptance:
  - Stage progression validated in the same transaction as the record change
  - Reopen and completion recorded; instances pinned to a version
  - Concurrent advance results in one success and one conflict
  - No bypass through the generic entity API (guard test)
- QA and browser: API e2e concurrency plus Playwright stage advance.

#### WP-20.S9 BPF guided UI on runtime record pages

- Release R7, workstream B, effort 2-2 sessions. Depends on: WP-20.S8.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: Enterprise (proposed).
- Permissions: bpf.advance.
- Acceptance:
  - Stage bar on StandardModuleRecordPage with required field prompts
  - Lifecycle history panel
  - Accessible keyboard stage navigation
  - Loading, empty and error states
- QA and browser: Playwright journey on a custom module record.

#### WP-20.S10 Module shortcuts to the same definition and ALM components for workflows and BPF

- Release R7, workstream C, effort 1-2 sessions. Depends on: WP-20.S9, WP-20.S4.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: Enterprise (proposed).
- Permissions: customization.package (existing).
- Acceptance:
  - Module pages link to the one definition; no duplicate engine or table
  - Workflow and BPF are portable .djpkg components with logical keys
  - DEV to UAT round trip idempotent
  - Traceability A-series complete for the designer
- QA and browser: Package round-trip e2e plus journey.


### WP-24 AI and process intelligence

#### WP-24.S1 AI gateway contract: provider abstraction, tenant opt-in, budgets and kill switch

- Release R7, workstream A, effort 2-2 sessions. Depends on: WP-23.S1.
- Schema: EXPAND (AiUsageLedger (new); TenantAiSetting (new)). Schema writer needed: Schema writer needed.
- Entitlement: Enterprise (proposed; optional).
- Permissions: ai.manage; off by default.
- Acceptance:
  - No provider key means the feature is off; core flows never depend on it
  - Budgets and rate limits per tenant with a hard stop
  - Prompts and outputs redacted in logs; usage ledger audited
  - Tenant data never leaves without explicit opt-in
- QA and browser: API e2e with a fake provider.
- Owner decision: Which model provider(s) are allowed? Recommended: owner chooses; build behind the provider interface.

#### WP-24.S2 Permission-aware grounded assistant with source citations

- Release R7, workstream B, effort 2-3 sessions. Depends on: WP-24.S1, WP-18.S2.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: Enterprise (proposed; optional).
- Permissions: ai.use; retrieval runs as the asking user.
- Acceptance:
  - Answers cite retrievable sources the user may read; unavailable data is stated as such
  - Cross-tenant and over-privilege retrieval denied in tests
  - Prompt-injection corpus does not change behaviour
  - No autonomous actions
- QA and browser: Synthetic injection and cross-tenant suites plus Playwright.

#### WP-24.S3 Workflow draft suggestions and document parsing assistance with human confirmation

- Release R7, workstream B, effort 2-2 sessions. Depends on: WP-24.S1, WP-20.S2.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: Enterprise (proposed; optional).
- Permissions: ai.use + target privilege.
- Acceptance:
  - Suggested drafts are saved as drafts only, never published
  - Parsing results are advisory with confidence and diffs
  - No hiring, firing or pay decision suggestions are executable
  - Budgeting applied
- QA and browser: API e2e plus Playwright confirmation journey.

#### WP-24.S4 Grounded operational summaries and digests narrative

- Release R7, workstream B, effort 1-2 sessions. Depends on: WP-24.S2, WP-29.S1.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: Enterprise (proposed; optional).
- Permissions: ai.use.
- Acceptance:
  - Summaries only from data the reader may see
  - Every claim is traceable to a source row
  - Fallback to non-AI digest when disabled
  - Uncertainty displayed
- QA and browser: Grounding and fallback e2e.

#### WP-24.S5 Process mining from event and approval timestamps

- Release R7, workstream B, effort 2-2 sessions. Depends on: WP-18.S2, WP-20.S5.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: Enterprise (proposed).
- Permissions: analytics.process.read.
- Acceptance:
  - Cycle time and wait-time per step from stored timestamps; no AI needed
  - Bottleneck explanations cite measured durations
  - Aggregated by team and process, not an employee ranking
  - Performance within budget
- QA and browser: API e2e plus Playwright view.

#### WP-24.S6 Workforce scenario simulator (staffing, shift, salary and project capacity costs)

- Release R7, workstream B, effort 2-2 sessions. Depends on: WP-15.S2, WP-09.S3, WP-33.S4.
- Schema: EXPAND (ScenarioRun (new; saved parameters and results)). Schema writer needed: Small schema change.
- Entitlement: Enterprise (financial values).
- Permissions: scenarios.manage; cost output behind financial privilege.
- Acceptance:
  - Deterministic engine, no AI dependency
  - What-if changes never write operational data
  - Cost values hidden without the financial privilege
  - Result reproducible from saved parameters
- QA and browser: Fixture e2e plus Playwright.

#### WP-24.S7 Explainable recommendations and impact graph without invasive inference

- Release R7, workstream B, effort 1-2 sessions. Depends on: WP-24.S5, WP-31.S6.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: Enterprise (proposed; optional).
- Permissions: analytics.read.
- Acceptance:
  - Every recommendation lists its rule, inputs and uncertainty
  - Impact graph uses existing organizational and work links only
  - No inference of sensitive attributes; guard test on the source list
  - Human accept or dismiss recorded
- QA and browser: API e2e plus Playwright.

#### WP-24.S8 AI safety evaluation harness and release gate

- Release R7, workstream C, effort 1-2 sessions. Depends on: WP-24.S4, WP-24.S7.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: Enterprise (proposed; optional).
- Permissions: None.
- Acceptance:
  - Synthetic prompt injection, cross-tenant and over-disclosure suites run in CI against a fake provider
  - Cost and rate limit tests
  - Evidence stored for the R7 gate
  - Marketing claims limited to what the harness proves
- QA and browser: CI suite.


### WP-25 Industry packages and commercial alignment

#### WP-25.S1 Industry and work-profile onboarding wizard

- Release R7, workstream B, effort 2-2 sessions. Depends on: WP-21.S1, WP-35.S2.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: All plans (modules enabled only within entitlements).
- Permissions: tenant-settings existing.
- Acceptance:
  - Wizard selects industry and work profiles and enables only entitled modules
  - Re-running is idempotent and shows a diff before applying
  - Never changes plan or price
  - Navigation simplified per D03
- QA and browser: Playwright wizard journey.

#### WP-25.S2 Role workspaces and the default-configuration pack framework

- Release R7, workstream A, effort 2-2 sessions. Depends on: WP-25.S1, WP-13.S1.
- Schema: EXPAND (ConfigurationPackInstall (new)). Schema writer needed: Small schema change.
- Entitlement: Growth + Enterprise (proposed).
- Permissions: customization.package existing.
- Acceptance:
  - Packs are .djpkg compositions of existing components with dependency checks
  - Install is atomic and records what was installed
  - Uninstall preserves tenant data
  - Existing agreements and entitlements unchanged
- QA and browser: Package e2e plus Playwright.

#### WP-25.S3 Pack: healthcare and BPO (synthetic scenarios)

- Release R7, workstream B, effort 2-2 sessions. Depends on: WP-25.S2, WP-12.S7, WP-37.S2.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: Per module entitlement.
- Permissions: None.
- Acceptance:
  - Pack configures shifts, duties, skills, incidents and daily updates through the shared platform, no fork
  - Section 7 synthetic scenarios pass in browser
  - No claim of clinical or regulatory compliance
  - Entitlement enforcement proven
- QA and browser: Scenario Playwright suite.

#### WP-25.S4 Pack: manufacturing and real estate

- Release R7, workstream B, effort 2-2 sessions. Depends on: WP-25.S2, WP-14.S4, WP-31.S5.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: Per module entitlement.
- Permissions: None.
- Acceptance:
  - Pack configuration via shared components only
  - Scenario journeys pass
  - Equipment and downtime flows included for manufacturing
  - Retainer and billing-period flows included where applicable
- QA and browser: Scenario Playwright suite.

#### WP-25.S5 Pack: retail, professional services and general services

- Release R7, workstream B, effort 2-2 sessions. Depends on: WP-25.S2, WP-09.S3.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: Per module entitlement.
- Permissions: None.
- Acceptance:
  - Pack configuration via shared components only
  - Scenario journeys pass
  - Project, retainer and utilization flows for professional services
  - Packs are independently installable
- QA and browser: Scenario Playwright suite.

#### WP-25.S6 Client delivery portal with approved aggregates

- Release R7, workstream A, effort 2-3 sessions. Depends on: WP-25.S2, WP-22.S7, WP-15.S2.
- Schema: EXPAND (ClientPortalAccess (new); ClientPortalShare (new)). Schema writer needed: Schema writer needed.
- Entitlement: Enterprise (proposed).
- Permissions: client-portal.manage; external identity scoped to explicit shares.
- Acceptance:
  - Portal shows only approved aggregates (progress, milestones, retainer hours) chosen by the tenant
  - No private employee data ever returned; response-shape guard test
  - External users cannot reach any tenant API outside the portal scope
  - Share revocation is immediate
- QA and browser: Disclosure e2e plus Playwright portal journey.
- Owner decision: Client identity method: magic link or external user accounts. Recommended: magic link with short sessions for the first release.

#### WP-25.S7 Commercial alignment: entitlement matrix, partner documentation and claims register

- Release R7, workstream C, effort 1-2 sessions. Depends on: WP-25.S3, WP-25.S4, WP-25.S5.
- Schema: NONE. Schema writer not needed: No schema writer.
- Entitlement: Not applicable (no pricing change).
- Permissions: None.
- Acceptance:
  - Exactly three catalog plans plus custom are verified against the shipped entitlement matrix
  - Each marketing claim maps to a verified readiness record
  - No automatic pricing or agreement changes
  - Partner documentation published to docs only
- QA and browser: Plan entitlement regression across all plans.

