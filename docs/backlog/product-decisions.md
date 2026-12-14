# Open Product Decisions

> **Generated file — do not edit by hand.** Rebuild with `node scripts/rebuild-backlog.mjs`.

Records where the engineering behaviour is understood but the **correct product**
**behaviour is not decided**. These are questions for a human, not tasks for an
agent, and no agent may resolve one by guessing.

Each states the question, the options and what each option costs.

## Awaiting a product decision

| ID | Title | Type | Severity | Priority | Status | Affected | Architect |
|---|---|---|---|---|---|---|---|
| [ITEM-0131](../../docs/backlog/items/ITEM-0131-production-hr-and-payroll-data-has-no-backup-the-database-is.md) | Production HR and payroll data has no backup: the database is on the Neon free plan | INFRA | CRITICAL | P0 | PRODUCT_DECISION | services/api | PRODUCT_DECISION |
| [BUG-3178](../../docs/bugs/BUG-3178-no-malware-scanning-exists-anywhere-the-tenant-setting-that-.md) | No malware scanning exists anywhere; the tenant setting that claims it does is inert | SECURITY | HIGH | P1 | PRODUCT_DECISION | services/api/src/common | PRODUCT_DECISION |
| [BUG-3180](../../docs/bugs/BUG-3180-the-render-service-cannot-be-rebuilt-from-the-repository-sev.md) | The Render service cannot be rebuilt from the repository: seven boot-required env vars are absent from render.yaml | INFRA | HIGH | P1 | PRODUCT_DECISION | render.yaml | PRODUCT_DECISION |
| [BUG-3181](../../docs/bugs/BUG-3181-single-environment-no-staging-one-neon-branch-one-stripe-acc.md) | Single environment: no staging, one Neon branch, one Stripe account, one email sender, and demo data in production | INFRA | HIGH | P1 | PRODUCT_DECISION | docs/deployment | PRODUCT_DECISION |
| [BUG-3182](../../docs/bugs/BUG-3182-no-per-tenant-restore-is-possible-restoring-one-tenant-means.md) | No per-tenant restore is possible: restoring one tenant means rolling back all of them | INFRA | HIGH | P1 | PRODUCT_DECISION | api:tenants | PRODUCT_DECISION |
| [BUG-3333](../../docs/bugs/BUG-3333-tenant-buyers-choose-their-own-currency-and-the-three-price-.md) | Tenant buyers choose their own currency and the three price schedules are not equivalent | DATA_INTEGRITY | HIGH | P1 | PRODUCT_DECISION | apps/web, api:billing | PRODUCT_DECISION |
| [ITEM-0132](../../docs/backlog/items/ITEM-0132-no-multi-factor-authentication-exists-anywhere-including-for.md) | No multi-factor authentication exists anywhere, including for platform super admins | SECURITY | HIGH | P2 | PRODUCT_DECISION | api:auth | PRODUCT_DECISION |
| [BUG-3845](../../docs/bugs/BUG-3845-admin-security-policies-settings-page-is-a-static-mock-that-.md) | Admin Security policies settings page is a static mock that saves nothing | BUG | MEDIUM | P2 | PRODUCT_DECISION | apps/admin | PRODUCT_DECISION |
| [ITEM-0251](../../docs/backlog/items/ITEM-0251-hr-cannot-read-project-labor-cost-hr-holds-no-projects-privi.md) | HR cannot read project labor cost: HR holds no projects privilege so /work-labor-cost answers 404 | PRODUCT_DECISION | MEDIUM | P2 | PRODUCT_DECISION | — | PRODUCT_DECISION |
| [ITEM-0254](../../docs/backlog/items/ITEM-0254-project-templates-closure-and-wbs-are-held-only-by-global-ad.md) | Project templates, closure and WBS are held only by global-admin and system-admin: managers and HR cannot manage them; System Admin holds no work-items keys | PRODUCT_DECISION | MEDIUM | P2 | PRODUCT_DECISION | — | PRODUCT_DECISION |
| [ITEM-0237](../../docs/backlog/items/ITEM-0237-idle-back-off-for-the-outbox-and-data-job-pollers-to-let-neo.md) | Worker polling load on Neon: decide autosuspend and connection pooling, then bound the pollers | PERFORMANCE | LOW | P2 | PRODUCT_DECISION | outbox, data-management | PRODUCT_DECISION |
| [ITEM-0193](../../docs/backlog/items/ITEM-0193-decide-whether-the-hr-role-may-manage-notification-events.md) | Decide whether the hr role may manage notification events | PRODUCT_DECISION | — | P2 | PRODUCT_DECISION | notifications, permissions | PRODUCT_DECISION |
| [ITEM-0222](../../docs/backlog/items/ITEM-0222-triage-the-monitoring-incident-queue-bulk-resolve-incidents-.md) | Triage the monitoring incident queue: bulk-resolve incidents covered by fixed records, and add bulk triage by fingerprint | FOLLOW_UP | — | P2 | PRODUCT_DECISION | platform-monitoring | PRODUCT_DECISION |
| [ITEM-0223](../../docs/backlog/items/ITEM-0223-decide-which-lifecycle-events-the-platform-must-emit-to-the-.md) | Decide which lifecycle events the platform must emit to the Events stream | PRODUCT_DECISION | — | P2 | PRODUCT_DECISION | platform-events | PRODUCT_DECISION |
| [ITEM-0224](../../docs/backlog/items/ITEM-0224-decide-whether-business-rule-rejections-should-be-recorded-b.md) | Decide whether business-rule rejections should be recorded but not queued as incidents | PRODUCT_DECISION | — | P2 | PRODUCT_DECISION | error-logs | PRODUCT_DECISION |
| [ITEM-0227](../../docs/backlog/items/ITEM-0227-automatic-commission-accrual-from-collected-invoices.md) | Automatic commission accrual from collected invoices | PRODUCT_DECISION | — | P2 | PRODUCT_DECISION | partners, billing | PRODUCT_DECISION |
| [ITEM-0229](../../docs/backlog/items/ITEM-0229-agreement-template-55b74891-content-decisions-and-signer-not.md) | Agreement template 55b74891 content decisions and signer notification gaps | PRODUCT_DECISION | — | P2 | PRODUCT_DECISION | contracts | PRODUCT_DECISION |
| [ITEM-0191](../../docs/backlog/items/ITEM-0191-decide-whether-custom-modules-need-their-own-access-keys-ins.md) | Decide whether custom modules need their own access keys instead of the shared custom-records privilege | PRODUCT_DECISION | — | P3 | PRODUCT_DECISION | data, permissions | PRODUCT_DECISION |
