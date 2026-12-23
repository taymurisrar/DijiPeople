# Engineering Control Center

> **Generated file — do not edit by hand.** Rebuild with `node scripts/generate-dashboards.mjs`,
> then publish with `node scripts/sync-obsidian.mjs`. Edits made in the vault are lost on the next sync.

## State

| | |
|---|---|
| Active sessions | **4** |
| Active parent tasks | 6 |
| Active work packages | 5 |
| Blocked work packages | 0 |
| Work packages waiting on the user | 0 |
| Open questions | 1 |
| Sessions declaring a schema write | 0 |
| Open CRITICAL | **5** |
| Open HIGH | 53 |
| Awaiting Architect triage | 5 |
| Owner decisions pending | 17 |
| QA coverage gaps | 299 |
| Scenarios blocked by infrastructure | 0 |

## Backlog health

Whether the outstanding work is *actionable*, as opposed to merely valid.
A record nobody owns, with no acceptance criteria and no next action,
survives every review by being unfalsifiable.

| | |
|---|---|
| Ownerless actionable records | 0 |
| No acceptance criteria | 273 |
| No next action | 273 |
| Aging — 7d / 30d / 90d | 248 / 239 / 146 |
| Architecture and technical debt | 13 |
| Security gaps | 39 |
| Database gaps | 24 |

Ranked next-best actions weigh blast radius rather than severity alone, and
are computed on demand so the reasons travel with the ranking:

```bash
node scripts/backlog-review.mjs        # health detectors and NEXT_BEST_ACTIONS
node scripts/agent-health.mjs          # AGENT_HEALTH_REGRESSIONS
```

## Active Sessions

| Session | Task | Title | Status | Branch | Target | Leases | Schema |
|---|---|---|---|---|---|---|---|
| [[SESSION-0139-dp-master-continuation-wp-15-s2-wp-38-s3-wp-18-s2-wp-37-secu|SESSION-0139]] | — | DP-MASTER continuation: WP-15.S2, WP-38.S3, WP-18.S2, WP-37, security dispositions | ACTIVE | `agent/dp-master-continue` | `develop` | — | NO |
| [[SESSION-0138-dp-master-wp-01-baseline-traceability-and-r1-foundation-slic|SESSION-0138]] | — | DP-MASTER WP-01 baseline, traceability and R1 foundation slices | ACTIVE | `agent/dp-master-wp01-baseline` | `develop` | — | NO |
| [[SESSION-0137-dependency-alert-remediation-111-dependabot-alerts-p0-exposu|SESSION-0137]] | — | Dependency alert remediation: 111 Dependabot alerts, P0 exposure triage | ACTIVE | `agent/dependency-alert-remediation` | `develop` | — | NO |
| [[SESSION-0130-starter-go-live-remediation-dp-qa-002-010-011-012-005-and-p2|SESSION-0130]] | — | Starter go-live remediation: DP-QA-002/010/011/012/005 and P2/P3 | ACTIVE | `agent/starter-golive-remediation` | `develop` | — | NO |

## Active Tasks and Work Packages

| Task | Title | Type | Size | Progress | Current | Ready next | Blocked |
|---|---|---|---|---|---|---|---|
| [[TASK-0004-autonomous-framework-v2-architect-only-orchestration-multi-s|TASK-0004]] | Autonomous framework v2 — Architect-only orchestration, multi-session safety, develop integration, persistent QA | FRAMEWORK | PROGRAM | 11/11 | — | — | — |
| [[TASK-0007-commercial-platform-completion-transactional-legal-and-lifec|TASK-0007]] | Commercial platform completion — transactional, legal and lifecycle half | FEATURE | PROGRAM | 16/16 | — | — | — |
| [[TASK-0008-self-service-customer-onboarding-tenant-provisioning-domain-|TASK-0008]] | Self-service customer onboarding, tenant provisioning, domain routing and central login | FEATURE | LARGE | 11/11 | — | — | — |
| [[TASK-0028-enterprise-reports-and-analytics-platform|TASK-0028]] | Enterprise Reports and Analytics platform | FEATURE | LARGE | 5/15 | WP-08 | — | — |
| [[TASK-0038-complete-multi-payment-billing-end-to-end|TASK-0038]] | Complete multi-payment billing end-to-end | FEATURE | LARGE | 0/8 | WP-01 | — | — |
| [[TASK-0039-dp-master-program-workforce-operating-platform-master-plan-v|TASK-0039]] | DP-MASTER program - workforce operating platform (master plan v1.0) | FEATURE | LARGE | 0/1 | — | WP-01 | — |

## Branch model

```
main        production deployment branch   ← RELEASE / DEPLOY / HOTFIX_PRODUCTION only
  ↑
develop     autonomous integration branch  ← every ordinary task
  ↑
agent/*     isolated implementation branches
```

An ordinary task finishes with `MAIN_CHANGE_STATUS = UNTOUCHED` and
`DEVELOP_SYNC_STATUS = SYNCED`. Branch state is read from the repository
rather than published here, because a note cannot be evidence about a ref:

```bash
node scripts/repo-health.mjs --main-baseline <sha-at-task-start>
```

## Live state is deliberately not in this note

Heartbeats, the write leases held this minute, `DATABASE_WRITER` and the
develop merge queue live in the repository's shared Git directory, not in
Git. They change between one command and the next, so publishing them here
would produce a note that is never current and can never pass a drift check.

```bash
node scripts/session.mjs list                    # sessions, leases, DATABASE_WRITER, queue
node scripts/session.mjs check --paths <paths>   # classify proposed work
node scripts/repo-health.mjs                     # branches, worktrees, integration lock
node scripts/backlog-review.mjs                  # aging, revalidation, duplicates
node scripts/db-preflight.mjs                    # schema, migrations, client, local database
node scripts/sync-obsidian.mjs --verify           # source orphans, graph orphans, links, parity
node scripts/ci-metrics.mjs collect               # CI durations, cancellations, regression triggers
```

What this note carries is the durable half: which sessions and tasks exist,
what they own, and what the backlog and QA systems currently say.

## Open Critical

| ID | Title | Type | Severity | Status | Affected | Architect |
|---|---|---|---|---|---|---|
| [[BUG-3110-a-live-production-database-password-sits-permanently-in-the-|BUG-3110]] | A live production database password sits permanently in the public git history | SECURITY | CRITICAL | OPEN | services/api | FIX_NOW |
| [[BUG-3152-post-users-userid-roles-lets-a-delegated-role-assignment-adm|BUG-3152]] | POST /users/:userId/roles lets a delegated role-assignment admin self-grant GLOBAL_ADMIN | AUTHORIZATION | CRITICAL | FIXED | api:users/users.service.ts, api:users/users.controller.ts | DONE |
| [[BUG-3154-employee-bank-accounts-ibans-cnics-and-tax-identifiers-are-s|BUG-3154]] | Employee bank accounts, IBANs, CNICs and tax identifiers are stored in plaintext beside an unused AES-256-GCM service | DATA_INTEGRITY | CRITICAL | OPEN | api:employees, api:compensation | PLAN_REQUIRED |
| [[BUG-3155-fieldsecurityrule-masking-is-enforced-only-in-the-browser-th|BUG-3155]] | FieldSecurityRule masking is enforced only in the browser; the API sends the unmasked value | AUTHORIZATION | CRITICAL | OPEN | api:employees | FIX_NOW |
| [[BUG-3862-new-critical-advisories-in-next-js-and-proxy-addr-and-a-cros|BUG-3862]] | New critical advisories in Next.js and proxy-addr, and a cross-tenant nodemailer advisory, block every develop integration | SECURITY | CRITICAL | FIXED | apps/web, apps/admin, apps/landing, notifications | FIX_NOW |

## Owner Decisions Pending

Questions where the engineering is understood and the **product answer is**
**not**. No agent may resolve one by implementing a side of it.

- [[ITEM-0131-production-hr-and-payroll-data-has-no-backup-the-database-is|ITEM-0131]] — **Production HR and payroll data has no backup: the database is on the Neon free plan**
- [[BUG-3178-no-malware-scanning-exists-anywhere-the-tenant-setting-that-|BUG-3178]] — **No malware scanning exists anywhere; the tenant setting that claims it does is inert**
- [[BUG-3180-the-render-service-cannot-be-rebuilt-from-the-repository-sev|BUG-3180]] — **The Render service cannot be rebuilt from the repository: seven boot-required env vars are absent from render.yaml**
- [[BUG-3181-single-environment-no-staging-one-neon-branch-one-stripe-acc|BUG-3181]] — **Single environment: no staging, one Neon branch, one Stripe account, one email sender, and demo data in production**
- [[BUG-3182-no-per-tenant-restore-is-possible-restoring-one-tenant-means|BUG-3182]] — **No per-tenant restore is possible: restoring one tenant means rolling back all of them**
- [[BUG-3333-tenant-buyers-choose-their-own-currency-and-the-three-price-|BUG-3333]] — **Tenant buyers choose their own currency and the three price schedules are not equivalent**
- [[ITEM-0132-no-multi-factor-authentication-exists-anywhere-including-for|ITEM-0132]] — **No multi-factor authentication exists anywhere, including for platform super admins**
- [[BUG-3845-admin-security-policies-settings-page-is-a-static-mock-that-|BUG-3845]] — **Admin Security policies settings page is a static mock that saves nothing**
- [[ITEM-0237-idle-back-off-for-the-outbox-and-data-job-pollers-to-let-neo|ITEM-0237]] — **Worker polling load on Neon: decide autosuspend and connection pooling, then bound the pollers**
- [[ITEM-0259-retainers-cannot-link-to-a-customer-contract-record-the-cont|ITEM-0259]] — **Retainers cannot link to a customer contract record: the contracts module holds DijiPeople platform agreements and a tenant has no customer-contract model**
- [[ITEM-0193-decide-whether-the-hr-role-may-manage-notification-events|ITEM-0193]] — **Decide whether the hr role may manage notification events**
- [[ITEM-0222-triage-the-monitoring-incident-queue-bulk-resolve-incidents-|ITEM-0222]] — **Triage the monitoring incident queue: bulk-resolve incidents covered by fixed records, and add bulk triage by fingerprint**
- [[ITEM-0223-decide-which-lifecycle-events-the-platform-must-emit-to-the-|ITEM-0223]] — **Decide which lifecycle events the platform must emit to the Events stream**
- [[ITEM-0224-decide-whether-business-rule-rejections-should-be-recorded-b|ITEM-0224]] — **Decide whether business-rule rejections should be recorded but not queued as incidents**
- [[ITEM-0227-automatic-commission-accrual-from-collected-invoices|ITEM-0227]] — **Automatic commission accrual from collected invoices**
- [[ITEM-0229-agreement-template-55b74891-content-decisions-and-signer-not|ITEM-0229]] — **Agreement template 55b74891 content decisions and signer notification gaps**
- [[ITEM-0191-decide-whether-custom-modules-need-their-own-access-keys-ins|ITEM-0191]] — **Decide whether custom modules need their own access keys instead of the shared custom-records privilege**

## QA Coverage Gaps

A task touching one of these areas on the named dimension pulls closing the
gap into scope — or files a `TEST_GAP` item and says so.

| Area | Dimension |
|---|---|
| [[PLAN-001-authentication|authentication]] | DATABASE |
| [[PLAN-001-authentication|authentication]] | INTEGRATION |
| [[PLAN-001-authentication|authentication]] | BROWSER |
| [[PLAN-002-authorization|authorization]] | API |
| [[PLAN-002-authorization|authorization]] | DATABASE |
| [[PLAN-002-authorization|authorization]] | INTEGRATION |
| [[PLAN-002-authorization|authorization]] | BROWSER |
| [[PLAN-003-tenant-isolation|tenant-isolation]] | API |
| [[PLAN-003-tenant-isolation|tenant-isolation]] | INTEGRATION |
| [[PLAN-003-tenant-isolation|tenant-isolation]] | BROWSER |
| [[PLAN-004-commercial-onboarding|commercial-onboarding]] | UNIT |
| [[PLAN-004-commercial-onboarding|commercial-onboarding]] | DATABASE |
| [[PLAN-004-commercial-onboarding|commercial-onboarding]] | INTEGRATION |
| [[PLAN-004-commercial-onboarding|commercial-onboarding]] | SECURITY |
| [[PLAN-005-lead-management|lead-management]] | DATABASE |
| [[PLAN-005-lead-management|lead-management]] | INTEGRATION |
| [[PLAN-005-lead-management|lead-management]] | E2E |
| [[PLAN-005-lead-management|lead-management]] | BROWSER |
| [[PLAN-006-partner-lifecycle|partner-lifecycle]] | UNIT |
| [[PLAN-006-partner-lifecycle|partner-lifecycle]] | DATABASE |
| [[PLAN-006-partner-lifecycle|partner-lifecycle]] | INTEGRATION |
| [[PLAN-006-partner-lifecycle|partner-lifecycle]] | E2E |
| [[PLAN-006-partner-lifecycle|partner-lifecycle]] | SECURITY |
| [[PLAN-007-tenant-provisioning|tenant-provisioning]] | API |
| [[PLAN-007-tenant-provisioning|tenant-provisioning]] | DATABASE |
| [[PLAN-007-tenant-provisioning|tenant-provisioning]] | INTEGRATION |
| [[PLAN-007-tenant-provisioning|tenant-provisioning]] | BROWSER |
| [[PLAN-007-tenant-provisioning|tenant-provisioning]] | SECURITY |
| [[PLAN-008-agent-desktop|agent-desktop]] | UNIT |
| [[PLAN-008-agent-desktop|agent-desktop]] | API |
| [[PLAN-008-agent-desktop|agent-desktop]] | DATABASE |
| [[PLAN-008-agent-desktop|agent-desktop]] | E2E |
| [[PLAN-009-attendance|attendance]] | API |
| [[PLAN-009-attendance|attendance]] | DATABASE |
| [[PLAN-009-attendance|attendance]] | BROWSER |
| [[PLAN-009-attendance|attendance]] | PERFORMANCE |
| [[PLAN-010-payroll|payroll]] | API |
| [[PLAN-010-payroll|payroll]] | DATABASE |
| [[PLAN-010-payroll|payroll]] | INTEGRATION |
| [[PLAN-010-payroll|payroll]] | E2E |
| [[PLAN-010-payroll|payroll]] | BROWSER |
| [[PLAN-010-payroll|payroll]] | PERFORMANCE |
| [[PLAN-011-runtime-modules|runtime-modules]] | API |
| [[PLAN-011-runtime-modules|runtime-modules]] | DATABASE |
| [[PLAN-011-runtime-modules|runtime-modules]] | INTEGRATION |
| [[PLAN-011-runtime-modules|runtime-modules]] | E2E |
| [[PLAN-011-runtime-modules|runtime-modules]] | BROWSER |
| [[PLAN-012-deployment-release|deployment-release]] | API |
| [[PLAN-012-deployment-release|deployment-release]] | INTEGRATION |
| [[PLAN-012-deployment-release|deployment-release]] | E2E |
| [[PLAN-012-deployment-release|deployment-release]] | BROWSER |
| [[PLAN-012-deployment-release|deployment-release]] | SECURITY |
| [[PLAN-013-landing|landing]] | UNIT |
| [[PLAN-013-landing|landing]] | API |
| [[PLAN-013-landing|landing]] | DATABASE |
| [[PLAN-013-landing|landing]] | INTEGRATION |
| [[PLAN-013-landing|landing]] | E2E |
| [[PLAN-013-landing|landing]] | SECURITY |
| [[PLAN-013-landing|landing]] | PERFORMANCE |
| [[PLAN-014-outbox|outbox]] | UNIT |
| [[PLAN-014-outbox|outbox]] | INTEGRATION |
| [[PLAN-014-outbox|outbox]] | E2E |
| [[PLAN-014-outbox|outbox]] | PERFORMANCE |
| [[PLAN-015-legal|legal]] | UNIT |
| [[PLAN-015-legal|legal]] | API |
| [[PLAN-015-legal|legal]] | E2E |
| [[PLAN-015-legal|legal]] | BROWSER |
| [[PLAN-015-legal|legal]] | SECURITY |
| [[PLAN-016-seat-billing|seat-billing]] | UNIT |
| [[PLAN-016-seat-billing|seat-billing]] | INTEGRATION |
| [[PLAN-016-seat-billing|seat-billing]] | E2E |
| [[PLAN-016-seat-billing|seat-billing]] | SECURITY |
| [[PLAN-016-seat-billing|seat-billing]] | PERFORMANCE |
| [[PLAN-017-subscription-orders|subscription-orders]] | UNIT |
| [[PLAN-017-subscription-orders|subscription-orders]] | API |
| [[PLAN-017-subscription-orders|subscription-orders]] | INTEGRATION |
| [[PLAN-017-subscription-orders|subscription-orders]] | E2E |
| [[PLAN-017-subscription-orders|subscription-orders]] | BROWSER |
| [[PLAN-017-subscription-orders|subscription-orders]] | SECURITY |
| [[PLAN-017-subscription-orders|subscription-orders]] | PERFORMANCE |
| [[PLAN-018-subscription-changes|subscription-changes]] | UNIT |
| [[PLAN-018-subscription-changes|subscription-changes]] | API |
| [[PLAN-018-subscription-changes|subscription-changes]] | INTEGRATION |
| [[PLAN-018-subscription-changes|subscription-changes]] | E2E |
| [[PLAN-018-subscription-changes|subscription-changes]] | BROWSER |
| [[PLAN-018-subscription-changes|subscription-changes]] | SECURITY |
| [[PLAN-018-subscription-changes|subscription-changes]] | PERFORMANCE |
| [[PLAN-019-platform-admin|platform-admin]] | UNIT |
| [[PLAN-019-platform-admin|platform-admin]] | API |
| [[PLAN-019-platform-admin|platform-admin]] | DATABASE |
| [[PLAN-019-platform-admin|platform-admin]] | INTEGRATION |
| [[PLAN-020-billing|billing]] | UNIT |
| [[PLAN-020-billing|billing]] | API |
| [[PLAN-020-billing|billing]] | DATABASE |
| [[PLAN-020-billing|billing]] | INTEGRATION |
| [[PLAN-020-billing|billing]] | E2E |
| [[PLAN-020-billing|billing]] | BROWSER |
| [[PLAN-020-billing|billing]] | SECURITY |
| [[PLAN-020-billing|billing]] | PERFORMANCE |
| [[PLAN-021-settings|settings]] | API |
| [[PLAN-021-settings|settings]] | DATABASE |
| [[PLAN-021-settings|settings]] | INTEGRATION |
| [[PLAN-021-settings|settings]] | E2E |
| [[PLAN-021-settings|settings]] | BROWSER |
| [[PLAN-021-settings|settings]] | SECURITY |
| [[PLAN-021-settings|settings]] | PERFORMANCE |
| [[PLAN-022-approvals|approvals]] | API |
| [[PLAN-022-approvals|approvals]] | DATABASE |
| [[PLAN-022-approvals|approvals]] | INTEGRATION |
| [[PLAN-022-approvals|approvals]] | E2E |
| [[PLAN-022-approvals|approvals]] | BROWSER |
| [[PLAN-022-approvals|approvals]] | SECURITY |
| [[PLAN-022-approvals|approvals]] | PERFORMANCE |
| [[PLAN-023-leave|leave]] | API |
| [[PLAN-023-leave|leave]] | DATABASE |
| [[PLAN-023-leave|leave]] | INTEGRATION |
| [[PLAN-023-leave|leave]] | E2E |
| [[PLAN-023-leave|leave]] | BROWSER |
| [[PLAN-023-leave|leave]] | SECURITY |
| [[PLAN-023-leave|leave]] | PERFORMANCE |
| [[PLAN-030-monitoring|monitoring]] | API |
| [[PLAN-030-monitoring|monitoring]] | DATABASE |
| [[PLAN-030-monitoring|monitoring]] | INTEGRATION |
| [[PLAN-030-monitoring|monitoring]] | E2E |
| [[PLAN-030-monitoring|monitoring]] | BROWSER |
| [[PLAN-030-monitoring|monitoring]] | SECURITY |
| [[PLAN-030-monitoring|monitoring]] | PERFORMANCE |
| [[PLAN-031-routing|routing]] | API |
| [[PLAN-031-routing|routing]] | DATABASE |
| [[PLAN-031-routing|routing]] | INTEGRATION |
| [[PLAN-031-routing|routing]] | E2E |
| [[PLAN-031-routing|routing]] | BROWSER |
| [[PLAN-031-routing|routing]] | SECURITY |
| [[PLAN-031-routing|routing]] | PERFORMANCE |
| [[PLAN-034-reports|reports]] | UNIT |
| [[PLAN-034-reports|reports]] | API |
| [[PLAN-034-reports|reports]] | DATABASE |
| [[PLAN-034-reports|reports]] | INTEGRATION |
| [[PLAN-034-reports|reports]] | E2E |
| [[PLAN-034-reports|reports]] | BROWSER |
| [[PLAN-034-reports|reports]] | SECURITY |
| [[PLAN-034-reports|reports]] | PERFORMANCE |
| [[PLAN-038-notifications|notifications]] | UNIT |
| [[PLAN-038-notifications|notifications]] | DATABASE |
| [[PLAN-038-notifications|notifications]] | E2E |
| [[PLAN-038-notifications|notifications]] | BROWSER |
| [[PLAN-038-notifications|notifications]] | SECURITY |
| [[PLAN-039-entitlement-enforcement|entitlement-enforcement]] | API |
| [[PLAN-039-entitlement-enforcement|entitlement-enforcement]] | DATABASE |
| [[PLAN-039-entitlement-enforcement|entitlement-enforcement]] | INTEGRATION |
| [[PLAN-039-entitlement-enforcement|entitlement-enforcement]] | E2E |
| [[PLAN-039-entitlement-enforcement|entitlement-enforcement]] | BROWSER |
| [[PLAN-039-entitlement-enforcement|entitlement-enforcement]] | SECURITY |
| [[PLAN-039-entitlement-enforcement|entitlement-enforcement]] | PERFORMANCE |
| [[PLAN-040-employees|employees]] | UNIT |
| [[PLAN-040-employees|employees]] | DATABASE |
| [[PLAN-040-employees|employees]] | INTEGRATION |
| [[PLAN-040-employees|employees]] | E2E |
| [[PLAN-040-employees|employees]] | BROWSER |
| [[PLAN-040-employees|employees]] | SECURITY |
| [[PLAN-040-employees|employees]] | PERFORMANCE |
| [[PLAN-057-growth-demo|growth-demo]] | API |
| [[PLAN-057-growth-demo|growth-demo]] | DATABASE |
| [[PLAN-057-growth-demo|growth-demo]] | INTEGRATION |
| [[PLAN-057-growth-demo|growth-demo]] | BROWSER |
| [[PLAN-057-growth-demo|growth-demo]] | SECURITY |
| [[PLAN-057-growth-demo|growth-demo]] | PERFORMANCE |
| [[PLAN-058-work-management|work-management]] | UNIT |
| [[PLAN-058-work-management|work-management]] | API |
| [[PLAN-058-work-management|work-management]] | DATABASE |
| [[PLAN-058-work-management|work-management]] | INTEGRATION |
| [[PLAN-058-work-management|work-management]] | BROWSER |
| [[PLAN-058-work-management|work-management]] | SECURITY |
| [[PLAN-058-work-management|work-management]] | PERFORMANCE |
| [[PLAN-059-work-quality|work-quality]] | UNIT |
| [[PLAN-059-work-quality|work-quality]] | API |
| [[PLAN-059-work-quality|work-quality]] | DATABASE |
| [[PLAN-059-work-quality|work-quality]] | INTEGRATION |
| [[PLAN-059-work-quality|work-quality]] | BROWSER |
| [[PLAN-059-work-quality|work-quality]] | SECURITY |
| [[PLAN-059-work-quality|work-quality]] | PERFORMANCE |
| [[PLAN-060-work-incidents|work-incidents]] | UNIT |
| [[PLAN-060-work-incidents|work-incidents]] | API |
| [[PLAN-060-work-incidents|work-incidents]] | DATABASE |
| [[PLAN-060-work-incidents|work-incidents]] | INTEGRATION |
| [[PLAN-060-work-incidents|work-incidents]] | BROWSER |
| [[PLAN-060-work-incidents|work-incidents]] | SECURITY |
| [[PLAN-060-work-incidents|work-incidents]] | PERFORMANCE |
| [[PLAN-061-work-skills|work-skills]] | UNIT |
| [[PLAN-061-work-skills|work-skills]] | API |
| [[PLAN-061-work-skills|work-skills]] | DATABASE |
| [[PLAN-061-work-skills|work-skills]] | INTEGRATION |
| [[PLAN-061-work-skills|work-skills]] | BROWSER |
| [[PLAN-061-work-skills|work-skills]] | SECURITY |
| [[PLAN-061-work-skills|work-skills]] | PERFORMANCE |
| [[PLAN-062-work-training|work-training]] | UNIT |
| [[PLAN-062-work-training|work-training]] | API |
| [[PLAN-062-work-training|work-training]] | DATABASE |
| [[PLAN-062-work-training|work-training]] | INTEGRATION |
| [[PLAN-062-work-training|work-training]] | E2E |
| [[PLAN-062-work-training|work-training]] | BROWSER |
| [[PLAN-062-work-training|work-training]] | SECURITY |
| [[PLAN-062-work-training|work-training]] | PERFORMANCE |
| [[PLAN-063-work-certifications|work-certifications]] | UNIT |
| [[PLAN-063-work-certifications|work-certifications]] | API |
| [[PLAN-063-work-certifications|work-certifications]] | DATABASE |
| [[PLAN-063-work-certifications|work-certifications]] | INTEGRATION |
| [[PLAN-063-work-certifications|work-certifications]] | E2E |
| [[PLAN-063-work-certifications|work-certifications]] | BROWSER |
| [[PLAN-063-work-certifications|work-certifications]] | SECURITY |
| [[PLAN-063-work-certifications|work-certifications]] | PERFORMANCE |
| [[PLAN-064-work-qualifications|work-qualifications]] | UNIT |
| [[PLAN-064-work-qualifications|work-qualifications]] | API |
| [[PLAN-064-work-qualifications|work-qualifications]] | DATABASE |
| [[PLAN-064-work-qualifications|work-qualifications]] | INTEGRATION |
| [[PLAN-064-work-qualifications|work-qualifications]] | E2E |
| [[PLAN-064-work-qualifications|work-qualifications]] | BROWSER |
| [[PLAN-064-work-qualifications|work-qualifications]] | SECURITY |
| [[PLAN-064-work-qualifications|work-qualifications]] | PERFORMANCE |
| [[PLAN-065-work-development|work-development]] | UNIT |
| [[PLAN-065-work-development|work-development]] | API |
| [[PLAN-065-work-development|work-development]] | DATABASE |
| [[PLAN-065-work-development|work-development]] | INTEGRATION |
| [[PLAN-065-work-development|work-development]] | E2E |
| [[PLAN-065-work-development|work-development]] | BROWSER |
| [[PLAN-065-work-development|work-development]] | SECURITY |
| [[PLAN-065-work-development|work-development]] | PERFORMANCE |
| [[PLAN-066-recruitment-requisitions|recruitment-requisitions]] | UNIT |
| [[PLAN-066-recruitment-requisitions|recruitment-requisitions]] | API |
| [[PLAN-066-recruitment-requisitions|recruitment-requisitions]] | DATABASE |
| [[PLAN-066-recruitment-requisitions|recruitment-requisitions]] | INTEGRATION |
| [[PLAN-066-recruitment-requisitions|recruitment-requisitions]] | E2E |
| [[PLAN-066-recruitment-requisitions|recruitment-requisitions]] | BROWSER |
| [[PLAN-066-recruitment-requisitions|recruitment-requisitions]] | SECURITY |
| [[PLAN-066-recruitment-requisitions|recruitment-requisitions]] | PERFORMANCE |
| [[PLAN-067-announcements|announcements]] | UNIT |
| [[PLAN-067-announcements|announcements]] | API |
| [[PLAN-067-announcements|announcements]] | DATABASE |
| [[PLAN-067-announcements|announcements]] | INTEGRATION |
| [[PLAN-067-announcements|announcements]] | E2E |
| [[PLAN-067-announcements|announcements]] | BROWSER |
| [[PLAN-067-announcements|announcements]] | SECURITY |
| [[PLAN-067-announcements|announcements]] | PERFORMANCE |
| [[PLAN-068-policy-acknowledgements|policy-acknowledgements]] | UNIT |
| [[PLAN-068-policy-acknowledgements|policy-acknowledgements]] | API |
| [[PLAN-068-policy-acknowledgements|policy-acknowledgements]] | DATABASE |
| [[PLAN-068-policy-acknowledgements|policy-acknowledgements]] | INTEGRATION |
| [[PLAN-068-policy-acknowledgements|policy-acknowledgements]] | E2E |
| [[PLAN-068-policy-acknowledgements|policy-acknowledgements]] | BROWSER |
| [[PLAN-068-policy-acknowledgements|policy-acknowledgements]] | SECURITY |
| [[PLAN-068-policy-acknowledgements|policy-acknowledgements]] | PERFORMANCE |
| [[PLAN-069-service-catalogue|service-catalog]] | UNIT |
| [[PLAN-069-service-catalogue|service-catalog]] | API |
| [[PLAN-069-service-catalogue|service-catalog]] | DATABASE |
| [[PLAN-069-service-catalogue|service-catalog]] | INTEGRATION |
| [[PLAN-069-service-catalogue|service-catalog]] | E2E |
| [[PLAN-069-service-catalogue|service-catalog]] | BROWSER |
| [[PLAN-069-service-catalogue|service-catalog]] | SECURITY |
| [[PLAN-069-service-catalogue|service-catalog]] | PERFORMANCE |
| [[PLAN-070-knowledge|knowledge]] | UNIT |
| [[PLAN-070-knowledge|knowledge]] | API |
| [[PLAN-070-knowledge|knowledge]] | DATABASE |
| [[PLAN-070-knowledge|knowledge]] | INTEGRATION |
| [[PLAN-070-knowledge|knowledge]] | E2E |
| [[PLAN-070-knowledge|knowledge]] | BROWSER |
| [[PLAN-070-knowledge|knowledge]] | SECURITY |
| [[PLAN-070-knowledge|knowledge]] | PERFORMANCE |
| [[PLAN-071-surveys|surveys]] | UNIT |
| [[PLAN-071-surveys|surveys]] | API |
| [[PLAN-071-surveys|surveys]] | DATABASE |
| [[PLAN-071-surveys|surveys]] | INTEGRATION |
| [[PLAN-071-surveys|surveys]] | E2E |
| [[PLAN-071-surveys|surveys]] | BROWSER |
| [[PLAN-071-surveys|surveys]] | SECURITY |
| [[PLAN-071-surveys|surveys]] | PERFORMANCE |
| [[PLAN-072-work-competencies|work-competencies]] | UNIT |
| [[PLAN-072-work-competencies|work-competencies]] | API |
| [[PLAN-072-work-competencies|work-competencies]] | DATABASE |
| [[PLAN-072-work-competencies|work-competencies]] | INTEGRATION |
| [[PLAN-072-work-competencies|work-competencies]] | E2E |
| [[PLAN-072-work-competencies|work-competencies]] | BROWSER |
| [[PLAN-072-work-competencies|work-competencies]] | SECURITY |
| [[PLAN-072-work-competencies|work-competencies]] | PERFORMANCE |
| [[PLAN-073-work-kpis|work-kpis]] | UNIT |
| [[PLAN-073-work-kpis|work-kpis]] | API |
| [[PLAN-073-work-kpis|work-kpis]] | DATABASE |
| [[PLAN-073-work-kpis|work-kpis]] | INTEGRATION |
| [[PLAN-073-work-kpis|work-kpis]] | E2E |
| [[PLAN-073-work-kpis|work-kpis]] | BROWSER |
| [[PLAN-073-work-kpis|work-kpis]] | SECURITY |
| [[PLAN-073-work-kpis|work-kpis]] | PERFORMANCE |
| [[PLAN-074-service-cases|service-cases]] | UNIT |
| [[PLAN-074-service-cases|service-cases]] | API |
| [[PLAN-074-service-cases|service-cases]] | DATABASE |
| [[PLAN-074-service-cases|service-cases]] | INTEGRATION |
| [[PLAN-074-service-cases|service-cases]] | E2E |
| [[PLAN-074-service-cases|service-cases]] | BROWSER |
| [[PLAN-074-service-cases|service-cases]] | SECURITY |
| [[PLAN-074-service-cases|service-cases]] | PERFORMANCE |

## Backlog Health

| | |
|---|---|
| Open total | 273 |
| Blocked | 4 |
| Deferred | 128 |
| Awaiting a product decision | 17 |
| Awaiting Architect triage | 5 |

**A record nobody has triaged is work nobody has decided about.** No ordinary record may stay `TRIAGE_REQUIRED` at the end of a task.

## Deployment

Deployment state is **not** derivable from Git. A merge is Git state; what is
running is a separate fact with separate evidence, recorded per release under
`docs/deployment/release-history/`.

- [[2026-09-11-production-5a1afa64|Deployment Report — PRODUCTION — 5a1afa64]]
- [[2026-09-09-production-1c04776|Deployment Report — PRODUCTION — 1c04776]]
- [[2026-09-08-production-fe1cd3d|Deployment Report — PRODUCTION — fe1cd3d]]
- [[2026-08-31-production-dae0e37|Deployment Report — PRODUCTION — dae0e37]]
- [[2026-08-31-production-cace6cd|Deployment Report — PRODUCTION — cace6cd]]

## How this is maintained

Regenerate with:

```bash
node scripts/rebuild-sessions.mjs
node scripts/rebuild-tasks.mjs
node scripts/rebuild-backlog.mjs
node scripts/rebuild-qa.mjs
node scripts/generate-dashboards.mjs
node scripts/sync-obsidian.mjs
```

Every number is derived from the records at generation time. Editing this note
in the vault only loses the edit on the next sync — change the record instead.
