# Regression Register

Every material defect that has been fixed, and the test that stops it returning.

**QA reads the entries for the modules under test before designing scenarios.**
**Architect reads them during planning.** That is what makes this register more
than a changelog.

This is an evergreen document — update entries in place. Historical execution
detail lives in `docs/qa/runs/`.

---

## How to add an entry

When a material defect is fixed:

1. Give it the next `REG-nnn` id.
2. Record the bug class from [`../known-bug-patterns/`](../known-bug-patterns/).
3. Name the regression test file **and prove it fails without the fix**.
4. State the scenario in one line a future QA agent can re-run.
5. Keep `Active` accurate — a deleted or skipped test means `Active: no`, and
   that is a signal, not an embarrassment.

Do not add a typo. Add engineering lessons that could plausibly recur.

---

## Entries

### REG-001 — Compensation and bank data behind employee-record read

| | |
|---|---|
| **Bug class** | `sensitive-field-overexposure` |
| **Module** | `services/api/src/modules/employees` |
| **Bug record** | BUG-0001 |
| **Root cause** | `getCurrentCompensation` gated only on `assertEmployeeAccess` (employee-record READ) and returned the whole `EmployeeCompensation` row with no `select`. `getProfile` embeds the same value, so `GET /employees/:id` leaked it too. Reporting managers clear that check for their whole subtree without any payroll permission. |
| **Regression test** | `services/api/src/modules/employees/employee-compensation-access.spec.ts` |
| **Scenario** | A reporting manager with `employees.read` but no compensation/payroll permission requests a report's compensation → receives `null`, and `basicSalary` / `bankAccountNumber` / `bankIban` / `bankRoutingNumber` / `taxIdentifier` appear nowhere in the response. |
| **Fixed** | 2026-08-14, branch `agent/authz-batch0-compensation` |
| **Active** | yes |

### REG-002 — Self-approval of attendance corrections

| | |
|---|---|
| **Bug class** | `self-approval` |
| **Module** | `services/api/src/modules/attendance` |
| **Bug record** | BUG-0002 |
| **Root cause** | `assertCanActionCorrection` never compared the actor to the request's parties, and `canActionAttendanceCorrection` passes on a bare `attendance.correction.approve` — which the seeded `manager` bundle grants. A manager could file a correction rewriting their own attendance and approve it. |
| **Regression test** | `services/api/src/modules/attendance/attendance.correction-authorization.spec.ts` |
| **Scenario** | A manager holding approve/reject files a correction for themselves → approve and reject both 403. Also blocked when they filed it on someone else's behalf, and when they are the subject but someone else filed it. A manager acting on a subordinate's correction still succeeds. |
| **Fixed** | 2026-08-14, branch `agent/authz-batch0-attendance` |
| **Active** | yes |

### REG-003 — `readTeam` granted tenant-wide visibility

| | |
|---|---|
| **Bug class** | `fail-open-scope` |
| **Module** | `services/api/src/modules/attendance`, `services/api/src/modules/approvals` |
| **Bug record** | BUG-0003 |
| **Root cause** | `attendance.correction.readTeam` and `approvals.readTeam` were both bundled into a branch returning `{}` — an unrestricted `where` — making each a synonym for its `manage` permission. Two independent occurrences of the same misreading. |
| **Regression test** | `services/api/src/modules/attendance/attendance.correction-authorization.spec.ts`, `services/api/src/modules/approvals/approvals.scope.spec.ts` |
| **Scenario** | A user holding only `*.readTeam` lists records → the query carries a scope predicate limited to own + direct reports, never `{}`. `manage` still yields tenant-wide. |
| **Fixed** | 2026-08-14 on `agent/authz-batch0-attendance` and `agent/authz-batch0-readteam`; landed on `develop` 2026-08-17 |
| **Active** | yes |

### REG-004 — Search filter overwrote the access scope

| | |
|---|---|
| **Bug class** | `search-filter-scope-overwrite` |
| **Module** | `services/api/src/modules/approvals` |
| **Bug record** | BUG-0004 |
| **Root cause** | `buildWhere` spread the access scope and the search filter into one object literal; both render as `OR`, so the later key won. Any caller supplying `?search=` lost their scope restriction and the query fell back to `tenantId` alone. |
| **Regression test** | `services/api/src/modules/approvals/approvals.scope.spec.ts` |
| **Scenario** | A plain `approvals.read` user lists with `?search=` → the emitted `where` still contains the own/assigned scope predicate alongside the search clause. |
| **Fixed** | 2026-08-14, branch `agent/authz-batch0-readteam` |
| **Active** | yes |

### REG-005 — Cross-tenant error-log read via support role

| | |
|---|---|
| **Bug class** | `tenant-filter-missing` |
| **Module** | `services/api/src/modules/error-logs` |
| **Bug record** | BUG-0005 |
| **Root cause** | `findForUser` returned the log on support role alone with no `log.tenantId === user.tenantId` comparison, while the owner branch directly beneath it did compare. A tenant `system-admin` with a foreign traceId read another tenant's log. |
| **Regression test** | `services/api/src/modules/error-logs/error-logs.service.spec.ts` |
| **Scenario** | A support-role user in tenant A requests a traceId belonging to tenant B → `null`, and the response is indistinguishable from a traceId that does not exist. |
| **Fixed** | 2026-08-14, branch `agent/authz-batch0-errorlogs` |
| **Active** | yes |

### REG-006 — Organization and business-unit structure mutable by any authenticated user

| | |
|---|---|
| **Bug class** | `authorization-missing` |
| **Module** | `services/api/src/modules/organization` |
| **Bug record** | BUG-0006 |
| **Root cause** | `OrganizationsController` and `BusinessUnitsController` carried `JwtAuthGuard` alone and none of the six mutating service methods performed authorization. Because business-unit membership feeds `accessContext.accessibleBusinessUnitIds` and therefore `buildScopedAccessWhere()`, this was privilege escalation, not just unauthorized writes. |
| **Regression test** | `services/api/src/modules/organization/organization-structure-authorization.spec.ts`, `organization-structure-tenant-scope.spec.ts` |
| **Scenario** | An ordinary employee attempts create/update/delete on an organization or business unit → 403 on all six routes. HR holding `organization.manage` still succeeds. A newly added mutating route with no `@Permissions` declaration fails the coverage test. |
| **Fixed** | 2026-08-14, branch `agent/authz-org-bu` |
| **Active** | yes |

### REG-007 — Unguarded duplicate of a permission-gated route

| | |
|---|---|
| **Bug class** | `duplicate-route-bypass` |
| **Module** | `services/api/src/modules/tenant-settings` |
| **Bug record** | BUG-0007 |
| **Root cause** | `GET /tenant-settings/features/availability` declared no permission and called the same service method as the `settings.read`-gated `GET /tenant-settings/features`. `PermissionsGuard` returns true when neither family is declared, so it was an open alias. The payload also carried `subscription.finalPrice`. |
| **Regression test** | `services/api/src/modules/tenant-settings/feature-availability-authorization.spec.ts` |
| **Scenario** | An authenticated user without `tenant-settings.resolved.read` → 403; the four ordinary roles still succeed; the response contains no `subscription` block; the two routes remain on deliberately different keys. |
| **Fixed** | 2026-08-14, branch `agent/authz-feature-availability` |
| **Active** | yes |

### REG-008 — Session-expired "Sign in again" returned 405

| | |
|---|---|
| **Bug class** | `route-method-mismatch` |
| **Module** | `apps/admin/app/api/auth/logout`, `apps/admin/components/errors/error-provider.tsx` |
| **Bug record** | BUG-0008 |
| **Root cause** | The session-expired modal offers "Sign in again" as an `<a href>` to `/api/auth/logout?reason=session-expired`, which is a GET, but the route exported only `POST`. Next answered 405 and the browser rendered its own error page — outside the app, so no `error.tsx` and no route back to `/login`. `apps/web` already exported both methods, so the identical flow worked on the tenant product and hid the admin gap. Two latent failures sat on the same path: revocation was gated on the refresh cookie alone, so a "sign out" could leave the platform session live server-side; and `getClearAuthCookieOptions()` was unguarded, so a rejected cookie configuration (an `ADMIN_COOKIE_DOMAIN` on the `.vercel.app` host) would have turned sign-out into a 500. |
| **Regression test** | `apps/admin/app/api/auth/logout/logout-route.spec.ts` |
| **Scenario** | Expire the admin session, trigger the error modal, click "Sign in again" → 307 to `/login?reason=session-expired&next=…`, the login page renders the "Session expired" notice, and all four auth cookies come back expired. The topbar sign-out still returns 200. An off-site or protocol-relative `next` collapses to `/tenants`. |
| **Fixed** | 2026-08-15, branch `agent/admin-session-expired-logout-auth` |
| **Active** | yes |

### REG-009 — Signed agreement editable, defeating the lead-conversion gate

| | |
|---|---|
| **Bug class** | `divergent-duplicate-guard` |
| **Module** | `services/api/src/modules/contracts` |
| **Bug record** | BUG-0011 |
| **Root cause** | `ContractsService.update()` carried its own inline copy of the blocked-status list and it had drifted from the shared `assertAgreementEditable`: `SENT`, `VIEWED`, `FULLY_EXECUTED`, `SUPERSEDED` and `TERMINATED` were missing. A `FULLY_EXECUTED` agreement was therefore freely mutable via `PATCH /contracts/:id`, including `relatedLeadId`, `customerAccountId`, `contractType` and `isGoverningAgreement`. Because `assertGoverningAgreementExecuted` decides lead conversion by matching contracts on exactly those columns, one edit moved the gate. |
| **Regression test** | `services/api/src/modules/contracts/contracts.agreement-immutability.spec.ts` |
| **Scenario** | `PATCH /contracts/:id {relatedLeadId: <another lead>}` on a `FULLY_EXECUTED` agreement → 4xx and no write. Repeat for `customerAccountId` and for each of the five drifted statuses. Drafts through `APPROVED_FOR_SENDING` stay editable. |
| **Fixed** | 2026-08-15, branch `agent/qa-commercial-onboarding-e2e` |
| **Active** | yes |

### REG-010 — Onboarding created by lead conversion was born un-editable

| | |
|---|---|
| **Bug class** | `unvalidated-seed-state` |
| **Module** | `services/api/src/modules/super-admin` |
| **Bug record** | BUG-0012 |
| **Root cause** | `convertLeadToCustomer` seeded `CustomerOnboarding` with `status: NOT_STARTED` and `subStatus: 'Agreement executed'`, a pair absent from `CUSTOMER_ONBOARDING_SUB_STATUS_OPTIONS[NOT_STARTED]` (`['Awaiting kickoff','Kickoff scheduled']`). `updateCustomerOnboarding` validates the effective sub-status on every call, so every later PATCH — including notes-only — returned 400 until the caller also sent a status change. |
| **Regression test** | `services/api/src/modules/super-admin/platform-lifecycle.onboarding-seed.spec.ts` |
| **Scenario** | Convert a qualified lead with an executed agreement → the seeded onboarding's sub-status is valid for its status, and `PATCH /super-admin/customer-onboarding/:id {notes}` returns 200. Every `CustomerOnboardingStatus` has a valid default sub-status. |
| **Fixed** | 2026-08-15, branch `agent/qa-commercial-onboarding-e2e` |
| **Active** | yes |

### REG-011 — Public lead endpoint had no rate limiting

| | |
|---|---|
| **Bug class** | `authorization-missing` (guard omitted on a public surface) |
| **Module** | `services/api/src/modules/leads` |
| **Bug record** | BUG-0013 |
| **Root cause** | `PublicLeadsController` carried `@Public()` but no `PublicRateLimitGuard`, the only public surface in the codebase without it. Each accepted submission also emails every active platform user in the sales/admin roles, so the endpoint was both an unbounded `Lead` growth vector and an outbound email amplifier. 25/25 rapid anonymous submissions were accepted while the same burst against `/public/partners/inquiries` was throttled. |
| **Regression test** | `services/api/src/modules/leads/public-leads.rate-limit.spec.ts` |
| **Scenario** | `PublicLeadsController`'s guard metadata is exactly `[PublicRateLimitGuard]` — present, and never joined by an auth guard that would break the public funnel. |
| **Fixed** | 2026-08-15, branch `agent/qa-commercial-onboarding-e2e` |
| **Active** | yes |

### REG-012 — No tenant that failed provisioning could be retried

| | |
|---|---|
| **Bug class** | `declared-but-unwired-step` |
| **Module** | `services/api/src/modules/tenant-control-plane` |
| **Bug record** | BUG-0014 |
| **Root cause** | `TENANT_PROVISIONING_STEPS` declared `workspace-slug-reserved` and `workspace-routing-verified` as `isRetryable: true`, but `TenantOperationsService.runRetryableStep` had no branch for either and fell through to `Step ${key} cannot be replayed automatically.` Retry replays retryable steps in catalogue order and `workspace-slug-reserved` is the first, so every retry died on its first step and left the tenant in `PROVISIONING_FAILED` — permanently, retry being the only recovery path — while the admin UI kept offering the button. |
| **Regression test** | `services/api/src/modules/tenant-control-plane/tenant-provisioning-retry.spec.ts` |
| **Scenario** | Every step `TENANT_PROVISIONING_STEPS` marks `isRetryable` resolves through `runRetryableStep` without throwing; an unknown key still throws; `workspace-routing-verified` fails when the hostname resolves to a different tenant. |
| **Fixed** | 2026-08-15, branch `agent/qa-commercial-onboarding-e2e` |
| **Active** | yes |

### REG-013 — A tenant that failed before identities-and-billing was unrecoverable

| | |
|---|---|
| **Bug class** | `non-idempotent-work-in-a-non-retryable-step` |
| **Module** | `services/api/src/modules/tenant-control-plane`, `services/api/src/modules/super-admin` |
| **Bug record** | BUG-0015 |
| **Root cause** | `identities-and-billing` was declared `isRetryable: false` because replaying it created a second owner and a second invoice. It is also the only step that creates the tenant's business unit, owner, service account and subscription, so a tenant failing at or before it never obtained an owner — and `POST /access` refuses to add one to a tenant with no business unit. After REG-012 made retry work, retry *skipped* this step and reported **SUCCEEDED**, producing a tenant that looked healthy and could never be activated. Fixing one bug made the next one worse, which is the point of this entry: the step had been classified by its least safe member instead of being given the property that member lacked. |
| **Regression test** | `services/api/src/modules/super-admin/tenant-identities-provisioning.service.spec.ts`, `services/api/src/modules/tenant-control-plane/tenant-provisioning-retry.spec.ts`, `services/api/test/tenant-provisioning-recovery.e2e-spec.ts` (DB-backed) |
| **Scenario** | Replaying `ensureIdentitiesAndBilling` creates no second owner, service account, role grant, subscription, feature override or invoice, and reports nothing as newly created so nobody is re-invited; `identities-and-billing` is declared retryable and resolves through `runRetryableStep`; `tenant-record` is the only non-retryable step; a retry may not report SUCCEEDED while the tenant lacks a business unit, an owner or a subscription. The DB-backed suite proves the four uniqueness constraints the idempotency actually rests on, including that the same owner email is still permitted in a *different* tenant. |
| **Fixed** | 2026-08-15, branch `agent/autonomous-framework-triage` |
| **Active** | yes |

### REG-014 — Partner onboarding review had no state machine

| | |
|---|---|
| **Bug class** | `state-machine-as-setter` |
| **Module** | `services/api/src/modules/partner-experience` |
| **Bug record** | BUG-0016 |
| **Root cause** | `reviewOnboarding` derived the new status from the `decision` argument alone and wrote it with no check on the current one, so every decision was legal from every state in either direction. An application still in `INVITED` — never submitted, `legalName` and `iban` null — could be approved and the partner activated, satisfying the compliance gate without the compliance data it exists to review; and an already-`APPROVED` application could be flipped to `REJECTED` after activation, cascading a live `ACTIVE` partner to `REJECTED`. |
| **Regression test** | `services/api/src/modules/partner-experience/partner-onboarding.state-machine.spec.ts` |
| **Scenario** | A decision requires a submission (`submittedAt` present and status in `SUBMITTED`/`UNDER_REVIEW`/`CHANGES_REQUESTED`); `INVITED` and `IN_PROGRESS` are refused and are pinned by name as non-reviewable; an already-decided application cannot be re-decided; any decision is refused once the partner is `ACTIVE`, `SUSPENDED`, `INACTIVE` or `TERMINATED`, and the refusal names the governed lifecycle actions. |
| **Fixed** | 2026-08-15, branch `agent/autonomous-framework-triage` |
| **Active** | yes |

### REG-015 — A live partner could be demoted through the generic partner update

| | |
|---|---|
| **Bug class** | `state-machine-as-setter` |
| **Module** | `services/api/src/modules/partners` |
| **Bug record** | BUG-0025 |
| **Root cause** | `PartnersService.update` guarded the way *into* `ACTIVE` and not the way out, so `PATCH /partners/:id` with `status: REJECTED` took a live partner out of service with no from-set check and no `PartnerTimeline` entry — while `partnerTransition`, in the same file, already declared `reject` illegal from `ACTIVE` and already owned suspend/deactivate/reactivate. Found while fixing REG-014, as the adjacent writer with the same shape. |
| **Regression test** | `services/api/src/modules/partners/partner-lifecycle-guards.spec.ts` |
| **Scenario** | Both directions are pinned — the generic update cannot activate a partner and cannot move a live one to `REJECTED`, `TERMINATED`, `SUSPENDED` or `INACTIVE`; the refusal names the governed actions; ordinary edits and early-stage status moves that no governed action owns still succeed, so the guard cannot be "simplified" into refusing legitimate work. |
| **Fixed** | 2026-08-15, branch `agent/autonomous-framework-triage` |
| **Active** | yes |

### REG-016 — Public "Login" and tenant email links resolved to localhost in production

| | |
|---|---|
| **Bug class** | `silent-config-fallback` |
| **Module** | `pkg:config`, `apps/landing`, `apps/web`, `apps/admin`, `services/api` |
| **Bug record** | BUG-0026 |
| **Root cause** | Seven call sites resolved another app's URL themselves and ended in a hardcoded loopback literal, bypassing `getAppOrigin`, which already threw in production. `validateDeploymentEnv` required only `NEXT_PUBLIC_API_BASE_URL` for frontends, so nothing forced the cross-app URLs to be set — a production build succeeded and Next inlined `http://localhost:3001/dashboard` into the shipped HTML. The landing header additionally fell through `NEXT_PUBLIC_APP_PORTAL_URL`, a variable defined nowhere in the repository, so the literal was always the effective value. The same class put loopback URLs into tenant activation and invitation **emails** via `tenant-url.config.ts`. |
| **Regression test** | `packages/config/app-urls.test.js` (16 assertions, CI: `npm run test:app-urls`) · `scripts/check-no-hardcoded-urls.mjs` (CI: `npm run check:no-hardcoded-urls`) · `services/api/src/common/config/tenant-url.config.spec.ts` |
| **Scenario** | Both directions, because tightening this has its own failure mode. **Too little:** building `apps/landing` with `VERCEL=1` and no `NEXT_PUBLIC_WEB_APP_URL` fails with an actionable message. **Too much:** building it with exactly what `REQUIRED_APP_URLS` declares and nothing more — no `NEXT_PUBLIC_ADMIN_APP_URL`, no `API_ORIGIN` — succeeds, and the output carries `https://app.dijipeople.com/login`. Loopback, malformed and non-HTTP values are rejected. A local `npm run build` and CI, which set neither `APP_ENV` nor `VERCEL`, still build against loopback defaults. |
| **Note** | Three "too much" defects were introduced while fixing this and were caught only by running the real build — every unit test passed at the time. `resolveAppUrls` and the `validateDeploymentEnv` return value resolve **lazily** for that reason, so `REQUIRED_APP_URLS` stays the single declaration of what a deployment must configure. |
| **Fixed** | 2026-08-16, branch `agent/production-url-integrity` |
| **Active** | yes |

### REG-017 — Admin and checkout pricing came from different models

| | |
|---|---|
| **Bug class** | `duplicate-source-of-truth` |
| **Module** | `services/api/prisma`, `api:super-admin`, `api:billing`, `apps/admin`, `apps/landing` |
| **Bug record** | BUG-0027 |
| **Root cause** | `Plan.monthlyBasePrice` / `annualBasePrice` / `currency` survived alongside `PlanPrice` after the latter became the real commercial model. `SuperAdminBillingService.calculateSubscriptionPricing` fell back to the legacy columns whenever no `PlanPrice` resolved, and `upsertSubscription` wrote that result into `Subscription.basePrice` and `finalPrice` — so the legacy columns were an independent pricing authority in a live money path, not merely a display value. The seed created plans with **no `PlanPrice` at all**, which made that fallback the normal path rather than an edge case. First recorded as HIGH on the belief that only display was affected; re-rated CRITICAL once the operator subscription path was traced. |
| **Regression test** | `services/api/src/modules/super-admin/billing.legacy-pricing.spec.ts` (6 assertions) · `services/api/src/modules/billing/commercial-offer.resolver.spec.ts` (26 assertions) |
| **Scenario** | A plan whose legacy columns hold 199/1990 and whose `PlanPrice` holds 15 per seat prices at 15 × seats, never 199. A plan with no published price raises `BadRequestException` naming the plan, cycle and currency instead of billing the legacy amount — for both monthly and annual. Resolution filters on `publicationStatus = PUBLISHED` and orders by `effectiveFrom` then `version`, so a price staged for a future date cannot displace the one in force. |
| **Fixed** | 2026-08-16, branch `agent/commercial-config-wave1` |
| **Active** | yes |

### REG-018 — Country-to-currency was decided by a table inside the landing bundle

| | |
|---|---|
| **Bug class** | `silent-config-fallback` |
| **Module** | `apps/landing`, `api:billing`, `services/api/prisma` |
| **Bug record** | BUG-0028 |
| **Root cause** | `detectRegionCurrency` in `apps/landing/lib/plans.ts` mapped country codes to currencies from a literal table compiled into the shipped bundle, with a hardcoded 19-entry "Europe" set that omitted several eurozone members. Opening or correcting a market was a frontend deploy, the mapping could not be audited, and `findPlanPrice` silently fell back to a USD price when the detected currency had none — quoting a plan in a currency the visitor's market does not use. Same class as BUG-0026: a decision belonging in configuration, inlined where it cannot be changed without a deploy. |
| **Regression test** | `services/api/src/modules/billing/commercial-offer.resolver.spec.ts` — market gating, market-default currency always sellable, unsupported currency refused, null-market price refused rather than treated as a wildcard |
| **Scenario** | Currency is resolved server-side from published `Market` configuration via the visitor's edge country header. A country with no configured market gets the published default market, not a literal `"USD"`. A price with no market is refused rather than being purchasable everywhere. The public currency selector is not rendered, so a visitor cannot pick a currency their market has no price in; multi-currency support remains intact underneath. |
| **Fixed** | 2026-08-16, branch `agent/commercial-config-wave1` |
| **Active** | yes |

### REG-019 — The public features page drifted from the product's feature catalogue

| | |
|---|---|
| **Bug class** | `doc-code-drift` |
| **Module** | `apps/landing`, `api:billing`, `api:tenant-settings` |
| **Bug record** | BUG-0029 |
| **Root cause** | `/features` rendered a hardcoded twelve-entry array with no path to the catalogue the product actually gates modules on. It drifted in both directions: it advertised "Reporting", "Role-based access" and "Multi-tenant architecture" — none of which are entitlement features — while omitting `organization`, `projects` and `notifications`, which are. Growth and Enterprise both include Projects and no prospect could tell. One card also put five internal terms ("workspace isolation", "feature flags", "admin lifecycle"…) on a customer-facing page. `/plans` had no entitlement source at all, so a plan comparison could not be rendered honestly. |
| **Regression test** | `services/api/src/modules/billing/public-feature-catalog.spec.ts` (6 assertions) · `apps/landing/lib/plan-presentation.spec.ts` (26) · `apps/landing/lib/subscribe-selection.spec.ts` (12) |
| **Scenario** | Every plan grants only features present in `TENANT_FEATURE_DEFINITIONS`; every catalogue feature carries the label, description and category the public page renders; the seeded plans nest so "everything in X, plus" is accurate; and the top plan grants every visible feature, so no comparison row is unreachable. The public pages render from `featureCatalog` on the commercial config API, so adding a feature server-side reaches the site without a frontend change. |
| **Fixed** | 2026-08-16, branch `agent/public-commercial-wave2` |
| **Active** | yes |

### REG-020 — A plan list GET created commercial pricing and failed on a unique constraint

| | |
|---|---|
| **Bug class** | `hidden-write-on-read` |
| **Module** | `api:super-admin`, `api:platform-runtime`, `services/api/prisma` |
| **Bug record** | BUG-0030 |
| **Root cause** | Three causes, only one of them concurrency. **Primary:** the bootstrap's existence check named `{ planId, marketId, currency, billingInterval }` while the database enforced a partial unique index on `(planId, billingCycle, currency) WHERE isActive = true` — disagreeing on the market, on `billingInterval` versus `billingCycle`, and on `isActive`, all at once. Any pre-existing active price scoped to a different or null market defeated the check and violated the index, deterministically. **Secondary:** check-then-create had no atomicity, so concurrent readers could both insert. **Structural:** the index predates markets, and every seeded market defaults to USD, so it could not tell two legitimate market prices apart. All of it was reachable only because `listPlans` and `getPlanDetail` called a mutating initializer — a pattern that pre-dated Wave 1 for `Plan` rows and that Wave 1 extended into `PlanPrice`. |
| **Regression test** | `services/api/test/commercial-bootstrap.e2e-spec.ts` (real PostgreSQL, promoted into the `database-migration` required gate) · `services/api/src/modules/super-admin/plan-read-path-purity.spec.ts` |
| **Scenario** | Reads write nothing: the purity spec asserts the read methods contain no bootstrap call and was verified to fail when the call is restored. Against real PostgreSQL: bootstrap is idempotent across repeated runs; eight concurrent bootstraps all succeed with the row count unchanged; two markets may each hold an active price for the same plan/cycle/currency; two active prices in one market are still rejected; two active unscoped rows are still rejected via `NULLS NOT DISTINCT`; active plus archived plus future draft coexist; and bootstrap never activates or publishes a draft. |
| **Fixed** | 2026-08-16, branch `agent/hotfix-plan-list-hidden-write` |
| **Active** | yes |

### REG-021 — The public contact form fabricated Lead data

| | |
|---|---|
| **Bug class** | `fabricated-required-field` |
| **Module** | `apps/landing`, `api:leads`, `services/api/prisma` |
| **Bug record** | BUG-0021 |
| **Root cause** | `Lead.industry`, `Lead.companySize` and `Lead.contactLastName` were `NOT NULL`, and the public contact form does not ask for any of them — so it invented values to satisfy the columns. Worse than first recorded: `industry` received the visitor's **interest area** (`form.interestArea \|\| 'General HR operations'`), so a contact interested in payroll was recorded as being in the payroll industry and the real interest was lost; `LeadsService` then wrote the same value into `interestedPlan`, conflating "which modules interest you" with "which plan do you want". `subStatus` was additionally hardcoded to `'Demo requested'` on every lead regardless of what was asked, making the column say the same thing for everyone. |
| **Regression test** | `services/api/src/modules/leads/public-lead-acquisition.spec.ts` (21 assertions) · `apps/landing/lib/acquisition-options.spec.ts` (14 assertions) |
| **Scenario** | A submission with no industry and no company size records null for both — asserted against the specific invented strings `'General HR operations'` and `'Unknown'`. Interest areas land in their own column, validated against the feature catalogue the product gates modules on, with unknown keys dropped rather than the inquiry rejected. `subStatus` is derived from the stated intent and null when none was given, never `'Demo requested'` by default. Attribution is persisted exactly as captured and absent UTM values stay null rather than being defaulted. The privacy notice version is recorded by the server, so a client-supplied version is ignored. Marketing consent is optional: submitting without it succeeds and records false. |
| **Fixed** | 2026-08-16, branch `agent/lead-partner-acquisition-wave3` |
| **Active** | yes |

### REG-022 — Partnership model was indistinguishable from contracting entity type

| | |
|---|---|
| **Bug class** | `overloaded-enum` |
| **Module** | `apps/landing`, `api:partner-experience`, `apps/admin` |
| **Bug record** | ITEM-0030 |
| **Root cause** | `PartnerInquiry.type` is `PartnerType { INDIVIDUAL, COMPANY }` — the contracting entity type. The public partner form collected only that, so a referral partner, a reseller, an implementation partner and a technology integrator all arrived commercially identical, and nothing downstream could route or qualify them differently. Wave 3 added the `PartnershipModel` enum and column but left the form unwired; this wave completed it. |
| **Regression test** | `services/api/src/modules/partner-experience/partner-inquiry-acquisition.spec.ts` |
| **Scenario** | `PartnerType` and `PartnershipModel` are asserted to share no values in either direction, so neither can be overloaded into the other later. Every model the public form offers is one the enum can store, and every enum value is offered, so no option is unreachable. `isPartnershipModel` rejects `'COMPANY'` and `'INDIVIDUAL'` explicitly — the precise confusion the field exists to prevent. Every option carries a human label rather than a raw enum name. |
| **Fixed** | 2026-08-16, branch `agent/final-consolidation` |
| **Active** | yes |

### REG-023 — Every public write handler is rate limited

| | |
|---|---|
| **Bug class** | `authorization-missing` |
| **Module** | `services/api/src/common/guards` |
| **Bug record** | BUG-0031 |
| **Root cause** | The rate limit was applied per controller by hand with no mechanical check that a `@Public()` write path had one. Three separate endpoints shipped without it (BUG-0013, BUG-0031, BUG-0033) before the check existed. |
| **Regression test** | `services/api/src/common/guards/public-write-rate-limit.invariant.spec.ts` (13 assertions) |
| **Scenario** | Add a `@Public()` `@Post()` handler to any controller under `src/modules` without `PublicRateLimitGuard` → the suite names the file and the handler signature and fails. |
| **Proven to fail without the fix** | Before the guards were applied it reported all 4 offending controllers and all 14 handlers. |
| **Fixed** | 2026-08-16, branch `agent/bug-closure-stabilization` |
| **Active** | yes |

### REG-024 — Public rate limiting identifies the visitor, not the proxy

| | |
|---|---|
| **Bug class** | `shared-identity-bucket` |
| **Module** | `packages/config`, `services/api/src/common/security`, all three Next apps |
| **Bug record** | BUG-0032 |
| **Root cause** | `PublicRateLimitGuard` keyed on `request.ip`, but all 20 Next route handlers that proxy to the API call `fetch()` server-side without forwarding the visitor, so the API saw one address for the entire world. One visitor could 429 everybody, and the limit could not tell an attacker from a customer. |
| **Regression test** | `services/api/src/common/security/client-ip.spec.ts` (6) · `services/api/src/common/guards/public-rate-limit.guard.spec.ts` (bucket separation) · `scripts/check-proxy-forwards-client-ip.mjs` (CI) |
| **Scenario** | Two visitors behind one proxy hit the same public write path; one exhausts its 20-per-10-minutes allowance → the other is still served. And: delete `...forwardedClientHeaders(request)` from any proxy handler → the CI script reports `(0/1 fetches covered)` and exits 1. |
| **Proven to fail without the fix** | The guard assertion fails against the old `request.ip` key; the CI script fails with the spread removed. |
| **Fixed** | 2026-08-16, branch `agent/bug-closure-stabilization` |
| **Active** | yes |

### REG-025 — Desktop agent login does not enumerate accounts

| | |
|---|---|
| **Bug class** | `account-enumeration` |
| **Module** | `services/api/src/modules/agent` |
| **Bug record** | BUG-0033 |
| **Root cause** | `POST /agent/auth/login` returned different messages for 'no such user' and 'wrong password', skipped bcrypt entirely when the address did not exist (a timing oracle), and resolved the account with `findFirst({ where: { email } })` although `User` is unique on `[tenantId, email]`. |
| **Regression test** | `services/api/src/modules/agent/agent-login-enumeration.spec.ts` (5 assertions) |
| **Scenario** | Post a login for an address that does not exist and one that does with a wrong password → identical `Invalid credentials.`, and the non-existent address still costs a bcrypt comparison (>50 ms). An address present in two tenants resolves to the account whose password matches. |
| **Proven to fail without the fix** | Restoring the original `findFirst` + two-message shape fails 4 of the 5. |
| **Fixed** | 2026-08-16, branch `agent/bug-closure-stabilization` |
| **Active** | yes |

### REG-026 — Desktop agent request payloads satisfy the DTOs that receive them

| | |
|---|---|
| **Bug class** | `cross-workspace-contract-drift` |
| **Module** | `services/api/src/modules/agent`, `apps/agent-desktop` |
| **Bug record** | BUG-0035 |
| **Root cause** | The agent sent `deviceFingerprint` on logout and `AgentLogoutDto` never declared it. With `forbidNonWhitelisted: true` an undeclared field is a 400, so every logout failed, the agent swallowed it, and the refresh token stayed live for its full TTL. The two sides are validated in different workspaces and no test crossed the boundary. |
| **Regression test** | `services/api/src/modules/agent/agent-client-contract.spec.ts` (10 assertions) |
| **Scenario** | Validate the exact bodies `apps/agent-desktop/src/main/api-client.ts` sends against their DTOs through a `ValidationPipe` built with `main.ts`'s options → all accepted; a field no agent sends is still refused. A heartbeat batch of 1000 is accepted and 1001 refused. |
| **Proven to fail without the fix** | Removing `deviceFingerprint` from the DTO fails the logout case; removing `@ArrayMaxSize(1000)` fails the batch bound. |
| **Fixed** | 2026-08-16, branch `agent/bug-closure-stabilization` |
| **Active** | yes |

### REG-027 — Tenant base domain has one source of truth

| | |
|---|---|
| **Bug class** | `duplicate-source-of-truth` |
| **Module** | `services/api/src/modules/super-admin` |
| **Bug record** | BUG-0017 |
| **Root cause** | The base domain was editable in the admin UI and stored in the `tenant-provisioning` PlatformSetting while hostname issuance read environment configuration, so the operator control was inert. Configuration was kept as the single source — the edge router matches hostnames with no database access — and the setting retired, leaving a stale key in stored JSON that a future reader could helpfully read again. |
| **Regression test** | `services/api/src/modules/super-admin/tenant-provisioning.service.spec.ts` |
| **Scenario** | Store `tenantBaseDomain` and `defaultProtocol` in the `tenant-provisioning` setting → `settings()` returns the values from `getPlatformDomainConfig()`, while the one genuinely stored key `wildcardDnsReady` is still read. |
| **Proven to fail without the fix** | Reintroducing `stored.tenantBaseDomain || config.tenantBaseDomain` fails the assertion. |
| **Fixed** | 2026-08-16, branch `agent/bug-closure-stabilization` |
| **Active** | yes |

### REG-028 — A runtime module's route renders that module

| | |
|---|---|
| **Bug class** | `unreachable-surface` |
| **Module** | `apps/admin` |
| **Bug record** | BUG-0019 · BUG-0024 |
| **Root cause** | `partner-inquiries` and `partner-onboarding` were fully defined runtime modules whose list routes `redirect()`ed to `/partners?viewId=…` — a different entity, whose row ids the detail screens cannot resolve. The partner compliance review step was unperformable through the product while every individual piece looked correct. |
| **Regression test** | `apps/admin/lib/runtime/module-routes.invariant.spec.ts` (20 assertions) |
| **Scenario** | For every module declaring a `routeBase`, the page at that route must render the module rather than call `redirect()`. |
| **Proven to fail without the fix** | It found all three instances on its first run — including `/signature-requests`, which no bug record mentioned. |
| **Fixed** | 2026-08-16, branch `agent/bug-closure-stabilization` |
| **Active** | yes |

### REG-029 — Governed reasons are collected through the design system

| | |
|---|---|
| **Bug class** | `ungoverned-input` |
| **Module** | `apps/admin`, `apps/web` |
| **Bug record** | BUG-0020 |
| **Root cause** | `window.prompt` collected reasons for lead disqualification and moving a contract backward — values that land in an audited record — unstyled, unlabelled, unvalidated and untestable. The action handler is a plain module that cannot render, which is why a native prompt was reached for. |
| **Regression test** | `scripts/check-no-native-prompt.mjs` (CI) · `apps/admin/app/_components/runtime/use-reason-prompt.tsx` |
| **Scenario** | Introduce a `window.prompt` into any file under `apps/*` that is not in the named allowlist → the check reports the file and exits 1. A stale allowlist entry also fails. |
| **Proven to fail without the fix** | Reintroducing a prompt into `runtime-record-action-handler.ts` reports it and exits 1. Six known call sites remain, named in the allowlist and tracked as ITEM-0031. |
| **Fixed** | 2026-08-16, branch `agent/bug-closure-stabilization` |
| **Active** | yes |

### REG-030 — Tenant provisioning is safe to submit twice

| | |
|---|---|
| **Bug class** | `check-then-act` |
| **Module** | `services/api/src/modules/super-admin` |
| **Bug record** | BUG-0022 |
| **Root cause** | Two guards existed — the `onboarding.tenantId` pre-check and `Tenant.slug @unique` — but two requests that both read before either wrote both passed the pre-check, and the loser surfaced a raw P2002 on the most expensive create in the product, indistinguishable from provisioning being broken. |
| **Regression test** | `services/api/src/modules/super-admin/tenant-provisioning-idempotency.spec.ts` (4 assertions) |
| **Scenario** | A P2002 on tenant create where the onboarding has since gained a tenant → the winner's tenant is returned as `alreadyExists`. Where it has not → the error is rethrown, because the slug belongs to an unrelated tenant. |
| **Proven to fail without the fix** | Removing the `if (!winner?.tenantId) throw error` guard — assuming every P2002 is a duplicate submit — fails the unrelated-slug case. |
| **Fixed** | 2026-08-16, branch `agent/bug-closure-stabilization` |
| **Active** | yes |

### REG-031 — A replayed heartbeat is not counted twice

| | |
|---|---|
| **Bug class** | `non-idempotent-retry` |
| **Module** | `services/api/src/modules/agent` |
| **Bug record** | BUG-0036 |
| **Root cause** | The agent re-sends a whole batch when a send fails. The server created every `ActivityEvent` unconditionally and then *incremented* session and daily totals, so a replayed batch permanently inflated `totalActiveSeconds` and `DailyProductivitySummary` — what `utilizationPercent` is computed from. |
| **Regression test** | `services/api/src/modules/agent/heartbeat-idempotency.spec.ts` (4 assertions) |
| **Scenario** | Re-send an already-recorded sample → the unique `dedupeKey` index refuses it, the handler returns before the counters run, and the batch is still reported accepted. A non-duplicate database failure is rethrown rather than treated as already-done. |
| **Proven to fail without the fix** | Swallowing every error rather than only P2002 fails the rethrow case — which matters, because that would drop telemetry while reporting it accepted. |
| **Fixed** | 2026-08-16, branch `agent/bug-closure-stabilization` |
| **Active** | yes |

### REG-032 — Admin sign-out always revokes, and never 500s while clearing cookies

| | |
|---|---|
| **Bug class** | `incomplete-signout` |
| **Module** | `apps/admin` |
| **Bug record** | BUG-0009 · BUG-0010 |
| **Root cause** | Revocation was called only when the refresh cookie was still present, so signing out after it expired cleared the browser and left the platform session live server-side. Separately, `getClearAuthCookieOptions()` throws on a rejected cookie configuration — an `ADMIN_COOKIE_DOMAIN` not matching a `.vercel.app` host — and was called unguarded, turning every operator's sign-out into a 500. |
| **Regression test** | `apps/admin/app/api/auth/logout/logout-route.behaviour.spec.ts` (7 tests that invoke the handlers) and `logout-route.spec.ts` (10 source-shape assertions) |
| **Scenario** | Sign out with the refresh cookie **absent** but access and session cookies present: the API revocation call must still be made, and the surviving cookies must reach it in the forwarded `Cookie` header. Sign out under a **rejected cookie configuration**: POST must return 200 and GET must redirect, both still expiring the cookies, rather than throwing a 500 that traps the operator in the session-expired loop. Paired negatives in both directions — no auth cookies at all makes no call, and an accepted configuration uses the real options rather than the fallback. |
| **Proven to fail without the fix** | Behaviourally, on 2026-08-20: restoring `if (!refreshToken) return;` fails 2 tests; letting the rejected-config throw escape fails 3. Earlier source-shape mutations still apply to the static file. |
| **Note** | Upgraded from source-shape to behavioural on 2026-08-20. The static file asserted that the *text* of the route had the right shape, which is `assertion-without-a-check`: rewrite the behaviour differently and it still passes, delete the behaviour but keep the shape and it still passes. Both bug records said as much in their own Regression Coverage sections — *"does not invoke logout"*, *"does not execute the route"* — and both were left `VERIFIED` on that basis for three days. |
| **Fixed** | 2026-08-16, branch `agent/bug-closure-stabilization` |
| **Active** | yes |

### REG-033 — A caller and its route agree on HTTP method

| | |
|---|---|
| **Bug class** | `route-method-mismatch` |
| **Module** | `apps/admin`, `apps/web`, `apps/landing` |
| **Bug record** | BUG-0008 · BUG-0038 |
| **Root cause** | Each side individually correct, the pair wrong, and nothing comparing pairs. A link is always a GET; a fetch with no method is a GET. A route exporting only POST answers 405, and the calling UI reports it as a generic failure. |
| **Regression test** | `scripts/check-route-method-callers.mjs` (CI: `npm run check:route-method-callers`) |
| **Scenario** | Point an `<a href>` or a `fetch()` at a same-app `/api/...` route using a method that route does not export → the check names the file, line, method sent and methods exported, and exits 1. |
| **Proven to fail without the fix** | Reported BUG-0038 on its first run, before it was known to exist. |
| **Fixed** | 2026-08-17, branch `agent/bug-closure-stabilization` |
| **Active** | yes |

### REG-034 — A route proxy forwards a refusal and never answers around one

| | |
|---|---|
| **Bug class** | `proxy-authorization-decision` |
| **Module** | `apps/web` |
| **Bug record** | BUG-0039 |
| **Root cause** | Three proxies re-requested `/me/*` when the API answered 403 and returned it as 200, so a refusal became a success carrying different data under a URL naming the record that was asked for. Nothing logged the substitution and the caller could not tell. |
| **Regression test** | `scripts/check-proxies-forward-refusals.mjs` (CI: `npm run check:proxies-forward-refusals`) |
| **Scenario** | Branch on a 401/403 in a route handler and issue another upstream request → the check names the file and branch and exits 1. Refreshing a token and retrying the same request is allowlisted with its reason. |
| **Proven to fail without the fix** | Found a third instance the bug record did not name, on its first run; restoring the `/me/payslips` fallback fails it. |
| **Fixed** | 2026-08-17, branch `agent/final-parent-implementation` |
| **Active** | yes |

### REG-035 — The Next apps ship security response headers

| | |
|---|---|
| **Bug class** | `missing-security-header` |
| **Module** | `packages/config`, all three Next apps |
| **Bug record** | BUG-0040 |
| **Root cause** | No CSP, no frame protection, no HSTS, no nosniff, no referrer policy in any of the three apps. The tenant product renders payroll and bank details and could be framed by any site. |
| **Regression test** | `packages/config/security-headers.test.js` (CI: `npm run test:security-headers`) |
| **Scenario** | Every path gets the five baseline headers; the CSP is emitted as Content-Security-Policy-Report-Only and never as an enforced Content-Security-Policy; X-Frame-Options is DENY. |
| **Proven to fail without the fix** | The report-only and frame-protection assertions fail if either decision is reversed — which is the accident they exist to catch, since promoting the CSP looks like an improvement. |
| **Fixed** | 2026-08-17, branch `agent/final-parent-implementation` |
| **Active** | yes |

### REG-036 — Context absence claims contradicted the repository tree

| | |
|---|---|
| **Bug class** | `doc-code-drift` |
| **Module** | `.agent/context` |
| **Bug record** | BUG-0023 · BUG-0037 |
| **Root cause** | Context documents asserted that e2e suites, attendance integrations, the gateway and device tooling did not exist. Absence claims produced no failing signal when the repository changed. |
| **Regression test** | `docs/qa/scenarios/QA-DEPLOY-007-context-absence-claims-are-rederived-from-the-tree.md` (manual reusable scenario) |
| **Scenario** | List the current test and integration surfaces from the tree, then compare every context-layer presence or absence claim against those sources. |
| **Proven to fail without the fix** | The original check found both named e2e suites and all four integration subsystems while the context denied them. |
| **Fixed** | 2026-08-16, documentation correction tasks |
| **Active** | yes |

### REG-037 — The documented module workflow named inert registries

| | |
|---|---|
| **Bug class** | `doc-code-drift` · `declared-but-unwired-step` |
| **Module** | `apps/web` |
| **Bug record** | BUG-0044 |
| **Root cause** | The scope-authoritative instructions described registration functions with no production call sites instead of the live `StandardModuleRuntimeSpec` route workflow. |
| **Regression test** | `docs/qa/scenarios/QA-RUNTIME-006-module-workflow-documentation-names-the-live-runtime-path.md` (manual reusable scenario) |
| **Scenario** | Follow the documented module workflow and trace each named function to a live call site; the instructions must describe the spec-object path and label inert scaffolding. |
| **Proven to fail without the fix** | The original call-site count found only definitions and a commented example for the documented registry functions. |
| **Fixed** | 2026-08-17, TASK-0003 |
| **Active** | yes |

### REG-038 — Terminal Bug records cannot rely on unmerged regressions

| | |
|---|---|
| **Bug class** | `premature-completion` · `doc-code-drift` |
| **Module** | `scripts`, `docs/bugs`, `docs/qa/regressions` |
| **Bug record** | BUG-0047 |
| **Root cause** | Bugs were marked VERIFIED and regressions Active from branch-level evidence even though the fixes and tests were absent from the integration branch. |
| **Regression test** | `scripts/validate-framework.mjs` |
| **Scenario** | Every terminal Bug resolves its `RegressionId` to an active register entry whose named test exists in the current checkout. |
| **Proven to fail without the fix** | The validator reported the five active regression specs absent from the integration branch and the investigation exposed seven falsely terminal Bugs. |
| **Fixed** | 2026-08-17, branch `agent/framework-remediation` |
| **Active** | yes |

### REG-039 — An empty optional website does not reject a partner inquiry

| | |
|---|---|
| **Bug class** | `frontend-api-contract-mismatch` |
| **Module** | `apps/landing`, `services/api/src/modules/partner-experience` |
| **Bug record** | BUG-0048 |
| **Root cause** | An untouched HTML input submitted `""`, while `@IsOptional()` skipped validation only for null or undefined, so `@IsUrl()` rejected the optional field. |
| **Regression test** | `e2e/tests/flow-b-partner-journey.spec.ts` (B1) |
| **Scenario** | Submit a partner inquiry with Company website blank; the browser receives a reference and exactly one inquiry row is created, while malformed non-empty URLs remain invalid. |
| **Proven to fail without the fix** | The unfixed browser run showed `website must be a URL address` and zero created inquiries. |
| **Fixed** | 2026-08-17, branch `agent/framework-remediation` |
| **Active** | yes |

### REG-040 — Every tenant PermissionsGuard route declares both authorization families

| | |
|---|---|
| **Bug class** | `missing-authorization-metadata` |
| **Module** | `services/api/src` |
| **Bug record** | BUG-0049 · ITEM-0043 |
| **Root cause** | Legacy and matrix authorization evolved independently, leaving 796 guarded handlers with incomplete metadata and no required invariant. |
| **Regression test** | `services/api/src/common/constants/wiring-invariants.spec.ts` |
| **Scenario** | Discover every controller route; every non-public handler behind `PermissionsGuard` must expose non-empty legacy and matrix metadata, while every alternate guard/service-authorized surface must be explicitly reviewed. |
| **Proven to fail without the fix** | The baseline test reported 796 violations: 3 legacy-only gaps, 715 matrix-only gaps and 78 dual-missing routes. |
| **Fixed** | 2026-08-17, branch `agent/remediation-authorization` |
| **Active** | yes |

### REG-041 — Document authorization follows the owning employee

| | |
|---|---|
| **Bug class** | `object-authorization-bypass` |
| **Module** | `services/api/src/modules/documents` |
| **Bug record** | BUG-0053 |
| **Root cause** | General list/id/file and mutation paths filtered only by tenant even when the caller's document and employee matrix scope was SELF or a business-unit subtree. |
| **Regression test** | `services/api/src/modules/documents/documents-object-authorization.spec.ts` |
| **Scenario** | A SELF-scoped caller cannot list, open, update, archive or upload against another employee's document or employee id; a tenant-scoped reader retains tenant access. |
| **Proven to fail without the fix** | The original service never called an owning-employee scope assertion on general reads, update, archive or upload. |
| **Fixed** | 2026-08-17, branch `agent/remediation-authorization` |
| **Active** | yes |

### REG-042 — Partner operations use platform capabilities, not tenant role aliases

| | |
|---|---|
| **Bug class** | `authorization-domain-confusion` |
| **Module** | `services/api/src/modules/partners` |
| **Bug record** | BUG-0055 |
| **Root cause** | Platform routes used tenant `RolesGuard` aliases, allowing a platform MEMBER to inherit `system-customizer` while denying legitimate partner platform roles. |
| **Regression test** | `services/api/src/modules/partners/partners-platform-authorization.spec.ts` |
| **Scenario** | MEMBER and tenant JWT callers are denied; PARTNER_MANAGER can read/manage; PRESALES is read-only. |
| **Proven to fail without the fix** | The former controller accepted role aliases and most service methods received no actor with which to assert a platform capability. |
| **Fixed** | 2026-08-17, branch `agent/remediation-authorization` |
| **Active** | yes |

### REG-043 — Billing reads and writes require distinct capabilities

| | |
|---|---|
| **Bug class** | `role-capability-mismatch` |
| **Module** | `services/api/src/modules/billing` |
| **Bug record** | BUG-0056 |
| **Root cause** | Billing routes used coarse role aliases, so a system customizer could mutate billing without a billing capability while a CEO holding `billing.view` was refused. |
| **Regression test** | `services/api/src/modules/billing/billing-authorization.spec.ts` |
| **Scenario** | Billing readers can use read routes, unprivileged users are denied, and writes require `billing.manage` plus tenant-administration MANAGE. |
| **Proven to fail without the fix** | The former controller used only `RolesGuard` and declared no billing permission metadata. |
| **Fixed** | 2026-08-17, branch `agent/remediation-authorization` |
| **Active** | yes |

### REG-044 — Resolved settings cannot preview arbitrary organization context

| | |
|---|---|
| **Bug class** | `client-selected-authorization-scope` |
| **Module** | `services/api/src/modules/tenant-settings` |
| **Bug record** | BUG-0057 |
| **Root cause** | `dashboard.view` was treated as authority to resolve client-selected organization, business-unit, employee and project ids; explicit organization preview checked tenant membership only. |
| **Regression test** | `services/api/src/modules/tenant-settings/settings-context-authorization.spec.ts` |
| **Scenario** | SELF callers ignore arbitrary context ids; organization readers may preview only validated ids within their matrix scope; cross-tenant ids are hidden. |
| **Proven to fail without the fix** | Both controllers forwarded arbitrary query ids directly into the resolver without an access-level check. |
| **Fixed** | 2026-08-17, branch `agent/remediation-authorization` |
| **Active** | yes |

### REG-045 — Hierarchy reads and mutations stay inside matrix scope

| | |
|---|---|
| **Bug class** | `object-authorization-bypass` |
| **Module** | `services/api/src/modules/organization` |
| **Bug record** | BUG-0058 |
| **Root cause** | Organization, business-unit and department services accepted only `tenantId`, so scoped matrix privileges were never applied to sibling objects or root creation. |
| **Regression test** | `services/api/src/modules/organization/organization-read-scope.spec.ts` · `services/api/src/modules/organization/organization-structure-authorization.spec.ts` |
| **Scenario** | Organization/BU/department lists, detail, traversal and mutations hide sibling scope; only TENANT management scope can create or move a root organization. |
| **Proven to fail without the fix** | The previous controller/service contracts forwarded tenant id only and the focused test's sibling records remained visible. |
| **Fixed** | 2026-08-17, branch `agent/remediation-authorization` |
| **Active** | yes |

### REG-046 — Legacy custom-role and direct-user grants survive matrix enforcement

| | |
|---|---|
| **Bug class** | `authorization-migration-lockout` |
| **Module** | `services/api/src/modules/permissions`, `services/api/src/modules/auth` |
| **Bug record** | BUG-0049 · ITEM-0043 |
| **Root cause** | Adding matrix metadata would deny legacy-only custom roles and direct `UserPermission` grants because only system roles had `RolePrivilege` rows and no user-privilege model exists. |
| **Regression test** | `services/api/src/modules/permissions/permission-bootstrap-custom-role.spec.ts` · `services/api/src/modules/auth/direct-permission-privileges.spec.ts` |
| **Scenario** | Bootstrap adds only missing custom-role matrix rows at the role scope; direct grants synthesize only corresponding privileges at the user's highest assigned role scope, defaulting to SELF. |
| **Proven to fail without the fix** | Before the compatibility bridge, neither path contributed a matching entry to `AuthenticatedUser.rolePrivileges`. |
| **Fixed** | 2026-08-17, branch `agent/remediation-authorization` |
| **Active** | yes |

### REG-047 — A report-only CI job publishes an explicit PASS/FAIL verdict

| | |
|---|---|
| **Bug class** | `false-success-state` |
| **Module** | `.github/workflows` |
| **Bug record** | BUG-0049 |
| **Root cause** | A report-only job concludes `success` whatever its tests did, so a summary that prints only counts gets read as a pass. The security invariant job compounded it by reading jest's status from `$?` after a `\| tee` pipeline — tee's status, always 0. |
| **Regression test** | `scripts/validate-framework.mjs` (CI: `npm run validate:framework`) |
| **Scenario** | Every job whose name contains "report only" must publish an explicit `RESULT:` verdict carrying PASS or FAIL, not counts alone. |
| **Proven to fail without the fix** | Removing the `RESULT:` line from `database-e2e-report` fails the check "report-only job \"database-e2e-report\" publishes an explicit PASS/FAIL verdict"; restoring it passes. |
| **Fixed** | 2026-08-17, branch `agent/remediation-authorization` |
| **Active** | yes |

### REG-048 — A stale generated Prisma client is named, not left to look like 60 code errors

| | |
|---|---|
| **Bug class** | `stale-generated-artifact` |
| **Module** | `services/api`, `scripts` |
| **Bug record** | BUG-0060 |
| **Root cause** | `build` and CI regenerate the Prisma client, but `start:dev` and `check-types` did not, so the two commands a developer runs all day could read a client older than `schema.prisma`. The failure surfaced as 60 TypeScript errors accusing correct application code, plus a runtime crash on an undefined enum. |
| **Regression test** | `scripts/check-prisma-client-fresh.mjs` (CI: `npm run check:prisma-client`) |
| **Scenario** | Every enum `schema.prisma` declares must be exported by the generated client, and every model must have a delegate. A mismatch fails with the missing symbol named and `npm run prisma:generate` as the fix. |
| **Proven to fail without the fix** | Deleting the `LeadInquiryIntent` export from `node_modules/.prisma/client/index.js` makes the check exit 1 reporting `Missing enums (1): LeadInquiryIntent`; restoring it passes. |
| **Fixed** | 2026-08-17, branch `agent/prisma-client-freshness` |
| **Active** | yes |

### REG-056 — The agent update feed serves only releases the updater can verify

| | |
|---|---|
| **Bug class** | `unservable-endpoint` |
| **Module** | `services/api/src/modules/app-releases`, `apps/agent-desktop` |
| **Bug record** | BUG-0034 |
| **Root cause** | `electron-updater`'s generic provider requests `<url>/latest.yml` and nothing served it, so every agent 404'd on every check for months. The updater swallows that failure, and the agent logged no reason, so a permanently dead feed was indistinguishable from a network blip. Building the feed then needed a digest the schema did not hold: electron-updater verifies against sha512 and `ApplicationRelease` stored only sha256. |
| **Regression test** | `services/api/src/modules/app-releases/update-feed.service.spec.ts` · `services/api/src/modules/app-releases/release-publisher.service.spec.ts` |
| **Scenario** | The feed renders the fields electron-updater reads, quotes the version so YAML cannot reinterpret `1.10` as `1.1`, and selects only an active STABLE release that has `checksumSha512`, `fileName`, `fileSizeBytes` and `publishedAt`. The publisher computes sha512 as base64 from the received bytes, carries it through `promote()`, and verifies it case-sensitively on read-back. |
| **Proven to fail without the fix** | Removing `checksumSha512` from the read-back fixture fails `verifyRegistration` with `sha512 checksum differs` — which is how the five publisher tests failed the moment the check was added. Dropping the quoting fails `quotes the version so YAML cannot reinterpret it`. |
| **Fixed** | 2026-08-18, branch `agent/dependency-and-desktop` — repository-controlled parts; end-to-end staging run is ITEM-0052 |
| **Active** | yes |

### REG-054 — Theme precedence is user choice, then tenant default, then device

| | |
|---|---|
| **Bug class** | `competing-writers` |
| **Module** | `apps/web/lib/theme.ts` |
| **Bug record** | BUG-0046 |
| **Root cause** | Three writers competed for `data-theme` — the branding client, the resolved-settings provider and the theme applier — and the applier installed a MutationObserver that reverted anything it had not written back to `readStoredThemeChoice() ?? "system"`. On a browser with no stored choice a tenant default of DARK was written, observed and immediately overwritten with the device preference, so the setting saved and did nothing. The branding client could also write a literal `data-theme="system"`, which matches no rule in `globals.css`. |
| **Regression test** | `apps/web/lib/theme-precedence.spec.ts` |
| **Scenario** | `effectiveThemeChoice()` resolves user choice, then tenant default, then device; the tenant default is published to `data-tenant-theme` and only `applyTheme` writes `data-theme`, always as a concrete `light`/`dark`. |
| **Proven to fail without the fix** | Reverting `effectiveThemeChoice()` to `readStoredThemeChoice() ?? "system"` — the original expression — fails `uses the tenant default when the user has chosen nothing`; restoring it passes. |
| **Fixed** | 2026-08-18, branch `agent/web-ux-authz-fixes` |
| **Active** | yes |

### REG-055 — A web route handler decides nothing

| | |
|---|---|
| **Bug class** | `proxy-makes-decisions` |
| **Module** | `apps/web/app/api` |
| **Bug record** | BUG-0041 · BUG-0039 |
| **Root cause** | `apps/web/AGENTS.md` says a route handler forwards the request, forwards the response and decides nothing. Three handlers did otherwise: `teams` read `permissionKeys` and returned a fabricated `200 { items: [] }` without calling the API; `lookups/dashboard-views` substituted an invented "Administration" option on any non-401 failure, converting a refusal into a success; `attendance/reverse-geocode` called `nominatim.openstreetmap.org` directly and spread `forwardedClientHeaders` into that request, sending the visitor's IP to a third party alongside their punch coordinates. |
| **Regression test** | `scripts/check-proxies-forward-refusals.mjs` (CI: `npm run check:proxies-forward-refusals`) · `scripts/check-proxy-forwards-client-ip.mjs` (CI: `npm run check:proxy-forwards-client-ip`) |
| **Scenario** | No handler reads permissions to decide access, substitutes data the API did not return, or forwards client headers anywhere but to the API. |
| **Proven to fail without the fix** | The three handlers are the proof: each decision was unconditional in source and each is now removed. `teams` no longer imports `getSessionUser`; `dashboard-views` forwards `error.status`; `reverse-geocode` calls the shared server-side `reverseGeocode` helper, which sends no client headers. |
| **Fixed** | 2026-08-18, branch `agent/web-ux-authz-fixes` — partial; see ITEM-0050 |
| **Active** | yes |

### REG-053 — The email providers offered are the email providers implemented

| | |
|---|---|
| **Bug class** | `offer-exceeds-implementation` |
| **Module** | `services/api/src/modules/notifications/email`, `apps/web`, `packages/config` |
| **Bug record** | BUG-0050 |
| **Root cause** | Two catalogs with nothing comparing them. The settings UI enumerated what the Prisma `EmailProviderType` enum allowed; the factory decided what was actually built and mapped everything else to a placeholder that throws on send and on connection test. A tenant could configure SES, mark it default, and silently receive no mail. |
| **Regression test** | `services/api/src/modules/notifications/email/email-provider-support.spec.ts` |
| **Scenario** | `@repo/config` publishes one catalog. Its supported and unimplemented lists together equal the Prisma enum exactly and do not overlap; every supported type resolves to a real provider; every unimplemented type still resolves to the placeholder so nothing pretends it can send. |
| **Proven to fail without the fix** | Moving a provider between the two lists without changing the factory fails `returns a real implementation for <type>` or `still resolves <type> to the placeholder`. Before the fix the UI offered five types the factory could not deliver through. |
| **Fixed** | 2026-08-17, branch `agent/web-config-correctness` |
| **Active** | yes |

### REG-051 — Every environment variable a Next app reads is registered for cache invalidation

| | |
|---|---|
| **Bug class** | `unregistered-build-input` |
| **Module** | `apps/web`, `apps/admin`, `apps/landing`, `turbo.json` |
| **Bug record** | BUG-0042 |
| **Root cause** | Turborepo invalidates the build cache only for variables listed in `globalEnv`. A `NEXT_PUBLIC_*` value is inlined into the client bundle at build time, so an unregistered one can be changed, rebuilt from cache, and still ship the old value compiled in. The rule was documented in `docs/deployment/environments.md` and enforced nowhere; 37 reads across the three apps had drifted out of the list. |
| **Regression test** | `scripts/check-env-registered.mjs` (CI: `npm run check:env-registered`) |
| **Scenario** | Every `process.env.*` read under `apps/web`, `apps/admin` and `apps/landing` appears in `turbo.json` `globalEnv`, and no secret is exposed through a `NEXT_PUBLIC_*` name. |
| **Proven to fail without the fix** | Removing `NEXT_PUBLIC_APP_BASE_URL` from `globalEnv` fails the check naming that variable and its read sites; restoring it passes. |
| **Fixed** | 2026-08-17, branch `agent/web-config-correctness` |
| **Active** | yes |

### REG-052 — A workspace declares every package it imports

| | |
|---|---|
| **Bug class** | `undeclared-hoisted-dependency` |
| **Module** | `apps/web`, `apps/admin`, `apps/landing`, `apps/docs` |
| **Bug record** | ITEM-0037 · ITEM-0024 |
| **Root cause** | npm workspaces hoist to the root `node_modules`, so a package declared by one workspace resolves from all of them. An undeclared import therefore works on a full-repo install and fails on a per-project one — which is how `apps/web` deploys. It recurred: ITEM-0024 for landing at 2 files, then ITEM-0037 for web at 59, both `lucide-react`, both resolving only because `apps/admin` declared it. |
| **Regression test** | `scripts/check-declared-dependencies.mjs` (CI: `npm run check:declared-dependencies`) |
| **Scenario** | Every bare package import in a Next workspace is declared by that workspace's own manifest. Relative paths, aliases and Node builtins are excluded; `react`, `react-dom` and `next` are framework-ambient. |
| **Proven to fail without the fix** | The check found three undeclared imports the record never listed — `@dnd-kit/core`, `@dnd-kit/sortable`, `@dnd-kit/utilities`, declared only at the repository root. Removing `lucide-react` from `apps/web` fails the check naming 59 files; restoring it passes. |
| **Fixed** | 2026-08-17, branch `agent/web-config-correctness` |
| **Active** | yes |

### REG-050 — Record status, disposition and evidence cannot contradict each other

| | |
|---|---|
| **Bug class** | `contradictory-record-state` |
| **Module** | `scripts/lib`, `docs/bugs`, `docs/backlog` |
| **Root cause** | The structural checks validated vocabularies but not semantics, so a record could be terminal while carrying a nonterminal disposition, `READY` while dispositioned `DEFER`, or `VERIFIED` with no regression naming the fix. Generated indexes then published those states as active work. |
| **Bug record** | BUG-0051 |
| **Regression test** | `scripts/lib/backlog-records.mjs` · `scripts/lib/qa-records.mjs` (CI: `npm run backlog:check`, `npm run qa:check`, `npm run validate:framework`) |
| **Scenario** | A terminal status requires `ArchitectDisposition: DONE`; a `FIXED`/`VERIFIED`/`CLOSED` bug must name a regression that exists in the register; bug bodies must carry every mandatory section in canonical order; an active regression must have a reusable QA scenario covering every root it names. |
| **Proven to fail without the fix** | All four fired during TASK-0005 remediation on real edits: `terminal Status VERIFIED requires ArchitectDisposition DONE, got FIX_NOW`; `Status VERIFIED requires RegressionId so the fix has durable regression coverage`; `missing required section "## Proposed Resolution"` and `required section "## Resolution" is out of order`; `REG-049: active regression has no reusable QA scenario`. Each blocked the index rebuild until the record was corrected. |
| **Fixed** | 2026-08-17, branch `agent/prisma-client-freshness` |
| **Active** | yes |

### REG-049 — Every record id resolves as a bare wikilink in the vault

| | |
|---|---|
| **Bug class** | `unresolvable-generated-link` |
| **Module** | `scripts`, `docs/tasks`, `docs/knowledge` |
| **Bug record** | BUG-0059 |
| **Root cause** | Obsidian resolves a bare-id wikilink only through the `aliases:` frontmatter line. ITEM-0029 established that rule but scoped its validation to `docs/bugs` and `docs/backlog/items`, so `docs/tasks` emitted a record type no short-form link could reach. Separately, records linked module knowledge notes that had never been written, and one link named a document that is not a synced note at all. |
| **Regression test** | `scripts/validate-framework.mjs` (CI: `npm run validate:framework`) · `scripts/sync-obsidian.mjs` (CI: `npm run knowledge:verify`) |
| **Scenario** | Every bug, backlog and task record carries `aliases:` listing its own id, and every wikilink emitted into the vault resolves to a note in it. |
| **Proven to fail without the fix** | Removing the `aliases:` line from `TASK-0003` fails the check "Every bug, backlog and task record is reachable by its bare id in Obsidian" by name; restoring it passes. Before the fix `knowledge:verify` reported 12 unresolved wikilinks and exited 1. |
| **Fixed** | 2026-08-17, branch `agent/prisma-client-freshness` |
| **Active** | yes |

### REG-057 — A public page degrades when the plans API cannot be reached

| | |
|---|---|
| **Bug class** | `unguarded-server-fetch` |
| **Module** | `apps/landing` |
| **Bug record** | BUG-0061 |
| **Root cause** | `getPublicPlans()` handled a non-2xx response but let a transport failure throw. A connection refusal, timeout or restarting API therefore escaped the server component and Next rendered a 500 for the whole page — on `/` and `/subscribe`, the site's front door and its purchase page. The sibling loader `getCommercialConfig()` already caught the same failure, so the graceful path existed and was simply not applied here. |
| **Regression test** | `e2e/tests/flow-c-landing-public-surface.spec.ts` — "plans renders without console errors from the config contract"; degraded-state behaviour asserted alongside it |
| **Scenario** | With the plans API unreachable, `/`, `/subscribe` and `/plans` return 200 and render the shell with a stated degraded state, and no fabricated pricing appears. |
| **Proven to fail without the fix** | With the API stopped, the pre-fix build returned 500 on `/` and `/subscribe` (captured in the prior QA run as `PAGEERROR TypeError: fetch failed`); the fixed build returns 200 on all five public routes with the message "We could not reach our pricing service just now." |
| **Fixed** | 2026-08-18, branch `agent/landing-uiux-remediation` |
| **Active** | yes |

### REG-058 — A layout-level disclosure closes when the route changes

| | |
|---|---|
| **Bug class** | `layout-persistent-ui-state` |
| **Module** | `apps/landing` |
| **Bug record** | BUG-0062 |
| **Root cause** | The mobile navigation was a bare `<details>` in the root layout. App Router re-renders the page slot but keeps the layout mounted, so the element's `open` property survived navigation and the panel covered the heading of the page the visitor had just chosen. Escape did nothing either, because a native `<details>` has no dismissal contract. |
| **Regression test** | `e2e/tests/flow-c-landing-public-surface.spec.ts` — "menu closes after navigating" and "menu closes on Escape and restores focus", each at 390x844 and 768x1024 |
| **Scenario** | Opening the mobile menu and selecting a destination closes it; Escape closes it and returns focus to the trigger; an outside click closes it. |
| **Proven to fail without the fix** | Pre-fix probes recorded `stillOpenAfterNav=true` and `openAfterEscape=true`, with a screenshot of the panel covering the `/plans` heading. Post-fix the same probes record 0 panels after navigation and focus returned to the trigger. |
| **Fixed** | 2026-08-18, branch `agent/landing-uiux-remediation` |
| **Active** | yes |

### REG-059 — A public form reports what is wrong instead of disabling submit

| | |
|---|---|
| **Bug class** | `unreachable-validation` |
| **Module** | `apps/landing` |
| **Bug record** | BUG-0063 |
| **Root cause** | The shared lead form disabled its submit button until every required field was filled, which made `validate()` and its messages unreachable for the empty-field case they were written for. Inputs carried no `name`, `id`, `required`, `autocomplete`, `aria-invalid` or `aria-describedby`, and errors rendered inside the `<label>` — so a message became part of the field's accessible *name* rather than its description. `/contact` already implemented the correct pattern. |
| **Regression test** | `e2e/tests/flow-c-landing-public-surface.spec.ts` — "submit is operable and errors are associated and focused", "page carries exactly one h1", "a valid submission is accepted and announced" |
| **Scenario** | Submitting the demo form empty renders a message per invalid field, links each to its input, moves focus to the first, and announces it; a valid submission returns 201 and announces success. |
| **Proven to fail without the fix** | Pre-fix: `disabledOnLoad=true`, `visibleErrorsAfterClickingDisabledSubmit=0`, and every input reported `name:null, required:false, ariaInvalid:null`. Post-fix: 7 invalid fields each with `aria-describedby`, focus on `firstName`, and a 201 with a persisted lead. |
| **Fixed** | 2026-08-18, branch `agent/landing-uiux-remediation` |
| **Active** | yes |

### REG-060 — Public pages keep a bypass mechanism and readable muted text

| | |
|---|---|
| **Bug class** | `shared-token-accessibility-regression` |
| **Module** | `apps/landing` |
| **Bug record** | BUG-0064 |
| **Root cause** | Two failures in shared code rather than on one screen. There was no skip link, so a keyboard user traversed nine header stops before content on every route (WCAG 2.4.1, Level A). And `--muted-soft` was `#7b8791` — 3.67:1 on white, 3.34:1 on `--surface-muted` — below the 4.5:1 needed for normal text (WCAG 1.4.3, AA), while carrying the "(optional)" markers and consent copy, so the least readable text was the text carrying form semantics. |
| **Regression test** | `e2e/tests/flow-c-landing-public-surface.spec.ts` — "skip link is the first tab stop and moves focus into main"; contrast asserted by the axe sweep in the QA run |
| **Scenario** | The first Tab from page load focuses a visible skip link that moves focus into `main`; all normal-size text meets 4.5:1 against its actual background. |
| **Proven to fail without the fix** | Pre-fix: `tabsBeforeMain=10` with no skip element, and axe reported 21 `color-contrast` nodes across `/contact` and `/partners`. Post-fix: skip link present on 42/42 route-viewport combinations and zero serious or critical axe violations. |
| **Fixed** | 2026-08-18, branch `agent/landing-uiux-remediation` |
| **Active** | yes |

### REG-061 — Every branch of a public endpoint returns the same response shape

| | |
|---|---|
| **Bug class** | `doc-code-drift` |
| **Module** | `services/api/src/modules/billing`, `apps/landing` |
| **Bug record** | BUG-0065 |
| **Root cause** | `getPublicCommercialConfig()` has two return paths. The resolved-market path returned `featureCatalog`; the no-market fallback omitted the key entirely. Both were structurally valid objects, so nothing caught the divergence — it surfaced only as a `console.error` on six public routes, on exactly the path a freshly deployed environment takes before markets are published. |
| **Regression test** | `e2e/tests/flow-c-landing-public-surface.spec.ts` — "plans renders without console errors from the config contract". The handler also carries an explicit PublicCommercialConfig return type, so npm run check-types is a second guard. |
| **Scenario** | With no market published, `GET /api/public/commercial-config` returns `featureCatalog` as an array, and no landing route logs a `[commercial-config]` error. |
| **Proven to fail without the fix** | Pre-fix the response carried four keys and the landing logged "Expected featureCatalog to be an array" on six routes. Post-fix it carries five keys with a 12-entry catalogue, and deleting the key from either branch is now a compile error rather than a runtime log. |
| **Fixed** | 2026-08-18, branch `agent/landing-uiux-remediation` |
| **Active** | yes |

### REG-062 — An unavailable purchase path does not present an editable form

| | |
|---|---|
| **Bug class** | `dead-end-form` |
| **Module** | `apps/landing` |
| **Bug record** | BUG-0066 |
| **Root cause** | When checkout was unavailable `/subscribe` swapped its submit button for a "Contact sales" link but left six company-detail fields enabled, under a heading promising "continue to secure checkout". The unavailability *was* disclosed — on the other card, while the part inviting action said nothing — so anything typed was silently discarded on following the link. |
| **Regression test** | `e2e/tests/flow-c-landing-public-surface.spec.ts` — "subscribe never offers an editable form it cannot submit" |
| **Scenario** | With checkout unavailable, the company-details fieldset is disabled, the reason is stated beside it, and no field inside it is interactive; with checkout available, a submit control is present and enabled. |
| **Proven to fail without the fix** | Pre-fix the probe recorded `controls:8, submitInside:0, buttonsInside:0` with every field enabled. Post-fix the fieldset reports `disabled=true` with 6 of 6 controls matching `:disabled` and the notice visible. The test branches on availability, so it stays meaningful once a Stripe-verified price exists. |
| **Fixed** | 2026-08-18, branch `agent/landing-uiux-remediation` |
| **Active** | yes |

### REG-063 — The Prisma freshness check sees field drift, not only enums

| | |
|---|---|
| **Bug class** | `stale-generated-artifact` |
| **Module** | `scripts`, `services/api` |
| **Bug record** | BUG-0068 |
| **Root cause** | The guard compared declared enums against client exports and declared models against delegates. Neither carries field information, and `prisma.applicationRelease` resolves whether or not the model gained a column — so adding a scalar field, the most common schema change there is, was invisible to it. The model half also only ran when `DATABASE_URL` was set, because it constructed a client, so on a dev boot without a datasource only enums were checked. |
| **Regression test** | `scripts/check-prisma-client-fresh.mjs` — invoked by the prestart:dev, prestart:debug and precheck-types lifecycle hooks in services/api |
| **Scenario** | A field declared in schema.prisma but absent from the generated client fails the check and is named. A current client passes and reports how many enums, models and fields it compared. |
| **Proven to fail without the fix** | Before: an `ApplicationRelease.checksumSha512` missing from the client printed "OK — 267 enums reachable" and exited 0, while tsc reported 8 errors on that property. After: adding a schema-only field produces "Missing fields (1): ApplicationRelease.checksumSha999Probe" and exit 1; restoring the schema returns exit 0. |
| **Fixed** | 2026-08-18, branch `agent/prisma-freshness-fields` |
| **Active** | yes |

### REG-064 — Outbox deduplication does not abort the caller transaction

| | |
|---|---|
| **Bug class** | `mocked-proof-of-a-database-guarantee` |
| **Module** | `services/api` — `outbox` |
| **Bug record** | BUG-0070 |
| **Root cause** | Deduplication caught the unique-constraint violation and read the existing row back inside the same transaction. PostgreSQL aborts the whole transaction on any statement error and offers no statement-level rollback without an explicit SAVEPOINT, so the read could never run — and because `emit` is required to run inside the *caller's* transaction, the abort also rolled back the business change the event was announcing. The unit spec proved the behaviour against a Prisma double, which raised P2002 and then happily answered the follow-up read; no double can model a poisoned transaction. |
| **Regression test** | `services/api/test/outbox-delivery.e2e-spec.ts` — "collapses a repeated emission to one row, by unique index rather than by a pre-check" |
| **Scenario** | Emit the same `idempotencyKey` twice in two committed transactions against real PostgreSQL. The second returns `{ deduplicated: true }` with the first event's id, exactly one row exists, and the caller's transaction commits normally. |
| **Proven to fail without the fix** | Before: `DriverAdapterError: current transaction is aborted, commands ignored until end of transaction block` — 1 failed, 4 passed. After: 5 passed. |
| **Fixed** | 2026-08-18, branch `agent/commercial-platform-completion` |
| **Active** | yes |

### REG-065 — Repository health inspects the primary worktree, not only the one it runs in

| | |
|---|---|
| **Bug class** | `computed-then-discarded` |
| **Module** | `scripts` — `repo-health.mjs`, `session.mjs` |
| **Bug record** | BUG-0076 |
| **Root cause** | `repo-health.mjs` computed `worktree.dirty` for every worktree, used it only to protect a worktree from deletion, and dropped it from the report before anything could read it. The single dirty check that *was* reported ran with `cwd: ROOT` — the script's own checkout, which for an agent is its pristine task worktree — and was further gated on `currentBranch === TARGET`, where `TARGET` is `main`. The primary checkout sits on `develop`, so a dirty primary produced no output at all. Dirtiness was a warning in the one case it appeared, never a blocker. Separately, `session.mjs` resolves `ROOT` from its own location, so registering a session from the primary checkout wrote the record there and the task then worked elsewhere, stranding an untracked stub. |
| **Regression test** | `scripts/validate-framework.mjs` — behavioural simulations 37A–37G, 38 and 39, run against throwaway repositories with real worktrees attached |
| **Scenario** | An unexplained dirty file in the primary checkout yields `PRIMARY_WORKTREE_STATUS = DIRTY_UNEXPLAINED` and a blocker, while the task worktree is `CLEAN`. A path proven pre-existing by `--primary-baseline` yields `DIRTY_USER_OWNED` and does not block. An ACTIVE session's record is attributed to that session, never orphaned. A dirty sibling worktree is listed and left untouched. `repo-health.mjs` leaves branch, HEAD and working tree byte-identical either side of a run, including on a dirty tree. Registering a session for a branch this checkout does not have reports `PRIMARY_WORKTREE_ARTIFACT`. |
| **Proven to fail without the fix** | Mutation-tested seven ways: the `DIRTY_UNEXPLAINED` blocker deleted; `primaryWorktreeStatus()` pinned to `CLEAN`; the per-worktree porcelain lines collapsed back to a boolean; `UNKNOWN` ownership silently reclassed as `USER`; an ACTIVE session record misread as an orphan; sibling worktrees filtered out of the report; and `session.mjs`'s `strandedInPrimary` pinned to `false`. All seven are killed by at least one simulation. The seventh initially **survived**, because the check covering it grepped the source for an identifier rather than executing the behaviour — the same defect class as the bug — which is why simulation 39 drives `session.mjs` against a sandbox. |
| **Fixed** | 2026-08-19, branch `agent/repo-health-primary-worktree` |
| **Active** | yes |

### REG-066 — A tenant subject cannot satisfy a platform permission

| | |
|---|---|
| **Bug class** | `authorization-guard-fails-open` |
| **Module** | `services/api` — `platform-auth`, `super-admin`, `platform-communications` |
| **Bug record** | BUG-0071 |
| **Root cause** | `PlatformPermissionsGuard` opened with `if (!role) return true`, reading "no platform role" as "not a platform request". Every controller using it is a platform surface end to end, so that early exit meant unguarded, not harmless. `userHasPlatformPermission` then fell back to `user.permissionKeys`, which for a tenant subject are tenant keys — and six tenant key names collide exactly with platform permission names. A tenant user holding the ordinary `system-admin` tenant role reached every super-admin endpoint. The same line was inverted for unmapped routes: a genuine platform operator fell through to the throw and got 403 from `/operators`, `/feature-catalog` and `/lifecycle-options`. |
| **Regression test** | `services/api/src/modules/platform-auth/platform-permissions.spec.ts` — "refuses a tenant subject on a platform route", "refuses a tenant subject holding the colliding key %s", "admits a platform subject on the routes that used to 403 them" |
| **Scenario** | A subject with no `platform.id` is refused by the guard and by `userHasPlatformPermission`, whatever its `permissionKeys` contain — including the `platform.*` wildcard. A platform subject holding the route's permission still passes, and the four previously-unmapped routes now resolve a permission and admit a platform user. |
| **Proven to fail without the fix** | Before, live against a seeded local stack: a tenant `system-admin` received 200 from all 16 super-admin GET routes and 400 (not 403) from `PATCH /platform-settings` and `PATCH /platform-email`, while a platform SUPER_ADMIN received 403 from `/operators`, `/feature-catalog` and `/lifecycle-options`. After: the tenant subject receives 403 from every one, and the platform subject receives 200 from every one including the three that were broken. |
| **Fixed** | 2026-08-18, branch `agent/provisioning-ops-and-qa` |
| **Active** | yes |

### REG-067 — A mutating platform route is never satisfied by a read permission

| | |
|---|---|
| **Bug class** | `method-blind-permission-mapping` |
| **Module** | `services/api` — `platform-auth`, `super-admin` |
| **Bug record** | BUG-0072 |
| **Root cause** | `resolvePlatformPermission` matches path substrings, and it was extended domain by domain. The branches added through `actionFor` consider the HTTP method; the branches added as a bare `return '<domain>.read'` do not. Every method on `/super-admin/plans*` therefore resolved `plans.read`, which `READ_ONLY_AUDITOR` holds, so a role named for not writing could create, update and delete plans and plan prices. The `PlatformPermission` union also had no `plans.manage`, `invoices.manage`, `subscriptions.manage` or `payments.manage`, so there was no mutating permission to return. `actionFor` returned null for DELETE, leaving customer and onboarding deletes unmapped. |
| **Regression test** | `services/api/src/modules/platform-auth/platform-permissions.spec.ts` — "maps every route to a platform permission", "never satisfies a mutating route with a read permission", "refuses the read-only auditor on the plan catalog it could once rewrite" |
| **Scenario** | Each route is enumerated from the controller's own `PATH_METADATA` and `METHOD_METADATA` and resolved with its real verb. No route resolves null, and no route whose verb is not GET resolves a permission ending in `.read`. `READ_ONLY_AUDITOR` is refused `plans.manage` while `PLATFORM_ADMIN` still holds it. |
| **Proven to fail without the fix** | Before: the enumeration named four unmapped routes (`operators`, `lifecycle-options`, `feature-catalog`, `tenant-slug/availability`) and eight mutating routes resolving a `.read` permission, including `POST /plans`, `PATCH /plans/:planId`, `DELETE /plans/:planId/prices/:priceId` and `POST /billing/stripe-webhook-events/:id/retry`. After: both lists are empty; 30 passed. |
| **Fixed** | 2026-08-18, branch `agent/provisioning-ops-and-qa` |
| **Active** | yes |

### REG-068 — The admin surfaces carry no critical or serious accessibility violation

| | |
|---|---|
| **Bug class** | `unverified-convention` |
| **Module** | `apps/admin` |
| **Bug record** | BUG-0073, BUG-0074 |
| **Root cause** | AGENTS.md required labelled controls, keyboard-navigable tables and meaning that never rests on colour alone, and nothing checked any of it - the repository had no accessibility tooling, so every QA run recorded ACCESSIBILITY as unverified. Two defects followed. Small uppercase labels used `text-slate-400` on white (~2.8:1 against a 4.5:1 requirement) in the shared sidebar, the runtime view selector and the new provisioning queue. And the queue's `overflow-x-auto` container had no `tabIndex`, so its off-screen columns were reachable by pointer only - on the screen whose own hand-written keyboard test had passed on header scope and a caption. |
| **Regression test** | `e2e/tests/flow-e-accessibility-and-layout.spec.ts` - E3 audits the provisioning queue and the admin dashboard with axe and fails on any critical or serious violation; E4 independently asserts the page body does not scroll sideways, so the keyboard fix cannot be traded against the layout one. |
| **Scenario** | Sign in to Platform Admin, open each audited screen, run axe with the wcag2a/wcag2aa/wcag21a/wcag21aa rule sets, and filter to critical and serious impact. The list must be empty. Moderate and minor are reported rather than gated, deliberately - failing a first audit on its whole long tail produces a suite nobody can act on. |
| **Proven to fail without the fix** | Before: `SERIOUS color-contrast` on the sidebar labels and the queue's muted cells, `SERIOUS scrollable-region-focusable` on the queue container, and a further `SERIOUS color-contrast` on the dashboard's view selector - 2 of 5 signed-in scenarios failing. After: 5 passed, and the full browser suite 30 passed. |
| **Fixed** | 2026-08-19, branch `agent/provisioning-ops-and-qa` |
| **Active** | yes |

### REG-069 — Playwright installed system dependencies the runner already had

| | |
|---|---|
| **Bug class** | `unnecessary-external-dependency` |
| **Module** | `.github/workflows` — `browser-e2e`; `e2e`; `scripts/install-browser.mjs` |
| **Bug record** | BUG-0079 |
| **Root cause** | `playwright install --with-deps chromium` ran `apt-get update` and `apt-get install` on every run. On `ubuntu-latest` every library Chromium links against is already present — all 24 logged "already the newest version", `0 upgraded, 0 to remove` — and the only packages it newly installed were nine CJK/Cyrillic/Thai font packages that no assertion in `e2e/tests/` depends on, since the suite makes no screenshot comparison. So 97–99% of the step was apt work with no effect, its cost set entirely by Azure's Ubuntu mirror: 74s for 11.4 MB of package lists at 162 kB/s, then 229s for 21.1 MB at 93.8 kB/s, against 9.6s for the 301 MB browser download from `cdn.playwright.dev`. The tail reached 1555s and consumed the job's 30-minute cap. |
| **Regression test** | `scripts/install-browser.mjs` — the launch probe, which runs on every CI run rather than in a separate suite; `scripts/ci-metrics.mjs` carries the STEP_DURATION_REGRESSION trigger for the step growing again without anything failing. |
| **Scenario** | The install step downloads the browser, then launches it for real and closes it. A runner that already satisfies the browser does no apt work and reports `APT_DEPENDENCY_DURATION = 0s`. A runner missing a library fails the probe, runs `playwright install-deps` with a warning, and re-probes — so the outcome is a working browser either way and only the cost differs. `PLAYWRIGHT_COMMAND`, `APT_DEPENDENCY_DURATION`, `CHROMIUM_DOWNLOAD_DURATION`, `LAUNCH_PROBE_DURATION`, `TOTAL_BROWSER_INSTALL_DURATION`, `RUNNER_IMAGE` and `PLAYWRIGHT_VERSION` appear in the job summary. |
| **Proven to fail without the fix** | The probe is the only thing standing between a missing library and a browser journey failing for a reason that reads as a product defect — remove it and dropping `--with-deps` becomes an unverified assumption about the runner image. Removing the metrics restores the single opaque timer that made this defect take three attempts to diagnose: a job median cannot distinguish a slow download from a slow apt mirror, and 27s → 25m55s fired no job-level trigger at all. |
| **Fixed** | 2026-08-20, branch `agent/ci-e2e-remediation` |
| **Active** | yes |

### REG-070 — Database e2e suites asserted against tenants they did not create

| | |
|---|---|
| **Bug class** | `borrowed-fixture-dependency` |
| **Module** | `services/api/test` — `attendance-engine`, `attendance-integrations-http`, `gateway-runtime`, `legal-seed`, `platform-workflows`, `helpers/db-fixtures.ts` |
| **Bug record** | ITEM-0047 |
| **Root cause** | Three suites opened with `tenant.findMany({ where: { businessUnits: { some: {} } }, take: 2 })` and threw when it returned fewer than two. `seed:demo` creates exactly one tenant, so `beforeAll` threw on every CI run and **81 tests errored before a single assertion executed** — counted for weeks as 81 product failures. Two more suites had the same shape against different absent data: `legal-seed` asserted the output of `seed:legal`, and `platform-workflows` drove the invitation token `seed-horizon-onboarding` from `seed-platform-workflows.ts`; the database e2e job runs neither seed, so the legal table was empty and both public onboarding requests returned 404. Teardown compounded it — ids a failed `beforeAll` never assigned reached Prisma as `in: [undefined, undefined]`, which Prisma refuses, producing a second and louder failure on top of the first. |
| **Regression test** | `services/api/test/db-fixtures-contract.e2e-spec.ts`, against real PostgreSQL |
| **Scenario** | `createTenantPair()` returns two tenants with distinct ids and distinct customer accounts, each carrying an organization and a business unit whose `tenantId` matches. `cleanup()` removes tenants, customer accounts, organizations and business units — the cascade asserted, not assumed, because `BusinessUnit → Organization` is `Restrict`. `cleanup()` after partial construction resolves rather than throwing, and is safe to call twice. Two `DbFixtures` instances with the same label generate different names. |
| **Proven to fail without the fix** | Restore any suite's `take: 2` lookup and it fails in `beforeAll` against a freshly seeded database — the exact CI condition, reproduced locally at 7 suites / 148 failed. Remove the cascade assertions and a fixture that silently leaked organizations would pass. Remove the partial-construction case and the `undefined`-id teardown returns, since that is the state a failed setup leaves. |
| **Fixed** | 2026-08-20, branch `agent/ci-e2e-remediation` |
| **Active** | yes |

### REG-071 — The public-write rate-limit invariant cannot be satisfied by an import

| | |
|---|---|
| **Bug class** | `assertion-matches-mention` |
| **Module** | `services/api` — `common/guards`, `billing` |
| **Bug record** | BUG-0075 |
| **Root cause** | `hasControllerLevelGuard` tested `source.slice(0, controllerIndex).includes('PublicRateLimitGuard')` — every character before the class decorator, which spans the import block. A controller cannot apply a decorator it has not imported, so the import line alone satisfied the predicate, and every controller worth checking was classified as class-guarded. `PublicBillingController` imported the guard, applied it to one GET handler, and left `@Post('subscribe')` bare; the suite stayed green. This is the third recurrence of the BUG-0013 / BUG-0031 / BUG-0033 family and the second on this exact handler — the check ITEM-0013 built to stop it was structurally unable to see it. |
| **Regression test** | `services/api/src/common/guards/public-write-rate-limit.invariant.spec.ts` — "public-billing.controller.ts rate limits every public write" — and `services/api/test/public-rate-limit.e2e-spec.ts`, added 2026-08-22, which exercises the guard over real HTTP because the invariant reads sources and a declared-but-broken guard passes it completely |
| **Scenario** | Remove `@UseGuards(PublicRateLimitGuard)` from above `@Controller('public')` in `public-billing.controller.ts`, leaving the import in place. The invariant must fail and name the unguarded handler. |
| **Proven to fail without the fix** | Old predicate, unguarded controller: 13 passed — the defect was live and invisible. Corrected predicate, guard removed: 1 failed, 12 passed, diff naming `"createSubscriptionCheckout("`. Corrected predicate, guard restored: 13 passed. The corrected predicate swept all 106 controllers and found exactly one offender. |
| **Fixed** | 2026-08-19, branch `agent/self-service-onboarding-provisioning` |
| **Active** | yes |

### REG-072 — An unpaid public subscribe creates no tenant

| | |
|---|---|
| **Bug class** | `additive-migration-never-finished` |
| **Module** | `services/api` — `billing` |
| **Bug record** | BUG-0077 |
| **Root cause** | WP-05 introduced `openOrder` to replace a block that created a Lead, a CustomerAccount, a Tenant and an INCOMPLETE Subscription on every submission, and deferred deleting that block to WP-07. WP-07 shipped the post-payment automation and left the deletion; both paths then ran on every request, producing two CustomerAccounts per buyer, a Tenant that consumed a workspace slug before anyone paid, and `industry: 'Unknown'` written 200 lines from a function that explicitly refuses to fabricate it. No test asserted the absence of a tenant after an unpaid submission, so the package closed green. |
| **Regression test** | `services/api/test/payment-authorised-provisioning.e2e-spec.ts` — four cases: no tenant/subscription/lead, exactly one customer with no fabricated columns, order awaiting payment with no tenant attached, Stripe keyed to the order's own customer |
| **Scenario** | Call `createPublicSubscriptionCheckout` against real PostgreSQL with a Stripe double and never pay. Count `Tenant`, `Lead` and `Subscription` globally — not scoped to the buyer, because the defect created them under a *second* customer account and a scoped count would miss exactly the rows that matter. |
| **Proven to fail without the fix** | `git stash` of the source change, same database: 4 failed. `Expected: 0  Received: 1` tenants; two CustomerAccounts, one carrying `{"companySize": "Unknown", "industry": "Unknown"}`; `order.tenantId` non-null before payment; the order's customer holding `stripeCustomerId: null` because Stripe was keyed to the other account. Restored: 4 passed. |
| **Fixed** | 2026-08-19, branch `agent/self-service-onboarding-provisioning` |
| **Active** | yes |

### REG-073 — Every emitted domain event has a consumer

| | |
|---|---|
| **Bug class** | `declared-but-unwired-step` |
| **Module** | `services/api` — `outbox`, `super-admin` |
| **Bug record** | BUG-0078 |
| **Root cause** | `PROVISIONING_REQUESTED` was emitted by `openOnboarding` from the day WP-07 landed and nothing subscribed to it, so automatic provisioning never ran once. Nothing failed: the dispatcher treats an event with no registered consumer as a *settled delivery*, which is correct for a generic dispatcher and exactly why the gap is invisible from inside it. The outbox reported every event PROCESSED while the platform's headline feature was inert, and BUG-0077's pre-payment tenant meant a workspace existed anyway. |
| **Regression test** | `services/api/src/modules/outbox/emitted-events-have-consumers.invariant.spec.ts` — "leaves no emitted event unhandled" |
| **Scenario** | Empty the `handles` array on `ProvisioningRequestedHandler`. The invariant must fail and name the now-unhandled event. Subscriptions declared through a notification catalog rather than a literal array must still count as handled, or the check reports events as unhandled *because* they are handled. |
| **Proven to fail without the fix** | With `handles = []`: 1 failed, 5 passed, diff naming `"PROVISIONING_REQUESTED"`. Restored: 6 passed. The check's first run also found 18 unhandled events; 12 were consumed via `platform-lifecycle-notifications.catalog.ts` through a `.map()` the scan could not see, which is why catalog files are read as subscription registries. Of the remaining six, four are allowlisted with reasons and two became ITEM-0061. |
| **Fixed** | 2026-08-19, branch `agent/self-service-onboarding-provisioning` |
| **Active** | yes |

### REG-074 — Checkout cannot open until the owner email is verified

| | |
|---|---|
| **Bug class** | `gate-with-a-way-around-it` |
| **Module** | `services/api` — `billing` |
| **Bug record** | ITEM-0063 |
| **Root cause** | Not a defect being fixed; a rule being enforced. `paidAt` must imply `ownerEmailVerifiedAt`, because a card proves somebody can pay and proves nothing about whether they typed their own address — and the owner email is the one credential that cannot be corrected from inside a workspace nobody can sign into. The failure mode this guards is the obvious implementation: adding a verified route beside the existing one, leaving the unverified route as the one everybody keeps using. |
| **Regression test** | `services/api/test/payment-authorised-provisioning.e2e-spec.ts` — "refuses to open checkout until the owner email is verified", plus 7 more in the same block |
| **Scenario** | Submit a subscribe request and assert **no Stripe checkout session is created** — not merely that a warning is returned. Then read the six-digit code out of the mail double, verify it, resubmit, and assert the session now exists and the code hash is cleared. Separately: a wrong code spends one attempt of five, five wrong guesses burn the code so the *correct* one is refused, a resend inside 60s is throttled, and re-verifying an already-verified order succeeds rather than failing. |
| **Proven to fix** | Neutering the gate to `if (false && !verifiedOrder?.ownerEmailVerifiedAt)` fails 7 of the 12 cases in the suite. The load-bearing assertion is `stripe.created.sessions` being unchanged: a gate that returns a warning while still handing back a checkout URL is not a gate, and only counting provider calls catches that. |
| **Fixed** | 2026-08-19, branch `agent/self-service-onboarding-provisioning` |
| **Active** | yes |

### REG-075 — A flat price is never described as per-employee

| | |
|---|---|
| **Bug class** | `copy-contradicts-configuration` |
| **Module** | `apps/landing`, `services/api` — `legal` |
| **Bug record** | BUG-0080 |
| **Root cause** | Every seeded price is `BillingModel.FLAT`, while the Terms draft, the Subscription and Billing Terms draft, the features page, the plans page metadata, the plans hero and the cost estimator all told the customer that "pricing is per active employee". The arithmetic was never wrong — `estimateCost` and `calculateSeatPricing` both refuse to multiply a flat price, with comments saying so — but every word around the number claimed a model the configuration did not use. `billingUnitLabel` compounded it by returning null for a flat price, so the figure rendered with no unit at all beside copy insisting it was per person. |
| **Regression test** | `apps/landing/lib/plan-presentation.spec.ts` — "names only the period when the price is flat" and "names active employees when the price is per seat" |
| **Scenario** | Render a FLAT offer and assert the unit label is `per month` / `per year`, never mentioning employees. Render a PER_SEAT offer and assert it does. The two must not be able to collapse into one answer, because the product sells both: public plans are flat, and negotiated per-seat prices remain available per `PlanPrice.billingModel`. |
| **Proven to fix** | Before: `billingUnitLabel(FLAT)` returned `null`, and the pricing page rendered "$199" with no unit under a heading reading "You pay per active employee". After: `per month`, and every page says flat. The direction of the old error is worth recording — it overstated the price to a reader doing the multiplication themselves, so a 500-person company read $99,500/month and left. |
| **Fixed** | 2026-08-20, branch `agent/self-service-onboarding-provisioning` |
| **Active** | yes |

### REG-076 — A named invariant test that did not exist

| | |
|---|---|
| **Bug class** | `assertion-without-a-check` |
| **Module** | `apps/landing`, `apps/web`, `apps/admin` |
| **Bug record** | BUG-0081 |
| **Root cause** | `lib/forwarded-headers.ts` in all three apps carried the sentence "`forwarded-headers.invariant.test.ts` fails the build if a handler forgets — the guarantee is mechanical rather than a convention". No such file existed in the repository. The rule it described — every route handler that fetches the API directly must spread `forwardedClientHeaders(request)`, or the API attributes every visitor to the app's egress IP and `PublicRateLimitGuard` becomes global — was held by memory alone, and the comment told each reviewer not to check. |
| **Regression test** | `apps/landing/lib/forwarded-headers.invariant.spec.ts`, and the `apps/web` / `apps/admin` counterparts |
| **Scenario** | Walk each app's `app/api` tree, select every `route.ts` naming `getApiBaseUrl` and calling `fetch(`, assert a minimum count is found, then assert each spreads `forwardedClientHeaders(request)`. Deleting the spread from any one handler must fail that app's run and name the file. |
| **Proven to fix** | Removing `...forwardedClientHeaders(request)` from `apps/landing/app/api/leads/route.ts` takes the landing run from 10 passed to 1 failed / 9 passed. The handler was restored and `git diff` confirmed clean. |
| **Note** | The minimum-count assertion is the point, not padding. The convention was *intact* when this was written — all 24 handlers forwarded correctly — so a check that silently found nothing would have passed identically and stayed inert forever. This register already carries that shape once, in the checks that asserted a file merely *mentioned* a behaviour. |
| **Fixed** | 2026-08-20, branch `agent/self-service-onboarding-provisioning` |
| **Active** | yes |

### REG-077 — The onboarding wizard collected data it could not submit

| | |
|---|---|
| **Bug class** | `editable-form-that-cannot-submit` |
| **Module** | `apps/landing` |
| **Bug record** | BUG-0082 |
| **Root cause** | WP-11 replaced the single-page subscribe form with a five-step wizard. BUG-0066's guard was structural — a disabled `<fieldset>` and an id on the explanatory notice — so it did not survive a rewrite that kept the fields and replaced everything around them. Underneath: "can this be bought" was answered by three separate inline conditions in one component, one per notice and one for submit, and none for `Continue`. The rule nobody wrote down is the one that broke. |
| **Regression test** | `apps/landing/lib/plans.spec.ts` — "names a reason for a price that exists but cannot be charged" and "keeps the two reasons distinguishable"; `e2e/tests/flow-c-landing-public-surface.spec.ts` — "subscribe never offers an editable form it cannot submit" |
| **Scenario** | With a price that resolves but is not checkout-ready, and again with no price at all, assert a reason is produced, that the two reasons stay distinguishable, and that the answer agrees with `isCheckoutReady` in both directions. In the browser, assert `Continue` is disabled — not only submit. |
| **Proven to fix** | Making `checkoutBlockedReason` return null for a null price fails two unit tests. The browser assertion is the one that matters most: the old version keyed off "no submit button on the page", which in a wizard means "the visitor is on step one", so it could not see this defect at all — submit is not rendered until the typing is already done. |
| **Note** | A repeat, which is why it is HIGH rather than MEDIUM. The same defect was found, recorded, fixed and regression-tested as BUG-0066, then reintroduced by the next change to the same screen. The lesson is that a structural guard — a wrapper element, an id — does not survive a rewrite. A named function does. |
| **Fixed** | 2026-08-20, branch `agent/self-service-onboarding-provisioning` |
| **Active** | yes |

### REG-078 — The Database Agent's verdict cannot report PASS over a failing field

| | |
|---|---|
| **Bug class** | `stale-generated-artifact` |
| **Module** | `scripts`, `.agent` |
| **Bug record** | BUG-0083 |
| **Root cause** | `db-preflight.mjs` computed `PASS` as the default for every status not explicitly enumerated as blocking. `PENDING_MIGRATIONS` and `DATABASE_MISMATCH` were not enumerated, and neither was `UNKNOWN` — so "the database is 213 migrations behind" and "nobody could look" both arrived at the passing branch. The checks themselves were correct throughout; only the mapping from status to verdict was wrong, which is why the tool printed the two failing fields and `PASS` in the same output. |
| **Regression test** | `scripts/db-preflight.test.mjs` (`npm run test:db-preflight`) — nine cases over the exported verdict function |
| **Scenario** | Four agreeing links are the only route to `PASS`. `PENDING_MIGRATIONS`, `DATABASE_MISMATCH`, `UNREACHABLE`, `MIGRATION_DRIFT` and `CLIENT_MISMATCH` each produce `BLOCKED`. Any `UNKNOWN` produces `INCOMPLETE`, never `PASS`, and `INCOMPLETE` stays distinct from `BLOCKED` because the next action differs. A known failure outranks an unresolved one, and the unresolved fields are still reported rather than discarded. |
| **Proven to fix** | Removing `PENDING_MIGRATIONS` and `DATABASE_MISMATCH` from the blocking list fails three of the nine tests. End to end against a throwaway database with 213 unapplied migrations: the old script reports `PASS` and exits `0`, the new one reports `BLOCKED` and exits `1`. |
| **Note** | The third arrival of the class behind BUG-0060 and BUG-0068. Both earlier fixes guarded the *developer* — `check-prisma-client-fresh.mjs` on `prestart:dev` — so the human kept discovering what the task should have caught. `DATABASE_COHERENCE_STATUS` and `npm run db:postflight` make it an agent-facing gate: the invariant is now checked after the work that breaks it, against the primary checkout rather than the agent's own worktree. |
| **Fixed** | 2026-08-20, branch `agent/db-coherence-postflight` |
| **Active** | yes |

### REG-079 — A deploy reset the platform super admin's password

| | |
|---|---|
| **Bug class** | `bootstrap-script-wired-into-a-recurring-step` |
| **Module** | `services/api/prisma/seed-admin.ts`, `render.yaml` |
| **Bug record** | BUG-0085 |
| **Root cause** | `seed:admin` was written as a one-time bootstrap and then wired into `npm run release`, which `render.yaml` sets as `preDeployCommand` — so it ran on every deploy. Its upsert wrote `passwordHash` in the `update` branch, so every deploy reset the super admin's credential to the dashboard value. The variable it required was never declared in `render.yaml`, so the only alternative was a first deploy that aborted in `preDeployCommand`, before `seed:legal` and `legal:publish`. Two wrong configurations and no third one. |
| **Regression test** | `services/api/src/common/utils/admin-seed.util.spec.ts` |
| **Scenario** | A redeploy with a different `PLATFORM_SUPER_ADMIN_PASSWORD` must leave the stored hash untouched; a redeploy with no variables at all must succeed when an active super admin exists and fail loudly when none does; only `PLATFORM_SUPER_ADMIN_PASSWORD_RESET=true` may change an existing admin's password, role or status. |
| **Proven to fix** | The reset case is asserted **as a pair** with the non-reset case, so a decision that ignored the flag and reset unconditionally — the original behaviour — fails the test. End to end against a real database: before the fix, two `seed:admin` runs with different passwords produced two different bcrypt hashes; after it, the second run reports `SKIP` and the hash is unchanged, while `_PASSWORD_RESET=true` changes it. |
| **Note** | CI never caught this because `.github/workflows/ci.yml` sets both variables against a fresh database, exercising only the create path. The defect lived entirely in the paths CI could not reach. It was found by running the actual `preDeployCommand` against a database built from all 216 migrations — something no test does. |
| **Fixed** | 2026-08-20, branch `agent/go-live-readiness` |
| **Active** | yes |

### REG-080 — Two billing models on one plan, and the public gets the right one

| | |
|---|---|
| **Bug class** | `select-then-check` |
| **Module** | `services/api/src/modules/billing`, `apps/landing/lib` |
| **Bug record** | BUG-0080 (superseded by EXECPLAN-0002) |
| **Root cause** | A plan now carries a PER_SEAT price for the public and a SALES_ASSISTED FLAT price for operators, active at once. `resolveCommercialOffer` filtered candidates by plan, market, currency and interval — not by sales model — then let `selectEffectivePrice` pick the most recently effective one, and only then refused if that one was sales-assisted. Both rows are seeded in the same run, milliseconds apart, so which model a visitor was offered came down to insertion order; when the flat row won, the plan vanished from public sale with `SALES_ASSISTED_ONLY` and nothing in the data explained why. Separately, `estimateCost` on the landing page ignored `minimumSeats` while the server billed `max(quantity, minimumSeats)`, so a six-person company would have been quoted six seats and charged for ten. |
| **Regression test** | `services/api/src/modules/billing/commercial-offer.resolver.spec.ts` ("two billing models on one plan"), `apps/landing/lib/plan-presentation.spec.ts`, `services/api/src/modules/super-admin/pricing.catalog.spec.ts` |
| **Scenario** | With both models present: a SELF_SERVICE resolution returns the per-seat price whichever row was written first; an OPERATOR can request either model explicitly; a plan with only a flat price reports `SALES_ASSISTED_ONLY` rather than "no published price"; a CUSTOM_ONLY plan refuses self-service even with a permissive price row; and the landing estimate bills the same seat count the server does. |
| **Proven to fail without the fix** | Removing the channel narrowing — restoring select-then-check — fails 4 tests, including both orderings of the determinism case. The ordering case is asserted over BOTH orderings deliberately: a single-ordering test would have passed against the defect half the time, which is worse than not having it. |
| **Note** | The arithmetic guard is separate and deliberately not a restatement of the price list: `pricing.catalog.spec.ts` asserts that annual is monthly x 10 and that a minimum charge is `minimumSeats x unitAmount`, then checks those against the minimum-charge table the owner published independently. A test that retyped the seat rates would prove only that somebody copied them twice. |
| **Fixed** | 2026-08-20, branch `agent/go-live-readiness` |
| **Active** | yes |

### REG-173 — An npm override that npm silently ignores

| | |
|---|---|
| **Bug class** | `declared-but-unwired-step` |
| **Module** | `package.json`, `package-lock.json`, `apps/admin` |
| **Bug record** | BUG-0163 |
| **Root cause** | `apps/admin` pinned the thirteen `@tiptap` packages at exactly `3.29.2`, while tiptap declares its own transitive extensions with carets — `@tiptap/react` needs `extension-floating-menu@^3.29.2`, and `starter-kit` nests caret-ranged copies of a dozen more. On a fresh resolve those float to the newest 3.x and demand a matching `@tiptap/core`, which an exact pin cannot satisfy, so `npm install` from no lockfile failed with `ERESOLVE`. The committed lockfile predated the conflict, so `npm ci` succeeded and nobody noticed. The consequence was that npm reused the existing tree and **ignored every `overrides` entry in silence** — `npm pkg get overrides` returned the key, `npm install` reported "up to date", and the resolved version never moved. |
| **Regression test** | `scripts/check-overrides-applied.mjs` |
| **Scenario** | For every `overrides` entry in the root manifest, every resolved instance of that package in `package-lock.json` must satisfy the demanded range. An override naming a package absent from the graph fails too, since it is either a typo or a stale entry. |
| **Proven to fail without the fix** | Setting `overrides["node-gyp"]` to `^99.0.0` — a version that cannot resolve — makes the check report `IGNORED  node-gyp  resolved 11.5.0, override demands ^99.0.0` and exit 1. Restoring it returns exit 0. Both directions were run. |
| **Note** | The obvious check does **not** work and was tried first: npm 11 writes no `overrides` key at `packages[""]` in the lockfile even when the overrides are applied and effective, so its absence proves nothing. The outcome — resolved versions — is the only observable that distinguishes an applied override from an ignored one. Range matching is limited to the `^`, `~` and exact forms this repository uses; anything else reports `UNCHECKED` rather than being guessed at. |
| **Why it mattered** | The ignored override was the fix for the repository's only **critical** advisory: `tar` reachable through the desktop agent. A security fix that silently does not happen is worse than one that fails loudly. |
| **Fixed** | Not yet — BUG-0163 is open pending an owner decision. The guard was added while investigating it and is active on its own: it fails the moment a declared override stops being applied, whatever the cause. |
| **Active** | yes |

### REG-174 — A form field the schema says is writable and the API refuses

| | |
|---|---|
| **Bug class** | `assertion-without-a-check` |
| **Module** | `apps/admin/lib/runtime`, `services/api/src/modules/platform-runtime`, `services/api/src/modules/super-admin` |
| **Bug record** | BUG-0220 |
| **Root cause** | The platform runtime completes a record form from the generated Prisma manifest, which reports every plain writable column as `editable`. The API validates the resulting PATCH against a DTO with `forbidNonWhitelisted: true`, which rejects on the presence of an unknown key. For `plans` the two disagreed on eight columns — `isPublic`, `publicationStatus`, `salesModel`, `publishedAt`, `publishedById`, `archivedAt`, `legacyPricingMigratedAt`, `tenantId` — so every save from the standard plan screen returned 400. Nothing surfaced it: `POST /platform-runtime/plans/validate` returned `{ success: true }` because no DTO was mapped for plans, so the form's own validation step passed and the request failed at the write. |
| **Regression test** | `apps/admin/lib/runtime/plan-record-form.spec.ts` |
| **Scenario** | Parse `update-plan.dto.ts`, collect its declared properties, and assert that every plan form field left writable is one of them; assert separately that the publication columns are present, read-only, and carry an explanation. |
| **Proven to fail without the fix** | Restoring `isPublic` to a writable field fails 2 of 6 assertions — the contract check and the read-only check. The spec also asserts it actually read the DTO (`export class UpdatePlanDto`, and two known properties), so it cannot pass against an empty parse. |
| **Note** | The assertion is written against the DTO source rather than a list repeated in the spec. A copied list would agree with itself forever; this one fails when either side moves, which is the only useful direction. |
| **Fixed** | 2026-08-21, branch `agent/admin-record-status-header` |
| **Active** | yes |

### REG-175 — A record command bar the API cannot serve, and one it can

| | |
|---|---|
| **Bug class** | `ui-permission-backend-mismatch` |
| **Module** | `apps/admin/lib/runtime`, `services/api/src/modules/platform-runtime` |
| **Bug record** | BUG-0220 (found in the same pass) |
| **Root cause** | Every module's command bar was written by hand, so what a record page offered depended on which defaults that module happened to spell out. Seven modules' record pages carried a single Back button — no Refresh, no way to reach a sibling record — while `contract-templates` offered a Save the runtime API has no `update` branch for. No module offered Refresh at record scope at all, because `STANDARD_RECORD_ACTIONS` never contained one. |
| **Regression test** | `apps/admin/lib/runtime/platform-module-capabilities.spec.ts` |
| **Scenario** | Re-derive the `create`, `update` and `remove` module sets from the `switch (key)` statements in `platform-runtime.service.ts` and require the registry's `capabilities` map to equal them; require Back and Refresh on every module's record scope; require the standard commands to appear in one fixed order everywhere; require that no module without `update` offers Edit and none without `delete` offers Delete. |
| **Proven to fail without the fix** | Deleting the `case 'plans':` branch from `PlatformRuntimeService.update` fails the update-set assertion. The spec asserts first that it found the service source and all three switch statements, so a regex that matched nothing would fail loudly rather than agree with an empty set. |
| **Note** | Deliberately textual. Observing the same mapping through the Nest container needs fifteen injected services mocked, which tests the mocks. The trade is stated in the spec's own comment so the next reader does not "improve" it into something that proves less. |
| **Fixed** | 2026-08-21, branch `agent/admin-record-status-header` |
| **Active** | yes |

### REG-176 — A form field that renders on no tab

| | |
|---|---|
| **Bug class** | `assertion-without-a-check` |
| **Module** | `apps/admin/lib/runtime`, `apps/admin/app/_components/runtime` |
| **Bug record** | BUG-0221, BUG-0222 |
| **Root cause** | `completeFormsFromSchema` pinned its generated section to the tab key `details`, which exists only in the default tab set — so on any module declaring its own tabs the fields were added, satisfied the registry's schema-coverage rule, and rendered nowhere (`tenants.environmentGroupId`, `customer-onboarding.agreedSeats`). The mirror image applied to related records: the plans module declared two relationship panels with no `tab`, and the record page draws a relationship only when its tab is active, so the Subscriptions and Customers panels never appeared. The coverage rule asked whether a field was *present* on a form, never whether the form could show it. |
| **Regression test** | `apps/admin/lib/runtime/plan-record-form.spec.ts`, backed by the unreachableFormPlacements load-time invariant in `apps/admin/lib/runtime/platform-module-registry.ts` — it throws at import, so every admin spec and the app boot fail together |
| **Scenario** | For every record form that declares tabs: no section may name a tab the form does not declare, no field may sit in a section that is itself unreachable, and every related-record panel must name a declared tab. |
| **Proven to fail without the fix** | Removing the `entitlements` tab from `planForms()` while leaving its panel in place makes the registry throw at import, naming the section. Reverting `additional-details` to the hardcoded `details` tab reproduces the two original orphans and fails the same way. |
| **Note** | This is the second time in this repository a validation has passed by asserting presence rather than reachability. The fix is not the placement change — that is a one-liner — it is that the load-time check now refuses the shape, so the schema-coverage rule can no longer be satisfied vacuously. |
| **Fixed** | 2026-08-21, branch `agent/admin-record-status-header` |
| **Active** | yes |

### REG-177 — A customer record that does not say what the customer bought

| | |
|---|---|
| **Bug class** | `divergent-duplicate-guard` |
| **Module** | `services/api/src/modules/billing`, `services/api/src/modules/super-admin`, `apps/admin` |
| **Bug record** | BUG-0280 |
| **Root cause** | Two paths create a `CustomerAccount`. `PlatformLifecycleService.convertLeadToCustomer` writes twenty-two columns; `SubscriptionOrderService.resolveCustomer` wrote eleven, and the eleven excluded every commercial column the Customers module reports on — `selectedPlanId`, `preferredBillingCycle`, `originChannel`. `resolveCustomer` had been written to answer identity, and the commercial selection was never passed into it even though `openOrder` held `planPrice` two lines away. Grepping for `selectedPlanId` in `modules/billing` looks like coverage and is not: the single hit is on `CustomerOnboarding`, a different row, written after payment. |
| **Regression test** | `services/api/src/modules/billing/services/checkout-customer-record.spec.ts` |
| **Scenario** | A new self-service customer carries plan, billing cycle and origin channel alongside the identity and organization the wizard collected; a returning customer's empty commercial columns are filled; a returning customer's **populated** ones are never overwritten by a later, possibly abandoned, order. |
| **Proven to fail without the fix** | Removing `selectedPlanId` from the create payload fails 1 of 4. The no-overwrite case is asserted separately from the gap-fill case deliberately — a single test that only checked "the columns end up set" would pass against an implementation that rewrites a paying customer's plan from an abandoned checkout. |
| **Note** | The private `resolveCustomer` is reached through a cast rather than made public. Widening a method's visibility to test it changes the class to suit the test; driving the whole of `openOrder` instead would need tax, promotion and slug collaborators to assert one `create` payload. |
| **Fixed** | 2026-08-21, branch `agent/checkout-account-and-payment-confirmation` |
| **Active** | yes |

### REG-178 — A generated manifest that agreed with everything except the schema

| | |
|---|---|
| **Bug class** | `stale-generated-artifact` |
| **Module** | `packages/config`, `apps/admin/lib/runtime`, `scripts` |
| **Bug record** | BUG-0282 |
| **Root cause** | `platform-runtime-schema.generated.json` is derived from `schema.prisma` and decides which columns Platform Admin can render. It had fallen behind, and the check that looks like it would catch that — `test:runtime-schema` — validates the **registry against the manifest**, so a stale manifest and a registry built from it agree and the job passes. The registry's own `schemaCoverageModules` rule iterates the manifest too, so a column missing from the manifest is missing from the coverage check as well. Five real scalar columns (`CustomerAccount.originChannel`, `Partner.partnershipModel`, `Tenant.readinessStatus`, `Tenant.dataRegion`, `Subscription.scheduledSeats`) existed in the database and could not be displayed, filtered or edited anywhere. |
| **Regression test** | `scripts/generate-platform-runtime-schema.mjs` (`npm run check:runtime-schema`), wired into `.github/workflows/ci.yml` ahead of the contract test |
| **Scenario** | Regenerate the manifest from `schema.prisma` in memory and compare it to the committed file, module by module and field by field; fail naming what changed. |
| **Proven to fail without the fix** | Restoring the previous manifest reports `customers: missing field originChannel`, `partners: missing field partnershipModel` and ten more, and exits 1. Restoring the regenerated one exits 0. Both directions were run. |
| **Note** | `--check` lives inside the generator rather than in a second script, so there is exactly one implementation of the derivation. A separate comparator would be a second copy able to drift on its own — which is the defect this guards against, reintroduced as the guard. Comparison is over parsed JSON, so key order and a trailing newline are never reported as drift. |
| **Why it mattered** | This is the second entry in this register whose root cause is an assertion that proves presence rather than reachability — see REG-176. Both passed for the same reason: the thing defining "everything" was the thing that was wrong. |
| **Fixed** | 2026-08-21, branch `agent/checkout-account-and-payment-confirmation` |
| **Active** | yes |

### REG-179 — A workspace link that resolves, from one rule instead of two

| | |
|---|---|
| **Bug class** | `divergent-duplicate-guard` |
| **Module** | `packages/config`, `apps/admin/lib`, `services/api/src/modules/tenant-domains` |
| **Bug record** | BUG-0312, BUG-0313 |
| **Root cause** | `packages/config/platform-domains.js` says in its own comment that `buildWorkspaceUrl` is the only place the workspace-URL rule may live, and `apps/admin/lib/tenant-url.ts` was a second copy of it. They had diverged on the variable they key on — `TENANT_BASE_DOMAIN` versus `NEXT_PUBLIC_TENANT_ROOT_DOMAIN`, the same concept under a name the other side does not read — so with this repository's own configuration admin produced `localhost:3001/login?tenant=<slug>` while the API produced a subdomain link for the same workspace. Separately the shared rule emitted no port: `<slug>.localhost` resolves, so configuring a local tenant base domain takes the hostname branch and produced port 80, where nothing listens. Every generated workspace link was dead in development and it presented as DNS. Underneath both, no `TENANT_BASE_DOMAIN` was configured at all, so `createSystemDomain` threw and provisioning completed without issuing a hostname, silently. |
| **Regression test** | `packages/config/platform-domains.test.js`, `apps/admin/lib/tenant-url.spec.ts` |
| **Scenario** | A development workspace URL carries the port the web app listens on; a production **and** a staging URL never have a port grafted on; a web origin with no explicit port yields none; admin and the API produce the same URL for the same workspace; an unconfigured tenant base domain still yields a reachable slug-parameter link rather than an error. |
| **Proven to fail without the fix** | Reverting the port branch fails exactly one test, and the admin spec fails two. The no-port rule is asserted over both non-development stages deliberately — a rule that only holds for one of the two values it excludes is one that will be got wrong later. |
| **Note** | The boot-time warning added for BUG-0312 is a log line, not a test. That is stated on the record rather than counted as coverage: nothing asserts it, and pretending otherwise is how a check that does not exist gets believed in. |
| **Fixed** | 2026-08-21, branch `agent/admin-landing-ux-program` |
| **Active** | yes |

### REG-180 — An indicator that could not be wrong, and a preference that did nothing

| | |
|---|---|
| **Bug class** | `assertion-without-a-check` |
| **Module** | `apps/admin`, `services/api/src/modules/platform-events`, `services/api/src/modules/platform-users` |
| **Bug record** | BUG-0314, BUG-0315 |
| **Root cause** | The notifications page was a placeholder showing the operator their own email address, under a topbar bell carrying a hardcoded red dot — markup with no state behind it, permanently lit. An indicator that is always on carries no information and actively teaches the person looking at it that indicators in this console can be ignored, so the day a provisioning failure needs attention the channel for saying so has already been discredited. Alongside it, workspace preferences were written to `localStorage` and read by nothing: choosing Compact changed a JSON blob and no pixel. |
| **Regression test** | `services/api/src/modules/platform-events/platform-notifications.spec.ts` |
| **Scenario** | A failed provisioning run, billing operation or webhook becomes a critical notification carrying what to do; routine audit traffic — sign-ins, saved views, exports — becomes nothing; a successful webhook is silent; unread is derived from the reader's last-read timestamp, with "never opened" meaning everything is unread; a subscription order links to the customer that owns it rather than to a record page that does not exist. |
| **Proven to fail without the fix** | The exclusion assertions fail against any rule set that notifies on success or on unmatched codes, which is what a naive "show recent events" feed would do. |
| **Note** | Most of this spec asserts what is **absent**. That is deliberate and is the harder half: a feed that shows everything passes any test written about what it includes, and fails the only thing the feature is for. |
| **Fixed** | 2026-08-21, branch `agent/admin-landing-ux-program` |
| **Active** | yes |

### REG-181 — One string type, fifteen kinds of field

| | |
|---|---|
| **Bug class** | `stale-generated-artifact` |
| **Module** | `scripts`, `packages/config`, `apps/admin/lib/runtime`, `apps/landing` |
| **Bug record** | BUG-0316, BUG-0317 |
| **Root cause** | The runtime manifest derived a field's control from its Prisma type alone. Prisma has one string type, so every email, phone number and URL in the schema became a plain text box — no mobile keyboard, no browser validation, a Stripe invoice URL rendered as an uneditable-looking string. Country was worse: free text on the subscribe wizard and `text` on four admin modules, while the API held a 250-row ISO `Country` table **and** `apps/admin` and `apps/landing` each carried a separate hardcoded list. Four answers to "which countries exist", and the one users typed into was none of them. |
| **Regression test** | `scripts/generate-platform-runtime-schema.mjs` (`npm run check:runtime-schema`), wired into the CI gate |
| **Scenario** | Regenerating the manifest from `schema.prisma` reproduces the committed file exactly, including the inferred control for every email, phone, URL and money column. A column whose control changes without the manifest being regenerated fails CI naming the module and the field. |
| **Proven to fail without the fix** | Reverting the inference reports 39 changed fields across six modules and exits 1. |
| **Note** | The inference is deliberately narrow — anchored suffixes over the whole column name, not substrings. `emailStatus` is a status and `taxRatePercent` is a rate, and a looser rule catches both. The country lookup is served from one public, rate-limited projection precisely so a fifth copy of the list has nowhere to appear. |
| **Fixed** | 2026-08-21, branch `agent/admin-landing-ux-program` |
| **Active** | yes |

### REG-182 — A control that stays a control, and a label that fits

| | |
|---|---|
| **Bug class** | `silent-degradation` |
| **Module** | `apps/landing` |
| **Bug record** | BUG-0350, BUG-0351 |
| **Root cause** | Two regressions in the fix for the previous two defects on the same form. The country lookup fell back to a **free-text input** whenever `/public/geography/countries` could not be read — an API process that had not restarted since the endpoint shipped answers 404 — so a lookup outage and an unshipped change looked identical, and the field was reported as "still not a lookup" after it had been changed into one. Separately, the new progress rail put five label-beside-marker units in one row and reused `STEP_TITLES` for the labels, so four of the five ellipsized: "Your org…", "Your wo…", "Worksp…", "Agreem…". `truncate` is what made both quiet — overflowing text gets noticed in review, ellipsized text looks deliberate. |
| **Regression test** | `apps/landing/lib/use-country-options.spec.ts`, `apps/landing/lib/onboarding-wizard.spec.ts` |
| **Scenario** | The country list offered to a buyer is non-empty with no network call completed, carries an ISO code and a name for every entry, excludes `OTHER` — which is a valid answer to "where did you hear about us" and a corrupt value for a country column — and is uniquely keyed. Every wizard step has a rail label, no label exceeds what one segment of a five-across rail holds, and no two labels are the same word. |
| **Proven to fail without the fix** | Seeding `useCountryOptions` from `[]` fails the non-empty assertion; pointing `STEP_LABELS` back at `STEP_TITLES` fails the length assertion on three of the five steps. |
| **Note** | The length assertion is a proxy and is stated as one: nothing here renders the rail. It pins the property that actually broke — a label too long for its segment — rather than pretending to have measured pixels. Visual verification was not performed. |
| **Fixed** | 2026-08-21, branch `agent/ux-round-two` |
| **Active** | yes |

### REG-183 — A page number that outlived its list

| | |
|---|---|
| **Bug class** | `unbounded-render` |
| **Module** | `apps/admin` |
| **Bug record** | BUG-0352 |
| **Root cause** | The tenant Timeline panel rendered every entry the endpoint returned — 154 on a tenant a few weeks old, and growing — with no total and no pager, so the panels below it sat under an arbitrarily long list. The paging added for it then had a second failure available to it: filtering to a category with two entries while sitting on page four renders an empty panel above rows that plainly exist, and correcting the page from an effect still shows that state for one render. |
| **Regression test** | `apps/admin/lib/list-paging.spec.ts` |
| **Scenario** | A 154-entry list at 25 a page reports seven pages, stops the last page at the end of the list, and covers every row exactly once across all its pages. A page number beyond the end clamps into range rather than rendering nothing; an empty list stays on a valid page; a nonsense page request (`0`, negative, `NaN`) resolves to the first page; a page size of zero does not produce an infinite page count. |
| **Proven to fail without the fix** | Replacing the clamp with the raw requested page fails the out-of-range case with `start` past the end of the list. |
| **Note** | The window is computed rather than stored, so it cannot be stale by construction. That is the whole reason the arithmetic is worth a file of its own — the bug is not in the slice, it is in the state that outlives what it indexes. |
| **Fixed** | 2026-08-21, branch `agent/ux-round-two` |
| **Active** | yes |

### REG-184 — The third copy of one hostname rule

| | |
|---|---|
| **Bug class** | `divergent-duplicate-guard` |
| **Module** | `services/api/src/modules/tenants`, `packages/config` |
| **Bug record** | BUG-0353 |
| **Root cause** | `PublicTenantsService.getTenantSlugFromHost` parsed the host itself against `WEB_APP_PROD_ROOT_DOMAIN` — a third name for the concept `packages/config` calls `TENANT_BASE_DOMAIN` and `apps/admin` briefly called `NEXT_PUBLIC_TENANT_ROOT_DOMAIN` — and re-implemented suffix matching, nested-label rejection and a common-login-host exception that the shared rule already performs. With `TENANT_BASE_DOMAIN` configured and `WEB_APP_PROD_ROOT_DOMAIN` unset, the web app routed `xoul-ltd.localhost` to a workspace and the API resolved no slug from the same hostname, so login answered `TENANT_NOT_FOUND` for a tenant that exists and is ACTIVE. |
| **Regression test** | `services/api/src/modules/tenants/public-tenant-host.spec.ts` |
| **Scenario** | A workspace subdomain resolves under a locally configured base domain, with and without a port, and against a deployed base domain. `admin.`, `api.`, `app.` and the bare domain resolve to nothing. A nested label resolves to neither its leftmost nor its rightmost part. A hostname that merely ends with the base domain as a substring resolves to nothing. With no base domain configured, nothing resolves. |
| **Proven to fail without the fix** | Restoring the `WEB_APP_PROD_ROOT_DOMAIN` lookup fails six of the seven assertions, since no test configures that variable — which is the defect stated as a test result. |
| **Note** | REG-179 removed the duplicate that *built* dead workspace links, verified the link, and did not ask what else parsed the same hostname. This defect survived a fix aimed directly at it. The lesson is on the record rather than in this row: when a duplicated rule is consolidated, search for every reader of the concept, not only the writer that was reported. |
| **Fixed** | 2026-08-21, branch `agent/ux-round-two` |
| **Active** | yes |

### REG-185 — A formatting rule that nothing applied

| | |
|---|---|
| **Bug class** | `assertion-without-a-check` |
| **Module** | `services/api/src/modules/contracts` |
| **Bug record** | BUG-0418 |
| **Root cause** | `formattingRule` was declared on nineteen contract placeholders — `'currency'`, `'locale-date'`, `'0.##%'` — and read by nothing. `renderContractPlaceholders` escaped every scalar verbatim, so an **executed** agreement printed "Uptime target 99.5." where it meant 99.5%, printed an ISO timestamp where it meant a date, and printed a bare number for a price. The registry declared the intent per placeholder, so a reviewer reading it saw a formatting system; nothing consumed it and nothing failed when it did not. Folded in: the seeded service order wrote `{{customer.address}}, {{customer.country}}` while `customer.address` already ends in the country, printing "Dammam, Saudi Arabia, Saudi Arabia" on every real document. |
| **Regression test** | `services/api/src/modules/contracts/placeholder-formatting.spec.ts` |
| **Scenario** | A percentage carries its sign and drops trailing zeros; a date renders as "1 October 2026" and never numerically; money carries the agreement's currency code, and still renders without one; a boolean is Yes/No; a count is thousand-separated; a collection renders as a list or a table rather than as JSON; a value that cannot be interpreted is returned unchanged. |
| **Proven to fail without the fix** | Removing the `formatPlaceholderValue` call fails eight of the thirteen assertions, including the two — percentage and locale date — whose rules the registry had declared all along. |
| **Note** | Every formatter is best-effort on purpose. A contract that prints the raw string is recoverable; one that prints "Invalid Date" or "NaN%" has replaced the customer's data with a symptom of our bug, and nobody can tell what it was meant to say. That is asserted, not just intended. |
| **Fixed** | 2026-08-22, branch `agent/document-render-and-theme` |
| **Active** | yes |

### REG-186 — A preview that edited what it was previewing

| | |
|---|---|
| **Bug class** | `destructive-preview` |
| **Module** | `apps/admin` |
| **Bug record** | BUG-0419 |
| **Root cause** | "Preview sample data" was implemented as a mode of the editing document rather than as a separate rendering of it: it substituted example values into the HTML, pushed the result into the editor as its content, and kept the real template in a second state variable to restore on exit. Saving mid-preview therefore wrote resolved sample values into the stored template. The same design produced the reported "instability" — the preview rendered from `editor.getHTML()` read *during render*, while the effect that swapped the content ran after it, so the first paint of every toggle showed the previous document. |
| **Regression test** | `apps/admin/lib/documents/template-preview.spec.ts` |
| **Scenario** | The substituted HTML is never passed as the editor's `value`; the preview travels as its own prop; no copy of the template is kept to restore; the read-only article renders from the prop rather than from the editor; substitution uses the API's `exampleHtml` — produced by the document renderer — rather than the raw example string. |
| **Proven to fail without the fix** | Restoring `value={previewHtml}` fails the first assertion, and reinstating `editingHtmlBeforePreview` fails the third. |
| **Note** | These are structural assertions over source, because `apps/admin` jest has no jsdom and nothing in that app has ever been rendered in a test ([[ITEM-0001]]). Weaker than driving the toggle, and stated as such: they pin the two specific shapes that caused the faults, each one edit from returning. |
| **Fixed** | 2026-08-22, branch `agent/document-render-and-theme` |
| **Active** | yes |

### REG-187 — A theme that was a setting

| | |
|---|---|
| **Bug class** | `assertion-without-a-check` |
| **Module** | `apps/admin` |
| **Bug record** | BUG-0420 |
| **Root cause** | The dark theme was two rules setting `color-scheme: dark`. That repaints what the browser draws — scrollbars, date pickers, a select's dropdown — and nothing the console draws, because every surface is a hardcoded light utility (348 `bg-white`, 450 `border-slate-200`, 338 `text-slate-500`). Choosing Dark gave dark widgets on a white application, with inputs rendering light text on their own light backgrounds. `SYSTEM` also resolved once at load, so a machine that switched to dark at sunset left the console light until reload. |
| **Regression test** | `apps/admin/lib/console-theme.spec.ts` |
| **Scenario** | The three-value preference resolves to a two-value scheme, with LIGHT and DARK pinning regardless of the machine and SYSTEM following it. The stylesheet keys on the resolved attribute, and repaints surfaces, borders and text — not only `color-scheme`. The text scale is *inverted* rather than shifted, so `text-slate-950` becomes the brightest text rather than another dark one. The contract document sheet stays white. |
| **Proven to fail without the fix** | Reverting `globals.css` fails four of the six: no rule keys on `data-admin-scheme`, none of the five sampled utilities is remapped, the heading colour is absent, and the sheet exception does not exist. |
| **Note** | Remapping the palette at its source is a deliberate trade over tokenising ~1,900 call sites, and its limits are on the record: arbitrary colour values and tinted status pills are not covered. The pills stay legible because each pairs a light tint with dark text of the same hue and both halves are held. The document sheet staying white is not an oversight — a contract is paper, and what an author sees must be what the counterparty receives. |
| **Fixed** | 2026-08-22, branch `agent/document-render-and-theme` |
| **Active** | yes |

### REG-188 — One word that disabled every sticky element

| | |
|---|---|
| **Bug class** | `divergent-duplicate-guard` |
| **Module** | `apps/admin` |
| **Bug record** | BUG-0421 |
| **Root cause** | `admin-shell.tsx` wrapped every page in `overflow-x-hidden`. Per CSS Overflow 3, a non-`visible`/`clip` value on one axis computes the other from `visible` to `auto` — so that wrapper became a scroll container, and a sticky element sticks to its nearest scroll container, which here has auto height and never scrolls. Every `position: sticky` in Platform Admin was inert, including data-table headers and pagination bars written to stick. The fields rail was delivered as sticky, reviewed as sticky, and reported twice as not sticky. |
| **Regression test** | `apps/admin/lib/sticky-containment.spec.ts` |
| **Scenario** | No `.tsx` under `app/` uses `overflow-x-hidden` on a wrapper that is not itself a scrollport — paired with an explicit `overflow-y-auto`/`scroll` it is deliberate and allowed. The shell wrapper is asserted to be on `clip` by name, and something in the tree is asserted to still depend on stickiness. |
| **Proven to fail without the fix** | Restoring `overflow-x-hidden` in the shell fails two assertions, one of them naming the file. |
| **Note** | The last assertion exists because a guard for a property nothing uses is a guard nobody keeps. It fails if the fields rail stops being sticky, which is the thing this was written to protect. |
| **Fixed** | 2026-08-22, branch `agent/document-render-and-theme` |
| **Active** | yes |

### REG-189 — A run whose process died, and a button that would never enable

| | |
|---|---|
| **Bug class** | `divergent-duplicate-guard` |
| **Module** | `services/api/src/modules/tenant-control-plane`, `apps/admin` |
| **Bug record** | BUG-0422 |
| **Root cause** | A provisioning run is created `RUNNING` and moved on by the same process that executes it, so a restart, deploy or crash mid-run leaves the row `RUNNING` for ever and nothing sweeps it. `retryBlockedReason` refused on that raw status with "A provisioning run is already in progress" — false, and the only thing the console said. Meanwhile the provisioning **queue** already derived `AT_RISK`, `BREACHED` and `MANUAL_ACTION_REQUIRED` from the same rows: two answers to one question, and the tenant page had the worse one. Underneath both, a status vocabulary built for the recorder — `RUNNING` spans "started ten seconds ago" and "process died an hour ago", which need opposite responses. |
| **Regression test** | `services/api/src/modules/tenant-control-plane/provisioning-operations.service.spec.ts`, `apps/admin/lib/provisioning-queue-states.spec.ts` |
| **Scenario** | A run silent for the threshold reports STALLED; one recording steps two minutes ago reports IN_PROGRESS however long it has run; STALLED outranks a breached target, because "late" and "nothing is coming" ask for different things; a SUCCEEDED or FAILED run is never STALLED however old; a run whose steps predate the timestamp columns still classifies rather than throwing. |
| **Proven to fail without the fix** | Removing the staleness branch fails three of the five, and the retry gate then refuses every one of those runs. |
| **Caught in CI, before integration** | Two things the unit tests could not see. (1) `deriveProvisioningState` took the activity timestamps as **optional** and fell back to `startedAt` when they were absent — so the provisioning queue, whose Prisma `select` did not ask for them, classified every long-running run as STALLED. Absence of activity data was being read as evidence of no activity, which is the fail-dangerous direction; the fields are now required, turning a silent misclassification into a compile error at every call site. (2) The admin queue declares its **own copy** of the state union and did not gain STALLED, so `STATE_LABEL[state]` returned `undefined` and rendered an empty cell — in a table whose only job is telling the states apart. That was caught by a signed-in accessibility journey asserting that state is never carried by colour alone, three layers and several minutes away; `provisioning-queue-states.spec.ts` now compares the two unions in under a second and names the missing state, and the cell falls back to the raw value so the failure can only ever be ugly rather than invisible. |
| **Note** | Allowing retry from STALLED and MANUAL_ACTION_REQUIRED is safe *because* replay is idempotent by design — only retryable steps re-run, and owner, subscription and invoice creation never do. It is not safe in general and the gate still refuses while a run is recording steps. Separately: [[BUG-0015]] is untouched by this. A tenant that failed at or before the business-unit step is now recoverable-looking and still cannot be activated, and retry reports SUCCEEDED. This makes a stuck tenant retryable; that record is why a retried tenant may still be unusable. |
| **Fixed** | 2026-08-22, branch `agent/document-render-and-theme` |
| **Active** | yes |

### REG-190 — A form that was disabled without looking it

| | |
|---|---|
| **Bug class** | `assertion-without-a-check` |
| **Module** | `apps/landing`, `apps/admin` |
| **Bug record** | BUG-0439 |
| **Root cause** | The subscribe wizard disables its fields when the selected price cannot be bought — correct, and the reason BUG-0066 and BUG-0082 exist. But `<fieldset disabled>` is a semantic assertion that changes nothing visually unless the author says so, and nothing did: every control rendered as an enabled one and silently ignored the pointer. The explanation sat in the left-hand plan card while the inert fields were in the right-hand column, so `aria-describedby` told a screen reader what a sighted visitor was not — the reverse of the usual failure, and it hides better because automated accessibility checks pass. The operator half compounded it: `deriveCheckoutReadiness` computes up to ten specific causes, the API returns all of them, and the console rendered them in a `title` tooltip — invisible on touch, unreachable by keyboard. |
| **Regression test** | `apps/landing/lib/subscribe-lock.spec.ts` |
| **Scenario** | The blocked reason is still produced for both ways checkout can be impossible; exactly one element carries `subscribe-unavailable-notice`; the notice appears after the price card and **before** the fieldset it explains; the fieldset carries an opacity and `cursor-not-allowed` alongside `disabled`; the plan and billing selectors stay outside the disabled region; the notice links to contact. |
| **Proven to fail without the fix** | Moving the notice back into the plan card fails the ordering assertion, and dropping the conditional class fails the inert-styling one. |
| **Note** | The id is asserted to appear exactly **once** rather than merely to exist. The BUG-0066 browser journey locates it and asserts visibility, so a second copy is a strict-mode violation rather than twice the clarity — which is the trap in "put the message in both places". |
| **Fixed** | 2026-08-22, branch `agent/document-render-and-theme` |
| **Active** | yes |

### REG-191 — A badge that counted over the page it was fetching

| | |
|---|---|
| **Bug class** | `assertion-without-a-check` |
| **Module** | `services/api/src/modules/platform-events`, `apps/admin` |
| **Bug record** | BUG-0460 |
| **Root cause** | `notifications()` scanned `take: limit * 20`, so the unread count was a function of the caller's page size. The badge polls with `limit=1` and therefore counted unread notifications among **twenty** events; opening the popover asks for six and scans a hundred and twenty. Most platform events are not notifiable, so the narrow scan usually found none — no badge at sign-in, a count the moment the bell was clicked. The comment directly above the return claimed the count was computed "over everything in the window, not over the page": it excluded the page *slice*, while the window itself was the page size times twenty. The code read as correct to anyone who read the comment first. |
| **Regression test** | `services/api/src/modules/platform-events/notification-count.spec.ts` |
| **Scenario** | The scan takes a fixed `NOTIFICATION_SCAN_LIMIT` and never a multiple of `limit`; the page is still sliced from it, so `limit` keeps bounding the payload; the limit is wide enough for the notifiable subset to be found; a truncated scan is reported so the badge renders `99+` rather than an exact number nothing stands behind; the time window is still bounded, so this stays one indexed range scan. |
| **Proven to fail without the fix** | Restoring `take: limit * 20` fails the first assertion by name. |
| **Note** | Comments are stripped before scanning. The comment explaining what the query *used to be* contains the very string asserted absent, so a raw scan reports the fix as the bug — `z-layers.spec.ts` met this first, and it is worth stating twice because every structural assertion over source will meet it. |
| **Fixed** | 2026-08-22, branch `agent/tenant-repair-and-console-ux` |
| **Active** | yes |

### REG-192 — An estimator listing plans its input could not move

| | |
|---|---|
| **Bug class** | `assertion-without-a-check` |
| **Module** | `apps/landing` |
| **Bug record** | BUG-0461 |
| **Root cause** | "Estimate your cost" mapped every plan, so flat-priced plans appeared under an "Active employees" control that could not change them, and a plan with no regional offer rendered as "On request" beside three prices — reading as a fourth quote rather than as an absence. The section had been correct once, when its copy claimed a per-seat relationship `estimateCost` refused to compute; that contradiction was closed by rewriting the **copy** to describe flat pricing, which left an estimator whose control does nothing under a heading promising an estimate. Fixing the sentence rather than the scope moved the inconsistency instead of removing it. |
| **Regression test** | `apps/landing/lib/plan-estimator.spec.ts` |
| **Scenario** | A per-seat price multiplies by headcount; a minimum commitment is billed and flagged rather than silently applied; a team above the self-service ceiling is flagged; an unavailable offer estimates nothing. The section filters to available per-seat offers, renders no headcount control when nothing responds to one, and explains an empty section rather than showing one. |
| **Proven to fail without the fix** | Restoring `plans.map` fails the filter assertions, and removing the empty-state branch fails the copy assertion. |
| **Note** | The arithmetic assertions are kept alongside the scope ones deliberately. The minimum-seat case is [[BUG-0080]]'s shape — a page quoting six seats while Stripe charges ten — and it lives in this file because that is where somebody changing the estimator will look. |
| **Fixed** | 2026-08-22, branch `agent/tenant-repair-and-console-ux` |
| **Active** | yes |

### REG-193 — Five numbers nobody could act on, behind a skipped Overview

| | |
|---|---|
| **Bug class** | `assertion-without-a-check` |
| **Module** | `apps/admin` |
| **Bug record** | BUG-0462 |
| **Root cause** | Three faults reading as one bad page. The sidebar used the module's `routeBase` — where its *records* live, correct for the runtime record routes built from it — as the area's landing page, so every operator was dropped into a queue of 12,005 incidents past the Overview. "Error severity: 488" used a column name as a metric label. "Open investigations: 12,005" equalled the total, because every sanitized incident starts NEW, so one figure appeared twice under two names and neither said which was the queue. And no tile was clickable or scoped, so learning that 488 were critical left an operator to rebuild that filter by hand, over a window nothing stated. |
| **Regression test** | `apps/admin/lib/monitoring-metrics.spec.ts` |
| **Scenario** | The sidebar lands on `/settings/monitoring` through an `href` override, while modules without one keep `routeBase`. Every tile names what it counts, carries the active window, toggles its filter on a second press, and marks the filter in force with `aria-pressed` and the word "Filtering" — not colour alone. `scope` is required on `SummaryCard`, so a tile cannot be added without one. |
| **Proven to fail without the fix** | Reverting the sidebar fails two assertions by name; restoring either old label fails the negative assertions; dropping an `onClick` fails the count. |
| **Note** | The default time window is deliberately **unchanged**. Narrowing it would make the page open on less than everything, which is a product decision about what the queue is for — not a UX repair — and doing it quietly is how a monitoring screen starts hiding incidents. |
| **Fixed** | 2026-08-22, branch `agent/tenant-repair-and-console-ux` |
| **Active** | yes |

### REG-194 — Health read off the record of the attempt

| | |
|---|---|
| **Bug class** | `divergent-duplicate-guard` |
| **Module** | `services/api/src/modules/tenant-control-plane`, `apps/admin` |
| **Bug record** | BUG-0463 |
| **Root cause** | Every panel on the tenant record described *provisioning runs*. A run is evidence that a build was attempted; a workspace can be entirely usable with no run rows — they predate run recording, or were never written — and can be missing a hostname behind a perfectly successful run. So an ACTIVE, reachable, signed-into tenant reported "Workspace: Not provisioned", "Primary tenant owner: Unassigned", a status reason of "Provisioning" beside an "Active" badge, and no recorded run: four true statements answering nothing. The retry gate then made it unrecoverable rather than merely unclear, because the one control that could issue a hostname is bound to a lifecycle state a working tenant has already left. Underneath, `subStatus` is a sentence nothing clears when the lifecycle moves on. |
| **Regression test** | `services/api/src/modules/tenant-control-plane/workspace-health.spec.ts` |
| **Scenario** | A complete workspace reports nothing wrong. A missing hostname is blocking, and repairable only when a slug exists to derive one from. An ACTIVE tenant still described as provisioning is flagged, while an ordinary sub-status and a genuinely provisioning tenant are left alone. A missing business unit is blocking and explicitly not repairable. A missing owner distinguishes "nobody assigned" from "nobody to assign". Every deficiency is reported at once, and `repairable` is true exactly when one of them is. |
| **Proven to fail without the fix** | There is nothing to revert to — the derivation did not exist. Removing the slug guard makes the not-repairable case claim repairability, which is the assertion that matters: it would produce a button that can only fail. |
| **Note** | The repair is narrow on purpose. It issues a missing hostname and clears a contradictory sub-status; it does **not** create business units, owners, subscriptions or invoices. Those belong to provisioning, and quietly duplicating them in a repair is how a repair becomes an incident. [[BUG-0015]] is named on the business-unit finding rather than worked around: the step that creates one is not replayed, so claiming it repairable would produce a button that reports success and changes nothing — which is BUG-0015's own shape. |
| **Fixed** | 2026-08-22, branch `agent/tenant-repair-and-console-ux` |
| **Active** | yes |

### REG-195 — The fourth and fifth copies of one workspace rule

| | |
|---|---|
| **Bug class** | `divergent-duplicate-guard` |
| **Module** | `services/api/src/modules/tenant-control-plane`, `packages/config` |
| **Bug record** | BUG-0492 |
| **Root cause** | The tenant control plane built workspace URLs with `` `https://${domain}` `` — a template literal, which cannot express either decision the rule exists to make: the protocol comes from the platform environment, and a development URL inherits the web app's port. It produced `https://xoul-ltd.localhost/`, addressing port 443 on a host answering on 3001. REG-179 removed the copy that built admin's links and REG-184 the copy that read hostnames; both searched for callers of the old helpers, and these sites called no helper at all. |
| **Regression test** | `services/api/src/modules/tenant-control-plane/workspace-url.spec.ts` |
| **Scenario** | A development workspace URL carries the web app's port and uses `http`; a production one is exactly `https://<host>/` with no port; the control plane contains no `` `https://${` `` literal; and a workspace with no hostname yields null rather than a slug-parameter link, because under a label reading "Workspace URL" that would claim the workspace is addressable by name when it is not. |
| **Proven to fail without the fix** | Restoring any one of the three literals fails the absence assertion by pattern. |
| **Note** | The absence assertion found the **third** site after the first two had been fixed by hand — which is the argument for asserting that a shape is gone rather than that a fix is present. Counting call sites would have passed at two. |
| **Fixed** | 2026-08-22, branch `agent/tenant-commands-monitoring-bulk-delete` |
| **Active** | yes |

### REG-196 — A button that reported opening something it had not

| | |
|---|---|
| **Bug class** | `assertion-without-a-check` |
| **Module** | `apps/admin` |
| **Bug record** | BUG-0493 |
| **Root cause** | "Open Tenant" called `window.open(url, "_blank", "noopener,noreferrer")` and returned `success: true` unconditionally. Passing **any** features string makes Chrome treat the call as a request for a popup *window* rather than a tab, and popups are blocked far more readily — so the common outcome was nothing visible happening under a message saying it had. The features string was not even buying `noopener`: severing the returned handle does that, and leaves a value to check. |
| **Regression test** | `apps/admin/lib/open-external.spec.ts` |
| **Scenario** | The opener is called with exactly two arguments and no features string; the returned handle has its `opener` severed; success is reported only when a handle came back; a blocked open reports the block **and the URL**, so the operator can still reach it; an empty URL is refused without calling the opener; the message names what was being opened. |
| **Proven to fail without the fix** | Restoring the features string fails the argument-count assertion, and reinstating the unconditional success fails the blocked-open case. |
| **Note** | The decision is split from the browser call so it can be tested at all — `apps/admin` jest has no jsdom, so `window` does not exist. What is worth asserting was never the call; it is what gets concluded from its result. |
| **Fixed** | 2026-08-22, branch `agent/tenant-commands-monitoring-bulk-delete` |
| **Active** | yes |

### REG-197 — A status that could never change

| | |
|---|---|
| **Bug class** | `stale-generated-artifact` |
| **Module** | `services/api/src/modules/tenant-domains`, `services/api/src/modules/super-admin`, `apps/admin` |
| **Bug record** | BUG-0494 |
| **Root cause** | `createSystemDomain` reads the `wildcardDnsReady` platform setting once, at the moment it issues a hostname, and writes PENDING/PENDING when it is false. Nothing re-reads it and nothing probes DNS per tenant — so a hostname issued before the setting was confirmed stayed Pending permanently, on workspaces that were by then resolving perfectly. The panel showed the platform flag as a fact with a hint saying what it was *not*, and nothing saying whether Pending meant "a check is running" or "a person has not confirmed the wildcard record". |
| **Regression test** | `services/api/src/modules/tenant-domains/tenant-domain.service.spec.ts` |
| **Scenario** | Confirming wildcard DNS promotes pending system subdomains to VERIFIED/ACTIVE; an unconfirmed setting promotes nothing; only `SYSTEM_SUBDOMAIN` rows are touched, never a customer's own domain; and only rows that are actually pending, so an unrelated settings save cannot rewrite a verified domain's `verifiedAt`. |
| **Proven to fail without the fix** | Removing the readiness guard fails the unconfirmed case, and widening the `where` fails the custom-domain and already-verified assertions. |
| **Note** | The custom-domain exclusion is the load-bearing one. A customer's own domain is verified against records they control; the platform wildcard says nothing about it, and sweeping those to VERIFIED would assert something nobody checked — which is the same defect this fixes, pointed the other way. |
| **Fixed** | 2026-08-22, branch `agent/tenant-commands-monitoring-bulk-delete` |
| **Active** | yes |

### REG-198 — A light first paint on every load

| | |
|---|---|
| **Bug class** | `assertion-without-a-check` |
| **Module** | `apps/admin` |
| **Bug record** | BUG-0495 |
| **Root cause** | `ConsolePreferencesApplier` writes the theme attributes from a `useEffect`, which runs after the first paint, and its own doc comment claimed they were written "before the first paint an operator notices" — true of a client navigation, false of every full load. The server emitted no theme attribute, every dark rule keys on one, and `<body>` carried a hardcoded `bg-slate-100 text-slate-950` on the one element outside every route group and therefore outside anything that knows the preference. |
| **Regression test** | `apps/admin/lib/console-theme-bootstrap.spec.ts` |
| **Scenario** | The bootstrap script reads the cookie the console writes and resolves `prefers-color-scheme` before paint; switching Dark → System *removes* the pinned attribute rather than leaving it; the script survives a browser refusing cookies or `matchMedia`; the root layout stamps the preference from `cookies()`, runs the script as the first child of `<body>` rather than in `<head>` (moved by REG-251, and asserted here since), suppresses the hydration warning it deliberately creates, and paints `<body>` from tokens rather than a light class. |
| **Proven to fail without the fix** | Reverting `layout.tsx` fails four of the five layout assertions by name. |
| **Note** | The cookie is a rendering hint and nothing else — no decision is made from it, so a forged value costs the forger a wrongly-coloured page. That is worth stating because a cookie carrying a preference across a trust boundary usually is not that, and the next reader will check. |
| **Fixed** | 2026-08-22, branch `agent/tenant-commands-monitoring-bulk-delete` |
| **Active** | yes |

### REG-199 — Real data nobody could act on

| | |
|---|---|
| **Bug class** | `assertion-without-a-check` |
| **Module** | `apps/admin` |
| **Bug record** | BUG-0496 |
| **Root cause** | The monitoring landing page called one endpoint — the platform event stream — and rendered four counters, a list of event codes by source, and ten recent events. Every figure real, none of it actionable: "Events (24h): 4,182" is not a question a support agent has. `/platform/logs/events` already returned incidents with metrics, fifteen filters and sorting, attributed to customers, and this page never called it. Built from the data nearest to hand rather than from the question its reader has. |
| **Regression test** | `apps/admin/lib/monitoring-overview.spec.ts` |
| **Scenario** | The page reads the incident queue as well as the event stream, in parallel; all four headline figures are links carrying their own filter; every tile states what its figure *means*, not only what it counts; severity, source, status, search and sort controls exist; the filters carry into the full queue rather than being rebuilt there; the page says it shows a slice; the reference is copyable in one click; no counter nobody acts on; and both empty states say which empty it is. |
| **Proven to fail without the fix** | Reverting the page fails the incident-queue assertion, and every tile assertion with it. |
| **Note** | Comments are stripped before scanning. The component's own doc comment promises "no placeholder cards", which the placeholder assertion read as one — the fourth spec to meet this, and the reason `source-scan.ts` now exists instead of a fifth copy of `stripComments`. `placeholder` was also removed from the smell list: it is a real HTML attribute, and a smell test that flags correct markup is one somebody deletes. |
| **Fixed** | 2026-08-22, branch `agent/tenant-commands-monitoring-bulk-delete` |
| **Active** | yes |

### REG-200 — Delete missing on fifteen modules, and unexplained on all of them

| | |
|---|---|
| **Bug class** | `silent-degradation` |
| **Module** | `apps/admin`, `services/api/src/modules/partners`, `services/api/src/modules/platform-runtime` |
| **Bug record** | BUG-0497 |
| **Root cause** | `defaultActionsFor` emitted Delete only when `capabilities.delete` was true — three modules of eighteen — and nothing otherwise. For most of the fifteen that was correct and unstated: invoices, payments and commissions are records the business must be able to produce, an executed agreement is hashed into its own signature chain, and a tenant sits in front of a cascade that would take a customer's whole workspace. For three — partners, partner inquiries, partner onboarding — deletion is the right operator action and was simply never built. Rendering nothing for both cases is what made them indistinguishable. |
| **Regression test** | `services/api/src/modules/partners/partner-deletion.service.spec.ts`, `apps/admin/lib/runtime/platform-module-capabilities.spec.ts` |
| **Scenario** | A partner nothing depends on is deleted and audited; one with commissions, leads, agreements, portal users or referral links is refused **by name** with the dependency counted; a mixed selection deletes the safe rows and keeps the rest; a fully-blocked selection deletes nothing and audits nothing; an id that no longer exists is reported rather than counted as deleted; an empty selection is refused outright; duplicate ids are collapsed. On the registry side: every module without the capability declares Delete disabled with a reason, and no module is in neither state. |
| **Proven to fail without the fix** | Removing a blocker predicate fails the corresponding refusal case; deleting a `DELETE_REFUSALS` entry fails the "no module silently missing Delete" assertion by module key. |
| **Note** | The capability spec's rule changed rather than being relaxed. It was "no capability, no command", which is the safe default and the worse one — an operator cannot tell a missing feature from a deliberate refusal. It is now "no capability, no *enabled* command, and a reason longer than a shrug". Partial success is deliberate throughout: refusing a batch of twenty because one row has a commission makes the operator bisect it by hand, which is the same information and all of the work. |
| **Fixed** | 2026-08-22, branch `agent/tenant-commands-monitoring-bulk-delete` |
| **Active** | yes |

### REG-201 — A catalogue the database could never reach

| | |
|---|---|
| **Bug class** | `silent-degradation` |
| **Module** | `services/api/src/modules/super-admin` |
| **Bug record** | BUG-0533, BUG-0531 |
| **Root cause** | `bootstrapCommercialDefaults` was create-only. Every branch stopped at "does a row exist?": an existing plan kept whatever name and features it was first seeded with, an occupied price slot was counted as served whatever amount stood in it, and a plan the catalogue had dropped stayed on sale. When the owner supplied a real price schedule on 2026-08-20, no database seeded before that date could ever reach it — and the seed reported success every time. The observed state at `99dc70a` was eight active prices, all FLAT, all `SELF_SERVICE`, all in USD at invented amounts, four of them scoped to no market at all, and none for `starter`. |
| **Regression test** | `services/api/src/modules/super-admin/commercial-bootstrap.reconcile.spec.ts` |
| **Scenario** | A database already matching the catalogue produces **zero** writes. A drifted plan name, legacy amount or feature set is corrected. A price on terms the catalogue no longer states is superseded — old row deactivated and dated, successor carrying `supersedesPriceId`, `version + 1` and **no** Stripe identifiers. Drift that is not the amount — `salesModel` above all — is detected. A price the catalogue does not list at all, including one scoped to no market, is deactivated while catalogued rows beside it are untouched. A plan the catalogue dropped is retired with its prices; one carrying subscriptions is withdrawn from sale and left active. |
| **Proven to fail without the fix** | Forcing `describePriceDrift` to return no differences fails exactly the two supersession tests and nothing else. |
| **Note** | The load-bearing test is the one that asserts **nothing happens**. A reconciler that rewrites correct rows is worse than one that never runs: it re-stamps `publishedAt` on every deploy and detaches every price from Stripe in the process, so idempotence is what makes this safe to call from `release:api`. Two deliberate asymmetries: `ensureMarkets` stays create-only, because after the first run a market's launch and self-service flags are operator decisions rather than seed defaults; and nothing anywhere is deleted, because a superseded price is what an existing subscription's terms are readable from. The rule the file now states: converge the catalogue, preserve what was sold. |
| **Fixed** | 2026-08-22, branch `agent/plans-reset` |
| **Active** | yes |

### REG-202 — Deleting a form field does not remove it

| | |
|---|---|
| **Bug class** | `doc-code-drift` |
| **Module** | `apps/admin` |
| **Bug record** | BUG-0534 |
| **Root cause** | `completeFormsFromSchema` adds every readable, non-sensitive, non-list, non-relation column a form does not mention. That is the right default — an undeclared field is more likely forgotten than deliberately hidden — but it means removing a field declaration does not remove the field. Deleting the four legacy pricing declarations moved them into "Additional details" stripped of the labels and descriptions that explained them, and made `legacyPricingMigratedAt` writable, which `UpdatePlanDto` does not accept. The form was briefly worse than before the fix. |
| **Regression test** | `apps/admin/lib/runtime/plan-record-form.spec.ts` |
| **Scenario** | None of `currency`, `monthlyBasePrice`, `annualBasePrice` or `legacyPricingMigratedAt` appears in the plan's list columns or in `detail.fields`, asserted against the **completed** form rather than the declared one; and no field is writable that `UpdatePlanDto` does not accept. |
| **Proven to fail without the fix** | Removing a key from `FORM_EXCLUDED_FIELDS` fails the absence assertion for that key by name. The earlier version of this test asserted the fields were *present and labelled "Legacy"*, so it passed throughout the defect. |
| **Note** | Two lessons, both structural. The assertion has to run against the completed form: a spec reading `definition.forms` sees what was declared, which is exactly the half that was correct. And `FORM_EXCLUDED_FIELDS` is declared above `definitions` rather than beside the function that reads it — that array is evaluated at module scope, so a constant below it sits in its temporal dead zone and every import of the registry throws at boot. This registry has now been broken that way three times, which is why the constant carries the reason. |
| **Fixed** | 2026-08-22, branch `agent/plans-reset` |
| **Active** | yes |

### REG-203 — Migrations ran through a connection pooler and could never acquire their lock

| | |
|---|---|
| **Bug class** | `silent-config-fallback` |
| **Module** | `services/api/prisma`, `pkg:config` |
| **Bug record** | BUG-0086 |
| **Root cause** | `prisma.config.ts` supplied one datasource url for every Prisma CLI operation, so migrations inherited whatever `DATABASE_URL` the runtime used. In production that is Neon's pooled endpoint — PgBouncer in transaction pooling mode — and `migrate deploy` serialises migrators with a *session-scoped* advisory lock, which cannot be held when consecutive statements may reach different backends. The lock was not slow to take; it was unobtainable, so every deploy failed with `P1002` after the ten-second timeout and `preDeployCommand` aborted before seeding and legal publication ever ran. |
| **Regression test** | `packages/config/database-urls.test.js` |
| **Scenario** | A url whose host carries the `-pooler` infix, or which sets `pgbouncer=true`, is recognised as pooled; `DIRECT_DATABASE_URL` is preferred for migrations and falls back to `DATABASE_URL` when unset; a pooled migration url is refused with a message naming the variable to set; and a pooled *runtime* url is accepted once migrations have a direct one. |
| **Proven to fail without the fix** | Deleting the pooled-endpoint check makes every "refuses" case fail. Verified end to end against the real CLI: with a pooled `DATABASE_URL` and no override, `prisma validate` fails naming the fix; adding `DIRECT_DATABASE_URL` makes it pass. |
| **Note** | The distinction is invisible at runtime, which is why it survived: a Nest request needs no state between statements and is perfectly happy on the pooled endpoint. Only the migration path cares, and only in production. |
| **Fixed** | 2026-08-22, branch `agent/backlog-burndown` |
| **Active** | yes |

### REG-204 — A database behind the migrations was only discovered when a screen 500ed

| | |
|---|---|
| **Bug class** | `assertion-without-a-check` |
| **Module** | `services/api` |
| **Bug record** | BUG-0283 |
| **Root cause** | Two independently-cached derivations of one schema, with nothing comparing them. A development database can sit several migrations behind indefinitely because the generated Prisma client is usually just as far behind — it does not select columns that do not exist, so the two stale artifacts agree. The moment anyone runs `prisma generate` for an unrelated reason the client catches up, the database does not, and every query touching a new column returns `P2022` on whichever screen reaches it first. `db:preflight` detected exactly this and nothing ran it. |
| **Regression test** | `services/api/src/common/prisma/migration-drift.spec.ts` |
| **Scenario** | Pending migrations are computed by directory name against `_prisma_migrations`; the warning **names them**; a migration applied but absent from disk does not warn (an ordinary branch switch); and neither a missing `_prisma_migrations` table nor a filesystem failure can break startup. |
| **Proven to fail without the fix** | Removing the naming from `describeMigrationDrift` fails the assertions that each pending migration appears in the message. |
| **Note** | It warns and continues deliberately. A developer working against an older database on purpose should not be locked out of the whole API, and refusing to boot over a condition that is often intentional is how a warning gets ignored. |
| **Fixed** | 2026-08-22, branch `agent/backlog-burndown` |
| **Active** | yes |

### REG-205 — A payroll figure was derived in a route proxy

| | |
|---|---|
| **Bug class** | `service-authorization-hidden` |
| **Module** | `apps/web` |
| **Bug record** | BUG-0041 |
| **Root cause** | `app/api/payroll/compensations/route.ts` made a second API call to `/pay-components`, folded the form's flat `component_<id>` values into a `components` array, and — when the caller omitted it — derived `basicSalary` as *the first component with a non-empty amount*, falling back to `"0"`. A payroll rule, in a layer with no tests, no audit trail and no server-side validation, over the number that decides what an employee is paid. No domain service ever agreed to it. |
| **Regression test** | `apps/web/app/(authenticated)/payroll/employee-compensation/compensation-runtime.spec.ts` |
| **Scenario** | The flat-to-structured translation routes a fixed component to `amount` and a percentage component to `percentage`; `basicSalary` is passed through exactly as entered and **never derived** — neither from a component nor as a substituted zero; an update sends only the components the form submitted, so an absent one is not cleared; and the API's derived totals are never sent back. |
| **Proven to fail without the fix** | Restoring the `?? components.find(...)?.amount ?? '0'` fallback fails the two assertions that `basicSalary` is absent when the caller omitted it. |
| **Note** | The form already marked `basicSalary` required and `CreateEmployeeCompensationDto` already declared it required — so the API's stated rule was "reject an omission", and the proxy was inventing a value to satisfy a requirement that already existed. Deleting the guess made the two agree. |
| **Fixed** | 2026-08-22, branch `agent/backlog-burndown` |
| **Active** | yes |

### REG-206 — A failed branding upload left an orphaned document behind

| | |
|---|---|
| **Bug class** | `declared-but-unwired-step` |
| **Module** | `api:tenant-settings`, `apps/web` |
| **Bug record** | BUG-0041 |
| **Root cause** | `app/api/tenant-settings/branding-assets/route.ts` owned a MIME allowlist and a 3 MB limit the API had never heard of — so a caller reaching the API directly was governed by nothing — and orchestrated the upload in two steps that were not atomic. When the settings write failed, the document created by the first step stayed behind for ever: referenced by nothing, and unfindable for a tenant that does not know its id. |
| **Regression test** | `services/api/src/modules/tenant-settings/branding-assets.service.spec.ts` |
| **Scenario** | The policy is enforced on the API — an unknown setting key, a disallowed MIME type and a file over the limit are all refused before any upload; an `.ico` is accepted for a favicon and refused for a logo; the document is filed against `user.tenantId` rather than anything client-supplied; and **a failed settings write archives the document that was just created**, while still surfacing the original failure rather than the archive's. |
| **Proven to fail without the fix** | Removing the compensating `archive` call fails "archives the document it created". Removing the size or MIME check fails the corresponding refusal. |
| **Note** | Compensating rather than transactional, because the two writes cross a storage boundary a database transaction cannot span. A best-effort archive that itself fails is logged and does not mask the error the caller can act on. |
| **Fixed** | 2026-08-22, branch `agent/backlog-burndown` |
| **Active** | yes |

### REG-207 — A referred buyer who paid without becoming a lead earned their partner nothing

| | |
|---|---|
| **Bug class** | `divergent-duplicate-guard` |
| **Module** | `api:billing`, `api:partner-experience`, `apps/landing` |
| **Bug record** | BUG-0281 |
| **Root cause** | `CustomerAccount` carries three attribution columns and only the lead paths wrote them, because the referral flow was built around the lead funnel before self-service checkout existed. The resolution logic was *private to `LeadsService`*, which is precisely why the newer path — writing the same columns — attributed nothing. On the landing side the capture ran in a `useEffect` inside the lead form, so a visitor who went straight to Plans → Subscribe never captured a code at all. |
| **Regression test** | `services/api/src/modules/partner-experience/partner-referral-resolver.service.spec.ts`, `services/api/src/modules/billing/services/checkout-customer-record.spec.ts` |
| **Scenario** | A code resolves to a partner **against the database, never from the caller**; an unrecognised, expired, disabled or suspended-partner code attributes nobody while still recording the code; a referred checkout writes partner, link and snapshot together with `originChannel = PARTNER_REFERRAL`; an unreferred one records `WEBSITE` and three nulls, not a blank; and a returning customer who already has a partner is never reassigned. |
| **Proven to fail without the fix** | Removing the three columns from `resolveCustomer`'s create fails "records partner, link and code snapshot". Making the gate per-column rather than on `originatingPartnerId` fails "writes the three columns together or not at all". |
| **Note** | The code is deliberately **not** part of `submissionHash`. Making it part of the order's identity would let a buyer who reloaded with `?ref=` stripped from the URL create a second customer and a second tenant. |
| **Fixed** | 2026-08-22, branch `agent/backlog-burndown` |
| **Active** | yes |

### REG-208 — The canonical settings document named routes that 404

| | |
|---|---|
| **Bug class** | `doc-code-drift` |
| **Module** | `apps/web`, `docs/architecture` |
| **Bug record** | BUG-0045 |
| **Root cause** | `docs/architecture/settings-and-branding.md` is designated canonical — it "overrides other documents where they differ" — and its Settings Route Audit was an enumeration of roughly fifty flat `/settings/<name>` URLs, which is the *pre-runtime* route map. `[category]/page.tsx` `notFound()`s on anything outside the eleven categories, so about twenty of those rows described 404s. One of them, `/settings/tenant`, had been quoted out of the document into `require-settings-permission.ts` as a live `fallbackHref`, so a permission failure redirected the user to a 404. |
| **Regression test** | `apps/web/app/(authenticated)/settings/_lib/settings-doc-routes.spec.ts` |
| **Scenario** | Every `/settings/...` route the document names in backticks outside a blockquote resolves — through a real page, a dynamic prefix, or one of the eleven category keys; the stated category count matches `settingsRuntimeCategories`; every category the runtime defines is described; and every `app/components/ui/*.tsx` the document names exists. |
| **Proven to fail without the fix** | Before the rewrite the route assertion listed eighteen dead URLs by name, and the category-count assertion failed on "ten". |
| **Note** | The blockquote exclusion is the mechanism that lets the document describe its own history — `/settings/tenant` is quoted precisely because it 404s — without that becoming a claim the check has to honour. |
| **Fixed** | 2026-08-22, branch `agent/backlog-burndown` |
| **Active** | yes |

### REG-209 — A control-plane method that authorized only by delegation

| | |
|---|---|
| **Bug class** | `service-authorization-hidden` |
| **Module** | `api:tenant-control-plane` |
| **Bug record** | ITEM-0015 |
| **Root cause** | `readiness()` carried no inline authorization assertion. It was nonetheless authorized, because it delegated to `overview()`, which asserts — a QA audit recorded it as "correct-but-indirect" and it became the module's one open soft spot. This module is a cross-tenant surface that authorizes inside services rather than through decorators, so "every reachable method asserts" is the entire security model, and a method that asserts as a side effect of what it happens to call is one refactor away from asserting nothing. |
| **Regression test** | `services/api/src/modules/tenant-control-plane/every-method-asserts.spec.ts` |
| **Scenario** | Every public `async` method across the module's service files that takes an `AuthenticatedUser` names an authorization helper, and names it **before** its first Prisma call; the set of methods examined is non-trivial, so the check cannot pass by finding nothing; and an exemption that no longer matches a real method fails the test. |
| **Proven to fail without the fix** | Removing the assertion from `readiness()` makes the test name `TenantControlPlaneService.readiness`. |
| **Note** | This reads source text, so it asserts a method *names* a helper rather than that the helper is reached on every path — stated in the file rather than papered over. The property being defended is auditability: that a reader sees the authorization without tracing a call chain. |
| **Fixed** | 2026-08-22, branch `agent/backlog-burndown` |
| **Active** | yes |

### REG-210 — Two committed environment examples disagreed about the workspace domain

| | |
|---|---|
| **Bug class** | `silent-config-fallback` |
| **Module** | `apps/web`, `pkg:config` |
| **Bug record** | ITEM-0045 |
| **Root cause** | `apps/web` ships `.env.example` and `.env.local.example`, and they named different hosts for `NEXT_PUBLIC_WEB_ROOT_DOMAIN` — `localhost:3000`, the *landing* port, against `localhost:3001`. Two examples for one app is the hazard: whichever is read second wins and nobody diffs them. It broke nothing, because `normalizeHostname` strips the port before classification and both reduce to `localhost` — which is exactly why a wrong value survived in a committed example. |
| **Regression test** | `packages/config/env-examples.test.js` |
| **Scenario** | The two examples agree on every routing and addressing variable and neither omits one the other declares; the web and admin root domains name the ports those apps actually answer on; and `getPlatformDomainConfig` resolves both to the same tenant base domain. |
| **Proven to fail without the fix** | Restoring `localhost:3000` to `.env.example` fails both the agreement assertion and the port assertion, naming the variable. |
| **Note** | Recorded honestly as documentation drift rather than a runtime defect. The value still has to be right: anything building a URL reads it unnormalised, and a developer following the example is told which app they are configuring. |
| **Fixed** | 2026-08-22, branch `agent/backlog-burndown` |
| **Active** | yes |

### REG-211 — Every upstream refusal reached the browser as a 500

| | |
|---|---|
| **Bug class** | `declared-but-unwired-step` |
| **Module** | `apps/web` |
| **Bug record** | ITEM-0035 |
| **Root cause** | 134 `catch` blocks across 123 route handlers hardcoded `{ status: 500 }`, carrying the message string and nothing else. `apps/web/AGENTS.md` required handlers to forward the API's error contract; `ApiRequestError`, `isApiRequestError` and `proxyApiJsonResponse` all already existed and `app/api/_lib/bulk-delete.ts` already did it correctly. It was adoption, and prose does not achieve adoption across 123 files. |
| **Regression test** | `apps/web/app/api/_lib/proxy-error.spec.ts` |
| **Scenario** | A 400, 403, 404, 409, 422, 429 or 503 from the API arrives with that status; `traceId`, `errorCode`, `description` and `fieldErrors` are forwarded when the API sent them and **omitted rather than sent as undefined** when it did not; the API's message wins over the fallback unless it is blank; and a genuine crash in the handler is still a 500. |
| **Proven to fail without the fix** | Returning a fixed 500 from `proxyErrorResponse` fails the status assertion for all seven codes. `check-proxies-forward-status.mjs` refuses a probe handler that hardcodes 500 while using the throwing client. |
| **Note** | The check is narrowed to handlers using `apiRequest`/`apiRequestJson`. `apps/landing` uses raw `fetch` and forwards `response.status` already, so its `catch` fires only when the fetch itself fails — genuinely its own failure, not a refusal being swallowed. A check that flags those would be noise, and a check that cries wolf gets switched off. |
| **Fixed** | 2026-08-22, branch `agent/backlog-burndown` |
| **Active** | yes |

### REG-212 — The desktop agent's offline queue had no statement of what it re-sends

| | |
|---|---|
| **Bug class** | `assertion-without-a-check` |
| **Module** | `apps/agent-desktop` |
| **Bug record** | ITEM-0033 |
| **Root cause** | BUG-0036 was the agent re-sending whole batches on retry, so a heartbeat was counted twice and an employee's presence overstated. The fix landed on the server as idempotency — correctly, because that is where correctness has to hold — and the queue that decided what got re-sent kept no test at all. The workspace had no test runner. |
| **Regression test** | `apps/agent-desktop/src/main/offline-queue.spec.ts` |
| **Scenario** | A drained batch is removed, so a successful send cannot re-send it; a returned batch is re-sent exactly once and lands **in front of** anything queued since; the bound drops the oldest rather than the newest; a malformed event — no session, unknown state, unparseable timestamp, negative idle — never reaches the wire; and overlapping writes lose no event. |
| **Proven to fail without the fix** | Making `drain` non-destructive fails "removes what it drained". Changing `prepend` to append fails the ordering assertion by name. |
| **Note** | The queue journal is written through the real filesystem into a temp directory rather than a mocked `fs`, so the atomic write-then-rename path is exercised. Mocking `fs` here would test the mock. |
| **Fixed** | 2026-08-22, branch `agent/backlog-burndown` |
| **Active** | yes |

### REG-213 — A partial agent config could silently disable what it captures

| | |
|---|---|
| **Bug class** | `silent-config-fallback` |
| **Module** | `apps/agent-desktop` |
| **Bug record** | ITEM-0033 |
| **Root cause** | The agent takes its configuration from the server and had no test over the merge. `undefined` is falsy, so an unsent boolean reads as "capability off" and an unsent interval as `NaN` — and the invasive capabilities (screenshots, clipboard, keylogging) had no test saying they are not the server's to enable. |
| **Regression test** | `apps/agent-desktop/src/main/config-manager.spec.ts` |
| **Scenario** | Every field the server omits falls back to a default and **nothing is left `undefined`**; screenshots, clipboard tracking and keylogging stay off whatever the server asks; absurd intervals and batch sizes are clamped and a non-numeric one falls back rather than becoming `NaN`; the away threshold can never fall below the idle threshold; a failed refresh keeps the last good config and leaves `lastConfigSync` unset if none succeeded. |
| **Proven to fail without the fix** | Letting `allowScreenshots` follow the server fails the refusal assertion. Removing a default fails "leaves nothing undefined", naming the path. |
| **Note** | The decision about what may be captured belongs on the machine, not to whoever can answer the config endpoint. |
| **Fixed** | 2026-08-22, branch `agent/backlog-burndown` |
| **Active** | yes |

### REG-214 — Nothing tested what leaves the employee's machine

| | |
|---|---|
| **Bug class** | `assertion-without-a-check` |
| **Module** | `apps/agent-desktop` |
| **Bug record** | ITEM-0033 |
| **Root cause** | `activity-tracker` reads the title of whatever window is in front — on a browser the page being read, elsewhere often a filename or a customer name — and had no test. Neither did the ACTIVE/IDLE/AWAY thresholds attendance is computed from. |
| **Regression test** | `apps/agent-desktop/src/main/activity-tracker.spec.ts` |
| **Scenario** | A capability that is off does not read and discard — `active-win` is **never called**, so the title never exists in the process; either the platform feature flag or the tenant tracking flag being off is enough; titles are trimmed and bounded at 300 characters; browser suffixes are stripped only when the title was captured; the state follows the thresholds at their exact boundaries; tracking off reports AWAY rather than a false ACTIVE; and an inverted threshold pair is refused rather than guessed at. |
| **Proven to fail without the fix** | Reading the window before checking the capability flags fails "does not read the window at all when both capabilities are off". |
| **Note** | The inverted-threshold case turned out stronger than expected: the tracker throws rather than clamping, and `ConfigManager` clamps upstream — so reaching the tracker inverted means the config did not come from the server. Attendance is computed from that number; a silent guess would be worse than a missing heartbeat. |
| **Fixed** | 2026-08-22, branch `agent/backlog-burndown` |
| **Active** | yes |

### REG-215 — `[object Object]` in an error path is a lost incident

| | |
|---|---|
| **Bug class** | `assertion-without-a-check` |
| **Module** | `services/api` |
| **Bug record** | ITEM-0042 |
| **Root cause** | 47 sites called `String(value)` on a value whose type does not promise a useful `toString`, producing `[object Object]`. Several were error paths carrying `error instanceof Error ? error.message : String(error ?? '')` — and the second half of that ternary is exactly the case a database driver throws and exactly the case `String` gives up on. The log line left after a production failure is the only artifact there is. |
| **Regression test** | `services/api/src/common/utils/display-string.spec.ts` |
| **Scenario** | No input produces `[object Object]` — objects, arrays, Maps, Sets, null-prototype objects, functions, symbols and invalid Dates included; a `Prisma.Decimal` renders exactly rather than as a lossy float; a messageless `Error` renders its name rather than an empty string; a circular object is described rather than throwing; and a class with its own `toString` is respected while one inheriting Object's is not. |
| **Proven to fail without the fix** | Replacing `toDisplayString` with `String` fails the first assertion on nine of its ten inputs. |
| **Note** | `Decimal` earns an explicit branch because money is where the difference costs most: `Number(decimal)` loses precision silently and `[object Object]` loses the value entirely. |
| **Fixed** | 2026-08-22, branch `agent/backlog-burndown` |
| **Active** | yes |

### REG-216 — Every modal in the tenant product leaked keyboard focus

| | |
|---|---|
| **Bug class** | `assertion-without-a-check` |
| **Module** | `apps/web` |
| **Bug record** | BUG-0043 |
| **Root cause** | `apps/web/AGENTS.md` required focus-trapped, Escape-dismissible, announced dialogs and called a hand-rolled dialog a review failure — but the shared kit contained no dialog, so the rule was unfulfillable. All 21 modal surfaces were bespoke `fixed inset-0` divs, no `<dialog>` element existed anywhere, `focus-trap` was not a dependency, Tab walked out of every one of them, and three could not be closed with Escape. `jsx-a11y` was configured nowhere in the repository. |
| **Regression test** | `scripts/check-dialogs-are-contained.mjs`, `apps/web/eslint.config.mjs` |
| **Scenario** | Every modal overlay under `apps/web/app` — a `fixed inset-0` container that is not `pointer-events-none` — either renders `<Dialog>` or spreads `useDialogBehavior()` onto its own panel; and `jsx-a11y`'s labelling, role and keyboard-interaction rules run as errors in the `lint` gate. |
| **Proven to fail without the fix** | A probe component rendering a bare `fixed inset-0` modal is named and the check exits 1. Before the fix, `jsx-a11y` reported 14 errors across 10 files, including the clickable-`<tr>` shape. |
| **Note** | The primitive is built rather than installed: `apps/web` declares four dependencies, and a headless library would be an ADR rather than a side effect of fixing an accessibility bug. `useDialogBehavior` exists so the elaborate modals — an image cropper, a mapping workspace, a monthly timesheet editor — keep their own layouts, because a redesign is not what was wrong with them. |
| **Fixed** | 2026-08-22, branch `agent/backlog-burndown` |
| **Active** | yes |

### REG-217 — A critical advisory survived three wrong reachability claims

| | |
|---|---|
| **Bug class** | `assertion-without-a-check` |
| **Module** | `package-lock.json`, `apps/agent-desktop` |
| **Bug record** | BUG-0052 |
| **Root cause** | The production graph carried a critical `tar` advisory beneath `@mapbox/node-pre-gyp@1`, and every disposition that failed had rested on a reachability claim made by inspection: `xlsx` was "export only" (the file contained a reachable `XLSX.read`), and `active-win`'s chain "does not ship in the packaged app" (the archive was extracted; all of it shipped). The upgrade was blocked by BUG-0163 — npm ignores `overrides` here because the lockfile cannot be re-resolved — and the proven fix needed a 338-package refresh that failed five of thirteen CI jobs. |
| **Regression test** | `scripts/check-production-advisories.mjs` |
| **Scenario** | `npm audit --omit=dev` reports **zero critical**; every surviving advisory has a written disposition naming the record that argues it; and a disposition matching no advisory fails, because a risk acceptance for a package that is no longer vulnerable reads as a live one. |
| **Proven to fail without the fix** | Restoring the pre-fix lockfile entries makes the check report the critical `tar` plus three undocumented highs and exit 1. |
| **Note** | The check deliberately does not evaluate reachability — it cannot, and the attempts to do so by inspection are what produced two wrong dispositions. It asserts what a machine can decide. The fix itself grafted two scratch-resolved subtrees into the lockfile instead of re-resolving: 12 versions changed against 338, verified by a real `npm ci` and an audit of the installed tree. |
| **Fixed** | 2026-08-22, branch `agent/backlog-burndown` |
| **Active** | yes |

### REG-218 — A route proxy decided a permission the API could not see

| | |
|---|---|
| **Bug class** | `divergent-duplicate-guard` |
| **Module** | `apps/web` |
| **Bug record** | BUG-0041 |
| **Root cause** | `app/api/teams/route.ts` read `permissionKeys` off the session, decided the caller could not read teams, and returned a fabricated `200 { items: [] }` **without calling the API at all**. Fail-closed, so nothing leaked — but a second source of truth on `teams.read` that the authority could never correct, audit, or even see. The rule existed only in prose and none of the 416 handlers had a test. |
| **Regression test** | `scripts/check-proxies-decide-nothing.mjs` |
| **Scenario** | No handler under `app/api/**` in web, admin or landing reads `permissionKeys`, `roleKeys`, `rolePrivileges`, an elevation check or the permission modules, and none assigns `basicSalary`, `grossEarnings`, `netPay` or `totalDeductions`. |
| **Proven to fail without the fix** | A probe handler carrying both shapes is named with both reasons and the check exits 1. 502 handlers scanned. |
| **Note** | Reading the session to *forward* it is fine and is what these handlers are for; reading it to *branch* is not. The rule is "no permission, role or elevation value is read here", not "never import auth". |
| **Fixed** | 2026-08-22, branch `agent/backlog-burndown` |
| **Active** | yes |

### REG-219 — Governed values were collected with `window.prompt`

| | |
|---|---|
| **Bug class** | `declared-but-unwired-step` |
| **Module** | `apps/web`, `apps/admin` |
| **Bug record** | ITEM-0031 |
| **Root cause** | BUG-0020 established the rule and fixed two instances; six remained, four of them collecting values that land in an audited business record. A payroll reversal *date* was free text with a pre-filled default — a control that cannot reject "next Tuesday", deciding which period an entry posts to. The admin bulk status change took free text, uppercased it, and applied it to every selected record, so a typo set a status the module does not have on as many rows as were ticked. |
| **Regression test** | `scripts/check-no-native-prompt.mjs` |
| **Scenario** | No file in web, admin or landing calls `prompt(` or `window.prompt(`; the allowlist is empty, and a stale allowlist entry fails the check. |
| **Proven to fail without the fix** | A probe component calling `window.prompt` is named and the check exits 1. 1519 files scanned. |
| **Note** | The date validator round-trips through `Date`, so `2026-02-31` is refused rather than rolling silently into March. The status control is a select over the module's own statuses, showing labels and sending values — the only honest control for a value the system already enumerates. |
| **Fixed** | 2026-08-22, branch `agent/backlog-burndown` |
| **Active** | yes |

### REG-220 — Tenant erasure had no cross-tenant survival assertion

| | |
|---|---|
| **Bug class** | `assertion-that-cannot-fail` |
| **Module** | `services/api/src/modules/tenant-control-plane` |
| **Bug record** | ITEM-0003 |
| **Root cause** | The two DB-backed erasure suites each operated on a **single** fixture tenant, so the only question they could answer was "is the tenant gone?" — which is the easy half and not the risk. Erasure walks a 242-model delete order, and every step is a `deleteMany` whose correctness rests entirely on one `tenantId` predicate. A missing predicate deletes a neighbour tenant’s rows, the transaction commits, and no existing assertion notices, because no neighbour existed to notice with. |
| **Regression test** | `services/api/test/tenant-erasure-survival.e2e-spec.ts` |
| **Scenario** | Two tenants are seeded with the same shape of data — the payroll chain whose `Payslip -> PayrollRunEmployee -> PayrollRun -> PayrollPeriod` cascade once made a tenant permanently un-erasable (fixed in `3c759ce`; see ITEM-0003), plus the full commercial chain erasure deliberately keeps (subscription, invoice, contract, support case, onboarding, order, refund, and the support-case/error-log link). One is erased through the production sequence. The neighbour is then probed across **all three collections**: every model in the delete order must hold the same number of rows, every detached model must still be present **with each cleared field still populated**, and every link-cleanup row must survive. Its tenant row must still be present and still hold employees. |
| **Proven to fail without the fix** | Two probes, each naming the exact loss. Dropping the `tenantId` predicate for one model in the delete loop reports `delete:employee: 1 → 0`. Dropping the tenant scope from the relation-scoped detach and the link cleanup reports all five of `detached:contract.subscriptionId`, `detached:supportCase.subscriptionId`, `detached:supportCase.invoiceId`, `detached:subscriptionOrder.subscriptionId` and `link:supportCaseIncident`, each `1 → 0`. |
| **Note** | Driven from the three constants rather than a hand-written list of models, because the defect it guards against is precisely "a model added to erasure later whose predicate is wrong" — a hand-listed set is a snapshot of what somebody thought about on the day and silently stops covering new models. Detachment is not deletion, so the detached models are probed per **cleared field** rather than per row count: the relation-scoped clear (`{ subscription: { tenantId } }`) can reach a neighbour's row while leaving the row itself present, and these are contracts, orders and refunds belonging to a different paying customer. Two tests guard the guard — the seed asserts every probe group is actually populated, and a final test asserts the probe count equals the plan size, so neither an empty collection nor an empty seed can make the survival assertion vacuously true. |
| **Fixed** | 2026-08-22, branch `agent/qa-verify-and-burndown` |
| **Active** | yes |

### REG-221 — Sign-out left the session live when the refresh cookie had expired

| | |
|---|---|
| **Bug class** | `assertion-without-a-check` |
| **Module** | `services/api/src/modules/auth`, `apps/admin` |
| **Bug record** | BUG-0627 |
| **Root cause** | `AuthService.logout` keyed revocation on the refresh token alone, and read it only from the cookie. The refresh cookie is the shortest-lived of the three, so the sign-out that follows a session-expired modal arrives without it — and the handler then cleared the response cookies and returned success without touching a row. The operator sees the login screen; the `PlatformRefreshToken` stays `revokedAt: null` for up to seven days. This is the second half of BUG-0009, which fixed the client so the API is called, and was closed on a test that mocked `fetch` — proving the request is *sent*, never that anything is *revoked*. |
| **Regression test** | `services/api/test/admin-logout-revocation.e2e-spec.ts` |
| **Scenario** | Six DB-backed tests over real HTTP. A sign-out carrying the session cookie but no refresh cookie revokes the persisted token; one carrying the refresh cookie still does; a session id belonging to nobody revokes nothing; a session id belonging to a different client revokes nothing. Asserted for the platform client and the tenant client, not assumed from one to the other. |
| **Proven to fail without the fix** | Two probes. Removing the revocation call fails both primary tests, admin and tenant. Removing `appClientId` from the filter fails the scope test. |
| **Note** | The scope test needed that second probe. Its first version signed out as `web` using an **admin** session id and asserted the platform token survived — which passes whatever the filter says, since admin tokens live in `PlatformRefreshToken` and a `web` logout could never reach one. It stayed green with `appClientId` deleted from the production code: an assertion that cannot fail, inside the suite written to remove exactly that. It now uses `web` and `agent-desktop` rows in the *same* table, which is the claim `appClientId` actually makes. |
| **Fixed** | 2026-08-22, branch `agent/qa-verify-and-burndown` |
| **Active** | yes |

### REG-222 — The successful tenant activation path had never been observed

| | |
|---|---|
| **Bug class** | `unobserved-happy-path` |
| **Module** | `services/api/src/modules/tenant-control-plane`, `services/api/src/modules/auth` |
| **Bug record** | ITEM-0004 |
| **Root cause** | The commercial onboarding E2E of 2026-08-15 proved five activation **gates** and never reached a successful activation, because BUG-0015 stranded the test tenant with no owner. Its verdict recorded `TENANT_PROVISIONING = FAIL`. A gate fails loudly and is the easy half to test; the path through it, post-activation owner sign-in and the eight-tab verification were all unobserved. The end of the primary commercial journey had never been seen working. |
| **Regression test** | `services/api/test/tenant-activation.e2e-spec.ts` |
| **Scenario** | Seventeen tests over real HTTP against a real database, driven as a platform operator who signed in through `POST /api/admin/auth/login`. A tenant starting at `PENDING_SETUP` is refused activation while it has no address; its owner is refused a sign-in; the address is issued and activation succeeds; the tenant row reads `ACTIVE` with the operator’s reason; the same owner now signs in; the change is in the audit trail; all eight tenant tabs serve data; and no reachability blocker is left standing. |
| **Proven to fail without the fix** | Disabling the routing gate in `changeStatus` fails three tests — the refusal, the owner sign-in refusal, and the activation itself, which then reports a tenant activated without an address. |
| **Note** | The owner sign-in is asserted as a **pair**: refused before activation, accepted after, against the same account. Asserting only the second would pass on a build where a suspended workspace never locked anybody out, which is the half with the security consequence. The activation is read back from the row rather than from the response, because a handler that echoed the requested status would satisfy the response check. The suite also pins ITEM-0079 — a tenant reaches ACTIVE with the `modules` readiness blocker still standing, so the owner signs in to a workspace with nothing to open. |
| **Fixed** | 2026-08-22, branch `agent/qa-verify-and-burndown` |
| **Active** | yes |

### REG-223 — Exchange rate resolution ignored the effective date it was given

| | |
|---|---|
| **Bug class** | `parameter-accepted-and-ignored` |
| **Module** | `services/api/src/modules/tenant-settings` |
| **Bug record** | BUG-0668 |
| **Root cause** | `resolveExchangeRate` took an `effectiveDate` and never read it: all three lookups ordered by `updatedAt` and returned the newest row, so asking for the rate *as of* a date returned today’s. `ExchangeRateSnapshot` is effective-dated by design — `effectiveDate` required, `effectiveEndDate` nullable — and none of it was queried. `convertMoney` forwards its caller’s date, so a caller who supplied the correct date still got the wrong number. ESLint had reported the unused parameter for as long as the warning baseline existed, and nobody read the output; that is what ITEM-0042 was raised about. |
| **Regression test** | `services/api/src/modules/tenant-settings/exchange-rate-effective-date.spec.ts` |
| **Scenario** | Three consecutive rate windows — 3.60 for Jan–Mar, 3.70 for Apr–Jun, 3.80 from July open-ended. A lookup on a date in each window returns that window’s rate; the default still means "now"; a date no window covers is refused with the date in the message; and `convertMoney` carries its caller’s date through. |
| **Proven to fail without the fix** | Replacing the effective-date filter with `{}` fails five of the seven tests, including all three window lookups — before the fix every one of them returned 3.80. |
| **Note** | The suite asserts on the `where` clause as well as on the returned rate. A test that stubbed one row and checked the result would pass with the filter deleted, because the stub returns that row whatever is asked for — the same "assertion that cannot fail" shape REG-220 and REG-221 were written against. Not currently reachable in production: `convertMoney` has no callers. It was a trap set for the first one, and multi-currency payroll is the caller it was waiting for. |
| **Fixed** | 2026-08-22, branch `agent/qa-verify-and-burndown` |
| **Active** | yes |

### REG-224 — PATCH my-preferences never used its DTO

| | |
|---|---|
| **Bug class** | `declared-but-unwired-step` |
| **Module** | `services/api/src/modules/tenant-settings` |
| **Bug record** | BUG-0669 |
| **Root cause** | `UpdateMyPreferencesDto` was written with `@IsString`, `@MaxLength` and `@Matches` on all four fields and never referenced; the handler took `@Body() dto: Record<string, unknown>`, which gives the global ValidationPipe no metadata to validate against. Anybody auditing the controller would see a DTO with correct rules and move on. `normalizePreferences` is an allow-list of four keys so this was never mass assignment — the exposure was the values: unbounded strings persisted as sent, and an invalid timezone reaching `new Intl.DateTimeFormat` and surfacing as a 500 where 400 is the answer. |
| **Regression test** | `services/api/src/modules/tenant-settings/my-preferences-validation.spec.ts` |
| **Scenario** | The handler’s `@Body()` parameter type is `UpdateMyPreferencesDto`, read from `design:paramtypes`. A well-formed body and an empty body are accepted; an over-long timezone, a time format that is neither 12h nor 24h, a non-string where a string is required, and a field the DTO does not declare are each refused. |
| **Proven to fail without the fix** | The parameter-type assertion fails against the previous signature — which is the defect exactly, since every rule test would pass while the endpoint stayed open. |
| **Note** | Moving the class above the controller is not cosmetic: `design:paramtypes` metadata is evaluated when the controller class is defined, so a DTO declared after it sits in a temporal dead zone. `wiring-invariants.spec.ts` caught that within seconds — "Cannot access ‘UpdateMyPreferencesDto’ before initialization" — the second time this session that the runtime invariant was right where reading was not. |
| **Fixed** | 2026-08-22, branch `agent/qa-verify-and-burndown` |
| **Active** | yes |

### REG-225 — Two independent gates decided whether a plan could be bought

| | |
|---|---|
| **Bug class** | `two-sources-of-truth` |
| **Module** | `services/api/src/modules/billing`, `services/api/src/modules/super-admin` |
| **Bug record** | BUG-0223 |
| **Root cause** | `Plan` carried two independent answers to "may a customer buy this?". `isPublic` — a boolean defaulting to **true**, with no audit columns and no operator write path at all, changeable only by a seed or by hand in the database — and `publicationStatus` (DRAFT/PUBLISHED/ARCHIVED, with `publishedAt`/`archivedAt`, applied uniformly to plan, market and price). `commercial-offer.resolver.ts` already treated publication as the authority while `billing.service.ts` and the public plan reads still read the boolean. Two gates that can disagree is worse than either alone: a plan could be PUBLISHED and `isPublic: false` — visible in the offer, refused at checkout — or DRAFT and purchasable. Nothing detected either, because each gate was correct on its own terms. |
| **Regression test** | `services/api/src/modules/billing/one-self-service-gate.spec.ts` |
| **Scenario** | No gating read of `Plan.isPublic` exists in the three files that held one; the response still exposes an `isPublic` field **derived** from publication, because the landing site consumes it; and every remaining gate compares against `PUBLISHED`. |
| **Proven to fail without the fix** | Reintroducing `if (!planPrice.plan.isPublic)` at the checkout gate fails two of the five tests and names the file and line. |
| **Note** | Reads source rather than calling the service, deliberately: the defect is *the existence of a second gate*, not the behaviour of any one call, and a behavioural test would have to guess which of the eleven read sites somebody might reintroduce. Scoped to three files and to `Plan.isPublic` alone — the unrelated `IS_PUBLIC_KEY` route decorator and `isPublicSafeReason` share a prefix and are out of scope. Safe to land in one step because production was read first: all three plans are `isPublic: true` **and** `PUBLISHED`, so no plan changed purchasability. The column is still in the schema; dropping it is a contract-phase migration. |
| **Fixed** | 2026-08-22, branch `agent/qa-verify-and-burndown` |
| **Active** | yes |

### REG-226 — The lockfile could not be regenerated, so overrides were ignored

| | |
|---|---|
| **Bug class** | `lockfile-cannot-be-regenerated` |
| **Module** | `apps/admin`, `package-lock.json` |
| **Bug record** | BUG-0163 |
| **Root cause** | `@tiptap/react@3.29.2` declares two **optional peers** with caret ranges — `@tiptap/extension-floating-menu@"^3.29.2"` and `@tiptap/extension-bubble-menu@"^3.29.2"`. A caret resolves to the newest 3.x, which is `3.30.2`, and `3.30.2` of either declares a **hard** peer on `@tiptap/pm@"3.30.2"` while the project pins `@tiptap/pm@3.29.2`. So a from-scratch resolve failed with ERESOLVE, the committed lockfile papered over it, and `overrides` in the root manifest were read and then silently discarded — npm cannot apply an override while it cannot produce a tree. |
| **Regression test** | `.github/workflows/ci.yml` — `Lockfile regenerates` step |
| **Scenario** | `npm install --package-lock-only` from the manifests alone, with no lockfile and no `node_modules`, resolves without ERESOLVE. |
| **Proven to fail without the fix** | Removing either pin reproduces `Conflicting peer dependency: @tiptap/pm@3.30.2` in an isolated probe; removing both reproduces the original ERESOLVE. |
| **Note** | Pinning the two optional peers at the family version is the minimal fix — the alternative, moving all thirteen `@tiptap` packages to 3.30.x, changes an editor the admin app depends on for no benefit. The regenerated lockfile removed **76 packages, added 0, and changed 0 versions**: every removal is an orphan of the `node-gyp@9` chain that [[BUG-0052]] upgraded away from and could not prune, because pruning needs the regeneration this record was blocking. Verified by a real `npm ci` in an isolated copy of the manifests — 1622 packages installed, all six `@tiptap` packages at 3.29.2 — rather than by reading the diff. |
| **Fixed** | 2026-08-22, branch `agent/qa-verify-and-burndown` |
| **Active** | yes |

### REG-227 — The payment re-check path had no test at all

| | |
|---|---|
| **Bug class** | `untested-privileged-path` |
| **Module** | `services/api/src/modules/billing` |
| **Bug record** | ITEM-0076 |
| **Root cause** | The operator recovery path for an order whose Stripe webhook never arrived was written, wired to a controller, given an admin panel and mounted on the runtime record page — and had **no test of any kind**. No spec referenced `PaymentRecheckService` or `recheckCustomerPayment`. It is a path that can move an order to `PAID` and set a tenant being provisioned in motion, on an operator button press. |
| **Regression test** | `services/api/src/modules/billing/services/payment-recheck.service.spec.ts` |
| **Scenario** | Seven tests over the refusals rather than the happy path: an order Stripe says is unpaid is not advanced; an unreachable Stripe does not advance anything; a paid order advances **through `confirmPayment`**, the same call the webhook makes; every outcome is audited including "we looked and they had not paid"; a customer with no recheckable order is refused; the **newest** order is selected; and `ABANDONED` and `ACTIVATED` orders are not offered. |
| **Proven to fail without the fix** | Replacing `if (diagnosis.advanced)` with `if (true)` fails both refusal tests — the unpaid case and the unreachable-provider case. |
| **Note** | The first version of this spec stubbed `stripe.retrieveCheckoutSession`, a method the service does not call — the real path is `stripe.client.checkout.sessions.retrieve(id, { expand })`. Six of the seven tests passed over a service they never reached. It was caught because the seventh, the one asserting an advance actually happens, could not pass on a stub that returned nothing. A spec whose every test passes is not evidence that it ran the code. |
| **Fixed** | 2026-08-22, branch `agent/qa-verify-and-burndown` |
| **Active** | yes |

### REG-228 — Customer emails linked to the deployment host

| | |
|---|---|
| **Bug class** | `config-encoded-as-expected` |
| **Module** | `services/api`, Render service configuration |
| **Bug record** | BUG-0714 |
| **Root cause** | Four production environment variables. `WEB_APP_URL` was the `vercel.app` deployment host, so every activation, invitation, password-reset and sign-in link the API mails a customer pointed there; `API_BASE_URL` was plain HTTP beside a correct HTTPS `API_ORIGIN`; and the per-tenant subdomain rewrite never fired because it reads `WEB_APP_PROD_ROOT_DOMAIN` while `TENANT_BASE_DOMAIN` is what was set — two variables for one concept, where setting half is not an error today. |
| **Regression test** | `services/api/src/common/config/production-tenant-url.spec.ts` |
| **Scenario** | With the four values as production now holds them, a login and an activation URL both resolve to `{slug}.ws.dijipeople.com`, neither contains `vercel.app` or `onrender.com`, both are HTTPS, and the half-configured state — root domain absent — falls back to `app.dijipeople.com` rather than a deployment host. |
| **Proven to fail without the fix** | Every assertion fails against the previous configuration; the `never emits a deployment host` cases fail on `WEB_APP_URL` alone. |
| **Note** | The reason nothing caught this is in `tenant-url.config.spec.ts`: a passing test named *"keeps production single-host login URLs on the configured app host"* asserts exactly `https://diji-people-web.vercel.app/login`. It is a true statement about the function and it encoded the misconfiguration as the expected result, so the suite agreed with production and both were wrong together. This spec is separate on purpose — those tests describe the function across configurations, these describe the one configuration DijiPeople deploys. |
| **Fixed** | 2026-08-22, Render service `srv-d7js7fqqqhas739v4i7g` |
| **Active** | yes |

### REG-229 — A document that calls itself a draft was published anyway

| | |
|---|---|
| **Bug class** | `gate-answers-the-wrong-question` |
| **Module** | `services/api/src/modules/legal` |
| **Bug record** | BUG-0767 |
| **Root cause** | All ten legal documents were published to production on 2026-08-22 carrying a banner in their own body: *"Draft — not published, and not legal advice … It has not been reviewed by a lawyer … liability, indemnity, warranties and the dispute clauses are absent."* The privacy policy of a live product told its readers not to rely on it. Nothing refused, because `findUnfilledPlaceholders` was the only content gate and it asks whether the template was **filled in** — a different question from whether the result is **fit to publish**. The documents answered the first perfectly: complete prose, no `{{PLACEHOLDER}}` anywhere. A gate that asks the wrong question passes confidently. |
| **Regression test** | `services/api/src/modules/legal/draft-self-declaration.spec.ts` |
| **Scenario** | `findDraftSelfDeclarations` flags the literal banner the seeded documents carry, on three independent signals; the old placeholder gate returns empty for the same text, which is the diagnosis; a genuinely ready document passes both; a terms of service that merely *discusses* draft contracts is not refused; and `TODO`/`TBD`/`FIXME` are caught. |
| **Proven to fail without the fix** | Run against the **live published production text** rather than a fixture: `findUnfilledPlaceholders` returns `[]` while `findDraftSelfDeclarations` returns three signals. The guard also caught its own first version — the banner is markdown hard-wrapped inside a blockquote, so "not been reviewed by a
> lawyer" never matched the raw string; content is now flattened before matching. |
| **Note** | Phrases rather than a marker, deliberately. A `<!-- DRAFT -->` convention would be cleaner and would not have worked: the banner is prose a human wrote for other humans, and the next one will be too. The bare word "draft" is excluded — a published terms of service may legitimately discuss draft contracts, and refusing over that would be the false positive that gets the check deleted. |
| **Fixed** | 2026-08-23, branch `agent/qa-verify-and-burndown` |
| **Active** | yes |

### REG-230 — A launched market keeps the country code the catalog assigns it

| | |
|---|---|
| **Bug class** | `silent-catch-of-a-real-failure` |
| **Module** | `services/api/src/modules/super-admin` |
| **Bug record** | BUG-0792 |
| **Root cause** | `MarketCountry.countryCode` is unique globally, not per market. `GCC` claimed `QA` first, so creating the Qatar market with its countries nested inside `market.create` failed on that constraint — and the `catch` treated any unique violation as benign, so the market was created with no country row and no error. `ensureMarkets` then skipped it forever after, because it existed. The repair migration is guarded on the Qatar market existing and runs during `migrate deploy`, before the seed that creates it, so on exactly the databases needing repair it matched nothing. Production served a LAUNCHED, published, QAR-priced Qatar market that resolved for nobody. |
| **Regression test** | `services/api/src/modules/super-admin/commercial-bootstrap.reconcile.spec.ts` |
| **Scenario** | Seed a database where `GCC` holds `QA` and run the bootstrap → the country row moves to the `QA` market, and the move is reported in `warnings`. Seed one with no Qatar market at all → the market is created *before* its countries, so the clash cannot lose the market. Seed one already correct → no writes, no warnings. |
| **Proven to fail without the fix** | Restoring the `if (existing) continue;` early return fails two of the four cases. |
| **Note** | The silence is the lesson, not the constraint. A unique violation means "somebody else holds this", which is only benign when the holder is who you wanted — and here it never was. `ensureMarketCountries` now reports every move rather than repairing quietly, because a silent repair of a silent breakage is how this stayed invisible for weeks. The live repair runs through `npm run repair:market-countries` rather than `seed:commercial`: the latter also reconciles prices against `pricing.catalog.ts`, which disagrees with what production is selling (Qatar QAR 8/14/22 vs QAR 15/25/36), so fixing a join table would have halved live prices as a side effect. |
| **Fixed** | 2026-08-22, `agent/site-ux-and-admin-fixes` |
| **Active** | yes |

### REG-231 — Checkout quotes the market's currency, not the first one the API listed

| | |
|---|---|
| **Bug class** | `implicit-ordering-treated-as-a-decision` |
| **Module** | `apps/landing` |
| **Bug record** | BUG-0793 |
| **Root cause** | `/public/plans` is not market-scoped: it returns every active price in every currency any market publishes, ordered by `currency` ascending. `resolveSubscribeSelection` read `plan.prices[0]` in three branches, so "the price" meant "whichever currency sorts first" — QAR ahead of USD. `subscribe-form` then preferred that over the market currency resolved server-side, so `/` and `/plans` quoted one currency and `/subscribe` another. |
| **Regression test** | `apps/landing/lib/subscribe-selection.spec.ts` |
| **Scenario** | A plan carrying both QAR and USD prices, resolved for a USD market → currency is USD and the selected price is the USD one. A `planPriceId` naming the QAR price, opened from a USD market → the plan survives and the price is re-resolved in USD rather than the link being honoured or dropped. |
| **Proven to fail without the fix** | Every case in `describe("resolveSubscribeSelection — market currency")` returns QAR without the currency filter, because QAR sorts before USD. |
| **Note** | A single-currency fixture cannot fail this way, which is why the existing nine cases all passed throughout. The fixture has to carry two currencies *in the order the API returns them* for the defect to be reachable at all. |
| **Fixed** | 2026-08-22, `agent/site-ux-and-admin-fixes` |
| **Active** | yes |

### REG-232 — A record panel is mounted only on a tab that can be reached

| | |
|---|---|
| **Bug class** | `unreachable-ui-behind-a-passing-build` |
| **Module** | `apps/admin` |
| **Bug record** | BUG-0794 |
| **Root cause** | `RuntimeRecordPage` keeps a tab only if it has form fields, a related-records panel, a timeline, or an explicit `hasRuntimePanel` allowance. `planForms()` declares a `pricing` tab and assigns no fields to it, and there is no `pricing` relationship — so the tab was filtered out of the bar, while `PlanPriceManager` stayed mounted behind `activeTab === "pricing"`, a value nothing could select. `entitlements` had been added to the allowance when the identical thing happened to it; `pricing` was not. |
| **Regression test** | `apps/admin/lib/runtime/runtime-record-panels.spec.ts` |
| **Scenario** | Parse every `moduleKey === "x" && ... activeTab === "y"` panel guard out of `runtime-record-page.tsx`, and assert each lands on a tab that survives the filter — via fields, a relationship, or by being named in the `hasRuntimePanel` expression. |
| **Proven to fail without the fix** | Restoring `(moduleKey === "plans" && tab.key === "entitlements")` fails two cases. |
| **Note** | Derived from the file rather than restating its list, so a panel added tomorrow without an allowance fails here rather than in somebody's browser. The symptom reached us as "where did the price configuration go from the Plan module" — the mildest way this class of defect gets found, and only because a person went looking for something they knew existed. |
| **Fixed** | 2026-08-22, `agent/site-ux-and-admin-fixes` |
| **Active** | yes |

### REG-233 — A column added to a module becomes visible to operators who saved table state

| | |
|---|---|
| **Bug class** | `stale-preference-shadows-the-current-definition` |
| **Module** | `apps/admin` |
| **Bug record** | BUG-0795 |
| **Root cause** | Saved table state was reapplied verbatim: `visibleColumns` from the preference became the visible set outright, so a column added to a module afterwards was absent from it and therefore hidden — permanently, silently, and only for the operators who use the screen enough to have saved anything. `normalizeColumnOrder` then appended unknown columns to the far right, so a column the definition puts first arrived last. |
| **Regression test** | `apps/admin/lib/runtime/column-preferences.spec.ts` |
| **Scenario** | A saved state that predates a column → that column is visible, at its definition position. A column present in the saved order but absent from the saved visible set → stays hidden, because that is a decision. A saved state with no `columnOrder` at all → definition visibility, since the two cases cannot be told apart. |
| **Proven to fail without the fix** | The old three-line `normalizeColumnOrder` returns `["status","createdAt","name"]` where the definition order is `["name","status","createdAt"]`; the old verbatim `visibleColumns` drops every new column. |
| **Note** | `columnOrder` is what makes this recoverable — it lists every column the saved state knew about, hidden ones included, so "never offered" and "deliberately turned off" are distinguishable. Without it the fix would have to choose between ignoring preferences and ignoring the module. |
| **Fixed** | 2026-08-22, `agent/site-ux-and-admin-fixes` |
| **Active** | yes |

### REG-234 — A list view filters on a field the list payload actually returns

| | |
|---|---|
| **Bug class** | `view-filters-on-an-absent-field` |
| **Module** | `services/api/src/modules/super-admin` |
| **Bug record** | BUG-0796 |
| **Root cause** | `PLATFORM_MODULE_VIEW_RULES` filters the "Created by me" view on `createdById`, and neither `mapTenantSummary` nor `mapPlan` returned it — only the *detail* mappers did. `readPath` returned `undefined`, which never equals the operator's id, so the tab was empty for everyone, always, on both Tenants and Plans. |
| **Regression test** | `apps/admin/lib/runtime/platform-module-capabilities.spec.ts` and the tenant list columns exercised by `apps/admin/lib/runtime/tenant-runtime-definition.spec.ts` |
| **Scenario** | For every module offering a personal view, the field that view filters on is present in the list payload the module's `apiBase` returns. |
| **Proven to fail without the fix** | Removing `createdById` from `mapTenantSummary` leaves the view rule pointing at a field no list row carries. |
| **Note** | The same shape as the "Active" view that matched a status a module never used — a control that looks functional and selects nothing. The registry comment warning about exactly this predates both, which is the useful part: knowing the class of defect did not stop the next instance. |
| **Fixed** | 2026-08-22, `agent/site-ux-and-admin-fixes` |
| **Active** | yes |

### REG-235 — A browser payload carries only properties its DTO declares

| | |
|---|---|
| **Bug class** | `client-payload-drifts-from-its-dto` |
| **Module** | `apps/admin`, `services/api/src/modules/super-admin` |
| **Bug record** | BUG-0877 |
| **Root cause** | `PlanPriceManager` built one payload for both price endpoints and included `syncToStripe`, which `CreatePlanPriceDto` declares and `UpdatePlanPriceDto` does not. The global `ValidationPipe` runs with `forbidNonWhitelisted: true`, so creating a price worked and editing one returned 400 `property syncToStripe should not exist` — every time, for every field. |
| **Regression test** | `services/api/src/modules/super-admin/plan-price-dto-contract.spec.ts` and `apps/admin/lib/runtime/plan-price-payload.spec.ts` |
| **Scenario** | Run the real validator over the exact create and update payload shapes with `forbidNonWhitelisted: true`; both pass. Add `syncToStripe` to the update body and exactly that property is rejected. Separately, parse the component's payload builders and assert every key is declared by the DTO that receives it. |
| **Proven to fail without the fix** | Restoring `syncToStripe` to the shared payload builder fails two cases in the admin spec. |
| **Note** | The lesson is not the property, it is the reachability. This defect had existed as long as the panel had, and nobody could hit it because the Pricing tab was filtered out of the record page (REG-232 / BUG-0794). Restoring the tab made the screen reachable and this the first thing an operator met. A test that a tab *renders* says nothing about whether the thing behind it *works* — the two specs here are the pair that was missing, one per side of a contract that spans two workspaces and is held together by nothing the compiler can see. |
| **Fixed** | 2026-08-23 |
| **Active** | yes |

### REG-236 — A flat price bills one subscription, not one seat above capacity

| | |
|---|---|
| **Bug class** | `divergent-duplicate-guard` |
| **Module** | `services/api/src/modules/billing` |
| **Bug record** | BUG-0901 |
| **Root cause** | The rule "how many units of `unitAmount` does this seat count bill" was written twice. `billing-seat-pricing.ts` branched on `billingModel` and was right; `SubscriptionOrderService` open-coded `seats - includedSeats` for every model. The catalogue's Starter FLAT price includes 25 seats and the wizard opens on a team size of 25, so the order priced at `12000 × (25 - 25) = 0` while Stripe — quoted the flat price with quantity 1 — charged 12,000 PKR. A PAID order recorded no revenue. |
| **Regression test** | `services/api/src/modules/billing/billing-seat-pricing.spec.ts` |
| **Scenario** | A FLAT price bills exactly one unit at, below and above its included capacity, and the figure agrees with `calculateSeatPricing().estimatedMonthlyCharge`; a PER_SEAT price still bills per seat. |
| **Proven to fail without the fix** | Replacing `resolveBillableSeats` with the old per-seat expression fails two of the three tests. |
| **Note** | Three call sites needed this rule and two had it right. The wrong one was the only one that wrote to the database, which is why the disagreement was invisible until a real order was read back and compared to the Stripe session. |
| **Fixed** | 2026-08-23, `agent/landing-e2e-go-live` |
| **Active** | yes |

### REG-237 — Tenant RBAC bootstrap writes a set as a set

| | |
|---|---|
| **Bug class** | `unbounded-render` |
| **Module** | `services/api/src/modules/permissions` |
| **Bug record** | BUG-0900 |
| **Root cause** | `bootstrapTenantRbac` wrote a tenant's **6,345** role-privilege rows with one `upsert` each, sequentially, inside the caller's interactive transaction. Prisma's default interactive transaction timeout is 5,000 ms, so self-service provisioning failed with `A query cannot be executed on an expired transaction … 5001 ms passed` *after* the card was charged; the outbox retried eight times and marked `PROVISIONING_REQUESTED` FAILED. The sibling `rolePermission` block in the same method already used a single `createMany`. |
| **Regression test** | `e2e/tests/landing-checkout-provisioning.spec.ts` |
| **Scenario** | Provisioning a tenant from a paid order completes within the transaction budget and the outbox event reaches `PROCESSED`. |
| **Proven to fail without the fix** | Observed directly: the same journey failed on the timeout before the change and succeeded after it, on the same machine. |
| **Note** | Timing-dependent, so it passed whenever the machine was fast enough. The row count scales with `SYSTEM_ROLE_PRIVILEGES` × system roles, so it was getting worse with every entity added to the matrix. |
| **Fixed** | 2026-08-23, `agent/landing-e2e-go-live` |
| **Active** | yes |

### REG-238 — A provisioned workspace is marked ready, and its URL is handed back

| | |
|---|---|
| **Bug class** | `declared-but-unwired-step` |
| **Module** | `services/api/src/modules/super-admin` |
| **Bug record** | BUG-0902 |
| **Root cause** | `OrderActivationService.markTenantReady` was defined once and called from nowhere in the repository, and `OrderActivationService` was not exported from `BillingModule`. `getOnboardingStatus` derives both the final "Finishing setup" step and the workspace link from `Tenant.readinessStatus`, so every tenant ever provisioned stayed `NOT_READY`: the buyer's progress page could never finish and never showed the address they had paid for. |
| **Regression test** | `e2e/tests/landing-checkout-provisioning.spec.ts` |
| **Scenario** | After a completed purchase, `GET /public/onboarding/:id/status` returns `state: READY`, all four steps `DONE`, and a `workspace` object carrying `hostname` and `url`. |
| **Proven to fail without the fix** | Two tenants provisioned `ACTIVE` in this run sat at `readinessStatus = NOT_READY` with `workspace: null` until the call site was added. |
| **Note** | The handler's own comment said "the customer is about to be told it is ready". Nothing told them. Same shape as the missing `PROVISIONING_REQUESTED` consumer documented at the top of that same file — the work was done and the last statement of it was not. |
| **Fixed** | 2026-08-23, `agent/landing-e2e-go-live` |
| **Active** | yes |

### REG-239 — An unknown dynamic slug returns a real 404, not a streamed 200

| | |
|---|---|
| **Bug class** | `silent-degradation` |
| **Module** | `apps/landing` |
| **Bug record** | BUG-0907 |
| **Root cause** | `apps/landing/app/loading.tsx` puts a Suspense boundary above every route, so Next flushes the shell — and commits HTTP 200 — before the dynamic segment runs. The `notFound()` already written in `legal/[slug]/page.tsx` could therefore change neither the status nor, in practice, the rendered output: `/legal/anything` answered `200 OK` and sat on the loading fallback forever. A soft 404 a crawler indexes as a real page and a visitor reads as a hang. |
| **Regression test** | `e2e/tests/landing-public-surface.spec.ts` |
| **Scenario** | `/legal/<unknown>` returns 404 and renders the not-found page; the ten real slugs still return 200 with their own titles. |
| **Proven to fail without the fix** | Run against production, which still carries the defect: the test fails there and passes against the fixed build. Root cause additionally established by experiment — removing `app/loading.tsx` alone turns the same URL into a 404. |
| **Note** | The page said the right thing and could not deliver it. Worth remembering as a property of streaming rather than of this route: any `notFound()` beneath a route-level `loading.tsx` has the same problem, so a static param list plus `dynamicParams = false` is the reliable way to refuse an unknown segment. |
| **Fixed** | 2026-08-23, `agent/landing-e2e-go-live` |
| **Active** | yes |

### REG-240 — A refused CORS origin is a decision, not a server error

| | |
|---|---|
| **Bug class** | `silent-degradation` |
| **Module** | `services/api/src/config` |
| **Bug record** | BUG-0976 |
| **Root cause** | `buildCorsOptions` refused an unlisted origin with `callback(new Error(...), false)`. The `cors` middleware treats the first argument as an error channel, not a reason, so it rethrew and `HttpExceptionFilter` rendered `500 SYSTEM_UNEXPECTED_ERROR` — then persisted a row through `ErrorLogsService`. Any unauthenticated caller could grow the production error-log table indefinitely by varying one header, and real 500s were buried under the access control working correctly. |
| **Regression test** | `services/api/src/config/cors-options.spec.ts` |
| **Scenario** | An allowed origin is permitted and a missing Origin is permitted; `http://localhost:3001`, `https://evil.example` and `not-a-url` are each refused with `allow=false` and **no Error** handed to the callback. |
| **Proven to fail without the fix** | Restoring `callback(new Error(...), false)` fails 3 of the 5 cases. Independently observed on production: the same endpoint returned 200 with no Origin and 500 with `Origin: http://localhost:3001`. |
| **Note** | Found by accident. The ITEM-0086 smoke checks send `Origin` on every request, so they reported 500 where a plain fetch reported 200 — and the discrepancy was the product, not the script. A test that happens to exercise a path nothing else does is worth more than its stated purpose. |
| **Fixed** | 2026-08-23, `agent/release-landing-e2e` |
| **Active** | yes |

### REG-241 — One runtime module, one shape for `features`

| | |
|---|---|
| **Bug class** | `contract-drift` |
| **Module** | `services/api/src/modules/platform-runtime`, `apps/admin` |
| **Bug record** | BUG-0994 |
| **Root cause** | `GET /platform-runtime/plans/:id` returned raw `PlanFeature` rows while `PATCH` on the same module returned `mapPlan`'s filtered key array. The record page holds `form.values` from whichever response arrived last and read only the row shape, so `item.featureKey` was `undefined` over strings and the whole entitlement set silently became `[]` after any save. `updatePlan` applies `featureKeys` as `deleteMany` + `create`, so the next save from that blanked state deleted every entitlement on a plan live tenants were subscribed to. |
| **Regression test** | `services/api/src/modules/platform-runtime/plan-record-shape.spec.ts`, `apps/admin/lib/runtime/plan-entitlement-keys.spec.ts` |
| **Scenario** | The runtime GET returns `features` as filtered keys, identical to the PATCH shape, and omits a disabled row. The client helper reads both shapes, drops a disabled row, keeps a bare key, and returns `[]` only for input it genuinely cannot read. |
| **Proven to fail without the fix** | Restoring `features: item.features` in `findGeneric` fails both API cases. The client case asserts a non-empty result over a `string[]`, which the previous derivation could not produce. |
| **Note** | The silence is the lesson. A shape mismatch that threw would have been found in a day; this one mapped a missing property to `""`, filtered it out, and produced a well-formed empty array that the API then honoured as an instruction. Any derivation that can turn "I did not understand this" into "the answer is none" should be written so it cannot. |
| **Fixed** | 2026-08-23, `agent/plan-pricing-admin-ux` |
| **Active** | yes |

### REG-242 — A stale Stripe product id must not brick a plan's pricing

| | |
|---|---|
| **Bug class** | `partial-error-handling` |
| **Module** | `services/api/src/modules/billing`, `services/api/src/modules/super-admin` |
| **Bug record** | BUG-0995 |
| **Root cause** | `resolveOrCreateProduct` handled a *deleted* Stripe product, which resolves to a stub carrying `deleted: true`, but not a *missing* one, for which `products.retrieve` throws `resource_missing`. The throw escaped, so the "orCreate" half never ran. Compounding it, the caller persisted a new product id only when the stored one was empty, so even after a replacement was created the plan kept pointing at the dead id — leaking a Stripe product per attempt and failing again next time. No screen could clear the id, so the plan could not be priced from Admin at all. |
| **Regression test** | `services/api/src/modules/billing/stripe-product-resolution.spec.ts` |
| **Scenario** | A missing product and a deleted product each produce a replacement; an existing product is reused with no create call; a `StripeAuthenticationError` still raises and creates nothing. |
| **Proven to fail without the fix** | Replacing the guard with `if (true) throw error` fails the missing-product case. Independently reported from production with the full 500 and stack. |
| **Note** | Two failure modes of the same external call looked alike and were not. The fourth case in the spec is the important one: swallowing every error here would mint duplicate Stripe products during an outage or on a bad key, which is worse than the failure and silent. |
| **Fixed** | 2026-08-23, `agent/plan-pricing-admin-ux` |
| **Active** | yes |

### REG-243 — A forged X-Forwarded-Host must not select a tenant workspace

| | |
|---|---|
| **Bug class** | `unsafe-client-trust` |
| **Module** | `apps/web`, `packages/config` |
| **Bug record** | ITEM-0044 |
| **Root cause** | `apps/web/proxy.ts` resolved the request hostname as `x-forwarded-host ?? host`, preferring the forwarded header unconditionally in every environment. The hostname is the entire workspace routing decision — it selects the tenant, its branding, and the origin the browser scopes session cookies to — so any caller able to reach the Next.js server without a sanitising edge could name a workspace it had not arrived on. The API had applied a trusted-proxy rule since `request-hostname.ts` was written; the tenant web app never did, and `docs/architecture/workspace-routing-and-domains.md` described the rule as a property of the system while citing only the API's spec. |
| **Regression test** | `apps/web/lib/forwarded-host.spec.ts`, `packages/config/forwarded-host.test.js` |
| **Scenario** | A request carrying `Host: app.internal` and `X-Forwarded-Host: maseer.dijipeople.com`, with neither `TRUST_PROXY_HEADERS` nor a recognised platform variable set, classifies as `CANDIDATE` with no slug — while the same hostname in `Host` classifies as `WORKSPACE_HOST`. Behind a declared proxy (`VERCEL=1`, or `TRUST_PROXY_HEADERS=true`) the forwarded host still wins, and `TRUST_PROXY_HEADERS=false` overrides the platform inference. |
| **Proven to fail without the fix** | Restoring `request.headers.get("x-forwarded-host") ?? request.headers.get("host")` in `proxy.ts` fails the two call-site cases; 9 of 11 still pass, which is the point of having them. |
| **Note** | Two lessons. First, the resolver tests alone would not have caught a reverted call site — `proxy.ts` is not importable under the app's jest config — so the suite asserts the call site from source, the same shape as `forwarded-headers.invariant.spec.ts` and for the same reason. Second, the trust rule now has one implementation in `packages/config/forwarded-host.js` rather than three; the API's own `proxy-trust.ts` already carried the argument for why ("it is one question, so it has one answer") and a third copy in `apps/web` would have been the drift it warned about. |
| **Fixed** | 2026-08-24, `agent/session-registry-closeout` |
| **Active** | yes |

### REG-244 — Seeded legal copy must be publishable, or the deploy dies

| | |
|---|---|
| **Bug class** | `doc-code-drift` |
| **Module** | `services/api/prisma/seed-legal.ts`, `services/api/src/modules/legal` |
| **Bug record** | BUG-0899, BUG-0906 |
| **Root cause** | `seed-legal.ts` wrote a `REVIEW_BANNER` reading "Draft — not published, and not legal advice … It has not been reviewed by a lawyer" into all ten documents on every run. `legal:publish --confirm` refuses to publish a document whose own text declares it a draft, and exits `2` when any document is skipped. Both scripts sit in Render's `preDeployCommand` chain, so the seed guaranteed the publish step would fail and the deploy would abort. The two were individually correct and jointly impossible — neither file was wrong on its own terms, which is why it survived review. |
| **Regression test** | `services/api/src/modules/legal/seed-legal-publishable.spec.ts`, with `draft-self-declaration.spec.ts` and `services/api/test/legal-seed.e2e-spec.ts` |
| **Scenario** | Every document `seed-legal.ts` emits is fed to the same draft self-declaration predicate `legal:publish` uses. All ten must be publishable. Restoring the review banner to any one of them fails the suite — which is the deploy failing in a test instead of in production. |
| **Proven to fail without the fix** | The suite was written against the pre-fix seed and failed on all ten documents; `draft-self-declaration.spec.ts` additionally had an assertion pinning the seed as *still* declaring drafts, which had to be flipped in `944a2d00`. |
| **Note** | The lesson is not "check the copy". It is that a **release chain of independently-correct steps can still be jointly impossible**, and nothing tested the chain as a chain. The deploy gate was the first thing to run both scripts together, and it did so in production. This is also why the record sat at `PRODUCT_DECISION` for a day: the fix genuinely needed the owner to supply real legal text, and no agent could have written it. |
| **Fixed** | 2026-08-23, `2852855e`, released in PR #42 |
| **Active** | yes |

### REG-245 — A Stripe webhook secret that is missing or the wrong kind of key

| | |
|---|---|
| **Bug class** | `silent-config-fallback` |
| **Module** | `scripts/smoke-deployment.mjs`, `services/api/src/modules/billing` |
| **Bug record** | BUG-0989 |
| **Root cause** | `STRIPE_WEBHOOK_SECRET` on the production service was not the signing secret of the endpoint delivering to it, so `constructEvent` threw on every delivery and the handler returned `400 VALIDATION_FAILED`. A Stripe webhook is the only thing that tells the platform a payment succeeded, so a customer could pay and no workspace would ever be built. Nothing in the deployment asserted the variable was set, and nothing alerted on the failure ratio — the platform recorded a 400 nobody read, Stripe recorded a failure on its own side, and the order sat awaiting payment. Three facts, no connection between them. |
| **Regression test** | `scripts/smoke-deployment.mjs` — the "Stripe webhook secret is configured" check |
| **Scenario** | With `SMOKE_REQUIRE_STRIPE_WEBHOOK_SECRET=1` and no `STRIPE_WEBHOOK_SECRET`, the suite fails and names the Stripe **Resend** step. With an API key in the variable instead of a signing secret it also fails, on the `whsec_` prefix. With a well-formed secret it passes. Without the require flag and with no secret in the process it *skips*, so a developer running the suite from a laptop is not told their machine is a broken deployment. |
| **Proven to fail without the fix** | Executed 2026-08-24, all four branches: unset-and-required → `not ok`; `sk_test_…` → `not ok` on the prefix; `whsec_…` → `ok`; absent-and-not-required → skipped with the reason printed. |
| **Note** | **This check deliberately cannot prove the secret is correct**, and that limitation is the interesting part. A request carrying a deliberately-invalid signature is rejected whether the configured secret matches the endpoint or not — which is precisely why the probe used to diagnose BUG-0989 could exonerate the code and could not confirm the fix. Only Stripe, replaying a genuinely signed delivery, answers that. So the check proves the cheaper half (a secret exists, and is the right kind of thing) and its failure message names the one action that settles the rest. A check that reports a problem it cannot finish diagnosing should say who can. The expensive half is [[ITEM-0078]]; the operator-facing gap that let this reach production is [[ITEM-0094]]. |
| **Fixed** | 2026-08-24, `agent/record-state-reconciliation` |
| **Active** | yes |

### REG-246 — An invoice whose subscription moved to `parent.subscription_details`

| | |
|---|---|
| **Bug class** | `doc-code-drift` |
| **Module** | `services/api/src/modules/billing` |
| **Bug record** | BUG-1128 |
| **Root cause** | `resolveInvoiceContext` read `invoice.subscription` and `invoice.metadata`. From Stripe API version `2026-07-29.dahlia` both moved to `invoice.parent.subscription_details`, and the invoice's own `metadata` arrives `{}`. All four resolution routes therefore missed and the handler threw `400` at a real paid invoice. The deeper cause is a **version skew nothing asserted**: `STRIPE_API_VERSION` pins outbound calls only, while Stripe renders events at the version configured on the endpoint — so the handler was written against one shape and exercised against another, and a dashboard dropdown nobody deployed could move the field. |
| **Regression test** | `services/api/src/modules/billing/invoice-subscription-resolution.spec.ts` |
| **Scenario** | The exact `dahlia` payload that failed in production (`evt_1U7WppHSlnE5ArNF2BykDaya`, PKR 12,000, `status: paid`) resolves to `sub_1U7WpoHSlnE5ArNFxsF2O6mA` and to metadata carrying `subscriptionOrderId` and `customerAccountId`. The legacy `clover` shape still resolves. Where both are present the parent wins; where neither is, the answer is `null` rather than a throw, because a one-off invoice legitimately has no subscription. |
| **Proven to fail without the fix** | Executed 2026-08-24: reverting both helpers to the flat-field-only behaviour fails **6 of 10** cases. The four that still pass are the legacy-shape and null cases — which is the point of keeping them. |
| **Note** | **Both shapes are asserted deliberately, and that is the lesson.** The instinct on finding a renamed field is to follow the rename; doing only that would have let the legacy path rot silently and produced the identical defect on the next version bump, in the other direction. The metadata helper merges rather than replaces for the same reason — an invoice may carry its own metadata *and* belong to a subscription carrying more, so they are not alternatives in principle. What remains uncovered is the skew itself: nothing yet asserts that the pinned version and the endpoint's version agree, and until something does, this class recurs on any field Stripe relocates. `payment_intent` on the same type is the next candidate. |
| **Fixed** | 2026-08-24, `agent/record-state-reconciliation` |
| **Active** | yes |

### REG-247 — Superseding a plan price must use the key the database uses

| | |
|---|---|
| **Bug class** | `divergent-duplicate-guard` |
| **Module** | `services/api/src/modules/super-admin` |
| **Bug record** | BUG-1133 |
| **Root cause** | `createPlanPrice` and `updatePlanPrice` deactivated siblings on `{planId, billingCycle, currency}` while the partial unique index is `(planId, marketId, billingCycle, currency, billingModel) NULLS NOT DISTINCT WHERE isActive`. Deactivating on a **narrower** key than the one defining a slot does not resolve a conflict — it destroys rows that were never in conflict. Saving a PER_SEAT price retired the FLAT price beside it, and with no `marketId` filter it reached across every market. Nine of Starter's twelve production prices were lost this way, silently: `updateMany` returns a count nobody reads. |
| **Regression test** | `services/api/src/modules/super-admin/plan-price-supersede-scope.spec.ts` |
| **Scenario** | The column list is read **out of the migration** and every `planPrice.updateMany` that sets `isActive: false` must constrain all of them. Object shorthand (`planId,`) counts the same as an explicit value (`marketId: null`) — the question is whether the column narrows the query at all. A fourth case pins that each supersede stays confined to `isActive: true`, because widening the key is only safe while the query remains as partial as the index. |
| **Proven to fail without the fix** | Executed 2026-08-24: restoring either `where` to its three-column form fails the suite. |
| **Note** | **This was predicted and not tested for.** [[TASK-0018]] assumption A-06 is recorded at LOW confidence saying a fake Prisma client "cannot enforce the partial unique index … Disagreeing with that index is exactly the root cause of BUG-0030". The risk was written down, accepted, and left uncovered — so the lesson is not "add a test", it is that **an assumption recorded as LOW confidence with high impact is a test that has not been written yet**. The test asserts source against migration rather than behaviour through Prisma, deliberately: the defect is a disagreement between two declarations, and comparing the declarations is the most direct proof available. It also cannot drift — change the index and the expectation changes with it. |
| **Fixed** | 2026-08-24, `agent/record-state-reconciliation` |
| **Active** | yes |

### REG-248 — A Stripe price id that no longer resolves

| | |
|---|---|
| **Bug class** | `silent-config-fallback` |
| **Module** | `services/api/src/modules/billing` |
| **Bug record** | BUG-1134 |
| **Root cause** | `verifyRecurringPrice` called `prices.retrieve` bare, so a `stripePriceId` naming a price absent from the connected Stripe account threw out of the request as a 500. The operator had no way to clear the dead id, so the price became uneditable. The id's prefix showed it came from a different account or sandbox entirely. |
| **Regression test** | `services/api/src/modules/billing/stripe-price-resolution.spec.ts` |
| **Scenario** | A `resource_missing` from `prices.retrieve` returns `valid: false` with a reason naming the price and telling the operator to re-sync, and reports the runtime mode rather than inventing a `livemode` for a price that is gone. A `StripeAuthenticationError` still propagates. A price that exists verifies unchanged. |
| **Proven to fail without the fix** | Executed 2026-08-24 against the production stack trace, reproduced with the real `StripeInvalidRequestError` shape and code. |
| **Note** | **The counterpart of `stripe-product-resolution.spec.ts`, and they should be read together.** BUG-0995 fixed the product path and left the price call eighty lines away bare — fixing one half of a symmetry is how the second half survives to be found in production. The asymmetry that remains is deliberate: the product path auto-creates a replacement, this one does not, because a price determines what customers are charged and minting one behind an operator's back is a pricing change, not a recovery. Note also that this bug was *limiting* [[BUG-1133]]'s blast radius — fixing it alone would have made that data loss easier to trigger, which is why the two landed together. |
| **Fixed** | 2026-08-24, `agent/record-state-reconciliation` |
| **Active** | yes |

### REG-249 — MAIN_CHANGE_STATUS must not blame this task for another session's merge

| | |
|---|---|
| **Bug class** | `comment-without-a-constraint` |
| **Module** | `scripts` |
| **Bug record** | BUG-1203 |
| **Root cause** | `MAIN_CHANGE_STATUS` is decided by containment — does `origin/main` contain this task's commits — so it rests entirely on which commits are called "this task's". `TASK_SHA` fell back to HEAD when no explicit task ref was given. HEAD is the task branch in a task worktree and is fine there; in the primary checkout HEAD is `develop`, which any release merges into `main`, so HEAD becomes an ancestor of `origin/main` and every task audited from that checkout is blamed for somebody else's merge. It fires hardest at the end of a task, once the task branch is deleted and the flag can no longer be passed. |
| **Regression test** | `scripts/task-sha-ref.test.mjs` |
| **Scenario** | Seven cases over the extracted decision in `scripts/lib/task-sha-ref.mjs`. Standing on the integration branch and standing on the production branch must both attribute nothing; a task worktree and a detached checkout must still attribute HEAD; an explicit task ref must win even on a shared branch, because a RELEASE task is the one kind that legitimately reports CHANGED_BY_THIS_TASK; an unreadable branch name must attribute nothing rather than guess. The last case uses non-default branch names, because the guard has to follow the resolved target — which is read from origin/HEAD, not hardcoded — and comparing against a literal main would silently unprotect a repository that renamed it. |
| **Proven to fail without the fix** | Executed 2026-08-25. Removing the integration-branch guard fails 2 cases; removing the explicit-ref short-circuit fails 1. End to end, the same checkout and baseline reported CHANGED_BY_THIS_TASK before and UNTOUCHED after, while an explicit ref pointing at a commit genuinely on origin/main still produced the blocker. |
| **Note** | **The logic was already right, and its comment already described this exact false positive** — that the first implementation "fired on its own first real run, for a task that had not touched main at all", and that "a production-safety field that cries wolf when a colleague merges is a field people learn to ignore". A fallback added later walked back into it. The lesson is not about branch names: a long correct comment guarding an untested decision is a defect waiting for its second author, and the fix that matters here is that the decision is now a testable unit rather than an inline expression. |
| **Fixed** | 2026-08-25, `agent/repo-health-task-sha` |
| **Active** | yes |

### REG-250 — A drift check must not fire when nothing drifted

| | |
|---|---|
| **Bug class** | `check-that-cries-wolf` |
| **Module** | `scripts` |
| **Bug record** | BUG-1208 |
| **Root cause** | `generate-component-index.mjs --check` compared bytes. The generator writes `\n`; Git checks the file out as `\r\n` on Windows. So it reported every line of an untouched index as drifted in every Windows worktree, while passing in CI, which runs on Linux. The provenance stamp was already excluded from the comparison for the same underlying reason — it changes on every commit — so the defect was an incomplete idea rather than a missing one. |
| **Regression test** | `scripts/index-drift.test.mjs` |
| **Scenario** | Seven cases over `scripts/lib/index-drift.mjs`. The same content in two line endings must compare equal, and symmetrically; a changed provenance stamp must not count as drift; the realistic combination — a CRLF checkout from an older commit — must not either. Balanced against three cases in the opposite direction, because normalising too much produces a check that always passes, which is indistinguishable from having no check while looking like one: a changed summary is a drift, a changed row is a drift even across line endings, and a missing committed file is a drift rather than a match. A last case asserts the body survives normalisation untouched, to stop a future tidying pass quietly widening what counts as equal. |
| **Proven to fail without the fix** | Executed 2026-08-25. Deleting the line-ending normalisation fails 2 cases; making the comparison always-equal fails 4. The first attempt at this mutation silently failed to apply and the suite stayed green — the mutation was re-run and confirmed applied before the result was believed. |
| **Note** | Found on the first fresh worktree created after the generator shipped, which is the only reason it was caught quickly: CI could never have found it, because the failure requires a checkout the runner does not produce. **A check whose result depends on the platform is not one check but two, and only one of them was ever run.** |
| **Fixed** | 2026-08-25, `agent/repo-health-task-sha` |
| **Active** | yes |

### REG-251 — An inline bootstrap script in `<head>`, hydrated against an extension's

| | |
|---|---|
| **Bug class** | `divergent-duplicate-guard` |
| **Module** | `apps/admin` |
| **Bug record** | BUG-1261 |
| **Root cause** | The theme bootstrap REG-198 added has to be inline and blocking, which is right and unchanged. It was put inside an explicit `<head>` element, which is the intuitive placement and the wrong one: React reconciles `<head>` positionally, and browser extensions insert their own `<script>` at the top of it before React loads — so React hydrated our inline script against `src="chrome-extension://…"` and reported a mismatch on every full console load. `apps/web` had already met this and moved its identical bootstrap to the first child of `<body>`, with the reason in a comment. The comment constrained the file it was in and nothing else. |
| **Regression test** | `apps/admin/lib/console-theme-bootstrap.spec.ts` |
| **Scenario** | The root layout renders no `<head>` element at all, the bootstrap `<script>` is the first thing inside `<body>`, and it precedes `{children}`. `<body>` carries `suppressHydrationWarning`, because extensions stamp attributes there too and that is not a mismatch this app can prevent. The five REG-198 assertions are unchanged around them — the placement must not be fixed by giving up the pre-paint theme. |
| **Proven to fail without the fix** | Executed 2026-08-25. Putting the script back inside `<head>` fails 2 of the 10 cases. Confirmed end to end in a real Chromium against `next dev` on the same server, with an extension-equivalent node inserted at `document_start`: the `<head>` placement logged the hydration error from the report, the `<body>` placement logged none, and with `dp-admin-theme=dark` the fixed layout still resolved `data-admin-scheme="dark"` and painted `rgb(11, 18, 32)`. |
| **Note** | **A rule that exists only as a comment in the app that learned it will be re-broken by the next app.** Both frontends render the same kind of pre-paint bootstrap, and the second one was written after the first had already paid for this. The spec is where the rule belongs, because a spec is the only form of a lesson that fails when someone disagrees with it. Note also what the fix costs: an inline `<script>` inside a React component draws a dev-only advisory that scripts rendered on the client are never executed. That is correct and harmless here — the script runs during document parse, and client navigations are `ConsolePreferencesApplier`'s job — and it is an info-level message, not the error it replaced. |
| **Fixed** | 2026-08-25, `agent/admin-theme-bootstrap-hydration` |
| **Active** | yes |

### REG-252 — An annual price quoted as a monthly charge

| | |
|---|---|
| **Bug class** | `doc-code-drift` |
| **Module** | `apps/landing` |
| **Bug record** | BUG-1302 |
| **Root cause** | The seat-total estimate on `/subscribe` was built inline in JSX and ended in the literal string `per month.` for every per-seat price. `selectedPrice` carries both `billingCycle` and `billingInterval`; neither was consulted. The string was written when only monthly per-seat prices existed and was not revisited when annual ones became sellable, so one branch came to serve two cycles. `formatBillingUnit`, ten lines away in the same module, had always branched on `billingCycle` correctly — the codebase already knew the rule and this line did not use it. |
| **Regression test** | `apps/landing/lib/plans.spec.ts` (the formatSeatTotalEstimate suite) |
| **Scenario** | Six cases over the extracted helper. An `ANNUAL` per-seat price must name a yearly period and must not contain "per month"; a `MONTHLY` one must be unchanged; the total must equal `unitAmount × seats`; a `FLAT` price returns `null` so the caller renders "Billed as one subscription."; and the period must agree with `formatBillingUnit` for both cycles — the unit caption and the total can never disagree about the period again. |
| **Proven to fail without the fix** | Executed 2026-08-25. Reintroducing the hardcoded `per month` literal fails 2 of the 13 cases in the file (`names a yearly period for an annual price`, `agrees with formatBillingUnit about the period`), then passes on restore. |
| **Note** | The number was right and the noun was wrong, which is the hardest kind of pricing defect to see: nothing looks broken, the arithmetic checks out, and the page reads fluently. It was caught by driving the purchase to Stripe and comparing — the page said `$75.00 per month`, Stripe charged `QAR 284.40 per year`. **A price is only verified when the payment processor has been asked what it will actually charge**; every check short of that agreed with itself. Note the direction: this overstated cost by 12×, so it lost sales rather than overcharging, and would never have arrived as a customer complaint. |
| **Fixed** | 2026-08-25, `agent/landing-qa-fixes` |
| **Active** | yes |

### REG-253 — A diagnostic code occupying the partner attribution slot

| | |
|---|---|
| **Bug class** | `two-writers-one-field` |
| **Module** | `apps/landing` |
| **Bug record** | BUG-1303 |
| **Root cause** | `?ref=` is the partner referral channel, captured to a 30-day first-party cookie under a deliberate first-touch-wins rule. The checkout-unavailable panel needed to pass a support diagnostic to `/contact` and reused `ref` for it, so clicking "Ask us to arrange this plan" stored `DP-CHK-01` as the visitor's referral code. The capture layer could not tell the two apart, because a diagnostic code and a partner code are syntactically identical — both satisfy `/^[A-Za-z0-9_-]{1,64}$/`. First-touch then made it permanent for thirty days: a genuine partner code arriving later was discarded. |
| **Regression test** | `apps/landing/lib/referral.spec.ts`, with `apps/landing/lib/subscribe-lock.spec.ts` |
| **Scenario** | Nine cases over `referral.ts`, plus one over the emitting link. The decisive pair: a diagnostic code must not be stored, and a genuine partner code arriving *after* one must be. A stored diagnostic must read as absent, because visitors are already carrying the poisoned cookie. Four near-miss codes (`DPCHK01`, `DP-CHK-01-X`, `DP-1`, `DPARTNER-2`) must still be accepted — a guard that ate real partner codes would be the same defect from the other side. `subscribe-lock.spec.ts` asserts the link emits `?checkout=` and no longer `?ref=`, scanning the source with comments stripped so the comment explaining the rule cannot fail the rule. |
| **Proven to fail without the fix** | Executed 2026-08-25. Disabling both guards fails 5 of the 9 cases, then passes on restore. Verified live against production before the fix: after clicking through DP-CHK-01, navigating to `/?ref=REALPARTNER99` left `dijipeople_referral=DP-CHK-01` in place. |
| **Note** | Two lessons. First, **fixing the read path mattered as much as the write path** — guarding capture alone would have stopped new poisoning and left the existing cohort attributing to an error code and still blocking partners, because capture bails whenever a code is already stored. A fix that only helps future visitors is half a fix when the cookie lasts a month. Second, this is BUG-0281 arriving from the opposite direction: that record widened referral capture to survive any entry page, correctly, and **widening a channel also widens whatever else can get into it**. The failure is silent and costs commission, so nobody reports it. |
| **Fixed** | 2026-08-25, `agent/landing-qa-fixes` |
| **Active** | yes |

### REG-254 — A degraded lookup preferred over the list compiled into the page

| | |
|---|---|
| **Bug class** | `silent-config-fallback` |
| **Module** | `apps/landing`, `services/api/src/modules/lookups` |
| **Bug record** | BUG-1304 |
| **Root cause** | `useCountryOptions` preferred the remote lookup whenever it returned anything at all (`length > 0`), on the reasoning that an empty `200` is an outage wearing a success code. True, and insufficient: production answers with **eight** countries — the `ensureDefaultCountries` defaults — because the ISO widening fetch never succeeds there and is swallowed by a deliberate `try`. Eight is greater than zero, so the lookup won and the 31 bundled countries were discarded, leaving a buyer outside those eight markets with nothing to select on a required field and no error anywhere. |
| **Regression test** | `apps/landing/lib/use-country-options.spec.ts` (the isUsableLookupList suite) |
| **Scenario** | Eight cases over the extracted predicate. An answer narrower than `BUNDLED_COUNTRIES` is rejected — including the exact production shape of 8 — while the empty and malformed answers it always rejected still are. The full ISO set of 250 is accepted, and so is an answer exactly as wide as the bundle, because widening is the reason the lookup exists and a fix that blocked it would be worse than the defect. |
| **Proven to fail without the fix** | Executed 2026-08-25. The two narrowing cases (`remote(8)` and `remote(BUNDLED_COUNTRIES.length - 1)`) fail against the old `length > 0` rule. |
| **Note** | **A fallback that only triggers on total failure does not cover partial failure, and partial failure is the common case.** The guard was written against the outage it had seen. The silent half was fixed too: the sync now logs at `error` with the surviving row count and a hint that a count near `DEFAULT_COUNTRIES.length` means the ISO set never loaded — the failure is still swallowed, because a reference lookup must not block a purchase, but it is no longer invisible. Note what this does *not* fix: production still returns eight. Pulling a 250-row reference list from a third-party host on demand from a public endpoint is the underlying problem, and seeding it is the durable answer. |
| **Fixed** | 2026-08-25, `agent/landing-qa-fixes` |
| **Active** | yes |

### REG-255 — A priority rank and an alphabetical index sharing one column

| | |
|---|---|
| **Bug class** | `two-writers-one-field` |
| **Module** | `services/api/src/modules/lookups` |
| **Bug record** | BUG-1305 |
| **Root cause** | `Country.sortOrder` had two writers filling the same numeric space and neither knew about the other. The ISO import numbered all 250 countries `0…249` by alphabetical position; `DEFAULT_COUNTRIES` separately assigned the eight priority markets `10, 20, … 80` as ranks. Under `[sortOrder asc, name asc]` the ranks landed *inside* the alphabetical range: `sortOrder: 10` was held by both Argentina and the United States, so "United States" rendered between Argentina and Armenia. Exactly eight values collided, and they were the eight markets DijiPeople sells to. The `orderBy` clause was correct throughout; the defect was entirely in the data. |
| **Regression test** | `services/api/src/modules/lookups/geographic-lookup.service.spec.ts` (the country sort bands suite) |
| **Scenario** | Four invariant cases plus a sort simulation. Every priority market must carry a negative `sortOrder`, the values must be distinct, and none may equal the unpinned default of `0` — that band separation is what makes the collision unrepresentable rather than merely absent. The simulation sorts the priority set together with two unpinned countries using the same comparison Prisma is given, and asserts the eight lead and that Argentina and Armenia are adjacent at the end. A sibling case pins that the ISO import writes `sortOrder: 0` rather than an index. |
| **Proven to fail without the fix** | Executed 2026-08-25. The pre-fix catalog values (`10 … 80`) fail all four band assertions. Verified against the real database after migration: 250 rows, the eight priority markets first in intended order, then alphabetical, `out-of-order within a band: 0`. |
| **Note** | **Assert the band, not the numbers.** A test pinning `US === -8` would pass while leaving the collision reintroducible by anyone who "tidied" the values into positives; a test asserting *negative and distinct from the unpinned default* fails on exactly that change. Two further details cost real time: `ensureDefaultCountries` used `update: {}`, so correcting the catalog would have fixed only brand-new databases — an already-seeded one keeps whatever it was created with, which is why a data migration was needed as well as a code change. And the defect was **latent in production**, which holds only the eight defaults: the moment the ISO widening is fixed (BUG-1304's durable fix), this becomes live for every buyer. A pattern dormant because the data is incomplete is not a pattern that has been fixed. |
| **Fixed** | 2026-08-25, `agent/landing-qa-fixes` |
| **Active** | yes |

### REG-256 — A reserved fictional phone number published as a `tel:` link

| | |
|---|---|
| **Bug class** | `doc-code-drift` |
| **Module** | `apps/landing` |
| **Bug record** | BUG-1306 |
| **Root cause** | One constant, `contactInfo.phone`, served two purposes: the example number shown inside the lead form's phone input, and the number published in the site footer on every page as a live `tel:` link. The value `+1 (312) 555-0184` was correct for the first — `555-0100`–`555-0199` is the block reserved so fictional numbers cannot ring anyone — and had never been replaced for the second. It was also a US number for a company that bills in QAR and whose partner form suggests `+974`, so it was wrong on region as well as reachability. |
| **Regression test** | `apps/landing/lib/published-contact-details.spec.ts` |
| **Scenario** | The published number, if there is one, must not fall in a reserved fictional range (NANP `555-01XX`, or an all-zero subscriber number). `phone` and `phonePlaceholder` must remain distinct fields — collapsing them is how the defect happened. Published emails must be real `@dijipeople.com` addresses and not `example.com`. The suite asserts the *rule*, and skips the range check when nothing is published, so supplying a real number later is not a test change. |
| **Proven to fail without the fix** | Executed 2026-08-25. Restoring `phone: "+1 (312) 555-0184"` fails the reserved-range case. |
| **Note** | The fix deliberately publishes **nothing** rather than a replacement, because engineering cannot invent a reachable number and a second placeholder would repeat the defect exactly. `phone: null` and every consumer omits its row; setting a real value restores both rows with no other change. **A placeholder is safe only where it is understood to be one** — the same string is correct in an input's `placeholder` attribute and a lie in a footer, and nothing in the type system distinguishes those two uses of a `string`. Splitting the field is what makes the difference checkable. |
| **Fixed** | 2026-08-25, `agent/landing-qa-fixes` |
| **Active** | yes |

### REG-257 — A raw enum value published as marketing copy

| | |
|---|---|
| **Bug class** | `doc-code-drift` |
| **Module** | `services/api/src/modules/tenant-settings` |
| **Bug record** | BUG-1307 |
| **Root cause** | The Timesheets entry in `TENANT_FEATURE_DEFINITIONS` read `MONTHLY timesheets, submission, and approval workflows.` — a `SCREAMING_SNAKE` enum value pasted into prose and never recased. That catalog feeds the tenant settings screens *and* the module list on the public `/features` and `/plans` pages, so the string was published to prospects. Every sibling entry in the same array is correctly sentence-cased, which is what made it read as a mistake rather than a house style. Nothing validated catalog copy. |
| **Regression test** | `services/api/src/modules/tenant-settings/catalog-copy.spec.ts` |
| **Scenario** | Six cases. No feature description, feature label or category label may contain a `SCREAMING_SNAKE` token, with an allow-list for acronyms that are legitimately upper-case in English (`HR`, `API`, `SLA`, `PDF`, …) — a rule that banned every capitalised run would fail on real copy and be deleted, which is worse than not having it. A guard case asserts the catalog is non-empty so the suite cannot pass vacuously, a named case pins the Timesheets string specifically, and every feature must carry a description of more than ten characters. |
| **Proven to fail without the fix** | Executed 2026-08-25. Restoring `MONTHLY` fails 2 of the 6 cases (the description sweep and the named Timesheets case). |
| **Note** | The product question the bug record raised — whether timesheet periods are configurable — was answered by the schema rather than deferred: `Timesheet` is keyed `@@unique([tenantId, employeeId, year, month])`, one per employee per calendar month, so "Monthly" is a fact and not a hedge. **Reviewers read the shape of a catalog entry and skim its strings**, which is how a defect this visible reached two marketing pages. The test sweeps the whole catalog rather than pinning the one string, because the next paste will be a different entry. |
| **Fixed** | 2026-08-25, `agent/landing-qa-fixes` |
| **Active** | yes |

### REG-258 — A structural assertion written as a substring scan, failed by the clock

| | |
|---|---|
| **Bug class** | `assertion-without-a-check` |
| **Module** | `services/api/test` |
| **Bug record** | BUG-1364 |
| **Root cause** | `attendance-operational.e2e-spec.ts` guards a real privacy invariant — GPS coordinates must not leak through the generic serialisation of an attendance day — with `JSON.stringify(detail)` followed by `not.toContain('25.3')` and `not.toContain('51.6')`. The payload also carries `lastReconciledAt`, generated at run time, so a reconciliation at `…:51.6`41Z puts the literal `51.6` in the string and the test fails reporting a leak that never happened. `25.3` collides identically with a `:25.3xx` timestamp. `JSON.stringify` flattened a typed object into text, and a bare decimal is not a distinctive enough string to search a whole payload for. |
| **Regression test** | `services/api/test/attendance-operational.e2e-spec.ts` |
| **Scenario** | The assertion walks the parsed `detail` object instead of serialising it, collecting every key and every numeric value at any depth. No key may match `/latitude\|longitude\|accuracy\|coordinate/i`, and no number may equal `25.3` or `51.6`. Verified against four payloads before the change was trusted: clean-with-the-colliding-timestamp (passes), a top-level leak (caught), coordinates nested in `sessions[].evidence.position` (caught), and `{lat, lng}` under renamed keys (caught). |
| **Proven to fail without the fix** | The defect proved itself: CI run `32895970738` failed on a branch that changed nothing in attendance, with `Expected substring: not "51.6"` against a payload whose only occurrence was `lastReconciledAt: "2026-08-25T20:36:51.641Z"`. Rate is about one run in three hundred — two values, each matching one second in sixty and one tenth within it. |
| **Note** | Two lessons. **A structural claim asserted as a substring is not the same claim.** The intent — no coordinate in this object — is about types and keys; `toContain` on serialised JSON is about text, and the text carries timestamps, uuids and generated names the assertion was never about. The fix is not "make the string match narrower" but "stop turning the object into a string". Second, the replacement is **stronger than what it replaced**, which is the tell that the original was under-specified rather than merely fragile: it now catches a coordinate nested at any depth and one stored under a key that does not advertise itself (`{lat, lng}`), neither of which the old scan could see. A test that is both flaky and weak usually has one cause. Worth noting how close this came to being waved through: a red build naming a privacy leak, on a branch touching only the landing site, is the failure most likely to be re-run and forgotten — and a flake that has been dismissed once has stopped being evidence about the thing it guards. |
| **Fixed** | 2026-08-25, `agent/landing-qa-fixes` |
| **Active** | yes |

### REG-259 — A public endpoint publishing rows the channel rule already excluded

| | |
|---|---|
| **Bug class** | `divergent-duplicate-guard` |
| **Module** | `services/api/src/modules/billing` |
| **Bug record** | BUG-1378 |
| **Root cause** | The commercial rule — flat pricing is internal, the public buys per seat — was implemented in `resolveCommercialOffer`, which narrows candidates by channel *before* selecting one. `/public/plans` is a second reader of the same `PlanPrice` rows and had no such filter: `where: { isActive: true }` and nothing else. So it published `SALES_ASSISTED` flat rates to anonymous callers and computed `checkoutReady` for them. One rule, two readers, and only one enforced it. The two agree in any environment where a plan has only per-seat prices, which is most of them, so nothing surfaced it until a market held both models. |
| **Regression test** | `services/api/src/modules/billing/flat-pricing-is-internal.spec.ts`, with `services/api/src/modules/billing/public-write-paths-check-the-channel.spec.ts` |
| **Scenario** | Seven cases over the shared `narrowestSalesModel` predicate, split across two files. Four sit in the same file that already guards the resolver, so both *readers* of the rule are asserted together: a `SALES_ASSISTED` price under a `SELF_SERVICE` plan is excluded, the per-seat price the visitor is meant to see is included, and every price of a `CUSTOM_ONLY` or `SALES_ASSISTED` plan is excluded even where the row says `SELF_SERVICE` — the last two pinning the narrowing direction. Three more assert the **write** path: that both public methods call the guard, and that each calls it *before* anything is created — before `openOrder` on one, before `verifyAndPersistPlanPrice` on the other. Refusing after an order exists would leave a row behind for a purchase that was declined. |
| **Proven to fail without the fix** | The defect proved itself in production. Before the change, `/api/public/plans` returned four active QAR prices for Starter — `MONTHLY FLAT 249`, `MONTHLY PER_SEAT 8`, `ANNUAL FLAT 2490`, `ANNUAL PER_SEAT 80` — while `/api/public/commercial-config`, over the same rows, returned only the two per-seat offers. The write-path half was mutation-tested on 2026-08-25: deleting both guard calls fails 4 of the 5 wiring cases. **The first version of those tests failed only 2**, because the two ordering assertions compared `indexOf` results and `-1` is less than every real index — so they passed with the guard deleted, which is the one failure they existed to catch. Both positions are now asserted present before they are compared. |
| **Note** | **Writing a rule down is not the same as applying it, and filtering a listing is not the same as refusing a request.** `flat-pricing-is-internal.spec.ts` states the policy in prose, cites the owner, and explains why the mechanism is `salesModel` rather than a `billingModel` filter — and it guarded exactly one of the two *readers* that needed it, while neither *writer* checked at all. The read fix alone would have looked complete and changed nothing an attacker cares about: `planPriceId` comes from the client, and those ids were public until the same commit that hid them. A read filter with no matching write check is a listing preference. Note also what the fix deliberately did *not* do: test `billingModel` in `getPublicPlans`. Faster to write, correct today, and a second rule for one decision — which is the defect, not the repair. The guard is also not applied to the authenticated `createCheckoutSession`: a tenant admin acting on their own subscription is a different channel, and a tenant already on a hand-negotiated plan may need to act on it. Two harms, and the milder came first — internal rates were readable without authentication for as long as the endpoint existed, and became purchasable the moment prices were synced to Stripe. |
| **Fixed** | 2026-08-25, `agent/landing-qa-fixes` |
| **Active** | yes |

### REG-260 — Checkout resolving a price on two of its three dimensions

| | |
|---|---|
| **Bug class** | `two-writers-one-field` |
| **Module** | `apps/landing` |
| **Bug record** | BUG-1369 |
| **Root cause** | A price is identified by currency, billing cycle and billing **model**. `findPlanPrice` matched the first two and returned whichever candidate `/public/plans` happened to list first — not a contract. It agreed with `/plans` only while one model per currency and cycle was sellable. When the QAR prices were synced to Stripe the flat rows became sellable too, and `/subscribe` quoted "QAR 249, billed as one subscription" against an advertised "QAR 8 per active employee": the same selection, two prices, about 25% apart at 25 seats. `resolveSubscribeSelection` had the same gap, where it decides `minimumSeats` — 1 flat against 10 per seat — so the wizard could also open on a seat count the real price would reject. |
| **Regression test** | `apps/landing/lib/plans.spec.ts` and `apps/landing/lib/subscribe-selection.spec.ts` |
| **Scenario** | Nine cases across the two. The fixture lists the FLAT price **first**, because that is the order production returned and a fixture with per-seat first would pass against the broken resolver. The published model resolves the per-seat price; a published `FLAT` model resolves the flat one just as faithfully — the fix is "honour the publisher", not "prefer per-seat"; omitting the model keeps the older positional behaviour; a model the market does not publish returns `null` rather than a substitute; and the currency dimension still refuses. On the selection side, the published model drives `minimumSeats`, and a published model with no matching price still opens the wizard rather than emptying it. |
| **Proven to fail without the fix** | Executed 2026-08-25. Removing the `billingModel` predicate from `findPlanPrice` fails 2 of the 18 cases in `plans.spec.ts`, then passes on restore. |
| **Note** | This is the *symptom*; REG-259 is the cause. Worth keeping both, because the two fixes protect different things: the backend one stops internal prices reaching the client at all, and this one stops the client picking wrongly among whatever it is given. Either alone leaves a gap — a future endpoint could leak again, or a future catalogue could legitimately hold two published models. The design choice worth remembering is where the decision lives: the frontend asks `/public/commercial-config`, the same publisher `/plans` reads, rather than deciding for itself that per-seat wins. Encoding "prefer per-seat" in `plans.ts` would have been one line and would have put a commercial policy in the one place that cannot see the configuration — which is precisely what BUG-0027 and BUG-0028 were. |
| **Fixed** | 2026-08-25, `agent/landing-qa-fixes` |
| **Active** | yes |

### REG-261 — Runtime validation answering with the exception's class name

| | |
|---|---|
| **Bug class** | `error-detail-discarded-at-the-boundary` |
| **Module** | `services/api/src/modules/platform-runtime` |
| **Bug record** | BUG-1422 |
| **Root cause** | `dto()` threw `BadRequestException(constraintStrings)`. A Nest exception constructed from a payload puts that payload on the response and sets its own `.message` to the constant string `Bad Request Exception`. The `catch` in `validate()` read `error.message`, so it returned the class's name and dropped every reason. It also never returned `errors` at all — while `runtime-record-page.tsx` reads exactly `validation.errors` as `{ field, message }[]`, so `errors ?? []` was always empty and `setErrors({})` wiped each field's error before it could render. Two independent losses on the same path: the property was flattened away in `dto()` before the throw, and the payload was ignored after it. The operator saw one toast reading "Bad Request Exception" and no indication of which field was wrong, on every metadata-driven create and edit form in the console. |
| **Regression test** | `services/api/src/modules/platform-runtime/platform-runtime.validate-contract.spec.ts` |
| **Scenario** | Four cases over the exported `readValidationFailure`, driven with the real exception `dto()` throws for a `CreateAdminLeadDto` that is missing a company name and carries a malformed work email. It must name `workEmail` among its `errors`; every entry must carry a non-empty `field` and `message`; the returned `message` must not contain `Bad Request Exception` and must mention the email — the test asserts `thrown.message` *is* that constant first, so the trap itself is pinned rather than assumed. Two further cases hold the non-validation paths: a `NotFoundException` returns its own message with empty `errors`, and a thrown string degrades to `Validation failed.` rather than throwing again inside the handler. |
| **Proven to fail without the fix** | Mutation-tested 2026-08-26. Restoring both halves of the original behaviour — `errors` hard-coded to `[]` and `message` read from `error.message` — fails 2 of the 4 cases; restoring passes all 4. An earlier draft of this spec asserted the *source text* of the service instead, and killed the mutant only through the string match, not through behaviour; it was replaced by extracting `readValidationFailure` so the contract could be executed rather than grepped. |
| **Note** | The client was already right. This is the failure mode where one half of a contract is written correctly, the other half never fills it in, and nothing fails — the form degrades to a toast instead of erroring, so it looks like a working form with an unhelpful message rather than a broken channel. Worth noting what the fix deliberately kept: `message` on the thrown payload stays the flat array of constraint strings, because existing callers and tests read it; `fieldErrors` is *added* beside it. That shape is not new — `HttpExceptionFilter.readFieldErrors` already looks for it — so every other `dto()` caller that lets the exception reach the filter now answers with the documented contract as a side effect, rather than needing its own repair. |
| **Fixed** | 2026-08-26, `agent/admin-prod-e2e-qa` |
| **Active** | yes |

### REG-262 — A worktree delete reaching through a junction into the primary checkout

| | |
|---|---|
| **Bug class** | `safe-steps-composing-into-an-unsafe-one` |
| **Module** | `scripts` |
| **Bug record** | BUG-1494 |
| **Root cause** | `git worktree remove` deletes recursively, and a Windows junction is a directory to that recursion — it walks through and destroys the target. Task worktrees here junction `node_modules` to the primary's, because a real `npm ci` per worktree costs minutes, and npm workspaces puts *its own* links inside `node_modules` (`node_modules/admin -> apps/admin`, `node_modules/api -> services/api`, `node_modules/@repo/* -> packages/*`). The delete therefore chained two levels of link into the real source tree and removed 3,072 tracked files from the user's primary checkout, plus every dependency and the generated Prisma client. Both steps were established practice on their own; nothing connected them, and the only error Git printed named the *worktree* as non-empty — never the primary. |
| **Regression test** | `scripts/validate-framework.mjs` — nine checks guarding `scripts/remove-worktree.mjs` |
| **Scenario** | The guard must refuse the primary worktree by name; refuse a path that is not a registered worktree; find reparse points without descending into one; unlink them with `rmdirSync`/`unlinkSync` rather than any recursive delete; verify the primary's sentinel paths after removing and print the `git restore .` recovery if they are gone; be reachable as `npm run worktree:remove`; and be named in both documents that teach the worktree lifecycle. |
| **Proven to fail without the fix** | Mutation-tested 2026-08-26. Deleting the primary-worktree refusal fails 1 check; replacing `rmdirSync(link)` with `rmSync(link, { recursive: true })` fails 2. Also proven positively against a live fixture: a worktree whose `node_modules` junction pointed at a directory of five files. Removed through the guard, all five survived and the worktree was gone. |
| **Note** | Two details worth keeping. First, the "never deletes recursively" check **strips comments before scanning**, because the guard names `rm -rf` in its own header in order to forbid it — without that, the sentence that prevents the mistake fails the check that enforces it, exactly as a record breaks the link check by quoting a wikilink. Second, the recovery is only safe because it was verified first: every one of the 3,072 entries was a deletion, with nothing modified, untracked or stashed, which is what made `git restore .` purely additive. Had real edits been mixed in, the same command would have destroyed them. The guard prints that recovery, but the instruction to check `git status` before running it is the part that matters. |
| **Fixed** | 2026-08-26, `agent/worktree-removal-guard` |
| **Active** | yes |

### REG-263 — A configured email provider that the delivery path cannot see

| | |
|---|---|
| **Bug class** | `two-stores-for-one-capability` |
| **Module** | `notifications` |
| **Bug record** | BUG-1595, BUG-1515 |
| **Root cause** | Platform email and tenant email were two independent configurations, and only the working one was visible. The admin Settings → Email screen writes a `PlatformSetting` row and `PlatformEmailSettingsService` reads it; the delivery path reads `EmailProviderSetting` scoped by `tenantId`, then falls back to `EMAIL_*` environment variables. Nothing in provisioning creates a tenant provider, `EMAIL_PROVIDER` was declared in `render.yaml` and never in effect on the service, and the console fallback is guarded by `NODE_ENV !== 'production'` — so production had no option left and resolution returned null. A grep for `platformSetting` under the notifications module returned nothing: the delivery path could not see the working provider even in principle. Every paid signup therefore provisioned a tenant whose owner could never sign in, while the platform delivery log looked healthy because it was exercising the half that worked. `ResolvedEmailProvider.source` had declared `'platform'` as a valid value the whole time and nothing ever produced it. |
| **Regression test** | `services/api/src/modules/notifications/email/platform-email-provider.resolver.spec.ts` — eleven checks over the resolver and the origin routing |
| **Scenario** | The stored platform row must resolve into a provider carrying source platform, with the SMTP password decrypted; a missing row and a disabled provider must each return null rather than throw, so the caller's chain continues; the resolver must never re-enter the tenant factory, because the settings service used to fall back to resolveProvider with the literal string platform as a tenant id and the two would otherwise loop. On routing: platform-originated mail must use the platform provider even when the tenant has an enabled provider of its own; tenant-originated mail must prefer the tenant's, then the platform's, then the environment; and an empty chain must resolve to null rather than throw. |
| **Proven to fail without the fix** | Mutation-tested 2026-08-27. Reverting `resolveProviderForOrigin` to the previous single call fails 4 of the 11. Proven positively against production the same day: after deploying `5762b2b2`, a resend on tenant `f959c5ff-c8f2-419b-ae79-e99989557771` returned `delivered: true` and `deliveryStatus: SENT`, and the access endpoint reported `activationEmailStatus: SENT` where it had reported `FAILED — No enabled email provider is configured.` |
| **Note** | The reporting defect and the delivery defect were separate, and fixing the first is what made the second findable. Until BUG-1515 landed, the resend endpoint returned `success: true` regardless of what delivery did and the admin panel forced a green toast, so a send that delivered nothing was indistinguishable from one that worked. The lasting guard is not only this spec but the response shape: `success`, `delivered` and `deliveryStatus` are now separate fields, so a caller cannot read the first and infer the others. |
| **Fixed** | 2026-08-27, `agent/invitation-delivery-visibility` |
| **Active** | yes |

### REG-264 — A proxy that lies about how its body is encoded

| | |
|---|---|
| **Bug class** | `helper-exists-but-is-bypassed` |
| **Module** | `apps/web` |
| **Bug record** | BUG-1649 |
| **Root cause** | Nine Next.js route handlers returned the upstream response's headers verbatim onto a body `fetch` had already decompressed, so the response advertised `Content-Encoding: br` while carrying plain JSON and the browser failed with ERR_CONTENT_DECODING_FAILED. On the tenant workspace that surfaced as a modal reading "Server unavailable" which also intercepted pointer events, leaving the first screen of a new workspace inert until dismissed, on every navigation. The correct helpers already existed — `proxyApiJsonResponse` rebuilds the response, and `proxyApiFileResponse` copies an allowlist and documents why `Content-Length` must not be among it. The same reasoning was written down for the file path and never applied to the JSON one. |
| **Regression test** | `apps/web/app/api/proxy-response-headers.spec.ts` — a structural check over every route handler |
| **Scenario** | Every `route.ts` under the app's API directory must be free of `headers: response.headers`. The test walks the tree and asserts per file, and separately asserts the walker found something, so a broken walker cannot pass for the wrong reason. |
| **Proven to fail without the fix** | Mutation-tested 2026-08-27. Reintroducing the pattern in `settings/resolved-context/route.ts` fails 1 of 418 checks. |
| **Note** | Deliberately structural rather than behavioural. The defect was not that any one route was wrong; it was the same wrong line existing nine times, so fixing nine without stopping the tenth would leave the fault in place. Two of the nine were the binary branches of catch-all proxies, including the one that streams the desktop agent installer — a corrupted download there is a plausible second cause of the auto-update failures in BUG-1551. |
| **Fixed** | 2026-08-27, `agent/invitation-delivery-visibility` |
| **Active** | yes |

### REG-265 — One empty state for two opposite conditions

| | |
|---|---|
| **Bug class** | `one-message-two-meanings` |
| **Module** | `apps/web` |
| **Bug record** | BUG-1654 |
| **Root cause** | The shared data table rendered "No records match the selected search or filters." whenever it had no rows, whether or not anything was filtered. A freshly provisioned workspace has neither records nor filters, so every list told its first customer that a search they had never run was hiding data that did not exist — next to a "Server unavailable" dialog that was also false. A healthy workspace looked broken. The same ambiguity was already documented in the opposite direction by `standard-module-views.spec.ts`, which exists because a view naming a field its module lacks filters everything out and the sentence then reads as "there is no data" rather than "this view is broken". |
| **Regression test** | `apps/web/app/components/data-table/empty-state-message.spec.ts` |
| **Scenario** | The message must differ between the filtered and unfiltered states, must not mention search or filters when nothing is applied, and must explain the filter when one is. |
| **Proven to fail without the fix** | Mutation-tested 2026-08-27. Collapsing the branch back to the single shared string fails 2 of 3. |
| **Note** | The decision is taken from the table's own `hasActiveSearchOrFilters` rather than recomputed, because a second definition of "is filtering" would disagree with the first the moment either changed — and the first already accounts for operators that filter without a value. It cannot be taken from row counts: in server mode the rows are already the filtered page. |
| **Fixed** | 2026-08-27, `agent/invitation-delivery-visibility` |
| **Active** | yes |

### REG-266 — A draft record that cannot be found again

| | |
|---|---|
| **Bug class** | `placeholder-in-an-identity-field` |
| **Module** | `billing` |
| **Bug record** | BUG-1516 |
| **Root cause** | The public wizard opens a draft order on the workspace step, because the address check is deliberately session-bound: answering "is maseer taken" should cost a rate-limited, durably recorded row. The buyer has not been asked for their e-mail at that point, so the draft's customer was written with `pending@onboarding.invalid`. That placeholder defeated both routes back to the record — `CustomerIdentityService.findExisting` matches on the contact e-mail, and `submissionHash` is built from it — so the real submission matched nothing and one signup produced two orders and two customers. Stripe could then not tell which customer had paid. |
| **Regression test** | `services/api/src/modules/billing/services/checkout-customer-record.spec.ts` |
| **Scenario** | A submission naming its draft order continues that draft's customer rather than creating a second; the placeholder identity is replaced with the real one; a genuinely returning buyer's identity is not rewritten; and an unknown or consumed draft id falls through to the identity rules unchanged. |
| **Proven to fail without the fix** | Mutation-tested 2026-08-27. Ignoring the draft id fails 2 of 16. |
| **Note** | The draft could not simply be deferred until the e-mail is known, which was the first proposal. It is load-bearing for anti-enumeration, and removing it would trade a duplicate record for an oracle over the customer base. The fix tells the server which draft this is instead of making it infer. The id is a hint and not an authorisation: it only ever selects a customer this same flow created, and an unknown id changes nothing. |
| **Fixed** | 2026-08-27, `agent/invitation-delivery-visibility` |
| **Active** | yes |

### REG-267 — A lookup id written into a column that holds a display name

| | |
|---|---|
| **Bug class** | `two-writers-one-column-two-formats` |
| **Module** | `apps/admin` |
| **Bug record** | BUG-1578 |
| **Root cause** | `CustomerAccount.country` is a plain string column holding a country name — public signup writes "Qatar", and every reader assumes a name. The admin form declared the field a lookup, and a lookup control submits the selected record's id, so a customer created there held `ec7dbbe3-1179-4465-990f-06427a4ab59f`. It surfaced on a legal document: `customerSource()` joins the address columns with `.filter(Boolean)`, and with the rest empty the counterparty's registered address *was* that value, so a generated agreement named a UUID as where the counterparty is registered. One of thirteen production customers was affected — the only one created through the admin form — and that 1-of-13 split is what localised it to the write path rather than the column or its readers. |
| **Regression test** | `apps/admin/lib/runtime/country-field-submits-name.spec.ts` |
| **Scenario** | Every country lookup declared anywhere in the platform module registry must set `submitsLabel`, so the control's option value is the country name rather than its id. The walk asserts it found fields and found country lookups before asserting anything about them. |
| **Proven to fail without the fix** | Mutation-tested 2026-08-27. Removing `submitsLabel` from `countryField` fails 9 of 11. |
| **Note** | Guarded at the registry rather than on the single field that was wrong, because the recurrence is the next country field added to the next module, and it is invisible until something renders it. A populated wrong value is worse than an empty one: nothing looks broken, and no validator objects to a well-formed string. The affected production row was corrected to "Pakistan", the country that id names. |
| **Fixed** | 2026-08-27, `agent/invitation-delivery-visibility` |
| **Active** | yes |

### REG-268 — A template paired with a source that cannot fill it

| | |
|---|---|
| **Bug class** | `unfillable-pairing-accepted` |
| **Module** | `contracts` |
| **Bug record** | BUG-1541 |
| **Root cause** | A "Tenant Provisioning & Service Order" was created from a **customer**. `customerSource()` emits the `customer.*` namespace and nothing else, setting `tenantId: undefined` explicitly, so of the template's 39 placeholders 8 resolved and 31 did not — every `tenant.*`, every `implementation.*`, every `hosting.*`, both `commercial.*`. The generated agreement rendered raw handlebars where a counterparty would read their own workspace address. `GET /api/contracts/{id}/document-fields` returned `source: null` for every unresolved one: nothing on that path had ever been going to fill them. The renderer was not at fault — it keeps an unresolved token so the signature gate can refuse the document. What was missing was anyone refusing the *pairing*, which is knowable before a byte is generated. |
| **Regression test** | `services/api/src/modules/contracts/source-fills-template.spec.ts` |
| **Scenario** | A provisioning template created from a customer is refused, and the refusal names the namespaces that cannot be filled so the operator knows which source would work. The same template from a tenant is allowed, a customer-shaped template from a customer is allowed, and a contract drafted without a template is unaffected. A separate check asserts the rule is reached from `createFromSource`. |
| **Proven to fail without the fix** | Mutation-tested 2026-08-27, twice. Removing the rule fails 3 of 7; removing only its call site — which the first version of the spec did not catch — fails 1 of 7. |
| **Note** | Two things this deliberately does not do. It considers only `required` placeholders, because optional terms are meant to be completed later and failing on those would break the progressive filling the document-fields editor exists for. And it ignores the namespaces the create step fills — `contract`, `platform`, `counterparty`, `sla`, `signature` — which the first implementation did not, and which made it refuse every creation until the spec caught it. |
| **Fixed** | 2026-08-27, `agent/invitation-delivery-visibility` |
| **Active** | yes |

### REG-269 — A link to a route that was never built

| | |
|---|---|
| **Bug class** | `link-without-a-destination` |
| **Module** | `apps/admin` |
| **Bug record** | BUG-1419 |
| **Root cause** | `monitoring-overview.tsx` linked each incident title to `${QUEUE}/${incident.id}`, composing a record route under a constant that names the *queue*. No dynamic segment has ever existed under `settings/monitoring`, so every incident title on the overview was a link to a 404. With 1,495 incidents recorded, one critical and none ever resolved, the queue could be counted and sorted and never worked — and the "0 resolved" figure read as a backlog rather than as the absence of a working tool. |
| **Regression test** | `apps/admin/app/_components/monitoring/monitoring-incident-link.spec.ts` |
| **Scenario** | The incident link must resolve to a route that exists. The guard reads the component and asserts it does not compose a record path under the queue constant, and that it carries the incident's reference number as a query instead. |
| **Proven to fail without the fix** | Mutation-tested 2026-08-27. Restoring the record-path href fails the check. |
| **Note** | The incident now opens the queue filtered to its reference number rather than a detail page, because the queue already carries the filters, the assignment and the support-case link — everything working an incident needs. A dedicated record page may still be worth building; it belongs in a plan rather than in an href. |
| **Fixed** | 2026-08-27, `agent/invitation-delivery-visibility` |
| **Active** | yes |

### REG-270 — A filter that could not see the rows it filtered

| | |
|---|---|
| **Bug class** | `convention-only-in-the-reader` |
| **Module** | `platform-monitoring` |
| **Bug record** | BUG-1420 |
| **Root cause** | `ErrorLog.severity` is a free-text column and production holds both spellings — a census found 1,466 rows lowercase against 5 uppercase. Every consumer compared against uppercase literals with strict equality, so the Critical view could see 1 of the 15 errors that existed. It did not fail and did not look empty; it answered a different question than the one asked. The readers were correct about the convention. The convention was never enforced by the schema, the DTO or the type system, and the minority spelling won by volume. |
| **Regression test** | `services/api/src/modules/platform-monitoring/incident-severity-case.spec.ts` |
| **Scenario** | The critical view must match `ERROR`, `FATAL`, `error` and `fatal`, and every level it lists must appear in both spellings — so adding a level in one case only fails. The status-driven views are asserted unchanged, since `supportStatus` is an enum and needs no case handling. |
| **Proven to fail without the fix** | Mutation-tested 2026-08-27. Reverting to uppercase-only fails 3 of 6. |
| **Note** | The duplication in the `in` list looks redundant and is load-bearing: Prisma's `in` has no insensitive mode, unlike `equals`, so the levels are listed rather than folded. The test exists partly so a tidying pass cannot quietly remove it. Normalising the column itself is the deeper fix and needs a migration — recorded on the bug, not attempted here. |
| **Fixed** | 2026-08-27, `agent/invitation-delivery-visibility` |
| **Active** | yes |

### REG-271 — A workspace root domain the app only half believed in

| | |
|---|---|
| **Bug class** | `config-value-inlined-at-build` |
| **Module** | `web` |
| **Bug record** | BUG-1644 |
| **Root cause** | Workspaces are served from `ws.dijipeople.com`, a two-label root beneath the apex, while the deployed bundle had been built with `NEXT_PUBLIC_WEB_ROOT_DOMAIN=dijipeople.com` — the value the documentation prescribed at the time. One wrong value broke the login in two directions at once. Outbound, `buildTenantPortalUrl` composed `<slug>.dijipeople.com`, which does not resolve, so the company-code step navigated to a dead host. Inbound, host resolution strips the root and requires the remainder to contain no dot, so `<slug>.ws.dijipeople.com` left `<slug>.ws` and a request arriving at the correct workspace was read as belonging to no tenant. |
| **Regression test** | `apps/web/lib/tenant-root-domain.spec.ts` |
| **Scenario** | A slug composed into a login URL must round-trip back out of the resulting hostname when the root domain matches how workspaces are actually served. Both directions are asserted, plus the apex-root pairing that shipped, plus the unconfigured case falling back to the app's own login rather than inventing a subdomain. |
| **Proven to fail without the fix** | Mutation-tested 2026-08-28. Collapsing a multi-label root to its apex fails 2 of 6. |
| **Note** | The value itself is deployment configuration and cannot be asserted from the repository; what this holds is the code's behaviour *given* the value, so multi-label roots keep working. The inbound half is the dangerous one — it degrades to "which company are you?" rather than to an error, which is why a paying customer hit it before anyone else did. The fix was a rebuild, not an edit: `NEXT_PUBLIC_*` is inlined at build time, so a correct setting and a stale bundle are indistinguishable from the browser. |
| **Fixed** | 2026-08-28, deployed as `e0aeabcd` |
| **Active** | yes |

### REG-272 — Runtime forms offered fields the API would reject

| | |
|---|---|
| **Bug class** | `generated-artifact-answers-the-wrong-question` |
| **Module** | `apps/admin`, `platform-runtime` |
| **Bug record** | BUG-1743, BUG-1742 |
| **Root cause** | `creatable`/`editable` in the runtime manifest were derived from `schema.prisma` — "is this a writable column?" — while `PlatformRuntimeService` validates the same payload against a per-module DTO with `forbidNonWhitelisted: true`. Two statements about different things, with nothing reconciling them: any writable column the DTO did not declare became an editable form field whose presence then rejected the entire request. Customers failed on `originChannel`, partners on `partnershipModel`, neither of which the operator had touched. Separately, an untouched optional lookup serialized as `""`, and `@IsOptional()` skips `null` and `undefined` and nothing else, so `@IsUUID()` ran on the empty string and blocked every lead creation. |
| **Regression test** | `apps/admin/lib/runtime/runtime-write-contract.spec.ts` |
| **Scenario** | For every module in the manifest, the payload built from an all-blank form must contain no key the module's create or update DTO would reject, and a module with no arm in the service switch must advertise nothing as writable. Plus: an untouched optional lookup is omitted on create and sent as `null` on edit. |
| **Proven to fail without the fix** | Mutation-tested 2026-08-28, both halves. Restoring `customers.originChannel.editable = true` fails 2 of 39; disabling the empty-string normalization fails 2 of 39. |
| **Note** | BUG-0220 fixed this for plans in 2026-08 and left `plan-record-form.spec.ts` behind — a test that is plans-shaped by construction and so could never fail for customers or partners. That test still passes and was deliberately left in place; the gap was not that it was wrong but that it could not fail for anyone else. This entry exists because the *shape* of the earlier fix was the problem. Deriving per-module writability also broke an aliasing nobody had written down: `modules.<key>.fields` and `models.<Model>.fields` were the same object, and the `contracts.contentHtml` projection depended on it — now written to both explicitly. |
| **Fixed** | 2026-08-28 |
| **Active** | yes |

### REG-273 — "5" was a currency

| | |
|---|---|
| **Bug class** | `validation-measures-the-wrong-property` |
| **Module** | `partners`, `packages/config`, `apps/admin` |
| **Bug record** | BUG-1425, BUG-1747 |
| **Root cause** | `currencyCode` was validated as `@IsString() @MaxLength(3)`, which measures length and calls the result a currency: `"5"`, `"X"` and `"ZZZ"` were stored, and `"NOT_A_CURRENCY"` was rejected only for being fourteen characters. The admin form made it reachable rather than theoretical — Currency was rendered as `<input type="number">` because the registry's `"currency"` control means a money *amount*, so a number was the only value an operator could enter. The reason it had never been fixed is that there was nothing to validate against: `apps/admin` listed thirty-five currencies, `services/api/src/common/reference-data` listed eight, and nothing read the API one. |
| **Regression test** | `packages/config/platform-currencies.test.js`, `services/api/src/modules/partners/dto/partner-currency.spec.ts` |
| **Scenario** | `"5"`, `"X"`, `"ZZZ"`, `""`, `"qar"` and `"NOT_A_CURRENCY"` are rejected on partner create, partner update and commission create; the currencies the platform sells in are accepted; the field stays optional. Separately, the declared `PlatformCurrencyCode` union and the runtime array must describe the same set. |
| **Proven to fail without the fix** | The API spec asserts on decorators that did not exist before this change — `@IsIn` replaced `@MaxLength(3)`, and every rejection case in it passed validation beforehand. |
| **Note** | Deliberately scoped to partners and commissions. `currencyCode` appears in roughly twenty other DTOs across tenant-facing modules, and whether a tenant may transact in a currency outside the platform's own sales catalog is a product question nobody has answered — narrowing those would reject input that is valid today. Minor units are carried per currency because they are not all 2: the Gulf dinars are 3 and JPY and KRW are 0, and the API list omitted the field entirely. |
| **Fixed** | 2026-08-28 |
| **Active** | yes |

### REG-274 — A form that refused to save and marked nothing

| | |
|---|---|
| **Bug class** | `state-computed-globally-rendered-locally` |
| **Module** | `apps/admin` runtime forms |
| **Bug record** | BUG-1746, BUG-1546 |
| **Root cause** | Validation state is computed for the whole form but rendered per field, and per-field rendering only reaches the mounted tab. Nothing lifted "this tab contains a failure" to the tab strip, so a multi-tab create form refused to save with a generic message while the visible tab looked complete and no element anywhere in the DOM carried an error marker. On the Partner form the failing field was worded differently and lived two tabs away, which made it a total dead end. |
| **Regression test** | `apps/admin/lib/runtime/blocked-save-feedback.spec.ts` |
| **Scenario** | Given failures on an unmounted tab: the tab strip reports a count for that tab, the first failing tab is identified for the switch, and the summary message names the fields rather than only asserting that some exist. Asserted against the real partner form definition, not a fixture — every required field it declares must be reachable by both the badge and the switch. |
| **Proven to fail without the fix** | The behaviour did not exist before this change; the helper and its assertions were written together. The real-form assertion is the load-bearing one — it fails for any module that declares a required field with no tab, which is the exact state that produced the dead end. |
| **Note** | The server's field errors take the same path as the client's. That half is what made BUG-1742 read as "nothing on either tab is marked as the offending field" — the API named `partnerId`, and the operator was looking at a different tab. |
| **Fixed** | 2026-08-28 |
| **Active** | yes |

### REG-275 — A direct database URL that did nothing

| | |
|---|---|
| **Bug class** | `config-key-spelled-two-ways` |
| **Module** | `packages/config`, `services/api/prisma` |
| **Bug record** | BUG-0905 |
| **Root cause** | `resolveMigrationDatabaseUrl` read `DIRECT_DATABASE_URL`; production defined `DIRECT_URL`, which is the name Prisma's own documentation and Neon's setup guide use and therefore what anyone configuring the service by hand reaches for. The override was inert, `prisma migrate deploy` ran over the pooled endpoint, and that is exactly the configuration BUG-0086 exists to prevent — a session-scoped advisory lock cannot be held through a transaction pooler, so the deploy dies on `P1002` after its lock timeout. A variable that looks set and does nothing is worse than one that is absent. |
| **Regression test** | `packages/config/database-urls.test.js` |
| **Scenario** | `DIRECT_URL` alone resolves the migration connection; `DIRECT_DATABASE_URL` wins when both are set, so an existing deployment does not silently change connection; a blank value falls through rather than blanking the connection; and a pooled url is reported under whichever name actually supplied it. |
| **Proven to fail without the fix** | The `DIRECT_URL` cases assert a code path that did not exist — the resolver read one variable name. |
| **Note** | The production half was fixed separately by the repository owner adding `DIRECT_DATABASE_URL` to the live service. Accepting both names is the durable half: it stops the next person rediscovering this through a failed deploy. Nothing here can be confirmed from the repository, because the variable's value lives on the service. |
| **Fixed** | 2026-08-28 |
| **Active** | yes |

### REG-276 — Stripe moved the billing period and nobody followed

| | |
|---|---|
| **Bug class** | `provider-api-version-skew` |
| **Module** | `billing` |
| **Bug record** | BUG-1744 |
| **Root cause** | Stripe removed `current_period_start` / `current_period_end` from the Subscription object in `2025-03-31.basil` and moved them onto each SubscriptionItem, because a subscription may hold items on different cadences. `webhook.service.ts` read only the top-level fields, so on an endpoint rendering at that version or later they are `undefined`, `fromUnix` returns null, and the platform's copy of the billing period is written as nothing — leaving renewal, dunning, the Renewal column and every MRR figure with nothing to read. Separately, `createOrUpdateSubscription` never wrote the period at all, so a subscription created through provisioning had none until an event arrived. |
| **Regression test** | `services/api/src/modules/billing/subscription-billing-period.spec.ts` |
| **Scenario** | The period resolves from the legacy top-level fields and from the item-level ones; the top level wins when a version renders both; several items resolve to the widest span rather than the first; and an absent period resolves to null rather than to a wrong instant. |
| **Proven to fail without the fix** | The item-level cases assert a read that did not exist — the type did not even declare the fields on `items.data[]`. |
| **Note** | Precisely BUG-1128 one field pair over, in the same file, which already documents why both shapes must be read: `STRIPE_API_VERSION` pins outbound calls only, and the version a webhook arrives at is set by a dashboard dropdown nobody deployed. That note was written for `invoice.parent` and the period read never got the same treatment — worth remembering that this file has now been wrong twice for one reason. The widest-span rule is deliberately more than today's single-item subscriptions need; taking `items.data[0]` would be correct now and quietly wrong later. **The two wrong production rows were not backfilled** — that needs live Stripe access, which was out of scope on 2026-08-28. |
| **Fixed** | 2026-08-28 |
| **Active** | yes |

### REG-277 — The subscription record could not name its own tenant

| | |
|---|---|
| **Bug class** | `two-endpoints-one-question` |
| **Module** | `super-admin`, `platform-runtime` |
| **Bug record** | BUG-1748 |
| **Root cause** | The runtime record path fell through to a bare `prisma.subscription.findUnique({ where: { id } })` with no `include`, while the list called `listSubscriptions()`, which loads `tenant` and `plan` and projects them. So a subscription showed Tenant, Plan and Price as "Not set" one screen after the list had rendered all three correctly. The ids were in the payload; nothing resolved them. The price had a second cause: the runtime resolves a lookup's label from `label` / `name` / `displayName` on the relation beside it, and a `PlanPrice` row carries none of those. |
| **Regression test** | `services/api/src/modules/super-admin/subscription-record-shape.spec.ts` |
| **Scenario** | The include is declared once and used by both the list and the single-record read; both project through one function; the runtime record path resolves subscriptions through it rather than bare-fetching; and the composed price label names its unit and cadence. |
| **Proven to fail without the fix** | Every assertion names a symbol that did not exist before — `SUBSCRIPTION_INCLUDE`, `projectSubscription`, `getSubscription`, `describePlanPrice`. |
| **Note** | Asserted against the source rather than executed, because the defect is *two code paths diverging* and neither path was wrong on its own terms — a behavioural test would pass against whichever one it happened to call. The price label carries the unit for a reason worth keeping: a per-seat amount rendered bare reads as the whole bill, and 300 against 25 seats is not 300. |
| **Fixed** | 2026-08-28 |
| **Active** | yes |

### REG-278 — Plans that could not be sold and could not be removed

| | |
|---|---|
| **Bug class** | `schema-default-decides-policy` |
| **Module** | `super-admin` |
| **Bug record** | BUG-1749, BUG-1755 |
| **Root cause** | `Plan.isPublic` defaults to `true`, so a plan created through the console reached the catalogue while carrying no `PlanPrice` rows — and checkout sells from `PlanPrice`. The plan advertised itself and could not be bought. With no delete route for a plan it could not be withdrawn either; two are in production in that state. Alongside it, `mapPlan()` never serialized `publicationStatus` or `salesModel`, so the Plans list — which declares Publication as its leading column — rendered an em dash for every row and could not answer the question it exists to answer. |
| **Regression test** | `services/api/src/modules/super-admin/plan-lifecycle.spec.ts` |
| **Scenario** | A plan is created `DRAFT` and writes no `isPublic` literal; a plan with no prices and no subscriptions can be deleted; one with either is refused with a message naming the reasons and pointing at deactivation; the deletion is audited; and `mapPlan` serializes the publication fields while deriving `isPublic` from publication rather than reading the column. |
| **Proven to fail without the fix** | The delete cases exercise a method that did not exist. The serialization cases assert fields the mapper did not send. |
| **Note** | The instructive part is what the *first* attempt got wrong. Writing `isPublic: false` at creation is the obvious fix and `one-self-service-gate.spec.ts` rejected it — BUG-0223 retired that boolean precisely because two gates can disagree, and `publicationStatus` is the only authority. The existing invariant caught a regression being introduced by the fix for a different bug, which is the whole argument for source-level invariants. **Not done:** the bespoke `/plans/new` page still collects legacy base prices and creates no `PlanPrice`. Retiring it needs a runtime create arm that does not exist yet. |
| **Fixed** | 2026-08-28 |
| **Active** | yes |

### REG-279 — A DELETE that did not delete

| | |
|---|---|
| **Bug class** | `verb-and-handler-disagree` |
| **Module** | `super-admin` |
| **Bug record** | BUG-1757 |
| **Root cause** | `DELETE /super-admin/promotions/:id` was wired to `deactivatePromotion()`. It answered 200 with the record body while the row stayed exactly where it was, merely inactive, and since the UI offered only Deactivate there was no way to remove a promotion at all — a mistyped one was permanent. |
| **Regression test** | `services/api/src/modules/super-admin/promotion-deletion.spec.ts` |
| **Scenario** | A promotion with no redemptions is deleted and audited; one with redemptions is refused without touching the row; the refusal names the promotion, the redemption count and deactivation as the alternative; a missing promotion 404s. |
| **Proven to fail without the fix** | `deletePromotion` did not exist; `DELETE` reached the deactivation handler. |
| **Note** | Not hard-deleting commercial records is a defensible policy and the reason this was written the way it was. It protects *history* — so the line is drawn at redemption rather than at existence: a promotion that never applied to anything discounted nothing, is referenced by no invoice, and was seen by no customer. The UI change matters as much as the route: the API's refusal message is surfaced verbatim, because a generic failure sends the operator back to the button that never worked. |
| **Fixed** | 2026-08-28 |
| **Active** | yes |

### REG-280 — A worker that was not running, and could not be seen not running

| | |
|---|---|
| **Bug class** | `deployment-config-drift` |
| **Module** | `outbox`, deployment |
| **Bug record** | BUG-0904, BUG-0767 |
| **Root cause** | `render.yaml` declares `OUTBOX_WORKER_ENABLED: "true"` and always did, but the live service was configured by hand in the dashboard and the file has never been applied. With the flag absent `OutboxDispatcherService` never polled, and `ProvisioningRequestedHandler` is an outbox consumer — by its own header the only thing that creates a self-service tenant. So on production a customer could pay and no workspace was ever built; `PROVISIONING_REQUESTED` rows simply accumulated undelivered. |
| **Regression test** | `services/api/src/app.service.spec.ts` |
| **Scenario** | `/api/health` reports `outboxWorker.enabled`, distinguishing "off" from "not reported at all". The deployment-side half is the `outbox worker is draining events` check in `scripts/smoke-deployment.mjs`, which fails when the service it points at is not draining the outbox and fails differently when the service is too old to answer. |
| **Proven to fail without the fix** | The health payload had no such field, so the smoke check fails against any deployment predating this change — including production as of 2026-08-28. |
| **Note** | The repository half was never wrong: `render.yaml` and `docs/environment-variables.md` both declared this correctly the whole time. So no unit test could have caught it, and this entry exists to record that the *only* durable guard for a config-drift class is making the drift observable from outside. The startup log already said the worker was disabled — once, at boot, into a stream nobody reads — while `/api/health` answered `status: ok` regardless. A log is not a check. **The production fix itself was made by the repository owner adding the variable, not by this branch**, and the value on the service still cannot be asserted from here; what changed is that a smoke run can now ask. |
| **Fixed** | 2026-08-28 |
| **Active** | yes |

### REG-281 — A tile that counted 11 and linked to 0

| | |
|---|---|
| **Bug class** | `one-rule-spelled-three-times` |
| **Module** | `platform-monitoring`, `apps/admin` |
| **Bug record** | BUG-1750, BUG-1420 |
| **Root cause** | "Critical" was defined in three places and they disagreed. The overview metric counted `severity: 'ERROR'` exactly; the incidents view had been taught to fold case by BUG-1420; and the tile's link filtered on `severity=CRITICAL`, a value nothing in the system stores. `severity` is free text and production holds 1,466 lowercase rows against 5 uppercase, so the metric read 11 and the screen it opened returned 0 of 0. A fourth copy sat in the admin page, translating `viewId=critical` into `severity=ERROR`. |
| **Regression test** | `services/api/src/modules/platform-monitoring/incident-severity-case.spec.ts` |
| **Scenario** | The metric and the view produce the same where clause; the severity list appears exactly once in the service source; and the metric counts through the shared definition rather than a literal. Separately, `apps/admin/lib/monitoring-overview.spec.ts` asserts the tile links to the view and *not* to a severity value. |
| **Proven to fail without the fix** | The single-definition assertion counts occurrences in the source, so restoring either duplicate fails it. The link assertion is written negatively for the same reason. |
| **Note** | BUG-1420 fixed the view and left the metric carrying the original defect — which is the shape worth remembering: a case-folding fix applied to the reader somebody noticed, and not to the reader they did not. Promoting `severity` to an enum with a normalising migration is still the deeper fix and still needs an ExecPlan; the duplicated spellings in the `in` list stay load-bearing until then. |
| **Fixed** | 2026-08-28 |
| **Active** | yes |

### REG-282 — A triage queue full of things nobody should triage

| | |
|---|---|
| **Bug class** | `expected-outcome-recorded-as-failure` |
| **Module** | `error-logs`, `platform-monitoring` |
| **Bug record** | BUG-1754 |
| **Root cause** | The ingest path recorded every non-2xx response with `supportStatus` defaulting to `NEW`, which means "a human needs to look at this". Ordinary session expiry (`401`) and requests for routes that do not exist (`404`) never did. 1,588 rows accumulated and the newest pages were almost entirely these, burying eleven critical items nobody had touched. |
| **Regression test** | `services/api/src/modules/error-logs/expected-protocol-outcome.spec.ts` |
| **Scenario** | Session `401`s and unmatched-route `404`s are classified as routine and recorded as `NOT_AN_INCIDENT`; everything else keeps its place in the queue, including `400` validation rejections, `404`s naming a record, `401`s that are not about the session, and anything unrecognised. |
| **Proven to fail without the fix** | The classifier did not exist; every row was born `NEW`. |
| **Note** | The load-bearing assertions here are the negative ones. The record proposing this fix also suggested sweeping `400` client validation rejections, and that would have been a serious mistake: BUG-1742 — no lead could be created from Platform Admin, for anyone, in production — presented as exactly that, a 400 saying `partnerId must be a UUID`. The distinction is not "did the client send something invalid" but "could the client have sent something valid". A classifier that guesses wrong in this direction hides defects; guessing wrong the other way costs one row somebody dismisses. **The existing 1,588 rows were not repaired** — `npm run repair:routine-incidents` exists, has a `--dry-run`, touches only rows still `NEW`, and has not been run against production. |
| **Fixed** | 2026-08-28 |
| **Active** | yes |

### REG-283 — Empty lists that blamed filters nobody set

| | |
|---|---|
| **Bug class** | `one-message-for-two-states` |
| **Module** | `packages/config`, `apps/admin` |
| **Bug record** | BUG-1752, BUG-1559, BUG-1558, BUG-1654 |
| **Root cause** | The admin registry composed one static string for every empty list: "Create a &lt;thing&gt; or adjust the current view and filters." It blamed filters whether or not any were set, so a new workspace told its first operator that a search they had never run was hiding data that did not exist; and it instructed the operator to create a record on invoices, payments and commissions, which offer no create control and whose records arrive from elsewhere. The same sentence also produced "Create a invoice", and the row count read "1 records". |
| **Regression test** | `packages/config/empty-list-message.test.js` |
| **Scenario** | The unfiltered message mentions neither "filter" nor "search"; the filtered message says the filters are why and offers to clear them; a create suggestion appears only where a create control exists and never on a filtered list; screens that cannot create records say where they come from; and the indefinite article is chosen by sound, so "an invoice" and "a user" and "an hour". |
| **Proven to fail without the fix** | The unfiltered assertion is written as a negative on the exact words the old string contained. |
| **Note** | BUG-1654 fixed the first half in `apps/web` and `apps/admin` kept the defect for months, which is the entire reason this lives in `packages/config` rather than in either app. Whether a list is filtered is decided by the list and passed in, never recomputed here — the table already tracks it, including operators that filter without a value. The view key is deliberately not counted as a filter: a view is where the operator navigated to, and "Resolved" being empty is good news rather than something to clear. |
| **Fixed** | 2026-08-28 |
| **Active** | yes |

### REG-284 — Destructive dialogs that did not say what they destroyed

| | |
|---|---|
| **Bug class** | `confirmation-without-information` |
| **Module** | `apps/admin` runtime |
| **Bug record** | BUG-1560, BUG-1756 |
| **Root cause** | The single-record dialog rendered the action's static `confirmTitle`, which cannot name a record. The bulk dialog said "Delete selected records?" with no count and no names, and the list showed no selection count either — so nothing anywhere on screen told the operator whether they were about to delete one row or every row on the page. |
| **Regression test** | `apps/admin/lib/runtime/destructive-confirm.spec.ts` |
| **Scenario** | A single delete names the record in its title; a bulk delete states the count, agrees in number, names up to five and counts the rest; a selection whose names are unknown is still counted; the action's own wording remains the fallback when there is nothing to name; and the list shows "n selected of m" before any dialog opens. |
| **Proven to fail without the fix** | Every assertion exercises copy that did not previously exist. The spec additionally asserts the action bar no longer renders `confirmAction.confirmTitle ?? "Confirm action"`, so reintroducing the static path fails. |
| **Note** | Five is the naming cutoff because forty names turn a dialog into a wall nobody reads, which fails the same way naming none does. The toolbar count matters more than the dialog: a dialog is a last chance, not the first place an operator should learn what they selected. |
| **Fixed** | 2026-08-28 |
| **Active** | yes |

### REG-285 — A humaniser that mangled what it touched

| | |
|---|---|
| **Bug class** | `normalisation-destroys-meaning` |
| **Module** | `apps/admin` runtime |
| **Bug record** | BUG-1753 |
| **Root cause** | The label humaniser lowercased the whole value, replaced every hyphen and underscore with a space, then capitalised each word. That turned `IT / Software` into `It / Software`, `NDA` into `Nda`, `LINKEDIN` into `Linkedin`, and a company size of `11-50` into `11 50` — in every dropdown in the console. Display only; the stored values were always correct. |
| **Regression test** | `apps/admin/lib/runtime/humanize-label.spec.ts` |
| **Scenario** | A hyphen between digits joins them and a hyphen elsewhere still separates words; words with a canonical spelling keep it; ordinary values still title-case as before; and a word that merely *contains* an acronym is not corrupted. |
| **Proven to fail without the fix** | Every range and acronym case asserts output the old implementation could not produce. |
| **Note** | Canonical spellings are a table, not a rule, because no heuristic distinguishes `linkedin` → `LinkedIn` from `facebook` → `Facebook`. The bug record preferred explicit labels over a cleverer humaniser and was right. Two things to know: `title` stays a hoisted function declaration rather than `const title = humanizeLabel`, because `definitions` is evaluated at module scope and calls it from above — a const puts it in its own temporal dead zone and every import throws, which is how this was first written and immediately caught. And six other copies of the old implementation remain elsewhere in the admin app; they render things other than lookup values and were left alone, so they are the likeliest place for this to recur. |
| **Fixed** | 2026-08-28 |
| **Active** | yes |

### REG-286 — Error modals that showed implementation detail

| | |
|---|---|
| **Bug class** | `internal-vocabulary-reaches-the-user` |
| **Module** | `apps/admin` runtime |
| **Bug record** | BUG-1549 |
| **Root cause** | class-validator composes messages as `<property> <constraint>`, and the property is the DTO's name for the field rather than the form's — so the modal read "primaryContactFirstName must be shorter than or equal to 100 characters", naming something invisible on screen. Separately, "Database constraint failed" is a Postgres failure class rendered as though it were a sentence about the form. |
| **Regression test** | `apps/admin/lib/runtime/humanize-field-error.spec.ts` |
| **Scenario** | The leading DTO property is replaced by the form's label and the constraint half is left exactly as it arrived; nothing changes without a label, or when the message does not begin with the property, or when a shorter property merely prefixes a longer one; and an internal failure class is replaced with a sentence that says where to look without naming a field it cannot identify. |
| **Proven to fail without the fix** | The substitution did not exist; messages were rendered as received. |
| **Note** | Only the name is rewritten, never the constraint — the constraint is the part that says what is actually wrong, and inventing wording for it would mean guessing at rules the frontend cannot see. `partner` must not rewrite the start of `partnerId must be a UUID`, which is why the match is anchored and word-bounded rather than a `startsWith`. The other half of this record — field errors marking the control rather than only appearing in a modal — arrived with REG-274 in the same sweep. |
| **Fixed** | 2026-08-28 |
| **Active** | yes |

### REG-287 — A form whose labels labelled nothing

| | |
|---|---|
| **Bug class** | `visible-but-not-accessible` |
| **Module** | `apps/admin` runtime forms |
| **Bug record** | BUG-1423 |
| **Root cause** | The shared runtime form drew each field's label as a `<span>` and never connected it to the control: no `<label>`, no `id`, no `name`, no `aria-label`, no `aria-labelledby`. The text was visible, so the form looked correct — axe-core rated it critical and found 28 unlabelled controls across four create screens on production. The bespoke forms on the same site were clean, which is what identified the shared component as the cause. |
| **Regression test** | `apps/admin/lib/runtime/form-accessibility.spec.ts` |
| **Scenario** | The field renders a real `<label htmlFor>` bound to a derived id; the control carries that id and a `name`; the error text is associated with `aria-describedby` and `aria-invalid`; the required marker is not the asterisk alone; composite controls point back at the label with `aria-labelledby`; and the attributes reach every control the component can return. |
| **Proven to fail without the fix** | Every assertion names an attribute the component did not render. |
| **Note** | The last assertion counts `{...a11y}` applications rather than naming control types, deliberately: a new control added without them is a new unlabelled field, which is how twenty-eight accumulated. `name` was added alongside `id` because the two do different jobs — one binds the label, the other is what autofill reads — and neither was present, so the fields were both unlabelled and un-autofillable. The second looked like a product decision and was a missing attribute. |
| **Fixed** | 2026-08-28 |
| **Active** | yes |

### REG-288 — Two shells, one mistake, on every screen

| | |
|---|---|
| **Bug class** | `shared-shell-defect` |
| **Module** | `apps/admin`, `apps/web` |
| **Bug record** | BUG-1421, BUG-1673, BUG-0073 |
| **Root cause** | Both application shells owned document structure that belongs to the page. In admin: an outer `<main>` (two landmarks on 47 of 48 audited routes), a "Control Hub" `<h1>` ahead of the page's own (two on all 48), a sidebar outside any `<nav>` landmark, no skip link, and one shared `<title>` on 47. In the tenant workspace: two constant "Workspace" `<h1>` elements before the page's own, so heading navigation announced "Workspace, Workspace, Dashboard" on the payroll screen, the settings screen and an employee's record alike. |
| **Regression test** | `apps/admin/lib/shell-landmarks.spec.ts`, `apps/web/app/components/workspace-shell-headings.spec.ts` |
| **Scenario** | Neither shell renders a `<main>` or an `<h1>`; the admin sidebar is a named `<nav>`; a skip link is the first focusable element and targets the content region; every admin route that can export `metadata` does; and the root layout composes with a title template rather than replacing. |
| **Proven to fail without the fix** | Each assertion names an element the shell rendered or an export the routes lacked. The route walk enumerates the tree rather than a fixed list, so a new page without a title fails it. |
| **Note** | PLAN-019 already warned about this shape — *"The shell is shared, so a defect in it is a defect everywhere"* — and BUG-0073 was the same class, one sidebar class name failing contrast on every screen. Screen-by-screen review keeps missing these because every screen looks equally wrong, so they read as the design rather than as a defect; that is the argument for asserting against the shell rather than against pages. Both records asked to be fixed together because it is the only way the convention ends up shared, and the two specs now hold the same invariants in the same shape. **Two known gaps:** three admin routes are client components, which Next forbids from exporting `metadata`, so they keep the default title; and the duplicate `<main>` the tenant audit reported is not reachable from the source — no shell renders one and no shared layout nests one — so it stays open pending the browser pass that found it. |
| **Fixed** | 2026-08-28 |
| **Active** | yes |

### REG-289 — A password field nothing could name

| | |
|---|---|
| **Bug class** | `layout-decision-removes-a11y` |
| **Module** | `apps/web` |
| **Bug record** | BUG-1655 |
| **Root cause** | The tenant login renders its password control with `label=""` and the shared field shell's label span suppressed via `[&>span]:hidden`, so the visible "Password" text could sit in the heading row beside the "Forgot password?" link. That left the input with no accessible name and no `autocomplete`: a screen reader announced it as unlabelled and password managers were not told what it was. The email field beside it had both. |
| **Regression test** | `apps/web/app/components/ui/login-field-accessibility.spec.ts` |
| **Scenario** | The password control carries an explicit accessible name and `current-password`; the identifier field carries `username` so the two are recognisable as a credential pair; the duplicate visible label stays hidden; and `TextField` declares and actually applies both props. |
| **Proven to fail without the fix** | `TextField` accepted neither prop, so the login could not have passed them. |
| **Note** | The defect is a layout decision with an accessibility consequence, which is why the fix is a name rather than a second visible label — showing the label twice would undo the layout the hiding exists for. The record asked for the admin login to be checked on the theory the two forms shared a starting point; it already binds both labels and declares `current-password`, and that is now asserted rather than merely noted. |
| **Fixed** | 2026-08-28 |
| **Active** | yes |

### REG-290 — An onboarding that could not start, and a message that lied about why

| | |
|---|---|
| **Bug class** | `one-string-two-purposes`, `wrong-relation-target` |
| **Module** | `super-admin` |
| **Bug record** | BUG-1547, BUG-1545 |
| **Root cause** | Two defects on the same screen. The prerequisite failure message reused the checklist's positively-phrased labels — "Onboarding prerequisites are not complete: Industry is selected, Company size is selected" — so the header contradicted the list and the list stated the inverse of the truth. Separately, `CustomerOnboarding.onboardingOwnerUserId` is declared `User?` while the create expression fell back to `customer.assignedToUserId` (declared `PlatformUser?`) and then `actor.platform?.id`, so every admin-created onboarding was rejected by the foreign key. |
| **Regression test** | `services/api/src/modules/super-admin/onboarding-prerequisites.spec.ts` |
| **Scenario** | Every prerequisite check declares both a positive `label` and a negative `unmet`; the failure message is built from `unmet`; no pair is identical bar capitalisation. And the onboarding create writes neither `actor.platform?.id` nor `customer.assignedToUserId` into the owner column. |
| **Proven to fail without the fix** | The `unmet` phrasings did not exist, and the message was built from `label`. Both fallbacks are asserted by name because each was independently wrong. |
| **Note** | The evaluation was never wrong in either case, which is what made both hard to see: `missingItems` filtered correctly and the owner expression was reaching for a sensible value. **BUG-1545 is only half fixed and deliberately so.** Two reads in the same file filter this column by `actor.platform?.id`, so the *relation* is what is wrong — and this codebase's own convention agrees, since `CustomerAccount` carries platform owners as `PlatformUser` and tenant owners as `User`. Repointing a foreign key is a migration with a data question behind it, and the record asks for that to be settled rather than patched. |
| **Fixed** | 2026-08-28 |
| **Active** | yes |

### REG-291 — A plan that could not be sold, and a page size that could not be asked for

| | |
|---|---|
| **Bug class** | `picker-offers-what-the-write-path-rejects`, `constraint-protects-nothing` |
| **Module** | `super-admin`, `partners` |
| **Bug record** | BUG-1555, BUG-1554 |
| **Root cause** | The customer form's plan picker listed every plan, including `QA00591` — inactive, zero prices — and selecting it produced a customer whose preferred plan nothing could bill, because checkout and subscription pricing both read `PlanPrice`. Tenant creation checked only that a plan id was non-null. Separately, `PartnerQueryDto.pageSize` carried `@Min(10)` while the admin console asked its own API for `pageSize=5`, so the screen 400'd on every load — a client and a server disagreeing about a constraint entirely internal to the product. |
| **Regression test** | `services/api/src/modules/super-admin/onboarding-prerequisites.spec.ts` |
| **Scenario** | Tenant creation refuses a plan that is inactive or carries no active price, and names which of the two applies. `listPlans` narrows on `?sellable=true` and the two preferred-plan pickers request it. |
| **Proven to fail without the fix** | The plan guard did not exist — a non-null id was the whole check. |
| **Note** | The picker filter and the write-path check are deliberately both present and are not the same thing: a plan id still arrives from a lead's `agreedPlanId`, from a customer chosen before the plan was retired, or straight from the API, and only the second of the two can refuse those. The guard counts *active* prices, because a plan carrying only inactive ones is as unsellable as a plan carrying none. On the page size: a census found `Min(1)` twice and `Min(10)` once, so the floor was an outlier rather than a rule — and a lower bound on a page size protects nothing, while the upper bound stays because an unbounded page is a way to ask for the whole table. |
| **Fixed** | 2026-08-28 |
| **Active** | yes |

### REG-292 — Dates and owners that were confidently wrong

| | |
|---|---|
| **Bug class** | `sentinel-rendered-as-data` |
| **Module** | `apps/admin` |
| **Bug record** | BUG-1556, BUG-1550 |
| **Root cause** | An absent contract date arrives as an epoch-zero timestamp rather than as null, so it passed every `!value` guard and rendered as `Jan 1, 1970` — two of seven contracts on production showed it. Separately, a lead record displayed `Test User` in its header and `Not set` in its body at the same time, with nothing on screen to say which was right. |
| **Regression test** | `apps/admin/lib/runtime/lookup-disambiguation.spec.ts` and the epoch guards in `apps/admin/lib/formatters.ts` and the runtime date display |
| **Scenario** | A timestamp of exactly zero renders as absent rather than as 1 January 1970, in the shared formatters and in the runtime record page's inline formatter. The lead's owner field names its relation explicitly, the same way the record header does. |
| **Proven to fail without the fix** | The epoch check did not exist; `!value` cannot see a truthy zero-date. |
| **Note** | Exactly zero, not "before a cutoff": midnight UTC on 1 January 1970 to the millisecond is the sentinel, and any other 1970 date is somebody's real data. **BUG-1550's divergence was not reproduced.** Both surfaces read `assignedToUserId`, `readRelationLabel` already composes the name shape the leads repository selects, and from the source they should agree — so the cause is a payload difference the source does not show. What changed is that the body now names the relation explicitly rather than deriving it, removing the one structural difference between the two routes. If a lead still shows two owners, the payloads are where to look. |
| **Fixed** | 2026-08-28 |
| **Active** | yes |

### REG-293 — Pickers offering entries nobody could choose between

| | |
|---|---|
| **Bug class** | `identical-options` |
| **Module** | `apps/admin` runtime lookups |
| **Bug record** | BUG-1553 |
| **Root cause** | Lookup labels resolve from the first available name field, so two platform users called "Taimur Israr" — genuinely different accounts — rendered identically, as did two contract templates sharing an agreement name. The operator had to guess, and a wrong guess assigns the wrong owner or generates from the wrong template. The email was on the record all along and was never reached. |
| **Regression test** | `apps/admin/lib/runtime/lookup-disambiguation.spec.ts` |
| **Scenario** | Two entries sharing a label gain a disambiguator — email, then code, key, contract number, version, status, and a shortened id last; a unique label is left alone; a disambiguator identical to the label is skipped; and the option count is unchanged. |
| **Proven to fail without the fix** | Labels were emitted verbatim, so duplicates stayed duplicates. |
| **Note** | Applied only where a label actually repeats. Showing everyone's email beside their name would clutter every picker in the console to solve a problem that exists in two of them, and a disambiguator is only informative when there is something to disambiguate from. The shortened id is a poor answer and is last for that reason — but two identical entries with no way to choose between them is a worse one. The template half of the record asked whether the duplication is display-level or two real records; this makes them distinguishable either way, and which *should* be selectable remains the product decision the record identifies. |
| **Fixed** | 2026-08-28 |
| **Active** | yes |

### REG-294 — Commercial terms published by not touching a field

| | |
|---|---|
| **Bug class** | `dangerous-default`, `filtered-zero-reads-as-nothing` |
| **Module** | `super-admin`, `apps/admin` |
| **Bug record** | BUG-1751, BUG-1745 |
| **Root cause** | The promotions form defaulted Scope to GLOBAL, pre-filled Percent off with 10, and created the promotion Active — so one press of "Add promotion" published a 10% discount against every eligible subscription, with no draft state and no confirmation. Separately, every money aggregate on the Control Hub filters on `currency: reportingCurrency`, and production's stored default said PKR while every payment was QAR: "Collected revenue PKR 0" against two succeeded payments totalling QAR 160, indistinguishable on the screen from having earned nothing. |
| **Regression test** | `services/api/src/modules/super-admin/promotion-safety.spec.ts` |
| **Scenario** | Promotions are created inactive while an explicit `isActive: true` still wins; the form starts with no scope and no amount and refuses to submit without either; an explicit Activate exists and confirms, treating a global scope as the dangerous case. And the dashboard payload reports the currencies its filter excluded, with amounts. |
| **Proven to fail without the fix** | Every assertion names a default that was the opposite, or a field that did not exist. |
| **Note** | Two things deliberately not done, both because they are decisions rather than changes. Whether Stripe or the platform is authoritative for discounts is a product question, so `syncToStripe` stays opt-in — changing the default would be answering it by implementation. And which currency the business reports in is a commercial decision that QA explicitly declined to make; the dashboard now says what it excludes rather than having its filter changed. The honest zero is the fix; the right number is somebody's call. |
| **Fixed** | 2026-08-28 |
| **Active** | yes |

### REG-295 — A policy that could not permit what the page needed

| | |
|---|---|
| **Bug class** | `config-value-cannot-work` |
| **Module** | `packages/config`, `apps/landing` |
| **Bug record** | BUG-1822, BUG-1424, BUG-0040 |
| **Root cause** | The landing deployment's API base URL is configured with an `http://` scheme, so its generated CSP permits `http://api.dijipeople.com/api` while admin and the tenant app permit `https://`. A browser on an HTTPS page blocks a plain-http request as mixed content before CSP is consulted, so the `connect-src` entry matches nothing — harmless while the policy is report-only, and a live break for checkout, plan browsing and lead capture the moment anyone enforces it. |
| **Regression test** | `packages/config/security-headers.test.js` |
| **Scenario** | `securityHeadersForApp` refuses a non-loopback `http://` API origin, failing the build rather than emitting a policy that cannot work. `http://localhost` and `http://127.0.0.1` stay allowed, because those are the correct local answers. |
| **Proven to fail without the fix** | No such check existed; the origin was passed through verbatim into the header. |
| **Note** | Found while *measuring* BUG-1424's premise rather than trusting it — that record says the admin console serves no CSP at all, and all three apps do. The measurement is what turned up the scheme difference, which is an argument for checking a stale-looking record rather than closing it on the strength of the code. The guard follows the stance `packages/config` already takes on loopback URLs: a development value reaching production is a configuration error raised at build time, not something a customer discovers. It cannot assert the deployed value — that lives on the service (see BUG-0905) — only refuse to build a policy around a bad one. |
| **Fixed** | 2026-08-28 |
| **Active** | yes |

### REG-296 — Values formatted against whatever was running them

| | |
|---|---|
| **Bug class** | `runtime-locale-crosses-the-hydration-boundary` |
| **Module** | `apps/admin`, `apps/landing` |
| **Bug record** | BUG-1557, BUG-1561 |
| **Root cause** | Next server-renders a client component on a UTC server and hydrates it in the viewer's browser. Two formatters on the admin dashboard were told to use the runtime's own locale — `new Intl.NumberFormat(undefined, ...)` for every money figure, and `toLocaleString()` for the refresh timestamp — so server and client produced different markup and React logged error #418 on every load. Separately, the signup verification step had no way back, so a buyer who mistyped their admin email could not correct it: the code went to the wrong address and the only route forward was to restart all five wizard steps. |
| **Regression test** | `apps/admin/lib/dashboard-hydration.spec.ts` |
| **Scenario** | Money formats against a fixed locale; the refresh timestamp carries `suppressHydrationWarning`; dates go through the shared formatter; and no client component in `apps/admin` formats against an explicit `undefined` locale. |
| **Proven to fail without the fix** | Each assertion names the exact construct that was there. |
| **Note** | The two halves of the dashboard fix are deliberately opposite and the distinction is the interesting part. An *amount* is the same number everywhere, so it is made deterministic. A *"refreshed at" timestamp* is only useful in the viewer's own time, so the difference is real and is declared rather than removed — formatting it deterministically would have silenced the warning by showing every operator the server's clock, which is a worse screen with a cleaner console. The last assertion walks every client component rather than the dashboard, because the dashboard was unlikely to be the only place somebody reached for a runtime-locale formatter. On BUG-1561: the API already invalidated the previous code on reissue, so the only thing missing was the way back — worth checking before adding invalidation nobody needed. |
| **Fixed** | 2026-08-28 |
| **Active** | yes |

### REG-297 — A workspace address advertised to a buyer that did not resolve

| | |
|---|---|
| **Bug class** | `config-value-inlined-at-build` |
| **Module** | `apps/landing` |
| **Bug record** | BUG-1544, BUG-1644, BUG-0017 |
| **Root cause** | Step 2 of public signup told a prospective customer that `<slug>.dijipeople.com` "is available". Workspaces are served from `<slug>.ws.dijipeople.com`, which the success page and the provisioned tenant both used — so the only wrong statement was the one made while the buyer was deciding to purchase. The value is build-time configuration: `apps/landing/lib/env.ts` reads the canonical resolver, and the deployed bundle had been built with an apex root domain. |
| **Regression test** | `apps/landing/lib/workspace-address.spec.ts` |
| **Scenario** | The landing app resolves the tenant base domain through `getPlatformDomainConfig` and never reads the variable itself; the availability check sends a slug rather than a composed hostname; and the wizard renders the domain it was given rather than composing a second one. |
| **Proven to fail without the fix** | Nothing here fails today — production was measured correct on 2026-08-28 and no code changed. These assertions hold the *property* that kept it correct, and fail for the local env lookup or the hardcoded domain that would break it. |
| **Note** | Closed on measurement rather than on a code read, which is the point worth keeping: `curl -s https://www.dijipeople.com/subscribe` returns `tenantBaseDomain":"ws.dijipeople.com"`. The rebuild that fixed BUG-1644 (REG-271) carried this with it. The record's own caution was worth taking and turned out reassuring — it asks to confirm what the availability check queries before changing any display string, because a check against the wrong hostname would keep answering "available" for the right one. It sends only the slug, so it was never affected. `NEXT_PUBLIC_*` and build-time values are inlined into the bundle, so a corrected variable and a stale bundle look identical from a browser; the evidence above is the *served* value, which is what a customer sees. |
| **Fixed** | 2026-08-28 |
| **Active** | yes |

### REG-298 — One deletion rule, for one record and for many

| | |
|---|---|
| **Bug class** | `record-outlived-its-fix`, `capability-too-coarse` |
| **Module** | `leads`, `platform-runtime`, `super-admin`, `partner-experience` |
| **Bug record** | BUG-0018, BUG-0015, BUG-0016 |
| **Root cause** | `PlatformRuntimeService.remove` and `PlatformRuntimeService.bulkDelete` were two independent switch statements over the same modules, so a module could be deletable one way and not the other. They drifted exactly that way: `leads` was in one and absent from the other, and an operator who selected leads and pressed Delete got `400 Bulk delete is not available for this module` while deleting the same leads one at a time worked. The console offered an action the API refused. |
| **Regression test** | `services/api/src/modules/platform-runtime/generic-delete.spec.ts` |
| **Scenario** | Both paths are driven for all seventeen runtime modules and must answer identically — the six deletable ones delete through each, and the eleven retention-refused ones refuse through each with one message. Deletion requires module write **and** a platform admin role, on both paths. |
| **Proven to fail without the fix** | Mutation-tested, not assumed. Reintroducing the leads exclusion in the bulk case fails two assertions; dropping the admin half of the authorization union fails a third. The suite is deliberately written so the *easy* fix — adding a missing `leads` arm to a second list — would not satisfy it: what is asserted is that both paths agree for every module, which a second list cannot guarantee. |
| **Note** | This entry was rewritten on 2026-08-28, the same day it was written. Its first version guarded the *opposite* behaviour — bulk lead delete withdrawn, decided by the repository owner that morning — and the owner reversed that decision hours later after the production 400 above, asking for bulk delete to be generic across the console. The behaviour it guards changed; the class of defect it guards against did not, and is now stated more strongly. BUG-0015 and BUG-0016, recorded here originally, were both verified as already fixed with no code written; BUG-0015's convergence under a real replay is **still untested** — a local database was offered and the credential supplied did not authenticate. |
| **Fixed** | 2026-08-28 |
| **Active** | yes |

### REG-299 — A rejection that would not say what it rejected

| | |
|---|---|
| **Bug class** | `one-error-code-for-several-causes` |
| **Module** | `billing` |
| **Bug record** | BUG-1543 |
| **Root cause** | The Stripe webhook endpoint can refuse a request for three unrelated reasons — no signature header, a body that is not a raw Buffer, or a signature that does not verify — and all three surface as `400 VALIDATION_FAILED`, because that is the error catalog's code for every 400. Two of Stripe's callbacks were rejected during a real payment on production and working out which had fired meant log archaeology. |
| **Regression test** | `services/api/src/modules/billing/webhook-rejection-diagnostics.spec.ts` |
| **Scenario** | Each refusal logs `stripe.webhook.rejected` naming which check refused it; the signature verification failure is caught rather than propagating uncaught; neither the payload nor the signature is logged; and the response to Stripe is unchanged. |
| **Proven to fail without the fix** | There was no logging on this path at all, and the verification failure had no `try` around it. |
| **Note** | This is diagnosability, not a fix — **the cause of BUG-1543 is still unknown** and that record stays deferred. The three checks need opposite responses, which is why flattening them mattered: a missing header is a caller that is not Stripe, a non-Buffer body is raw-body middleware not running for the route, and a failed verification is either the wrong webhook secret or a forgery. What is deliberately absent from the log is the body and the signature — one is a customer's payment detail, the other is a credential, and neither is the thing worth knowing. Also worth keeping: the rejection raised "a customer may have paid without us knowing", which is the right thing to be paged for. A change that silenced the alert rather than explaining the rejection would have been the wrong one. |
| **Fixed** | 2026-08-28 (diagnostics only) |
| **Active** | yes |

### REG-300 — A screen that did not look like the product it was in

| | |
|---|---|
| **Bug class** | `styling-for-a-mode-that-does-not-exist`, `parallel-shell` |
| **Module** | `apps/admin` |
| **Bug record** | BUG-1883 |
| **Root cause** | `/app-releases` and `/agent-rollout` were hand-rolled pages with their own `<main>` and Tailwind `dark:` variants. The admin console has no dark mode to switch those on, so on a light product the empty state rendered as a dark navy panel and the heading floated outside the standard page header. Both were also top-level Operations entries, a click apart, despite being two halves of one decision. |
| **Regression test** | `apps/admin/lib/desktop-agent-settings.spec.ts` |
| **Scenario** | The screen is on `SettingsShell` and declares no `<main>` of its own; neither it nor its manager component contains a `dark:` variant; both tabs exist on one screen; `/app-releases` and `/agent-rollout` still resolve, as redirects; and the sidebar no longer lists either while the settings index does. |
| **Proven to fail without the fix** | Every assertion names something that was there — the `<main>`, the `dark:` classes, the two sidebar hrefs — or something that was not: the settings route and the redirects. |
| **Note** | The `dark:` classes are the part worth remembering. They were not dead code that happened to be unused; they were the *cause*, because Tailwind emits them and something upstream matched. A variant for a mode a product does not have is not harmless, and nothing else in this app carries one. The redirects are deliberate: the URLs are in bookmarks and in the release runbook, and a move should not read as a deletion. |
| **Fixed** | 2026-08-28 |
| **Active** | yes |

### REG-301 — An action offered where it could only be refused

| | |
|---|---|
| **Bug class** | `screen-never-asked-what-the-api-knew` |
| **Module** | `apps/admin`, `billing` |
| **Bug record** | BUG-1884 |
| **Root cause** | `PaymentRecheckPanel` rendered on every customer record with "Re-check payment with Stripe" as a primary button. On a customer whose payment had succeeded and whose workspace was provisioned, the most prominent action on the record existed only to answer `NO_RECHECKABLE_ORDER`. The API had always known better — `findRecheckableOrder` restricts to `PENDING_PAYMENT`, `PAID` and `FAILED` — but no read exposed it, so the frontend had nothing to branch on. |
| **Regression test** | `services/api/src/modules/billing/services/payment-state.spec.ts` |
| **Scenario** | Every `SubscriptionOrderStatus` maps to exactly one of `CONFIRMED`, `AWAITING`, `FAILED` or `NONE`; a customer with no order is `NONE`; a confirmed state carries the amount, currency, paid date and order number the panel prints; and no unsettled status can report `CONFIRMED`. |
| **Proven to fail without the fix** | The method did not exist. The last assertion is the load-bearing one for future edits: a settled panel on an unsettled payment tells an operator to stop chasing money that has not arrived. |
| **Note** | `DRAFT`, `ABANDONED` and `CANCELLED` all map to `NONE` deliberately — they are neither settled payments nor payments in flight, and a customer record is not the place to explain the absence of a payment nobody started. One decision is not tested here because it is a judgement rather than a mapping: when the state probe itself fails, the panel falls back to showing the full re-check UI. Withholding an operator's tool because a status request failed is worse than showing a button that might answer "nothing to do". |
| **Fixed** | 2026-08-28 |
| **Active** | yes |

### REG-302 — The tenant product could not be opened by a test at all

| | |
|---|---|
| **Bug class** | `surface-with-no-observer` |
| **Module** | `apps/web`, `e2e`, `ci` |
| **Bug record** | BUG-1950, BUG-1951 |
| **Root cause** | `apps/web` — 254 pages, 207 client components, the application every employee of every tenant uses — was never opened by a test. Its `jest.config.js` is `testEnvironment: node` with no jsdom, so nothing in it could be tested through a DOM by any mechanism, and CI started `dev:landing` and `dev:admin` but never port 3001. `playwright.config.ts` defined a `web` base URL that no test consumed, so the config read as though it were in scope; `fixtures/environment.ts` probed landing, admin and api only, so its absence could not even produce a skip. It was invisible rather than missing. |
| **Regression test** | `e2e/tests/flow-h-tenant-sign-in.spec.ts`, `e2e/tests/flow-i-growth-modules.spec.ts`, `e2e/tests/flow-j-tenant-settings.spec.ts` |
| **Scenario** | Sign-in, the workspace picker, and the authenticated shell; every module the Growth plan entitles; settings and the three entitlements that live inside it. Each screen must reach an **intentional state** — its own content or a refusal that explains itself with an error reference — never a blank page and never an unhandled client exception. A list screen shows only the signed-in tenant's records. CI starts `dev:web` and polls 3001, and `probeTenantProduct` reports its absence. |
| **Proven to fail without the fix** | It could not run without the fix: there was no way to reach the app. Its value was immediate rather than theoretical — three defects on the first real run, and a reproduction for a fourth that had been deferred for want of one. |
| **Note** | It closes the backlog item that asked for it, and a third finding — five buttons with no accessible name — is guarded by its own `fixme` in Flow J rather than by this entry. Two things learned building it are worth more than the tests. **A screen that renders is not a screen that passes:** four of the author's own assertions were wrong and only *running* them showed it — the module headings asserted do not exist, which is how BUG-1950 surfaced. **And a fixture can manufacture its own flakiness:** signing in per test spent ~15 logins in five minutes against a limit of 20 per 10 minutes, so `PublicRateLimitGuard` correctly answered 429 partway through and tests that passed one run failed the next on a stuck `/login` — which reads exactly like a broken product. The lockout counters were checked first (zero on both `User` and `Identity`) before the API log gave the real answer. The throttle is not the defect; a login endpoint that did not throttle would be. Documented in `docs/development/browser-e2e.md` with the queries that tell the two apart. |
| **Fixed** | 2026-08-29 |
| **Active** | yes |

### REG-303 — A permission key that nothing enforced

| | |
|---|---|
| **Bug class** | `declared-but-unwired-permission` |
| **Module** | `leave` |
| **Bug record** | BUG-2015 |
| **Root cause** | `POST /leave-requests/:id/approve` and `/reject` were decorated with `leave-requests.read` in **both** permission systems. The dedicated `leave-requests.approve` and `leave-requests.reject` keys existed, were mapped in the RBAC matrix and were granted to roles — and were consulted only for deciding what the dashboard and inbox *display*. An administrator withholding approve from a role hid the button and did not stop the action; anyone who could read a leave request could approve it, including by calling the endpoint directly. |
| **Regression test** | `services/api/src/modules/leave/leave-approval-permissions.spec.ts` |
| **Scenario** | Both routes declare their own legacy key and their own matrix privilege, and **do not** declare `read`. `cancel` is asserted unchanged, because it was always correct. |
| **Proven to fail without the fix** | Mutation-tested: restoring the original decorators fails three of six assertions. |
| **Note** | The negative assertions are the load-bearing ones and the reason this guard is worth more than "the key is present". `toContain('approve')` passes while `read` is *also* declared — and on the matrix side that is not a widening but a total defeat, because `PermissionsGuard` requires **at least one** matrix privilege rather than all of them. A guard written the obvious way would have gone green over the live defect. Read through the `Reflector`, not by grepping: decorators are inherited and composed, and the source cannot show what Nest assembles. |
| **Fixed** | 2026-08-29 |
| **Active** | yes |

### REG-304 - A refusal that named neither the step nor the remedy

| | |
|---|---|
| **Bug class** | `unactionable-refusal` |
| **Module** | `approvals` |
| **Bug record** | BUG-1968 |
| **Scenario id** | QA-RUNTIME-017 |
| **Root cause** | `ApprovalMatrixResolverService.resolveApprovalRoute` expanded every matched matrix rule into a step and `throw`ed on the **first** step that could not bind to an active approver. The message named the internal requirement ("Approval route requires a reporting manager with a linked active user.") and nothing else - not which step in the chain, not what to configure, and not that other steps were also unresolvable. Because the shipped seed gives every tenant a two-step chain (`LINE_MANAGER`, then `ROLE(hr)`) that a new tenant satisfies neither half of, an administrator fixed one step, resubmitted, and met the next with an equally bare message. |
| **Regression test** | `services/api/src/modules/approvals/approval-matrix-resolver.service.spec.ts` |
| **Scenario** | The three-row table in BUG-1968, as unit tests. Both steps unresolvable: refused, naming both by sequence with a remedy each. Sequence 1 resolvable and sequence 2 not: still refused, naming **only** step 2. A fully resolvable chain: unchanged. |
| **Proven to fail without the fix** | Mutation-tested: restoring the fail-fast `throw` fails three of the four new assertions, and leaves the fourth - the resolvable-chain control - passing, which is what it is there for. |
| **Note** | The policy deliberately did **not** change: a chain with a step nobody can approve still refuses, because submitting into it would strand the request with no route out. Only the refusal changed. Two things are worth carrying forward. The **negative** assertion is again the load-bearing one - `not.toBe('Approval route requires a reporting manager with a linked active user.')` is the whole difference between the fix and the defect, and any test merely looking for "manager" would have passed against the live bug. And the remedy text is derived from the thrown message rather than from a new error type per step, on purpose: the six refusals in `resolveApprovers` are the single list of what can go wrong, and a parallel enum would be a second list to drift from the first. The fallback returns the original message, so a refusal added later degrades to the old behaviour instead of losing its text. **What this does not fix:** the seed still ships a chain no new tenant can satisfy, and the Approval Matrices screen still gives no configuration-time warning. Both are open product decisions on BUG-1968. |
| **Fixed** | 2026-08-29 |
| **Active** | yes |

### REG-305 - A related record created without its parent

| | |
|---|---|
| **Bug class** | `wrong-question-in-a-guard` |
| **Module** | `apps/web` runtime |
| **Bug record** | BUG-2011, BUG-1961 |
| **Scenario id** | QA-RUNTIME-020 |
| **Root cause** | `standard-module-data.adapter.ts` injected the parent foreign key into the create body only when `!input.subgrid.api` - whether the subgrid was *configured* - instead of whether the resolved create path had actually consumed `{parentId}`. Seven declared subgrids configure an `api` block with a **flat** create path, so for those the parent id went in neither the path nor the body. `employee-data.adapter.ts` had no injection at all and was one flat `createPath` from the same failure. |
| **Regression test** | `apps/web/lib/runtime/related-record-parent-key.spec.ts` |
| **Scenario** | Creating from a related list posts the parent foreign key in the body when the create path does not name `{parentId}`, and does not duplicate it into the body when the path does. Every declared subgrid in both registries - standard modules and the settings adapter registry - can supply the parent id one way or the other. |
| **Proven to fail without the fix** | Mutation-tested: restoring the `!input.subgrid.api` guard fails the body assertion. |
| **Note** | **Six of the seven failed loudly and the seventh did not, which is the part worth remembering.** Department > Teams returned **201** and created a team with `departmentId = null` - a team that never appears in any department list, so nothing surfaces it and no error is ever raised. A guard that can be wrong in a way that returns success cannot be trusted to announce itself, which is why the regression asserts the request body rather than the response. There was **no test anywhere in `apps/web`** exercising related-record creation when this was found; the nearest miss, `standard-module-views.spec.ts`, already iterated every module spec and asserted nothing about `relatedTabs` sitting in the same object. The spec walks the settings adapter registry too, where six of the seven live and which is not in `SPECS` at all - a guard over only the standard modules would have reported the class closed with most instances still open. It also asserts that it found tabs to check, because an `it.each` over an empty array is green. |
| **Fixed** | 2026-08-29 |
| **Active** | yes |

### REG-306 - A leave entitlement that never became a balance

| | |
|---|---|
| **Bug class** | `half-built-model` |
| **Module** | `leave` |
| **Bug record** | BUG-1967 |
| **Scenario id** | QA-RUNTIME-021 |
| **Root cause** | The allocation half of the leave balance model was never implemented. `LeavePolicyRule.entitlementDays` was validated, stored and displayed, and nothing read it into a balance. `LeaveBalance` was written in exactly one place - on approval - and that write only ever decremented: `totalAllocated` was created as literal `new Prisma.Decimal(0)` and incremented nowhere. Since `LeaveType.consumesBalance` defaults to true, the balance gate refused every leave request on every tenant unless a row had been seeded by hand. |
| **Regression test** | `services/api/src/modules/leave/leave-entitlement.service.spec.ts` |
| **Scenario** | Allocation follows the policy that **wins** for each employee, not the assignment that triggered it; `totalRemaining` is derived and `totalUsed` never moves; it is idempotent; an employee covered by no policy is left alone rather than zeroed; a negative remaining is not clamped. |
| **Proven to fail without the fix** | Mutation-tested: an implementation that resolves the policy once rather than per employee passes five of the six assertions and fails only the first. |
| **Note** | **Configuration can be validated, stored, displayed and reviewed while the thing it configures does not exist.** Nothing about `entitlementDays` looked wrong in isolation; what was missing was a reader, and a missing reader has no code to inspect. Worth carrying to any other configured-number-with-a-consumer in this codebase. The design decision is the part most likely to be got wrong twice: exactly one policy wins per employee by specificity, so allocation re-resolves **per employee** exactly as the balance gate does. Allocating the triggering assignment's own entitlements would write a number no governing policy justifies - worse than the original bug, because uniformly blocking is at least visible. That is why `resolveApplicableLeavePolicy` was extracted to `LeavePolicyResolverService` and shared rather than reimplemented. **Deliberately not done:** no backfill of existing tenants, whose balances stay at zero until the next assignment write. A backfill rewrites balances on live tenants including one configured around this bug, and belongs in a RELEASE task with its own rollback. |
| **Fixed** | 2026-08-29 |
| **Active** | yes |

### REG-307 - A save that failed with field errors the form could not render

| | |
|---|---|
| **Bug class** | `silent-degradation` |
| **Module** | `apps/web` |
| **Bug record** | BUG-1966 |
| **Root cause** | `ModuleRuntimeCommandHandler` withheld the runtime's technical error dialog whenever a failed command carried field-level errors, assuming each would be rendered inline against its own control. That holds only while the form renders a control for every field the server can name, and it does not. `SubmitLeaveRequestDto` rejects `ownerId` and `status`; both live in the record-status header and appear in no form section, so the inline path had nothing to draw and the dialog had already been suppressed. A 400 produced no toast, no banner, no invalid field and no `[role=alert]` anywhere in `main` — the request was visible only in the network panel. |
| **Regression test** | `apps/web/lib/runtime/command-failure-visibility.spec.ts` |
| **Scenario** | `fieldValidationErrorsAreVisible` answers the only question that licenses silence: is at least one errored field actually on the active form? False for the real leave-request pair against a form of leave type, dates and reason; true when one named field is on the form, and true when only some are. Both error shapes are read — the array form the API contract emits and the map form — at the root and under `details`. False when there are no field errors, and false when there is no active form, so a failure with nowhere to render always reaches the dialog. |
| **Proven to fail without the fix** | The predicate it replaced, `hasFieldValidationErrors(result.data)`, returned true for any field error whatever the form contained. The first spec case is the exact production payload and now returns `false`, the value that lets the dialog through; under the old predicate the same input returned `true`. The function is new, so the proof is that inversion at the call site rather than a revert of the function. |
| **Note** | Suppressing a dialog "because the errors will render inline" is a claim about the form, made in a component that never looked at the form. The fix does not add an error surface; it stops the runtime asserting something it had not checked. Because the check keys off the active form rather than an exempt-field list, any DTO that grows a field the form does not render now fails loudly rather than silently. |
| **Fixed** | 2026-08-29, branch `agent/starter-blocker-fixes` |
| **Active** | yes |

### REG-308 - A settings toggle wired to nothing

| | |
|---|---|
| **Bug class** | `declared-but-unwired-control` |
| **Module** | `timesheets` |
| **Bug record** | BUG-2045 |
| **Scenario id** | QA-SETTINGS-005 |
| **Root cause** | `timesheets.auditBackgroundJobs` existed in the settings catalog, rendered on screen as "Audit background jobs", and was read by nothing. Every `TIMESHEET_BACKGROUND_JOB_COMPLETED` was audited regardless. On one tenant 216 of 305 audit rows were that action - machine events with no actor decision behind them, produced as a side effect of 61 manual attendance entries, crowding out the human actions an auditor opens the log to find. |
| **Regression test** | `services/api/src/modules/timesheets/timesheet-job-audit.spec.ts` |
| **Scenario** | Turning the setting off stops the audit row; turning it on writes it; a tenant that expressed no preference gets the decided default of off; a settings read failure fails closed without losing the job. |
| **Proven to fail without the fix** | The off case is the assertion that did not hold: nothing read the value, so the row was written whatever the setting said. |
| **Note** | Third instance of this class in the register, after REG-303 (a permission key nothing enforced) and REG-224 (a validation DTO nothing referenced). **A control that exists and is not connected is worse than an absent one**, because the administrator who set it believes they have drawn a boundary. The decided default is `off` and deliberately differs from the catalog's declared `true` - the catalog value is what an unconfigured tenant is *shown*, and changing it is a settings-catalog migration. **Three siblings remain unwired:** `auditEntryChanges`, `auditPolicyResolution` and `auditExports`, in the same category, all on screen, all read by nothing. Only `auditBackgroundJobs` was in scope. |
| **Fixed** | 2026-08-29 |
| **Active** | yes |

### REG-309 - A seeded approval chain no new tenant could satisfy

| | |
|---|---|
| **Bug class** | `unsatisfiable-default` |
| **Module** | `approvals` |
| **Bug record** | ITEM-0113 |
| **Scenario id** | QA-RUNTIME-022 |
| **Root cause** | Provisioning seeded leave as two **active** steps - sequence 1 `LINE_MANAGER`, sequence 2 `ROLE(hr)`. Every matched step must bind to an active approver or the whole submission is refused, and a newly provisioned tenant satisfies neither: nobody has a reporting manager, and nobody holds `hr`. Leave was blocked on day one for every customer, by default rather than by misconfiguration. The seed did guard against a role that does not exist - but checked only that the role *existed*, never that anybody *held* it, and `ROLE(hr)` passed that guard on every tenant while being unroutable on all of them. |
| **Regression test** | `services/api/src/modules/approvals/default-approval-matrices.spec.ts` |
| **Scenario** | Every **active** seeded step must be bindable on a freshly provisioned tenant - which today means a `ROLE` step naming a role provisioning guarantees a member for. The richer line-manager chain is kept, seeded inactive, as a template. |
| **Proven to fail without the fix** | Mutation-tested: restoring the shipped chain - both steps active - fails three of the eight assertions. |
| **Note** | The constant was moved from `prisma/seed-config.ts` to `src/modules/approvals/default-approval-matrices.ts` **so that it could be tested at all**: the seed file creates a Prisma client at import time and jest's rootDir is `src`, so no spec could have imported it and none placed beside it would have run. That is worth generalising - a default nothing can import is a default nothing can check, and this one was wrong for every tenant the product ever provisioned. **Satisfiable is not satisfied:** provisioning creates the owner `INVITED` and the resolver requires `ACTIVE`, so the chain routes from the owner's first sign-in rather than from the instant the tenant exists. That is still a real improvement, because signing in is a precondition of using the product and building a hierarchy is not. |
| **Fixed** | 2026-08-29 |
| **Active** | yes |

### REG-310 - A department that had no scope to be outside of

| | |
|---|---|
| **Bug class** | `wrong-question-in-a-guard` |
| **Module** | `organization` |
| **Bug record** | BUG-1957 |
| **Root cause** | `OrganizationService.findDepartmentsForUser` filtered on `department.businessUnitId !== null && visibleBusinessUnitIds.has(department.businessUnitId)`, which answers false for two different situations: a department whose business unit the caller cannot see, and a department that has no business unit at all. Only the first is a scope decision; the second is a row with no scope to be outside of. Because `findDepartmentForUser` reads through that function, and `updateDepartment` and `deleteDepartment` resolve their target through *that*, such a row could not be listed, fetched by id, edited or deleted — while it went on occupying the tenant's unique department name, so no replacement could be created either. Unreachable and immortal at once. |
| **Regression test** | `services/api/src/modules/organization/organization-read-scope.spec.ts` |
| **Scenario** | A department with a null business unit is visible to a tenant-scoped reader and fetchable by id; invisible to a parent-child reader and unfetchable by an organization-scoped one; and reachable by a tenant-scoped **manager**, which is the privilege that makes it repairable rather than merely visible. The pre-existing assertion that departments outside the caller's business units stay hidden is kept untouched as the control. |
| **Proven to fail without the fix** | Mutation-tested: replacing the null-business-unit branch with `false` — exactly the original behaviour — fails two of the nine assertions in the suite, and leaves the narrower-scope control passing, which is what it is there for. |
| **Note** | The fix does **not** widen visibility to every caller, and that restraint is the load-bearing part: a business-unit-scoped caller still cannot see the row, because there is no business unit through which it could be in scope. Only a tenant-scoped caller, who sees the whole tenant by definition, can reach it. A guard written as "show unscoped rows to everyone" would have closed the bug and opened a scope leak. **The writer was found and is not fixed here.** `seedTenantWorkforceReferenceData` in `prisma/seed-config.ts` upserts Human Resources, Operations, Finance and Information Technology with a code, a name and no `businessUnitId` — exactly the four names the QA run found blocked, and `seed:config` runs on every release for every tenant, so these rows exist product-wide and not merely on the demo tenant. Assigning a business unit at provisioning time means choosing one, and a tenant may have none at that point; that is a product decision, filed as ITEM-0115. This regression guards the reachability half only. |
| **Fixed** | 2026-08-29, branch `agent/bugfix-org` |
| **Active** | yes |

### REG-311 - A soft delete under a constraint that did not know about it

| | |
|---|---|
| **Bug class** | `soft-delete-under-a-blind-constraint` |
| **Module** | `organization` |
| **Bug record** | BUG-1958 |
| **Root cause** | Deleting a department is a soft delete — `deleteDepartment` sets `isActive = false` and leaves the row in place — while uniqueness was `@@unique([tenantId, name])` across every row, active or not. The name was therefore never released: a tenant that deleted a department could not recreate one by that name through any route the product offers, and the 409 it got back blamed a record the product had just reported deleted. Root `AGENTS.md` already warns that a soft-delete flag obliges you to update every query that reads it; the uniqueness constraint is one of those readers and was never updated. |
| **Regression test** | `services/api/src/modules/organization/departments-list-contract.spec.ts` |
| **Scenario** | The schema must not declare a full unique on `(tenantId, name)`; a migration must both create the partial `Department_active_tenant_name_key` index carrying the `isActive = true` predicate and drop the old `Department_tenantId_name_key`; `@@unique([tenantId, code])` must survive whole-table; and a P2002 raised on the update path must surface as a 409 rather than a 500. Schema and migrations are read from disk rather than restated, and a control asserts the model body was actually located, because an assertion over an empty array is green. |
| **Proven to fail without the fix** | Mutation-tested twice. Restoring `@@unique([tenantId, name])` to the schema **and** removing the migration directory fails two of the nine assertions, while the code-uniqueness and model-located controls keep passing. Separately, routing the update back through the repository directly so it bypasses the `try`/`catch` fails one. **What this does not prove:** the database constraint itself was never exercised — there is no database in this environment — so the guard establishes that the schema and the migration still agree with each other, not that PostgreSQL accepts the index. |
| **Note** | `@@unique([tenantId, code])` deliberately stays unique across the whole table, and the asymmetry is the design decision most likely to be got wrong on a second pass. `code` is the key provisioning upserts through — `seedTenantWorkforceReferenceData` matches on `tenantId_code` — so scoping *code* to active rows would make that upsert miss an archived row and insert a duplicate department on every release. The name is the human label and is the half this defect is about. **A real standing risk:** Prisma cannot express a partial index, so the constraint lives only in SQL, and a future `prisma migrate dev` will see an index the schema does not declare and offer to drop it. Someone accepting that generated diff silently reverts the fix — which is precisely why the guard reads the migration directory from disk and why it was mutation-tested by removing it. Same arrangement as `PlanPrice`'s active-price uniqueness and `CustomizationColumn`'s primary-name index; this is the third instance in the schema, not a new pattern. Also closed here: `updateDepartment` had never wrapped its repository call the way the create path does, so a rename onto a taken name was already a 500 — pre-existing, but scoping uniqueness to active rows adds a second route to it (reactivating an archived department whose name has since been taken), so it was closed rather than left to be found again. |
| **Fixed** | 2026-08-29, branch `agent/bugfix-org` |
| **Active** | yes |

### REG-312 - Two list endpoints in one product, answering in two shapes

| | |
|---|---|
| **Bug class** | `divergent-list-contract` |
| **Module** | `organization` |
| **Bug record** | BUG-1959 |
| **Root cause** | `GET /api/departments` took `ListMasterDataDto`, which declares no pagination fields, so under the global `ValidationPipe`'s `forbidNonWhitelisted: true` a `pageSize` query parameter was a 400 — "property pageSize should not exist" — while `GET /api/employees` answered with the `{items, meta}` envelope. Every department row was shipped on every load, and any consumer written against the employees envelope broke when pointed at departments. |
| **Regression test** | `services/api/src/modules/organization/departments-list-contract.spec.ts` |
| **Scenario** | With neither `page` nor `pageSize`, the response is the bare array, unchanged. With either, it is the employees envelope with server-computed `total` and `totalPages`. A page beyond the end clamps to the last page rather than returning nothing, and the page size defaults to the employees default when only a page is asked for. |
| **Proven to fail without the fix** | Mutation-tested: making the method ignore both pagination fields and always return the bare array — the pre-fix behaviour — fails three of the nine assertions, and leaves the bare-array control passing. |
| **Note** | **Half of BUG-1959 did not survive being checked, and the record has been annotated rather than quietly narrowed.** Its user-visible symptom — a page-size control that promises to change the page size and does nothing — does not occur. The departments table paginates client-side: `settings-runtime-pages.tsx` passes `paginationMode="client"` and `standard-module-list-page.tsx` slices the set and recomputes the totals from it, so the control works and the footer is correct. The page size never reaches the API, because `settingsListApiPath` builds the request from the adapter's path and does not forward it. That also voids the record's third acceptance criterion: under client paging the array *is* the whole set, so its length is the true total rather than a stand-in for a number the screen failed to fetch. The record's title still describes the disproven half; renaming it implies a file rename, which the generators own. **The shape change is opt-in on purpose.** The bare array is not unique to departments — business units, designations and locations answer the same way, and the settings runtime lookups, `use-employee-lookups.ts` and the holiday calendar manager read it directly. Converting one of the four would have resolved a divergence with `employees` by creating one inside master data, on contracts three frontends, an Electron agent and a .NET gateway consume. So `page` and `pageSize` are optional **with no defaults**: absent, every existing caller gets byte-for-byte what it got before. One honest limitation, stated in the code as well: the slice happens after the visibility filter, not in the query, because department visibility is resolved in memory against the caller's business units — so this bounds the response, not the read. |
| **Fixed** | 2026-08-29, branch `agent/bugfix-org` |
| **Active** | yes |

### REG-313 — An entity-data call site naming an entity the registry never held

| | |
|---|---|
| **Bug class** | `unchecked-cross-workspace-contract` |
| **Module** | `apps/web`, `services/api` data |
| **Bug record** | BUG-2003 |
| **Root cause** | `/users` fetched the generic entity-data endpoint for the logical entity `users`. `ENTITY_REGISTRY` in `services/api/src/modules/data/entity-registry.ts` has only ever held one entity, `employees`, so `GET /data/users` returned 404 before a single row was read. The 404 became an `ApiRequestError` thrown uncaught inside an async Server Component, which puts an error row in the RSC Flight stream and renders the boundary. Not data-dependent: it failed for every tenant, with zero users or ten thousand. It type-checked perfectly, because `entityLogicalName` is a plain `string` on both sides of a contract that spans two workspaces and was enforced in neither. |
| **Regression test** | `apps/web/app/components/entity-data/entity-registry-contract.spec.ts` |
| **Scenario** | Every `buildEntityDataUrl({ entityLogicalName })` call site under `apps/web/app` and `apps/web/lib` names an entity `ENTITY_REGISTRY` declares. Two vacuity guards sit above it: the registry parse must have returned entities and must include `employees`, and the source scan must have found at least one call site. |
| **Proven to fail without the fix** | Mutation-tested: changing `employees/page.tsx:234` to `entityLogicalName: "users"` — which is precisely this defect — fails the suite with `"entity": "users"` in the diff. Restored afterwards. |
| **Note** | **The two vacuity guards are the load-bearing part.** This test is built on a regex over source text, and a regex that matches nothing is green: without them, deleting the registry or breaking the scan would report the class closed. The registry is read out of the API **source** rather than imported, because `apps/web` does not depend on `services/api` and must not start it — the cost is that the parse is textual, which is exactly why it must assert it parsed something. The fix taken was neither of the two the record proposed: rather than registering a `users` entity or deleting the page, the branch that asked for the entity was removed, which does not pre-empt ITEM-0107's decision about whether this screen survives at all. **Three secondary defects on that screen are unfixed and now reachable**, recorded in BUG-2003 rather than refiled: the `userRoles`/`employee` field mismatch, pagination the API never implemented, and `UsersFilterBar` imported and never rendered. |
| **Fixed** | 2026-08-29, branch `agent/bugfix-runtime` |
| **Active** | yes |

### REG-314 — A product link resolving only through a sibling record route

| | |
|---|---|
| **Bug class** | `route-shadowing` |
| **Module** | `apps/web` runtime |
| **Bug record** | BUG-2004, BUG-2014 |
| **Root cause** | Three links pointed at paths with no page, so Next matched each against the sibling dynamic detail route with the literal path segment as the record id. `/approvals/new` was **generated**, not hand-written: `approvalRuntimeSpec` omitted `adapterCapabilities.disableCreate`, so the standard runtime emitted a `system.new` command and promoted it to a primary button; it resolved to `approvals/[approvalId]` with `approvalId === "new"`, fetched an approval that cannot exist, and threw uncaught into the error boundary. `/users/new` and `/users/import` came from the users command bar and the list empty state, resolved to `users/[userId]`, and rendered "ACCESS DENIED — You cannot view this user record" over a 404, telling an administrator they lacked a permission they held for a record that never existed. |
| **Regression test** | `apps/web/lib/routing/route-integrity.spec.ts`, over the route resolver in `apps/web/lib/routing/app-route-table.ts` |
| **Scenario** | Two blocks. For every `StandardModuleRuntimeSpec` in both spec files, either `adapterCapabilities.disableCreate` is declared or `<routeBase>/new` resolves to a real page **without** a dynamic folder consuming its last segment — 21 modules. And every literal internal link in `apps/web/app` — `href`-ish properties, `router.push`/`redirect` calls, and named route constants — resolves to a page under the same condition: 50 links. Both blocks assert they found something to check, because an `it.each` over an empty array is green. |
| **Proven to fail without the fix** | Mutation-tested once per record. Removing `adapterCapabilities.disableCreate` from `approvalRuntimeSpec` fails with `"routeBase": "/approvals"` and `finalSegmentDynamic: true`. Pointing `USER_CREATE_ROUTE` back at `/users/new` fails with `"reason": "matched by (authenticated)/users/[userId]"`. Both restored afterwards. |
| **Note** | **The scan only sees literal strings, and that is deliberate.** A path built from a template literal is not checked, because a path built around a record id is not the mistake this looks for — so this catches this defect and every copy of its shape, not every possible dead link. `/settings/**` is exempted with a comment: the settings runtime serves static-looking paths through `[category]/[settingGroup]/[item]`, where a path naming nothing in the registry is answered by `getSettingsRuntimeItem` returning `notFound()`, which is the opposite of this defect rather than an instance of it. BUG-2014's fix points **New** at `/settings/security-access/identities/users/new`, which resolves through that same dynamic pattern; the Architect confirmed both that `settings/[category]/[settingGroup]/[item]/new/page.tsx` exists and that `next.config.ts` already redirects the users *list* onto the same pattern, where `identities` likewise has no concrete directory — so the product already depends on this resolution and the retarget is not a novel bet. **What is not covered by a test:** the page-level not-found rendering that both fixes added — `approvals/[approvalId]` answering a 404 or 400 with a not-found state, and `users/[userId]` splitting 404 from 403 — is React server-component rendering, and `apps/web` has no jsdom, so nothing asserts it. No create page was built for either module: approvals must not have one, and building two bespoke pages under `/users` would be the wrong thing to leave behind if ITEM-0107 redirects that tree. `Data > Import` was removed outright with its `canImport` gate, there being no users import screen anywhere to point it at. |
| **Fixed** | 2026-08-29, branch `agent/bugfix-runtime` |
| **Active** | yes |

### REG-315 — A server failure classified by a message React had already deleted

| | |
|---|---|
| **Bug class** | `unclassifiable-error-surface` |
| **Module** | `apps/web` |
| **Bug record** | BUG-2013 |
| **Root cause** | `classifyDashboardError` decided what to show by string-matching `error.message` against session-expired, access-denied, not-found and api-error patterns. For anything thrown in a Server Component the message it receives is always React's production placeholder — "Minified React error #441…" — which contains none of those substrings, by design, so server detail does not leak. Every server-side 401, 403, 404 and 500 on every route under `(authenticated)` therefore fell through all four branches and rendered one identical "UNEXPECTED ERROR" screen. Separately, the status tests sat **inside** each branch, below the message heuristics of the branch above, so a 404 whose message happened to contain the word "permission" was answered with ACCESS DENIED. |
| **Regression test** | `apps/web/app/(authenticated)/_lib/classify-dashboard-error.spec.ts` |
| **Scenario** | Both the minified and un-minified #441 placeholders, quoted verbatim, resolve to a deliberate `server-error` variant and explicitly **not** to the `unexpected` fall-through. An explicit HTTP status outranks every message heuristic, including a 404 whose message says "permission". The four message branches stay reachable for client-originated failures, and the fall-through stays reachable. |
| **Proven to fail without the fix** | Mutation-tested: restoring the original classifier verbatim — one branch per variant, each testing status, code and message together in the old order — fails four of thirteen assertions: both placeholder cases, the 404-under-ACCESS-DENIED case, and the greedy `api` substring case. A first, less faithful reconstruction that hoisted all the status tests above all the message tests failed only two, and accidentally fixed the 404 case; the mutation was redone rather than accepted, because an unfaithful mutation understates what the guard is holding. Restored afterwards. |
| **Note** | **This is why the other two records here cost hours to tell apart.** BUG-2003 (an entity-registry mismatch on the API side) and BUG-2004 (a missing frontend route flag) are unrelated in every respect and presented as the same screen with the same error number. The classifier moved out of `error.tsx` into `_lib/` for a mechanical reason worth generalising: it could not be tested where it was, because `apps/web` jest is node-environment with no jsdom, so logic living inside a component is logic nothing can check. The message branches now carry a comment saying they are reachable only for client failures — the failure mode to guard against is someone adding a server-side condition to them, which would be dead code that looks alive. One narrowing beyond the record: `message.includes("api")` was dropped from the api-error branch, where it matched "rapid", "capital" and any message quoting an `/api/` URL, leaving the fall-through nearly unreachable. |
| **Fixed** | 2026-08-29, branch `agent/bugfix-runtime` |
| **Active** | yes |

### REG-316 — A child record pre-filled with its parent's values

| | |
|---|---|
| **Bug class** | `undeclared-inheritance` |
| **Module** | `apps/web` runtime |
| **Bug record** | BUG-2012 |
| **Root cause** | `module-related-subgrid.tsx` handed the quick-create dialog the parent record **whole** as `contextValues`, and `module-quick-create-panel.tsx` spread it into the child form's initial value map. Any field name shared between parent and child therefore opened pre-filled with the parent's value and was posted with it unless the user noticed and overwrote it. Confirmed for Organization > Business Units and Business Unit > Departments (`name`, `description`), Department > Teams (`name`) and State > Cities (`name`, `isActive`, `sortOrder`). Nothing narrowed the set and nothing declared an intent to inherit anything: the inheritance was a consequence of two objects sharing a key. |
| **Regression test** | `apps/web/lib/runtime/related-record-create-values.spec.ts` |
| **Scenario** | The four confirmed collisions encoded as data, each asserting the posted body contains **only** the parent foreign key. A declared inheritance is carried through and nothing else travels with it. A draft value cannot overwrite the parent foreign key. A user's own edit beats an inherited value. Null and empty parent values are skipped rather than seeding a blank. |
| **Proven to fail without the fix** | Mutation-tested: making `resolveInheritedParentValues` return the parent record whole — the previous behaviour exactly — fails five of fifteen assertions, the four collisions plus the narrowing itself. Restored afterwards. |
| **Note** | **REG-305 is in this same code path and must not be undone by this fix.** The parent foreign key still reaches the server by both routes it did before: `buildQuickCreateValues` sets it last, so a draft value cannot displace it, and the data adapters still inject it when the configured create path did not consume it. REG-305's 39 assertions were re-run after this change and pass unchanged, and this suite carries two assertions of its own guarding the key. The mechanism chosen was a declaration — `RelatedSubgridMetadata.inheritParentFields` — rather than deleting the seeding, because some dialog will eventually want to inherit on purpose; the one deliberate inheritance that exists today, a project's `currencyCode` onto a `projectAssignment`, is on the assignment panel's path and was left alone as the precedent. **No subgrid declares the new field**, which is the correct starting state. **Two limits recorded rather than assumed:** the acceptance criterion that a second team can now be created from the same department without a 409 on a derived key is met at the cause — the name is no longer inherited, so nothing derives a colliding key from it — but was **not observed against a running API**; and nothing here identifies or repairs records already created with an inherited value, such as a business unit named after its organization, which is indistinguishable from a deliberate choice without knowing when it was written. |
| **Fixed** | 2026-08-29, branch `agent/bugfix-runtime` |
| **Active** | yes |

### REG-349 — A count read as an array, on the screen that decides whether a plan can be retired

| | |
|---|---|
| **Bug class** | `shape-disagreement-between-two-readers` |
| **Module** | `apps/admin` runtime, `super-admin` |
| **Bug record** | BUG-1953 |
| **Root cause** | `SuperAdminService.mapPlan` publishes the subscription count twice — as `subscriptionCount` and, deliberately, as `subscriptions`, because `validateRuntimeDefinition` resolves every list column against the Prisma model graph and a computed alias resolves to nothing. Both are numbers. The plan record page read the second with `Array.isArray(form.values.subscriptions) ? form.values.subscriptions.length : 0`, and a number never satisfies that test, so every plan fell through to zero — the value that makes the Overview tile render "No tenant is billed on this plan yet." The Plans list read the same field as a number and showed 2. |
| **Regression test** | `apps/admin/lib/runtime/plan-subscription-count.spec.ts` |
| **Scenario** | `planSubscriptionCount` returns the count for the exact production payload (`{ subscriptions: 2 }`), for the explicit `subscriptionCount` field, and for the relation-array shape `PlatformRuntimeService.findGeneric` genuinely returns for a plan. Zero stays zero; a string, a NaN and a negative are refused rather than coerced. |
| **Proven to fail without the fix** | Mutation-tested: restoring the original inline expression inside the helper fails three of the six assertions, including the production payload. |
| **Note** | Neither reader was miscounting. Two readers of one payload disagreed about its *shape*, and the wrong one failed into a value that reads as a confident factual claim rather than as an error — "no tenant is billed on this plan" is what an operator consults before archiving or repricing a plan. **A wrong answer that is indistinguishable from a legitimate one cannot announce itself.** The array branch is kept rather than simplified away because both shapes really exist in this codebase: the runtime GET for a plan and `findGeneric` return `subscriptions` differently. Same lesson as `planEntitlementKeys` beside it. |
| **Fixed** | 2026-08-29, branch `agent/bugfix-admin` |
| **Active** | yes |

### REG-350 — Two price schedules rendered as one price

| | |
|---|---|
| **Bug class** | `unrelated-rows-presented-as-a-pair` |
| **Module** | `apps/admin` plans, `super-admin` pricing |
| **Bug record** | BUG-1954 |
| **Root cause** | The plan detail tiles looked each billing cycle up independently — `prices.find(p => p.billingCycle === 'MONTHLY' && p.isActive !== false)` and the same for `ANNUAL` — with nothing tying the two rows to one currency or one billing model. Starter carries twelve active `PlanPrice` rows (PKR/QAR/USD x per-seat/flat x monthly/annual), `PlansRepository` orders them `currency asc, billingCycle asc`, and within one currency and cycle the per-seat and flat rows tie. So the monthly tile resolved to PKR per-seat 300 and the annual tile to PKR **flat** 120,000 — 12,000 x 10, a real stored price from the other schedule. The caption followed: 300 x 12 = 3,600 is less than 120,000, the saving clamped to zero, and the tile asserted "No annual discount against monthly billing" for a schedule that encodes two months free. |
| **Regression test** | `apps/admin/lib/runtime/plan-headline-prices.spec.ts` |
| **Scenario** | Starter's real production schedule, in the order the API sends it, must yield PKR 300 against PKR 3,000 and a 17% caption — and explicitly **not** 120,000. Then the same invariant per currency: QAR whole units (8 / 80) and **USD fractional units (2.2 / 22)**, which is the minor-unit case — nothing multiplies or divides by 100 in either direction, and the fractional currency must produce the same 17%. Plus a flat-only plan, deactivated rows, duplicate active rows for one cycle, a dearer annual price clamping to zero saving, and a plan with no priced rows. |
| **Proven to fail without the fix** | Mutation-tested: restoring the two independent lookups fails eight of the fourteen assertions, including the PKR pairing, the explicit "annual is never 120,000" assertion, the discount caption and the QAR case. |
| **Note** | **A single-currency assertion would have passed against the live bug**, which is why the guard walks three currencies and includes a fractional one: PKR and QAR are whole-unit in this schedule, so a rescaling defect would hide in them and only USD 2.2 exposes it. Worth carrying forward on any money surface here. Two things about the diagnosis: the record's arithmetic ("120,000 is not 3,000, not 300 x 12, not 3,000 x 100") was right and led away from the answer, because the number came from a *different row*, not from a transform of the displayed one — when a money figure matches no transform of its neighbour, look for another row before looking for another formula. And the fix necessarily makes a product choice: one headline pair for a twelve-price plan is lossy whichever row it picks, so the tiles now name the schedule they show ("Per seat, PKR") and say how many others exist. Per-seat is preferred over flat because flat rows are `SALES_ASSISTED` and self-service checkout cannot reach them. **No stored price was touched and no seed was run** — `seed:commercial` would have rewritten the live QAR and USD schedules. |
| **Fixed** | 2026-08-29, branch `agent/bugfix-admin` |
| **Active** | yes |

### REG-351 — A provider callback that arrived early, refused as a bad payload

| | |
|---|---|
| **Bug class** | `wrong-status-for-a-race` |
| **Module** | `billing`, `platform-events` |
| **Bug record** | BUG-1543 |
| **Root cause** | A public self-service signup has no tenant until the payment authorises provisioning to create one, and Stripe's `customer.subscription.created` and `invoice.paid` callbacks routinely arrive before provisioning finishes. `resolveSubscriptionContext` and `resolveInvoiceContext` then found nothing to attribute the event to and threw `BadRequestException`, which `HttpExceptionFilter` renders as `400 VALIDATION_FAILED` — the status asserting the *caller* sent something malformed. Each also marked the stored event `FAILED` and recorded a `STRIPE_WEBHOOK_PROCESSED` platform event with result `FAILED`, and the notification rule matching `^STRIPE_WEBHOOK` raises its CRITICAL "a customer may have paid without us knowing" alert on exactly that. Two callbacks, two 400s, one critical alert, on a payment that succeeded. |
| **Regression test** | `services/api/src/modules/billing/services/webhook-event-not-ready.spec.ts` |
| **Scenario** | With an unactivated `SubscriptionOrder` for the event's Stripe customer, `processStripeEvent` answers `INTEGRATION_EVENT_NOT_READY` (409, not 400), names the order number, leaves the stored event `RECEIVED` so Stripe's redelivery reprocesses it, and records the platform event as `IGNORED` so no critical alert fires. With **no** order in flight the same event still fails, still records `FAILED` and still alerts. An unknown Stripe event type is ignored and answered 200. The controller declares no `@Body()`, still takes the raw request and the signature header, and still calls `verifyWebhookSignature`. |
| **Proven to fail without the fix** | Mutation-tested: removing the `assertNotAwaitingProvisioning` call from the subscription resolver fails four of the seven assertions — the status code, the order name, the stored-event state and the alert suppression — while leaving the three controls green. |
| **Note** | **This was not verified against a live Stripe, and could not be from here.** The guard is a unit test over `processStripeEvent` with a fake Prisma; no payment, no webhook delivery and no Stripe environment was exercised anywhere in this work. No Stripe API call, price sync, mode change or configuration change was made; the mode stays as the accepted-risk decision on BUG-0903 left it. Specifically unverified: that the two rejections in the 2026-08-26 incident were these two branches rather than a third; that redelivery timing clears the race in practice; and the end-to-end absence of the alert on a real paid signup. **Read this entry as covering the code path, not the behaviour in production.** The 2026-08-28 diagnostics guarded by REG-299 will name the branch if it recurs. This entry supersedes REG-299 as BUG-1543's `RegressionId`; REG-299 stays active and still guards those diagnostics, which are unchanged. **The suspected cause was wrong and is worth recording as wrong**: the natural theory is the global `ValidationPipe` with `forbidNonWhitelisted` rejecting a field Stripe added, which would be a genuine design error — but this route declares no `@Body()`, so the pipe never sees a Stripe payload, and an unknown event type already falls through to `IGNORED` and a 200. Two deliberate choices went the less obvious way. The response stays a **non-2xx**, because Stripe's redelivery is the only thing that writes the `Invoice` and `Payment` rows for a self-service order — answering 200 would have read better against the record's acceptance criterion and lost them, and is why the original incident lost nothing despite the 400s. And the stored event stays `RECEIVED` rather than `IGNORED`, because `processStripeEvent` short-circuits `IGNORED` as a duplicate and would lose the same rows. Silencing the alert was explicitly the wrong fix; what changed is that a payment which succeeded no longer looks like one that went missing. |
| **Fixed** | 2026-08-29, branch `agent/bugfix-admin` |
| **Active** | yes |

### REG-352 — A validation step that did not run the rules it validated against

| | |
|---|---|
| **Bug class** | `validation-that-does-not-predict-the-operation` |
| **Module** | `platform-runtime`, `super-admin` onboarding |
| **Bug record** | BUG-1548 |
| **Root cause** | `POST /platform-runtime/customer-onboarding/validate` ran `CreateCustomerOnboardingRecordDto` and returned success. `POST /platform-runtime/customer-onboarding` ran the **same DTO** and then nine further checks in `PlatformLifecycleService` — sub-status, customer existence and ownership, an onboarding already active for the customer, unmet customer prerequisites, the service-account pairing, tenant slug validity, and the slug already being taken. Five of the nine produce a 400 and two a 409, which is why the reported "400 case" looked uncharacterised: there was no single 400 to characterise. The divergence was never in the schema. |
| **Regression test** | `services/api/src/modules/platform-runtime/customer-onboarding-validate-agrees-with-create.spec.ts` |
| **Scenario** | Validate in create mode runs the create rule set; the 409 for an already-active onboarding, the unmet-prerequisites 400 and the taken-slug 409 are each reported with create's own wording; a DTO failure still short-circuits before the business rules, so a malformed payload is not reported as a business refusal; update-mode validation is untouched. One structural assertion: each refusal string appears exactly once in the lifecycle service and the create path resolves what it needs from the shared assertion rather than repeating the lookups. |
| **Proven to fail without the fix** | Mutation-tested: removing the `assertCustomerOnboardingCreatable` call from `validate` fails four of the seven assertions and leaves the three controls — the DTO short-circuit, the update-mode case and the structural check — green, which is what they are there for. |
| **Note** | The record's ask was "one validation path rather than two", and the structural assertion is the part that keeps it that way: it is not enough for validate to call the same method today if a tenth check can be added above it tomorrow. `assertCustomerOnboardingCreatable` deliberately includes the sub-status check that `createCustomerOnboarding` performs *before* it delegates — a rule validate skips is a divergence whether it lives one method up or not. The residual divergence is enumerated rather than left implicit: exactly two races (another operator creating an onboarding for the same customer, or claiming the same slug, between validate and save), both refused a moment later by the same checks with the same message. **This makes the two endpoints agree on the reason, not on the field** — these refusals carry a message and no `fieldErrors`, which is BUG-1546's territory and untouched here. |
| **Fixed** | 2026-08-29, branch `agent/bugfix-admin` |
| **Active** | yes |

### REG-353 - A commercial boundary the product advertised and never enforced

| | |
|---|---|
| **Bug class** | `declared-but-unwired-control` |
| **Module** | `tenant-settings`, `apps/web`, and every module a plan can withhold |
| **Bug record** | BUG-1952 |
| **Root cause** | Plan entitlements were resolved, stored, rendered on the platform-admin module screen, served to the tenant web shell at `/tenant-settings/features/availability` and sold on the public plans page — and consulted by nothing on any request path. `FeatureAccessService.assertFeatureEnabled` (`feature-access.service.ts:78-86`) was the only throwing entitlement primitive in the API and had **zero call sites**: one occurrence in the repository, its own definition. The single consumer was the tenant sidebar, which failed open twice — `navigation.ts:273` returned the item for `global-admin`, `system-admin` and `system-customizer` *before* the feature check at `:292-295`, and that check treated a null list as allow-all, fed by the `.catch(() => null)` at `layout.tsx:96-98`. A Starter tenant was served all five unentitled modules in its own sidebar, and `GET /api/payroll/cycles`, `GET /api/projects` and `POST /api/projects` all answered normally. |
| **Regression test** | `services/api/src/common/guards/entitlement.guard.spec.ts`, `services/api/src/common/security/tenant-entitlement.service.spec.ts`, `services/api/src/common/constants/tenant-features.spec.ts`, `services/api/src/common/constants/entitlement-wiring.invariants.spec.ts`, `apps/web/app/(authenticated)/_components/navigation.spec.ts` |
| **Scenario** | An entitled module is allowed and an unentitled one refused with `TENANT_FEATURE_NOT_ENTITLED`, a code distinct from `ACCESS_DENIED`. **Every** elevated tenant role is still refused, driven off the real `ELEVATED_TENANT_ROLE_KEYS` set rather than named roles. A platform user is exempt without resolving anything. A cold-cache resolver failure answers 503 `TENANT_ENTITLEMENT_UNAVAILABLE`; a warm-cache failure serves the last snapshot. Report-only logs and allows; `OFF` resolves nothing. Structurally: every controller in a gated module carries the guard and its module's key, no controller outside the decided set carries the decorator, and every feature key the plan catalog can withhold is either gated or recorded as exempt with a reason. |
| **Proven to fail without the fix** | Mutation-tested three ways. Removing `@RequireEntitlement` from `ProjectsController` fails two of the wiring invariant's five assertions, naming the file. Adding a capability to the feature catalog and nothing else fails three assertions. Adding it to the catalog **and** the typed mirror — the case where a reviewer would think they had finished — fails exactly one: the coverage guard, which is the only thing standing between a new capability and silent non-enforcement. |
| **Note** | **Enforcement ships OFF, and reading this row as though it were live would be the most consequential mistake available here.** The gate is governed by `moduleSettings.entitlementEnforcement` in the existing `module-settings` platform setting and defaults to `REPORT_ONLY` when the row or the field is absent, which it is on every environment today. In that mode every refusal is logged as `ENTITLEMENT_WOULD_REFUSE` with tenant, feature, route and outcome, and the request proceeds unchanged — so **no live tenant behaviour changed when this merged**, and the acceptance criteria on BUG-1952 will all appear to fail until an operator sets `ENFORCE` via `PATCH /api/super-admin/platform-settings`. That is deliberate: switching on cuts off tenants currently using modules they never bought and makes data they have already entered unreachable — the rows survive, the routes do not — so the cutover is the platform owner's decision, taken after reading a period of report-only logs, and reversible in seconds with no deploy. **This is the fourth instance of the class**, after REG-303 (a permission key nothing enforced), REG-308 (a settings toggle wired to nothing) and REG-224 (a validation DTO nothing referenced), and it is the largest: not one control but an entire commercial model. It generalises REG-306's warning past configuration into contract — *configuration can be validated, stored, displayed and reviewed while the thing it configures does not exist*, and here the thing was every plan tier the company sells. As in REG-306 what was missing was a **reader**, and a missing reader has no code to inspect: nothing about the entitlement resolver looked wrong, because it was correct and unread. That is why the durable guard is the coverage assertion over the plan catalog rather than over the modules that happen to be gated today — a test enumerating today's gates goes green while the next capability ships unenforced, which is exactly how this defect grew. **Deliberately not enforced:** a lapsed or missing subscription **allows**, logged, because refusing there would lock a tenant out of its own data over an unpaid invoice; dunning is a separate product decision with its own notice period. `employees`, `organization`, `documents`, `notifications` and `branding` are recorded as exempt; `loans`, `claims`, `benefits` and `business-trips` are ungated because no feature key sells them and only Enterprise carries `payroll`, so gating them would have withdrawn four modules from every Starter and Growth tenant on a key never meant to cover them. Whether an unentitled module should degrade to read-only rather than refuse is open, and is the same question ITEM-0110 asks. |
| **Fixed** | 2026-08-29, branch `agent/bugfix-entitle` |
| **Active** | yes |

### REG-329 — Self-approval reachable because the role bypass was asked first

| | |
|---|---|
| **Bug class** | `self-approval` |
| **Module** | `leave` |
| **Bug record** | BUG-1970 |
| **Root cause** | `LeaveService.canUserActOnStep` evaluated `hasElevatedTenantRole(currentUser)` **before** testing whether the current user is the requester, so a `global-admin` or `system-admin` who submitted a leave request was reported as the assigned approver of their own pending step. `processLeaveRequestDecision` treats a true answer from that helper as `isAssignedApprover` and consults `canOverrideLeaveDecision` only when it is false — and `canOverrideLeaveDecision` is the one that orders the two checks correctly. The override check was therefore not a second line of defence on that path; it was unreachable. An elevated tenant role could approve its own leave with no second party and no compensating control. |
| **Regression test** | `services/api/src/modules/leave/leave-self-approval.spec.ts` |
| **Scenario** | Both elevated roles refused on approve and on reject, with `$transaction`, `updateLeaveApprovalStep` and `updateLeaveRequest` asserted never called. The record payload no longer offers `canCurrentUserApprove` or `canCurrentUserReject` on the requester's own request. Two negative controls: an elevated role still acting on somebody else's request, and the assigned approver still acting with no elevated role at all. |
| **Proven to fail without the fix** | Mutation-tested. The original ordering was restored in `canUserActOnStep` — `hasElevatedTenantRole` first, the self-requester test second — by reverting `leave.service.ts` alone with the spec left in place, and the suite reported **5 failed, 2 passed**: the five positive cases fail and the two negative controls pass. Restored to the fix, **7 passed**. The bypass is demonstrated closed rather than merely asserted. |
| **Note** | The **negative** assertions are the load-bearing ones, as REG-303 and REG-304 both record for this class. Under the old ordering the refused calls did not throw at all — they fell through into the decision transaction — so a test asserting only the message could have passed against a version that merely reworded a later failure. That is why the refusal cases assert the write methods were never called, and why the mutation was run against the ordering rather than against the message. Two further points. The elevated-role bypass itself was not widened, narrowed or given a new member: `ELEVATED_TENANT_ROLE_KEYS` is untouched, and `AGENTS.md` requires an explicit decision before anything is added to that path. And the ordering is now stated twice on purpose — `canUserActOnStep` is the fix, while `processLeaveRequestDecision` refuses a self-decision explicitly at the entry point, so the outcome does not depend on two helpers continuing to agree. `attendance.service.ts` bars both parties to a correction before any role or permission path and was the reference for what leave should have looked like; it is unchanged. |
| **Fixed** | 2026-08-29 |
| **Active** | yes |

### REG-330 — A refusal that asserted the wrong predicate

| | |
|---|---|
| **Bug class** | `unactionable-refusal` |
| **Module** | `approvals` |
| **Bug record** | BUG-1969 |
| **Root cause** | `ApprovalMatricesService.validate` tested a candidate approver with `ApprovalMatrixRepository.findUserById`, whose `where` is `{ tenantId, id, status: 'ACTIVE' }` — one query answering two questions — and reported only the tenant half: "Selected approver user does not belong to this tenant." An `INVITED` user the tenant had just provisioned, and whom `GET /api/users` returns to the same caller, was therefore told a false fact about the caller's own data, sending an administrator to look for a cross-tenant mistake that never happened. |
| **Regression test** | `services/api/src/modules/approvals/approval-matrices.service.spec.ts` |
| **Scenario** | An invited approver refused with a message about account activation; a disabled one refused in its own words; a user genuinely outside the tenant still getting the exact original tenancy sentence; an active one created successfully. |
| **Proven to fail without the fix** | The invited case is the inversion. Against the previous code an invited approver produced `Selected approver user does not belong to this tenant.`, which that case now asserts the message does **not** contain — so it fails against the original implementation and passes only once the predicates are separated. |
| **Note** | The load-bearing assertions are again the negative ones — `not.toContain('does not belong to this tenant')` — plus `expect(repository.findUserById).not.toHaveBeenCalled()`, which is what shows the two paths were separated rather than merged. `findUserById` keeps its `ACTIVE` filter because `approval-matrix-resolver.service.ts` asks a different question at routing time: may this user be routed an approval **now**. The defect was configuration-time validation borrowing a resolution-time query. **Behaviour is unchanged and deliberately so:** whether an `INVITED` user may hold an approval step is a product decision shared with BUG-1968 and ITEM-0106, and the resolver does not check the status of a `USER` approver at all, so admitting one would route live requests to somebody who cannot sign in to act on them. Only the diagnosis changed. |
| **Fixed** | 2026-08-29 |
| **Active** | yes |

### REG-331 — A notification lifecycle with no resolution half

| | |
|---|---|
| **Bug class** | `half-built-model` |
| **Module** | `notifications`, `leave` |
| **Bug record** | BUG-2016 |
| **Root cause** | A notification's lifecycle ran only forwards from delivery, and every transition belonged to the recipient: `markInAppNotificationRead` and `archiveInAppNotification`, both keyed on a recipient row and both called from the user's own inbox actions. Nothing took a **record** and retired the outstanding requests for action pointing at it, so there was no call for a domain module to make. Cancelling a leave request left its approver holding an unread, priority-1 "Leave request needs approval" row against a `CANCELLED` record, counted by the dashboard badge; approve and reject left the same. The states were already modelled and never written — `NotificationStatus.ACTIONED` and `SUPERSEDED` exist, and `findActiveNotificationByDedupeKey` already treats both as inactive. |
| **Regression test** | `services/api/src/modules/notifications/notification-action-resolution.spec.ts` and `services/api/src/modules/leave/leave-notification-lifecycle.spec.ts` |
| **Scenario** | The mechanics: both tables written, tenant-scoped, `readAt` filled only where it was empty, `archivedAt` set, and nothing written at all when the record has no outstanding request for action. The call sites: cancel, approve and reject each resolve the notification keyed on that leave request, and on the decision path resolution runs **before** the employee's outcome notification is emitted. |
| **Proven to fail without the fix** | The call-site assertions have nothing to call against the previous code — `NotificationsService` had no resolution method at all — so the leave spec fails on `resolveActionRequired` being undefined. The mechanics spec covers new behaviour with no prior implementation to revert to, so its proof is the second case: a record with no outstanding request for action must write nothing, which is what stops the resolution being applied indiscriminately. |
| **Note** | **Two tables have to be written for a row to actually leave the queue**, which is the part a call site would most likely have got wrong on its own. `NotificationRecipient` is what the inbox listing and the unread badge read; `Notification.status` is what the dedupe lookup reads, so retiring only the recipient row would suppress the *next* legitimate notification for the same record. The capability was put in the notification layer keyed on the related record rather than at the leave call site, because timesheets, claims, loans and business trips raise the same kind of action-required row — **none of them calls it yet**, which is follow-up work rather than a claim made here. Scoped to `requiresAction` rows on purpose: an informational notification about a record is still true after it settles, and clearing it would be losing history rather than clearing a queue. It runs after the transaction, alongside the `emit` calls it mirrors, because a decision must not roll back because an inbox row could not be tidied. **Not retroactive:** rows stranded before the release stay where they are. |
| **Fixed** | 2026-08-29 |
| **Active** | yes |

### REG-332 — The record-status widget proposing an owner the API forbids

| | |
|---|---|
| **Bug class** | `client-proposes-a-server-decision` |
| **Module** | `apps/web` runtime |
| **Bug record** | BUG-1965 |
| **Root cause** | `sanitizeStandardMutationValues` keeps every declared field that is not `isReadOnly` and is present in the submitted values, and the submitted values are the record page's draft — which the record-status header populates with an owner on every standard module. `SubmitLeaveRequestDto` whitelists neither `ownerId` nor `status`, and the global `ValidationPipe` runs with `forbidNonWhitelisted: true`, so either one in the body is a 400: no employee could submit a leave request through the UI. The widget is shared, so the question was never leave's alone. |
| **Regression test** | `apps/web/lib/runtime/modules/leave-create-payload.spec.ts` and `apps/web/lib/runtime/modules/record-status-create-payload.spec.ts` |
| **Scenario** | The leave spec asserts the request body carries neither `ownerId` nor `status` while still carrying the four fields the request is actually made of. The sweep drives the real adapter's `create()` for **every** exported `StandardModuleRuntimeSpec` with a draft carrying an owner under the spec's own owner field and under both spellings the widget has used, and asserts the body carries none of them. |
| **Proven to fail without the fix** | The sweep failed against the tree as it stood: eleven specs passed and `attendanceRuntimeSpec` failed, which is how the remaining instance was found. The leave spec was mutation-tested at the earlier half-fix — with `isReadOnly` removed from `status` it fails on `expect(captured.body).not.toHaveProperty("status")`, which is precisely the state that had shipped and read as fixed. |
| **Note** | The assertion is on the **request body**, not on the specs' field flags. Marking only `ownerId` read-only looked like a fix and was not; a test reading the flags would have passed against the shipped half-fix. `attendanceRuntimeSpec` declared `ownerId` writable and no attendance DTO whitelists it, so a runtime create there would have 400'd exactly as leave did — its `/attendance/new` page uses a bespoke form, which is why nobody had hit it, and the latent defect is closed anyway. `status` is deliberately **not** swept the same way: it reaches a create body only when a page seeds it into the draft, and `/leaves/new` is the only page that does, so asserting its absence everywhere would force read-only onto status fields that edit forms legitimately write. The sweep guards itself with a count assertion, because a halved spec list would make every case vacuous and still report green — the same failure mode REG-305 records for an `it.each` over an empty array. |
| **Fixed** | 2026-08-29 |
| **Active** | yes |

### REG-333 — A required field with a marker and no gate

| | |
|---|---|
| **Bug class** | `declared-but-unwired-control` |
| **Module** | `apps/web` runtime |
| **Bug record** | BUG-1962 |
| **Root cause** | The quick-create dialog behind every related list ran no client-side validation at all. Its Save and Save & Close buttons are `type="button"` with plain click handlers, so there is no form submit for the browser's native `required` to gate, and the panel passed the renderer neither `fieldErrors` nor `touchedFields`. `validateRuntimeForm` — which produces exactly the wanted sentence, "Assigned On is required." — was imported by `module-record-page.tsx` and by nothing else. Marking "Assigned On" `required: true` therefore produced the asterisk and stopped nothing: the value still reached the API, which answered `effectiveFrom must be a valid ISO 8601 date string` for a control labelled "Assigned On". |
| **Regression test** | `apps/web/lib/runtime/quick-create-validation.spec.ts` |
| **Scenario** | Driven through the real path — the subgrid metadata a settings tab declares, the quick-create entity and form built from it, and the gate the dialog now runs before `onSave`. An empty "Assigned On" is blocked with that error on `effectiveFrom` and nothing shown anywhere contains `effectiveFrom` or `ISO 8601`; supplying it validates; every other registry-declared required quick-create field is gated the same way; absent metadata does not block. |
| **Proven to fail without the fix** | Mutation-tested: with `resolveQuickCreateSubmission` forced to return `valid`, the suite reports **3 failed, 4 passed** — both leave-policy tab cases and the class sweep fail, and the controls pass. |
| **Note** | Third sibling of this class in the register after REG-303 and REG-308: a control that is declared and connected to nothing is worse than an absent one, because the person who reads it believes a boundary has been drawn. Here the marker *was* the control and the missing connection was the gate. The **negative** assertion is the load-bearing one — that nothing the user reads contains `effectiveFrom` or `ISO 8601` — because a test asserting only that validation ran would pass while the DTO property name was still on screen. `buildSubgridQuickCreate` moved from `module-related-subgrid.tsx` to `lib/runtime/quick-create-metadata.ts` **unchanged**, purely so the behaviour could be tested at all: `apps/web` runs its tests in a node environment with no jsdom, so a component that owns its own helpers cannot be exercised. The one thing no test here reaches is the two-line wiring inside the panel component; `tsc` covers its shape. Because the gate belongs to the dialog rather than to this field, it closes the same hole for every required quick-create field in settings. |
| **Fixed** | 2026-08-29 |
| **Active** | yes |

### REG-325 - A settings catalog that could declare keys nothing read

| | |
|---|---|
| **Bug class** | `declared-but-unwired-control` |
| **Module** | `tenant-settings`, `apps/web` |
| **Bug record** | BUG-1974 |
| **Root cause** | Nothing required a declared setting key to have a reader. The catalog declared 591 keys; 246 had no reader anywhere in the monorepo and 230 of those were rendered as live, editable controls. `updateTenantSettings` allowlisted each one *because it was in the catalog*, then coerced it, upserted it, invalidated the cache and wrote a `TENANT_SETTINGS_UPDATED` audit row with before/after snapshots. The administrator got a successful save, a persisted value and an audit trail for a setting nothing honoured, with no error and nothing on screen to give it away. Adding the key was the visible work; wiring it was invisible by omission. |
| **Regression test** | `services/api/src/modules/tenant-settings/tenant-settings-reader-coverage.spec.ts` |
| **Scenario** | Every catalog key is either read by production code or listed in `INERT_TENANT_SETTING_KEYS` with a reason code. The check fails in four directions: a declared key that nothing reads and nothing exempts; a key listed as inert that something now reads; an editable control for an inert key; and an inert entry naming a key the catalog no longer declares. The reader index is built by walking the repository and tokenising every code file, excluding the catalog, the dispositions list, the two settings UI config files, specs, `e2e/` and `docs/`. The UI side is a `(category, key)` **pair** test and reads the `timesheetField(...)` and `payrollValidationField(...)` factories explicitly. |
| **Proven to fail without the fix** | Mutation-tested in two directions. Adding `employees.zzzMutationProbeKeyNothingReads` to the catalog fails "every declared key is either read in production code or declared inert" and names the key. Re-adding a control for the inert `timesheets.approvalSlaHours` fails "no inert key is rendered as an editable control" and names that. Both were reverted and the suite returns to six green. |
| **Note** | **The check is the durable half of this record; the cleanup is the perishable half.** Two of its six assertions exist only to stop the guard rotting into decoration. The first is a corpus floor — an empty index would make every other assertion pass vacuously, which is how a scan-based check usually dies. The second is the reverse direction: a key listed as inert that something now reads fails, so the allow-list cannot become a place to hide new instances of the very defect it records. That reverse assertion is also the mechanism by which a key comes back to life — write the reader, delete the line, and the control returns. The identifier index is deliberately category-blind and so counts a key alive if *any* category's namesake is read; that makes the measurement a lower bound and the guard conservative, which is the right direction for a check that gates merges. **Nineteen attendance keys are exempt** under `DEFERRED_ATTENDANCE_WORK`, owned by the concurrent attendance work on BUG-1978, BUG-1979, BUG-1980, BUG-1981 and BUG-2091; a dedicated assertion pins that exemption to `attendance.` so it cannot quietly widen, and it is meant to reach zero. |
| **Fixed** | 2026-08-29, branch `agent/bugfix-settings` |
| **Active** | yes |

### REG-326 - Eight settings controls writing a key name the resolver never read

| | |
|---|---|
| **Bug class** | `declared-but-unwired-control` |
| **Module** | `tenant-settings`, `employees`, `apps/web` |
| **Bug record** | BUG-1976 |
| **Root cause** | Eight controls wrote one key name while the resolver — and for six of them live enforcement in `employees.service.ts` — read another. No alias map existed anywhere in the write path or the resolver, so nothing reconciled the two. The administrator's value was stored under the dead name and the enforcing code kept using the catalog default of the live name. Worse than an inert control, because the behaviour was actively enforced from the other side: switching duplicate prevention off still enforced it, and switching a protection on gave none. |
| **Regression test** | `services/api/src/modules/tenant-settings/tenant-settings-reader-coverage.spec.ts` |
| **Scenario** | The same guard as REG-325 covers this class by construction: each of the eight dead names was a catalog key with an editable control and no reader, so all eight appear in the "every declared key is either read or declared inert" assertion. Seven were deleted from the catalog and their controls repointed at the live key; the eighth, `organization.weekStartDay`, was deleted with its control. |
| **Proven to fail without the fix** | Restoring any of the seven deleted alias keys to the catalog reproduces the failure: the key has a control, no reader, and no inert entry, so the guard names it. This is the same mutation shape as REG-325's first probe. |
| **Note** | **Six were renames; two were not, and treating them as renames would have been the wrong fix.** `allowSkipLevelReporting` looks like a typo of the live `allowSkipLevelApprovals`, but neither half has a consumer — skip-level approval behaviour is not implemented — so the control was removed rather than repointed, and the live half is now recorded as inert. `organization.weekStartDay` needed a precedence decision first: `system.defaultWeekStartDay` wins, resolves through a validated enum with a `MONDAY` default and is therefore never falsy, so the `|| organization.weekStartsOn` fallback beside it can never fire. One control now exists, on the System page. The near-miss worth carrying: `timesheets.weekStartDay` **is** live, so a token-based scan marks the name alive and only a `(category, key)` pair test distinguishes it from the dead `organization` copy. **Stored values under the dead names are deliberately not migrated** — those rows were never read, so every tenant's observed behaviour has always been the live key's value, and promoting a dead value on upgrade would be the change in behaviour, in the worst case silently switching duplicate prevention off for a tenant that had been protected all along. The rows are left in place, so migrating later remains available. |
| **Fixed** | 2026-08-29, branch `agent/bugfix-settings` |
| **Active** | yes |

### REG-327 - A panel that denied the customer's own data existed

| | |
|---|---|
| **Bug class** | `unqueryable-filter` |
| **Module** | `tenant-control-plane`, `apps/admin` |
| **Bug record** | BUG-1977 |
| **Root cause** | The tenant configuration query filtered `TenantSetting.key` on `['organization.country', 'organization.timezone', ...]`. `category` and `key` are separate columns with `@@unique([tenantId, category, key])`, and no writer ever puts a dotted composite in `key` — both writers set the columns separately. The `IN` list could never match, so the query returned an empty array for every tenant, always, and the admin Localization panel rendered an empty state asserting the tenant had not configured localization. The `.replace('organization.', '')` in the projection shows dotted keys were expected throughout: a consistent misunderstanding of the schema rather than a typo. |
| **Regression test** | `services/api/src/modules/tenant-control-plane/tenant-localization-panel.spec.ts` |
| **Scenario** | The panel returns the tenant's country, timezone, locale, currency and date format rather than an empty object; `locale` is read from the `system` category; `dateFormat` is read from the `organization` category and not the system copy; the `TenantSetting` query never filters on a dotted composite, asserted against the serialised Prisma arguments; and `configured` is false, with the values still returned, when the tenant has written no row. |
| **Proven to fail without the fix** | Two assertions fail against the old code for the reasons the record gives — the values assertion, which returned `{}` for every tenant, and the dotted-key assertion, which finds `organization.` in the query arguments. |
| **Note** | **Two compounding errors survive the obvious fix, which is why the spec asserts on both.** Rewriting the query as `{ category: 'organization', key: { in: [...] } }` would still return nothing for `locale`, because there is no `organization.locale` — it belongs to `system`; and it would silently pick the `organization` copy of `dateFormat`, which exists in **both** categories. The `dateFormat` test makes the system copy differ from the organization copy so a regression that reads the wrong one is visible rather than coincidentally right. Resolved through `TenantSettingsResolverService` rather than by repairing the query, which also fixes a case the record did not raise: a tenant whose values are catalog defaults rather than persisted rows would have shown empty even after a correct query. `OrganizationSettingsResolved` gained `country`, which it had never carried. The empty state now means "unset": a narrow existence query sets a `configured` flag, and an unconfigured tenant is told these are platform defaults instead of being told its data does not exist. |
| **Fixed** | 2026-08-29, branch `agent/bugfix-settings` |
| **Active** | yes |

### REG-328 - Three more settings toggles wired to nothing

| | |
|---|---|
| **Bug class** | `declared-but-unwired-control` |
| **Module** | `timesheets` |
| **Bug record** | BUG-2206 |
| **Root cause** | The `timesheets` category declares four audit toggles and all four rendered as live checkboxes. REG-308 wired `auditBackgroundJobs`; `auditEntryChanges`, `auditPolicyResolution` and `auditExports` appeared only in the catalog and in the settings page config, with no consumer anywhere in `services/api/src`. Turning one off saved, reloaded, and changed what was audited not at all. |
| **Regression test** | `services/api/src/modules/timesheets/timesheet-audit-settings.service.spec.ts` |
| **Scenario** | On, off and unset for each of the three, as the record's acceptance criteria require. Plus the fail-open path when settings cannot be read, a stored string `"false"` treated as off because `TenantSetting.value` is `Json`, and a tenant-isolation assertion that the category read is scoped to the calling tenant. |
| **Proven to fail without the fix** | The off case is the assertion that did not hold: nothing read the value, so the rows were written whatever the setting said. |
| **Note** | Fourth instance of this class in the register, after REG-308, REG-303 and REG-224 — and the scan that found it became REG-325, which closes the class rather than another instance of it. **The defaults are decided per toggle and deliberately invert REG-308's.** `auditBackgroundJobs` defaults off and fails closed because machine events crowd out actor decisions. These three record human actions — an entry change, a policy decision, an export of other people's hours — so each defaults **on** and the reader fails **open**: losing an actor's audit row to a settings blip is the worse of the two mistakes, and defaulting on also means no existing tenant's audit trail changes on upgrade. Each toggle gates a single choke point — `auditTimesheet`, the three `TIMESHEET_POLICY_*` lifecycle rows, and `auditExport` — so the suppression is total rather than partial. `auditPolicyResolution` gates the policy lifecycle rows rather than emitting a new row per resolution: the record asks for *fewer* rows of that kind, and auditing every policy preview would have added volume, which is the failure REG-308 was about. |
| **Fixed** | 2026-08-29, branch `agent/bugfix-settings` |
| **Active** | yes |

### REG-357 — An export the product could not re-import

| | |
|---|---|
| **Bug class** | `two-sources-of-truth-for-one-contract` |
| **Module** | `employees` |
| **Bug record** | BUG-2026 |
| **Root cause** | `GET /employees/export` and `GET /employees/export-template` were built independently and each owned its own column list. The export emitted eleven human titles from `EMPLOYEE_EXPORT_COLUMN_LABELS` (`Employee Code`, `Full Name`, `Reporting Manager`, …); the template emitted twenty-one field keys from a second list inlined in `exportEmployeeTemplate()`. **No column name was shared between the two files.** So the export → edit in a spreadsheet → re-upload round trip an HR administrator attempts during onboarding could not work: `Full Name` had to be split three ways into `firstName` / `middleName` / `lastName`, the manager arrived as a display name where the importer resolves an employee code, and the four emergency-contact columns the create path requires under this tenant's settings were absent entirely, so even a perfectly renamed export created nobody. |
| **Regression test** | `services/api/src/modules/employees/employees.export-import-contract.spec.ts` |
| **Scenario** | Seven tests. The export header row equals the template header row; the template equals the declared `EMPLOYEE_IMPORT_COLUMNS` contract; every contract column is **populated** for a fully-populated employee; the manager code, split name and emergency-contact values are the exported values; a three-column view selection still yields the full contract; an empty export still carries its header row; and a **round trip** feeds the bytes `exportEmployees()` produced straight back into `importEmployees()` unedited, which parses the row and calls `create` with department, designation and relation type resolved back into ids. |
| **Proven to fail without the fix** | Mutation-tested twice, adding a column to one side only. Adding `nationalIdNumber` to the contract without wiring it into the export projection fails the populated-columns test (1 of 7). Making `exportEmployeeTemplate()` emit one extra column the export does not carry fails three of seven, including the header-equality test. |
| **Note** | The populated-columns assertion is the load-bearing one and is easy to leave out. Header equality alone stays green when a column is added to the contract and never wired into the projection: the header appears and every cell under it is blank, which is a file that imports and silently loses a field — the same shape of failure as the original defect. The other decision worth carrying forward is that `resolveExportColumns()` was **inverted** rather than extended: a saved view's `columns` selection can now only *append* report-only columns (`fullName`, `reportingManager`, `ownerName`, which the importer ignores as unknown headers) and can never narrow the file below the contract, so no view configuration can produce a non-importable export. Older view keys (`departmentId`, `ownerUserId`, …) are aliased rather than dropped, because saved views are tenant data. `toCsv` also had to learn explicit headers: it returned an empty buffer for zero rows, and `parseCsvRows` rejects a file with no header row, so an export of an empty list was a second, narrower way the round trip failed. **Not fixed here, and deliberately:** `employeeCode`, `reportingManagerEmployeeCode` and `ownerEmail` are template columns `buildImportCreateDto` does not read, so a re-import does not restore the manager link or the owner, and every row routes through `create`, so a re-import adds people rather than updating them. Both predate this record and neither is a column-set disagreement. |
| **Fixed** | 2026-08-29 |
| **Active** | yes |

### REG-358 — A feed that would have 404d even after the release it was waiting for

| | |
|---|---|
| **Bug class** | `read-side-and-write-side-disagree-on-a-key` |
| **Module** | `app-releases`, `agent` |
| **Bug record** | BUG-1551 |
| **Root cause** | The publisher and the update feed disagreed about what an application is called. `release-publisher.service.ts` persists `appKey` from the catalogue — `APP_KEYS.AGENT_DESKTOP`, the string `AGENT_DESKTOP`. `update-feed.service.ts` filtered both its queries on the **raw URL segment**, and the feed URL every `.env` example carries is `/api/app-releases/feed/agent-desktop`, the `cliAlias`, because that is what a URL segment looks like. `'agent-desktop'` never matched `'AGENT_DESKTOP'`, so the manifest query and the artefact-by-filename query both returned nothing and the endpoint answered 404 — and would have gone on answering 404 after a release was finally published. |
| **Regression test** | `services/api/src/modules/app-releases/update-feed.service.spec.ts` |
| **Scenario** | Asking for the URL alias queries the catalogue key; passing the catalogue key directly still works; the artefact-by-filename lookup resolves the alias too, since electron-updater derives the download URL from the feed and a fix to only one half would leave the download 404ing; an app outside the catalogue serves nothing and does not fall through to an unfiltered query. |
| **Proven to fail without the fix** | Mutation-tested: reverting the resolution fails two of the four, and leaves the third — which passes the catalogue key directly — green, as the control it is meant to be. |
| **Note** | **The empty feed hid this, and very nearly closed the record over it.** With zero published releases, a correct lookup and a broken one both answer 404, so the mismatch was indistinguishable from "nothing to serve yet" — which is exactly the reading the 2026-08-27 triage settled on when it marked the record `BLOCKED_EXTERNAL` on the premise that "the code is already corrected". It was not. Two lessons carry forward. First, the tests assert the **query**, not the response: a mocked `findFirst` returns its fixture whatever it is asked, which is why the original five tests passed over the live defect, and the old fixture even declared `appKey: 'agent-desktop'`, encoding the wrong assumption as a fact. Second, the fix routes the read side through `resolvePublishableApp()`, the same catalogue resolver the write side already used, rather than adding a second mapping — the two now agree by construction instead of by a duplicate that could drift. **Still outstanding and not a defect:** no release has been published, so the feed correctly serves 404, and end-to-end proof needs the platform owner to publish one — the publisher is gated by `RELEASE_PUBLISH_TOKEN`, which fails closed when unset. Agents installed before 2026-08-18 still hold the dead URL in their build and need a manual reinstall, which no code change can deliver. |
| **Fixed** | 2026-08-30 |
| **Active** | yes |

### REG-318 - Every employee counted absent on a non-working day

| | |
|---|---|
| **Bug class** | `two-writers-one-field` |
| **Module** | `dashboard`, `attendance` |
| **Bug record** | BUG-2008 |
| **Scenario id** | *pending — allocate at splice time* |
| **Root cause** | `getAttendanceOperations` derived absence as `Math.max(activeEmployeeCount - entries.length, 0)` — headcount minus whoever had an attendance row — and consulted no work schedule and no holiday calendar. The same number fed the "Absent employees" exception row and the manager view's "Absent today" metric. Two readers of the same calendar, one of which did not read it: the check-in gate resolves the employee's work configuration and correctly reported "2026-08-29 is a scheduled off day" on the very same day and tenant. It could not cheaply have read it either — `resolveEmployeeWorkConfiguration` answers for one employee in up to eight round trips, so calling it per head would have turned the landing screen of a large tenant into thousands of queries. |
| **Regression test** | `services/api/src/modules/attendance/attendance-work-day-resolution.spec.ts`, `services/api/src/modules/dashboard/dashboard.service.spec.ts` |
| **Scenario** | On a date the work schedule marks as an off day, the absent count is zero and no absence exception is raised; the same holds for a configured holiday on the employee's resolved calendar. A working day is unaffected — a genuine absence is still counted and still raised as a warning. An excused employee is not counted absent alongside working colleagues. The date handed to the attendance module is the UTC midnight of the day the tile is reporting on. The bulk resolver reproduces the single-employee precedence: assignment beats employee default beats team beats department; business-unit scope beats organization scope; tenant default is last; an employee with no schedule at all is **not** excused. |
| **Proven to fail without the fix** | Mutation-tested, four ways. (1) Counting excused employees as absent again (`expectedEmployeeIds.concat(nonWorkingEmployeeIds)`) fails three dashboard cases. (2) `isOffDay: false` in the bulk resolver fails four resolution cases. (3) Disabling the holiday scope check (`scopeType === 'TENANT' \|\| true`) fails exactly the department-scoping case. (4) Ignoring effective-dated schedule assignments fails exactly the assignment-precedence case. |
| **Note** | **The precedence is deliberately not restated in the bulk resolver.** It comes from `work-configuration-hierarchy.ts`, the same module the single-employee resolver uses, so the two cannot disagree about who wins; what is duplicated is only the *shape* of the queries — five bulk reads and an in-memory pick, instead of one round trip per candidate. The method comment says so and tells the next reader to change both together. That coupling is the risk this entry exists to flag: a predicate changed in `resolveEmployeeWorkConfiguration` and not here would drift silently, and the tests above would not catch it because they mock the database. **An employee with no work schedule is treated as expected to attend, not excused** — nothing has said they do not work, and guessing "off" would silently excuse them; this mirrors `resolveSelfServiceContext`, which computes `isOffDay` as `Boolean(workSchedule && !isWorkingDay)`. Worth carrying: the reports screen was already right, because it counts entries rather than deriving absence. A derived count and a counted count of the same fact will diverge, and the derived one is the one that goes wrong quietly. |
| **Fixed** | 2026-08-29 |
| **Active** | yes |

---

### REG-319 - Attendance recorded for a day that has not happened

| | |
|---|---|
| **Bug class** | `assertion-without-a-check` |
| **Module** | `attendance` |
| **Bug record** | BUG-2005 |
| **Scenario id** | *pending — allocate at splice time* |
| **Root cause** | `POST /api/attendance/manual` had no upper bound on `date`. `CreateManualAttendanceEntryDto` declared it as a bare `@IsDateString()`, and `createManualEntry` checked for a duplicate day and for reversed check-in/check-out times but never compared the date to today. An entry dated ten months ahead returned 201 and was persisted. |
| **Regression test** | `services/api/src/modules/attendance/attendance.service.spec.ts` |
| **Scenario** | Tomorrow in the tenant timezone is refused with `ATTENDANCE_DATE_IN_FUTURE` and no entry is created; a far-future date (2099) is refused; today in the tenant timezone is still accepted; yesterday is still accepted; moving an existing entry to a future date through `updateManualEntry` is refused and writes nothing. |
| **Proven to fail without the fix** | Mutation-tested: removing the `assertAttendanceDateIsNotInFuture` call from `createManualEntry` fails both refusal cases and leaves the four acceptance cases green — so the tests fail for the right reason rather than because the path broke. |
| **Note** | **The bound is measured in the tenant's timezone, not the server's**, which is why the check sits after context resolution rather than in the DTO where it looks like it belongs. A tenant in Doha is already on the 30th while a UTC server is still on the 29th, so a server-clock comparison would refuse a legitimate same-day entry for every tenant east of Greenwich. That also answers the "decide the tolerance deliberately" question the record left open: using the tenant's own date means no slack is needed on top. The tests derive "today" from the resolved tenant timezone rather than hardcoding a date, so they keep testing the rule instead of expiring the moment the calendar passes a literal — a hardcoded future date in a regression test becomes a hardcoded past date eventually, and then it passes for the wrong reason. Four write paths were checked, not one: create, update, the override endpoint (which delegates to update), and CSV import. Import had no timezone context at all and now resolves the tenant zone once per file, so the bound and the import's own timestamps are built from the same zone. |
| **Fixed** | 2026-08-29 |
| **Active** | yes |

---

### REG-320 - A mandated setting overruled without saying so

| | |
|---|---|
| **Bug class** | `silent-config-fallback` |
| **Module** | `tenant-settings` |
| **Bug record** | BUG-1979 |
| **Scenario id** | *pending — allocate at splice time* |
| **Root cause** | `enforceCriticalAttendanceSetting` replaced the submitted value of seven attendance keys with the mandated constant on every write, inside `normalizeSettingUpdates` and therefore **before** the change-diff. Because the mandated value usually equalled what was already stored, the update was dropped as a no-op: the response echoed the mandated value, the audit row recorded no change, and nothing distinguished the refusal from "you saved the value you already had". All seven were rendered as live, enabled controls. The mandate itself was correct — see ADR-0003 — and the defect was everything around it. |
| **Regression test** | `services/api/src/modules/tenant-settings/attendance-settings-mandate.spec.ts`, `apps/web/app/(authenticated)/settings/_lib/attendance-settings-fields.spec.ts` |
| **Scenario** | A submitted value contradicting the mandate is refused with `ATTENDANCE_SETTING_ENFORCED_BY_PLATFORM`, naming the key, and nothing is written — including the other keys in the same submission. A value that matches the mandate is accepted as an ordinary no-op. `locationRequiredForModes` compares by set, so a different array order is not read as an attempted change. A contradicting value already stored is rewritten to the mandate on the next accepted write. Unmandated attendance keys and identically-named keys in other categories are untouched. All seven controls render disabled and each says why. |
| **Proven to fail without the fix** | Mutation-tested, twice. Removing the `assertAttendanceSettingIsChangeable` call fails nine of the twenty-four API cases — every refusal case, and none of the acceptance cases. Re-enabling one mandated control in `settings-page-config.ts` fails exactly that control's two web cases. |
| **Note** | **This lock had zero test coverage of any kind before now** (tracked as ITEM-0112), which is precisely what made deleting it look safe — and two separate investigations had already proposed doing so. The `Agent Rules` section of ADR-0003 exists for the same reason. **Deleting `enforceCriticalAttendanceSetting` restores no configurability whatsoever**: enforcement is `validateAttendanceLocationPayload`, which throws unconditionally and reads none of these keys, so removing the lock would only make the settings start *looking* live while behaving identically — the same defect, harder to diagnose. The lock is therefore **kept underneath the refusal** as defence in depth, and the register should record that this makes it unreachable from the settings endpoint by construction: the tests pin the invariant ("no path through `updateTenantSettings` leaves a mandated key stored at another value") rather than the substitution itself, because the substitution can no longer be reached with a contradicting value. A refusal that fires before a lock is not the same as no lock, and a future reader deciding the lock is dead code would be wrong. |
| **Fixed** | 2026-08-29 |
| **Active** | yes |

---

### REG-321 - A control on a page whose save path could never write it

| | |
|---|---|
| **Bug class** | `two-writers-one-field` |
| **Module** | `apps/web` settings, `tenant-settings` |
| **Bug record** | BUG-1978 |
| **Scenario id** | *pending — allocate at splice time* |
| **Root cause** | "Allow off-day check-in" and "Allow holiday check-in" were defined in `settings-page-config.ts` against `AttendancePolicy` **column** names. Neither `attendance.allowOffDayCheckIn` nor `attendance.allowHolidayCheckIn` is a tenant-settings catalog key, and `normalizeSettingUpdates` rejects any key the catalog does not know. Because the form sends only changed fields, the controls sat inert until touched; the moment either was toggled the whole PATCH 400'd with "Unsupported setting key" and every other unsaved change in that submission went with it. The reader side confirms where they belong: `resolvePolicy` reads both **only** from the policy row. |
| **Regression test** | `apps/web/app/(authenticated)/settings/_lib/attendance-settings-fields.spec.ts`, `services/api/src/modules/attendance/attendance-policy-write.spec.ts` |
| **Scenario** | Neither key is offered by the attendance settings page. Both are writable through `PATCH /attendance/policy` and persist on create and on update; omitting either leaves the stored value alone rather than resetting it. |
| **Proven to fail without the fix** | Mutation-tested: restoring the `allowOffDayCheckIn` field to `settings-page-config.ts` fails exactly the case that asserts the page does not offer it. |
| **Note** | Two smaller things rode on this one and are worth keeping. **First: a rejected save left the refused value on screen.** The checkbox stayed ticked after the server declined it, so anyone who did not read the error believed the setting had saved — the page asserting a state the server had just refused. The settings form now reverts to the persisted values on a server rejection (not on a network failure, where nothing is known) and says so in the message. **Second: the `tenant.tenantSlug` lead** the record asked to trace or dismiss. It has the same shape one level up — `organization-settings-config.ts` declares category `tenant`, which is not in `TENANT_SETTING_CATEGORIES`, so `normalizeCategory` would reject it — but the Tenant Profile adapter's save path was not traced far enough to confirm it reaches that endpoint, so it is neither fixed nor filed here and remains open as written. **Not done:** the repository-wide check that every UI `(category, key)` pair exists in the catalog. That is the scan BUG-1974 argues for and it is owned by concurrent work on the catalog; adding a second one here would have been the duplicate-source-of-truth mistake this very entry is about. |
| **Fixed** | 2026-08-29 |
| **Active** | yes |

---

### REG-322 - Editable columns nothing reads, on a screen that could never save

| | |
|---|---|
| **Bug class** | `declared-but-unwired-step` |
| **Module** | `attendance`, `apps/web` |
| **Bug record** | BUG-1981 |
| **Scenario id** | *pending — allocate at splice time* |
| **Root cause** | `resolvePolicy` returned seven location values as literals — the deliberate mandate of ADR-0003 — while `AttendancePolicy` still carried `requireRemoteLocationForRemoteMode` and `allowRemoteWithoutLocation` as columns, the DTO still accepted them, and the policy screen still rendered them as checkboxes. Those two columns have never been read in an enforcement branch, before or after the mandate; they populate one ESS card and nothing else. An unfinished cleanup, not a contradiction of intent. |
| **Regression test** | `services/api/src/modules/attendance/attendance-policy-write.spec.ts` |
| **Scenario** | The seven mandated location columns are written at the mandated values on create and on update, correcting a stale row that says the opposite in every column. The resolved policy reports the mandate even when the stored policy row contradicts it in every column. |
| **Proven to fail without the fix** | Mutation-tested: removing the `MANDATORY_LOCATION_CAPTURE` spread from `resolvePolicy` fails exactly the case asserting the resolved policy reports the mandate. |
| **Note** | **A third defect was found while fixing this one, and it is the more serious of the two: the attendance policy screen could not save at all.** `AttendancePolicyCard` posted its whole form back, and that form is the object `GET /attendance/policy` returned — the *resolved* policy, which also carries `allowedModes`, `locationRetryAttempts` and `standardWorkHoursPerDay`. The global `ValidationPipe` runs with `forbidNonWhitelisted`, so **every save on that screen was rejected with a 400 naming a field the administrator never touched.** The card now builds an explicit `AttendancePolicyUpdate` payload, and the type is declared separately from the read shape so the two cannot drift back together. This also falsifies BUG-1980's reproduction, which has "open the attendance policy screen and press Save once" as step 2 — that step could not have succeeded through the UI. **The seven mandated fields were removed from the DTO, not deprecated**: input that can never take effect is the defect, and `apps/web` is the only consumer of the endpoint (checked: neither `apps/admin` nor `apps/agent-desktop` references them). **Deliberately not done:** dropping the two dead columns, and aligning the six schema defaults that still say the opposite of what the engine enforces. Both are migrations and need an ExecPlan under `PLANS.md`; the interim measure is that the columns are written at the mandated values on every save, so the stored data agrees with the engine even while the defaults do not. Also fixed in passing: `attendance/team/page.tsx` held a hardcoded fallback policy carrying the **pre-mandate** values, contradicting the server for every tenant. |
| **Fixed** | 2026-08-29 |
| **Active** | yes |

---

### REG-323 - Saving one screen froze the settings behind another

| | |
|---|---|
| **Bug class** | `silent-config-fallback` |
| **Module** | `attendance` |
| **Bug record** | BUG-1980 |
| **Scenario id** | *pending — allocate at splice time* |
| **Root cause** | `resolvePolicy` reads each value as `policy?.X ?? attendanceSettings.X`, and every `AttendancePolicy` column consulted that way is non-nullable with a Prisma default — so the fallback fires only when the whole **row** is absent, not per field. The row is not seeded; it appears the first time anyone saves the attendance policy screen. Compounding it, the create branch of the upsert filled fields the caller omitted with **hardcoded constants**, so creating the row did not merely freeze the tenant's settings-derived values, it replaced them. |
| **Regression test** | `services/api/src/modules/attendance/attendance-policy-write.spec.ts` |
| **Scenario** | Creating the policy row seeds every omitted optional field from the currently *effective* value rather than from a constant — asserted on six fields whose effective values all differ from the constants that used to be written, so a regression cannot pass by coincidence. An explicitly submitted value still wins over the effective one. Both halves of the upsert are scoped to the caller's tenant. |
| **Proven to fail without the fix** | Mutation-tested: restoring `dto.locationTimeoutSeconds ?? 15` in the create branch fails the seeding case. |
| **Note** | **This record is only partly closed and the remainder is not a small one — read the Resolution on BUG-1980 before assuming otherwise.** What is fixed is that the *act* of saving the policy screen no longer changes behaviour by itself. What is **not** fixed is the precedence: once the row exists, later edits to the attendance settings category still have no effect, and the settings UI still gives no sign of it. That is the repository owner's decision of 2026-08-29 — `AttendancePolicy` wins and the settings screen writes through to it — and it is sequenced in **EXECPLAN-0027**, which needs a defaults migration, a backfill of every existing row, and the owner's answer to that plan's Risk 3 before its final step may merge. None of that belongs in a bug-burndown branch. **The record's claim that a partial PATCH overwrites omitted fields with constants is false for updates** and was checked rather than assumed: the update branch already read `dto.X ?? existing?.X ?? default`. The lines the record cites, `attendance.service.ts:2780-2795`, are the **create** branch. Half of a two-part claim being right is the reason to measure a record before fixing it. |
| **Fixed** | 2026-08-29 — partial; precedence remains open under EXECPLAN-0027 |
| **Active** | yes |

---

### REG-324 - The canonical settings contract described a mechanism that did not exist

| | |
|---|---|
| **Bug class** | `doc-code-drift` |
| **Module** | `docs/architecture` |
| **Bug record** | BUG-2091 |
| **Scenario id** | *pending — allocate at splice time* |
| **Root cause** | `AGENTS.md` names `docs/architecture/settings-and-branding.md` the canonical contract for settings. It described attendance geolocation as a tenant-configurable requirement applying only to Remote and Hybrid, with Office needing nothing but an active Work Site — false since commit `a8c04f16` on 2026-07-29, after which location capture is mandatory for all self-service modes and enforced by an unconditional throw that consults no setting. `tenant-settings-attendance-runtime.md` carried the same claim in narrower words. The mandate landed across the catalog, a write lock, a retro-migration, the resolve site and a test, but into no documentation and no ADR. |
| **Regression test** | `services/api/src/modules/attendance/attendance-location-doc-contract.spec.ts` |
| **Scenario** | Both stale claims are asserted absent, the enforcement point is asserted named (so "mandatory" cannot point at nothing), and the validator body is asserted free of any work-mode check. Doc and code are pinned together: neither half can drift without failing. |
| **Proven to fail without the fix** | Mutation-tested: reinstating the "Remote and Hybrid" wording and renaming the enforcement point fails 2 of the 4 assertions. Recorded here as "not applicable - no test" when written, on the reasonable ground that nothing validates prose; that holds only while the claim is vague. This one is specific, so it is checkable. |
| **Note** | **The 2026-08-22 resync is the part to carry forward.** `settings-and-branding.md` was deliberately re-synced with the code on 2026-08-22 under BUG-0045 — and that pass covered routes, categories and shared components and never touched the attendance section. A resync that reads as authoritative while leaving a false claim standing is **worse than no resync**, because the next reader trusts the date. The concrete cost was already visible: BUG-1979 and BUG-1981 were both opened as `PRODUCT_DECISION` and sat blocked for a month because nobody could tell whether the override was deliberate — a question this document should have answered and instead answered wrongly. The durable fix is not the prose but **ADR-0003**, which records the mandate, its evidence, the alternatives rejected, and an `Agent Rules` section saying plainly not to delete the lock or "fix" the resolve-site literals. `docs/decisions/README.md` was also missing ADR-0002 from its index; both are now listed. **Pending at splice time:** `RelatedDecision` on BUG-1979 and BUG-2091 should point at ADR-0003. It was left empty deliberately — it feeds a generated block, and setting it without rebuilding leaves an index disagreeing with the record. |
| **Fixed** | 2026-08-29 |
| **Active** | yes |

### REG-354 - A footer that reported the page it loaded as the collection

| | |
|---|---|
| **Bug class** | `confident-wrong-answer` |
| **Module** | `apps/web` settings runtime |
| **Bug record** | BUG-2043 |
| **Root cause** | `SettingsRuntimeList` fetched `settingsListApiPath(adapter)` with no `page` or `pageSize`, took the server's default of 20 rows, and handed the table `totalItems: records.length` under `paginationMode="client"`. The response's own `meta.total` - 305 on the observed tenant - was never read, and the URL's page size reached only the client slice. The footer was structurally incapable of exceeding the number of rows fetched, so the Audit Events screen stated "Showing 1 to 20 of 20 records" over a log holding 305 and offered no way to reach the other 285. The defect lived in the shared settings page, not in the audit module, so every read-only adapter backed by a paginated API had it. |
| **Regression test** | `apps/web/app/(authenticated)/settings/_lib/settings-list-pagination.spec.ts` |
| **Scenario** | The requested page reaches the API and the adapter's own query parameters survive it; an over-cap page size is clamped to the 100 both query DTOs allow; an adapter that cannot paginate receives no page parameters at all; a response of 20 items with `meta.total: 305` reports 305; both envelope shapes are read - nested under `meta` and flat beside `items`; `totalPages` is derived when omitted; a bare array reports null so the caller keeps client mode. |
| **Proven to fail without the fix** | The central assertion inverts against the old code: `readSettingsListPagination` did not exist and the page passed `records.length`, so a 20-item response reported 20 rather than 305. The clamp and the opt-in cases fail against a naive fix that simply appends the parameters everywhere. |
| **Note** | **The obvious fix would have taken screens down.** The record proposed sweeping every read-only settings adapter; the API runs `ValidationPipe` with `forbidNonWhitelisted`, so sending `page`/`pageSize` to an endpoint whose query DTO does not declare them is a **400**, not a harmless extra. Server pagination is therefore opt-in per adapter and set only on the four whose endpoints were read and confirmed - `audit-logs`, `login-history`, `data-access-history` and `notification-email-logs`. `timezones` was checked and deliberately left in client mode: it takes no query at all, so its `items` really are the whole collection and its count is already honest. `settingsListApiPath` moved out of the page component into the adapter registry **so that it could be tested at all** - a wrong query string is exactly what `tsc` cannot see. **Not fixed:** adapters whose endpoint returns a bare array still cannot paginate, because there is nothing to paginate against; that is BUG-1959 seen from the API side. |
| **Fixed** | 2026-08-29 |
| **Active** | yes |

### REG-355 - A lifecycle nobody could see

| | |
|---|---|
| **Bug class** | `unwritten-call-site` |
| **Module** | `employees`, `organization`, `leave` |
| **Bug record** | BUG-2044 |
| **Root cause** | Creating an employee wrote no audit row. Neither did assigning a reporting manager, creating a department or designation, creating a leave policy, rule or assignment, changing a leave type, or submitting a leave request. Auditing here is per-call-site: `employees.service` audited update, archive, owner assignment, import and access provisioning but not creation; `organization` never acquired an `AuditService` dependency at all; `leave` audited the decision and not the submission. For an HRM holding personal data, "who created this employee record and who changed their reporting line" is the archetypal question the trail exists to answer, and the product could not answer it. |
| **Regression test** | `services/api/src/modules/audit/lifecycle-audit-coverage.spec.ts`, `services/api/src/modules/audit/audit-snapshot.spec.ts`, `services/api/src/modules/employees/employee-lifecycle-audit.spec.ts`, `services/api/src/modules/organization/organization-audit.spec.ts`, `services/api/src/modules/leave/leave-audit.spec.ts` |
| **Scenario** | The coverage spec enumerates the write methods each service exposes **at runtime, off the prototype**, and requires every one to sit in either an `audited` list or an `exempt` map carrying its reason - so a method added later appears in neither and fails, and a renamed one fails from the other direction. The behavioural specs then assert the rows themselves: employee creation and reporting-manager assignment in both directions; department and designation create, update and delete; leave type, policy, policy rule and policy assignment creation; leave type and policy updates with both snapshots; leave request submission. Each module also asserts the negative - an operation the service refused writes no row - and that the row is written against the acting user's tenant, never one from the payload. |
| **Proven to fail without the fix** | Every behavioural assertion fails against the previous code, because the calls did not exist. The coverage spec is the one that matters longer term: removing any single audit call leaves its method in the `audited` list while the module spec that drives it fails. |
| **Note** | **The finding was not six missing calls; it was that a missing call is invisible.** Nothing failed while employee creation went unaudited - no test, lint rule or invariant asserts that a state-changing method emits a row - so the gap could only be found by performing the operation on a live tenant and reading the log. That is why the guard is structural rather than a list of what this fix happened to cover. The `exempt` map is the load-bearing half: an entry there is a decision written down, an entry in neither list is a decision nobody has made. **Read this beside REG-308, which records the opposite failure mode on the same trail** - 216 of 305 rows on one tenant were background-job completions, machine events crowding out the human actions. Both constraints hold at once: every actor decision earns a row and nothing else does, so the new writers emit one row per operation and none inside a loop. A second, unlooked-for defect was fixed in passing: the existing `EMPLOYEE_UPDATED` writer passed `mapEmployee()` straight through, carrying `cnic` and `taxIdentifier` into `AuditLog` on every employee edit. Redaction now runs centrally in `AuditService.log()` rather than at each call site - because a call site is precisely what gets forgotten - and covers national ids, tax identifiers, account numbers, IBANs and credential-shaped keys. Money is deliberately **not** redacted: a compensation change is what an auditor opens the log to find. **Deliberately not audited, and recorded rather than silently left:** organizations, business units and locations in the organization module, and update/delete of leave policy rules and assignments. Each sits in the `exempt` map with its reason. |
| **Fixed** | 2026-08-29 |
| **Active** | yes |

### REG-356 - Two naming conventions and five columns nothing filled

| | |
|---|---|
| **Bug class** | `undeclared-vocabulary` |
| **Module** | `audit` |
| **Bug record** | BUG-2046 |
| **Root cause** | Audit action names were free-form string literals at every call site across 82 files, so two conventions coexisted by accident - `SCREAMING_SNAKE` in most modules and `dot.lower_snake` in attendance, projects and auth, with the dotted set not even internally consistent about tense. Anyone filtering, alerting or exporting on `action` had to know which convention each module happened to use. Separately, the Audit Events screen offered Result, Failure Reason, IP Address, App Client and Session ID as columns while `AuditLog` has no such fields: the projection scrapes them out of `afterSnapshot` by key name, a convention only the auth module followed, so the five columns were blank on every non-auth row. |
| **Regression test** | `services/api/src/modules/audit/audit-actions.spec.ts`, `services/api/src/modules/audit/audit-canonical-writes.spec.ts` |
| **Scenario** | Every catalog entry is `SCREAMING_SNAKE` and its key matches its value; the legacy alias map resolves each observed dotted name to exactly one canonical action; canonicalising a name already canonical is a no-op and an unknown name passes through unchanged rather than being dropped; a filter on a canonical action expands to every stored spelling, so one filter finds rows written under both conventions; a filter on a legacy name still finds them, proven against `AuditRepository.findByTenant` itself (the `where.action` it builds), not just the resolver function in isolation. The filter metadata the screen renders is deduplicated by canonical name. `audit-canonical-writes.spec.ts` separately reads `attendance.service.ts`, `projects.service.ts` and `auth.service.ts` and asserts each now writes through `AUDIT_ACTIONS.*` rather than the dotted literal this bug was filed against. |
| **Proven to fail without the fix** | Filtering was an exact string match on `action`, so `LEAVE_REQUEST_APPROVED` never matched a row stored as a dotted name and vice versa; the alias expansion is what makes both find the same rows. Mutation-tested by hand for the write side: reverting `attendance.service.ts`'s `action: AUDIT_ACTIONS.ATTENDANCE_DELETED` back to the literal `action: 'attendance.deleted'` and running `audit-canonical-writes.spec.ts` alone failed exactly the assertion for that line (`expect(text).toContain('AUDIT_ACTIONS.ATTENDANCE_DELETED')`), 3 of the file's 4 tests still passing; the change was then reverted and the suite re-run green. The other seven migrated call sites were not each individually mutated. |
| **Note** | **The migration is the hard part, not the choice, and the correct answer was to migrate nothing.** Rewriting historical `action` values would be an audit trail editing itself - the one thing an audit trail must not do - so stored rows are untouched and the two conventions are reconciled on **read**: the repository expands a requested action to every spelling that means it, and the projection reports a `actionCanonical` beside the raw `action` so a consumer can group without the raw value ever changing. `SCREAMING_SNAKE` is canonical because it is what the majority of existing actions already use, it matches this repository's stated enum-member convention, and it matches the error catalog the record pointed at as the model. On the write side, the five call sites the bug cited as live evidence - `attendance.manual_created`, `attendance.deleted`, `project.create`, `project.update`, `auth.login.succeeded` - plus their direct siblings in the same files (`attendance.manual_updated`, `project-allocation.delete`, the `auth.login.failed` branches) now write `AUDIT_ACTIONS.*` constants instead of the literal. Two aliases in the original table pointed at names nothing ever wrote (`attendance.updated` to a dead `ATTENDANCE_UPDATED`, `project.delete` to a dead `PROJECT_DELETED`) rather than the real call sites (`attendance.manual_updated`, `project-allocation.delete`); both have been corrected to alias the action a row is actually stored under. **The Result column was answered by making the screen honest rather than by a migration**, and that is a deliberate choice on a LOW-severity record: promoting `result` to a real column costs an expand/backfill/contract migration on the largest table in the product, backfills as null for every historical row, and would still leave the column empty for every non-auth writer, because only an authentication event has a result. The five auth-shaped columns were removed from the general Audit Events adapter and kept on Login History, where every row is an auth event and every one of them is populated. The snapshot projection stays - it is a legitimate read of what the auth module writes - but it is no longer offered as a column set that most rows cannot fill. **Not fixed:** the catalog declares the eight canonical actions these two records' call sites now write, not all 82 files' worth; a call site elsewhere (`attendance-engine.service.ts`, `attendance-integrations/`, `data/custom-data.service.ts`, and others) that still passes a `dot.lower_snake` literal is undeclared rather than broken - the alias resolver passes an unknown name through unchanged rather than hiding it - and migrating those is its own task, out of scope for this fix by explicit instruction. |
| **Fixed** | 2026-08-30 |
| **Active** | yes |

### REG-359 - The create-branch fallback skipped the two grace fields and the office-location switch

| | |
|---|---|
| **Bug class** | `silent-config-fallback` |
| **Module** | `attendance` |
| **Bug record** | BUG-1980 |
| **Scenario id** | *pending â€” allocate at splice time* |
| **Id note** | **Not centrally reserved.** This branch's reservation ran REG-318 to REG-324 (see the file header above), and REG-324 was already spent on an unrelated finding (BUG-2091, doc-code-drift) before this entry was written. REG-359 is the next unused integer, chosen because regression ids have no allocator script to run safely mid-task. Confirm or renumber at splice time. |
| **Root cause** | The 2026-08-29 fix for this same bug (REG-323) made `updatePolicy`'s create branch fall back to the currently effective policy value for nine fields the caller's DTO might omit, closing the "creating the row silently resets Settings" defect for those nine. Three more fields consulted the identical way by `resolvePolicy` â€” `lateCheckInGraceMinutes`, `lateCheckOutGraceMinutes` (both fed by `attendanceSettings.defaultGraceMinutes`) and `requireOfficeLocationForOfficeMode` (fed by `attendanceSettings.enforceOfficeLocationForOfficeMode`) â€” were missed: `attendance.service.ts` wrote `dto.lateCheckInGraceMinutes`, `dto.lateCheckOutGraceMinutes` and `dto.requireOfficeLocationForOfficeMode` bare, with no `?? effective.X`. An omitted value stayed `undefined`, and Prisma's `create` applies the column default (`0`, `0`, `true`) for an `undefined` field rather than leaving it alone â€” the exact mechanism REG-323 fixed for the other nine fields, not carried through to these three. This is the bug record's own opening repro, verbatim: `defaultGraceMinutes: 10` configured in Settings, no policy row, one save that leaves grace minutes untouched, and the tenant's late-marking threshold silently drops to `0`. |
| **Regression test** | `services/api/src/modules/attendance/attendance-policy-write.spec.ts` |
| **Scenario** | Creating the policy row with the three fields omitted from the DTO seeds them from the effective settings values (`defaultGraceMinutes`, `enforceOfficeLocationForOfficeMode`), not from the column default, asserted both directly on the create-branch payload and round-tripped through `getPolicy`/`resolvePolicy` the way a client would actually observe it â€” the exact repro from the bug record's Reproduction section. An unrelated field is flipped in the same call to prove the omission itself, not a same-value patch, is what is under test. |
| **Proven to fail without the fix** | Verified by hand, not just by reading the diff. Reverted the three-field fallback in `attendance.service.ts` back to bare `dto.X` (no `?? effective.X`), ran `npx --workspace api jest attendance-policy-write`: 1 of 9 tests failed, with the new case reporting the create-branch payload held `lateCheckInGraceMinutes: undefined`, `lateCheckOutGraceMinutes: undefined`, `requireOfficeLocationForOfficeMode: undefined` against an expectation of `10`/`10`/`true` â€” the other 8 cases (covering the nine fields REG-323 already fixed) stayed green, confirming the failure is specific to the three-field gap. Restored the fix and reran: 9/9 passed. |
| **Note** | **Reachability caveat, found while verifying rather than assumed.** `UpdateAttendancePolicyDto` declares all three fields required â€” no `@IsOptional()` (`services/api/src/modules/attendance/dto/update-attendance-policy.dto.ts:4-19`) â€” so the global `ValidationPipe` (`forbidNonWhitelisted`, and no optional annotation means an absent field fails its `@IsInt`/`@IsBoolean` check) refuses any real `PATCH /attendance/policy` that omits them. This exact gap could not be triggered through the live HTTP endpoint as it stands today; it is reachable only by calling `AttendanceService.updatePolicy` directly with a value that bypasses DTO validation, which is exactly how the regression test above exercises it, matching the existing convention in this same spec file (`created()`/`updated()` helpers reading the raw upsert payload, `as never` casts past the DTO type). The fix lands anyway: it is a one-line addition per field matching the pattern already used for the other nine in the same object literal, and it removes a latent trap that would reactivate the instant these three fields are made optional â€” which the sibling `allowOffDayCheckIn`-style fields on the same DTO show is an ordinary thing to do here. **Scope, explicitly bounded:** this closes the remainder of the *reset-on-create* symptom only. It does not touch the six location-mandate literals (`requireRemoteLocationForRemoteMode` and friends â€” BUG-1979/BUG-1981's territory), does not add a Prisma migration, and does not make the settings screen write through to the policy â€” all three are EXECPLAN-0027's scope and remain open exactly as REG-323 already documents. BUG-1980's Status and ArchitectDisposition are unchanged by this entry (stay OPEN / FIX_NOW) for the same reason. |
| **Fixed** | 2026-08-30 |
| **Active** | yes |

### REG-334 — The developer's half of the error contract, read aloud to the customer

| | |
|---|---|
| **Bug class** | `internal-vocabulary-reaches-the-user` |
| **Module** | `apps/web` runtime, error presentation |
| **Bug record** | BUG-1963, BUG-1955 |
| **Root cause** | The API's `HttpExceptionFilter` writes `message` for a developer and `description` for the person at the screen. The client rendered `message`. Two paths made that worse. `standard-module-data.adapter.ts:640` threw an Error whose message was the server message with `(${method} ${path})` appended, and `command-execution.service.ts:101` puts a caught handler's `error.message` straight into the command result — so a failed save read "leavePolicyId must be a UUID (POST /api/leave-policies/assignments)". And `authenticated-shell-provider.tsx` `dispatchApiError` built its message from `responseText`, so any response the client could not parse as the contract — a gateway's HTML error page — was rendered verbatim in a modal. `statusToCode` compounded it by mapping every envelope-less 404 to `DATABASE_RECORD_NOT_FOUND`, and the runtime command handler held a second copy of that table with the same mapping. |
| **Regression test** | `apps/web/lib/api-error.spec.ts` |
| **Scenario** | A validation failure resolves to the contract's `description`, and the resolved message contains neither a DTO property name nor `/api/`. A domain refusal keeps its own message, because that is the useful half. An HTML body at status 404 resolves to a written sentence, keeps the body in `details` for the log, and does not report a database error code — while a 404 the API really sent as `DATABASE_RECORD_NOT_FOUND` still reports one. A `traceId` is present on every path. |
| **Proven to fail without the fix** | Mutation-tested. Restoring the appended method and path fails the two assertions that no resolved message contains `/api/`. Restoring `404 → DATABASE_RECORD_NOT_FOUND` in `statusToCode` fails the code assertion while leaving the envelope case green, which is what that control is for. |
| **Note** | The guard is on `sanitizeUserFacingMessage` and `resolveUserFacingMessage` rather than on the two components, deliberately: the components were only where it was noticed. `sanitize` refuses markup, an over-long string and a trailing method+path **wherever a message is normalised**, so the next component to pass a body through cannot reproduce this. The negative assertions carry the weight — a test looking for the description would pass while the message was *also* shown. Worth carrying: `resolveUserFacingMessage` does **not** blanket-replace `message` with `description`. A domain refusal ("An attendance entry already exists for this employee on this date.") is more use than "The action could not be completed.", so the description wins only for a validation failure or when field reasons are present. Replacing it everywhere would have been a smaller diff and a worse product. BUG-1955 was filed BLOCKED for want of a natural reproduction and still has none; what changed is that the branch is confirmed from the source to be reached by *any* non-JSON error response, so a gateway 502 takes the same path the synthetic probe took. |
| **Fixed** | 2026-08-29 |
| **Active** | yes |

### REG-335 — A shell that never learned which page it was wrapping

| | |
|---|---|
| **Bug class** | `shared-shell-defect` |
| **Module** | `apps/web` authenticated shell |
| **Bug record** | BUG-1950, BUG-1951 |
| **Root cause** | Two structural defects in one shell. `dashboard-topbar.tsx` declared `pageTitle = "Dashboard"` as a default and `app/(authenticated)/layout.tsx`, its only caller, never passed one — so the single `h1` on all 232 authenticated routes said "Dashboard". And no layout supplied a `main` landmark: 89 pages rendered their own and 143 rendered none, so landmark navigation and skip-to-content did not work on most of the product. |
| **Regression test** | `apps/web/app/components/workspace-shell-headings.spec.ts` |
| **Scenario** | The topbar resolves its heading from `usePathname` through the same `resolveRouteTitle` that names the browser tab, so the heading and the document title cannot disagree; the literal `pageTitle = "Dashboard"` default does not exist; a route may still override. The landmark exists **exactly once**, in the layout, with a skip link pointing at it — and the spec walks every `.tsx` under `app/(authenticated)` plus the two shared components that used to render one, asserting none of them does. |
| **Proven to fail without the fix** | Mutation-tested. Restoring the `"Dashboard"` default fails the heading block; adding `main` back to `role-dashboard-page.tsx` fails the walk; removing it from the layout fails the count. |
| **Note** | Aimed at the shell rather than at any page, because a per-page assertion goes stale the moment someone adds the 233rd page — the walk is over the directory, so a new page that renders its own landmark fails without anybody updating the test. **Both directions are asserted on purpose:** zero landmarks and two landmarks are the same failure seen from opposite sides, and the obvious fix for BUG-1951 — add one to the layout — creates BUG-1421's defect on the 89 pages that already had one. That ordering is why this was not a one-line change. Also worth carrying: BUG-1673 deliberately kept this `h1` on the stated grounds that it "renders pageTitle rather than a constant, so it is the page's own". That was true of the code and false of the product, because the prop had a constant default and no caller ever set it — a guard reading the source for `pageTitle` would have agreed with it. REG-302 is the browser coverage that *found* both records; this is the guard that stops them returning. |
| **Fixed** | 2026-08-29 |
| **Active** | yes |

### REG-336 — State drawn as a colour, and six links with one name

| | |
|---|---|
| **Bug class** | `visible-but-not-accessible` |
| **Module** | `apps/web` dashboard, `dashboard` |
| **Bug record** | BUG-2148, BUG-2149 |
| **Root cause** | `dashboard-widget-renderer.tsx` held two renderings of one idea. `SeverityDot` was `aria-hidden` with a background colour class as its entire output, so a widget's state reached sighted users as hue and everyone else not at all — while `SeverityPill`, in the same file, already rendered the same `DashboardSeverity` union as text. Separately, `dashboard.service.ts:2598` builds every metric card's action with the constant label `Open`, so six cards on the overview offered six links with identical accessible names. |
| **Regression test** | `apps/web/app/components/dashboard/dashboard-widget-accessibility.spec.ts` |
| **Scenario** | The dot is not `aria-hidden`, carries `role="img"` and a name derived from the severity, and `SEVERITY_LABELS` is declared exactly once and read by both renderings. Every member of the union has an entry. A metric card's link takes its accessible name from the card's own title, at **every** call site, and the visible text is unchanged. |
| **Proven to fail without the fix** | Mutation-tested: restoring `aria-hidden` on the dot fails two assertions; dropping the title from one of the four call sites fails the call-site count while leaving the name assertion green, which is what that assertion is there for. |
| **Note** | The one-map assertion matters more than the label. The dot and the pill were two copies of an answer to the same question about the same union, and the dot's copy had already stopped being a copy — it held colour classes where the pill held words, which is how the defect came to exist at all. BUG-2149 was fixed in the renderer rather than in `dashboard.service.ts`, keeping a presentation string out of an API contract three clients read; the visible "Open" stays, because six cards reading "Open" is a deliberate rhythm and the defect was only ever the accessible name. Source-reading rather than rendering: `apps/web` runs jest with no jsdom, which both records anticipated. |
| **Fixed** | 2026-08-29 |
| **Active** | yes |

### REG-337 — Four axe violations, three of them in shared components

| | |
|---|---|
| **Bug class** | `shared-token-accessibility-regression` |
| **Module** | `apps/web` settings, `apps/web` data table |
| **Bug record** | BUG-1986 |
| **Root cause** | An axe audit of one settings screen returned four critical or serious violations whose selectors were Tailwind utility strings. Three are not settings components. `button-name`, five nodes: the settings runtime nav's category toggle, one per category, whose only child is a lucide chevron and therefore had no name. `color-contrast`: the current-page indicator paired `text-accent` with `bg-accent-soft`, and `--accent-soft` is that same accent mixed 18% into white, so no tenant palette could pass. `aria-allowed-attr` **and** `nested-interactive` on one node: BUG-0043 gave the shared data table's clickable row `role="button"` while making it keyboard reachable — a button may not contain focusable children, and this one contains the selection checkbox and every link its cells render, while `aria-selected` is unsupported on `button` though `row` supports it. |
| **Regression test** | `apps/web/app/(authenticated)/settings/settings-accessibility.spec.ts` |
| **Scenario** | The category toggle has an accessible name and both chevrons are `aria-hidden`. The current-page indicator no longer pairs the accent with a tint of itself, and still carries `aria-current="page"`. A clickable table row has no widget role, keeps `tabIndex` and its key handler, and keeps `aria-selected`. The settings shell does not nest an `aside` inside the one `SettingsLayout` supplies. |
| **Proven to fail without the fix** | Mutation-tested: restoring `role="button"` on the row fails the role assertion; restoring `text-accent` fails the contrast pair. |
| **Fixed** | 2026-08-29 |
| **Active** | yes |

### REG-338 — ARIA that described a listbox nobody had built

| | |
|---|---|
| **Bug class** | `declared-but-unwired-control` |
| **Module** | `apps/web` metadata form runtime, shared form controls |
| **Bug record** | BUG-1956 |
| **Root cause** | `form-control.tsx` has two composite controls, `LookupField` and `SelectField`, and both announced `role="combobox"`, `aria-haspopup="listbox"` and `aria-controls` over a popup that was a plain `div` of `button` elements. The buttons are the root of it: they are why there was no `role="option"`, no `aria-selected` and no `aria-activedescendant` — the popup was navigated with Tab, so there was no "active" option to name — and they are also a `nested-interactive` violation, every option being a focusable child of a widget role. `SelectField` had *already* been given `role="listbox"` on its popup, which made it worse rather than better: a listbox that owns buttons. `aria-controls` was set unconditionally to a portalled id that does not exist while the control is closed. |
| **Regression test** | `apps/web/lib/a11y/listbox-navigation.spec.ts`, `apps/web/app/components/ui/lookup-listbox-semantics.spec.ts` |
| **Scenario** | Movement is a pure function: arrows wrap, Home and End jump, a non-movement key yields nothing, an empty list yields no index, and `aria-activedescendant` resolves to `undefined` rather than to an id naming no element. Over the source: as many listboxes as comboboxes, an option role and a selected state for each, no `type="button"` inside a listbox, no link inside a combobox trigger, and no unconditional `aria-controls`. |
| **Proven to fail without the fix** | Mutation-tested: restoring `aria-controls={listboxId}` fails the dangling-reference assertion; turning the options back into `button` elements fails both the option-role count and the no-button-inside-a-listbox assertion. |
| **Note** | **The correspondence is what is asserted, not either half.** Counting `role="listbox"` alone would have passed against the live defect, because `SelectField` already had one over a list of buttons — attributes written for a thing that was not built is the whole shape of this record, and a guard that counts attributes repeats it. The second control is the finding worth carrying: the record named the lookup, and a fix aimed only there would have left `SelectField` with a *differently* broken version of the same pattern on every module. Two smaller decisions. `role="listbox"` went on the options container rather than on the popup, because the popup also holds the search input and a Clear button and a listbox may not own them. And the movement lives in `lib/a11y/listbox-navigation.ts` shared by both controls, because two implementations of arrow-key movement diverge in exactly the way that produced this record. Also fixed while here, unreported: the link to the selected record sat inside the combobox — a second `nested-interactive` on the same control, and a Tab stop inside the thing the user was trying to open. **Not verified in a browser:** the assertions are over the source, and the `document.querySelectorAll('[role=listbox]')` check in the record's Acceptance Criteria still wants a live run. |
| **Note** | The value here is the mapping from utility-class selector to component, which the audit could not give and which cost most of the time: the spec pins each violation to where it was found so nobody re-derives it. **Two of the four were in `data-table.tsx`**, which every runtime list in the tenant product renders — so this was never one screen's problem, and the record's instruction to audit more than one page is answered from the source rather than by a second audit. The contrast failure is the one worth carrying: it was not a badly chosen pair of values but a colour on a tint of *itself*, which no amount of tenant theming can rescue, so the fix had to change which token is used rather than what it resolves to. And `role="button"` on the row was added *by an accessibility fix* — the keyboard access it came with is what BUG-0043 was actually about, and it survives; the role added nothing a screen reader could use. |
| **Fixed** | 2026-08-29 |
| **Active** | yes |

### REG-339 — A singular derived by deleting a letter, and a title never derived at all

| | |
|---|---|
| **Bug class** | `naive-string-derivation` |
| **Module** | `apps/web` settings runtime, `apps/web` runtime related lists |
| **Bug record** | BUG-1964 |
| **Root cause** | The settings adapter registry derived every record header's singular from its plural with `input.label.replace(/s$/, "")`, so "Leave Policies" produced "Leave Policie". The related-list quick-create dialog titles (`buildGenericQuickCreate`, `buildSubgridQuickCreate` in `module-related-subgrid.tsx`) applied no derivation at all, printing the tab's plural title verbatim — "New Entitlements", "New Assignments". Two mechanisms, one wrong and one absent, free to disagree about the same entity on the same screen. |
| **Regression test** | `apps/web/lib/text/inflection.spec.ts`, `apps/web/lib/text/label-call-sites.spec.ts` |
| **Scenario** | `singularize()` handles irregular plurals, `-ies`/`-es` endings and words already singular that a trailing-`s` strip would mangle ("Status", "Address"), and returns an unrecognised word unchanged. Over the source: the settings registry no longer contains the `replace(/s$/, "")` literal and does contain `singularize(input.label)`, with a declared `input.singular` still taking priority; the related-subgrid dialog titles read `New ${singularize(...)}` at both call sites, not the raw label. |
| **Proven to fail without the fix** | Mutation-tested. Reverting `settings-adapter-registry.ts:432` to `input.singular ?? input.label.replace(/s$/, "")` fails 2 of 6 assertions in `label-call-sites.spec.ts` (the literal-absence and `singularize`-call assertions); reverted immediately after confirming. |
| **Note** | The helper alone does not prove the fix — a correct `singularize()` sitting unused would have left "LEAVE POLICIE" on screen. `label-call-sites.spec.ts` asserts over the call sites' source text specifically so a correct-but-uncalled helper cannot pass. A declared `singular` (dozens of settings modules already have one, e.g. "Compensation Package", "Field Security Policy") always wins over the derived form; `singularize` is only the floor under labels nobody hand-labelled, which is why "Leave Policies" — undeclared — now resolves through derivation to "Leave Policy". Not verified live against a running tenant; verified from source and by the specs above, which was sufficient to reproduce and disprove the exact reported strings ("LEAVE POLICIE", "New Entitlements", "New Assignments") as pure-logic assertions. |
| **Fixed** | 2026-08-30 |
| **Active** | yes |

### REG-340 — One surface that stayed silent, and one that was never silent at all

| | |
|---|---|
| **Bug class** | `missing-success-feedback` |
| **Module** | `apps/web` attendance, `apps/web` settings branding |
| **Bug record** | BUG-2006 |
| **Root cause** | The manual attendance create form (`manual-attendance-form.tsx`) already reset itself on a 201 (`setForm(initialForm)`) but reported nothing — no toast, no inline confirmation — so the next feedback the user got was the 409 from pressing Save a second time. The branding settings form, by contrast, already called `setToast({ title: "Branding updated", …, variant: "success" })` on its own 2xx branch (`branding-settings-form.tsx:315-321`, present since `ee10f739`, unrelated to this session) — the record's premise that it stayed silent no longer held by the time this task investigated it. The two surfaces do not share a submit handler — one is a bespoke attendance form, the other a bespoke settings form — so there was never a single layer where fixing one would fix both, contrary to the record's Proposed Resolution. |
| **Regression test** | `apps/web/app/(authenticated)/attendance/_components/manual-attendance-form.spec.ts` |
| **Scenario** | Source-level, because `apps/web` has no jsdom: the attendance form imports and calls the shared `useSideToast()` hook, calls `notifySuccess(...)` on the 201 branch strictly before `setForm(initialForm)` in the same branch, and renders the returned `{toast}` element. No assertion was written for branding, because no code there changed. |
| **Proven to fail without the fix** | Mutation-tested: removing the `notifySuccess(...)` call from the attendance form's success branch fails the "calls notifySuccess on the 201 branch" assertion; reverted immediately after confirming. |
| **Note** | Verify-before-fix mattered here: treating this as one defect and patching a shared layer that does not exist would have either missed the attendance form or duplicated logic already present on branding. The fix reuses `useSideToast`/`SideToast` (already used by `leave-request-action-buttons.tsx`) rather than adding a second toast mechanism, which is the closest available thing to "one mechanism" for two call sites that were never one component. Not verified in a browser — the assertions are over the source, matching the precedent this app already uses (`label-call-sites.spec.ts`) for surfaces jsdom cannot reach. |
| **Fixed** | 2026-08-30 |
| **Active** | yes |

### REG-341 — Three places a value's label was never declared, one helper for the floor under all three

| | |
|---|---|
| **Bug class** | `raw-token-reaches-user` |
| **Module** | `apps/web` settings branding, `apps/web` runtime, `apps/web` dashboard |
| **Bug record** | BUG-2009 |
| **Root cause** | Three independent label-resolution paths each had a gap that fell through to the raw stored token. `branding-settings-form.tsx`'s `COLOR_FIELD_LABELS`/`TEXT_FIELD_LABELS` maps were missing entries for six of sixteen colour tokens and four of thirteen text fields, falling back to the bare key (`mutedTextColor`, `supportEmail`, …). `runtime-value-formatter.ts`'s `formatRuntimeFieldValue` printed the raw stored value for an optionset field with no matching declared option, and for any field with no metadata at all — the shape a generic related list frequently has. `dashboard-widget-renderer.tsx`'s `formatValue` printed a raw enum constant (`DRAFT`, `EMPLOYEE_SYSTEM_ACCESS_PROVISIONED`) verbatim. None of the three shared a lookup; they shared only the symptom. |
| **Regression test** | `apps/web/app/(authenticated)/settings/branding/_components/branding-field-labels.spec.ts`, `apps/web/lib/runtime/runtime-value-formatter.spec.ts`, `apps/web/app/components/dashboard/dashboard-widget-formatting.spec.ts` |
| **Scenario** | Branding: every key in `BRANDING_COLOR_KEYS`/`BRANDING_TEXT_KEYS` — not just the ten reported — resolves to a label that is never equal to the key itself, plus the ten reported labels by exact value, plus a hypothetical undeclared key to prove the fallback humanises rather than repeats. Runtime formatter: a declared optionset label wins; an undeclared optionset value and a field with no metadata at all both humanise; ordinary prose passes through unchanged. Dashboard: an enum constant humanises, an entity display name does not. |
| **Proven to fail without the fix** | Mutation-tested, three separate mutations, one per surface. Branding: reverting `resolveColorFieldLabel` to `COLOR_FIELD_LABELS[key] ?? key` fails the undeclared-key assertion. Runtime formatter: reverting the optionset fallback to `declaredLabel ?? rawValue` fails the no-matching-option assertion; reverting the final fallback to `String(value)` fails the no-metadata assertion. Dashboard: covered under REG-342 (same function, same file). Each reverted immediately after confirming. |
| **Note** | The completeness assertion in the branding spec is the part of this record's Proposed Resolution worth more than the three fixes: it walks every declared key rather than the ten the QA run happened to observe, so a seventeenth colour token added later without a label fails the test instead of shipping unlabelled — which is exactly what happened here, since the schema had already grown from twelve tokens to sixteen (`successColor`, `warningColor`, `dangerColor`, `infoColor`) between the record being filed and this fix, none of which the record could have named. Not verified in a browser; the specs are over pure logic, which is what this app's jest can reach. |
| **Fixed** | 2026-08-30 |
| **Active** | yes |

### REG-342 — A recognised timestamp, formatted for the wrong tenant

| | |
|---|---|
| **Bug class** | `unenforced-formatting-convention` |
| **Module** | `apps/web` dashboard |
| **Bug record** | BUG-2010 |
| **Root cause** | `dashboard-widget-renderer.tsx`'s `formatValue` already recognised an ISO-8601 timestamp and formatted it, but with `Date.prototype.toLocaleString(undefined, {...})` — the visiting browser's own locale and local timezone, not the tenant's configured `dateFormat`/`timeFormat`/`timezone`. This is the direct violation of the AGENTS.md rule this record's own Evidence section cites ("never call `toLocaleDateString` ad hoc"), on the one widget that had partially tried to handle it and gotten the source of truth wrong. |
| **Regression test** | `apps/web/app/components/dashboard/dashboard-widget-formatting.spec.ts` |
| **Scenario** | With `setDefaultFormattingContext` set to one tenant configuration (`MM/dd/yyyy`, 12h, UTC), a timestamp formats to that shape and contains no raw `T`. With a *different* configuration (`dd/MM/yyyy`, 24h) over the *same* input, the result changes accordingly — proving the fix reads configuration rather than coincidentally matching one tenant's format. A date-only ISO string formats through the same helper. |
| **Proven to fail without the fix** | Mutation-tested: reverting the timestamp branch to `parsed.toLocaleString(undefined, {...})` fails both configuration-format assertions; reverted immediately after confirming. |
| **Note** | `formatDateTime`/`formatDate` are called with no explicit context argument — both fall back to the module-level `runtimeDefaultContext` that `resolved-settings-provider.tsx` installs for the whole authenticated shell from the tenant's resolved settings, so no prop needed threading through the widget renderer to reach it. The truncation this record's Acceptance Criteria also named was a symptom of the 39-character raw-looking string, not a separate defect — a formatted date is short enough on its own. Shares a commit and a file with REG-341 (BUG-2009 surface 3, the same function's enum-humanisation branch, found while investigating this record). Not verified in a browser. |
| **Fixed** | 2026-08-30 |
| **Active** | yes |

### REG-343 — A cell that already had a link and a label, neither ever read

| | |
|---|---|
| **Bug class** | `unwired-existing-data` |
| **Module** | `apps/web` inbox |
| **Bug record** | BUG-2017 |
| **Root cause** | The inbox's "Related record" column rendered `row.relatedRecordNumber ?? row.relatedEntityId ?? "No record"` as plain text — no link at all, and a bare UUID whenever the denormalised number was absent. `InboxNotification` already carried `targetUrl` (the direct navigation target, already used by `notification-bell.tsx` and `notification-popup-provider.tsx` for exactly this purpose) and `relatedRecordNumber` (the denormalised human label the bug record's own Proposed Resolution asked for); neither was read by this one cell. |
| **Regression test** | `apps/web/app/components/inbox/inbox-related-record-cell.spec.ts` |
| **Scenario** | A bare UUID with nothing else set never appears as the cell's content. `targetUrl` + `relatedRecordNumber` renders a link whose `href` and visible text match exactly. `targetUrl` with no record number falls back to the humanised entity type ("leave-request" → "Leave Request"). No `targetUrl` renders plain text, not a link. Nothing at all renders the literal "No record". |
| **Proven to fail without the fix** | Mutation-tested: reverting `relatedRecordCell` to the pre-fix expression (`row.relatedRecordNumber ?? row.relatedEntityId ?? "No record"`) fails 4 of 5 assertions — every case that exercised the link, the entity-type fallback, or the plain-text-without-a-link path. Reverted immediately after confirming. |
| **Note** | No API or notification-payload change was needed. Both fields the fix depends on already existed on the type, were already populated by the API, and were already trusted for the identical purpose elsewhere in this app — the defect was one cell in one component never reading them, not a missing capability. The one case this fix cannot close without an API change — an id with no target and no label at all — no longer shows the id either: it reads "Related record" as inert text rather than a UUID or a guessed link. Not verified in a browser; no flow in the ITEM-0034 E2E suite opens `/inbox`. |
| **Fixed** | 2026-08-30 |
| **Active** | yes |

### REG-344 — A rail with no width, and a nav row that could not wrap

| | |
|---|---|
| **Bug class** | `unconstrained-responsive-width` |
| **Module** | `apps/web` authenticated shell, `apps/web` payroll |
| **Bug record** | BUG-1668 |
| **Root cause** | Two of the record's three separated causes. `dashboard-sidebar.tsx`'s `<aside>` had no width class at all below `xl` (only `xl:w-[76px]`/`xl:w-[280px]`), so its width came from unwrapped nav-item label text — measured at 217px on a populated tenant, 56% of a 390px screen, with the collapse control that would let a user shrink it `hidden ... xl:block` and unreachable at that width. `payroll-nav.tsx`'s outer `<nav>` already had `flex-wrap`, but each link group's own row (`flex items-center gap-1`, no wrap) did not, so a whole group wrapping onto its own line did not help once that group's six-item row was still wider than the viewport by itself. The third cause the record names, the `/employees` resize handle, was traced and found not to reproduce: the handle is `absolute` inside a `relative <th>` inside an `overflow-x-auto` wrapper, the same containment the record's own 1440px measurement already certified as correct — no code changed there. |
| **Regression test** | `apps/web/app/(authenticated)/_components/workspace-mobile-overflow.spec.ts` |
| **Scenario** | Source-level, no jsdom and no browser available to this task. The `<aside>` carries `w-16` and `shrink-0`; the nav-item label is `sr-only ... xl:not-sr-only` rather than conditionally unrendered; the full-label desktop width classes (`xl:w-[76px]`/`xl:w-[280px]`) are unchanged; the compact brand card no longer references the `h-10 w-10` logo size that does not fit a 64px rail. The payroll nav group row no longer matches the pre-fix non-wrapping class string and now contains `flex-wrap`. The shared data table's resize handle is still `relative`-contained inside `overflow-x-auto` (a verification, not a fix — no mutation test applies to unchanged code). |
| **Proven to fail without the fix** | Mutation-tested, three separate mutations, each reverted immediately after confirming. Reverting the `<aside>`'s width classes fails the width/shrink assertion. Reverting the label span to plain `min-w-0 flex-1` (no `sr-only`) fails the visibility assertion. Reverting the payroll nav group's className to the pre-fix non-wrapping string fails both the negative and positive assertions in that group's test. |
| **Note** | Comments had to be stripped from the source before matching (`label-call-sites.spec.ts`'s established pattern in this app) — the fix's own explanatory comments quote the classes they introduce, which made an early version of this test pass vacuously against the reverted code because the comment alone satisfied `.toContain`. **Deliberately not a drawer pattern.** The record's own 2026-08-29 recommendation named a drawer (hamburger trigger, overlay, focus trap) as the right shape and sized it `PLAN_REQUIRED` — real shell work with consequences for every route. Building that without a browser to verify focus handling, animation, or that the trigger is reachable was judged the wrong trade; the fix instead gives the existing icon-only rail (the same width the desktop *collapsed* state already used) a floor so content cannot push it past the viewport, which resolves the overflow without inventing new interactive surface. Not verified in a browser: the record's own `e2e/tests/flow-j-tenant-settings.spec.ts` `test.fixme('J — settings does not scroll sideways on a phone')` was deliberately left `fixme` rather than un-fixmed on source-reading alone. |
| **Fixed** | 2026-08-30 |
| **Active** | yes |

### REG-345 — A defect not found where the record's own evidence said to look

| | |
|---|---|
| **Bug class** | `stale-reproduction` |
| **Module** | `apps/web` settings runtime |
| **Bug record** | BUG-1960 |
| **Root cause** | None — investigated and does not reproduce. The record measured a departments table overflowing its settings panel by 111px on the production demo tenant (deployed commit `949f461c`), but every layer of the render chain between the panel and the table already carries the containment its own Proposed Resolution asked for: `settings-layout.tsx`'s content column is `grid-cols-[minmax(0,1fr)]` (not a bare `grid`, which would size to its widest child), `module-page-layout.tsx`'s `{children}` wrapper carries `min-w-0` (closing the separate "a grid/flex item's own default min-width is auto" trap that the track fix alone does not close), and the shared `data-table.tsx` carries `w-full min-w-0` on its root plus `overflow-x-auto` on its table wrapper. All three were confirmed present by reading the blobs at `eb457d9d` directly (`git show eb457d9d:<path>`) — the exact commit this record cites as `DetectedInSha` — not only at current `HEAD`. The QA run observed a **deployed** build (`949f461c`); the most likely explanation is that build lagged the source this record's own `DetectedInSha` and this task's `HEAD` already agreed on. |
| **Regression test** | `apps/web/app/(authenticated)/settings/settings-table-containment.spec.ts` |
| **Scenario** | Source-level (no jsdom, no browser available to this task): the settings layout's content column uses `minmax(0,1fr)`; the module page layout's children wrapper carries `min-w-0`; the shared data table's root carries `w-full min-w-0` and its table wrapper carries `overflow-x-auto`. |
| **Proven to fail without the fix** | Not applicable in the usual sense — nothing was fixed. The three assertions were still mutation-tested against the *existing* code: removing `grid-cols-[minmax(0,1fr)]` from `settings-layout.tsx`, removing `min-w-0` from the children wrapper in `module-page-layout.tsx`, and removing `min-w-0` from `data-table.tsx`'s root each independently failed the matching assertion; each reverted immediately after confirming. This proves the guard would catch a regression, not that a defect was corrected. |
| **Note** | This is a guard against recurrence, not evidence the record's reproduction was wrong — a live tenant genuinely showed the overflow on 2026-08-29, and the deploy-lag explanation is inference, not a re-measurement. Retesting on whatever build is currently deployed is the only way to fully close this; if it still overflows there, the fix is a deploy, not a code change, since no code change is available to make. Distinguishing a stale build from a source defect mattered here specifically because inventing a redundant fix over already-correct code — three levels of it, independently — would have been indistinguishable from a real fix in a diff review, and BUG-1960's own Related Items section already once had to distinguish itself from BUG-1668 on exactly this kind of adjacent-but-different-cause reasoning. |
| **Fixed** | 2026-08-30 |
| **Active** | yes |

### REG-360 — Permissions-Policy geolocation=() disabled web attendance check-in

| | |
|---|---|
| **Bug class** | `doc-code-drift` (expressed in a response header) |
| **Module** | `packages/config`, `apps/web`, `apps/admin` |
| **Bug record** | BUG-2331 |
| **Root cause** | `baselineSecurityHeaders` hardcoded `geolocation=()` under a comment calling it a feature "nothing in these apps uses". An empty allowlist is the strictest form of the directive and disables the feature for the document own origin, so Chrome rejected `getCurrentPosition` with PERMISSION_DENIED before the permission layer and never prompted. Attendance captures a position on every attempt, so web check-in was impossible for every employee of every tenant. |
| **Regression test** | `packages/config/security-headers.test.js` |
| **Scenario** | Three assertions on the assembled header: the opt-in yields `geolocation=(self)` and never `geolocation=*`; an app that does not opt in still yields `geolocation=()`; and the option survives `securityHeadersForApp`, which is the entry point the app configs call and where the original wiring bug would have lived. Camera, microphone and payment are asserted to stay closed so that opting into one feature cannot silently relax the others. |
| **Proven to fail without the fix** | Mutation-tested. Replacing the conditional with a flat `"()"` fails two of the three new tests ("an app that opts in may ask for geolocation from its own origin" and "the geolocation opt-in survives securityHeadersForApp"); reverted immediately after confirming. |
| **Note** | Also verified live against production rather than only in unit tests: on the real signed-in attendance page, rewriting nothing but this response header flipped `document.featurePolicy.allowsFeature("geolocation")` from false to true, the first-visit permission state from `denied` to `prompt`, and allowed a full GPS capture and check-in POST. The `denied` reading matters — it is why the app truthfully reported a denied permission and why the defect looked like a browser setting problem rather than a header. |
| **Fixed** | 2026-08-30 |
| **Active** | yes |

### REG-361 — Attendance reason codes erased to VALIDATION_FAILED by the exception filter

| | |
|---|---|
| **Bug class** | `contract-erasure` |
| **Module** | `services/api/src/common/errors`, `services/api/src/modules/attendance`, `apps/web` |
| **Bug record** | BUG-2332 |
| **Root cause** | `attendance.service.ts` throws its decision reason code as `{ code, errorCode }`, but no attendance reason code existed in the error catalog. `HttpExceptionFilter.mapLegacyCode` keeps a code only when `isErrorCode` recognises it, so every one fell through to the `statusCode === 422 → VALIDATION_FAILED` default. In the browser, `classifyAttendanceFailure` routes an unrecognised code to `unexpected`, raising the platform technical error dialog — so an ordinary policy refusal showed "ERROR VALIDATION_FAILED", a reference id and a Download log button. |
| **Regression test** | `services/api/src/common/errors/attendance-reason-codes.spec.ts` |
| **Scenario** | Scans every non-spec TypeScript file under `modules/attendance-engine` and `modules/attendance` for emitted `reasonCode` literals, excludes the three ALLOW outcomes by name, and asserts each remaining code is in the error catalog at statusCode 422 and severity warning. A second test pins the twelve codes the web classifier switches on, so a rename on either side of the contract fails here rather than in front of an employee. |
| **Proven to fail without the fix** | Mutation-tested. Renaming the `WORK_MODE_DISALLOWS_REMOTE` catalog key fails two of the four tests; reverted immediately after confirming. |
| **Note** | Source-derived on purpose: a hardcoded list of codes would have passed on the day the bug shipped, since both sides were individually self-consistent. The suite also guards itself — one test asserts the scan finds at least seven codes, so it cannot pass by iterating an empty directory after a file move. That guard earned its place immediately: the first version excluded ALLOW outcomes by an `_ALLOWED` suffix rule, which silently dropped `METHOD_NOT_ALLOWED` — a refusal, and one of the codes this test exists to protect. The exclusion is now by explicit name. |
| **Fixed** | 2026-08-30 |
| **Active** | yes |

### REG-362 — storeUserAgent ignored on the attendance check-in path

| | |
|---|---|
| **Bug class** | `duplicated-decision-drift` |
| **Module** | `apps/web` runtime module adapters |
| **Bug record** | BUG-2333 |
| **Root cause** | Two attendance capture paths make the same privacy decision and one drifted. `module-runtime-command-handler.tsx` gated the user agent on `policy.storeUserAgent`; `standard-module-data.adapter.ts` — the path the attendance module Check In button actually uses — attached `navigator.userAgent` whenever `navigator` existed, ignoring the setting entirely. |
| **Regression test** | `apps/web/lib/runtime/modules/attendance-location-payload.spec.ts` |
| **Scenario** | Source-level, with comments stripped first. Asserts the adapter references `storeUserAgent`, and asserts the shipped defect shape — a `userAgent` guarded only by `typeof navigator === "undefined"` — is absent. Matching the whole ternary rather than the bare identifier keeps it specific, since `navigator.userAgent` is legitimate on the guarded branch. |
| **Proven to fail without the fix** | Mutation-tested. Restoring the exact shipped line fails two of the three tests; reverted immediately after confirming. |
| **Note** | Comment stripping is load-bearing, not hygiene: the fix own explanatory comment names `storeUserAgent` while describing the bug, so without stripping the test would pass against reverted code on the prose alone. The stripper uses `[^\r\n]` rather than `[^\n]` — working trees here are CRLF, and a `\n`-only character class leaves the carriage return behind, which has silently made source-reading assertions vacuous in this repository before. A behavioural test would be better; `buildAttendanceLocationPayload` is module-private and reachable only through a command handler needing a full runtime context, so the harness for one does not exist yet. |
| **Fixed** | 2026-08-30 |
| **Active** | yes |

### REG-363 — Location capture failure reason discarded before the attendance classifier

| | |
|---|---|
| **Bug class** | `reason-code-erased-below-the-classifier` |
| **Module** | `apps/web` runtime module adapters, attendance outcome |
| **Bug record** | BUG-2334 |
| **Root cause** | `buildAttendanceLocationPayload` handled a failed capture with `throw new Error(location.message)`, reducing the discriminated failure union from `location-capture.ts` to a string. `classifyLocationCaptureFailure` switches on `reason` to pick the message and whether a retry can succeed, so all four browser failures — PERMISSION_DENIED, TIMEOUT, POSITION_UNAVAILABLE, UNSUPPORTED — collapsed into one generic runtime failure that routed to the platform technical error dialog. The sibling path in `module-runtime-command-handler.tsx` had always done it correctly; this adapter predates the classifier and was never migrated. |
| **Regression test** | `apps/web/lib/attendance/location-capture-failure-routing.spec.ts` plus one assertion in `apps/web/lib/runtime/modules/attendance-location-payload.spec.ts` |
| **Scenario** | Behavioural, not a source scan: the thrown error is passed through the same three links the runtime uses — `readErrorData` forwarding `data` onto the command result, `readCommandFailureContract` reading `errorCode`/`statusCode`, and `classifyAttendanceFailure` routing on it. Asserts all four reasons produce distinct `reasonCode` values and a non-technical outcome; that `UNSUPPORTED` alone reports `canRetry: false`, since a browser without geolocation will fail identically forever and a Try again button there is a lie; that an unrecognised code still escalates to the technical dialog; and that the pre-fix bare `Error` did not and could not. |
| **Proven to fail without the fix** | Mutation-tested. Restoring `throw new Error(location.message)` in the adapter fails the tie-in assertion; reverted immediately after confirming. The behavioural spec alone would still pass, because it reproduces the helper locally — which is exactly why the tie-in assertion exists and is recorded here rather than left implicit. |
| **Note** | The behavioural spec reproduces two pieces it cannot import: `readErrorData` (module-private in `command-execution.service.ts`) and the adapter helper (module-private). That is a real limitation — if `readErrorData` changed, the spec would keep passing against a stale copy. It is mitigated, not solved, by the source-level tie-in; the durable fix would be exporting the seam. Recorded rather than glossed, because a reproduced dependency is the same class of drift this bug was made of. |
| **Fixed** | 2026-08-30 |
| **Active** | yes |

### REG-364 — Allow approximate IP fallback was a live setting for a capability that does not exist

| | |
|---|---|
| **Bug class** | `unwired-capability-presented-as-configuration` |
| **Module** | `apps/web` settings runtime, `services/api/src/modules/tenant-settings` |
| **Root cause** | `captureIpFallbackLocation` returns a hardcoded failure on every call — no provider, no configuration read, no branch that can succeed — while the settings page rendered "Allow approximate IP fallback" as a live editable checkbox and the runtime policy reported `allowIpFallback: true`. Inert twice over: `captureAttendanceLocation`, the function the check-in path calls, never invokes the fallback at all. An administrator switching it on believed they had mitigated exactly the situation that makes attendance fail. |
| **Bug record** | BUG-2335 |
| **Regression test** | `services/api/src/modules/tenant-settings/attendance-settings-mandate.spec.ts` |
| **Scenario** | `allowIpFallback` joins the `MANDATED` table, asserting both halves the mandate already asserts for the seven location settings: the lock holds (the key cannot be written at any value but `false`) and the refusal is reported (a differing submission fails the request naming the key, rather than being silently swapped so the change-diff drops it as a no-op). |
| **Proven to fail without the fix** | Mutation-tested. Removing `allowIpFallback: false` from `MANDATORY_ATTENDANCE_SETTINGS` fails one test in the suite; reverted immediately after confirming. |
| **Note** | Withdrawn rather than implemented, by owner decision on 2026-08-30. An IP-derived position is far weaker evidence than GPS and attendance location capture is a mandatory integrity control, so wiring a provider would quietly weaken that control — a product decision needing an ExecPlan, not a checkbox nobody wired. **Both halves were necessary.** Disabling the UI control alone leaves a tenant whose stored value is already `true` serving `allowIpFallback: true` in its runtime policy for ever, because the UI is cosmetic and the runtime reads the stored value; the demo tenant was exactly such a tenant. The provider stub was left in place deliberately — it is unreachable through the settings now, and deleting it would erase the only record of what the capability was meant to be. |
| **Fixed** | 2026-08-30 |
| **Active** | yes |

### REG-365 — The id allocator issued PLAN- numbers that ExecPlans already held

| | |
|---|---|
| **Bug class** | `divergent-duplicate-guard` (one rule, two directories, one scanner) |
| **Module** | `scripts` |
| **Bug record** | BUG-2413 |
| **Regression test** | `scripts/id-allocator.test.mjs` |
| **Scenario** | `ID_KINDS.plan` scans both `docs/qa/test-plans` and `docs/plans`, and an ExecPlan's `ID: PLAN-nnn` in frontmatter raises the ceiling even though its filename says `EXECPLAN-nnnn`. A fourth case pins that a kind with a single string `dir` still works. |
| **Proven to fail without the fix** | Mutation-tested. Reverting `dir` to `['docs/qa/test-plans']` and dropping `idsInContentOf` fails two of the four cases; restored immediately after confirming. |
| **Note** | The allocator exists to stop id collisions and was issuing one: asking for a plan id returned `PLAN-027`, which `EXECPLAN-0027-attendance-single-source-of-truth.md` already held. Two record families share the `PLAN-` space and only one was scanned. `PLAN-027` and `PLAN-028` remain as reservation gaps from the investigation — cheaper than a collision. |
| **Fixed** | 2026-08-30 |
| **Active** | yes |

### REG-366 — Tenant readiness and the record header both labelled two different facts "Tenant Owner"

| | |
|---|---|
| **Bug class** | `divergent-duplicate-guard` (two measures, one name) |
| **Module** | `services/api/src/modules/tenant-control-plane`, `apps/admin` |
| **Bug record** | BUG-2384 |
| **Regression test** | `services/api/src/modules/tenant-control-plane/tenant-control-plane.service.spec.ts` — "labels the owner readiness check by capability, not designation" |
| **Scenario** | The readiness check reads `Owner access` — "N accounts can administer this workspace" — counting active non-service-account users holding `GLOBAL_ADMIN`. The record header keeps `Primary Tenant Owner`, reading `Tenant.ownerUserId`. |
| **Proven to fail without the fix** | Mutation-tested. Reverting the label to `Tenant Owner` fails the case; restored immediately after confirming. Originally observed in production on the `dijipeople-demo` tenant, where the header read `Unassigned` beside `1 active Tenant Owner` on the same screen. |
| **Note** | Neither figure was wrong; they measure designation and capability respectively, and `ownerUserId` is null on plenty of healthy tenants. Only the shared label was wrong. |
| **Fixed** | 2026-08-30 |
| **Active** | yes |

### REG-367 — A login budget applied to a machine that refreshes on a timer

| | |
|---|---|
| **Bug class** | `one-budget-for-two-kinds-of-traffic` |
| **Module** | `services/api/src/common/guards`, `auth` |
| **Bug record** | BUG-2458 |
| **Root cause** | `PublicRateLimitGuard` applied one budget — 20 non-GET requests per 10 minutes per (client IP, path) — to every route it guarded, and `POST /auth/refresh` was one of them. That number is a credential-submission allowance, generous for a human typing a password and deliberately mean for anything trying passwords in bulk. Refresh is neither: every open tab issues it on a timer, three client applications issue it, and because the key is per IP everyone behind one office NAT or corporate proxy spends the same bucket. Production returned `429` on refresh 52 times in a single day, and a client that cannot refresh treats the session as dead and signs the user out of a session that was still valid. |
| **Regression test** | `services/api/src/common/guards/public-rate-limit.guard.spec.ts` |
| **Scenario** | Three assertions, and the third is the one that matters. Refresh sustains 200 requests from one address; refresh still refuses the 601st; and all seven credential routes — `auth/login`, `admin/auth/login`, `agent/auth/login`, `forgot-password`, `activate-account`, `public/subscribe`, `public/leads` — are asserted **by name** to still refuse the 21st. Raising one budget is only safe if the other provably did not move with it, and BUG-0013, BUG-0031, BUG-0033 and BUG-0075 are what those seven routes cost to learn. |
| **Proven to fail without the fix** | The refresh assertions fail against the previous single-budget guard, which stopped at 20. |
| **Note** | The limit was never the control on this endpoint — refresh already requires a valid refresh token. Sizing it as though it were the control is what broke it. |
| **Fixed** | 2026-08-30 |
| **Active** | yes |

### REG-368 — A poller that could not tell a dead session from a bad minute

| | |
|---|---|
| **Bug class** | `error-detail-discarded-at-the-boundary` |
| **Module** | `apps/web` notifications |
| **Bug record** | BUG-2459 |
| **Root cause** | `requestJson` threw a bare `Error` carrying only a message, so the HTTP status never reached the caller. `NotificationBell` and `NotificationPopupProvider` each poll every 60 seconds and each caught every failure into display state, because with the status gone there was nothing to branch on. A tab left open after the session ended therefore kept asking twice a minute for ever, and every refusal was written to the production error log as an incident: two fingerprints carried 1,033 occurrences between them, and the pair were the single largest source of rows in the queue. The volume grew with no user action at all. |
| **Regression test** | `apps/web/lib/notification-auth-failure.spec.ts` |
| **Scenario** | A `401` is recognised as the end of the session; `400`, `403`, `404`, `429`, `500`, `502` and `503` are each asserted **not** to be. The negative cases are the point — stopping the poll on a transient `500` would leave a live session silently without notifications until the page was reloaded, trading a noisy bug for a quiet one. Also asserts the new error stays `instanceof Error` with its message intact, since callers still read `.message`. |
| **Proven to fail without the fix** | Every assertion fails if `requestJson` reverts to throwing a bare `Error`, which is precisely the regression that would silently restore the infinite loop. |
| **Note** | Partial coverage, deliberately stated rather than faked. The interval teardown is **not** covered: `apps/web` has no jsdom or testing-library, so the components cannot be mounted, and a source-text assertion would pass after the behaviour was deleted. What is covered is the layer both fixes stand on. |
| **Fixed** | 2026-08-30 |
| **Active** | yes |

### REG-369 — A rendered web page stored as an incident title

| | |
|---|---|
| **Bug class** | `unbounded-client-input-in-an-operator-surface` |
| **Module** | `error-logs`, `apps/web` error reporting |
| **Bug record** | BUG-2460 |
| **Root cause** | The tenant app reports an error by reading the failing response body. When that response is not the JSON error contract — a Next.js 404 page, a CDN error page, a gateway timeout page — the body is HTML, and `persistClientLog` accepted any string as `message` with no length bound and no content check, because the body was treated as already-sanitised telemetry from our own app. Thirteen production incidents carry a complete 14 KB HTML document as their message: doctype, inlined CSS custom properties, script tags. The admin monitoring queue renders that field as the row title, so one such row displaces everything around it, and each costs ~14 KB instead of ~200 bytes in a table written to on every failure. |
| **Regression test** | `services/api/src/modules/error-logs/client-error-message.spec.ts` |
| **Scenario** | A markup body is replaced with a description naming the status, not truncated — 500 bytes of doctype and inline CSS is as useless as 14 KB of it. Covers lowercase doctype, leading whitespace, a bare `<html>` with no doctype, and an XML fault document. The guarding assertion is that a message merely *quoting* a tag ("Expected `<input name=\"email\">` to be present") survives untouched, because the check is anchored at the start of the string rather than searching it. |
| **Proven to fail without the fix** | Fails against the previous `readString(body.message) ?? 'Client error'`, which stored the document verbatim. |
| **Note** | Bounded on the server rather than only in the client reporter: `POST /error-logs/client` accepts whatever any client sends, and the agent-desktop app is a second reporting client that would otherwise have to rediscover the rule. |
| **Fixed** | 2026-08-30 |
| **Active** | yes |

### REG-370 — A route that could be read in the source and never reached

| | |
|---|---|
| **Bug class** | `declaration-order-shadows-a-static-route` |
| **Module** | `employees`, `services/api/src/common/routing` |
| **Bug record** | BUG-2461 |
| **Root cause** | Express matches routes in declaration order and Nest registers them in decorator order, so `@Get('me/direct-reports')`, declared below `@Get(':employeeId/direct-reports')`, was matched by the earlier handler with `employeeId = 'me'`. Its `ParseUUIDPipe` then answered `400 Validation failed (uuid is expected)`, and `getMyDirectReports` was unreachable — no request could arrive at it. `me/context` sat correctly above the `:employeeId` routes, which is what made the fault hard to see: one `me/` route worked and the other did not. Nothing called it yet, so nothing failed; the cost would have fallen on whoever next needed it. |
| **Regression test** | `services/api/src/common/routing/route-shadowing.invariant.spec.ts` |
| **Scenario** | An invariant, not a case. Walks all 109 controllers and fails when a fully static route is declared after a same-verb, same-depth parameterised route that would match it first. Verbs are compared, since a `POST` cannot shadow a `GET`. A second assertion checks the scan found more than 100 controllers, so the suite cannot pass because the traversal broke. |
| **Proven to fail without the fix** | Mutation-tested. Moving the route back below its parameterised sibling failed the invariant with the exact route and both line numbers; reverted immediately after confirming. The scan found no other instance in the codebase. |
| **Note** | The scanner blanks comments before parsing while preserving offsets, so reported line numbers stay true. Without that it read the fix comment — which quotes the parameterised decorator to explain the fault — as a real declaration and reported the very bug it documents. A codebase whose house style is substantial explanatory comments will hit that constantly. |
| **Fixed** | 2026-08-30 |
| **Active** | yes |

### REG-371 — A classifier that was never allowed to look backwards

| | |
|---|---|
| **Bug class** | `expected-outcome-recorded-as-failure` |
| **Module** | `error-logs`, `platform-monitoring` |
| **Bug record** | BUG-2465 |
| **Root cause** | REG-282 established that a routine `401` and a `404` for a route that does not exist are answers the protocol is for, and `isExpectedProtocolOutcome` has filed them as `NOT_AN_INCIDENT` since 2026-08-28. It worked — every row first seen after that date was classified correctly — but it had three gaps. `SESSION_REVOKED` was absent from the recognised session codes, though it is what a deliberate sign-out produces and therefore more routine than the `SESSION_EXPIRED` that was recognised: 41 rows, ~1,510 occurrences. `404 TENANT_NOT_FOUND` from the public host-resolution endpoint was treated as a failure, though answering "no, that host is not a tenant" is that endpoint's entire purpose: 39 rows, 124 occurrences. And the rule was never applied backwards, so 1,843 pre-existing rows kept `supportStatus: NEW` for ever — a repeat increments `occurrenceCount` on the existing row rather than creating a correctly-classified one, so they could never age out. 1,870 of 1,897 production incidents were queued for triage and roughly 1,850 of them needed nobody. |
| **Regression test** | `services/api/src/modules/error-logs/expected-protocol-outcome.spec.ts` |
| **Scenario** | `SESSION_REVOKED` joins the recognised session codes, and host-resolution `404`s are routine at three path spellings. The negative assertions carry the widening: `TENANT_NOT_FOUND` from any *other* path stays `NEW` (on an authenticated route it means a tenant that should exist and does not — as serious as anything in the queue), a `500` on the resolution path stays `NEW`, and a path that merely starts with the resolution prefix stays `NEW`. `400`, `403`, `409`, `422`, `429` and `5xx` all still queue. |
| **Proven to fail without the fix** | Mutation-tested. Removing `SESSION_REVOKED` and disabling the host-resolution branch failed four assertions; reverted immediately after confirming. |
| **Note** | The backfill (`scripts/backfill-incident-classification.mjs`) goes through `PATCH /platform/logs/events/:traceId` rather than the database — that path already requires `monitoring:manage` and already records who changed what, and slower-and-audited is the right trade for a bulk change to production data. Dry-run by default, only ever `NEW` to `NOT_AN_INCIDENT`, never touches a row an operator has moved on, and writes a manifest `--revert` consumes. It imports the classifier rather than reimplementing it: a backfill that disagreed with the live rule would be worse than no backfill. Dry run on 2026-08-30 measured 1,680 rows leaving the queue and 190 remaining. |
| **Fixed** | 2026-08-30 |
| **Active** | yes |

### REG-372 — A working day that could be started and never finished

| | |
|---|---|
| **Bug class** | `precondition-revalidated-after-commit` |
| **Module** | `attendance` |
| **Bug record** | BUG-2494 |
| **Root cause** | `checkOut` re-ran `validateModeAndLocation` against the *stored* entry — its `attendanceMode` and `officeLocationId`. Those are check-in preconditions, decided from the position at check-in and committed then, and check-out accepts neither: its DTO carries no mode and no office location. So the re-validation could only ever fail on data this service had already accepted, and when it failed the employee had nothing to correct. Production held entry `85303ef3-4285-45d4-a751-370a00a78828` open from `12:43:50Z`, returning `400 "Office location is required for office attendance."` on every attempt, with `attendanceMode: OFFICE` and `officeLocationId: null`. The read path meanwhile resolved `entry.officeLocation ?? entry.employee.location` and displayed "Head Office" for the same row — the serialiser considered it located while the validator called it invalid. |
| **Regression test** | `services/api/src/modules/attendance/attendance.service.spec.ts` — "closes an OFFICE entry whose work site is no longer on the record" |
| **Scenario** | An entry with `attendanceMode: OFFICE` and `officeLocationId: null` checks out successfully, with the device location still supplied and still required. The counterpart assertions already in the suite — "requires a tenant work site for Office check-in" and "requires an Office work site even when the legacy policy toggle is false" — are what make the fix safe: the precondition is not abandoned, it is enforced where the employee can act on it. |
| **Proven to fail without the fix** | Mutation-tested. Restoring the `validateModeAndLocation` call fails the new case with the exact production message, `BadRequestException: Office location is required for office attendance.`; reverted immediately after confirming. |
| **Note** | The stuck combination is not an anomaly to clean up. `officeLocation` is `onDelete: SetNull`, so retiring a work site nulls the column on **every** entry that referenced it and traps everyone currently checked in there at once; disabling a mode in policy after check-in traps every open entry in that mode the same way, with a different message. Deliberately not fixed by defaulting the work site from `employee.location` at check-out: that would hide the trap while attributing attendance to an office no geofence confirmed, which is the integrity control check-in exists to enforce. The general rule this encodes: **a record the system accepted must always be closable.** |
| **Fixed** | 2026-08-30 |
| **Active** | yes |

### REG-373 — A tile that counted the incidents nobody was investigating

| | |
|---|---|
| **Bug class** | `derived-count-outlives-its-assumption` |
| **Module** | `platform-monitoring`, `apps/admin` |
| **Bug record** | BUG-2495 |
| **Root cause** | The monitoring overview derived "Under investigation" as `total - open - resolved`. That subtraction is only correct while an incident can be in exactly three states. BUG-1754 added `NOT_AN_INCIDENT` as a fourth, and because the `open` metric was correctly taught to exclude it, every set-aside row had to reappear somewhere — this tile is where the arithmetic put it, labelled "Assigned and in progress", linking to `?status=INVESTIGATING` which returned none of them. Production read 27 there and all 27 were `NOT_AN_INCIDENT`; there were zero rows in any investigating state. The BUG-2465 backfill would have made it read 1,707. |
| **Regression test** | `services/api/src/modules/platform-monitoring/investigating-count.spec.ts` |
| **Scenario** | `INVESTIGATING_SUPPORT_STATUSES` holds exactly `INVESTIGATING` and `FIX_IN_PROGRESS`, and is asserted **not** to contain `NOT_AN_INCIDENT`, `NEW`, `RESOLVED` or `WAITING_ON_CUSTOMER` — four statuses that each mean "nobody is working on this", for four different reasons. `incidentViewWhere("investigating")` is asserted to equal `investigatingIncidentWhere()`, so the count and the list it opens cannot drift. The neighbouring views are asserted unchanged. |
| **Proven to fail without the fix** | The negative assertions fail against any predicate that readmits a non-working status, which is the shape of the original defect. The shared-definition assertion fails if the metric and the view are ever spelled separately again. |
| **Note** | Second time this screen has had this fault: REG-281 was a tile counting 11 and linking to 0, where "critical" had been spelled three different ways. The lesson is the same and now applies to two metrics — **inferring a count by subtracting the states you know about is only ever correct until someone adds a state.** The frontend now reads the API's count and falls back to 0 rather than to the subtraction, so a stale API cannot resurrect the bug. |
| **Fixed** | 2026-08-30 |
| **Active** | yes |

### REG-374 — The middle of a three-part fix

| | |
|---|---|
| **Bug class** | `fix-wired-at-both-ends-only` |
| **Module** | `billing`, `super-admin`, `apps/landing` |
| **Bug record** | BUG-2530 |
| **Root cause** | BUG-1516 stopped one signup creating two customers by having the subscribe wizard send the draft order it opened, and having resolveCustomer continue that draft customer. Both ends were built and tested. The service between them — createPublicSubscriptionCheckout — re-declares the request shape as an inline object type, omitted `onboardingId` from it, and passed nothing to openOrder. TypeScript does not apply excess-property checking through a spread, so the controller's `{ ...dto, ipAddress }` compiled clean while dropping the field; and the existing guard calls resolveCustomer directly with an `onboardingId` it supplies itself, so it proved the consumer worked while observing nothing about whether a caller supplies it. The fix shipped to production, passed a regression sweep, was marked VERIFIED, and never once ran. |
| **Regression test** | `services/api/src/modules/billing/services/checkout-draft-id-reaches-the-order.spec.ts` |
| **Scenario** | The service is driven with a doubled subscription-order service through the real method. A submission carrying a draft id is asserted to reach openOrder with that id intact; a submission with no draft is asserted to pass an explicit null, so the no-draft and sales-assisted paths keep their old behaviour. A third assertion pins the field name to `PublicSubscribeDto`, which is what stops the test from guarding a name no caller sends. A fourth asserts the order is opened *before* the e-mail-verification gate — without it, moving the gate earlier would make openOrder stop being called at all and the first assertion would pass vacuously. |
| **Proven to fail without the fix** | Mutation-tested twice. Deleting the forwarding line turns two of the five assertions red; deleting the field from the service signature turns the structural one red; restoring each turns them green. Recorded explicitly because the guard this defect walked past was green for its entire life — and because the first attempt at this mutation silently no-opped on CRLF line endings and reported a false pass, which is the same failure in miniature. |
| **Proven in production** | QA-COMMERCIAL-001, 2026-08-30 on `54f79ac`. One wizard run through the draft and submit steps produced **one** customer row where it had always produced two, both orders resolved to it, and the row carried the buyer real address rather than the placeholder. Placeholder rows 8 before and 8 after; total 18 to 19. |
| **Note** | The lesson is about where to put a guard, not about checkout. **A test at either end of a three-part path passes while the middle is missing.** The seam that can break is the one where a value changes hands, and here it changed hands through a spread — the single construct TypeScript declines to check. A companion assertion now compares every `PublicSubscribeDto` field against the service signature, so a future field cannot be dropped the same way. |
| **Fixed** | 2026-08-30 |
| **Active** | yes |

### REG-375 — A sign-out that cleared the browser and left the session open

| | |
|---|---|
| **Bug class** | `fallback-left-carrying-the-primary-case` |
| **Module** | `services/api/src/modules/auth` |
| **Bug record** | BUG-2506 |
| **Root cause** | `AuthService.logout` revoked exactly by session id only under `if (!refreshToken && sessionId)` — the BUG-0627 case, where the refresh cookie has already expired. The ordinary sign-out, with every cookie present, fell through instead to a bcrypt scan of the twenty most recently created live refresh tokens for the client, filtered on `{ revokedAt: null, appClientId }` with no tenant, user or session scoping. On any deployment that has issued more than twenty refresh tokens since the session began, the signer-out's own token is not in the list, nothing is revoked, and the token stays valid for its full lifetime — up to thirty days with remember-me. |
| **Regression test** | `services/api/src/modules/auth/auth-session-lifecycle.spec.ts` |
| **Scenario** | Sign out with **both** the refresh and session cookies present, and assert `refreshToken.updateMany` was called with `{ sessionId, appClientId: 'web', revokedAt: null }`. Four supporting cases: the session-cookie-only path still revokes (BUG-0627 preserved); an admin sign-out hits `PlatformRefreshToken` and never `RefreshToken`; a sign-out with no session cookie clears the browser and claims nothing; and `revokedAt: null` stays in the filter so a second sign-out cannot move the first one's timestamp. |
| **Proven to fail without the fix** | The first case fails against the old guard, which never reached `revokeSessionTokens` when a refresh cookie was present. |
| **Note** | Third recurrence of this class after REG-035 (agent desktop) and BUG-0627 (admin sign-out), and the first where the mechanism was a **bound that reads as an optimisation**: `take: 20` looks like a sensible cap on a hash scan and is in fact a correctness limit, so the control fails more reliably the busier the system gets — weakest exactly when it matters most. Prefer revoking by an exact indexed key over searching for the row you already know how to name. |
| **Fixed** | 2026-08-30 |
| **Active** | yes |

### REG-376 — An approval screen that showed everything except what changed

| | |
|---|---|
| **Bug class** | `hand-written-type-narrower-than-its-payload` |
| **Module** | `apps/web` |
| **Bug record** | BUG-2507 |
| **Root cause** | The web app's `AttendanceCorrectionRequest` declared neither `requestedWorkMode`, `requestedWorkSiteId`, `requestedOvertimeMinutes` nor `fallbackReason`, although `mapCorrectionRequest` returns a spread of the whole row and had been sending all four the entire time. The detail page then rendered two cards, "Original Values" and "Requested Values", listing check-in and check-out unconditionally — so a mode-only or overtime-only correction reached the manager as two identical cards, and an unchanged field was indistinguishable from a changed one. |
| **Regression test** | `apps/web/app/components/attendance-corrections/correction-form-fields.spec.ts` |
| **Scenario** | `correctionChanges` returns only fields that moved: a request whose check-in is unchanged and whose check-out moved yields exactly `["checkOut"]`; a mode change against the linked entry yields `["workMode"]` with the entry's mode as `from`; a request whose requested mode equals the entry's yields `[]`; two spellings of one instant yield `[]`; overtime yields a change with a null `from`, because the record holds no previous value to strike through; and a request with no linked attendance entry still renders both times with a null `from`. |
| **Proven to fail without the fix** | `correctionChanges` did not exist, and the four fields were not on the type, so every mode, site, overtime and fallback assertion fails to compile against the previous state. |
| **Note** | Nothing compares a hand-written frontend type against the payload the API actually returns, so a field can be added to the model, written by the create path and returned by the read path while staying invisible in the product — with no error anywhere to notice. The unconditional two-card layout is what hid the consequence: **a card that renders every field whether or not it has anything to say looks identical when it has nothing to say.** |
| **Fixed** | 2026-08-30 |
| **Active** | yes |

### REG-377 — The endpoint that says whether you are signed in did not know you had signed out

| | |
|---|---|
| **Bug class** | [`stale-read-model-of-a-write-rule`](../known-bug-patterns/stale-read-model-of-a-write-rule.md) — the `@Public()` variant |
| **Module** | `services/api/src/modules/auth` |
| **Bug record** | BUG-2547 |
| **Root cause** | `GET /auth/me` is `@Public()` so that a signed-out visitor gets an answer rather than a 401. Being outside `JwtAuthGuard` meant `getProfileFromRequest` had to reimplement the guard's checks, and it reimplemented only some: signature, audience and expiry, but never session liveness. Measured on production at `fba846d1` — after sign-out, `/employees` returned `401 SESSION_REVOKED` while `/auth/me` returned `200` with the caller's identity, roles and permission keys, with 7.98 hours left on an eight-hour access token. Controls confirm the route does verify tokens: no cookie and a tampered signature both return 401. |
| **Regression test** | `services/api/src/modules/auth/auth-session-lifecycle.spec.ts` |
| **Scenario** | `getProfileFromRequest` is called with a valid access cookie whose session row is gone, and must reject with 401 and clear the cookies rather than return a profile. Five supporting cases on `isSessionStillLive`: the filter matches the guard's on session, subject, tenant, client and `revokedAt: null`; a missing row reports closed; a platform subject reads `PlatformRefreshToken` and never the tenant table; `agent-desktop` is left to its own device-session assertion; and a token with no `sessionId` is still accepted so older tokens are not signed out. |
| **Proven to fail without the fix** | Mutation-tested. With the liveness check disabled, the `/auth/me` case fails and the other fourteen pass — which is exactly why the end-to-end case exists alongside the helper's own. |
| **Note** | Second finding in one session where one security decision lived in two places and the two disagreed; BUG-2506 was the first. `@Public()` is an exemption from the guard, not from the guard's reasoning, and every route that takes it inherits the job of asking the same questions. The instructive detail is that this was **only findable by signing out and asking** — the code reads correctly right up until you compare it with the guard. |
| **Fixed** | 2026-08-30 |
| **Active** | yes |

### REG-378 — Buttons offered for an action the server had always refused

| | |
|---|---|
| **Bug class** | [`stale-read-model-of-a-write-rule`](../known-bug-patterns/stale-read-model-of-a-write-rule.md) |
| **Module** | `services/api/src/modules/attendance`, `apps/web` |
| **Bug record** | BUG-2560 |
| **Root cause** | `assertCanActionCorrection` opens with the separation-of-duties check BUG-0002 was raised to add: neither the submitter nor the subject may action a correction. `canCurrentUserActionCorrection` — which decides `canApprove`, `canReject` and `canEdit`, and which the detail page draws its buttons from — was a copy of the same authorization logic *minus* that first rule. Measured on production at `fba846d1` as both requester and subject of `ACR-000001`: `canEdit true · canApprove true · canReject true`, then `403 ACCESS_DENIED — "You cannot approve or reject your own attendance correction request."` |
| **Regression test** | `services/api/src/modules/attendance/attendance.correction-authorization.spec.ts` |
| **Scenario** | For the submitter, and for the subject of a proxy submission, assert in one test both that the read model reports `false` and that `approveCorrectionRequest` throws `ForbiddenException` — the two answers pinned together. Then two negative controls: a manager who is not a party is still offered the action, and so is the assigned approver holding no role bundle, so the fix cannot degenerate into "nobody may approve anything". |
| **Proven to fail without the fix** | Mutation-tested. Removing the party check from the read model fails the two paired cases and passes the other twelve. |
| **Note** | Third finding in one session of a single shape — one decision implemented twice, the copies disagreeing — after REG-375 (sign-out revoking two ways) and REG-377 (`/auth/me` re-deciding what the guard decides). The general lesson is narrower than "don't duplicate": it is that **when a rule is added to a write path, every read model that describes that write path is now stale**, and nothing in the type system or the tests will say so. Pinning both answers in the same test is the cheapest thing that would have caught all three. |
| **Fixed** | 2026-08-30 |
| **Active** | yes |

### REG-379 — A correction type the form offered and the server always refused

| | |
|---|---|
| **Bug class** | `contract-asserted-from-one-side` |
| **Module** | `apps/web`, `services/api/src/modules/attendance` |
| **Bug record** | BUG-2505 |
| **Root cause** | `fieldsFor("TIME_ADJUSTMENT")` returned mode, site, date and reason but neither timestamp, while `createCorrectionRequest` throws unless the type is `OVERTIME_APPROVAL` or one of the two timestamps is present. Every submission of "My work location or mode is wrong" therefore 400'd with `"A requested check-in or check-out timestamp is required."` — naming a field the employee had never been shown. `validateDraft` could not catch it either, because it derives `needsTime` from `showsField`, and the type showed no time fields, so the draft passed locally and failed remotely every single time. |
| **Regression test** | `apps/web/app/components/attendance-corrections/correction-form-fields.spec.ts` |
| **Scenario** | Iterate `CORRECTION_TYPE_OPTIONS`; for every type except `OVERTIME_APPROVAL`, assert that `showsField(type, "requestedCheckInAtUtc") \|\| showsField(type, "requestedCheckOutAtUtc")` is true. Plus: `validateDraft` on a `TIME_ADJUSTMENT` draft with no time reports `requestedCheckInAtUtc`, and the same draft with a time reports nothing. |
| **Proven to fail without the fix** | The loop fails on `TIME_ADJUSTMENT` against the previous field map, and the validation case fails because the old `validateDraft` returned `[]` for a timeless mode correction. Two pre-existing tests asserted the broken shape and had to be inverted; both are now commented with why they were wrong. |
| **Note** | The instructive part is that this was **tested and green while completely broken**. The test asked whether the form behaved as its author intended, never whether the request the form produces is one the server accepts. A form's field map and its endpoint's validation are two statements of one contract; when only one side is asserted, the assertion is worth nothing. The loop over every type is what makes a ninth type unable to reintroduce this. |
| **Fixed** | 2026-08-30 |
| **Active** | yes |

### REG-380 — Reporting endpoints returned tenant-wide aggregates to a scoped reader

| | |
|---|---|
| **Bug class** | `authorization-missing` |
| **Module** | `services/api/src/modules/reporting`, `services/api/src/modules/reports` |
| **Bug record** | BUG-2624 |
| **Root cause** | Every query in the old `ReportsService` filtered on `tenantId` alone and never called `buildScopedAccessWhere`. A manager whose `employees` privilege was `BUSINESS_UNIT` — or even `SELF` — received the whole tenant's headcount, attendance and leave aggregates, because row scope was simply never consulted on this surface. The permission check passed (they legitimately hold `reports.read`), so nothing looked wrong: holding a permission was treated as holding it over every row. The replacement resolves scope through each data source's own `rbacEntityKey`, so the data's owning entity decides the rows and `reports.read` only opens the workspace. |
| **Regression test** | `services/api/src/modules/reporting/engine/scope.resolver.spec.ts`, `services/api/test/reporting-tenant-isolation.e2e-spec.ts` |
| **Scenario** | Resolve a scope for each `SecurityAccessLevel` against a reporting data source: `BUSINESS_UNIT`, `ORGANIZATION`, `PARENT_CHILD_BUSINESS_UNIT(S)` and `SELF` each narrow the `where`; `NONE` yields the poison-pill id and a count of 0. Assert no level ever produces `{}`. Against a real database, tenant A's engine query counts only tenant A's employees and every returned row carries A's `tenantId`. |
| **Proven to fail without the fix** | With the sanitiser reverted, the business-unit case returns a `where` carrying no business-unit term and the count matches the tenant-wide total. |
| **Note** | The instructive half is the *second* defect found in the fix itself: the sanitiser originally **dropped** a predicate it could not verify. Dropping a term from an `AND` does not fail closed — it widens, leaving the tenant-wide remainder. Unknown predicates are now **replaced** with the poison pill, which narrows inside an `OR` and fails closed inside an `AND`. A sanitiser that removes rather than replaces is the general shape to watch for. |
| **Fixed** | 2026-08-31, branch `agent/reports-analytics-platform` |
| **Active** | yes |

### REG-381 — Scope sanitiser poisoned every source that relied on a column default

| | |
|---|---|
| **Bug class** | `authorization-missing` |
| **Module** | `services/api/src/modules/reporting/engine` |
| **Bug record** | BUG-2624 |
| **Root cause** | The sanitiser built its `knownColumns` set from the raw scope options a data source declared, while `buildScopedAccessWhere` applies **defaults** for any field a source leaves unnamed (`tenantId`, `businessUnitId`, `organizationId`, `ownerUserId`, `userId`, `createdById`). A source that never mentioned `businessUnitIdField` therefore emitted a `businessUnitId` predicate the sanitiser did not recognise, replaced with the poison pill — so every business-unit, organization and team-scoped reader saw **zero rows** on every surface. Only tenant-level readers worked, which is exactly who the first e2e tests used. `knownColumns` now mirrors the same defaults, and `ownerTeamId` deliberately keeps **no** default because `Employee` has no such column (BUG-2623). |
| **Regression test** | `services/api/src/modules/reporting/engine/scope.resolver.spec.ts` |
| **Scenario** | Resolve a business-unit-scoped user against a data source that declares no `businessUnitIdField`; the business-unit term must survive into the `where` rather than being replaced by the poison pill. Separately, the `ownerTeamId` term `Employee` has no column for is dropped inside its `OR` while the three real ownership terms survive. |
| **Proven to fail without the fix** | The "keeps the business-unit term for a source that does not name the column" case returns the poison pill and a count of 0. |
| **Note** | This was found from a live API returning headcount `0`, not from a test — the DB-backed isolation suite missed it entirely because every fixture user was tenant-level, the one scope where the bug is invisible. A security test that only exercises the widest role proves the least. It is also a fail-closed bug that a fail-closed design produced: erring shut is right, but a sanitiser whose vocabulary disagrees with the generator's defaults turns "deny what I cannot verify" into "deny everything", and silently. |
| **Fixed** | 2026-08-31, branch `agent/reports-analytics-platform` |
| **Active** | yes |

### REG-382 — Reports headcount counted soft-deleted employees

| | |
|---|---|
| **Bug class** | `doc-code-drift` |
| **Module** | `services/api/src/modules/reporting/semantic`, `services/api/src/modules/reports` |
| **Bug record** | BUG-2625 |
| **Root cause** | `Employee` is one of the few models in this schema carrying `isDeleted`, and the legacy reports aggregates omitted it from their `where`. The Employees screen filters it; the reports surface did not. The two therefore disagreed by exactly the number of employees the tenant had ever soft-deleted, and the gap grew silently over time — the reports number was always the larger, always plausible, and never right. The reporting semantic layer now pins `isDeleted: false, deletedAt: null` in the `workforce` data source's `baseWhere`, so every metric, breakdown, standard report and export built on that source inherits the exclusion rather than each restating it. |
| **Regression test** | `services/api/src/modules/reporting/semantic/workforce-soft-delete.spec.ts`, `services/api/test/reporting-tenant-isolation.e2e-spec.ts` |
| **Scenario** | Soft-delete an employee, then read headcount through the engine: the count drops by one and matches `GET /employees`. Assert the `workforce` source's `baseWhere` carries both `isDeleted: false` and `deletedAt: null` so a newly added metric cannot opt out by omission. |
| **Proven to fail without the fix** | With `baseWhere` emptied, headcount returns the soft-deleted employee and disagrees with the Employees list by one. |
| **Note** | Soft delete is **not universal in this schema** — only a handful of models carry `isDeleted` — which is precisely why it gets forgotten. The durable fix is placing the predicate in the shared data source rather than in each metric, so the default is correct and opting out has to be deliberate and visible. |
| **Fixed** | 2026-08-31, branch `agent/reports-analytics-platform` |
| **Active** | yes |

### REG-383 — Reporting pages scrolled the whole document sideways

| | |
|---|---|
| **Bug class** | `responsive-overflow` |
| **Module** | `apps/web/app/(authenticated)/reports` |
| **Bug record** | BUG-2648 |
| **Root cause** | A grid item's `min-width` defaults to `auto`, which refuses to shrink it below its content's min-content width. At the `xl` breakpoint the workspace header becomes a row, placing a `max-w-3xl` paragraph beside a five-link navigation; their combined min-content width exceeds the available track, so the section grew to 1326px inside a 1104px parent and pushed the document 206px past a 1440px viewport. Invisible at 1920 because there is room, and absent below `xl` because the header stacks. |
| **Regression test** | `apps/web/app/(authenticated)/reports/_lib/formatting-and-layout-invariants.spec.ts` |
| **Scenario** | For each of the eight reporting page wrappers, the page-level `grid gap-*` container carries `[&>*]:min-w-0`. |
| **Proven to fail without the fix** | Removing `[&>*]:min-w-0` from `reports-layout-shell.tsx` fails the wrapper case for that file. |
| **Note** | Two things are worth carrying forward. First, the fix was verified **before** shipping by applying the same constraint to the live production DOM and re-measuring — `scrollWidth` 1646 to 1440 — which is cheaper and more conclusive than deploying and looking. That measurement also disproved a first, wrong diagnosis: constraining only the header left `scrollWidth` unchanged, because a second page-level wrapper had the same defect. Second, Tailwind v4 emits `min-width:calc(var(--spacing) * 0)`, not `min-width:0`; grepping built CSS for the literal suggests the utility was never generated when it was. |
| **Fixed** | 2026-08-31, branch `agent/reports-analytics-platform-fixes` |
| **Active** | yes |

### REG-384 — Reporting formatters fell back to a server-unsafe module default

| | |
|---|---|
| **Bug class** | `ssr-hydration-mismatch` |
| **Module** | `apps/web/app/(authenticated)/reports`, `apps/web/app/components/charts` |
| **Bug record** | BUG-2647 |
| **Root cause** | `formatRecordCell`, `formatReportValue`, `formatChartValue` and `describeDelta` all accept an optional formatting `context`, and the record table, the metric tile and all seven chart components called them without one. With no context they fall back to a module-level default that is installed by an effect in `SystemPreferencesProvider` — and effects do not run during server rendering. The server therefore formatted with the built-in fallback (`Mar 10, 2025`) while the client formatted with the tenant's settings (`03/10/2025`), and React discarded the server-rendered tree with error #418. |
| **Regression test** | `apps/web/app/(authenticated)/reports/_lib/formatting-and-layout-invariants.spec.ts` |
| **Scenario** | Scan every reporting component and chart component; every call to a context-taking formatter that passes an options object must include a `context` key. A guard case asserts the scan finds more than ten call sites, so a scan that matches nothing cannot pass for the wrong reason. |
| **Proven to fail without the fix** | Removing `context: formattingContext` from `report-records-table.tsx` fails the `formatRecordCell` case. |
| **Note** | The tempting fix is to make the module default available on the server. **Do not.** A module-level mutable default is shared between concurrent requests in one Node process, so on a multi-tenant server it can render one tenant's response with another tenant's formatting. Explicit threading is the architecture; the module default is a client-only convenience. Also instructive: this is the same defect class already fixed for eight components earlier in the same task, and it survived because that sweep fixed the components that formatted a date *directly* and never followed the value into the shared cell and chart formatters. Writing the test is what found the remaining five call sites — it failed on first run and named every one. |
| **Fixed** | 2026-08-31, branch `agent/reports-analytics-platform-fixes` |
| **Active** | yes |

### REG-385 — The caveat panel listed the same note twice in two wordings

| | |
|---|---|
| **Bug class** | `duplicate-source-of-truth` |
| **Module** | `services/api/src/modules/reporting` |
| **Bug record** | BUG-2657 |
| **Root cause** | `AnalyticsService.collectCaveats` unions a source's caveats with those of every metric on the surface and deduplicates with a `Set`, which deduplicates by exact string. Both placements are deliberate — the metric's copy puts the note beside the tile, the source's copy puts it in the page panel — but each was written by hand in its own file and the two drifted into near-synonyms: "not measured" against "rather than measured", "are the ones whose" against "are those whose". Two correct sentences are not one string, so both survived the fold and the reader saw the note twice. Fourteen colliding pairs across attendance, leave, recruitment and desktop; Desktop Activity showed five notes doubled. The deduplication was never broken — the inputs were. |
| **Regression test** | `services/api/src/modules/reporting/semantic/caveat-uniqueness.spec.ts` |
| **Scenario** | Collect every caveat on every data source and every metric. No two that differ as strings may share 60% or more of their vocabulary. Identical strings are skipped, because a source and its metric carrying the same string is the intended arrangement and the `Set` folds those into one. |
| **Proven to fail without the fix** | On the tree as deployed, the test reports fourteen colliding pairs and names both sides of each. |
| **Note** | The first version of this test compared a normalised 60-character prefix and **passed on the broken tree** — the pair that shipped diverges at the fourth word, so any prefix long enough to avoid false positives is already past the divergence. It was only caught because the fix was deliberately reverted to check the test failed, which it did not. Word-set overlap is what matches the real shape: one sentence said twice with small edits. A near-duplicate test that compares prefixes is worth nothing; measure the whole string. |
| **Fixed** | 2026-08-31, branch `agent/reports-analytics-platform-fixes` |
| **Active** | yes |

### REG-386 — No scheduled report was ever delivered

| | |
|---|---|
| **Bug class** | `contract-asserted-from-one-side` |
| **Module** | `services/api/src/modules/reporting/schedule` |
| **Bug record** | BUG-2683 |
| **Root cause** | The `REPORT_SCHEDULE_DELIVERY` system template declares `tenantName` in `availableVariables` and uses it in its subject line; `ReportSchedulerWorker.deliver()` passed every other declared variable and not that one. `EmailTemplateRendererService` treats a declared-but-absent variable as a **hard failure** rather than rendering a blank, so the omission did not degrade the email, it stopped it — for every recipient, every schedule, every tenant, from the moment the feature shipped. A second latent half: `organizationSettings()` returns `companyDisplayName \|\| undefined`, so a tenant that never set a display name would still have failed once the variable was passed. |
| **Regression test** | `services/api/src/modules/reporting/schedule/report-scheduler.worker.spec.ts` |
| **Scenario** | Drain one due schedule and capture the dispatch. Read `availableVariables` off the catalog seed for `REPORT_SCHEDULE_DELIVERY` and assert every key is present and non-null in what the worker actually sent. A guard case asserts the seed exists and declares more than three variables, so the check cannot pass over an empty list. Two further cases: a tenant with a blank display name still delivers using the tenant's own name, and a tenant row that cannot be read still delivers under the product name. |
| **Proven to fail without the fix** | Removing `tenantName` from the dispatch fails three of the four cases. |
| **Note** | Both halves were individually correct and individually tested — the template renders given its variables, and the worker was tested against a mocked orchestrator that accepted whatever it was handed. The contract between them was asserted nowhere, which is why a feature that produced files correctly could not send one. **Assert the contract, not a hand-written list**: this test reads the template's own declaration, so a variable added later fails it until it is passed. Found by scheduling a real report in production and watching it fail — the QA run had listed "no scheduled email has reached a real inbox" as a known risk, and the risk was real. |
| **Fixed** | 2026-08-31, branch `agent/session-redirect-loop` |
| **Active** | yes |

### REG-387 — A predicate on a column that only one model in 312 has

| | |
|---|---|
| **Bug class** | `authorization-missing` |
| **Module** | `services/api/src/common/security/rbac-query-scope.ts` |
| **Bug record** | BUG-2623 |
| **Root cause** | `buildOwnedRecordWhere` defaulted `ownerTeamIdField` to `'ownerTeamId'`. Exactly one model in this schema has that column — `CustomDataRecord`, 1 of 312 — and it was already the one caller naming the field explicitly. Every other caller therefore emitted a predicate on a column that does not exist, and Prisma rejects the entire query rather than ignoring an unknown key. Because `buildOwnedRecordWhere` runs at SELF and USER as well as TEAM, it fired for anyone at those levels belonging to at least one team. An audit of every caller found it live in data-management exports of `Employee`, `LeaveRequest` and `AttendanceEntry`, and in generic reads of the `employees` entity. |
| **Regression test** | `services/api/src/common/security/rbac-query-scope.spec.ts` |
| **Scenario** | With a user holding team memberships, assert `buildOwnedRecordWhere` emits no `ownerTeamId` term unless a caller names the column, and that the three real ownership terms survive. Then, across SELF, USER and TEAM, assert `buildScopedAccessWhere` for the `employees` entity — with exactly the options the data registry and the export service pass — contains no `ownerTeamId` anywhere in the nested `where`, while still carrying a tenant predicate. |
| **Proven to fail without the fix** | Restoring the `?? 'ownerTeamId'` default fails four of the seven cases. |
| **Note** | The fix is the direction of the default, not the logic: making the field opt-in means forgetting it yields a **narrower** result set rather than a thrown query, and a model that genuinely has an owning team says so. Reporting had already been forced to carry a sanitiser exception for this one field; fixing the source let that exception go, and the substitution behaviour it was incidentally covering is now tested directly rather than left to rot with no live trigger. Worth remembering when reading a shared helper's defaults: a default is a claim about every model, and this one was true of 0.3% of them. |
| **Fixed** | 2026-08-31, branch `agent/session-redirect-loop` |
| **Active** | yes |

### REG-388 — An expired session became a browser error page

| | |
|---|---|
| **Bug class** | `presence-mistaken-for-validity` |
| **Module** | `apps/web/proxy.ts` |
| **Bug record** | BUG-2662 |
| **Root cause** | The middleware computed `hasSessionCookie` as the mere presence of an access or refresh cookie, then used it to send any visitor arriving at `/login` on to `/`. It cannot see that the API has revoked the session, and it does not always try — `shouldRefreshAccessToken` only refreshes near expiry, and an access token stays structurally valid for hours after the server-side session row is gone. So the request is waved through, the page's own fetch 401s and redirects to `/login?next=…`, this rule sees the same stale cookies and sends it back to `/`, and that 401s too. The browser gives up with `ERR_TOO_MANY_REDIRECTS`. |
| **Regression test** | `apps/web/login-bounce.spec.ts` |
| **Scenario** | `shouldSendSignedInVisitorToWorkspace` returns true only for a visitor with cookies and no `next` or `reason` parameter. Walk the exact hop sequence that produced the loop — `next=/reports`, `next=/`, `next=/reports?tab=1` — and assert every arrival renders the form. A visitor with no cookies is never bounced; a genuinely signed-in visitor who typed `/login` still is. |
| **Proven to fail without the fix** | Reducing the predicate to `return hasSessionCookie` fails four of the six cases. |
| **Note** | Two things generalise. First, a `next` or `reason` parameter is *evidence*: it means an earlier hop already decided the session failed, and trusting it over a cookie is what breaks the cycle. Second, the fix deliberately does **not** clear the cookies at that point — it is a plain GET, and signing someone out because one request returned 401 would be a worse failure than the one being fixed; clearing them belongs to the logout path that knows the refresh itself failed. The rule was extracted into a named function purely so it could be tested, because `apps/web` runs jest with no jsdom and the middleware cannot be booted there. |
| **Fixed** | 2026-08-31, branch `agent/session-redirect-loop` |
| **Active** | yes |

### REG-389 — Headcount counted employee-days and grew with the period

| | |
|---|---|
| **Bug class** | `stock-counted-as-flow` |
| **Module** | `services/api/src/modules/reporting` |
| **Bug record** | BUG-2693 |
| **Root cause** | `workforce_history` holds one row per employee per day, and `workforce.historical_headcount` was declared `{ kind: 'count' }`. So the tile reported employee-days: 70 over seven days and 323 over thirty, for a company of twelve. The metric's own `description` said "Headcount on a given day" and its calculation did not implement that description; nothing compared the two. The engine had no kind able to express a point-in-time count, so `count` was the only one available and it was reached for. |
| **Regression test** | `services/api/src/modules/reporting/engine/point-in-time-count.spec.ts` |
| **Scenario** | Assert the metric is declared `point_in_time_count` on `workforce_history.snapshot_date`. Execute it against a stubbed delegate: it must resolve the latest date first, then count with that date pinned rather than counting the bare period. A period whose newest snapshot is yesterday must pin yesterday, not today. A period holding no snapshot at all must return `null`, and must not issue a count. |
| **Proven to fail without the fix** | Reverting the metric to `{ kind: 'count' }` fails all four cases. |
| **Note** | Three things generalise. **A stock is not a flow**: counting rows is right for an event table and wrong for a daily snapshot, and the same trap waits on any future "as at" metric. **Pin the latest date that exists, not the end of the period** — the snapshot job captures yesterday, so a period ending today has an empty final day and pinning it would report zero every morning. **The breakdown needed the same narrowing**, or "headcount by department" becomes "employee-days by department": the identical defect drawn as a chart instead of printed as a number, which is harder to notice. Also worth remembering how it surfaced: the tile had always been wrong, but `workforce_history` was empty until the backfill ran, so it had never been on screen. Making a screen reachable is what exposes its bugs. |
| **Fixed** | 2026-08-31, branch `agent/session-redirect-loop` |
| **Active** | yes |

### REG-390 — The approvals inbox rendered a blank record and could not decide anything

| | |
|---|---|
| **Bug class** | `response-envelope-mismatch` |
| **Module** | `services/api/src/modules/approvals` |
| **Bug record** | BUG-2718 |
| **Root cause** | `GET /approvals/:id` answers `{ item: {...} }` and `GET /approvals` answers a bare list. The record page declared `apiRequestJson<ApprovalRequestItem>` and then read `approval.title`, `approval.moduleKey` and `approval.submittedByUser` off the envelope, so every field was `undefined` while the same row rendered correctly in the list. `apiRequestJson<T>` casts and does not validate, so the compiler had nothing to object to. Separately `detail()` never derived `currentStep` although `list()` did, and Approve/Reject were `disabledBusinessCommand` stubs with no controller route, no proxy POST and no adapter handler behind them. |
| **Regression test** | `services/api/src/modules/approvals/approvals.decision.spec.ts`, `apps/web/lib/runtime/modules/approval-decision-commands.spec.ts` |
| **Scenario** | Assert `detail()` derives `currentStep`, and that its decision block reports what the caller may actually do. Assert `decide()` dispatches to the module that raised the request rather than writing the approval row, refuses a caller lacking the owning module's permission, refuses a module with no delegate by name, refuses a request that is not pending, and scopes its lookup by tenant and caller reach rather than by id alone. On the client, assert the commands are not spec-level disabled, that each takes its enabled state from a per-record capability field, and that the handler posts to `/api/approvals/<id>/{approve,reject,cancel}`. |
| **Proven to fail without the fix** | Removing the `currentStep` derivation, and separately bypassing the permission evaluation, each failed exactly its own test and nothing else. Restoring the `disabledBusinessCommand` stubs failed four client assertions; removing the adapter branch failed five. |
| **Note** | Three things generalise. **A generic inbox must decide through the module that owns the record, never by moving its own row**: `ApprovalRequest` is a mirror for leave and attendance, `LeaveApprovalStep` is authoritative, and advancing the mirror would have reported APPROVED on this screen while the leave request stayed PENDING with no balance consumed. **Dispatching in-process skips the controller, so it skips the guard** — the owning module's permission is evaluated by the same function `PermissionsGuard` calls, extracted rather than reimplemented, because two copies of "who may approve a leave request" is the BUG-2015 shape. **A disabled button must say why in terms of the record**, not in terms of the runtime: the old caption named a missing adapter handler, so a caller could not tell an already-decided request from one assigned to someone else from one whose module is decided elsewhere. |
| **Fixed** | 2026-08-31, branch `agent/approvals-inbox-decisions` |
| **Active** | yes |

### REG-391 — A sink provider recorded every message as SENT, and LOG_LEVEL=info hid the evidence

| | |
|---|---|
| **Bug class** | `success-reported-for-a-discarded-side-effect` |
| **Module** | `services/api/src/modules/notifications/email` |
| **Bug record** | BUG-2741 |
| **Root cause** | Success was defined as "the provider did not throw", which is the right test for a transport and the wrong one for a sink whose entire behaviour is to accept and discard. `CONSOLE` and `DEV` both resolve to `ConsoleEmailProvider`, which returns a `providerMessageId` exactly as SMTP does, so the delivery log recorded `SENT` and the schedule recorded `COMPLETED` for a message nobody received. `EmailDeliveryStatus` had no value meaning "accepted and not delivered", so the honest answer was unavailable. A second defect hid it: Nest names the informational level `log` while every other ecosystem names it `info`, the live service carried `LOG_LEVEL=info`, `indexOf` returned -1 and it fell back to the production default silently — discarding the console provider's own record of each message it swallowed. |
| **Regression test** | `services/api/src/modules/notifications/email/email-sink-delivery-status.spec.ts`, `services/api/src/modules/notifications/email/email-delivery-capability.spec.ts`, `services/api/src/log-level-resolution.spec.ts` |
| **Scenario** | Drive `execute()` to a successful provider send and assert the delivery log status: `NOT_DELIVERED` for CONSOLE and for DEV, still `SENT` for SMTP, with `sent` staying true in every case and `delivered` following the provider. Assert the undelivered summary is logged at warn and not at log. Assert the capability resolver reports a tenant SMTP provider as able to deliver, a tenant CONSOLE sink as not, a platform relay the tenant depends on as able, a platform relay that is itself a sink as not, and no provider at all as not. Assert `LOG_LEVEL=info` yields error/warn/log, and that an unrecognised value both falls back and warns naming the accepted values. |
| **Proven to fail without the fix** | Restoring the unconditional `SENT` failed three of the four delivery-status cases and left the SMTP case green, which is correct. Removing the `info` alias and the unrecognised-value warning failed both log-level cases. Making the capability ignore sinks failed both sink cases. |
| **Note** | Three things generalise. **A pipeline that reports success is not evidence that the artifact exists** — the schedule said COMPLETED, the delivery log said SENT with a plausible message id, and the subject line had even rendered correctly; every layer was truthful about its own step and the whole was false. **Do not overload an existing status to avoid a migration**: `DRY_RUN` means the caller requested a rehearsal and `SKIPPED` means the send was suppressed before a provider was reached, and reusing either for "your workspace cannot deliver" would have made all three unreadable. **Resolve a capability through the path the real operation takes**: `resolveProviderForOrigin` slots the platform relay between the tenant's own providers and the environment fallback, so a check reading `listEnabledProviders` alone would tell every tenant relying on the platform relay that it cannot send. Also worth keeping: the log line for the undelivered case is `warn` rather than `log` on purpose, because production resolves to error and warn only — logging the discovery of silent logging at a silenced level would have repeated the bug. |
| **Fixed** | 2026-08-31, branch `agent/email-sink-visibility` |
| **Active** | yes |

### REG-392 — A business refusal was rendered as a fatal error dialog

| | |
|---|---|
| **Bug class** | `expected-outcome-shown-as-a-defect` |
| **Module** | `apps/web/lib/runtime` |
| **Bug record** | BUG-2822 |
| **Root cause** | The split between "the product refused" and "the product broke" existed, and was owned by one module. `lib/attendance/attendance-outcome.ts` had been written after the same complaint about a refused check-in, so attendance answered its own policy outcomes in place while every other module fell through to `dispatchCommandFailure` and the technical dialog. Pressing Approve on your own approval therefore produced a red ERROR ACCESS_DENIED heading, a reference id, a timestamp and a Download log button for a rule the product had just enforced correctly. A second, smaller cause in the rendering: `HttpExceptionFilter` fills `description` with a generic sentence when the thrower supplies none, so a precise headline sat above a vague one and read like boilerplate itself. |
| **Regression test** | `apps/web/lib/runtime/command-failure-classification.spec.ts` |
| **Scenario** | Assert a 400, 403, 409 or 422 carrying the API envelope classifies as `business` and surfaces the server's own message. Assert the opposite direction harder: 5xx, 401, 404, an HTML body, a multi-line stack trace, and a payload with no server-written message all stay `unexpected` and keep the technical dialog. Assert a generic `description` that only repeats the headline is dropped, and a specific one is kept. |
| **Proven to fail without the fix** | Removing the status gate — every failure becomes `business` — fails seven cases including all four 5xx, the 401 and the 404. Separately removing the envelope shape check fails three: the HTML body, the multi-line stack trace, and the payload carrying only the reader's own "Command failed" fallback. |
| **Note** | Three things generalise. **Draw the line on the HTTP status, not on a list of error codes**: a code list in the frontend is a second copy of the API's error catalog and will misclassify whichever code was added most recently, and the direction it fails in is the dangerous one — a real defect wearing a friendly toast. **A business status is necessary and not sufficient**: a proxy or WAF answers 403 with an HTML page, and the contract reader fills missing fields with its own defaults, so the payload must be checked for a message the server actually wrote. **A correct idea owned by one module is a defect in every other module**: attendance had this right for months, with the reasoning written down in its own header, and nothing carried it into the shared runtime — so each module added afterwards inherited the fatal dialog by default. 401 and 404 are deliberately excluded: the dialog is the only surface that can offer Sign in, and a dead route must stay loud. |
| **Fixed** | 2026-09-08, branch `agent/approvals-inbox-decisions` |
| **Active** | yes |

### REG-393 — A test asserted on the last month bucket, so it passed only during that month

| | |
|---|---|
| **Bug class** | `position-used-as-identity` |
| **Module** | `services/api/src/modules/super-admin` |
| **Bug record** | BUG-2839 |
| **Root cause** | The fixture pinned every row to August 2026 and the assertion then read `trend[trend.length - 1]`, assuming the last bucket was August. `monthlyBuckets` sizes its window from `start` to **today**, so that held only while the wall clock was in August. On 1 September the last bucket became an empty September, both figures read 0, and `API tests` went red on every branch. "The last bucket" and "August" were the same thing on the day it was written, and the test recorded the coincidence rather than the intent. |
| **Regression test** | `services/api/src/modules/super-admin/dashboard-fx.spec.ts` |
| **Scenario** | Assert on the bucket whose key is the fixture's month, not on its position, so the verdict does not depend on the date the suite runs. Keep an assertion that the window still reaches today, so a date fix cannot quietly turn a window bug into a passing test. |
| **Proven to fail without the fix** | Reproduced by running the spec on any date after August 2026: `Expected: 8140, Received: 0`. The fix was separately proven not to be vacuous by mutating `sumConverted` to convert every row at `rows[0].currency` — the per-query defect the test exists for — which gives `Received: 45840`. |
| **Note** | Two things generalise. **A test that pins its fixture to a date must pin its assertion to the same date**: any `[length - 1]`, `.at(-1)` or `[0]` reached for on a range that ends at `new Date()` is this bug waiting for a month boundary, and it will surface in whatever unrelated change happens to run first after it. **A false red is expensive out of proportion to its cause**: this appeared inside an unrelated frontend change, where the honest first reading is "I broke something", alongside a second unrelated red job (ITEM-0122) in a release window — and the cost is the minutes spent proving innocence, every time, for as long as it stands. |
| **Fixed** | 2026-09-09, branch `agent/approvals-inbox-decisions` |
| **Active** | yes |

### REG-394 — Two safety gates composed into a deadlock, so no on-premise attendance integration could ever be activated

| | |
|---|---|
| **Bug class** | `mutual-precondition-deadlock` |
| **Module** | `services/api/src/modules/attendance-integrations`, `gateway/src/DijiPeople.Gateway.Host` |
| **Bug record** | BUG-2732 |
| **Root cause** | Two independently correct rules with no first move between them. The API refused to activate an integration until one of its devices reported `VERIFIED`, so a misconfigured terminal could not silently start writing attendance. The gateway refused to touch a device whose integration was not active, so a draft configuration could not dial a customer's network. The only writer of `VERIFIED` is the gateway's verification report, and the only path to that report ran through the loop the second rule guarded — so the terminal stayed `UNVERIFIED` for ever. Neither author could see it alone; it exists only in the composition. The product also shipped a readiness message instructing administrators to "run Verify device", an action that had no route and no control anywhere in the codebase. |
| **Regression test** | `gateway/tests/DijiPeople.Gateway.Tests/ActivationDeadlockTests.cs` |
| **Scenario** | With a paired gateway, an enabled device and an integration still `UNVERIFIED`, an administrator asks to verify the device. The gateway must run the verification, report it, and stop — reading no attendance and queueing nothing — after which activation succeeds. An integration that is `DISABLED` or `ERROR` must not be dialled by the same path. |
| **Proven to fail without the fix** | Proven by live rehearsal rather than by the unit test, and the distinction matters. The unit test covers `AwaitsVerification`, a function the fix introduces, so it cannot fail against the old code — it guards the DISABLED/ERROR boundary, not the deadlock. The deadlock itself was proven twice: by reading the four code paths (`attendance-integration.service.ts:372`, `:447-449`, `gateway-runtime.service.ts:135`, `GatewayWorker.cs:307`/`:397`), and by an end-to-end run on the local `xoul-ltd` tenant against the bundled K50 simulator, where a device that had sat `UNVERIFIED` since 31 August verified within one configuration refresh and the integration then activated with `blockers: []`. Before the fix that same request had been outstanding and unacknowledged for nine days. |
| **Note** | Three things generalise. **A deadlock between two safety rules is invisible in either file**: both reviews pass, both tests pass, and the defect lives in the composition — the tell is a precondition each side expects the other to establish. **A message naming an action that does not exist is evidence, not decoration**: "then run Verify device" had no route and no button, and that gap was the clearest signal the intended first move had never been built. **Verifying an absence needs the gate above it opened first**: the 31 August observation that the gateway "never attempted a device cycle" was true but proximately caused by the tenant's `integrationEnabled` master switch being off, not by the deadlock; the deadlock only became observable once that switch was on. A second gate can hide the one you are hunting. |
| **Fixed** | 2026-09-09, branch `agent/attendance-activation-and-release` |
| **Active** | yes |

### REG-395 — A contract agreed in comments between two services and implemented in neither

| | |
|---|---|
| **Bug class** | `documented-but-unwired-contract` |
| **Module** | `services/api/src/modules/attendance-integrations`, `services/api/src/modules/attendance-engine` |
| **Bug record** | BUG-2933 |
| **Root cause** | Ingestion does not queue reconciliation for a punch nobody owns yet, and its comment names who will: "the mapping service requeues its events, so nothing is stranded". The queue service provides `requeueForMapping` for exactly that, and its own comment warns that without it "the employee's attendance silently stays missing". The mapping service never called it — `grep` returned one line, the definition. So a mapping attributed the waiting punches, reported how many, and no attendance was ever built. Both ends existed and were documented; only the wire between them was missing, and a missing call has no error path. |
| **Regression test** | `services/api/src/modules/attendance-integrations/mapping/employee-mapping-requeue.service.spec.ts` |
| **Scenario** | Map a device user who already has punches. The days those punches fall on must be queued for reconciliation. Mapping a user with no punches must queue nothing, and a queue failure must not fail the mapping. |
| **Proven to fail without the fix** | Mutation-tested: guarding the call with `if (false && ...)` fails "requeues the days the newly attributed punches fall on" while the other two still pass, so the assertion is on the call and not on the surrounding shape. Independently reproduced on the production demo tenant, where a mapping reporting `backfilledEvents: 1` produced no attendance day across five and a half minutes of polling, and an explicit `reconcile/day` then built it immediately. |
| **Note** | Two things generalise. **A comment naming another service's obligation is not an implementation of it** — both of these were written by authors who believed the other half existed, and each was right about the other's intent and wrong about its code; grep for the callers of any method a comment promises will be called. **An absence has no error path**, so it cannot be found by reading logs or watching for failures: every indicator here was green, the integration was ONLINE, the device HEALTHY, the sync SUCCEEDED, the mapping MATCHED, and the only symptom was a screen that stayed empty. That is why the end-to-end rehearsal had to go all the way to the attendance screen rather than stopping at "events ingested". |
| **Fixed** | 2026-09-09, branch `agent/attendance-mapping-reconcile` |
| **Active** | yes |

### REG-396 — A second information architecture nobody connected to the gate built for the first

| | |
|---|---|
| **Bug class** | `parallel-structure-missed-by-a-fix` |
| **Module** | `apps/web/app/(authenticated)/settings`, `services/api/src/common/constants/tenant-features.ts` |
| **Bug record** | BUG-2958 |
| **Root cause** | BUG-1952 built entitlement enforcement and applied it by API module directory: a register of gated modules, a guard, and an invariant spec that fails when a controller in a gated directory lacks the decorator. That is complete for route modules and cannot see the settings tree, which is a separate structure with its own resolver, its own 87-item registry and no directory of its own. `resolveVisibleSettingsRuntime` took permissions and roles and nothing else, so a Starter tenant was offered the whole Payroll & Finance tree. The register even names the gap in writing — `branding` is exempted there because it is "enforced where settings resolve, not by a route gate" — and nothing was enforcing where settings resolve. |
| **Regression test** | `apps/web/app/(authenticated)/settings/_lib/settings-entitlements.spec.ts` |
| **QA scenario** | QA-SETTINGS-017 |
| **Scenario** | Resolve the settings IA with the Starter capability set and every settings permission, as each of the three administrator roles. No Payroll & Finance category, no Payroll Geography group, no `timesheets` row inside a surviving Attendance & Time group, no Apps & Modules group. Resolve with every capability: all eleven categories return. Resolve with `null`: throw rather than filter. Resolve with `[]`: the core pages, not an error. Every item in the built registry has an attribution. |
| **Proven to fail without the fix** | Mutation-tested twice. Forcing `isSettingsItemEntitled` to return `true` — the shape the code had before this change — fails 8 of 21. Replacing the fail-closed throw with an empty set fails 1, which is the assertion that separates "we could not read the plan" from "the plan includes nothing". |
| **Note** | Three things generalise. **A fix scoped by one structure's shape stops at that structure's edge**: gating by module directory is exactly right for route modules and structurally cannot reach a registry that has no directory, so "the gate is built" and "the surface is gated" are different claims. **An exemption that names its enforcer is a claim to verify, not a decision to trust** — the ungated register said branding was enforced where settings resolve, and reading the resolver would have shown in one minute that it was not. **Audit the built artifact, not the lookup table**: the first pass of the attribution map was written against `itemPlacement` and was wrong in both directions — it carried four keys naming pages that no longer exist and missed three pages that fall through to `defaultPlacement`, one of which was the tenant's own subscription screen sitting inside the payroll category. The coverage spec caught it because it compares against `settingsRuntimeItems`. |
| **Fixed** | 2026-09-09, branch `agent/settings-plan-entitlements` |
| **Active** | yes |

### REG-397 — Projects and customers had no delete route at all

| | |
|---|---|
| **Bug class** | `missing-delete-operation` |
| **Module** | `services/api/src/modules/projects` |
| **Bug record** | BUG-2007 |
| **Root cause** | Neither `ProjectsController` nor `CustomersController` ever declared a `DELETE` route for the entity itself — `projects.controller.ts`'s only `DELETE` was `:projectId/assignments/:assignmentId`, and `customers.controller.ts` had none. The routes were never written, not broken; `DELETE /api/projects/:id` answered the framework's bare 405 and the customer route did not exist to be called. `customers.delete` already existed as a legacy permission key with no route, guard mapping or handler consuming it. |
| **Regression test** | `services/api/src/modules/projects/projects.service.spec.ts` and `services/api/src/modules/projects/customers.service.spec.ts` — the `remove` describe blocks in each |
| **Scenario** | A project or customer that is not found refuses with `NotFoundException`. One with dependent data (project assignments, timesheet entries or payroll cost-allocation lines for a project; any project for a customer) refuses with a catalog `AppError` (`PROJECT_DELETE_HAS_DEPENDENTS` / `CUSTOMER_DELETE_HAS_DEPENDENTS`, 409) naming the dependent counts, and neither the repository delete nor the audit log is called. One with nothing depending on it deletes (tenant-scoped `deleteMany`) and writes an audit row with a `beforeSnapshot` and a `null` `afterSnapshot`. |
| **Proven to fail without the fix** | There was no `remove` method on either service before this change, so every assertion in both describe blocks fails on the method being undefined. The dependent-data case is the one worth re-running by hand after a schema change: it exists because `ProjectAssignment` cascades at the database level and `TimesheetEntry` / `PayrollCostAllocationLine` merely `SetNull` their `projectId`, so Postgres alone would either silently erase assignment history or silently orphan payroll cost lines rather than refuse. |
| **Note** | The product decision (2026-09-11) was to add real delete rather than adopt retire-by-status, refusing with a reasoned catalog error when dependent data exists instead of cascading. `customers.delete` already existed as an unused legacy permission key — a permission key with no route and no guard mapping consuming it is itself worth checking for on a "why can't this be deleted" report, before assuming the key needs to be created. `Customer.projects` is `onDelete: Restrict` at the database level, so the dependent-data check on the customer side additionally turns what would have been a raw Postgres foreign-key violation into an actionable message. |
| **Fixed** | 2026-09-11 |
| **Active** | yes |

### REG-398 — A second reporting registry gated by permission and never by entitlement

| | |
|---|---|
| **Bug class** | `parallel-structure-missed-by-a-fix` |
| **Module** | `services/api/src/modules/reporting`, `apps/web/app/(authenticated)/reports` |
| **Bug record** | BUG-3007 |
| **Root cause** | Same class as REG-396 (BUG-2958), a third time. `AnalyticsService.catalog()` filtered `listDataSources()` by `scope.hasAnyAccess` only; the tenant's plan was never an input. Two comments in `apps/web` asserted the catalog was "already permission- and entitlement-filtered by the API" — describing an enforcer that did not exist, the same failure `gate-scoped-to-one-structure` predicted. The gap was deeper than the reported symptom: `resolveSource()`, the choke point both `query()` and `records()` call to actually run a report, had the identical permission-only check, so a caller who already knew a source key could execute an unentitled report even though the catalog would not have offered it. |
| **Regression test** | `services/api/src/modules/reporting/semantic/report-source-entitlements.spec.ts` |
| **Scenario** | Resolve `isReportSourceEntitled` for every registered data source against the Starter plan's seven keys (`plans.catalog.ts`): the four recruitment sources and both desktop sources refuse, the rest grant. Resolve against every catalog key (Enterprise): everything grants. Resolve against an empty set: everything refuses. An unattributed source key refuses even against a full key set. A coverage test fails if any registered source lacks an attribution or any attribution names a source that no longer exists. |
| **Proven to fail without the fix** | Mutation-tested by hand: forcing `isReportSourceEntitled` to return `true` unconditionally fails the Starter-refusal case (6 of 8 tests); deleting the `recruitment_openings` entry from `REPORT_SOURCE_ENTITLEMENTS` fails the coverage test instead of silently granting access to an unmapped source. |
| **Note** | Third occurrence of the same generalisation REG-396 recorded: a fix scoped to one structure (BUG-1952's route-module gate) does not reach a second structure with its own registry (settings, then reporting), and a comment asserting an enforcer exists is a claim to verify, not a fact to trust. The new finding this instance adds: **the offer and the execution path can leak independently**. Gating only the catalog (the offer) would have left the execution choke point (`resolveSource`, shared by `query()` and `records()`) ungated, so the fix here closes both in the same choke point rather than only the listing. |
| **Fixed** | 2026-09-11, branch `agent/cs-s1-openbugs` |
| **Active** | yes |

### REG-399 — A breakdown's chart and its own table disagreed on the same numbers

| | |
|---|---|
| **Bug class** | `unresolved-lookup-and-independent-rounding` |
| **Module** | `services/api/src/modules/reporting`, `apps/web/app/components/charts`, `apps/web/app/(authenticated)/reports` |
| **Bug record** | BUG-3020 |
| **Root cause** | Two unrelated defects on the same screen. (1) `workforce_history`'s organisational dimensions are denormalised foreign keys resolved to a label only via `labelLookup`; `buildBreakdown` used that lookup for the chart, and `AnalyticsService.records()` never did for the drill-down table, so the table printed the raw uuid the chart above it had already turned into a name. (2) `formatShare` picks its decimal count per value (0 for >=10%, 1 below), independently re-rounding a `displayShare` that `computeShares` had already apportioned by largest remainder to sum to exactly 100 at one shared precision — so a breakdown spanning the 10% line printed a column that no longer summed to 100, and the chart's inline percentages could disagree with the same breakdown's table view. |
| **Regression test** | `services/api/src/modules/reporting/engine/query-executor.spec.ts`, `apps/web/app/components/charts/chart-format.spec.ts`, `apps/web/app/(authenticated)/reports/_lib/report-format.spec.ts` — the resolveFieldLabels, formatShares and pluralizeRecordNoun describe blocks respectively |
| **Scenario** | A drill-down field with a `labelLookup` resolves its raw ids to labels in one batch query across the whole fetched page, excluding nulls, deduplicating, and falling back to the id for one the lookup no longer has. A breakdown of 4/2/2/1/1/1/1 (the record's own reproduction) apportions to 33.4/16.7/16.7/8.3/8.3/8.3/8.3 and prints at that one precision, summing to exactly 100 — printed independently per value with the old function, the same set sums to 100.2. The row-count sentence names the actual unit (`pluralizeRecordNoun`) instead of the generic word "records". |
| **Proven to fail without the fix** | Reverting `records()` to `readFieldValue` alone (no lookup resolution) is exactly the shipped defect and fails the query-executor suite. Calling `formatShare` on the reconstructed 33.4/16.7/16.7/8.3×4 set instead of the new `formatShares` sums to 100.2, not 100 — asserted directly in `chart-format.spec.ts` as the "this is not simply what the old function did" case. |
| **Note** | The rounding half of this record needed verification, not just a fix: hand-tracing `computeShares`' largest-remainder algorithm against the exact split the record reported showed it was already correct and already summed to 100 — the record's specific claim (8.4/8.3/8.3/8.3 summing to 99.6%) did not reproduce against `computeShares` itself. The real, reproducible defect was one layer downstream in `formatShare`. Fixing the mechanism a bug report guesses at, rather than the one that actually reproduces, would have shipped a change that fixed nothing — this is the case for tracing a claim to its source before writing the fix. |
| **Fixed** | 2026-09-11, branch `agent/cs-s1-openbugs` |
| **Active** | yes |

### REG-400 — A grid item's default min-width defeated a truncate rule, and overflow-y-auto quietly enabled overflow-x

| | |
|---|---|
| **Bug class** | `grid-item-min-width-defeats-truncate` |
| **Module** | `apps/web/app/components/workspace-switcher.tsx` |
| **Bug record** | BUG-3021 |
| **Root cause** | The "Switch workspace" list is `display: grid`; a `<li>` grid item defaults to `min-width: auto`, which for grid track sizing means "at least the min-content width" — and a `truncate` span's `white-space: nowrap` makes its min-content width the entire unwrapped string. A 43-character hostname therefore widened the grid track to fit it regardless of the `truncate` class on the span inside. Separately, the list had `overflow-y-auto` and no `overflow-x` at all; per the CSS overflow spec a non-`visible` `overflow-y` with a `visible` `overflow-x` computes the x-axis to `auto` too, so the oversized row got its own independent horizontal scrollbar the dropdown's own `overflow-hidden` could not suppress. |
| **Regression test** | `apps/web/app/components/workspace-switcher-overflow.spec.ts` |
| **Scenario** | The `<li>` carries `min-w-0`; the list declares `overflow-x-hidden` alongside `overflow-y-auto`; the workspace name and hostname lines both still sit on a `min-w-0`/`truncate` element so the fix has something to clip against. Source-reading, like the existing `workspace-switcher-placement.spec.ts` beside it — `apps/web` has no jsdom or testing library, so a rendered-layout measurement is not available. |
| **Proven to fail without the fix** | Removing either class from `workspace-switcher.tsx` fails the corresponding assertion: `min-w-0` alone without `overflow-x-hidden` leaves the underlying overflow-spec interaction able to reintroduce the scrollbar from a different source; `overflow-x-hidden` alone without `min-w-0` would hide the scrollbar while the row still visually overflowed the menu — both were needed and both are asserted separately. |
| **Note** | The generalisable shape: a flex or grid *item* defaults to `min-width: auto`, and `truncate` (`overflow: hidden` + `white-space: nowrap`) computes its min-content width from the *unwrapped* text — so truncation inside a flex/grid item silently does nothing until the item itself is given `min-w-0`. This is a classic CSS gotcha and worth checking anywhere a `truncate` class sits inside a grid or flex container without an explicit `min-w-0` on the item boundary. |
| **Fixed** | 2026-09-11, branch `agent/cs-s1-openbugs` |
| **Active** | yes |

### REG-401 — A sweep with a passing test and no caller in the running application

| | |
|---|---|
| **Bug class** | `orphaned-scheduled-job` |
| **Module** | `services/api/src/modules/billing` |
| **Bug record** | BUG-2618 |
| **Root cause** | `SubscriptionOrderService.abandonExpired` was written, commented and covered by an e2e test — and nothing in the running application ever called it, because the API registered no scheduler of any kind. `submissionHash` and `requestedSlug` are unique columns, so an unpaid order nobody ages out holds both forever: the workspace address becomes permanently unpurchasable and the buyer's own retry collides with their own dead order. The e2e test could not see the gap because it calls the function directly, which is the same blind spot BUG-2530 found in a guard that supplied its own input. |
| **Regression test** | `services/api/src/modules/billing/services/subscription-order-sweeper.worker.spec.ts` |
| **Scenario** | Boot `BillingModule` with `SUBSCRIPTION_ORDER_SWEEPER_ENABLED=true`: a `SubscriptionOrderSweeperWorker` provider starts an unref'd interval and its `tick()` calls `abandonExpired()` on its own, with no test invoking the service. With the flag unset or `false`, no timer starts. A tick that receives a rejected promise from `abandonExpired` logs and returns rather than throwing, so a transient database error cannot take the process down or stop the next tick. |
| **Proven to fail without the fix** | The regression test exercises `SubscriptionOrderSweeperWorker.tick()`, not `SubscriptionOrderService.abandonExpired()` directly, so it fails if the call from `tick()` is removed even though `abandonExpired()` itself still passes its own e2e coverage. A second assertion reads `billing.module.ts` and fails if `SubscriptionOrderSweeperWorker` is removed from the `providers` array — the exact way this bug shipped originally: a fully-implemented, fully-tested method with nothing wiring it into the application. |
| **Note** | A test that calls the function under test directly cannot prove the function is ever called in production — that is a statement about wiring, not about behaviour, and needs a wiring-shaped assertion (source inspection or a DI boot) rather than a deeper unit test. |
| **Fixed** | 2026-09-11, branch `agent/cs-s1-openbugs` |
| **Active** | yes |

### REG-402 — A selector resolved from a client-supplied id instead of the caller

| | |
|---|---|
| **Bug class** | `caller-supplied-scope` |
| **Module** | `services/api/src/modules/attendance` |
| **Bug record** | BUG-2508 |
| **Root cause** | The correction work-site selector was never populated, because no endpoint returned the sites an employee is authorised to use. The fix adds `AttendanceService.listMyWorkSites`, and the risk it had to avoid is the one this class is named for: resolving the site list from an employee id the client supplies would let any caller enumerate another employee's authorised sites. It resolves from the authenticated caller instead. |
| **Regression test** | `services/api/src/modules/attendance/attendance-correction-work-sites.spec.ts` |
| **Scenario** | The endpoint returns the caller's own authorised sites; it resolves for the CALLER and never for an id the client could supply; a caller holding none of the correction or read permissions is refused; and the route deliberately does not require `attendanceDevices.read`, which would have gated an employee-facing selector behind a device-administration permission. A second block covers the correction read model resolving the requested site name tenant-scoped, and returning null when no site was requested. |
| **Proven to fail without the fix** | `listMyWorkSites` did not exist before this change, so every assertion fails on an undefined method. The scope assertion is the one worth re-running after any change to how the caller is resolved: it fails if the implementation is refactored to accept an employee id argument, which is the shape the defect would take on reintroduction. |
| **Note** | An employee-facing selector gated behind an administrative permission reads as a permissions bug and presents as an empty dropdown. Check which permission a selector's data route requires before concluding the data is missing. |
| **Fixed** | 2026-09-11 |
| **Active** | yes |

### REG-403 — A withdraw path that trusted the wrong identity

| | |
|---|---|
| **Bug class** | `missing-state-transition` |
| **Module** | `services/api/src/modules/attendance` |
| **Bug record** | BUG-2573 |
| **Root cause** | A correction request could not be withdrawn by the person who filed it: no cancel transition existed at all, so a mistaken request sat pending until an approver disposed of it. Adding one introduces two distinct authorisation risks — letting somebody other than the requester withdraw, and letting a withdrawal serve as a back door around a decision that has already been made. |
| **Regression test** | `services/api/src/modules/attendance/attendance-correction-cancel.spec.ts` |
| **Scenario** | The requester may withdraw their own pending request. Anyone else is refused. The assigned approver is refused too — withdrawal is not a route around separation of duties, which is the assertion most likely to be lost in a later refactor that treats the approver as privileged. A request that has already been decided cannot be cancelled, and an already-cancelled one cannot be re-cancelled. |
| **Proven to fail without the fix** | `cancelCorrectionRequest` did not exist before this change, so all five assertions fail on an undefined method. |
| **Note** | When adding a withdraw or cancel transition, the approver is not automatically entitled to it. "Who may undo this" is a separate question from "who may decide it", and answering the second by default collapses separation of duties. |
| **Fixed** | 2026-09-11 |
| **Active** | yes |

### REG-404 — An approval that recorded a decision and applied none of it

| | |
|---|---|
| **Bug class** | `decision-not-applied` |
| **Module** | `services/api/src/modules/attendance` |
| **Bug record** | BUG-2504 |
| **Root cause** | Approving an attendance correction wrote the approval and never applied what had been approved: the requested work mode, work site and overtime were recorded on the request and never copied onto the entry. The employee saw their correction approved and the entry unchanged, which is worse than a refusal because nothing indicates the change did not happen. The subtle half is status: an entry's status is derived from its mode, so applying an approved mode without re-deriving status leaves the entry internally inconsistent. |
| **Regression test** | `services/api/src/modules/attendance/attendance-correction-apply.spec.ts` |
| **Scenario** | An approved `requestedWorkSiteId` reaches `officeLocationId`; a correction requesting no site leaves the existing one alone. An approved REMOTE request maps onto the entry's `AttendanceMode`, and status is re-derived from the APPROVED mode rather than the mode as it was — the assertion that matters, because deriving from the stale mode is the natural way to reintroduce this. A correction requesting no mode leaves the mode untouched. A FIELD-mode approval is refused outright rather than silently doing nothing. A separate block covers the no-linked-entry path, where the entry is created for a wholly missing day and must still carry the approved mode and site. |
| **Proven to fail without the fix** | Before the fix `applyApprovedCorrection` did not copy any requested value onto the entry, so every positive assertion fails. The re-derivation assertion fails on the intermediate implementation that applies the mode but derives status first, which is the state this fix passed through. |
| **Note** | "Silently doing nothing" is the failure mode to test for on any approve/apply pair. A test that only asserts the approval row was written cannot see that the approval had no effect, and that is exactly the shape this defect shipped in. |
| **Fixed** | 2026-09-11 |
| **Active** | yes |

### REG-405 — A webhook that answered a provider error with a retry it could never satisfy

| | |
|---|---|
| **Bug class** | `unretryable-retry` |
| **Module** | `services/api/src/modules/billing` |
| **Bug record** | BUG-2462 |
| **Root cause** | Stripe subscription webhooks failed when the Stripe customer could not be resolved to exactly one tenant, and the failure was returned to Stripe as a non-2xx. Stripe retries a non-2xx, and no retry can fix an unmappable customer, so the event was redelivered on Stripe's full backoff schedule and failed identically every time. The fix separates "we cannot map this, stop sending it" from "we failed, please retry", acknowledging the former with a 2xx while still recording it. |
| **Regression test** | `services/api/src/modules/billing/controllers/stripe-webhook.controller.spec.ts` and `services/api/src/modules/billing/services/webhook-event-not-ready.spec.ts` |
| **Scenario** | An unresolvable customer is acknowledged with 2xx; an ambiguous mapping to more than one tenant is treated the same way. A failure that is *not* the unmapped-tenant class is still rejected, and so is a generic `VALIDATION_FAILED` that is not tagged as unmapped — the two assertions that stop this fix widening into "acknowledge everything", which would silently swallow real processing failures. A successful call returns its shape untouched. |
| **Proven to fail without the fix** | The two acknowledgement cases fail before the fix, because the controller rejected them. The two rejection cases are the ones to re-run after any change here: they fail if the acknowledgement is broadened past the unmapped-tenant class, which is the likely direction of a careless later edit. |
| **Note** | Answering a provider webhook with a retryable error for a condition no retry can change converts one failure into an indefinite series of them. Deciding whether a failure is the caller's to retry is part of designing a webhook handler, not an afterthought. |
| **Fixed** | 2026-09-11 |
| **Active** | yes |

### REG-406 — A second role-grant endpoint that never learned the first one's escalation rule

| | |
|---|---|
| **Bug class** | `duplicated-authorization-logic` |
| **Module** | `services/api/src/modules/users` |
| **Bug record** | BUG-3152 |
| **Root cause** | `PUT /users/:userId/roles` (`assignRoles`) and `POST /users/:userId/roles` (`addRole`) require the identical permission pair, so `PermissionsGuard` treats them as equally sensitive. Only `assignRoles` enforced the escalation rules that make that permission pair safe to grant to a delegated "assign roles" admin — no system role without owner/`SYSTEM_ADMIN` standing, no `GLOBAL_ADMIN` to a non-owner. `addRole` was added later against the same permission pair without factoring out or reusing that rule, so it granted any role, including `GLOBAL_ADMIN`, unconditionally, including self-grant. |
| **Regression test** | `services/api/src/modules/users/users.service.spec.ts` |
| **Scenario** | An actor with no owner/`SYSTEM_ADMIN` standing must be rejected granting `GLOBAL_ADMIN` to a non-owner target through *both* `addRole` and `assignRoles`. A spy on the shared `assertRoleGrantWithinActorAuthority` method asserts both call sites actually invoke it, not just that the outcome happens to be correct today. |
| **Proven to fail without the fix** | Reverting `addRole` to call `usersRepository.addUserRole` directly (its pre-fix body) makes "addRole rejects a non-owner, non-system-admin actor granting GLOBAL_ADMIN to a non-owner target" fail immediately — the call succeeds instead of throwing. |
| **Note** | Two routes requiring the identical permission decorators is not evidence they enforce the identical rule — `PermissionsGuard` only proves the *gate* is the same; nothing proves the *service* behind it is. The generalizable fix is structural, not a one-off patch: factor the rule into one method both call, so a future third route against this permission pair inherits the check by construction rather than by someone remembering to copy it. |
| **Fixed** | 2026-09-11, branch `agent/cs-s5-security` |
| **Active** | yes |

### REG-407 — A rate limiter that trusted the one header a direct caller controls

| | |
|---|---|
| **Bug class** | `client-supplied-trust-boundary` |
| **Module** | `services/api/src/common/security/client-ip.ts`, `packages/config/client-ip.js` |
| **Bug record** | BUG-3115 |
| **Root cause** | `resolveClientIp` trusted forwarded headers as a boolean ("is any proxy in front at all") and, once trusted, always read the *leftmost* entry of `X-Forwarded-For` — correct only when nothing untrusted can ever write that position. The API is directly reachable, so an external caller writes it directly. The configured hop count (`resolveTrustProxySetting` already computed it) was discarded rather than used to index the one position a real trusted hop had actually appended to. |
| **Regression test** | `services/api/src/common/security/client-ip.spec.ts`, `services/api/src/common/guards/public-rate-limit.guard.spec.ts`, `services/api/src/common/interceptors/authenticated-rate-limit.interceptor.spec.ts` |
| **Scenario** | Two requests whose `X-Forwarded-For` differ only in the attacker-controlled prefix (`forged-identity-1, 203.0.113.7` vs `forged-identity-2, 203.0.113.7`) must resolve to the same client and share one rate-limit budget. A chain shorter than the configured trusted-hop count must resolve to neither the forged value nor the raw socket address. An authenticated user's write budget, once exhausted, must not throttle a different user or that same user's read budget. |
| **Proven to fail without the fix** | Reverting `readForwardedForClientIp` to `raw.split(',')[0]` makes "is not moved by how many fake entries a caller prepends" and "does not let a caller mint a fresh identity by varying the untrusted prefix" fail immediately — both then observe a different identity per request, which is the exploit. |
| **Note** | Closing this reopens BUG-0032's original coarseness for one specific, already-narrow scenario: visitors proxied through this product's own first-party Next.js apps behind Cloudflare can no longer be told apart per browser visitor, because Cloudflare/Render append the *relay's* address for that path too. Documented as an accepted, honest trade-off in BUG-3115 rather than hidden — the alternative was leaving a CONFIRMED forgery bypass live on a production payroll platform's login. |
| **Fixed** | 2026-09-11, branch `agent/cs-s5-security` |
| **Active** | yes |

### REG-408 — Two endpoint pairs where only one side of each enforced the rule

| | |
|---|---|
| **Bug class** | `duplicated-authorization-logic` |
| **Module** | `services/api/src/modules/roles`, `services/api/src/modules/employees` |
| **Bug record** | BUG-3241 |
| **Root cause** | Two pairs of endpoints, each pair gated by identical permission decorators, where only one side made the authorization decision. `PUT /roles/:roleId/permissions` granted any legacy key existing in the tenant while its sibling `/matrix` route enforced "not beyond your own effective access"; the employee profile CSV export resolved the record tenant-scoped and skipped the `OWN`/`TEAM`/`BUSINESS_UNIT` row-scope its sibling read path applies. Identical decorators are what hid both: `PermissionsGuard` proves the gate matches, never that the service behind it does. |
| **Regression test** | `services/api/src/modules/roles/roles.service.spec.ts` and `services/api/src/modules/employees/employees.service.spec.ts` |
| **Scenario** | An actor not holding `payslips.read-all` is refused when granting it through `updatePermissions`, `update` and `create` alike. `update` is *not* blocked when it leaves `permissionIds` untouched, so renaming a broader role somebody else built still works — the check guards widening, not editing. A caller whose effective employee access is `SELF` or `TEAM` is refused the profile export for an id outside that scope, matching what the profile read already refuses. Spies assert each call site actually invokes the shared method. |
| **Proven to fail without the fix** | Reverting `updatePermissions` to write the granted keys directly makes the escalation assertion pass the grant instead of throwing. Removing the `canViewEmployeeRecord` call from `exportProfile` returns the CSV for an out-of-scope id. |
| **Note** | The spy assertions matter more than the outcome assertions here. This defect's shape is a call site drifting away from a shared rule while still returning the right answer for whichever cases a test happens to cover, so a test that only checks outcomes cannot see the drift arrive. Sibling endpoints sharing a permission pair should share one enforcement method, not two copies of one. |
| **Fixed** | 2026-09-11 |
| **Active** | yes |

### REG-409 — A test one hop short, and the security boundary it made look wrong

| | |
|---|---|
| **Bug class** | `test-setup-misread-as-code-defect` |
| **Module** | `packages/config/client-ip.js`, `services/api/test/public-rate-limit.e2e-spec.ts` |
| **Bug record** | BUG-3254 |
| **Root cause** | `readForwardedForClientIp` accepts a forwarded chain only when it has strictly MORE entries than the trusted hop count, so every position it reads has a trusted hop's append to its right. The rate-limit e2e suite trusted one hop and sent a one-entry chain, which is correctly refused, so every caller resolved to the same fallback identity and the cross-address assertion failed. The guard was then misread as an off-by-one and relaxed — which reopens RATE-01, because the API is directly reachable (INF-06) and a caller bypassing Cloudflare produces a chain of exactly `hopCount` entries with their own value leftmost. |
| **Regression test** | `packages/config/client-ip.test.js`, run by `npm run test:client-ip`; and `services/api/src/common/security/client-ip.spec.ts`, which already existed and is what caught the relaxation |
| **Scenario** | A chain of exactly the hop count vouches for nothing — one entry at one hop, two at two — and neither the leftmost entry nor the socket address is substituted. A chain one longer resolves to the entry `hopCount` from the right, however much is prepended. Shorter chains, absent, blank and comma-only headers resolve to null. Array headers read the first value; IPv6 is unbracketed and de-ported; a missing, zero, negative or fractional hop count defaults to one, since zero would index past the end. |
| **Proven to fail without the fix** | Relaxing the guard to `entries.length < hops` fails `a chain of exactly the hop count vouches for nothing` immediately, and fails two assertions in the pre-existing API spec. Reverting the e2e helper to a one-entry chain fails the cross-address assertion. The two halves fail in opposite directions, which is the property that makes them worth keeping together. |
| **Note** | The transferable lesson is diagnostic, not technical: a red test was blamed on the code it exercises rather than on its own setup, and a security boundary was changed to make it pass. The boundary is only correct in light of a fact recorded elsewhere — that the service is reachable without its edge — and that fact was not consulted. When a guard looks like an off-by-one, the cheap check is whether a test is feeding it an unrealistic input. Note also that the library had no unit test of its own, so nothing stated the intent at the point of change; the module it sits beside had one that had never been wired into any script or job. |
| **Fixed** | 2026-09-11 |
| **Active** | yes |

### REG-410 — A fixture that read the clock twice and asserted the difference

| | |
|---|---|
| **Bug class** | `fixture-races-the-clock` |
| **Module** | `services/api/test` |
| **Bug record** | BUG-3263 |
| **Root cause** | `provisioning-queue.e2e-spec.ts` built seeded timestamps with `const minutesAgo = (n) => new Date(Date.now() - n * 60_000)`, calling it once per timestamp. A run seeded as `startedAt: minutesAgo(2880)` and `completedAt: minutesAgo(2875)` is meant to have taken exactly five minutes, but the two calls straddle real time, so the stored interval was five minutes plus however far the clock moved between two adjacent statements. `expect(elapsedMs).toBe(300000)` then saw 300001. |
| **Regression test** | `services/api/test/provisioning-queue.e2e-spec.ts` — structural rather than asserted: the fixture pins one base instant, so no path remains where a seeded interval can drift. Covered in practice by that suite’s existing elapsed-time assertions. |
| **Scenario** | Every interval a fixture seeds is exactly the interval it names, on any run. Assertions about a *live* run's elapsed time still compare a seeded `startedAt` against the real clock, which is why the stuck-run case stays a lower bound (`toBeGreaterThan(80 * 60_000)`) rather than becoming exact. |
| **Proven to fail without the fix** | Not deterministically — the window is one scheduler tick, which is what made it a flake rather than a failure. CI run `34550081262` hit it; three consecutive local runs did not. Restoring the per-call `Date.now()` restores the race. |
| **Note** | Two patterns, both general. A fixture helper that reads the clock per call is safe for assertions about absolute age and unsound for assertions about the difference between two seeded values — and a suite mixing both hides the problem, because a lower bound cannot be broken by a millisecond. Separately: validating a CI job locally means running the whole job. Running single specs against a bare migrated database reported 66 failures in four suites that CI passes, because the job runs `verify-database`, `seed:demo` and `seed:admin` first. The reproduction includes the parts that are not tests. |
| **Fixed** | 2026-09-11 |
| **Active** | yes |

### REG-411 — An externally hosted release could not carry the one digest its own update feed required

| | |
|---|---|
| **Bug class** | `dto-shaped-around-one-of-two-paths` |
| **Module** | `services/api/src/modules/app-releases` |
| **Bug record** | BUG-2888 |
| **Root cause** | `PublishReleaseDto` was shaped around the storage-upload path, where the server computes `checksumSha512` itself from bytes it just received (`release-publisher.service.ts`). `externalUrl` was added later as an alternative artefact source without extending the DTO to carry the metadata the server could no longer compute for itself — and `forbidNonWhitelisted` meant a caller sending the field outright got a 400 rather than a silent drop. `update-feed.service.ts` selects only `checksumSha512: { not: null }`, so a release published this way was accepted, listed and downloadable, and permanently and silently absent from the one thing releases exist to do: reach the fleet through auto-update. |
| **Regression test** | `services/api/src/modules/app-releases/app-release.service.spec.ts` |
| **QA scenario** | QA-DEPLOY-024 |
| **Scenario** | Publish a STABLE AGENT_DESKTOP release with `externalUrl` and a valid `checksumSha512`: it must appear in `GET /app-releases/feed/AGENT_DESKTOP/latest.yml` with that digest. Publish the same shape with no `checksumSha512`: the publish route must refuse it (`RELEASE_SHA512_REQUIRED`) rather than accept a release the feed can never serve. A BETA release, or a release for a different app, needs no `checksumSha512`. A metadata-only republish of an existing release must not clobber its stored digest with `null`. |
| **Proven to fail without the fix** | Before the fix there was no field to submit a checksumSha512 through — `class-validator`'s `forbidNonWhitelisted` rejected the request outright, so the failure was at the transport boundary, not inside business logic. Reproduced against production 2026-09-09: `AGENT_DESKTOP 1.0.0` published with `externalUrl` and a SHA-256; the catalogue and download both worked, `GET .../feed/AGENT_DESKTOP/latest.yml` returned 404. |
| **Note** | Two things generalise. **A DTO is a claim about which paths exist, not just which fields are optional** — this one was complete for the path it was designed around and quietly excluded the one added afterwards, and `forbidNonWhitelisted` turned that omission into an immediate, visible 400 for the field itself while leaving the actual gap (an unreachable update feed) silent. **Silence in the direction that matters is worse than a loud failure in the direction that doesn't** — the release LOOKED fully functional (listed, downloadable) while being permanently broken in the one dimension nobody was watching, until a second version shipped and an operator went looking for why fleets did not move. |
| **Fixed** | 2026-09-11, branch `agent/cs-s6-triaged` |
| **Active** | yes |

### REG-412 — Formatting state held outside React, and therefore invisible to the server

| | |
|---|---|
| **Bug class** | `hydration-mismatch` |
| **Module** | `apps/web/app/(authenticated)/settings/notifications` |
| **Bug record** | BUG-3316 |
| **Root cause** | `formatDateTime` read its timezone and locale from a module-level variable in `lib/formatting-context.ts`, installed by `setDefaultFormattingContext` inside a `useEffect`. Effects do not run during server rendering, so the server formatted in the UTC fallback while the client — on any navigation after that effect had run once — formatted in the tenant's timezone. Two strings for one text node is React #418, and the tree is torn down. Anything held outside React's tree cannot be consistent across hydration by construction. |
| **Regression test** | `apps/web/app/(authenticated)/settings/notifications/_components/notification-formatting.spec.ts` |
| **Scenario** | Navigate *within the app* to Settings → Notifications → Email Providers or Templates, as a tenant whose timezone is not UTC. The Updated column shows tenant-local time and hydration completes with no error dialog. A hard reload is not a valid check: effects run after hydration, so both renders use the fallback and the bug cannot appear. |
| **Proven to fail without the fix** | Reported from production with client error log `client_1789128436221_hif8q6ab6j8` on commit `ab566d22`. Reverting either `formatDateTime` call to omit its context restores it. |
| **Note** | Two lessons. First, an optional parameter that selects module-level state is a trap — omitting it is silent and looks correct, so the doc comment now says the parameter is optional only in signature. Second, the `useMemo` dependency mattered as much as the fix: the columns memo closes over `formatting`, so without adding it the correction would have applied on first paint and never again — a correct change that does nothing, which is worse than no change because it reads as done. |
| **Fixed** | 2026-09-11 |
| **Active** | yes |

### REG-413 — A per-seat price rendered as the whole charge, with no total for the seat count entered

| | |
|---|---|
| **Bug class** | `quoted-price-omits-quantity-multiplier` |
| **Module** | `apps/web/app/(authenticated)/settings/billing` |
| **Bug record** | BUG-3330 |
| **Root cause** | The Plans screen rendered a `PER_SEAT` price's `unitAmount` with only a `/ month` or `/ year` suffix — no mention of "seat" — next to a "Seats to purchase" field that was read only at checkout submission, never in the card. A buyer reading "PKR 300.00 / month" and entering 25 seats was billed `300 x 25`, with nothing on screen ever showing that multiplication. Checkout also clamped an out-of-bounds seat count with `Math.max`/`Math.min` before submitting, so a rejected count was silently substituted rather than refused. |
| **Regression test** | `apps/web/app/(authenticated)/settings/billing/_lib/seat-pricing.spec.ts` — mirrors the fixture values from the server's own `services/api/src/modules/billing/billing-seat-pricing.spec.ts` so both suites assert the same rule. |
| **Scenario** | A `PER_SEAT` price at N seats renders the word "seat" in its interval suffix and shows an order summary whose total equals `unitAmount x resolveBillableSeats(price, seats)`. A seat count outside `minimumSeats`/`maximumSeats` is refused with the bound stated, not silently clamped and submitted. |
| **Proven to fail without the fix** | Reverting `formatPriceQualifier` to the plain `/ month` suffix, or reverting `createCheckoutSession` to `Math.max`/`Math.min` clamping, restores the behaviour BUG-3330 measured live on `dijipeople-demo` (PKR 300.00/month rendered unchanged at 25 seats). |
| **Note** | No seat-quote endpoint exists on the API yet (`calculateSeatPricing` is written and unit-tested server-side but not exposed over HTTP), so the frontend mirrors the rule rather than calling it — flagged with a `TODO(BUG-3330)` in `seat-pricing.ts` for the API stream, since this exact rule was already implemented twice on the server and the two copies disagreed once (see the comment above `resolveBillableSeats` there). |
| **Fixed** | 2026-09-12, branch `agent/r-s1-billing-web` |
| **Active** | yes |

### REG-414 — Two plan cards with different feature counts rendered the same eight bullets

| | |
|---|---|
| **Bug class** | `fixed-truncation-hides-the-differentiator` |
| **Module** | `apps/web/app/(authenticated)/settings/billing` |
| **Bug record** | BUG-3332 |
| **Root cause** | Each plan card sorted its enabled features by catalog order and cut with `.slice(0, 8)`. The catalog orders Payroll & Finance last, so Payroll — the one feature that actually distinguishes Enterprise from Growth — was always the first thing cut. Growth (14 features) and Enterprise (16 features) shared their first eight in catalog order and rendered identical bullet lists at prices 64% apart. |
| **Regression test** | `apps/web/app/(authenticated)/settings/billing/_lib/plan-presentation.spec.ts` |
| **Scenario** | Given two plans whose feature sets differ, `rankPlanFeatures` ranks the features the cheaper adjacent plan lacks ahead of the ones it shares, so their top-N truncated lists are never identical. A truncated card shows a counted, clickable "and N more" linking to the full comparison. |
| **Proven to fail without the fix** | Reverting to catalog-order `.slice(0, 8)` reproduces the original defect: `rankPlanFeatures`'s "two plans whose feature sets differ never rank to the same truncated list" test fails when the differentiator-first reordering is removed. |
| **Note** | A fixed-height card design met a catalog that grew past it, and the truncation rule (position in a shared catalog order) had no relationship to what a comparison exists to show (what is different). Ranking by "not in the cheaper plan" rather than by catalog position is the general fix for any bounded list built from a superset catalog. |
| **Fixed** | 2026-09-12, branch `agent/r-s1-billing-web` |
| **Active** | yes |

### REG-415 — A comparison table split into one `<table>` per category could not keep its columns aligned

| | |
|---|---|
| **Bug class** | `grid-item-missing-min-width-zero` |
| **Module** | `apps/web/app/(authenticated)/settings/billing` |
| **Bug record** | BUG-3335 |
| **Root cause** | Two independent defects on one screen. First, the plan card grid was `xl:grid-cols-3` with no `sm:`/`lg:` step, so it stacked to one column for the entire 640-1279px range. Second, the feature comparison was six independent `<table>` elements (one per category), each auto-sizing its own columns in its own `overflow-x-auto` wrapper — with nothing tying the column widths together, the same plan landed at a different horizontal offset in every category block. The page also overflowed horizontally at 390px: this component's top-level content `<div>` is a grid item of `SettingsLayout`'s `grid-cols-[minmax(0,1fr)]` track with no `min-w-0` of its own, and (per `settings-table-containment.spec.ts`'s own note on this exact pattern) a `minmax(0,1fr)` track does not by itself constrain a grid item that has no `min-w-0` — the item's automatic minimum size is still its content's size. |
| **Regression test** | `apps/web/app/(authenticated)/settings/billing/_components/billing-settings-client-containment.spec.ts` |
| **Scenario** | The plan card grid renders 2 columns from 640px and 3 from 1024px. The feature comparison is one table with one `colgroup`, so every plan's column has the same left offset in every category block, inside one scroller with a sticky header. |
| **Proven to fail without the fix** | Reverting the grid class to `xl:grid-cols-3` or reverting the comparison to per-category tables fails the containment spec's structural assertions directly. |
| **Note** | The test is source-level: it pins the sm and lg grid breakpoints, the root min-w-0, the single table, and the overflow wrapper. `apps/web` has no jsdom, so document.scrollWidth itself is not asserted — see the bug record's QA Retest note for what a live-browser pass still has to check. This is the same containment lesson as BUG-1960, recurring in a different screen: min-w-0 has to be applied at every layer between a wide child and the constrained grid track, not only on the child's own wrapper. Worth checking any new settings screen against that checklist before it ships, rather than after a phone-width report. |
| **Fixed** | 2026-09-12, branch `agent/r-s1-billing-web` |
| **Active** | yes |

### REG-416 — Every primary action on the subscription screens painted the tenant's text colour instead of its brand colour

| | |
|---|---|
| **Bug class** | `hardcoded-fill-ignores-theme-token` |
| **Module** | `apps/web/app/(authenticated)/settings/billing`, `apps/web/app/(authenticated)/settings/subscription` |
| **Bug record** | BUG-3345 |
| **Root cause** | `BillingSettingsClient` filled five primary surfaces with `bg-foreground` — `--foreground` resolves to `--brand-text`, the tenant's body-copy colour, not `--accent` (`--brand-primary`, the tenant's actual brand colour). A sixth instance was found during the fix, outside the file the bug record named: `settings/subscription/cancel/page.tsx`'s "Back to plans" link. The component also hand-rolled `EmptyState`, `StatusChip`, `SegmentedControl` and `FeatureBadge` instead of using the shared UI kit already present at `apps/web/app/components/ui/`. |
| **Regression test** | `apps/web/app/(authenticated)/settings/billing/_components/billing-settings-client-brand-color.spec.ts` |
| **Scenario** | No subscription screen fills a primary action with `bg-foreground`. Changing a tenant's `--brand-primary` changes the colour of every primary action on `/settings/subscription/{overview,plans,billing-history,cancel}`. |
| **Proven to fail without the fix** | Reintroducing any `bg-foreground` fill in either file fails the static check immediately; this is the same one-line-regex check the original bug record proposed and that would have caught the defect on its first commit. |
| **Note** | The test is a cheap static check, as the bug record's own Regression Coverage section suggested: it asserts neither file contains the body-text fill class, and that the component imports the shared Button. It was mutation-tested at integration — reintroducing the fill in the cancel page turns it red, so it is not a negative assertion that passes vacuously. The record's own count (five) undercounted by one; a sixth instance existed in a file the count-by-inspection missed, found only once a second file on the same user flow was checked deliberately. When a defect is described as "N instances in file X", grep the surrounding flow's other files before treating N as complete. |
| **Fixed** | 2026-09-12, branch `agent/r-s1-billing-web` |
| **Active** | yes |

### REG-417 — A failed data load was indistinguishable from a permissions refusal

| | |
|---|---|
| **Bug class** | `wrong-failure-state-reused` |
| **Module** | `apps/web/app/(authenticated)/settings/subscription` |
| **Bug record** | BUG-3336 |
| **Root cause** | Three compounding gaps on one route. First, neither `settings/subscription/` nor `settings/billing/` had a `loading.tsx` or `error.tsx`, so navigating there showed the previous screen, unchanged, until three server-side API calls all returned. Second, `SubscriptionSettingsPage` rendered `AccessDeniedState` — the same component used for a genuine role refusal — whenever `loadSubscriptionSettingsData` caught a request error, so a transient 500 or timeout looked identical to "you are not allowed here" and offered no retry. Third, the UI gate was `hasElevatedTenantRole(user?.roleKeys)`, a helper `AGENTS.md` names specifically as a guard bypass, while the API requires the `billing.view` permission plus a `TENANT_ADMINISTRATION:read` matrix privilege — so a user holding the permission but not an elevated role was refused by the UI although the API would have served them. |
| **Regression test** | `apps/web/app/(authenticated)/settings/subscription/_components/subscription-settings-page.spec.ts` |
| **Scenario** | `loading.tsx` and `error.tsx` exist at the subscription route segment. A failed data load (`subscriptionData.ok === false`) renders `LoadFailureState`, never `AccessDeniedState`; the permission refusal branch still renders `AccessDeniedState`. The page gate calls `hasSettingsPermission` with `PERMISSION_KEYS.BILLING_VIEW`, not the elevated-role helper. `/billing/invoices` is requested only when `activeView === "billing-history"`. |
| **Proven to fail without the fix** | Reverting the `!subscriptionData.ok` branch to `AccessDeniedState`, or reverting the gate to the elevated-role helper, fails this spec's assertions directly; there was no executable check for either before this record. |
| **Note** | `hasSettingsPermission` is not full parity with the API's matrix privilege — no entity-key mirror for `TENANT_ADMINISTRATION` exists anywhere in `apps/web` yet, on this screen or any other — but it is the same gate every other settings screen in this app already uses, and it closes the specific gap this record measured (permission granted, elevated role absent) without inventing a new pattern for one screen. |
| **Fixed** | 2026-09-12, branch `agent/r-s1-billing-web` |
| **Active** | yes |

### REG-418 — Admin console's two lookup controls carried BUG-1956's nested-interactive listbox

| | |
|---|---|
| **Bug class** | `declared-but-unwired-control` |
| **Module** | `apps/admin` shared form controls, runtime form |
| **Bug record** | BUG-3377 |
| **Root cause** | BUG-1956 fixed `apps/web/app/components/ui/form-control.tsx`'s composite controls and never looked at `apps/admin`, which maintains its own copies. `LookupControl` (`app/_components/ui/form-control.tsx`) and `SearchableSelect` (`app/_components/runtime/runtime-form.tsx`) both rendered role="option" on focusable button elements inside a role="listbox" — the nested-interactive violation — and neither set aria-activedescendant. `LookupControl` additionally had zero key handlers of any kind, so it could be opened only with a pointer and its options could never be reached from the keyboard; its clear affordance was a span with role="button" and tabIndex={-1} nested inside the trigger button, both invalid HTML and permanently outside the tab order. |
| **Regression test** | `apps/admin/lib/a11y/listbox-navigation.spec.ts`, `apps/admin/lib/runtime/lookup-listbox-semantics.spec.ts` |
| **Scenario** | Movement is a pure function, mirroring apps/web's: arrows wrap, Home and End jump, a non-movement key yields nothing, an empty list yields no index, aria-activedescendant resolves to undefined rather than an id naming no element. Over the source, for both admin controls: a listbox for each combobox, an option role and a selected state for each with none of them a button, aria-activedescendant present, aria-controls only while the popup exists, movement routed through the shared resolver, Escape closes the popup. LookupControl additionally: no role="button" span and no tabIndex={-1} remain, and its trigger is no longer a button (so a real button clear control can sit inside it without producing invalid HTML). |
| **Proven to fail without the fix** | Modelled directly on apps/web's BUG-1956 regression, which is mutation-tested; the admin listbox-semantics spec asserts the identical shape (no button inside role="listbox", aria-activedescendant present) against the post-fix source. |
| **Note** | Two implementations, one fix, ported rather than reinvented: `apps/admin/lib/a11y/listbox-navigation.ts` is a duplicate of `apps/web/lib/a11y/listbox-navigation.ts` because the two apps share no UI package for this (root `AGENTS.md`: `packages/` holds exactly four workspaces). `LookupControl`'s trigger changed from a button to a `div role="combobox"` specifically so the clear control could become a real sibling button — a button may not contain another interactive element, which is why the old clear affordance was a non-button in the first place. `SearchableSelect`'s activeIndex clamp is derived during render rather than set in a `useEffect`, after `react-hooks/set-state-in-effect` flagged the direct-port version of the pattern already in `apps/web`'s (differently structured) equivalent. |
| **Fixed** | 2026-09-12, branch `agent/r-s6-lookups` |
| **Active** | yes |

### REG-419 — A tenant's Light default was never in reach of the frame that needed it

| | |
|---|---|
| **Bug class** | `assertion-without-a-check` |
| **Module** | `apps/web` |
| **Bug record** | BUG-3373 |
| **Root cause** | The pre-paint bootstrap script in `apps/web/app/layout.tsx` resolved the theme from `localStorage` and `matchMedia` only — a static string with no interpolation, so no tenant value could ever reach it. The tenant default was fetched server-side in the same layout, and used only to build CSS colour variables, never to decide `data-theme`. Two mechanisms decided the same attribute from disjoint inputs, and disagreed on every dark-preferring machine visiting a Light tenant. `apps/admin` had already closed this exact gap for its own (user-scoped, not tenant-scoped) preference under REG-198/REG-251; this is the tenant-product instance of the same class. |
| **Regression test** | `apps/web/lib/theme-precedence.spec.ts` |
| **Scenario** | With `prefers-color-scheme: dark`, no stored theme choice, and a tenant default of Light, `data-theme` is `light` in the server-rendered HTML and at every sample point during load — never `dark`, even for one frame. An explicit in-app choice of Dark, mirrored into the `dp-web-theme` cookie by `storeThemeChoice`, still produces `data-theme="dark"` in the first painted frame. A tenant default of System still follows the OS, resolved by the bootstrap script's `matchMedia` call, seeded from the `data-tenant-theme` attribute the layout now stamps server-side rather than from a bare guess. |
| **Proven to fail without the fix** | `resolveThemePrecedence(null, "light")` was unreachable from the server before this change — there was no code path that called it with a server-known tenant default, so `apps/web/app/layout.tsx` had no way to stamp anything but the operating system's guess for a first-time visitor. |
| **Note** | The cookie is a rendering hint, not a decision — precedence is still resolved by `resolveThemePrecedence` (explicit choice → tenant default → device), pulled out as one pure function so the client's DOM-based `effectiveThemeChoice()` and the server's cookie-based resolution cannot drift into two answers. The bootstrap script also migrates a pre-fix, cookie-less `localStorage` choice into the cookie on first run, so a user who chose Dark before this shipped is not silently reset to the tenant default until they happen to reopen the toggle. |
| **Fixed** | 2026-09-12 |
| **Active** | yes |

### REG-420 — Two authorization models for one settings section, and a redirect where a refusal belonged

| | |
|---|---|
| **Bug class** | `divergent-duplicate-guard` |
| **Module** | `apps/web` settings, `customization` |
| **Bug record** | BUG-3374 |
| **Root cause** | `requireCustomizationAccess` in the Customization section's layout gated on role membership (`GLOBAL_ADMIN`/`SYSTEM_CUSTOMIZER` only), while the navigation catalog and every page beneath the layout gated on the `customization.read` permission through `requireSettingsPermissions`/`hasAnySettingsPermission` (which also accepts `SYSTEM_ADMIN` and any user holding the permission outright). The layout ran first, so its stricter, disagreeing rule denied a user every page underneath it would have allowed — reproduced against the workspace owner, who held the permission but neither role. The layout's response to a denial was `redirect()` to a hardcoded legacy `/settings/access/roles` path, which a `next.config.ts` rewrite then forwarded to the real Roles URL, where Roles resolved and appended its own default `?viewId=` — three unrelated mechanisms composing into one baffling, silent destination. |
| **Regression test** | `apps/web/app/(authenticated)/settings/_lib/require-settings-permission.spec.ts` |
| **Scenario** | A user holding `customization.read` but neither administrator role — the workspace-owner case as reproduced live — reaches `/settings/customization` and its twelve child routes without redirection. A user holding neither the permission nor either role sees `AccessDeniedState` rendered in place at the URL they requested, not a redirect to Roles. `GLOBAL_ADMIN`, `SYSTEM_CUSTOMIZER` and `SYSTEM_ADMIN` are all still admitted with no explicit permission grant, matching what every page under the section already assumed. |
| **Proven to fail without the fix** | The old `hasCustomizationAdministratorRole(user) && hasAnyPermission(...)` gate denied a `customization.read`-only user outright; the new `requireCustomizationAccess` (`hasAnySettingsPermission` — the same function `requireSettingsPermissions` already used) admits the identical fixture. |
| **Note** | **Pick one authorization model, not a matching pair.** The fix folds the layout's gate into the exact function the pages already called through, rather than tuning the layout's own role set until it happened to agree — a second, hand-synchronised copy of the same rule is the shape of the defect this class is named for, and would drift again the next time either side's permission set changed alone. The redirect fallback (`fallbackHref`) and the dependence on `next.config.ts`'s legacy `/settings/access/roles` rewrite were removed from this call path entirely, rather than pointed somewhere less wrong — that rewrite still exists for its other, legitimate callers. |
| **Fixed** | 2026-09-12 |
| **Active** | yes |

### REG-421 — A measurement copy that was invisible and still tabbable, and a tab strip with no tab semantics

| | |
|---|---|
| **Bug class** | `aria-hidden-still-focusable` |
| **Module** | `apps/web` runtime record pages |
| **Bug record** | BUG-3378 |
| **Root cause** | `responsive-runtime-tabs.tsx` renders an off-screen, zero-opacity copy of every tab purely to measure its width before deciding how many fit. That copy was marked `aria-hidden="true"`, which tells assistive technology to skip it but does nothing to the tab order — its buttons stayed thirteen live, invisible keyboard stops. Separately, the *visible* strip was built from plain `button`s with no `role="tab"`, `role="tablist"` or `role="tabpanel"` anywhere, so a screen reader had no way to announce it as a tab widget at all. |
| **Regression test** | `apps/web/app/components/runtime/responsive-runtime-tabs.spec.ts` |
| **Scenario** | The measurement copy contains no focusable element (`inert` removes it from focus the same way `aria-hidden` already removed it from the accessibility tree). The visible strip exposes one `tablist`, one `tab` per visible tab with `aria-selected` and `aria-controls`, and a `tabpanel` with `aria-labelledby` pointing at the selected tab — ids shared between `responsive-runtime-tabs.tsx` and `runtime-metadata-form-renderer.tsx` via `getResponsiveTabId`/`getResponsiveTabPanelId` rather than reconstructed on each side. Roving `tabindex` makes only the selected tab a page-level Tab stop; `ArrowLeft`/`ArrowRight`/`Home`/`End` move and reselect between the others, skipping disabled tabs, with the movement math (`resolveNextTabIndex`) exercised directly since `apps/web`'s jest has no jsdom to render against. The More menu is unaffected and stays reachable by ordinary Tab order after the strip. |
| **Proven to fail without the fix** | `apps/admin`'s equivalent structural check (`console-theme.spec.ts`) established the pattern of reading source directly for what a jsdom-less suite otherwise could not catch; the same technique here asserts `inert` is present on the measurement block and that the visible strip's roles are exactly the ones the fix adds, so reverting either half fails the corresponding assertion by name. |
| **Note** | This shell is what [[ITEM-0167]] proposes propagating to every other record page, so the fix had to be complete rather than merely quieter: **`inert`, not only `tabIndex={-1}` on each child**, because a future control added to the measurement copy without remembering the individual override would silently reopen the same defect, and `inert` cannot be forgotten one field at a time. |
| **Fixed** | 2026-09-12 |
| **Active** | yes |

### REG-422 — A section and its self-titling widget both insisted on naming the same control

| | |
|---|---|
| **Bug class** | `flag-honoured-in-one-branch` |
| **Module** | `apps/web` runtime record pages |
| **Bug record** | BUG-3412 |
| **Root cause** | `section.labelVisible` exists on `FormSectionMetadata` for exactly one reason — suppressing a section's own heading when its only content already draws one — and `runtime-metadata-form-renderer.tsx` honoured it in exactly one of the three branches that render a section heading (`CustomizationFormRenderer`'s, which serves a different, unrelated form type). The two branches that actually serve entity record pages either ignored it outright or guarded only on `section.label` being present. The employee record's Profile, Timeline and Reporting Hierarchy sections all have `fields: []` and a single self-titling system widget as their only content, so all three printed their name twice; the profile pair used two different words for it ("Profile Image" from the section, "Profile Photo" — rendered uppercase — from the widget). |
| **Regression test** | `apps/web/app/components/metadata/runtime-metadata-form-renderer.labelvisible.spec.ts`, `apps/web/lib/runtime/modules/employee-metadata.adapter.labelvisible.spec.ts` |
| **Scenario** | `section.labelVisible !== false` is honoured in all three heading-rendering branches (asserted by counting occurrences in source, since `apps/web`'s jest cannot render the component). The four employee sections whose only content is a self-titling system widget (`profile-image`, `timeline`, `reporting-hierarchy`, and `agent-desktop` — found while applying the same rule, though outside the bug's original count since the Agent tab is not the default tab) all carry `labelVisible: false`. The profile control has one name, "Profile Photo", used by both the section metadata and the widget (`runtime-profile-image-card.tsx`). A section with no self-titling widget (`basic-information`) is untouched. |
| **Proven to fail without the fix** | Before this change, `mapEmployeeForms([])`'s `profile-image` section carried `label: "Profile Image"` with no `labelVisible` field at all — `FormSectionMetadata` did not declare one — so the flag this bug's fix depends on could not have existed on the object being rendered. |
| **Note** | **One rule, not a per-section patch.** The fix is the general mechanism (honour the flag everywhere a heading is drawn) plus data (set the flag on the sections that need it) — a per-section conditional inside the renderer would have fixed exactly the three sections named in the bug report and nothing found afterward, which is how `agent-desktop` would have stayed broken. This repo's own knowledge base separately flags a `replace(..., 1)`-style edit landing on the wrong one of two near-identical lines as a known failure mode for exactly this kind of change; the regression test asserts an occurrence *count* across the file rather than trusting a single substring match to have landed in the right branch. |
| **Fixed** | 2026-09-12 |
| **Active** | yes |

### REG-423 — Tenant plan listing and checkout ignored PlanPrice publication status and market

| | |
|---|---|
| **Bug class** | `divergent-duplicate-guard` |
| **Module** | `services/api/src/modules/billing` |
| **Bug record** | BUG-3334, BUG-3333 |
| **Root cause** | `resolveCommercialOffer` (used by `/public/commercial-config`) correctly gated a price on its own `publicationStatus` and `marketId`, but `BillingService.getPublicPlans` and every tenant checkout guard (`createCheckoutSession`, `startPublicOnboarding`, `createPublicSubscriptionCheckout`) tested only `plan.publicationStatus` — the plan's gate, never the price's own. A DRAFT or unscoped price on a PUBLISHED plan was listed and buyable, and a tenant could buy a price scoped to a market other than its own by posting the id directly, because nothing on the authenticated path compared the price's market to the tenant's at all. |
| **Regression test** | `services/api/src/modules/billing/services/billing-price-market-scoping.spec.ts` |
| **Scenario** | A DRAFT `PlanPrice` on a PUBLISHED plan never appears in `GET /billing/plans` (tenant or anonymous). `POST /billing/checkout-sessions` refuses a DRAFT price, an unscoped (`marketId: null`) price, and a price scoped to a market other than the tenant's own — all with the same `BILLING_PLAN_PRICE_UNAVAILABLE` code, never confirming which precondition failed. The same fixtures fed to `isPriceCurrentlySellable` and to `resolveCommercialOffer` agree on every case. |
| **Fixed** | 2026-09-12, branch `agent/r-s2-billing-api` |
| **Active** | yes |

### REG-424 — An entitlement override could never grant a feature key missing from the plan's own rows

| | |
|---|---|
| **Bug class** | `divergent-duplicate-guard` |
| **Module** | `services/api/src/common/security` |
| **Bug record** | BUG-3350 |
| **Root cause** | `TenantEntitlementService.load()` (the request-path guard) built its `enabledKeys` set by iterating `subscription.plan.features` — the plan's own `PlanFeature` rows — while `FeatureAccessService.getResolvedTenantFeatures()` (the platform-admin screen) iterated the full `TENANT_FEATURE_DEFINITIONS` catalogue, defaulting a missing row to `isIncludedInPlan: false`. `commercial-bootstrap.ts`'s `reconcilePlanFeatures` never writes a disabled row for a feature a plan excludes, so a plan like Starter has no `payroll` row at all — meaning the guard's loop would never have considered `payroll` for a Starter tenant regardless of any override, silently defeating the BUG-3350 grandfathering mechanism before it could ever take effect. The two services had quietly diverged on "which keys to consider" the same way `divergent-duplicate-guard` describes for a rule's content. |
| **Regression test** | `services/api/src/common/security/tenant-entitlement.service.spec.ts` |
| **Scenario** | A tenant whose plan has no `PlanFeature` row at all for a given key (not merely a disabled one) still resolves that key from a `CUSTOM`-sourced `TenantFeature` override when one exists, and still resolves it as not entitled when none does — proving the guard now considers every catalogue key, not only the ones the plan happens to have a row for. |
| **Fixed** | 2026-09-12, branch `agent/r-s2-billing-api` |
| **Active** | yes |

### REG-425 — `PlanChangeService.applyDueChanges` had no caller in the running application

| | |
|---|---|
| **Bug class** | `orphaned-scheduled-job` |
| **Module** | `services/api/src/modules/billing` |
| **Bug record** | BUG-3331 |
| **Root cause** | The exact BUG-2618 shape recurring in the same module: `applyDueChanges()` was written, exercised by an e2e test that calls it directly, and nothing in the running application ever invoked it — no scheduler, no worker, no cron. A scheduled DOWNGRADE (the entire point of the increase-is-immediate/decrease-waits-for-renewal asymmetry the service documents) would sit `SCHEDULED` in `PlanChangeRequest` forever, past its `effectiveAt`, never applied, and Stripe would keep charging the old price indefinitely. |
| **Regression test** | `services/api/src/modules/billing/services/subscription-change-sweeper.worker.spec.ts` |
| **Scenario** | Boot `BillingModule` with `SUBSCRIPTION_CHANGE_SWEEPER_ENABLED=true`: a `SubscriptionChangeSweeperWorker` provider starts an unref'd interval and its `tick()` calls `PlanChangeService.applyDueChanges()` on its own, with no test invoking the service directly. With the flag unset or `false`, no timer starts. A tick that receives a rejected promise logs and returns rather than throwing, so a transient database or Stripe fault cannot take the process down or stop the next tick. |
| **Fixed** | 2026-09-12, branch `agent/r-s2-billing-api` |
| **Active** | yes |

### REG-440 — A tenant with no security settings row got the most restrictive session policy by accident

| | |
|---|---|
| **Bug class** | `absent-config-defaults-to-most-restrictive` |
| **Module** | `services/api/src/modules/auth`, `services/api/src/common/security` |
| **Bug record** | BUG-3355 |
| **QA scenario** | QA-AUTH-011 |
| **Root cause** | `persistRefreshToken` read `setting?.value === true` for `allowMultipleActiveSessions`, so an absent `TenantSetting` row — every tenant that had never visited Security & Access — meant "single session only". Signing in on a second device silently revoked the first session's refresh token, and the displaced browser was never told why. |
| **Regression test** | `services/api/src/modules/auth/auth-session-lifecycle.spec.ts` |
| **Scenario** | A tenant with zero `security` settings rows signs in twice on `web`: the first session's refresh token is left live. The same tenant with `allowMultipleActiveSessions: false` set explicitly: the first session is revoked. Set to `true` explicitly: left live. |
| **Proven to fail without the fix** | Reverting the default in `TenantAuthPolicyService.resolveEffectivePolicy` from `true` to `false` (matching `setting?.value === true`) fails the "no settings row" case in the regression test. |
| **Note** | The owner's decision — concurrent sessions allowed by default — is recorded as ADR-0010. `setting?.value === true` was a reasonable default for a *permission* (absent means not granted) and the wrong one for a *session policy*, because the restrictive reading here silently destroyed work in progress on a device the acting session could not see, rather than merely denying an action. |
| **Fixed** | 2026-09-12, branch `agent/r-s3-auth` |
| **Active** | yes |

### REG-441 — A revoked session was reported to the user as a missing access token, with no server-side record

| | |
|---|---|
| **Bug class** | `discarded-failure-reason` |
| **Module** | `apps/web/lib` |
| **Bug record** | BUG-3356 |
| **QA scenario** | QA-AUTH-012 |
| **Root cause** | `apiRequest` looked for the access cookie; if absent, it attempted a refresh, and — whether that refresh succeeded or failed — fell through to `fetch` the originally requested path regardless, with no Authorization header when the refresh had failed. The API answered correctly with `401 AUTH_TOKEN_MISSING`, a code deliberately kept off the incident queue for genuinely anonymous callers, so a session that had actually been revoked or expired produced a misleading message and no record an operator could find under the reference id the user was shown. |
| **Regression test** | `apps/web/lib/server-api.spec.ts` |
| **Scenario** | `apiRequest` with no access cookie and a refresh call that fails with `401 SESSION_REVOKED`: the originally requested path is never fetched, and the returned response carries `SESSION_REVOKED` (and the refresh call's own `traceId`), not `AUTH_TOKEN_MISSING`. With no refresh token at all: still no fetch to the target path. With `includeAuth: false`: the anonymous request proceeds exactly as before. |
| **Proven to fail without the fix** | Removing the pre-flight check in `apiRequest` (restoring the fall-through to `fetch` regardless of whether a token was obtained) fails every case in the regression test except the `includeAuth: false` one. |
| **Note** | The client already knew the request could not be authenticated; sending it anyway asked the API to explain a problem the client had already diagnosed, and downgraded every session failure into the one code the platform had agreed to treat as routine ([[BUG-2465]]). This was also a dependency of [[BUG-3355]]'s third acceptance criterion — the displaced browser had to be told a session ended, not fail blankly. |
| **Fixed** | 2026-09-12, branch `agent/r-s3-auth` |
| **Active** | yes |

### REG-442 — A remembered session was shortened to fifteen minutes on the first middleware refresh

| | |
|---|---|
| **Bug class** | `duplicated-policy-logic` |
| **Module** | `apps/web` |
| **Bug record** | BUG-3357 |
| **QA scenario** | QA-AUTH-013 |
| **Root cause** | Three places wrote the access/refresh/session cookies. The sign-in route and `lib/server-api.ts` both read the lifetimes (`rememberMe`, `accessTokenExpiresIn`, `refreshTokenExpiresIn`) the API actually returned; `proxy.ts`'s `continueWithRefreshedTokens` used a hardcoded `maxAge: 15 * 60` for the access cookie and an independently-resolved environment variable for the refresh cookie, neither tied to the session in hand or to Remember me. |
| **Regression test** | `apps/web/lib/auth-session-cookies.spec.ts`, `apps/web/proxy.spec.ts` |
| **Scenario** | A remembered refresh response with distinct `accessTokenExpiresIn`/`refreshTokenExpiresIn` produces cookies whose `maxAge` match those values through all three writers. A non-remembered response produces cookies with no `maxAge` (a browser-session cookie) through all three. |
| **Proven to fail without the fix** | Restoring the literal `maxAge: 15 * 60` in `proxy.ts` fails the `apps/web/proxy.spec.ts` assertion that a 30-minute remembered access cookie is not 900 seconds. |
| **Note** | `apps/web/lib/auth-session-cookies.ts`'s `buildAuthSessionCookies` is now the one function all three writers call, so a fourth cookie-writing call site cannot reintroduce this by construction — it would have to skip the shared helper outright, which is visible in review rather than a one-line literal buried in options. |
| **Fixed** | 2026-09-12, branch `agent/r-s3-auth` |
| **Active** | yes |

### REG-443 — A Server Component render could revoke its own refresh token and never persist the successor

| | |
|---|---|
| **Bug class** | `unrecoverable-side-effect-before-capability-check` |
| **Module** | `apps/web/lib` |
| **Bug record** | BUG-3358 |
| **QA scenario** | QA-AUTH-014 |
| **Root cause** | `apiRequest` refreshed whenever the access cookie was missing, then called `persistRefreshedAuthCookies`, whose `try/catch` silently discarded the failure when cookies could not be written — the case for every Server Component render. With refresh-token rotation enabled (the default and the production setting), the refresh had already revoked the presented token before the write was attempted, so the render succeeded while the session died with nothing recording it. |
| **Regression test** | `apps/web/lib/server-api.spec.ts` |
| **Scenario** | `apiRequest` with a `next/headers` cookie store whose `.set()` throws (the Server Component shape): zero `fetch` calls, not even to `/auth/refresh`. The same call with a cookie store that can write: the refresh proceeds normally. |
| **Proven to fail without the fix** | Removing the `canPersistCookies()` pre-check (restoring refresh-then-catch) fails the "zero fetch calls" assertion — the refresh call happens regardless of writability. |
| **Note** | The order of operations was the defect: detecting an unwritable context *after* consuming a single-use credential cannot undo the consumption. `persistRefreshedAuthCookies` also stopped swallowing its own failure silently, per the bug's explicit ask. |
| **Fixed** | 2026-09-12, branch `agent/r-s3-auth` |
| **Active** | yes |

### REG-444 — A rotation race could sign a user out of a session that was, in fact, still live

| | |
|---|---|
| **Bug class** | `single-use-credential-no-reuse-window` |
| **Module** | `services/api/src/modules/auth`, `apps/web` |
| **Bug record** | BUG-3359 |
| **QA scenario** | QA-AUTH-015 |
| **Root cause** | `rotateRefreshToken` revoked the presented refresh token the instant it issued a successor, with no reuse window, so two legitimate concurrent requests carrying the same token could not both succeed — the loser's presented token was already revoked by the time it was checked. `apps/web/proxy.ts` had no in-flight de-duplication for its own refresh calls (unlike `lib/server-api.ts`) and treated a single `401`/`403` as proof the session was gone. |
| **Regression test** | `services/api/src/modules/auth/auth-session-lifecycle.spec.ts`, `apps/web/proxy.spec.ts` |
| **Scenario** | A refresh token that matches a row revoked moments ago, whose family has a live successor, still resolves successfully rather than throwing `SESSION_REVOKED`. A token revoked five minutes ago is still refused, and the refusal is now recorded as `AUTH_REFRESH_TOKEN_REUSE_DETECTED`. Two concurrent `proxy.ts` refreshes of the same token produce one `fetch` call. A first `401` from the middleware's refresh is retried once before `redirectToLogout`. |
| **Proven to fail without the fix** | Removing `wasRotatedWithinGraceWindow`'s call from `hasActiveRefreshToken` fails the "losing side of a race" test with `SESSION_REVOKED`. Removing the middleware retry fails the "retries before redirectToLogout" case in `apps/web/proxy.spec.ts`. |
| **Note** | No schema change — the grace window is resolved entirely from the existing `RefreshToken.tokenFamilyId` column, populated since it was added. Full design in [[EXECPLAN-0041-refresh-rotation-grace-window-and-middleware-dedupe]]. A rotation must never run the revoke-other-sessions sweep ([[BUG-3355]]'s mechanism) against its own session's sibling row — that sweep is for a new sign-in, not a session continuing itself, and running it there is what let two racing rotations destroy each other's successor. |
| **Fixed** | 2026-09-12, branch `agent/r-s3-auth` |
| **Active** | yes |

### REG-445 — Every session row recorded the proxy's identity instead of the visitor's

| | |
|---|---|
| **Bug class** | `raw-request-read-behind-a-proxy-hop` |
| **Module** | `services/api/src/modules/auth`, `packages/config`, `apps/web/lib` |
| **Bug record** | BUG-3360 |
| **QA scenario** | QA-AUTH-016 |
| **Root cause** | The browser's `User-Agent` was never forwarded across the web app's server-side proxy hop, so `persistRefreshToken` — reading `req.headers['user-agent']` and `req.ip` directly rather than through the forwarded-aware `getAuthRequestInfo` resolver the audit log already used — wrote `"node"` and a Cloudflare edge address into every `RefreshToken` row. |
| **Regression test** | `packages/config/client-ip.test.js`, `apps/web/lib/forwarded-headers.invariant.spec.ts` |
| **Scenario** | `buildForwardedClientHeaders` forwards a real `User-Agent` alongside `X-Forwarded-For`, forwards nothing when the header is absent or blank (never a placeholder), and truncates a forwarded value to 500 characters — the same bound `getAuthRequestInfo` applies at the write. |
| **Proven to fail without the fix** | Reverting `buildForwardedClientHeaders` to forward only `X-Forwarded-For` fails the "User-Agent relayed alongside the address" assertion. |
| **Note** | Session attribution (`persistRefreshToken`) and audit attribution (`logTenantAuthEvent`) now resolve through the same helper, so the two rows for one sign-in cannot disagree the way they did in production (an audit row with the visitor's real address next to a session row with a Cloudflare edge address, for the same sign-in, same second). `PlatformRefreshToken` had the identical defect and was fixed the same way; `AgentRefreshToken` has neither column and reaches the API directly with no proxy hop in front of it, so it was left alone. |
| **Fixed** | 2026-09-12, branch `agent/r-s3-auth` |
| **Active** | yes |

### REG-460 — NotificationRule had no controller, and half of email dispatch never asked it

| | |
|---|---|
| **Bug class** | `declared-but-unwired-step` |
| **Module** | `services/api/src/modules/notifications` |
| **Bug record** | BUG-3375 |
| **Root cause** | `NotificationRule` is the model `NotificationsService.emit()` actually gates in-app dispatch on, but no controller route ever read or wrote it — the only writer was a seed script. The screen named after it, `/settings/notifications/rules`, rendered `NotificationPreference` instead and reported every event `Enabled` regardless. Separately, `EmailExecutionService.execute()` — the single choke point every direct email send passes through — never consulted `NotificationRule` at all, so disabling an event's rule stopped its in-app row but not its email. |
| **Regression test** | `services/api/src/modules/notifications/notification-rules.spec.ts` |
| **QA scenario** | QA-SETTINGS-018 |
| **Scenario** | For a catalog event with no `NotificationRule` row, `GET /notifications/rules` reports `ruleStatus: NOT_CONFIGURED`, distinct from `ENABLED`/`DISABLED`. Disabling an event's rule (`PATCH /notifications/rules/:id`) stops both its in-app notification and its email; `AUTH_ACCOUNT_ACTIVATION`/`AUTH_PASSWORD_RESET` report `ALWAYS_ON` and cannot be disabled by any preference or rule write. Every rule and preference change writes an `AuditService.log()` entry. |
| **Proven to fail without the fix** | Before the fix, no route existed to read or write `NotificationRule` at all — a request to a rules endpoint 404'd, and the rendered screen showed `NotificationPreference` data with every row `Enabled` regardless of whether a rule existed. |
| **Note** | Two models existed for related but distinct reasons — `NotificationRule` for wiring (recipient resolution, template, priority) and `NotificationPreference` for the tenant-facing channel opt-in — and the fix keeps both rather than merging them, closing the gap by exposing the first and gating both dispatch paths on it, documented in `services/api/AGENTS.md` and ADR-0011. |
| **Fixed** | 2026-09-12 |
| **Active** | yes |

### REG-461 — A NOT_DELIVERED row carried no reason, so a working sink read as an outage

| | |
|---|---|
| **Bug class** | `silent-degradation` |
| **Module** | `services/api/src/modules/notifications` |
| **Bug record** | BUG-3379 |
| **Root cause** | `EmailExecutionService.execute()` chose `NOT_DELIVERED` for a sink provider and stored it with `retryable: false` and no `errorMessage` at all — only the `FAILED` path stored a reason. The delivery log adapter also never selected the already-persisted `providerType` column, and the list rendered the raw enum member for status while the record form humanized it, and formatted `createdAt` as a date-only field on the list while the record form kept the time. |
| **Regression test** | `services/api/src/modules/notifications/email/email-sink-delivery-status.spec.ts` |
| **QA scenario** | QA-SETTINGS-019 |
| **Scenario** | A send through a CONSOLE or DEV provider records `NOT_DELIVERED` with a non-empty `errorMessage` naming the provider type and pointing at the Providers screen. The delivery log list shows the provider type as a column, renders `status` through the shared pill with a human label matching the record form, and formats `Created` with the same tenant timezone and time on both surfaces. |
| **Proven to fail without the fix** | `updateDeliveryLogStatus` was called with no `errorMessage` key for the sink branch; asserting `errorMessage` was set on that call failed before this fix and passes after it. |
| **Note** | The rows were never wrong — `NOT_DELIVERED` was working exactly as `BUG-2741` designed it. The defect was purely in observability: the explanation existed one screen away (Providers) and the delivery log gave no way to reach it. The list/record divergence for both `status` and `createdAt` traced to two shared runtime helpers (`module-data-table.tsx`'s `displayValue`/`formatDateValue`) that had not been updated to match `runtime-value-formatter.ts`'s humanize-and-keep-time behaviour — fixed at the shared helper, so every other "read-only" list in the settings runtime gets the same correction. |
| **Fixed** | 2026-09-12 |
| **Active** | yes |

### REG-470 — A record-form entity lookup fetched one unpaged page and filtered it in the browser

| | |
|---|---|
| **Bug class** | `single-page-fetch-filtered-client-side` |
| **Module** | `apps/web` |
| **Bug record** | BUG-3376 |
| **QA scenario** | QA-RUNTIME-044 |
| **Root cause** | `runtime-metadata-form-renderer.tsx`'s `<LookupField>` construction — the only call site for every metadata-driven record-form lookup (Project → Project Manager, Approval Manager, Account Manager, Delivery Manager, and every other entity lookup the standard module runtime renders) — read its options from a hydration effect that called `getLookupOptions` once, with no search term, and never again. The server's own default page (20 for employees) was therefore the entire selectable universe for every one of those fields; typing a name past that boundary produced "No matching records found," read by users as "this person does not exist." `standard-module-data.adapter.ts#getLookupOptions` and `LookupField`'s `onSearch`/debounce/pin/`resultsTruncated` machinery already existed (shipped earlier in the same session for `apps/admin` and for the adapter/control layer) — this was purely the one remaining caller never using them. |
| **Regression test** | `apps/web/app/components/metadata/lookup-reference-route.spec.ts` |
| **Scenario** | See QA-RUNTIME-044: on a tenant with more employees than `ENTITY_LOOKUP_PAGE_SIZE` (50), a Project's Project Manager lookup finds and selects an employee past that boundary, the request carries the typed `search` term, a full page states it may be truncated, and a genuinely empty search reads as an ordinary empty result rather than a field-level failure. |
| **Proven to fail without the fix** | Reverting `EditableField`'s `<LookupField>` to `options={[...resolvedLookupOptions]}` with no `onSearch` reproduces the named repro exactly: typing past the hydration page's boundary shows no matches regardless of whether the record exists. |
| **Note** | The same call site also supplied `selectedHref` through `LOOKUP_REFERENCE_ROUTES`, a flat, exact-string, hand-maintained allowlist of only nineteen entities (ITEM-0163) that compared a lookup's `entityLogicalName` with no case or singular/plural normalization at all — so most of an Employee record's own bespoke lookups (Team, Department, Designation, Location, Organization, Business Unit, Work Schedule, Employee Level, Owner, Country, State/Province, City) silently rendered no link, independent of this bug's search defect. Replaced in the same change by `lookup-reference-route.ts`, a normalized alias table over the same destinations (not a revived registry — `apps/web` has none live, per ADR-0007). Of the map's two entries flagged as legacy, only `roles` actually was (a `next.config.ts` redirect); `teams` was verified current and left unchanged, and the *organizational* "Team" an Employee record assigns — which had no entry under either name before — was added as its own destination. |
| **Fixed** | 2026-09-12, branch `agent/r-s9-lookup-wiring` |
| **Active** | yes |

### REG-490 — A working retry endpoint had no control that could reach it

| | |
|---|---|
| **Bug class** | `declared-but-unwired-step` |
| **Module** | `services/api/src/modules/notifications`, `apps/web` |
| **Bug record** | ITEM-0168 |
| **Root cause** | `POST /notifications/email-delivery-logs/:id/retry` shipped with full eligibility guards, audit coverage and a permission distinct from read — but the settings-runtime adapter for the delivery-log screen (`notification-email-logs`, `mode: "read-only"`) has no non-CRUD command extension point, so nothing on the record page could call it. An endpoint an operator cannot reach is not a retry action, whatever the server enforces. |
| **Regression test** | `services/api/src/modules/notifications/notification-retry.spec.ts` |
| **QA scenario** | QA-SETTINGS-020 |
| **Scenario** | An operator holding `notification.logs.retry` sees a Retry control on a `FAILED`, `retryable` delivery's record and, on use, an inline panel shows the new delivery's outcome (status, provider type, reason if any) without a second navigation. An operator holding only `notification.logs.read` never receives the control at all — confirmed by what the server sends, not merely by what renders — and a direct `POST` from that operator still 403s. A row that is not retryable never shows the control regardless of permission. Retrying an `AUTH_*` event or a workspace on a sink provider is refused with a full, legible sentence in the panel, not attempted. |
| **Proven to fail without the fix** | Before this pass, the record page rendered only Back/Edit(disabled)/Share/Export/Delete(disabled) — no code path on the client ever called the retry endpoint, so the feature was unreachable regardless of server behaviour. |
| **Note** | Resolved by wrapping the same generic `StandardModuleRecordPage` every read-only settings record uses and adding one panel above it (`notification-email-log-record-page.tsx`), the same extension pattern `WorkSiteRecordPage` already established for a different adapter — rather than switching the adapter to `mode: "specialized"`, which would have discarded the list-view fixes BUG-3379 made to the shared `module-data-table.tsx` for this same screen. The retry endpoint's response shape changed in the same pass, before any caller existed, to return both the retried row and the new delivery it produced — the original alone (unavoidably still `FAILED`) could not have shown an operator whether the retry worked. |
| **Fixed** | 2026-09-12 |
| **Active** | yes |

### REG-480 — `getReportingStructure` computed every org root in the tenant to unbounded depth, unused

| | |
|---|---|
| **Bug class** | `unbounded-response-payload` |
| **Module** | `services/api/src/modules/employees` |
| **Bug record** | BUG-3450 |
| **Root cause** | `fullTree` was built from `childrenByManagerId.get(null)` — every employee with no manager, tenant-wide — independent of the queried `employeeId`, with no depth or node-count cap. It had zero consumers anywhere in the codebase (`grep -rn "fullTree" apps/web services/api/src` returned only the producing line), so this was pure wasted computation and payload on every employee record view, growing with tenant headcount and org depth. |
| **Regression test** | `services/api/src/modules/employees/employees.service.spec.ts` |
| **QA scenario** | QA-EMPLOYEE-001 |
| **Scenario** | `GET /employees/{id}/reporting-structure` for an employee under org root A never includes org root B's branch (same tenant); a manager chain deeper than 8 levels sets `hierarchyTruncated: true` and returns at most 8 levels; a tree with more than 500 nodes is capped with the same flag. The `getReportingStructure (ITEM-0164)` describe block is where these cases live. |
| **Fixed** | 2026-09-12, branch `agent/r-s8-employee`, found and fixed while implementing [[ITEM-0164]] |
| **Active** | yes |

### REG-481 — Customization pages admitted by permission while their API admitted only by role

| | |
|---|---|
| **Bug class** | `divergent-duplicate-guard` |
| **Module** | `services/api/src/modules/customization`, `apps/web` |
| **Bug record** | BUG-3491 |
| **Root cause** | After BUG-3374 the web Customization section admitted by permission, while `CustomizationAccessGuard` admitted only the Global Administrator and System Customizer roles. `PermissionsGuard` skips every key check for elevated roles, so that role check was the API's only customization gate: a System Administrator holding every `customization.*` key reached each page and then got 403 from its first server-side API call, which the server component rendered as a server error page. |
| **Regression test** | `services/api/src/modules/customization/customization-web-gate.seam.spec.ts`, `services/api/src/modules/customization/customization-access.guard.spec.ts`, `apps/web/app/(authenticated)/settings/_lib/require-settings-permission.spec.ts` |
| **QA scenario** | QA-SETTINGS-021 |
| **Scenario** | A `system-admin` or custom-role user holding exactly a page's keys passes the real guard on every API route that page loads; a user without the keys is refused whatever their role; a route that declares no key is refused; the web page map covers every key its routes declare. In the browser, the same user opens every Customization page with no server error, and a user without the keys gets Access denied in place. |
| **Proven to fail without the fix** | Mutation: the guard admitting by role again fails the guard spec and the seam spec (11 failed); the web gate falling back to a role bypass or any-of fails `require-settings-permission.spec.ts` (5 failed). |
| **Note** | REG-420 (BUG-3374) did not catch this because its only test was on the web side of the seam. The web pages and the seam spec now read the same JSON page map (`customization-page-permissions.json`), so a key change on either side fails CI instead of crashing a screen. No DB-backed e2e of `GET /api/customization/tables` for a `system-admin` user was written. |
| **Fixed** | 2026-09-13, commit 811a915c on branch `agent/walkthrough2-customization`, merged into `agent/walkthrough2-integration` |
| **Active** | yes |

### REG-482 — The Add field dialog sent a null length the API read as zero

| | |
|---|---|
| **Bug class** | `client-payload-drifts-from-its-dto` |
| **Module** | `services/api/src/modules/customization`, `apps/web` |
| **Bug record** | BUG-3492 |
| **Root cause** | The Add field dialog sent `maxLength: null` for every type without a length and for a blank text length. `@IsOptional` let `null` through the DTO, and `validateValueRules` compared `null < 1`, so choice, reference, number, date and boolean fields could not be created at all. |
| **Regression test** | `services/api/src/modules/customization/column-payload.seam.spec.ts`, `apps/web/app/(authenticated)/settings/customization/_lib/column-payload.spec.ts` |
| **QA scenario** | QA-SETTINGS-022 |
| **Scenario** | The real client payload for each field type, through the real `ValidationPipe` (configured as in `main.ts`) and `CustomizationService.createColumn`, succeeds; a text field with length 0 is refused; a stale client still sending `null` succeeds. |
| **Proven to fail without the fix** | Mutations: server treating `null` as below 1 (1 failed); client sending `null` again with the server rejecting it, the original seam defect (7 failed); client sending a length for every type (3 failed in the web spec). |
| **Note** | The seam spec transpiles the client's own `column-payload.ts`, so a later change to the dialog's payload is tested against the server rather than a copy of it. |
| **Fixed** | 2026-09-13, commit 811a915c on branch `agent/walkthrough2-customization`, merged into `agent/walkthrough2-integration` |
| **Active** | yes |

### REG-483 — New customization drafts defaulted into a package that publish refused and validation passed

| | |
|---|---|
| **Bug class** | `divergent-duplicate-guard` |
| **Module** | `services/api/src/modules/customization` |
| **Bug record** | BUG-3493 |
| **Root cause** | Every draft created without a package landed in "Unassigned Draft Customizations". The rule that this package cannot be published lived only in `publishComponents` and `publishPackage`, not in `validatePublishDrafts`, so validation passed a set publish then refused; Publish Center filtered the package out of the move targets, leaving no way out. Separately, every form and view draft was passed as a default component. |
| **Regression test** | `services/api/src/modules/customization/customization-publish-and-metadata.spec.ts` |
| **QA scenario** | QA-SETTINGS-023 |
| **Scenario** | Validation reports a legacy-package draft as blocking and publish refuses exactly that set; a draft created without a package lands in the tenant's own writable Custom Package, scoped by `tenantId`; a view the administrator created gets no default-component warning while a system default view keeps it. |
| **Proven to fail without the fix** | Mutations: validation ignoring the legacy package (2 failed); every form and view treated as a default component (1 failed). |
| **Note** | The rule exists once, in validation. Do not re-add a publish-side copy. `listPackages` provisions the tenant package when legacy drafts exist, an idempotent write on read in the same shape as `syncDefaultSolution`. |
| **Fixed** | 2026-09-13, commit 811a915c on branch `agent/walkthrough2-customization`, merged into `agent/walkthrough2-integration` |
| **Active** | yes |

### REG-484 — Customization stored action bars without commands, relationships over missing fields, and a rewritten package key

| | |
|---|---|
| **Bug class** | `silent-degradation` |
| **Module** | `services/api/src/modules/customization` |
| **Bug record** | BUG-3495 |
| **Root cause** | `layers/ensure` validated no component metadata, so action bars with command-less rows and relationships over reference fields that do not exist were stored; `createPackage` discarded the typed package key and stored one derived from the publisher prefix and display name. |
| **Regression test** | `services/api/src/modules/customization/customization-publish-and-metadata.spec.ts` |
| **QA scenario** | QA-SETTINGS-024 |
| **Scenario** | A command-less action row returns 400 naming the row; a reference field that is not a lookup column of the source module returns 400; a real one is accepted into the tenant package; deactivating a legacy component is still allowed; a missing component-type write key returns 403; a typed package key is stored exactly. |
| **Proven to fail without the fix** | Mutations: package key rewritten, command-less row accepted, missing reference field accepted, component-type write key unchecked (1 failed each). |
| **Note** | Server-side, so no client can bypass it. A component prefix that differs from its package's publisher prefix is accepted by design: logical names are immutable and the prefix records the originating publisher (Architect decision, BUG-3495). The unknown-command warning stays client-side because the API has no command registry. |
| **Fixed** | 2026-09-13, commit 811a915c on branch `agent/walkthrough2-customization`, merged into `agent/walkthrough2-integration` |
| **Active** | yes |

### REG-485 — Escape in an open dropdown closed the whole dialog

| | |
|---|---|
| **Bug class** | `structural-guard-lost-in-rewrite` |
| **Module** | `apps/web` |
| **Bug record** | BUG-3495 |
| **Root cause** | `useDialogBehavior` handles Escape on `document` in the capture phase, which runs before a combobox's own handler, and `SearchableSelect` had no Escape handling at all; pressing Escape to close a dropdown closed the dialog and discarded its input. |
| **Regression test** | `apps/web/app/components/ui/listbox-escape.spec.ts` |
| **QA scenario** | QA-SETTINGS-024 |
| **Scenario** | An open listbox closes on Escape and stops propagation; its listener is on `window` in the capture phase, so it runs before the dialog's `document` capture listener; both `SelectField` and `LookupField` use it; with every listbox closed, Escape reaches the dialog. |
| **Proven to fail without the fix** | Mutation: moving the listener to `document` fails the spec (1 failed). |
| **Note** | Source-reading, because the web jest environment has no jsdom; comments are stripped and CRLF normalised before matching. |
| **Fixed** | 2026-09-13, commit 811a915c on branch `agent/walkthrough2-customization`, merged into `agent/walkthrough2-integration` |
| **Active** | yes |

### REG-486 — A recoverable hydration mismatch became a blocking modal and a false 500

| | |
|---|---|
| **Bug class** | `ssr-hydration-mismatch` |
| **Module** | `apps/web` |
| **Bug record** | BUG-3496 |
| **Root cause** | Customization pages formatted dates during render with the environment's locale and timezone (`new Intl.DateTimeFormat(undefined, …)`), so server and browser output differed (React #418). The global error provider sent every window error to the blocking modal and persisted it as a 500 `SYSTEM_UNEXPECTED_ERROR`, on every load. |
| **Regression test** | `apps/web/app/components/errors/runtime-error-classification.spec.ts` |
| **QA scenario** | QA-SETTINGS-025 |
| **Scenario** | React hydration errors are ignored (no modal, not persisted); an ordinary runtime error is still shown and logged; a non-hydration minified React error is shown and logged with a plain message. |
| **Proven to fail without the fix** | Mutation: hydration errors no longer ignored fails the spec (6 failed). |
| **Note** | The source fix is the explicit formatting context (`useFormattingContext` with `formatDate`/`formatDateTime`) on every Customization date; the classifier only stops a future mismatch from becoming a modal and a false 500. The module detail page's source was found by code reading, not a development-build reproduction. |
| **Fixed** | 2026-09-13, commit 811a915c on branch `agent/walkthrough2-customization`, merged into `agent/walkthrough2-integration` |
| **Active** | yes |

### REG-487 — Every form hint rendered twice and a combobox had no accessible name

| | |
|---|---|
| **Bug class** | `agent-added-explanatory-copy` |
| **Module** | `apps/web` |
| **Bug record** | ITEM-0183 |
| **Root cause** | `FieldShell` rendered `hint` both as an "i" tooltip beside the label and as the feedback line under the control, so every hint appeared twice; `SelectField`'s generated id landed on a wrapper `div`, leaving the combobox unnamed. |
| **Regression test** | `apps/web/app/components/ui/listbox-escape.spec.ts` ("renders a hint once", "names both comboboxes") |
| **QA scenario** | QA-SETTINGS-026 |
| **Scenario** | No `${label} help` tooltip button exists; both `SelectField` and `LookupField` comboboxes carry `aria-labelledby` pointing at their visible label. |
| **Proven to fail without the fix** | Restoring the tooltip, or dropping `aria-labelledby`, fails the named assertions (mutation W6: 1 failed). |
| **Note** | No explanatory text was added anywhere as a remedy. |
| **Fixed** | 2026-09-13, commit 811a915c on branch `agent/walkthrough2-customization`, merged into `agent/walkthrough2-integration` |
| **Active** | yes |

### REG-488 — An employee record update could move the primary work site around the transactional endpoint

| | |
|---|---|
| **Bug class** | `declared-but-unwired-step` |
| **Module** | `services/api/src/modules/employees`, `packages/config` |
| **Bug record** | ITEM-0179 |
| **Root cause** | ITEM-0179 made Location read-only in the employee form only. `EmployeesService.update` still accepted a changed `locationId`, so any client could move the primary site without the `EmployeeWorkSite` rows following it, and `packages/config/system-widget-registry.js` still offered the retired `employee.workSites` widget to the Form Designer, which ADR-0014 forbids reintroducing. |
| **Regression test** | `services/api/src/modules/employees/employees.service.spec.ts`, `packages/config/system-widget-registry.test.js` |
| **QA scenario** | QA-EMPLOYEE-006 |
| **Scenario** | `PATCH /employees/{id}` with a different `locationId` returns 400 `VALIDATION_FAILED` with a `locationId` field error and the record is unchanged; an unchanged `locationId` is accepted; the Form Designer palette for Employees offers no Work Site widget, and `resolveSystemWidgetDefinition("employee.workSites")` returns null. |
| **Note** | Orchestrator integration fix after WP-03, which had recorded both gaps as residual risks. Create may still set the initial Location so `requireWorkLocation` stays satisfiable. |
| **Fixed** | 2026-09-13, commit dba1605d on branch `agent/walkthrough2-integration` |
| **Active** | yes |

### REG-491 — A draft custom module's records were readable and writable through `/data`

| | |
|---|---|
| **Bug class** | `read-filter-without-a-write-check` |
| **Module** | `services/api/src/modules/data` |
| **Bug record** | BUG-3494 |
| **Root cause** | `CustomDataService.findTable` accepted any `isCustom && isActive` table and never consulted the publish snapshot, so `GET/POST/PATCH/DELETE /data/<draftTableKey>` worked for a module nobody had published. Hiding drafts from navigation alone would have been a read filter over a working write path. |
| **Regression test** | `services/api/src/modules/data/custom-data.service.spec.ts` ("a module that is not runtime-available"), `services/api/src/modules/data/custom-module-runtime.service.spec.ts`, `services/api/src/modules/data/published-custom-modules.spec.ts`, `services/api/test/custom-module-runtime.e2e-spec.ts` |
| **QA scenario** | QA-RUNTIME-046 |
| **Scenario** | Create a custom module with a field and do not publish it: `GET /api/data/<key>` and `POST /api/data/<key>` return 404 and `GET /api/metadata/custom-modules` does not list it. Publish it: both succeed and it is listed. Deactivate it: 404 again and it leaves the list. |
| **Proven to fail without the fix** | The unpublished-module cases in `custom-data.service.spec.ts` fail against the pre-fix `custom-data.service.ts`, whose `findTable` returns the draft table. |
| **Note** | The DB-backed e2e spec has not yet run against a database; the throwaway-database pass in TASK-0031 WP-07 is its first run. The legacy `publish()` snapshot shape lists every table present at publish time, a residual risk tracked as a follow-up on BUG-3494. |
| **Fixed** | 2026-09-13, commit c213b6ae on branch `agent/walkthrough2-custom-runtime`, merged into `agent/walkthrough2-integration` |
| **Active** | yes |

### REG-492 — A published custom module had no sidebar entry and no list, form or record screen

| | |
|---|---|
| **Bug class** | `declared-but-unwired-step` |
| **Module** | `apps/web`, `services/api/src/modules/data` |
| **Bug record** | BUG-3494 |
| **Root cause** | The sidebar was a fixed code list the Sidebar Designer could only override, and no tenant route rendered custom-table records, so publishing had no end-user outcome. |
| **Regression test** | `apps/web/lib/runtime/custom-modules/custom-module-navigation.spec.ts`, `apps/web/lib/runtime/custom-modules/custom-module-runtime.spec.ts`, `services/api/src/modules/data/custom-data.service.spec.ts` (the two create-without-a-parent cases) |
| **QA scenario** | QA-RUNTIME-045 |
| **Scenario** | On a tenant with a published module, a user holding `custom-records.read` sees its entry before Settings. The entry opens `/custom-modules/<key>` with the published view's columns; New opens the published form, saves, and the record appears in the list and opens at `/custom-modules/<key>/<id>`. A Sidebar Designer hide or rename keyed by `/custom-modules/<key>` applies, and the designer lists the module. A second, differently shaped module works with no code change. |
| **Proven to fail without the fix** | The runtime and navigation specs cover code that did not exist at the base commit. |
| **Note** | Integration commit 4d249b40 made the Sidebar Designer list published custom modules (`resolveDashboardNavCatalog`). Screens use the standard runtime command set; the published action bar is not consumed yet (follow-up on BUG-3494). |
| **Fixed** | 2026-09-13, commit c213b6ae on branch `agent/walkthrough2-custom-runtime`, merged into `agent/walkthrough2-integration`; designer listing 4d249b40 |
| **Active** | yes |

### REG-493 — Custom-record endpoints were authorized only inside the service

| | |
|---|---|
| **Bug class** | `service-authorization-hidden` |
| **Module** | `services/api/src/modules/data` |
| **Bug record** | BUG-3494 |
| **Root cause** | `DataController` ran `JwtAuthGuard` only. Its custom-only handlers declared neither `@Permissions` nor `@RequirePermission`, so the guard-level two-system check never ran on the endpoints the new screens call. |
| **Regression test** | `services/api/src/modules/data/data.controller.permissions.spec.ts`, `services/api/src/common/constants/wiring-invariants.spec.ts` |
| **QA scenario** | QA-RUNTIME-046 |
| **Scenario** | A user with `custom-records:READ` only receives 403 on `POST`, `PATCH` and `DELETE /api/data/<key>` and succeeds on `GET /api/data/<key>/<id>`. A user with neither permission system's grant receives 403 on `GET /api/metadata/custom-modules` and sees no custom entries. The real `PermissionsGuard` denies legacy-only and matrix-only callers on every custom-only handler. |
| **Note** | The dispatching list `GET /data/:entity` stays service-authorized, because it serves both `employees` and custom tables; it remains on the reviewed list in `wiring-invariants.spec.ts`. |
| **Fixed** | 2026-09-13, commit c213b6ae on branch `agent/walkthrough2-custom-runtime`, merged into `agent/walkthrough2-integration` |
| **Active** | yes |

### REG-494 — Custom-module records must stay inside their tenant even under an identical module key

| | |
|---|---|
| **Bug class** | `tenant-filter-missing` |
| **Module** | `services/api/src/modules/data` |
| **Bug record** | BUG-3494 |
| **Root cause** | Preventive guard for the new record read path. Module keys are unique per tenant, not globally, so a lookup by key or by record id alone would cross tenants. Every query carries `user.tenantId` and the table id resolved within that tenant. |
| **Regression test** | `services/api/test/custom-module-runtime.e2e-spec.ts`, `services/api/src/modules/data/custom-data.service.spec.ts` |
| **QA scenario** | QA-RUNTIME-046 |
| **Scenario** | Two tenants each publish module `e2eAsset`. A record created in A is listed and readable in A. In B the list is empty and `GET /data/e2eAsset/<A-id>` is 404; B's `PATCH` and `DELETE` of that id are 404 and the row is unchanged. |
| **Note** | The unit spec pins the `findOne` where-shape (`id`, `tenantId`, `tableId`, `isDeleted: false`, ANDed with the row scope); the e2e spec proves it on a database and has not yet run against one. |
| **Fixed** | 2026-09-13, commit c213b6ae on branch `agent/walkthrough2-custom-runtime`, merged into `agent/walkthrough2-integration` |
| **Active** | yes |

### REG-495 — An employee account-action refusal lost its HTTP status and was logged as a 500

| | |
|---|---|
| **Bug class** | `reason-code-erased-below-the-classifier` |
| **Module** | `apps/web` |
| **Bug record** | BUG-3497 |
| **Root cause** | `postEmployeeAction` threw a bare `Error` on a non-OK response, so `executeInjectedHandler` found no `error.data`, `readCommandFailureContract` defaulted the status to 500, and an expected 400 refusal was dispatched to the client error log as `SYSTEM_UNEXPECTED_ERROR` with nothing shown to the user. |
| **Regression test** | `apps/web/lib/runtime/modules/employee-account-actions.spec.ts` |
| **QA scenario** | QA-EMPLOYEE-002 |
| **Scenario** | A 400 envelope from `POST /api/employees/{id}/send-reset-password-link` reaches `classifyCommandFailure` as status 400 / `VALIDATION_FAILED` and classifies as a business failure; a 500, and a 4xx with no API envelope, stay unexpected. |
| **Proven to fail without the fix** | Restoring `throw new Error("Employee account action failed.")` fails two cases (400 classified as 500; the envelope-less path). |
| **Note** | `buildCommandRequestError` in `apps/web/lib/runtime/command-failure-message.ts` is the shared seam any adapter handler can use instead of a bare `Error`. |
| **Fixed** | 2026-09-13, commit 270757ba on branch `agent/walkthrough2-employee-record`, merged into `agent/walkthrough2-integration` |
| **Active** | yes |

### REG-496 — Reset Password acted on the first click and was offered to employees without a login

| | |
|---|---|
| **Bug class** | `unguarded-destructive-command` |
| **Module** | `apps/web` |
| **Bug record** | BUG-3497 |
| **Root cause** | The command had no confirmation and no visibility rule; the sibling Send Invitation's rule read a flag (`hasNeverLoggedIn`) the runtime record never carried, so it could never pass either. |
| **Regression test** | `apps/web/lib/runtime/modules/employee-account-actions.spec.ts` |
| **QA scenario** | QA-EMPLOYEE-002 |
| **Scenario** | Reset Password declares a confirmation; evaluated against the real `mapEmployeeRecordToRuntimeValues` output it is hidden when `userId` is null and shown when set; Send Invitation is shown when the API reports `hasNeverLoggedIn: true`. |
| **Proven to fail without the fix** | Without the `hasLinkedUser` mapping the "offered with a linked user" case fails; without the confirmation the confirmation case fails. |
| **Fixed** | 2026-09-13, commit 270757ba on branch `agent/walkthrough2-employee-record`, merged into `agent/walkthrough2-integration` |
| **Active** | yes |

### REG-497 — Record export wrote lookup ids instead of names

| | |
|---|---|
| **Bug class** | `display-value-not-carried-to-export` |
| **Module** | `apps/web` |
| **Bug record** | BUG-3498 |
| **Root cause** | `displayExportValue` read the stored lookup value (the referenced id), and the export path never received the record page's `lookupDisplayValues`. |
| **Regression test** | `apps/web/lib/runtime/module-adapter-command-handlers.export.spec.ts` |
| **QA scenario** | QA-EMPLOYEE-003 |
| **Scenario** | `record.export` on an employee record whose Owner, Reporting Manager and relation type hold ids writes their display names; a lookup with no known name is blank; the CSV contains no UUID; option set, boolean and date values are unchanged. |
| **Proven to fail without the fix** | Bypassing the display-name substitution fails the names case. |
| **Note** | Applies to every module using the client-side record export. |
| **Fixed** | 2026-09-13, commit 270757ba on branch `agent/walkthrough2-employee-record`, merged into `agent/walkthrough2-integration` |
| **Active** | yes |

### REG-498 — Hierarchy card opened on its own and a tap could never show it

| | |
|---|---|
| **Bug class** | `focus-and-click-toggle-conflict` |
| **Module** | `apps/web` |
| **Bug record** | BUG-3499 |
| **Root cause** | The dialog auto-focused the root node, whose focus handler opened its card, and the same control's click toggled the card shut after focus had opened it. |
| **Regression test** | `apps/web/lib/runtime/modules/employee-hierarchy-tree.spec.ts` |
| **QA scenario** | QA-EMPLOYEE-004 |
| **Scenario** | Initial card state is empty; focus then tap on the same node leaves its card open; hovering another node moves the card; a stale blur does not close it; touch activation shows the card first and navigates second; mouse and keyboard activation navigate. |
| **Proven to fail without the fix** | The old toggle (focus opens, click toggles) is exactly the "tap after focus" case, which requires the card to stay open. |
| **Note** | A visible Close control is now the dialog's first focusable element, so opening shows no card. |
| **Fixed** | 2026-09-13, commit 270757ba on branch `agent/walkthrough2-employee-record`, merged into `agent/walkthrough2-integration` |
| **Active** | yes |

### REG-499 — Hierarchy card was clipped by the dialog's scroll containers

| | |
|---|---|
| **Bug class** | `popover-clipped-by-overflow-ancestor` |
| **Module** | `apps/web` |
| **Bug record** | BUG-3499 |
| **Root cause** | The card was absolutely positioned inside `overflow-auto`, `overflow-y-auto` and `overflow-hidden` ancestors. |
| **Regression test** | `apps/web/lib/runtime/modules/employee-hierarchy-tree.spec.ts` (placement); clipping needs the browser check |
| **QA scenario** | QA-EMPLOYEE-004 |
| **Scenario** | The card position is computed in viewport coordinates, below the node when it fits and above when not, clamped inside both horizontal margins, and rendered in a portal at the body. In the browser, every card is fully visible. |
| **Proven to fail without the fix** | The base component had no viewport placement at all; the clamping cases describe the observed left-edge cut. |
| **Note** | Connector alignment and the Tailwind v4 `first:`/`last:`/`only:` pseudo-element variants are unverified visually. |
| **Fixed** | 2026-09-13, commit 270757ba on branch `agent/walkthrough2-employee-record`, merged into `agent/walkthrough2-integration` |
| **Active** | yes |

### REG-500 — Work sites were an in-form widget that contradicted the record

| | |
|---|---|
| **Bug class** | `two-writers-one-field` |
| **Module** | `apps/web` |
| **Bug record** | ITEM-0179 |
| **Root cause** | Work sites lived in a bespoke widget whose empty state ignored the derived primary site, while Location remained a separately editable path to the same fact. |
| **Regression test** | `apps/web/lib/runtime/modules/employee-work-sites.spec.ts`, `apps/web/lib/runtime/modules/employee-metadata.work-sites.spec.ts`, `apps/web/lib/runtime/related-subgrid-rows.spec.ts` |
| **QA scenario** | QA-EMPLOYEE-005 |
| **Scenario** | The employee main form (system and stored) has a Work Sites related tab bound by `employeeId`, writing only to the attendance work-site endpoints under `attendanceDevices.manage`; a record with no rows shows its Location as the primary row; the assign payload carries no empty-string date and no tenant id; the employee update drops `locationId`; no layout renders `employee.workSites`; Make primary is hidden on the primary row and without permission. |
| **Proven to fail without the fix** | Every case asserts structure that did not exist at the base commit (no tab, widget present, `locationId` in the update). |
| **Note** | The server-side half is REG-488. |
| **Fixed** | 2026-09-13, commit 270757ba on branch `agent/walkthrough2-employee-record`, merged into `agent/walkthrough2-integration` |
| **Active** | yes |

### REG-501 — Editing a work site's dates cleared its primary flag

| | |
|---|---|
| **Bug class** | `omitted-flag-coerced-to-false` |
| **Module** | `services/api/src/modules/attendance-integrations` |
| **Bug record** | ITEM-0179 |
| **Root cause** | `assignWorkSite` passed `dto.isPrimary ?? false` to a resolver that leaves the flag alone only for `undefined`, so a validity edit demoted the primary row while `Employee.locationId` still pointed at it. |
| **Regression test** | `services/api/src/modules/attendance-integrations/operations/attendance-operations.service.spec.ts`, `services/api/src/modules/attendance-integrations/operations/attendance-operations.dto.spec.ts` |
| **QA scenario** | QA-EMPLOYEE-006 |
| **Scenario** | Assign without `isPrimary` reaches the resolver with `isPrimary` undefined and does not touch `Employee.locationId`; Make primary writes the old primary, the new primary and `Employee.locationId` through the same transaction client, and nothing when the site is not an active assignment; the web payload shapes validate against the DTOs under `whitelist` and `forbidNonWhitelisted`. |
| **Proven to fail without the fix** | Restoring `?? false` fails the "leaves the primary flag untouched" case. |
| **Fixed** | 2026-09-13, commit 270757ba on branch `agent/walkthrough2-employee-record`, merged into `agent/walkthrough2-integration` |
| **Active** | yes |

### REG-502 — Create-time employee fields showed on existing records

| | |
|---|---|
| **Bug class** | `create-only-field-on-saved-record` |
| **Module** | `apps/web` |
| **Bug record** | ITEM-0184 |
| **Root cause** | Provision System Access and Send Invitation Now were ordinary System Information fields in every mode, and the employee entity's record status pointed at the generic `status` and `subStatus` fields. |
| **Regression test** | `apps/web/lib/runtime/modules/employee-metadata.work-sites.spec.ts` |
| **QA scenario** | QA-EMPLOYEE-007 |
| **Scenario** | `withoutCreateOnlyEmployeeFields` removes both fields and keeps `userId`; the unfiltered form used on create still has both; the employee entity's status field is Employment Status with no sub status. |
| **Proven to fail without the fix** | The filter did not exist; the status-field case fails at the base commit (`status` / `subStatus`). |
| **Fixed** | 2026-09-13, commit 270757ba on branch `agent/walkthrough2-employee-record`, merged into `agent/walkthrough2-integration` |
| **Active** | yes |

### REG-503 — Record sections stayed three columns at tablet width

| | |
|---|---|
| **Bug class** | `responsive-overflow` |
| **Module** | `apps/web` |
| **Bug record** | ITEM-0184 |
| **Root cause** | The runtime section column class used `md:grid-cols-3`, so any viewport from 768px laid sections three across and squeezed each to about 200px. |
| **Regression test** | `apps/web/lib/runtime/form-layout-section-columns.spec.ts` |
| **QA scenario** | QA-EMPLOYEE-007 |
| **Scenario** | A three-column layout resolves to `md:grid-cols-2 xl:grid-cols-3`; two- and one-column layouts are unchanged. |
| **Proven to fail without the fix** | The base class string contains `md:grid-cols-3`, which the first case forbids. |
| **Fixed** | 2026-09-13, commit 270757ba on branch `agent/walkthrough2-employee-record`, merged into `agent/walkthrough2-integration` |
| **Active** | yes |

### REG-504 — Removed explanatory copy on the employee record, login and Assign surfaces stays removed

| | |
|---|---|
| **Bug class** | `agent-added-explanatory-copy` |
| **Module** | `apps/web` |
| **Bug record** | ITEM-0183 |
| **Root cause** | Agents explained controls with sentences instead of making the controls clear; the owner ruled such copy out on 2026-09-13. |
| **Regression test** | `apps/web/lib/runtime/modules/employee-record-removed-copy.spec.ts` |
| **QA scenario** | QA-SETTINGS-026 |
| **Scenario** | The removed fragments (login Remember me hint, work-site widget texts, hierarchy intro, Assign dialog adapter note, Assign panel allocation subtitle) are absent from their source files, whitespace-normalised. |
| **Proven to fail without the fix** | Re-adding the Assign dialog note fails the guard. |
| **Fixed** | 2026-09-13, commit 270757ba on branch `agent/walkthrough2-employee-record`, merged into `agent/walkthrough2-integration` |
| **Active** | yes |

### REG-505 — ACTIVE system email templates shipped placeholder bodies, restored on every deploy

| | |
|---|---|
| **Bug class** | `unvalidated-seed-state` |
| **Module** | `services/api/src/modules/notifications` |
| **Bug record** | BUG-3500 |
| **Root cause** | `createSystemTemplateSeed` in `notification-events.catalog.ts` fell back to a generic "This is a system placeholder email template" body with `status: ACTIVE` for every event with a `systemTemplateKey` but no inline copy. `seedSystemEmailTemplates` in `seed-config.ts`, run on every release, re-imposed body and status on every run. Nothing asserted template copy, so placeholder and real copy were indistinguishable to every test. |
| **Regression test** | `services/api/src/modules/notifications/system-email-templates.spec.ts` |
| **QA scenario** | QA-SETTINGS-027 |
| **Scenario** | No system email template field contains placeholder wording. The catalog refuses to load when an event names a system template with no authored copy. A template is ACTIVE only for events something sends by email today. `seed:config` fails if an ACTIVE system template in the database contains placeholder wording. |
| **Proven to fail without the fix** | Mutation: re-inserting the placeholder sentence into the payslip copy fails the spec (1 failed / 42 passed). |
| **Note** | Copy lives in `system-email-templates.copy.ts`, the single source; `docs/tasks/TASK-0031-streams/email-copy-for-owner-review.md` is generated from it for the owner's review (ADR-0015). |
| **Fixed** | 2026-09-13, commit b0d8278d on branch `agent/walkthrough2-email-templates`, merged into `agent/walkthrough2-integration` |
| **Active** | yes |

### REG-506 — An ACTIVE template declared a variable its emitter never passes

| | |
|---|---|
| **Bug class** | `declared-but-unwired-step` |
| **Module** | `services/api/src/modules/notifications` |
| **Bug record** | BUG-3500 |
| **Root cause** | `EmailTemplateRendererService.render` requires every key in `availableVariables`. The system `AUTH_PASSWORD_RESET` template declared `primaryColor` and `logoUrl`, which neither reset call site in `auth.service.ts` passes. It only worked because hidden per-tenant rows shadowed the system template; removing them, or seeding real copy naively, would have stopped forgot-password email. REG-386 was the same defect for scheduled reports. |
| **Regression test** | `services/api/src/modules/notifications/system-email-template-emitters.spec.ts` |
| **QA scenario** | QA-SETTINGS-027 |
| **Scenario** | For every ACTIVE system template, every declared variable is present in the `variables` object at every emitter call site: activation, reset (three sites), invoice, payslip, scheduled report, support case. |
| **Proven to fail without the fix** | Mutation: adding `{{logoUrl}}` to the reset copy fails the spec (1 failed / 6 passed). |
| **Note** | The spec reads source rather than constructing the services; it normalises CRLF and requires at least three extracted keys per call site so it cannot pass vacuously. A new ACTIVE template with no emitter listed fails the spec. |
| **Fixed** | 2026-09-13, commit b0d8278d on branch `agent/walkthrough2-email-templates`, merged into `agent/walkthrough2-integration` |
| **Active** | yes |

### REG-507 — Template authoring accepted hand-typed HTML, keys and variable JSON, and system templates could not be customized

| | |
|---|---|
| **Bug class** | `read-filter-without-a-write-check` |
| **Module** | `services/api/src/modules/notifications` |
| **Bug record** | ITEM-0181 |
| **Root cause** | Create and update stored whatever `availableVariables` JSON and key the client typed; HTML was only checked for `<script>` and `javascript:`; the event list offered events that never send email; cloning a system auth template collided with the hidden per-tenant rows; template writes had no audit rows, and update wrote by bare id. |
| **Regression test** | `services/api/src/modules/notifications/email/email-template-authoring.service.spec.ts` |
| **QA scenario** | QA-SETTINGS-028 |
| **Scenario** | Authoring events exclude platform mail, unsent, retired and out-of-plan events. Create derives key and variables from the event, sanitises HTML and refuses unknown tokens. Customize creates a DRAFT tenant copy under the system key, or opens the existing one. Platform mail is not found for a tenant. Update writes through `{ id, tenantId, isSystem: false }` and ignores client variable JSON. Preview escapes hostile variable values. Every state change is audited. |
| **Proven to fail without the fix** | At the base commit `createTemplate` stored `dto.availableVariables` verbatim and required `templateKey`; there was no authoring-events route and no audit call, so the derivation, refusal and audit assertions cannot pass against it. |
| **Note** | Web counterpart: the editor renders no HTML or JSON textarea; covered by the browser scenario. |
| **Fixed** | 2026-09-13, commit b0d8278d on branch `agent/walkthrough2-email-templates`, merged into `agent/walkthrough2-integration` |
| **Active** | yes |

### REG-508 — The template editor payload and the API DTOs could drift apart

| | |
|---|---|
| **Bug class** | `client-payload-drifts-from-its-dto` |
| **Module** | `apps/web`, `services/api/src/modules/notifications` |
| **Bug record** | ITEM-0181 |
| **Root cause** | The global `ValidationPipe` runs `forbidNonWhitelisted`, so a field the editor sends that a DTO does not declare is a 400. The editor was rewritten to send new shapes (no key, no variables, preview overrides, draft preview, recipient-only test send), and nothing tied the client body to the DTOs. |
| **Regression test** | `services/api/src/modules/notifications/dto/email-template-payload.spec.ts`, `apps/web/app/(authenticated)/settings/notifications/templates/_lib/email-template-editing.spec.ts` |
| **QA scenario** | QA-SETTINGS-028 |
| **Scenario** | The web builders produce exactly the shared fixture, and every fixture payload validates against the real DTO with the pipe's options. An undeclared field in the fixture is rejected, which proves the check has teeth. |
| **Proven to fail without the fix** | The base DTOs required `templateKey` and `availableVariables` on create and `variables` on preview and test send, and had no draft preview DTO, so the fixture payloads would be rejected. |
| **Note** | Both specs read `email-template-payload.fixture.json`, so neither side can change alone. |
| **Fixed** | 2026-09-13, commit b0d8278d on branch `agent/walkthrough2-email-templates`, merged into `agent/walkthrough2-integration` |
| **Active** | yes |

### REG-509 — Seeds rewrote system templates unconditionally and hid tenant-scope auth copies that shadowed them

| | |
|---|---|
| **Bug class** | `two-writers-one-field` |
| **Module** | `services/api/prisma`, `services/api/src/modules/notifications` |
| **Bug record** | BUG-3500 |
| **Root cause** | `seedSystemEmailTemplates` and `NotificationsRepository.bootstrapSystemDefaults` both upserted system templates with an unconditional update. `seedTenantEmailTemplates` wrote ACTIVE `isSystem` auth templates into every tenant's scope; they outranked the system templates in resolution, were invisible on every screen, and held the key a tenant's Customize needs. |
| **Regression test** | `services/api/src/modules/notifications/system-email-templates.spec.ts` (the planSystemTemplateWrite seed guard cases) |
| **QA scenario** | QA-SETTINGS-027 |
| **Scenario** | Running `seed:config` twice leaves system copy unchanged on the second run. A tenant's own template is never written. Legacy per-tenant `isSystem` auth rows are re-keyed `.retired-tenant-default` and ARCHIVED, and auth emails then resolve to the system templates. Customize on the password reset template succeeds. |
| **Proven to fail without the fix** | Before the fix the seed's update branch rewrote body and status on every existing system row, and the legacy per-tenant rows made cloning an auth template violate `@@unique([scopeKey, templateKey])`. The guard's skip cases are unit-tested; the retirement step needs the DB-backed scenario. |
| **Note** | Rows are re-keyed rather than deleted so `EmailDeliveryLog.templateId` history keeps its template. Rollback: re-key `%.retired-tenant-default` rows back to their original key and status ACTIVE. Tenant clones of the old placeholder templates stay ACTIVE (the seed only warns); tracked as a follow-up on BUG-3500. |
| **Fixed** | 2026-09-13, commit b0d8278d on branch `agent/walkthrough2-email-templates`, merged into `agent/walkthrough2-integration` |
| **Active** | yes |

### REG-510 — An In-app notification checkbox that no dispatch path read

| | |
|---|---|
| **Bug class** | `declared-but-unwired-step` |
| **Module** | `services/api/src/modules/notifications`, `apps/web` |
| **Bug record** | ITEM-0180 |
| **Root cause** | `/settings/notifications/rules` wrote `NotificationPreference(IN_APP)`. Neither in-app path read it: `NotificationsService.emit()` consulted only `NotificationRule`, and `NotificationOrchestratorService.dispatch()` (payroll, payslips) created in-app rows with no gate at all. Only `EmailExecutionService.execute()` honoured a preference. |
| **Regression test** | `services/api/src/modules/notifications/notification-in-app-gate.spec.ts`, `services/api/src/modules/notifications/notification-event-settings.spec.ts` |
| **QA scenario** | QA-SETTINGS-029 |
| **Scenario** | Turning an event's In-app channel off stops its in-app notification on both paths: `emit()` creates no rows, though workflows still run, and the orchestrator reports `inAppSkippedReason`. Email for the same event is unaffected. Turning the last channel off disables the event's rules; turning one back on re-enables them. Both writes are audited in one transaction. Required events are never asked. |
| **Proven to fail without the fix** | Removing the orchestrator gate fails 3 of 8 in `notification-in-app-gate.spec.ts`, removing the `emit()` gate 1 of 8; removing rule alignment fails 2 of 18 in `notification-event-settings.spec.ts`. |
| **Note** | ADR-0011 is unchanged: rule = can this event notify anyone; preference = which channels. Release note: a tenant that unticked In-app on the old page stops receiving those in-app notifications, and turning an event's last channel off also stops workflow `SEND_EMAIL` actions keyed on it. |
| **Fixed** | 2026-09-13, commit 1051495e on branch `agent/walkthrough2-notification-events`, merged into `agent/walkthrough2-integration` |
| **Active** | yes |

### REG-511 — Events with no emitter offered as live, because "live" meant catalog availability

| | |
|---|---|
| **Bug class** | `gate-scoped-to-one-structure` |
| **Module** | `services/api/src/modules/notifications` |
| **Bug record** | ITEM-0180 |
| **Root cause** | The settings screen treated `availability: ACTIVE` as "can fire". Claims, loans and timesheets are ACTIVE, but their in-app path needs a tenant `NotificationRule` for module keys `claim`, `loan` and `timesheet`, which no tenant has. Six payroll events are ACTIVE with no emitter at all. Leave events list EMAIL, but nothing emails them. |
| **Regression test** | `services/api/src/modules/notifications/notification-event-delivery.spec.ts`, `services/api/src/modules/notifications/notification-event-settings.spec.ts` |
| **QA scenario** | QA-SETTINGS-029 |
| **Scenario** | The events page lists only events a code path delivers to this tenant, with only the channels it delivers on. Every live catalog event is declared in `NOTIFICATION_EVENT_DELIVERY` or `EVENTS_WITHOUT_EMITTER`, never both and never neither. Each declared emitter has a call site with the rule's `moduleKey` in the same file, and no no-emitter event has a sending call site. |
| **Proven to fail without the fix** | Dropping `PAYROLL_PROCESSED` from the no-emitter list, or declaring a leave event under `moduleKey` `leaves`, fails `notification-event-delivery.spec.ts` (1 of 6); making the read model ignore rule and preference fails 3 of 18 in `notification-event-settings.spec.ts`. |
| **Note** | Hiding claims, loans and timesheets is truthful today, not permanent: they reappear once a tenant has a matching rule (ITEM-0170's resolver work). |
| **Fixed** | 2026-09-13, commit 1051495e on branch `agent/walkthrough2-notification-events`, merged into `agent/walkthrough2-integration` |
| **Active** | yes |

### REG-512 — The events page toggle payload and its DTO are one contract

| | |
|---|---|
| **Bug class** | `client-payload-drifts-from-its-dto` |
| **Module** | `apps/web`, `services/api/src/modules/notifications` |
| **Bug record** | ITEM-0180 |
| **Root cause** | A field added on the web side would 400 every toggle. With optimistic save and rollback, that reads as "the checkbox will not stay ticked", not as a validation error. |
| **Regression test** | `services/api/src/modules/notifications/notification-event-channel-dto-contract.spec.ts`, `apps/web/app/(authenticated)/settings/notifications/_components/notification-events-model.spec.ts` |
| **QA scenario** | QA-SETTINGS-029 |
| **Scenario** | The body the page sends (`{ channel, enabled }`, read from the web source) passes the real `ValidationPipe` with `main.ts` options. Any extra field, a `PUSH` or `SMS` channel, or a non-boolean flag is rejected. A failed save reverts only its own checkbox and shows an inline error. |
| **Proven to fail without the fix** | Adding a field to `buildEventChannelPayload` fails the contract spec (1 of 11); making a failed save keep the optimistic value fails 3 of 11 in `notification-events-model.spec.ts`. |
| **Fixed** | 2026-09-13, commit 1051495e on branch `agent/walkthrough2-notification-events`, merged into `agent/walkthrough2-integration` |
| **Active** | yes |

### REG-515 — Production API refuses sink email providers

| | |
|---|---|
| **Bug class** | `read-filter-without-a-write-check` |
| **Module** | `services/api/src/modules/notifications`, `packages/config` |
| **Bug record** | BUG-3501 |
| **Root cause** | The supported provider types in `packages/config/email-providers.js` had no environment input, and provider create, update, set-default and disable in `NotificationsService` had no environment check and wrote no audit row, so CONSOLE and DEV could be created and enabled in production. Hiding them in the screen alone would have been cosmetic. |
| **Regression test** | `services/api/src/modules/notifications/email/production-sink-retirement.spec.ts` ("NotificationsService provider writes in production") |
| **QA scenario** | QA-SETTINGS-030 |
| **Scenario** | With `NODE_ENV` or `APP_ENV` set to production, `POST /notifications/email-providers` with CONSOLE or DEV returns 400 `EMAIL_PROVIDER_TYPE_NOT_ALLOWED`, and so does an update that leaves a sink row enabled, switches a row into a sink type, or sets a sink as default. Disabling a sink row, or switching it to SMTP, succeeds. The real web payload is validated by the real DTO before the refusal. Provider writes are audited without `configuration`. |
| **Proven to fail without the fix** | Mutation: forcing `sinkEmailProvidersRetired` to false fails 7 of the spec's 24 tests. |
| **Note** | `staging` is deliberately not treated as production (ADR-0015 covers production only). |
| **Fixed** | 2026-09-13, commit 11e987a6 on branch `agent/walkthrough2-providers-logs`, merged into `agent/walkthrough2-integration` |
| **Active** | yes |

### REG-516 — Production provider resolution never returns a sink

| | |
|---|---|
| **Bug class** | `silent-config-fallback` |
| **Module** | `services/api/src/modules/notifications`, `packages/config` |
| **Bug record** | BUG-3501 |
| **Root cause** | `EmailProviderFactory` chose the tenant's default enabled row even when it was a sink, accepted `EMAIL_PROVIDER=CONSOLE`, and gated its development console fallback on `NODE_ENV` alone; `platform-email-provider.resolver.ts` resolved a non-SMTP platform relay to the console sink. Mail "sent" in production could go nowhere. |
| **Regression test** | `services/api/src/modules/notifications/email/production-sink-retirement.spec.ts` ("EmailProviderFactory in production", "EffectiveEmailProviderService in production"), `packages/config/email-providers.test.js` |
| **QA scenario** | QA-SETTINGS-030 |
| **Scenario** | In production, tenant sink rows, a sink `EMAIL_PROVIDER`, a sink platform relay and the development console fallback are all ignored; SMTP is preferred over a default sink; a tenant whose only providers are sinks resolves to the platform relay; `APP_ENV` production is honoured even when `NODE_ENV` is not. Development and test behaviour is unchanged. |
| **Proven to fail without the fix** | Mutation: forcing `sinkEmailProvidersRetired` to false fails the factory and effective-provider cases. |
| **Note** | After deploy every tenant whose enabled providers are all CONSOLE or DEV sends real mail through the platform relay. Verified on production by a read-only check on 2026-09-13 (TASK-0031 assumption A-02): the relay is enabled as Mailtrap live SMTP, and all 3 production tenants are sink-only. |
| **Fixed** | 2026-09-13, commit 11e987a6 on branch `agent/walkthrough2-providers-logs`, merged into `agent/walkthrough2-integration` |
| **Active** | yes |

### REG-517 — seed-config never creates a sink provider in production

| | |
|---|---|
| **Bug class** | `unvalidated-seed-state` |
| **Module** | `services/api/prisma`, `services/api/src/modules/notifications` |
| **Bug record** | BUG-3501 |
| **Root cause** | `seedTenantConsoleProviders` upserted an enabled default Console provider for every tenant with no enabled provider, and the release runs `seed:config` on every deploy, so production tenants were re-given a sink each release. |
| **Regression test** | `services/api/src/modules/notifications/email/production-sink-retirement.spec.ts` ("seedTenantConsoleProviders") |
| **QA scenario** | QA-SETTINGS-030 |
| **Scenario** | `seedTenantConsoleProviders` returns 0 and performs no read or write when `NODE_ENV` or `APP_ENV` is production; `npm run seed:config` with `APP_ENV=production` against a tenant with no provider creates no "Console Provider" row. |
| **Proven to fail without the fix** | Mutation: forcing `sinkEmailProvidersRetired` to false fails the seed case. |
| **Note** | Existing sink rows stay stored and show as "Not used" in production; a later cleanup is optional. |
| **Fixed** | 2026-09-13, commit 11e987a6 on branch `agent/walkthrough2-providers-logs`, merged into `agent/walkthrough2-integration` |
| **Active** | yes |

### REG-518 — The Email Providers screen described a console sink as delivering mail

| | |
|---|---|
| **Bug class** | `copy-contradicts-configuration` |
| **Module** | `apps/web` |
| **Bug record** | BUG-3501 |
| **Root cause** | `EffectiveProviderPanel` distinguished only "can send" from "cannot send", so a sink provider was reported exactly like SMTP ("Email is sent by this workspace's own provider … over CONSOLE"); the create form defaulted to CONSOLE, was always open, and carried a developer JSON note; the manager's grid column could grow to the table's minimum width, so the page scrolled sideways at 1440px. |
| **Regression test** | `apps/web/app/(authenticated)/settings/notifications/_components/email-delivery-path.spec.ts` |
| **QA scenario** | QA-SETTINGS-031 |
| **Scenario** | The banner never describes a CONSOLE or DEV provider as delivering, including against an API that does not send `deliveryPath`; production offers no sink type; a sink row production ignores reads "Not used" with no Set Default; the form opens only from "Add provider" or "Edit" in a `Dialog`; the note "Configuration JSON is sent to the backend as-is" is absent. |
| **Proven to fail without the fix** | The base screen rendered the sink as delivery and always rendered the form with the JSON note, which the banner and removed-copy assertions forbid. |
| **Note** | Also removes ITEM-0183 occurrence 4. Source assertions use plain `includes` with no newline literals, so CRLF checkouts cannot make them pass vacuously. |
| **Fixed** | 2026-09-13, commit 11e987a6 on branch `agent/walkthrough2-providers-logs`, merged into `agent/walkthrough2-integration` |
| **Active** | yes |

### REG-519 — Delivery Logs: reason column, in-app channel, one name, no checkboxes

| | |
|---|---|
| **Bug class** | `silent-degradation` |
| **Module** | `apps/web`, `services/api/src/modules/notifications` |
| **Bug record** | ITEM-0182 |
| **Root cause** | The delivery log list omitted `errorMessage`, which BUG-3379 stores for NOT_DELIVERED and FAILED rows, so the reason was visible only on the record page; no tenant-wide in-app delivery log existed; `StandardModuleListPage` hardcoded row selection with no action to use it; and one screen went by three names. |
| **Regression test** | `apps/web/app/(authenticated)/settings/_lib/delivery-log-channel.spec.ts`, `services/api/src/modules/notifications/in-app-delivery-logs.spec.ts` |
| **QA scenario** | QA-SETTINGS-032 |
| **Scenario** | The email log lists the Reason beside Status; `?channel=in-app` serves tenant in-app deliveries from `GET /notifications/in-app-delivery-logs` (tenant-scoped from the session, `notification.logs.read` plus REPORTS read, an explicit select with no notification content, a DTO that rejects `tenantId`); navigation, settings group, adapter and page title all read "Delivery Logs"; the Notifications card label equals its page and adapter label; log rows have no selection checkbox. |
| **Proven to fail without the fix** | At the base commit the adapter had no Reason column, no in-app adapter or endpoint existed, and the names disagreed, which the name and column assertions forbid. |
| **Note** | If the Notification Rules page is renamed, navigation, adapter, group and page title must change together; `delivery-log-channel.spec.ts` fails on a partial rename. |
| **Fixed** | 2026-09-13, commit 11e987a6 on branch `agent/walkthrough2-providers-logs`, merged into `agent/walkthrough2-integration` |
| **Active** | yes |


### REG-525 — Platform operators with tenants.update refused on tenant profile save

| | |
|---|---|
| **Bug class** | `divergent-duplicate-guard` |
| **Module** | `services/api/src/modules/super-admin`, `services/api/src/modules/platform-auth` |
| **Bug record** | BUG-3544 |
| **Root cause** | `SuperAdminService.updateTenant` re-checked `actor.roleKeys.includes('system-admin')` after `PlatformRuntimeService.assertModuleWrite` had already passed `tenants.update`. `system-admin` is a tenant role key a platform subject only carries as a guard alias, and `platformAccessForRole` injects it for SUPER_ADMIN and PLATFORM_OWNER only, so PLATFORM_ADMIN, PLATFORM_OPERATIONS and MEMBER saw an enabled Save and were refused with "Only System Admin can edit tenant profile fields." The same idiom gated the direct `PATCH /super-admin/tenants/:id` route through `RolesGuard`. The service also wrote `status`/`subStatus` without a reason and audited nothing. |
| **Regression test** | `services/api/src/modules/super-admin/super-admin.service.spec.ts`, `services/api/src/modules/platform-auth/platform-permissions.spec.ts` |
| **Scenario** | Through the service, SUPER_ADMIN, PLATFORM_OWNER, PLATFORM_ADMIN, PLATFORM_OPERATIONS and MEMBER can save `displayName`; PRESALES_USER, SUPPORT_AGENT and READ_ONLY_AUDITOR get 403; a tenant user carrying the `system-admin` role key and `tenants.update` gets 403; a changed `status` or `subStatus` gets 400 `TENANT_STATUS_REQUIRES_LIFECYCLE_ACTION` naming the Actions-menu lifecycle actions and `POST /api/platform/tenants/{tenantId}/status`; a blank `name` gets 400; one `TENANT_PROFILE_UPDATED` audit row carries `name`/`displayName`/`legalName` before and after. Live: `PATCH /api/platform-runtime/tenants/:id` with `{values:{displayName}}` returns 200 for PLATFORM_ADMIN and PLATFORM_OPERATIONS. |
| **Proven to fail without the fix** | With `super-admin.service.ts` restored to `10d5d148`, 9 of the 16 tests in `super-admin.service.spec.ts` fail — the PLATFORM_ADMIN, PLATFORM_OPERATIONS and MEMBER allow cases, the tenant-user refusal (the old check admitted it), both status refusals, the echoed-status case, the blank-name case and the audit case. |
| **Note** | A status equal to the current one is ignored rather than refused, so a client echoing the whole record is not broken. |
| **Fixed** | 2026-09-25, branch `agent/pah-wp02-rbac` (TASK-0032 WP-02) |
| **Active** | yes |

### REG-526 — Platform routes gated by tenant role keys through RolesGuard

| | |
|---|---|
| **Bug class** | `divergent-duplicate-guard` |
| **Module** | `services/api/src/modules/super-admin`, `services/api/src/modules/leads`, `services/api/src/modules/legal`, `services/api/src/modules/demo-data`, `services/api/src/modules/platform-auth` |
| **Bug record** | BUG-3544 |
| **Root cause** | `SuperAdminController`, `AdminLeadsController`, `AdminLegalController` and `DemoDataController` stacked `RolesGuard` + `@RequireRoles('system-admin', 'system-customizer')` (or `'system-admin'`, or `'SUPER_ADMIN'`) on top of `PlatformPermissionsGuard`. For a platform subject that asked which guard alias `platformAccessForRole` injected, so every role except SUPER_ADMIN, PLATFORM_OWNER and MEMBER was refused on all 105 routes whatever its platform permissions said. |
| **Regression test** | `services/api/src/modules/platform-auth/platform-permissions.spec.ts` |
| **Scenario** | Every route on the four controllers resolves a platform permission; none carries `REQUIRED_ROLES_KEY` metadata; each controller's guards are exactly `[JwtAuthGuard, PlatformPermissionsGuard]`; the set of routes only `platform.*` can reach equals the 24 listed in `SUPER_ADMIN_ONLY_ROUTES`; the narrow keys `platform-users.manage`, `platform.tenants.administer`, `platform.billing.administer`, `platform.legal.administer` and `platform.demoData.delete` are held by SUPER_ADMIN and PLATFORM_OWNER only; a declared `@RequirePlatformPermission` overrides the path-derived permission (LEGAL_REVIEWER holds `legal.read` and is still refused on `super-admin/legal`). |
| **Proven to fail without the fix** | At `10d5d148` the controllers carry `RolesGuard` and role metadata and `RequirePlatformPermission` does not exist, so the guard-list, role-metadata and narrow-route assertions fail. |
| **Note** | Access widened on the 80 routes that carried only the class-level gate, to exactly the holders of each route's existing platform permission; the tenant profile edit widens as ADR-0018 intends, and the slug route admits the PLATFORM_OWNER alias — see the route table in `docs/tasks/TASK-0032-streams/t0032-wp-02-report.md`. |
| **Fixed** | 2026-09-25, branch `agent/pah-wp02-rbac` (TASK-0032 WP-02) |
| **Active** | yes |

### REG-527 — Admin session heartbeat refused, and the refusal shown as a blocking dialog

| | |
|---|---|
| **Bug class** | `permission-family-drift` |
| **Module** | `services/api/src/modules/auth`, `services/api/src/common/guards`, `apps/admin` |
| **Bug record** | BUG-3545 |
| **Root cause** | `POST /auth/activity` required the tenant permission `user-preferences.write` (plus the USER_PREFERENCES matrix privilege). No platform role holds tenant permissions, so only SUPER_ADMIN and PLATFORM_OWNER (the `system-admin` alias trips `hasElevatedTenantRole`) passed. The admin console sends the heartbeat on clicks, and `ErrorProvider`'s global fetch interceptor opened the blocking error dialog for every failed `/api/` response, including this background call. |
| **Regression test** | `services/api/src/modules/auth/auth-activity-authorization.spec.ts`, `services/api/src/common/constants/wiring-invariants.spec.ts`, `apps/admin/lib/background-request.spec.ts` |
| **Scenario** | `POST /api/auth/activity` returns 200 for a session of every one of the 16 platform roles and for a tenant user with no permissions; without a session it is 401 (the handler is not `@Public()`; `JwtAuthGuard` runs). In the admin console a failed heartbeat never opens the error dialog; a heartbeat 401 goes through the refresh-or-session-expired flow; a failed operator action still opens the dialog. |
| **Proven to fail without the fix** | With `auth.controller.ts` restored to `10d5d148`, 17 of the 20 tests in `auth-activity-authorization.spec.ts` fail: all 14 non-elevated platform roles, the tenant user, the metadata test and the no-user test. SUPER_ADMIN and PLATFORM_OWNER passed on the old code, which matches the live reproduction. In `apps/admin` the call-site assertions fail at `10d5d148` because the heartbeat is not marked and the interceptor has no background rule. |
| **Note** | `@AuthenticationOnly()` is the explicit marker; `PermissionsGuard` honours it before reading permission metadata, and the dual-permission invariant exempts only handlers on its reviewed list, so the decorator cannot spread unreviewed. |
| **Fixed** | 2026-09-25, branch `agent/pah-wp02-rbac` (TASK-0032 WP-02) |
| **Active** | yes |

### REG-528 — Role picker offered two "Platform Owner" roles and the legacy Member

| | |
|---|---|
| **Bug class** | `doc-code-drift` |
| **Module** | `apps/admin`, `services/api/src/modules/platform-users`, `services/api/src/modules/platform-auth` |
| **Bug record** | BUG-3547 |
| **Root cause** | `formatPlatformRole` labelled SUPER_ADMIN "Platform Owner (legacy Super Admin)" next to PLATFORM_OWNER, which has identical `platform.*` permissions. The picker offered every enum value, MEMBER included, and the new-user form defaulted to MEMBER. `CreatePlatformUserDto`/`UpdatePlatformUserDto` accepted any `PlatformUserRole`, and the service did not check the role. |
| **Regression test** | `apps/admin/lib/platform-rbac.spec.ts`, `services/api/src/modules/platform-users/platform-users-rbac.spec.ts` |
| **Scenario** | SUPER_ADMIN reads "Platform Super Admin", and no two roles share a label. For a new user the picker offers 14 roles, neither PLATFORM_OWNER nor MEMBER, and defaults to READ_ONLY_AUDITOR. Editing an existing MEMBER still shows "Legacy Member (deprecated)" as their current role. `POST /platform-users` with role PLATFORM_OWNER or MEMBER, and `PATCH /platform-users/:id` changing a role to either, return 400 `PLATFORM_ROLE_NOT_ASSIGNABLE` naming the role to use instead. Saving a MEMBER with their unchanged role succeeds. |
| **Proven to fail without the fix** | With `platform-users.service.ts` restored to `10d5d148`, the 5 retired-role tests in `platform-users-rbac.spec.ts` fail: both creates, both role changes and the message check. At `10d5d148`, `platform-rbac.ts` exports no `platformRoleOptions`, `isAssignablePlatformRole` or `DEFAULT_NEW_PLATFORM_ROLE`, and it labels SUPER_ADMIN "Platform Owner (legacy Super Admin)", so the admin spec fails. |
| **Note** | Until a contract step (ADR-0018), PLATFORM_OWNER stays an alias with `platform.*` in `ROLE_PERMISSIONS`, `platformAccessForRole` and `isPlatformSuperAdmin`. WP-01 migrated its holders to SUPER_ADMIN. |
| **Fixed** | 2026-09-25, branch `agent/pah-wp02-rbac` (TASK-0032 WP-02) |
| **Active** | yes |

### REG-529 — Super Admin is not a bypass: platform-user management by permission, RolesGuard tenant-only

| | |
|---|---|
| **Bug class** | `divergent-duplicate-guard` |
| **Module** | `services/api/src/common/guards`, `services/api/src/modules/platform-users` |
| **Bug record** | BUG-3544 |
| **Root cause** | `RolesGuard` returned true for the literal platform role SUPER_ADMIN before checking anything, and for MEMBER because of its `system-customizer` alias. `PlatformUsersService.assertCanManage` compared role literals. Both were role-name decisions in platform paths, which is the pattern ADR-0018 retires. |
| **Regression test** | `services/api/src/common/guards/roles.guard.spec.ts`, `services/api/src/modules/platform-users/platform-users-rbac.spec.ts` |
| **Scenario** | A SUPER_ADMIN, PLATFORM_OWNER or MEMBER platform subject on a `@RequireRoles` route gets 403 `PLATFORM_PERMISSION_DENIED`. Tenant users are decided by role keys exactly as before. Platform-user list, create, update and disable require `platform-users.manage`. SUPER_ADMIN and PLATFORM_OWNER pass. The other 14 roles get 403, and so does a tenant user carrying `system-admin` and `platform.*` keys. The last-active-Super-Admin invariant still refuses a Super Admin actor. |
| **Proven to fail without the fix** | At `10d5d148`, `RolesGuard` admits SUPER_ADMIN and MEMBER (and PLATFORM_OWNER through its alias), so the three platform-subject cases in `roles.guard.spec.ts` fail. |
| **Note** | No route a platform subject reaches still uses `@RequireRoles`; `platform-permissions.spec.ts` pins that for the four platform controllers. `PermissionsController` keeps `RolesGuard` but declares no role metadata, so the guard does nothing there. |
| **Fixed** | 2026-09-25, branch `agent/pah-wp02-rbac` (TASK-0032 WP-02) |
| **Active** | yes |

### REG-535 — A numeric `*_TTL_SECONDS` value signs tokens for that many seconds

| | |
|---|---|
| **Bug class** | `unit-mismatch-between-consumers` |
| **Module** | `services/api/src/common/config`, `services/api/src/modules/auth` |
| **Bug record** | BUG-3548 |
| **Root cause** | `getClientAccessTokenTtl`, `getClientRefreshTokenTtl`, `getAccessTokenTtl`, `getRefreshTokenTtl` and the agent/remember-me equivalents returned the raw configured string. `parseDurationToMilliseconds` (API, web and admin cookie sizing) read a bare integer as seconds, but `jsonwebtoken` passes an `expiresIn` string through `ms()`, which reads it as milliseconds — so `AUTH_ADMIN_ACCESS_TOKEN_TTL_SECONDS=1800` signed tokens with `exp = iat + 1` inside a cookie that lived thirty minutes. |
| **Regression test** | `services/api/src/common/config/auth.config.spec.ts` |
| **QA scenario** | — |
| **Scenario** | With `AUTH_ADMIN_ACCESS_TOKEN_TTL_SECONDS=1800` an admin access token decodes to `exp - iat = 1800`; the same holds for web access tokens, refresh tokens and agent tokens; `15m`/`7d` keep their meaning; the cookie `maxAge` sized from the returned `accessTokenExpiresIn` equals the signed lifetime; a blank value falls back to the default rather than a zero lifetime. |
| **Proven to fail without the fix** | Mutation: making `normalizeTokenTtl` return the value unchanged fails 7 of the spec's 12 tests. |
| **Note** | The API now reports bare-integer lifetimes as `<n>s` in `accessTokenExpiresIn`/`refreshTokenExpiresIn`; both frontends' parsers already accept the suffix. |
| **Fixed** | 2026-09-25, TASK-0032 WP-03 on branch `agent/pah-wp03-mfa` (see WP-03 report for the commit) |
| **Active** | yes |

### REG-536 — Platform sign-in locks after repeated failures and says nothing different when locked

| | |
|---|---|
| **Bug class** | `missing-brute-force-control` |
| **Module** | `services/api/src/modules/auth` |
| **Bug record** | BUG-3146 |
| **Root cause** | `validatePlatformAdminCredentials` compared the password and returned; no counter, no lock, no audit row. Platform operators — the most privileged accounts — were the only ones with no lockout. |
| **Regression test** | `services/api/src/modules/auth/platform-login-lockout.spec.ts` |
| **QA scenario** | — |
| **Scenario** | Five wrong passwords for a platform user set `lockedUntil` 30 minutes ahead and reset the counter; the correct password is then refused; an unknown address, a wrong password and a locked account return the identical 401 body (`Invalid admin credentials.`); after the lock expires the correct password signs in and clears the counter; failures and the lock are written to the platform audit log. Wrong MFA codes count toward the same lock (REG-540). |
| **Proven to fail without the fix** | Mutation: removing the `isLocked`/`registerFailure` calls from the sign-in path fails 3 of the spec's 4 tests. |
| **Note** | Thresholds are fixed at 5 failures / 30 minutes (the tenant defaults); there is no platform security-settings store. |
| **Fixed** | 2026-09-25, TASK-0032 WP-03 on branch `agent/pah-wp03-mfa` (see WP-03 report for the commit) |
| **Active** | yes |

### REG-537 — TOTP matches the RFC test vectors

| | |
|---|---|
| **Bug class** | `algorithm-drift` |
| **Module** | `services/api/src/modules/auth/mfa` |
| **Bug record** | ITEM-0197 |
| **Root cause** | New code (ADR-0019). A TOTP implementation that is subtly wrong still yields six plausible digits that never match the phone. |
| **Regression test** | `services/api/src/modules/auth/mfa/totp.spec.ts` |
| **QA scenario** | — |
| **Scenario** | HOTP matches RFC 4226 Appendix D; TOTP (SHA1, 8 digits) matches RFC 6238 Appendix B at all six times; ±1 step accepted, ±2 refused; replay of the last accepted step or earlier refused. |
| **Proven to fail without the fix** | Pinned against published vectors; any change to truncation, counter encoding or base32 fails them. |
| **Note** | — |
| **Fixed** | 2026-09-25, TASK-0032 WP-03 on branch `agent/pah-wp03-mfa` (see WP-03 report for the commit) |
| **Active** | yes |

### REG-538 — MFA setup stays pending until confirmed; one code, one use

| | |
|---|---|
| **Bug class** | `replay-and-pending-state` |
| **Module** | `services/api/src/modules/auth/mfa` |
| **Bug record** | ITEM-0197 |
| **Root cause** | New code (ADR-0019). |
| **Regression test** | `services/api/src/modules/auth/mfa/mfa.service.spec.ts` |
| **QA scenario** | — |
| **Scenario** | Starting setup stores an encrypted pending seed without enabling MFA; restarting replaces it; a wrong confirmation code leaves MFA off; confirming records the step so the confirmation code cannot also complete a sign-in; a code accepted once is refused the second time (compare-and-set on `mfaLastUsedStep`); no seed is stored when `SECRET_ENCRYPTION_KEY` is unset. |
| **Proven to fail without the fix** | Mutation: removing the last-used-step condition from the verify write fails 2 tests. |
| **Note** | — |
| **Fixed** | 2026-09-25, TASK-0032 WP-03 on branch `agent/pah-wp03-mfa` (see WP-03 report for the commit) |
| **Active** | yes |

### REG-539 — Recovery codes work once, on one account, and regeneration invalidates the old set

| | |
|---|---|
| **Bug class** | `single-use-credential` |
| **Module** | `services/api/src/modules/auth/mfa` |
| **Bug record** | ITEM-0197 |
| **Root cause** | New code (ADR-0019). |
| **Regression test** | `services/api/src/modules/auth/mfa/mfa.service.spec.ts`, `recovery-codes.spec.ts` |
| **QA scenario** | — |
| **Scenario** | Ten codes shown once and stored as keyed hashes bound to the account id; a code works once regardless of case/spacing; another account cannot use it; regenerating needs a current TOTP and invalidates every earlier code; disable needs the password and a TOTP or recovery code. |
| **Proven to fail without the fix** | The single-use condition is `usedAt: null` in the consuming `updateMany`; the spec fails if the filter is dropped (second use would pass). |
| **Note** | — |
| **Fixed** | 2026-09-25, TASK-0032 WP-03 on branch `agent/pah-wp03-mfa` (see WP-03 report for the commit) |
| **Active** | yes |

### REG-540 — Sign-in owes a second factor: challenge, no cookie, single-use verify, lockout

| | |
|---|---|
| **Bug class** | `auth-step-skipped` |
| **Module** | `services/api/src/modules/auth` |
| **Bug record** | ITEM-0197 |
| **Root cause** | New code (ADR-0019). Login used to issue tokens in one step. |
| **Regression test** | `services/api/src/modules/auth/mfa/mfa-login.spec.ts` |
| **QA scenario** | — |
| **Scenario** | An enrolled tenant user or platform operator receives `{ mfaRequired, challengeKind: VERIFY, challengeToken }` with no tokens and no `Set-Cookie`; tenant `security.mfaRequired` sends an unenrolled user through SETUP_REQUIRED; `JwtAuthGuard` refuses the challenge token as an access token; verify issues exactly one session (the challenge is spent), with audit `mfaResult` PASSED or RECOVERY_CODE_USED; a challenge for one client is refused by the other; five wrong codes lock the account, after which both the valid code and the password are refused; wrong codes are audited as AUTH_LOGIN_FAILED / MFA_CODE_INVALID / FAILED. |
| **Proven to fail without the fix** | Written with the feature; the controller cases fail if `setAuthCookies` runs before the challenge branch. |
| **Note** | Platform MFA is optional; no platform SETUP_REQUIRED flow exists (owner decision pending). |
| **Fixed** | 2026-09-25, TASK-0032 WP-03 on branch `agent/pah-wp03-mfa` (see WP-03 report for the commit) |
| **Active** | yes |

### REG-541 — An administrator MFA reset cannot leave the tenant or the row scope

| | |
|---|---|
| **Bug class** | `cross-tenant-write` |
| **Module** | `services/api/src/modules/auth/mfa`, `services/api/src/modules/users`, `services/api/src/modules/platform-users` |
| **Bug record** | ITEM-0197 |
| **Root cause** | New code (ADR-0019). |
| **Regression test** | `services/api/src/modules/auth/mfa/mfa.service.spec.ts`, `services/api/src/modules/platform-users/platform-user-mfa-reset.spec.ts` |
| **QA scenario** | — |
| **Scenario** | A tenant global admin resets a same-tenant user (seed, codes cleared; sessions revoked; audited with the admin as actor); the same admin targeting a user in another tenant gets USER_NOT_FOUND and nothing changes; an admin whose USERS write scope is USER cannot reset someone else; nobody can reset their own MFA this way; a platform reset is refused for anyone `assertCanManage` refuses and the MFA service is never called. |
| **Proven to fail without the fix** | Mutation: removing both the tenant filter and the row scope from the target lookup fails 2 tests. |
| **Note** | — |
| **Fixed** | 2026-09-25, TASK-0032 WP-03 on branch `agent/pah-wp03-mfa` (see WP-03 report for the commit) |
| **Active** | yes |

### REG-542 — No MFA secret reaches an audit row or a log line

| | |
|---|---|
| **Bug class** | `secret-in-log` |
| **Module** | `services/api/src/modules/auth/mfa` |
| **Bug record** | ITEM-0197 |
| **Root cause** | New code (ADR-0019). |
| **Regression test** | `services/api/src/modules/auth/mfa/mfa.service.spec.ts` |
| **QA scenario** | — |
| **Scenario** | Across setup, confirm, a failed code, a recovery-code sign-in, regeneration and disable, no audit payload or Nest Logger call contains the seed, the manual key, the otpauth URI, a TOTP, the password or any recovery code. |
| **Proven to fail without the fix** | Spies on every Logger level and on AuditService.log. |
| **Note** | — |
| **Fixed** | 2026-09-25, TASK-0032 WP-03 on branch `agent/pah-wp03-mfa` (see WP-03 report for the commit) |
| **Active** | yes |

### REG-543 — Every platform sign-in outcome is audited, without the attempted password

| | |
|---|---|
| **Bug class** | `missing-audit-trail` |
| **Module** | `services/api/src/modules/auth` |
| **Bug record** | BUG-3567 — platform sign-in not audited (found by TASK-0032 WP-07) |
| **Root cause** | Tenant sign-ins wrote `AUTH_LOGIN_*` rows through `logTenantAuthEvent`; `adminLogin` wrote nothing, so the platform audit log had no source for operator sign-ins or failed attempts. |
| **Regression test** | `services/api/src/modules/auth/platform-login-audit.spec.ts` |
| **QA scenario** | — |
| **Scenario** | Success writes `AUTH_LOGIN_SUCCEEDED` (`tenantId: 'platform'`, actor = operator, `mfaResult`, session id, forwarded IP and user agent); wrong password, locked account, unknown address (no actor, entity = the address tried) and wrong MFA code write `AUTH_LOGIN_FAILED` with the `failureReason`; every failure keeps the identical 401 body; no row contains the attempted password. |
| **Proven to fail without the fix** | Mutation: making `logPlatformAuthEvent` return early fails 4 of the spec's 5 tests. |
| **Note** | Same snapshot shape as tenant sign-in rows, so the audit screens read both alike. |
| **Fixed** | 2026-09-25, TASK-0032 WP-03 on branch `agent/pah-wp03-mfa` (see WP-03 report for the commit) |
| **Active** | yes |

### REG-550 — Individual partner onboarding asked for a company registration number

| | |
|---|---|
| **Bug class** | `type-blind-required-field` |
| **Module** | `services/api/src/modules/partner-experience`, `apps/landing/app/partners/onboarding` |
| **Bug record** | BUG-3549 |
| **Root cause** | `validatePartnerOnboardingData` applied one required-field list to every applicant regardless of `Partner.type`, including `registrationNumber` — a company registration number an individual does not have and the onboarding form offered no alternative for, even though the form already receives `invitation.partner.type`. |
| **Regression test** | `services/api/src/modules/partners/partner-type-policy.spec.ts` |
| **Scenario** | An INDIVIDUAL applicant's onboarding submission missing `registrationNumber` but carrying `nationalIdNumber` passes validation; a COMPANY applicant is still required to provide `registrationNumber` and is never asked for `nationalIdNumber`. |
| **Fixed** | 2026-09-25, branch `agent/pah-wp04-partners` |
| **Active** | yes |

### REG-551 — Admin partner create/update accepted any identity-field combination for either type

| | |
|---|---|
| **Bug class** | `type-blind-required-field` |
| **Module** | `services/api/src/modules/partners` |
| **Bug record** | BUG-3549 |
| **Root cause** | `CreatePartnerDto`/`UpdatePartnerDto` left `companyName`/`contactFirstName`/`contactLastName` all optional with no server-side rule tying them to `type` — a COMPANY partner could be created with no company name, an INDIVIDUAL partner with no name at all. |
| **Regression test** | `services/api/src/modules/partners/partner-type-policy.spec.ts` |
| **Scenario** | `POST /partners` with `type: COMPANY` and no `companyName` → 400 naming the missing field; `type: INDIVIDUAL` with no `contactFirstName`/`contactLastName` → 400; an INDIVIDUAL is never asked for `companyName`. |
| **Fixed** | 2026-09-25, branch `agent/pah-wp04-partners` |
| **Active** | yes |

### REG-552 — `POST /partners` (admin create) had no duplicate detection at all

| | |
|---|---|
| **Bug class** | `missing-duplicate-check` |
| **Module** | `services/api/src/modules/partners` |
| **Bug record** | BUG-3550 |
| **Root cause** | `PartnersService.create()` inserted a `Partner` row unconditionally. Unlike the public inquiry path (`submitInquiry`, weak email/company-name check), the internal admin path — and the identical "runtime create" path through `platform-runtime.service.ts` — had no check on `email`, `taxId` or `companyName` at all. |
| **Regression test** | `services/api/src/modules/partners/partner-duplicate-detection.spec.ts`, `partners-audit.spec.ts` |
| **Scenario** | `POST /partners` with an email, tax id (any punctuation/case) or company name (COMPANY only) already held by an existing partner → `409 Conflict` naming the existing partner's display name, code and status. |
| **Fixed** | 2026-09-25, branch `agent/pah-wp04-partners` |
| **Active** | yes |

### REG-553 — Qualifying an inquiry with no `partnerId` could create a duplicate partner

| | |
|---|---|
| **Bug class** | `missing-duplicate-check` |
| **Module** | `services/api/src/modules/partner-experience` |
| **Bug record** | BUG-3550 |
| **Root cause** | `qualifyInquiry()` created a new `Partner` whenever `inquiry.partnerId` was unset, with no check against existing partners sharing the same email/company name — reachable for any inquiry that predates `submitInquiry`'s partner-linking (imported data, or a row inserted by another path). |
| **Regression test** | `services/api/src/modules/partners/partner-duplicate-detection.spec.ts`, `services/api/src/modules/partner-experience/partnership-model-conversion.spec.ts` |
| **Scenario** | `qualifyInquiry` on an inquiry with `partnerId: null` whose email already belongs to another partner → `409 Conflict` before the transaction opens, no second `Partner` row created. An inquiry that already carries `partnerId` (the normal case) is unaffected — it still updates in place. |
| **Fixed** | 2026-09-25, branch `agent/pah-wp04-partners` |
| **Active** | yes |

### REG-554 — No duplicate detection on registration number / tax ID anywhere

| | |
|---|---|
| **Bug class** | `missing-duplicate-check` |
| **Module** | `services/api/src/modules/partner-experience`, `services/api/src/modules/partners` |
| **Bug record** | BUG-3550 |
| **Root cause** | `registrationNumber` (and its INDIVIDUAL counterpart `nationalIdNumber`) is not a `Partner`/`PartnerInquiry` column — it exists only inside `PartnerOnboardingSubmission.data` — so nothing ever compared one applicant's value against another's, and `taxId` (a real column) was never checked at onboarding submission time either. |
| **Regression test** | `services/api/src/modules/partners/partner-duplicate-detection.spec.ts` |
| **Scenario** | Submitting onboarding data whose `registrationNumber`/`nationalIdNumber` or `taxInformation.taxId` (normalised) matches another partner's most recent submission → `409 Conflict`; the applying partner's own prior submissions never match themselves. |
| **Fixed** | 2026-09-25, branch `agent/pah-wp04-partners` |
| **Active** | yes |

### REG-555 — `partners.service.ts` mutations never reached the platform audit trail

| | |
|---|---|
| **Bug class** | `missing-audit-trail` |
| **Module** | `services/api/src/modules/partners` |
| **Bug record** | BUG-3551 |
| **Root cause** | `PartnersService` had no `AuditService` dependency. Create, update, every lifecycle transition, referral-link create/enable/disable/expire/regenerate, and commission create/update were written only to `PartnerTimeline` (partner-scoped, free-text `eventType`), never to `AuditService`/`PlatformAuditLog` — unlike `leads.service.ts`, the sibling funnel, which has audited 7 actions from the start. |
| **Regression test** | `services/api/src/modules/partners/partners-audit.spec.ts` |
| **Scenario** | Creating, updating or transitioning a partner's lifecycle writes an `AuditService.log()` call with `tenantId: 'platform'`, the acting platform user id, and a snapshot excluding `applicationSnapshot`/`notes`. |
| **Fixed** | 2026-09-25, branch `agent/pah-wp04-partners` |
| **Active** | yes |

### REG-556 — `partner-experience.service.ts` mutations never reached the platform audit trail

| | |
|---|---|
| **Bug class** | `missing-audit-trail` |
| **Module** | `services/api/src/modules/partner-experience` |
| **Bug record** | BUG-3551 |
| **Root cause** | `PartnerExperienceService` had no `AuditService` dependency. Inquiry qualify/reject, onboarding invitation/submission/review, partner activation and partner-lead review all went through `PartnerTimeline` + email only. A compliance officer querying the platform audit log for "who activated this partner" or "who approved this onboarding" found nothing. |
| **Regression test** | `services/api/src/modules/partner-experience/partner-experience-audit.spec.ts` |
| **Scenario** | Qualifying/rejecting an inquiry, deciding an onboarding review, activating a partner, or deciding a partner-lead review each write an `AuditService.log()` call with `tenantId: 'platform'` and the deciding platform user's id. |
| **Fixed** | 2026-09-25, branch `agent/pah-wp04-partners` |
| **Active** | yes |

### REG-557 — Lead attribution correction accepted a non-ACTIVE partner

| | |
|---|---|
| **Bug class** | `inconsistent-invariant-enforcement` |
| **Module** | `services/api/src/modules/leads` |
| **Bug record** | BUG-3550 (owner brief, lead↔partner assignment UX) |
| **Root cause** | `LeadsService.correctAttribution()` checked only that the chosen partner exists, not its status — looser than the *automatic* referral-code attribution path (`PartnerReferralResolverService.resolve()`), which has refused a non-ACTIVE partner (`LeadAttributionStatus.INACTIVE_PARTNER`) since it was written. A manual correction could attribute a lead to a suspended, inactive, terminated, rejected or still-draft partner with no warning. |
| **Regression test** | `services/api/src/modules/leads/lead-attribution-correction.spec.ts` |
| **Scenario** | `PATCH /super-admin/leads/:leadId/attribution` with a `partnerId` whose `status !== ACTIVE` → 400 naming the partner and its current status; the same call with an ACTIVE partner succeeds as before. |
| **Fixed** | 2026-09-25, branch `agent/pah-wp04-partners` |
| **Active** | yes |

### REG-558 — Re-saving the same lead attribution wrote a second history row

| | |
|---|---|
| **Bug class** | `spurious-audit-noise` |
| **Module** | `services/api/src/modules/leads` |
| **Bug record** | BUG-3550 (owner brief, lead↔partner assignment UX) |
| **Root cause** | `correctAttribution()` always wrote a `LeadAttributionCorrection` row and a `PartnerTimeline` entry, even when the submitted `partnerId`/`referralLinkId` were identical to what the lead already carried — recording a "correction" that changed nothing. |
| **Regression test** | `services/api/src/modules/leads/lead-attribution-correction.spec.ts` |
| **Scenario** | Submitting the same `partnerId` (and same/absent `referralLinkId`) a lead already has returns success with `attributionUnchanged: true` and writes nothing new; changing the referral link, the partner, or clearing an existing attribution still writes a correction as before. |
| **Fixed** | 2026-09-25, branch `agent/pah-wp04-partners` |
| **Active** | yes |

### REG-559 — Admin lead partner selector let an operator pick, and submit, a change the server always refused

| | |
|---|---|
| **Bug class** | `frontend-backend-contract-mismatch` |
| **Module** | `apps/admin` |
| **Bug record** | BUG-3550 (owner brief, lead↔partner assignment UX) |
| **Root cause** | The leads runtime form's `partnerId` field was a plain editable lookup with no status filter, fed by the generic `PATCH /super-admin/leads/:id`. `LeadsService.updateLead()` has refused a `partnerId` change through that route since the attribution-correction endpoint was built — so the field could be edited and "saved" only to 400, and any partner regardless of status appeared in the picker. |
| **Regression test** | `apps/admin/app/_components/runtime/runtime-form.tsx` — no admin component test harness exists in this repo for its behaviour; covered at the unit level by REG-557/REG-558 (the endpoint this panel calls); verified by `npm run check-types` and manual reasoning against its read-only/visible-when field handling (both pre-existing, exercised elsewhere). |
| **Scenario** | The `partnerId` field on `/leads/[leadId]` is now read-only and its lookup (when shown elsewhere, e.g. on create) is filtered to `status=ACTIVE`; a "Partner attribution" panel on the lead record page performs reassignment/removal through `PATCH /super-admin/leads/:leadId/attribution` with a required reason and a confirmation dialog, and its lookup shows each candidate's type and status in the option label. |
| **Fixed** | 2026-09-25, branch `agent/pah-wp04-partners` |
| **Active** | yes |

### REG-560 — Placeholder editor offered every group regardless of contract type

| | |
|---|---|
| **Bug class** | `fail-open-scope` |
| **Module** | `services/api/src/modules/contracts` |
| **Bug record** | BUG-3552 |
| **Root cause** | `CONTRACT_PLACEHOLDER_REGISTRY`'s `allowedContractTypes` field existed but nothing populated or read it, and `listPlaceholderDefinitions` returned the whole registry unconditionally — a partner onboarding template's editor offered `customer.*`/`lead.*`/`tenant.*` groups it could never resolve. |
| **Regression test** | `services/api/src/modules/contracts/placeholder-context.spec.ts` |
| **Scenario** | `contractAllowedSourceEntities(ContractType.PARTNER_AGREEMENT)` excludes `customer`/`lead`/`tenant`/`implementation`; `GET /contracts/placeholder-definitions?contractType=PARTNER_AGREEMENT` returns only the partner-family groups plus the always-available ones. |
| **Fixed** | 2026-09-25, branch `agent/pah-wp05-agreements` |
| **Active** | yes |

### REG-561 — `customer.*` resolvable pre-conversion only when a lead legitimately supports it

| | |
|---|---|
| **Bug class** | `fail-open-scope` |
| **Module** | `services/api/src/modules/contracts` |
| **Bug record** | BUG-3552 |
| **Root cause** | Without context narrowing, a `CUSTOMER_AGREEMENT` with no `customerAccountId` and no `relatedLeadId` would still list `customer.*` as offered/required, with no way to tell a legitimate lead-sourced agreement from one with no supporting relationship at all. |
| **Regression test** | `services/api/src/modules/contracts/placeholder-context.spec.ts` |
| **Scenario** | `contractInstanceContextEntities(CUSTOMER_AGREEMENT, {})` excludes `customer`; the same call with `{ relatedLeadId }` includes it — matching `resolveSource('lead', …)`, which resolves `customer.*` directly from Lead fields. |
| **Fixed** | 2026-09-25, branch `agent/pah-wp05-agreements` |
| **Active** | yes |

### REG-562 — Saving a template did not refuse an out-of-context placeholder

| | |
|---|---|
| **Bug class** | `fail-open-scope` |
| **Module** | `services/api/src/modules/contracts` |
| **Bug record** | BUG-3552 |
| **Root cause** | `createTemplate`/`createTemplateVersion` sanitised and stored `contentHtml` without checking whether its placeholders belonged to the template's `contractType`'s context. |
| **Regression test** | `services/api/src/modules/contracts/contracts.agreement-guards.spec.ts` |
| **Scenario** | Creating a `PARTNER_AGREEMENT` template whose body includes `{{customer.legalName}}` is refused with a 400 naming the token and why; `listTemplates`/`getTemplate` additionally surface `contextIssues` for templates already saved with an out-of-context token (read-only — nothing is mutated). |
| **Fixed** | 2026-09-25, branch `agent/pah-wp05-agreements` |
| **Active** | yes |

### REG-563 — Missing-relationship placeholders reported as a generic missing-value error

| | |
|---|---|
| **Bug class** | `silent-degradation` |
| **Module** | `services/api/src/modules/contracts` |
| **Bug record** | BUG-3552 |
| **Root cause** | `assertValidContractPlaceholderValues` reported every unmet required placeholder identically ("X is required"), whether the platform simply had not filled in a value yet or the agreement was never linked to the entity that value comes from — the operator could not tell which relationship to add. |
| **Regression test** | `services/api/src/modules/contracts/contracts.agreement-guards.spec.ts`, `placeholder-context.spec.ts` |
| **Scenario** | Sending a `CUSTOMER_AGREEMENT` with no customer/lead/onboarding linked and a required `{{customer.legalName}}` token fails with "Customer legal name cannot be resolved because this agreement is not associated with a customer." A lead-linked agreement with the same template is not blocked. |
| **Fixed** | 2026-09-25, branch `agent/pah-wp05-agreements` |
| **Active** | yes |

### REG-564 — A stringified `undefined`/`null`/`[object Object]` could reach a rendered agreement

| | |
|---|---|
| **Bug class** | `assertion-without-a-check` |
| **Module** | `services/api/src/modules/contracts` |
| **Bug record** | BUG-3552 |
| **Root cause** | `renderContractPlaceholders` stringified whatever value it was given (`String(values[key])`) with no check that the result was a real value rather than an artifact of `undefined`/`null`/an object reaching `String()` upstream. |
| **Regression test** | `services/api/src/modules/contracts/contracts.domain.spec.ts` |
| **Scenario** | A placeholder value of `undefined`, the string `'null'`, or `String({})` all resolve to the placeholder's normal empty/token fallback instead of printing the literal; ordinary prose containing the word "null" ("This clause is null and void.") is untouched, proving the guard checks the substituted value, not surrounding text. |
| **Fixed** | 2026-09-25, branch `agent/pah-wp05-agreements` |
| **Active** | yes |

### REG-565 — An inactive/terminated/suspended/rejected partner could source a new agreement

| | |
|---|---|
| **Bug class** | `authorization-missing` |
| **Module** | `services/api/src/modules/contracts` |
| **Bug record** | BUG-3553 |
| **Root cause** | `validateCounterparty` checked only that `partnerId` was present, never the partner's status — discovery D3 scenario 20. |
| **Regression test** | `services/api/src/modules/contracts/agreement-source-guards.spec.ts`, `contracts.agreement-guards.spec.ts` |
| **Scenario** | Creating any agreement with `partnerId` pointing at a `TERMINATED`/`REJECTED`/`SUSPENDED`/`INACTIVE` partner is refused with a 400 naming the partner and its status; an in-pipeline status (`AGREEMENT_DRAFTING`, `ACTIVE`, …) is unaffected. |
| **Fixed** | 2026-09-25, branch `agent/pah-wp05-agreements` |
| **Active** | yes |

### REG-566 — An archived/lost/converted/unqualified lead could source a new agreement

| | |
|---|---|
| **Bug class** | `authorization-missing` |
| **Module** | `services/api/src/modules/contracts` |
| **Bug record** | BUG-3553 |
| **Root cause** | `resolveSource('lead', id)` only checked the lead existed, never its status — discovery D3 scenario 21. |
| **Regression test** | `services/api/src/modules/contracts/agreement-source-guards.spec.ts` |
| **Scenario** | Creating an agreement with `relatedLeadId` pointing at an `ARCHIVED`/`CLOSED_LOST`/`UNQUALIFIED`/`CONVERTED` lead is refused; a `QUALIFIED` lead is unaffected. |
| **Fixed** | 2026-09-25, branch `agent/pah-wp05-agreements` |
| **Active** | yes |

### REG-567 — An archived/churned customer could source a new agreement

| | |
|---|---|
| **Bug class** | `authorization-missing` |
| **Module** | `services/api/src/modules/contracts` |
| **Bug record** | BUG-3553 |
| **Root cause** | Neither `validateCounterparty` nor `resolveSource('customer'/'onboarding', …)` checked `CustomerAccount.status` — discovery D3 scenario 22. |
| **Regression test** | `services/api/src/modules/contracts/agreement-source-guards.spec.ts` |
| **Scenario** | Creating an agreement with `customerAccountId` pointing at an `ARCHIVED`/`CHURNED` customer is refused; a `SUSPENDED` customer (reversible) is unaffected. |
| **Fixed** | 2026-09-25, branch `agent/pah-wp05-agreements` |
| **Active** | yes |

### REG-568 — A lead attributed to a different partner could be linked to that partner's agreement

| | |
|---|---|
| **Bug class** | `authorization-missing` |
| **Module** | `services/api/src/modules/contracts` |
| **Bug record** | BUG-3553 |
| **Root cause** | Nothing checked that `relatedLeadId` and `partnerId`, when both set on the same agreement, were actually the same relationship — discovery D3 scenario 4 ("SUPPORTED, unvalidated combo"). |
| **Regression test** | `services/api/src/modules/contracts/agreement-source-guards.spec.ts`, `contracts.agreement-guards.spec.ts` |
| **Scenario** | Creating a `PARTNER_AGREEMENT` with `partnerId: p-1` and `relatedLeadId` pointing at a lead whose own `partnerId` is `p-2` is refused; a direct (unattributed) lead, or one already attributed to `p-1`, is accepted. |
| **Fixed** | 2026-09-25, branch `agent/pah-wp05-agreements` |
| **Active** | yes |

### REG-569 — No protection against a duplicate non-terminal agreement

| | |
|---|---|
| **Bug class** | `assertion-without-a-check` |
| **Module** | `services/api/src/modules/contracts` |
| **Bug record** | BUG-3553 |
| **Root cause** | `POST /contracts` generated a fresh `reference('CON')` per call with no uniqueness or prior-agreement check — discovery D3 scenario 27: two identical calls each succeeded and created two separate rows. |
| **Regression test** | `services/api/src/modules/contracts/agreement-source-guards.spec.ts`, `contracts.agreement-guards.spec.ts` |
| **Scenario** | Creating a second `PARTNER_AGREEMENT` for the same `partnerId` while an earlier one is not `DECLINED`/`VOIDED`/`SUPERSEDED`/`TERMINATED`/`ARCHIVED` fails with 409, naming the existing agreement's number. `copy()`, `AMENDMENT` and `RENEWAL` are exempt by design. |
| **Fixed** | 2026-09-25, branch `agent/pah-wp05-agreements` |
| **Active** | yes |

### REG-570 — Contracts module had zero `AuditService` calls across its mutating endpoints

| | |
|---|---|
| **Bug class** | `service-authorization-hidden` |
| **Module** | `services/api/src/modules/contracts` |
| **Bug record** | BUG-3231 |
| **Root cause** | `ContractTimeline` (a per-contract, non-queryable trail) was the only record of contract mutation; `rg "AuditService\|audit\.log"` found no matches across 31 mutating endpoints. |
| **Regression test** | `services/api/src/modules/audit/lifecycle-audit-coverage.spec.ts`, `services/api/src/modules/contracts/contracts.agreement-guards.spec.ts` |
| **Scenario** | Creating, updating, voiding, terminating, amending, renewing, sending for signature, approving, and every party/field/template mutation now write a `PlatformAuditLog` row (`tenantId: 'platform'`) alongside the existing `ContractTimeline` row, via the same `timeline`/`timelineTx` helper both write through. `lifecycle-audit-coverage.spec.ts` fails if a future write method on `ContractsService` is added without being classified audited/exempt. |
| **Fixed** | 2026-09-25, branch `agent/pah-wp05-agreements` |
| **Active** | yes |

### REG-571 — Public signing events (sign/decline/changes-requested) left no attributable audit row

| | |
|---|---|
| **Bug class** | `service-authorization-hidden` |
| **Module** | `services/api/src/modules/contracts` |
| **Bug record** | BUG-3231 |
| **Root cause** | `completeSignature`/`declineSignature`/`requestSignatureChanges` wrote only a `ContractTimeline` row with `actorType: 'SIGNER'`; none reached `AuditService`, so the platform's queryable audit surface never recorded who signed, declined, or requested changes on an executed agreement. |
| **Regression test** | `services/api/src/modules/contracts/contracts.agreement-guards.spec.ts` |
| **Scenario** | Completing a signature writes a `PlatformAuditLog` row with `actorUserId: null` and the signer's name/email/role in `afterSnapshot` — proving `AuditService.log` accepts and correctly stores a null platform actor for a non-platform event. |
| **Fixed** | 2026-09-25, branch `agent/pah-wp05-agreements` |
| **Active** | yes |

### REG-572 — The typed-signature style picker was never sent to the API

| | |
|---|---|
| **Bug class** | `declared-but-unwired-step` |
| **Module** | `apps/landing`, `services/api/src/modules/contracts` |
| **Bug record** | BUG-3554 |
| **Root cause** | `signing-experience.tsx` held a `typedStyle` state and rendered a `<select>` for it, but `POST /public/signatures/:token/sign` was only ever called with `typedName`; the field never left the browser. `CompleteSignatureDto` had no `typedStyle` field to receive it. |
| **Regression test** | `services/api/src/modules/contracts/contracts.agreement-guards.spec.ts` |
| **Scenario** | Choosing "Script" in the signing UI now sends `typedStyle: 'SCRIPT'`, validated server-side against `TYPED_SIGNATURE_STYLES` (`CLASSIC`/`SCRIPT`/`FORMAL`) and persisted to `SignatureEvidence.typedStyle`. |
| **Fixed** | 2026-09-25, branch `agent/pah-wp05-agreements` |
| **Active** | yes |

### REG-573 — A signed document rendered every typed signature identically, regardless of the chosen style

| | |
|---|---|
| **Bug class** | `silent-degradation` |
| **Module** | `services/api/src/modules/contracts` |
| **Bug record** | BUG-3554 |
| **Root cause** | `generateDocument`'s evidence-driven substitution always emitted `<strong>{name}</strong>` with no style information, and the PDF/DOCX renderers had no path to pick a font per signature even if it had. |
| **Regression test** | `services/api/src/modules/contracts/contracts.domain.spec.ts` |
| **Scenario** | A `SCRIPT`-styled signature renders in `Times-Italic` in the generated PDF (distinct from `CLASSIC`'s `Helvetica`) and as an actual `Times New Roman` run in the DOCX's `word/document.xml`, surviving regeneration from stored `SignatureEvidence` since the style is persisted, not recomputed. |
| **Fixed** | 2026-09-25, branch `agent/pah-wp05-agreements` |
| **Active** | yes |

### REG-574 — Expired signature requests kept showing `SENT`/`VIEWED` to the admin indefinitely

| | |
|---|---|
| **Bug class** | `stale-read-model-of-a-write-rule` |
| **Module** | `services/api/src/modules/contracts` |
| **Bug record** | BUG-3553 (Admin agreement UX) |
| **Root cause** | `assertTokenUsable` reactively refused an expired signer link, but nothing transitioned `SignatureRequest.status`/`SignatureRecipient.status` to `EXPIRED` on the admin side — discovery D3 scenario 16. No scheduler (`@Cron`/`@Interval`) exists anywhere in this repository to sweep it. Also folds in the dead `/signature-requests/:id/remind` route, a byte-for-byte duplicate of `/resend` that nothing in the frontend called. |
| **Regression test** | `services/api/src/modules/contracts/contracts.agreement-guards.spec.ts` |
| **Scenario** | Opening a `SENT`/`VIEWED`/`PARTIALLY_SIGNED` signature request past its `expiresAt` transitions it (and its still-open recipients) to `EXPIRED`, writes a `SIGNATURE_REQUEST_EXPIRED` timeline/audit row, and is durable on the next read by anyone — not merely displayed differently for the caller who happened to open it. The contracts list also *displays* (without writing) the same computed status. `POST /signature-requests/:id/remind` no longer exists; `/resend` is the one action. |
| **Fixed** | 2026-09-25, branch `agent/pah-wp05-agreements` |
| **Active** | yes |

### REG-575 — Redaction covered auth secrets only; national-id and bank-account keys reached the sanitized error log

| | |
|---|---|
| **Bug class** | `incomplete-redaction-denylist` |
| **Module** | `services/api/src/common/errors/sanitize-error-log.ts` |
| **Bug record** | BUG-3555 |
| **Root cause** | `SENSITIVE_KEY_PATTERNS` was a generic auth-token/credential denylist (`password`, `token`, `secret`, …). It did not cover the PII/financial fields AGENTS.md's own Security checklist names ("national ids or bank details") — a `cnic`, `nationalId`, `ssn`, `taxIdentifier`, `bankAccountNumber`, `accountNumber`, `routingNumber`, `cardNumber`, `cvv`, `pin` or `signingKey` field inside `details`/`cause` reached the persisted `ErrorLog` row unredacted. |
| **Regression test** | `services/api/src/common/errors/sanitize-error-log.spec.ts` |
| **Scenario** | An object containing `cnic`, `nationalId`, `ssn`, `taxIdentifier`, `bankAccountNumber`, `accountNumber`, `routingNumber`, `cardNumber`, `cvv` and `signingKey` is passed to `sanitizeForErrorLog`; every one of those fields comes back `[REDACTED]`, while unrelated fields containing the substring "account" (`accountId`, `accountStatus`) are left intact — the list is deliberately narrower than a bare `account`/`bank` match, which would erase harmless reference fields. |
| **Proven to fail without the fix** | Yes — reverting the added key patterns fails this test (the pre-fix denylist has none of `iban/cnic/ssn/nationalid/taxid/bankaccount/accountnumber/routingnumber/cardnumber/cvv/cvc/pin/signingkey/privatekey`). |
| **Fixed** | 2026-09-25, merged as `9abb01f4` on branch `agent/pah-wp06-monitoring` |
| **Active** | yes |

### REG-576 — Redaction never scanned free text; a secret interpolated into a stack trace or message survived

| | |
|---|---|
| **Bug class** | `keyed-redaction-only-free-text-unscrubbed` |
| **Module** | `services/api/src/common/errors/sanitize-error-log.ts` |
| **Bug record** | BUG-3555 |
| **Root cause** | `sanitizeForErrorLog` only redacted values reached through a matched **key**. `stack` and `message` are free text, so `throw new Error(\`Invalid token ${token}\`)` reached the sanitized error log with the live token still readable in the stack string — the D4 discovery's exact finding ("Sanitization does not run over the `stack` string itself"). |
| **Regression test** | `services/api/src/common/errors/sanitize-error-log.spec.ts` |
| **Scenario** | `sanitizeForErrorLog({ stack: 'Authorization: Bearer sk_live_abcdefghijklmnop' })` no longer contains the token; a Postgres connection string's `user:pass@` segment is stripped while the host survives; a Luhn-valid card number and a real IBAN are redacted; a UUID, a `req_…` trace id and a non-Luhn 13-digit timestamp are left untouched (the false-positive guard). A free-standing email address is deliberately left intact — documented in the source as not being a credential. |
| **Proven to fail without the fix** | Yes — each pattern's test fails against the pre-fix function, which returned any non-object value unchanged. |
| **Fixed** | 2026-09-25, merged as `9abb01f4` on branch `agent/pah-wp06-monitoring` |
| **Active** | yes |

### REG-577 — `ErrorLog.module` was never written, dropping the field on the far more common update path

| | |
|---|---|
| **Bug class** | `schema-field-added-write-path-incomplete` |
| **Module** | `services/api/src/modules/error-logs/error-logs.service.ts`, `services/api/src/common/filters/http-exception.filter.ts`, `services/api/src/common/errors/derive-error-module.ts` |
| **Bug record** | ITEM-0198 |
| **Root cause** | WP-01 added `ErrorLog.module` to the schema but nothing derived or wrote it. The exception filter now derives it from the request path (`deriveErrorModule`) and passes it to `ErrorLogsService.persist()`, which includes it in the `create` branch automatically (object spread) but — the actual defect this regression guards — the `update` branch (a repeat occurrence, which is the common case for a real incident) built its `data` object explicitly and left `module` out entirely. |
| **Regression test** | `services/api/src/modules/error-logs/error-logs.service.spec.ts`, `services/api/src/common/errors/derive-error-module.spec.ts` |
| **Scenario** | A second occurrence of the same fingerprint calls `tx.errorLog.update()` with `module` present in `data`; an occurrence whose own derivation is null backfills from the existing row's `module` rather than overwriting it with null. |
| **Proven to fail without the fix** | Yes — removing the `module: data.module ?? existing.module` line from the update branch fails both the "writes module on a repeat occurrence" and "backfills module from the existing row" cases (confirmed by mutation during implementation). |
| **Fixed** | 2026-09-25, merged as `9abb01f4` on branch `agent/pah-wp06-monitoring` |
| **Active** | yes |

### REG-578 — Audit rows never carried a trace id, so an error detail could never be joined back to the audit trail

| | |
|---|---|
| **Bug class** | `unpopulated-schema-column` |
| **Module** | `services/api/src/modules/audit/audit.service.ts`, `services/api/src/common/request-context/trace-context.service.ts` |
| **Bug record** | BUG-3227 |
| **Root cause** | `AuditLog`/`PlatformAuditLog` carry `requestId`/`traceId` columns, indexed, but `AuditService.log()` only ever read `input.requestId`/`input.traceId` — optional inputs that, per the D4 discovery's repo-wide grep, **no call site in the codebase ever passed**. Every audit row's trace id was `null`. A new `TraceContextService` (AsyncLocalStorage, set by `RequestIdMiddleware`) supplies the ambient trace id as a fallback whenever a caller does not provide one explicitly, for both the tenant and platform branches. |
| **Regression test** | `services/api/src/modules/audit/audit.service.spec.ts` |
| **Scenario** | Inside a request, `AuditService.log()` called without `requestId`/`traceId` writes the ambient trace id into both columns, for both tenant and platform audit tables; a caller that explicitly passes its own value is never overridden; outside any request (no ambient context), both fields stay `null` rather than throwing. |
| **Proven to fail without the fix** | Yes — the four new specs fail against a `TraceContextService`-less `AuditService` constructed with only the repository (the pre-fix signature). |
| **Fixed** | 2026-09-25, merged as `9abb01f4` on branch `agent/pah-wp06-monitoring` |
| **Active** | yes |

### REG-579 — A successful (or slow) request produced zero log output; there was no access log

| | |
|---|---|
| **Bug class** | `missing-observability-instrumentation` |
| **Module** | `services/api/src/common/middleware/access-log.middleware.ts` |
| **Bug record** | BUG-3227 |
| **Root cause** | `rg -ln "NestInterceptor"` returned nothing and the only log line in the whole request lifecycle was the exception filter's, which runs only on failure. A request that succeeded, or one that was merely slow, left nothing to find by trace id. `AccessLogMiddleware` writes one structured line per request on `finish`, gated on `REQUEST_LOGGING_ENABLED` (already declared in every committed `.env*` example but never read by any code). |
| **Regression test** | `services/api/src/common/middleware/access-log.middleware.spec.ts` |
| **Scenario** | With `REQUEST_LOGGING_ENABLED=true`, any request produces exactly one `AccessLog` line on `finish` carrying `method, route, statusCode, durationMs, traceId, tenantId, userId` and never the request body, headers or query string; with the flag unset, no listener is attached and nothing is logged. |
| **Proven to fail without the fix** | Yes — before this middleware existed, there was no code path producing this line at all; the middleware did not exist in `app.module.ts`'s middleware chain. |
| **Fixed** | 2026-09-25, merged as `9abb01f4` on branch `agent/pah-wp06-monitoring` |
| **Active** | yes |

### REG-580 — Health probes must never fabricate OK, and a timeout is not the same as confirmed down

| | |
|---|---|
| **Bug class** | `fabricated-health-status` |
| **Module** | `services/api/src/modules/platform-monitoring/platform-health.service.ts` |
| **Bug record** | ITEM-0198 |
| **Root cause** | No health-overview endpoint existed at all (D4 discovery: "no queue depth, no DB health, no auth service health, no storage health tile exists anywhere"). Written from scratch with the explicit constraint that every component must reflect a real, time-boxed probe: a database query failure is `DOWN`, a probe that does not answer within 3s is `UNKNOWN` (not `DOWN`, since a timeout is inconclusive, and not `OK`), and a component this platform genuinely does not have — an async notification queue — reports `UNKNOWN` with the reason stated rather than a green tile. |
| **Regression test** | `services/api/src/modules/platform-monitoring/platform-health.service.spec.ts` |
| **Scenario** | `$queryRaw` rejecting reports `database.status: 'DOWN'` and the overall status `'DOWN'`; a `$queryRaw` that never resolves within 3s reports `'UNKNOWN'` with a "timed out" reason, and the overall status is `'UNKNOWN'`, not `'DOWN'` or `'OK'`; the notification queue always reports `'UNKNOWN'` and is excluded from the overall vote (`votesOnOverallStatus: false`) since its absence is an intentional architecture, not a fault. |
| **Proven to fail without the fix** | Yes — the endpoint and service did not exist before this change; there is no prior implementation to regress against, only the absence the D4 discovery documented. |
| **Fixed** | 2026-09-25, merged as `9abb01f4` on branch `agent/pah-wp06-monitoring` |
| **Active** | yes |

### REG-581 — Module and correlation-id filters were silently absent from the grouped-error list, which already paginates in the database

| | |
|---|---|
| **Bug class** | `missing-filter-facet` |
| **Module** | `services/api/src/modules/platform-monitoring/platform-monitoring.service.ts` |
| **Bug record** | ITEM-0198 |
| **Root cause** | `listEvents`'s `where.AND` array had no clause reading `query.module`, and its only trace-id filter (`reference`) was a substring `contains` match — an operator handed a full trace id from a "Reference: req_…" toast could not search for exactly that request. Both are now real `Prisma.ErrorLogWhereInput` clauses (`{ module: query.module }`, `{ traceId: query.correlationId }`), verified against the actual `findMany` call arguments rather than the response shape, which also reconfirms the existing `skip`/`take` DB pagination (BUG-3175) still holds with the new filters added. |
| **Regression test** | `services/api/src/modules/platform-monitoring/platform-monitoring-list-filters.spec.ts` |
| **Scenario** | `listEvents(user, { module: 'contracts' })` includes `{ module: 'contracts' }` in `where.AND`; `listEvents(user, { correlationId: 'req_exact-match-1' })` includes `{ traceId: 'req_exact-match-1' }` (exact, not `contains`); `listEvents(user, { page: '3', pageSize: '10' })` calls `findMany` with `skip: 20, take: 10`; each returned item carries `module`. |
| **Proven to fail without the fix** | Yes — removing the `query.correlationId`/`query.module` where-clauses and the `module` field on the enriched item each independently fail their respective assertions (confirmed by mutation during implementation). |
| **Fixed** | 2026-09-25, merged as `9abb01f4` on branch `agent/pah-wp06-monitoring` |
| **Active** | yes |

### REG-582 — An incident's detail view could not answer "did this recur" or "what else did this request do"

| | |
|---|---|
| **Bug class** | `missing-correlation-join` |
| **Module** | `services/api/src/modules/platform-monitoring/platform-monitoring.service.ts` |
| **Bug record** | BUG-3227, ITEM-0198 |
| **Root cause** | `getEvent()` returned the sanitized stack and request metadata but nothing that joined this incident to other data sharing its identity: other occurrences of the same fingerprint (`ErrorLogOccurrence` by `incidentId`), audit rows sharing the trace id (blocked until REG-578 wired `traceId` into `AuditService.log()`), or an outbox job sharing the same `correlationId`. `getEvent()` now returns `relatedOccurrences`, `relatedAuditEvents` (tenant and platform, merged and sorted) and `relatedOutboxEvents`. |
| **Regression test** | `services/api/src/modules/platform-monitoring/platform-monitoring-list-filters.spec.ts` |
| **Scenario** | `getEvent(user, 'req_original')` returns `relatedOccurrences` excluding the incident's own trace id, `relatedAuditEvents` scoped `'tenant'`/`'platform'` and sorted newest-first across both tables, and `relatedOutboxEvents` matched on `correlationId`. |
| **Proven to fail without the fix** | Yes — before this change `getEvent()`'s return object had no such keys and the three new `prisma.*.findMany` calls did not exist. |
| **Fixed** | 2026-09-25, merged as `9abb01f4` on branch `agent/pah-wp06-monitoring` |
| **Active** | yes |

### REG-583 — A related outbox job's raw error message could leak a secret into the incident detail view

| | |
|---|---|
| **Bug class** | `unsanitized-secondary-data-source` |
| **Module** | `services/api/src/modules/platform-monitoring/platform-monitoring.service.ts` |
| **Bug record** | BUG-3555 |
| **Root cause** | `OutboxEvent.lastError` is a raw driver/handler message, never routed through `ErrorLog`'s sanitizer — a connection failure recorded there (e.g. `postgres://user:pass@host`) would have reached the admin incident detail view unredacted via the new `relatedOutboxEvents` join (REG-582). `findRelatedOutboxEvents` now runs every `lastError` through the same `redactSecretsInText` free-text scrubber added for REG-576. |
| **Regression test** | `services/api/src/modules/platform-monitoring/platform-monitoring-list-filters.spec.ts` |
| **Scenario** | A related `OutboxEvent` with `lastError: 'Could not connect using postgres://appuser:Sup3rSecret@db.internal:5432/hrm'` comes back from `getEvent()` with the credential segment redacted. |
| **Proven to fail without the fix** | Yes — removing the `redactSecretsInText` mapping from `findRelatedOutboxEvents` fails this test. |
| **Fixed** | 2026-09-25, merged as `9abb01f4` on branch `agent/pah-wp06-monitoring` |
| **Active** | yes |

### REG-584 — Module derivation must not lump every platform-ops feature under one bucket

| | |
|---|---|
| **Bug class** | `low-cardinality-grouping-gap` |
| **Module** | `services/api/src/common/errors/derive-error-module.ts` |
| **Bug record** | ITEM-0198 |
| **Root cause** | A naive "first path segment after `/api`" derivation would file every `platform/*`, `super-admin/*` and `settings/*` route — two dozen unrelated features — under one bucket (`platform`, `super-admin`, `settings`), defeating the purpose of a module facet ("which module is failing"). For these three umbrella prefixes, the second path segment is appended (`platform/tenants`, `super-admin/billing`, `settings/monitoring`); every other route uses its bare first segment, matching `services/api/src/modules/<domain>/`. |
| **Regression test** | `services/api/src/common/errors/derive-error-module.spec.ts` |
| **Scenario** | `/api/platform/tenants/xyz` derives `platform/tenants`; `/api/super-admin/billing/diagnostics` derives `super-admin/billing`; `/api/settings/monitoring/error-logs` derives `settings/monitoring`; `/api/contracts/abc-123` derives the bare `contracts`; a query string is stripped before deriving; an empty/root/missing path derives `null` rather than throwing. |
| **Proven to fail without the fix** | Yes — a naive first-segment-only implementation fails the three umbrella-prefix cases (each would return `platform`/`super-admin`/`settings` instead of the two-segment form). |
| **Fixed** | 2026-09-25, merged as `9abb01f4` on branch `agent/pah-wp06-monitoring` |
| **Active** | yes |

### REG-585 — One failing dashboard section blanked all five

| | |
|---|---|
| **Bug class** | `cascading-failure-single-promise-all` |
| **Module** | `services/api/src/modules/super-admin` (`OperationsDashboardService`) |
| **Bug record** | none — hardening built into new code (TASK-0032 WP-07 / ITEM-0199), not a fix to a pre-existing incident. The pattern itself is the one `SuperAdminService.getDashboardSummary()` already carries (one ~40-query `Promise.all`, any rejection fails the whole response) and the WP-07 brief named as a requirement to avoid repeating: "make the summary endpoint return per-section errors rather than failing entirely." |
| **Root cause (pattern being guarded against)** | Computing tenants/users/partners/agreements/operational metrics inside one shared `Promise.all` means a single rejected query (a slow `AuditLog` scan, a transient connection reset) rejects the whole response, and the admin page has nothing left to render for any of the other four sections. |
| **Regression test** | `services/api/src/modules/super-admin/operations-dashboard.service.spec.ts` |
| **Scenario** | `partner.groupBy` rejects with `connection reset`. `getOperationsDashboard()` still resolves; `result.partners.available === false` with the rejection's message as `reason`, while `platform`, `users`, `agreements`, and `operational` all resolve `available: true` with real data. |
| **Fails without the fix** | Yes — replacing the five independent `section(...)` wrappers with one shared `Promise.all` over the underlying queries makes the whole method reject, and the assertions on `platform.available`/`users.available`/etc. fail because the call never resolves. |
| **Fixed** | 2026-09-25, branch `agent/pah-wp07-dashboard` |
| **Active** | yes |

### REG-586 — A metric with no reliable source must say so, not read zero

| | |
|---|---|
| **Bug class** | `fabricated-metric-zero` |
| **Module** | `services/api/src/modules/super-admin` (`OperationsDashboardService`), `apps/admin/lib/dashboard/operations-dashboard-metrics.ts` |
| **Bug record** | none — hardening built into new code (TASK-0032 WP-07 / ITEM-0199), not a fix to a pre-existing incident. AGENTS.md's Security/Testing sections both name this failure mode explicitly ("No fabricated numbers": a spec asserting that absent sources yield "not available", not zero-with-OK). |
| **Root cause (pattern being guarded against)** | Contract-generation failures have no model or `ErrorLog` field that records them by contract; a naive implementation returns `0`, which reads identically to "generation never fails" — a claim nobody has verified. The same failure mode applies to any KPI whose backing section did not resolve: rendering it as `0` would misreport "nothing wrong" for "we don't know." |
| **Regression test** | `services/api/src/modules/super-admin/operations-dashboard.service.spec.ts`, `apps/admin/lib/dashboard/operations-dashboard-metrics.spec.ts` |
| **Scenario** | `contractGenerationFailures()` always returns `{ available: false, reason: ... }`, never a number. `metricValueOrUnavailable()` given an unavailable section returns `{ value: "Not available", reason: <the section's reason> }`, never `{ value: 0 }`. |
| **Fails without the fix** | Yes — swapping either function to return `0`/`{ available: true, data: 0 }` on the unavailable path makes both assertions (`expect(result.value).not.toBe(0)`, `expect(result.available).toBe(false)`) fail. |
| **Fixed** | 2026-09-25, branch `agent/pah-wp07-dashboard` |
| **Active** | yes |

### REG-587 — Operations view fetch failure blanked the whole dashboard page

| | |
|---|---|
| **Bug class** | `shared-promise-all-blanks-unrelated-ui` |
| **Module** | `apps/admin/app/(internal)/page.tsx` |
| **Bug record** | BUG-3220 (DEFERRED) — partial. That record covers the *absence* of `loading.tsx`/`error.tsx` across the whole admin app (88 pages), which is unchanged and still open. This entry covers only the specific mechanism this WP introduced a second instance of and then removed: the dashboard page fetched the commercial summary and the new Operations summary as two endpoints, and before this fix both were folded into one `Promise.all().catch()` — so a transient failure fetching *only* the new `/super-admin/dashboard-summary/operations` endpoint would have blanked the entire page, including the already-working commercial view. |
| **Regression test** | `apps/admin/app/(internal)/page.tsx` — no automated test; `apps/admin/jest.config.js` runs no rendering tests, and this file is a Next Server Component with no unit-testable seam for its own fetch composition; verified by code review of this file. |
| **Scenario** | `/super-admin/dashboard-summary/operations` times out or 500s while `/super-admin/dashboard-summary` succeeds → the page still renders the full nine-view dashboard; the Operations view's KPIs and charts each show "Not available" with the fetch's error message instead of the whole page showing "We could not load the dashboard right now." |
| **Fails without the fix** | Not mechanically (no test harness), but reverting to a single shared `Promise.all` over all three requests reproduces the exact failure this entry exists to prevent, confirmed by reading the diff. |
| **Fixed** | 2026-09-25, branch `agent/pah-wp07-dashboard` |
| **Active** | yes |

### REG-590 — Edit lands the operator on a tab with nothing editable

| | |
|---|---|
| **Bug class** | No existing entry under `docs/qa/known-bug-patterns/` matches this shape (it is UI tab-selection state computed independently of field editability, not an authorization/data-exposure/wiring defect); flagged here rather than force-fit onto an unrelated pattern. |
| **Module** | `apps/admin` — `app/_components/runtime/runtime-record-page.tsx`, `lib/runtime/edit-tab-selection.ts` |
| **Bug record** | BUG-3546 |
| **Root cause** | The runtime record page enabled Edit/Save based on whether the module has *any* writable field (`MODULE_CAPABILITIES.tenants.update`), with no regard for which tab holds it or which tab is selected. `tenants`' three writable fields (`name`/`displayName`/`legalName`) all live on the Configuration tab; Overview, the default landing tab, has none. |
| **Regression test** | `apps/admin/lib/runtime/edit-tab-selection.spec.ts` |
| **Scenario** | `editEntryTab(tabs, fields, values, currentTab)` returns the first tab (in the record's own tab order) containing an editable field when the current tab has none, `null` when the current tab already has one, and `null` when no tab has anything editable at all. Covers `hidden`, `readOnlyWhen`, `visibleWhen`/`visibleWhenAny`, and the non-input field types (`timeline`/`relatedRecords`/`process`) so a field that would not actually render as an input is never counted as a reason to switch tabs. |
| **Fails without the fix** | Yes — before `edit-tab-selection.ts` existed, `enterEditMode` was `() => setMode("edit")` with no tab logic at all; the new spec asserts behaviour that file cannot provide. |
| **Active** | yes |

### REG-600 — A record the runtime can list 404s when opened

| | |
|---|---|
| **Bug class** | Two dispatchers for one module list that drift apart — the shape `generic-delete.spec.ts` already guards for remove vs bulk-delete. |
| **Module** | `services/api/src/modules/platform-runtime` — `platform-runtime.service.ts` `get()` |
| **Bug record** | BUG-3565 |
| **Root cause** | `list()` had cases for `contract-templates` and `signature-requests`; `get()` did not, so both fell to `findGeneric`, whose fallback only knows plans, subscriptions and payments. |
| **Regression test** | `services/api/src/modules/platform-runtime/runtime-get-coverage.spec.ts` |
| **Scenario** | `get(superAdmin, 'contract-templates' \| 'signature-requests', id)` reaches `ContractsService.getTemplate` / `getSignatureRequest` and returns the record in the runtime envelope. |
| **Fails without the fix** | Yes — with the service change stashed, both cases fail (`findGeneric` is reached instead). |
| **Active** | yes |

> Note: REG-602..REG-609 were handed to WP-10, which overlapped this file's
> original reservation; the Architect's later entries continue from REG-620.

### REG-601 — `PATCH /partners/:id` was never actually partial

| | |
|---|---|
| **Bug class** | `mapped-partial-type-not-partial` |
| **Module** | `services/api/src/modules/partners` |
| **Bug record** | BUG-3566 (found by WP-08, relayed to this stream) |
| **Root cause** | `UpdatePartnerDto extends CreatePartnerDto {}` inherited every one of `CreatePartnerDto`'s required fields (`type`, `displayName`, `email`, `defaultCommissionRate`) unchanged, so a PATCH body omitting any one of them — the entire point of a partial update — failed `class-validator` before the request reached `PartnersService.update()`. The admin console's edit form never surfaced this because it always resubmits the whole record on save. |
| **Regression test** | `services/api/src/modules/partners/dto/partner-update-partial.spec.ts`, `services/api/src/modules/partners/partners-partial-update.spec.ts` |
| **Scenario** | `PATCH /partners/:id` with `{ "notes": "..." }` alone now succeeds and writes only `notes`; the same request against the unfixed DTO 400s naming `type`/`displayName`/`email`/`defaultCommissionRate` as missing. A patch that would leave a COMPANY partner with an empty `companyName` (whether by clearing it directly or by switching `type` to INDIVIDUAL without supplying a contact name) is still refused. |
| **Fixed** | 2026-09-25, branch `agent/pah-wp04-partners` |
| **Active** | yes |

### REG-602 — `PlatformAuditLog` was write-only; no endpoint could read it back

| | |
|---|---|
| **Bug class** | `missing-read-path-for-write-only-table` |
| **Module** | `services/api/src/modules/audit/audit.service.ts`, `services/api/src/modules/audit/audit.repository.ts`, `services/api/src/modules/audit/platform-audit.controller.ts` |
| **Bug record** | BUG-3564 |
| **Root cause** | `AuditService.log()` has always written a `PlatformAuditLog` row for every platform action (`tenantId === 'platform'` branch), but no reader existed anywhere in `services/api/src` (`rg -n "platformAuditLog\." services/api/src` found only `.create(` calls). `AuditService.listPlatform`/`detailPlatform`, `AuditRepository.findPlatformAudit`/`findOnePlatformAudit`/`getPlatformFilterMetadata` and `PlatformAuditController` did not exist. |
| **Regression test** | `services/api/src/modules/audit/platform-audit-trail.spec.ts` |
| **Scenario** | `AuditService.listPlatform(query)` returns paginated, mapped platform audit rows with actor display name, canonical/human action label, entity and trace/request ids; `detailPlatform(id)` returns the same row's before/after snapshots; a missing id throws `NotFoundException`. |
| **Proven to fail without the fix** | Yes — the methods and their backing repository queries did not exist before this package; a spec exercising them fails to compile/run against the pre-fix tree. |
| **Fixed** | 2026-09-25, merged as `3dccd1e6` on branch `agent/pah-wp10-audit-trail` |
| **Active** | yes |

### REG-603 — `GET /audit-logs` answered a platform caller with a silent, empty 200 instead of refusing

| | |
|---|---|
| **Bug class** | `wrong-table-silent-empty-result` |
| **Module** | `services/api/src/modules/audit/audit.controller.ts` |
| **Bug record** | BUG-3564 |
| **Root cause** | A platform user's `tenantId` is the literal string `'platform'`. `PermissionsGuard`'s elevated-role bypass (`hasElevatedTenantRole`, satisfied by the `system-admin` alias SUPER_ADMIN/PLATFORM_OWNER carry) let those roles straight through this tenant-scoped guard, and `AuditService.listByTenant('platform', query)` then queried the tenant `AuditLog` table — which never holds a `tenantId: 'platform'` row, since those rows go to `PlatformAuditLog` — and returned 200 with an empty page. An empty page reads as "no audit history exists", the wrong answer for the one role built to review it. |
| **Regression test** | `services/api/src/modules/audit/audit.controller.spec.ts` |
| **Scenario** | `listAuditLogs`/`detailAuditLog` called with a platform-caller `AuthenticatedUser` (`tenantId: 'platform'`) throw `BadRequestException` with code `PLATFORM_AUDIT_TRAIL_USE_DEDICATED_ENDPOINT` and never call `AuditService.listByTenant`/`detailByTenant`; an ordinary tenant caller is unaffected. |
| **Proven to fail without the fix** | Yes — with the `assertNotPlatformCaller` guard clause removed, 3 of the 4 cases fail: `listAuditLogs`/`detailAuditLog` no longer throw, and the "names the dedicated endpoint" case throws a plain `Error` instead. The tenant-caller case correctly still passes, confirming tenant behaviour is untouched. |
| **Fixed** | 2026-09-25, merged as `3dccd1e6` on branch `agent/pah-wp10-audit-trail` |
| **Active** | yes |

### REG-604 — The new platform audit reader had no authorization boundary pinned

| | |
|---|---|
| **Bug class** | `unpinned-authorization-boundary` |
| **Module** | `services/api/src/modules/audit/platform-audit.controller.ts` |
| **Bug record** | BUG-3564 |
| **Root cause** | A new platform-guarded endpoint is only as safe as the permission it declares and the role matrix that grants it; without a pinned test, a future edit to `ROLE_PERMISSIONS` or to the controller's guard stack could silently widen or narrow who reads platform audit history. `monitoring.read` was chosen (not a new `audit.read` key) because it is already held by every audit-facing role (READ_ONLY_AUDITOR, SUPPORT_MANAGER, SUPPORT_AGENT, MONITORING_OPERATOR, PLATFORM_ADMIN, PLATFORM_OPERATIONS, SUPER_ADMIN) and by no commercial/presales role. |
| **Regression test** | `services/api/src/modules/audit/platform-audit-authorization.spec.ts` |
| **Scenario** | Both `PlatformAuditController` handlers declare `monitoring.read`; every audit-facing role is admitted and every commercial/presales role is refused via `userHasPlatformPermission`; `PlatformPermissionsGuard.canActivate` refuses a tenant subject and an unauthenticated request outright, admits READ_ONLY_AUDITOR, and refuses a platform subject lacking `monitoring.read` (PRESALES_MANAGER). |
| **Proven to fail without the fix** | Yes — `PlatformAuditController` and the `monitoring.read` declarations did not exist before this package; the spec cannot resolve `declaredPlatformPermission` against them without the fix. |
| **Fixed** | 2026-09-25, merged as `3dccd1e6` on branch `agent/pah-wp10-audit-trail` |
| **Active** | yes |

### REG-605 — A trace-id filter and a free-text search would have silently overwritten each other

| | |
|---|---|
| **Bug class** | `colliding-or-keys-on-one-where-object` |
| **Module** | `services/api/src/modules/audit/audit.repository.ts` |
| **Bug record** | BUG-3564 |
| **Root cause** | `traceId` (matches either `traceId` or `requestId`) and `search` (free text over `action`/`entityType`) each need their own `OR` clause. Building the `where` as a single object literal with two `OR` keys would let the second silently replace the first — the same shape `platform-monitoring.service.ts`'s event filters already avoid by using an `AND` array. `findPlatformAudit` builds its `where` the same way: an `AND` array of clauses, each clause contributing one filter (including its own `OR` where needed). |
| **Regression test** | `services/api/src/modules/audit/platform-audit-trail.spec.ts` |
| **Scenario** | `findPlatformAudit({ traceId, search })` produces a `where.AND` array containing both the `{ OR: [traceId, requestId] }` clause and the `{ OR: [action contains, entityType contains] }` clause, not just one of them. |
| **Proven to fail without the fix** | Yes — an implementation that spread both `OR` filters onto one object literal would fail this assertion (only the last-assigned `OR` key would survive); the test inspects the actual `where` passed to Prisma, not the response shape. |
| **Fixed** | 2026-09-25, merged as `3dccd1e6` on branch `agent/pah-wp10-audit-trail` |
| **Active** | yes |

### REG-606 — Snapshot redaction was trusted from write time, with nothing re-checked on read

| | |
|---|---|
| **Bug class** | `single-point-of-redaction-no-defence-in-depth` |
| **Module** | `services/api/src/modules/audit/audit.service.ts` |
| **Bug record** | BUG-3564 |
| **Root cause** | `AuditService.log()` redacts a snapshot before writing it (`normalizeSnapshot` → `redactAuditSnapshot`), which is the primary control, but a row written before a redaction rule existed, or by some future call site that bypassed `log()` entirely, would surface an unredacted secret on read with nothing to catch it. `detailPlatform()` now re-runs `redactAuditSnapshot` on the stored `beforeSnapshot`/`afterSnapshot`/`scope` before returning them. |
| **Regression test** | `services/api/src/modules/audit/platform-audit-trail.spec.ts` |
| **Scenario** | A fake repository row simulating a historical, never-redacted snapshot (`{ totpSecret: 'JBSWY3DPEHPK3PXP' }`) comes back from `detailPlatform()` as `{ totpSecret: '[REDACTED]' }`. |
| **Proven to fail without the fix** | Yes — `mapPlatformAuditLogItem` without the `redactAuditSnapshot` call on the snapshot fields would return the fake row's secret unchanged. |
| **Fixed** | 2026-09-25, merged as `3dccd1e6` on branch `agent/pah-wp10-audit-trail` |
| **Active** | yes |

### REG-607 — `DELETE /super-admin/customers` admitted a non-admin-tier role the runtime delete path already refused

| | |
|---|---|
| **Bug class** | `two-paths-one-decision-decided-differently` |
| **Module** | `services/api/src/modules/super-admin/platform-lifecycle.service.ts` |
| **Bug record** | BUG-3564 (WP-02 follow-up, noted in `docs/tasks/TASK-0032-streams/t0032-wp-02-report.md` RISK_AREAS) |
| **Root cause** | `PlatformLifecycleService.bulkDeleteCustomers` decided who may bulk-delete on a weaker rule than `PlatformRuntimeService.assertAdmin` (the generic runtime delete path for the same records): a non-admin-tier role holding `customers.update` — PLATFORM_OPERATIONS, MEMBER, PRESALES_MANAGER — could still bulk-delete customers it "owned" via `assignedToUserId`. The runtime path refuses those roles outright regardless of ownership. Both now decide with the shared `isPlatformAdminTier` predicate (`platform-permissions.ts`). |
| **Regression test** | `services/api/src/modules/super-admin/bulk-delete-admin-tier.spec.ts` |
| **Scenario** | PLATFORM_OPERATIONS/MEMBER/PRESALES_MANAGER calling `bulkDeleteCustomers` against records it "owns" (simulated by `customerAccount.count` returning every id as owned) is refused with `ForbiddenException` before any Prisma query runs; SUPER_ADMIN/PLATFORM_OWNER/PLATFORM_ADMIN proceed and the records are deleted. |
| **Proven to fail without the fix** | Yes — with the `isPlatformAdminTier` guard clause removed, all three non-admin-tier cases resolve successfully (`{"deletedCount": 2}`) instead of rejecting. |
| **Fixed** | 2026-09-25, merged as `3dccd1e6` on branch `agent/pah-wp10-audit-trail` |
| **Active** | yes |

### REG-608 — `DELETE /super-admin/customer-onboarding` admitted the same non-admin-tier gap

| | |
|---|---|
| **Bug class** | `two-paths-one-decision-decided-differently` |
| **Module** | `services/api/src/modules/super-admin/platform-lifecycle.service.ts` |
| **Bug record** | BUG-3564 (WP-02 follow-up) |
| **Root cause** | Identical shape to REG-607, on `bulkDeleteCustomerOnboardings`: PLATFORM_OPERATIONS, MEMBER and PRESALES_MANAGER could bulk-delete onboarding records it "owned" via `onboardingOwnerUserId`, where the runtime path's `assertAdmin` refuses them outright. |
| **Regression test** | `services/api/src/modules/super-admin/bulk-delete-admin-tier.spec.ts` |
| **Scenario** | Same as REG-607, against `bulkDeleteCustomerOnboardings` and `customerOnboarding.count`/`deleteMany`. |
| **Proven to fail without the fix** | Yes — same removal, same three cases resolve instead of rejecting. |
| **Fixed** | 2026-09-25, merged as `3dccd1e6` on branch `agent/pah-wp10-audit-trail` |
| **Active** | yes |

### REG-609 — The platform audit list had no server-side pagination proof, only a response-shape assumption

| | |
|---|---|
| **Bug class** | `unproven-database-pagination` |
| **Module** | `services/api/src/modules/audit/audit.repository.ts` |
| **Bug record** | BUG-3564 |
| **Root cause** | A list endpoint over `PlatformAuditLog` — a table with no natural upper bound — must page in the database from the first commit, not slice an unbounded `findMany` in memory (the exact shape of BUG-3175). `findPlatformAudit` passes `skip`/`take` straight through to `platformAuditLog.findMany`, but nothing asserted that until this test inspected the actual Prisma call arguments for a non-default page. |
| **Regression test** | `services/api/src/modules/audit/platform-audit-trail.spec.ts` |
| **Scenario** | `findPlatformAudit({ page: 3, pageSize: 10 })` calls `platformAuditLog.findMany` with `skip: 20, take: 10`. |
| **Proven to fail without the fix** | Yes — an implementation that fetched everything and sliced in memory, or that ignored `page`, would fail this assertion on the captured call arguments; the default-query case (`skip: 0, take: 20`) is asserted separately in the same file. |
| **Fixed** | 2026-09-25, merged as `3dccd1e6` on branch `agent/pah-wp10-audit-trail` |
| **Active** | yes |

### REG-610 — Pre-send agreement PDF/DOCX printed raw `{{placeholders}}`

| | |
|---|---|
| **Bug class** | `divergent-duplicate-guard` (three renderers of one version; one never substituted) |
| **Module** | `services/api/src/modules/contracts` |
| **Bug record** | BUG-3580 — QA agreements DEFECT-1 (TASK-0032 WP-09 live QA; evidence `B1-partner-only.pdf`, `B3-customer.pdf`) |
| **Root cause** | `ContractsService.generateDocument`'s non-immutable path used `version.contentHtml` as stored and only replaced `{{signature.*}}`; `documentFields()` and `sendForSignature()` each called `renderContractPlaceholders` themselves. All three now call one `renderContractVersionHtml(html, rows, 'display' \| 'freeze')`; the immutable path still renders only from the frozen version plus `SignatureEvidence` (`renderSignatureEvidenceTokens`). |
| **Regression test** | `services/api/src/modules/contracts/contracts.agreement-rendering.spec.ts` |
| **Scenario** | A draft partner agreement with `platform.legalName`/`partner.name` stored: `POST /contracts/:id/generate/pdf` prints "DijiPeople Technologies Ltd." and "Northstar Advisory" (PDF text extracted from the inflated content streams), no `{{`, signature lines read "Pending". After signing, renaming the partner does not change the executed copy. A required unresolved token stays visible in a draft preview; an optional one follows its EMPTY fallback. |
| **Fixed** | 2026-09-25, branch `agent/pah-wp11-agreement-qa-fixes` |
| **Active** | yes |

### REG-611 — Signature-date placeholders blocked sending and corrupted the executed copy

| | |
|---|---|
| **Bug class** | `wrong-question-in-a-guard` (exemption keyed on data type instead of namespace) |
| **Module** | `services/api/src/modules/contracts` |
| **Bug record** | BUG-3581 — QA agreements DEFECT-2 (TASK-0032 WP-09 live QA; evidence `D15-b3-signed-copy.pdf`) |
| **Root cause** | `sendForSignature`'s "every token resolved" check exempted only `SIGNATURE`/`INITIALS` data types, but `signature.*.date` is `DATE_TIME` — so any template with a dated signature line (seeded `CUSTOMER_SERVICE_STANDARD`) could not be sent. The workaround (typing a date into document fields) was frozen into the signing version, and the executed PDF printed "— 1 October 2026, 00:00 UTC" beside the real signing timestamp. The whole `signature.*` namespace is now exempt from the gate, stripped from the signing snapshot, refused by `saveDocumentFields` (`CONTRACT_SIGNATURE_FIELD_NOT_EDITABLE`, 400), ignored at display unless written by signing, and filled at render from the matching signer's `SignatureEvidence.signedAt`. |
| **Regression test** | `services/api/src/modules/contracts/contracts.agreement-rendering.spec.ts`, `services/api/src/common/errors/task-0032-error-codes.spec.ts` |
| **Scenario** | Send a partner agreement whose body has `{{signature.platform.date}}`/`{{signature.counterparty.date}}` and a stale manual `signature.platform.date` row: the send succeeds, the signing version keeps both tokens, the snapshot has no `signature.*` key. `PATCH /contracts/:id/document-fields` with `signature.counterparty.date` returns 400 `CONTRACT_SIGNATURE_FIELD_NOT_EDITABLE`. The signed PDF prints "25 September 2026, 10:36 UTC" (the real `signedAt`) and no fabricated date. |
| **Fixed** | 2026-09-25, branch `agent/pah-wp11-agreement-qa-fixes` |
| **Active** | yes |

### REG-612 — Partner agreement template picker showed a "Customer" group

| | |
|---|---|
| **Bug class** | `doc-code-drift` |
| **Module** | `services/api/src/modules/contracts` |
| **Bug record** | BUG-3583 — QA agreements DEFECT-4 (TASK-0032 WP-09 live QA) |
| **Root cause** | `PLACEHOLDER_GROUP_BY_NAMESPACE` mapped `counterparty` to `'Customer'`. `counterparty.*` is always available (ADR-0020), so every partner agreement template listed a Customer group even though ADR-0020 had removed `customer.*` from it. `counterparty` now has its own `'Counterparty'` group, ordered right after `'Platform'`. |
| **Regression test** | `services/api/src/modules/contracts/contracts.agreement-rendering.spec.ts` |
| **Scenario** | `GET /contracts/placeholder-definitions?contractType=PARTNER_AGREEMENT` returns Platform, Counterparty, Partner, Contract, SLA, Signatures groups and no Customer group. |
| **Fixed** | 2026-09-25, branch `agent/pah-wp11-agreement-qa-fixes` |
| **Active** | yes |

### REG-613 — A partner agreement never resolved its linked partner's `partner.*` values

| | |
|---|---|
| **Bug class** | `declared-but-unwired-step` |
| **Module** | `services/api/src/modules/contracts` |
| **Bug record** | BUG-3584 — TASK-0032 WP-11 item 5 (verification of the ADR-0020 "linked entities feed their namespace" promise, surfaced while fixing QA agreements DEFECT-1) |
| **Root cause** | `resolveSource` handles lead, customer, onboarding and tenant; there is no `partner` source, and `create()` stored `partnerId` without deriving a single `partner.*` value. With DEFECT-1 fixed, a partner agreement's preview would still print `{{partner.name}}` until the operator typed the partner's own name in. `create()` now derives `partner.*` from the linked partner (explicit `placeholderValues` still win) and `syncDerivedPlaceholderValues` refreshes them on every contract edit, preserving values an operator entered manually. |
| **Regression test** | `services/api/src/modules/contracts/contracts.partner-source.spec.ts` |
| **Scenario** | `POST /contracts` `{ contractType: PARTNER_AGREEMENT, partnerId }` for an individual partner stores `partner.name`, `partner.legalName` (the individual's name), `partner.contact.*`, `partner.taxId` and a configured commission; it never invents a company legal name, a 0% commission, an address or a registration number. Renaming the partner then editing the draft updates `partner.name`; a manually entered `partner.contact.email` survives. |
| **Fixed** | 2026-09-25, branch `agent/pah-wp11-agreement-qa-fixes` |
| **Active** | yes |

### REG-614 — Seeded agreement templates had no signature block

| | |
|---|---|
| **Bug class** | `unvalidated-seed-state` |
| **Module** | `services/api/prisma` (`seed-config.ts`), `services/api/src/modules/contracts` |
| **Bug record** | BUG-3582 — QA agreements DEFECT-3 (TASK-0032 WP-09 live QA) |
| **Root cause** | `seedPlatformContractTemplates` shipped seven of nine system templates (`PARTNER_REFERRAL_STANDARD`, `PARTNER_COMPANY_STANDARD`, `PARTNER_INDIVIDUAL_STANDARD`, `CUSTOMER_ENTERPRISE_STANDARD`, `NDA_STANDARD`, `DATA_PROCESSING_STANDARD`, `REFERRAL_ADDENDUM_STANDARD`) with no `signature.*` tokens, so an executed agreement's body showed no signature; and the seed bypasses `createTemplate`'s ADR-0020 context check, so nothing validated seeded content. Each now ends with a platform + counterparty block (mark and date), naming the counterparty with a placeholder in its type's context; the list is exported as `PLATFORM_CONTRACT_TEMPLATES` and validated by a spec. |
| **Regression test** | `services/api/src/modules/contracts/contract-templates.seed.spec.ts` |
| **Scenario** | Every seeded template contains `{{signature.platform.name}}`, `{{signature.platform.date}}`, `{{signature.counterparty.name}}`, `{{signature.counterparty.date}}`, and `outOfContextPlaceholders` over it is empty. A future seed template referencing, say, `customer.*` in a partner agreement fails this spec. |
| **Fixed** | 2026-09-25, branch `agent/pah-wp11-agreement-qa-fixes` |
| **Active** | yes |

### REG-620 — Deleting a partner with restricted history crashes with a 500

| | |
|---|---|
| **Bug class** | A delete guard that checks some `onDelete: Restrict` relations and not others, so the database refuses what the service allowed. |
| **Module** | `services/api/src/modules/partners` — `partner-deletion.service.ts` |
| **Bug record** | BUG-3578 — Found by TASK-0032 WP-09 QA (partners, Defect 1). |
| **Root cause** | `deletePartners` checked leads, commissions, agreements, referral links and portal users, but not the origin inquiry, onboarding applications, lead attribution history, lead reviews or support cases — all Restrict — nor the partner's own Restrict timeline. |
| **Regression test** | `services/api/src/modules/partners/partner-deletion.service.spec.ts` |
| **Scenario** | A partner with any of those relations is refused with the relation named; a partner with none is deleted together with its timeline in one transaction. |
| **Fails without the fix** | Yes — with the service change stashed, the refusal and timeline cases fail. |
| **Active** | yes |

### REG-621 — Bulk-deleting a lead with restricted history crashes with a 500

| | |
|---|---|
| **Bug class** | Same as REG-620, for leads. |
| **Module** | `services/api/src/modules/leads` — `leads.service.ts` `bulkDeleteLeads` |
| **Bug record** | BUG-3578 — Found by TASK-0032 WP-09 QA (partners Defect 1, agreements Defect 5). |
| **Root cause** | Only a converted customer blocked the delete; `LeadAttributionCorrection`, `Contract.relatedLeadId` and `PartnerLeadReview` are Restrict and were not checked. |
| **Regression test** | `services/api/src/modules/leads/lead-delete-and-partner.spec.ts` |
| **Scenario** | A lead with attribution changes, agreements or partner reviews is refused with a 400 naming them; a lead with none is deleted. |
| **Fails without the fix** | Yes. |
| **Active** | yes |

### REG-622 — An attributed lead shows no referral partner

| | |
|---|---|
| **Bug class** | A lookup field whose label depends on an embedded relation the API never embeds. |
| **Module** | `services/api/src/modules/leads` `getLead`; `apps/admin` lead attribution panel |
| **Bug record** | BUG-3579 — Found by TASK-0032 WP-09 QA (partners Defects 2 and 3). |
| **Root cause** | `getLead` returned only the scalar `partnerId`; the runtime form labels a lookup from `values.partner`, and the attribution panel had no current-partner value. |
| **Regression test** | `services/api/src/modules/leads/lead-delete-and-partner.spec.ts` |
| **Scenario** | `getLead` returns `partner { id, displayName, type, status }` and nothing more about the partner; the panel shows "Current partner". |
| **Fails without the fix** | Yes. |
| **Active** | yes |

### REG-623 — DijiPeople's signature line shows only when DijiPeople signs

| | |
|---|---|
| **Bug class** | Owner decision (ADR-0021) pinned as a regression: a template section that must follow who actually signs. |
| **Module** | `services/api/src/modules/contracts` — `omitPlatformSignatureLines`, `platformSignsContract`; `prisma/seed-config.ts` platform signature markers |
| **Bug record** | BUG-3582 — follow-up to TASK-0032 QA agreements DEFECT-3 (REG-614); ADR-0021. |
| **Root cause** | After every system template gained a signature block, agreements without a DijiPeople signer printed "Not signed" beside DijiPeople. |
| **Regression test** | `services/api/src/modules/contracts/platform-signature-lines.spec.ts`, `contracts.agreement-rendering.spec.ts` |
| **Scenario** | Marked and token-bearing platform lines are removed when no PLATFORM party signs, kept when one does; every system template marks its platform lines; a partner-only send freezes no platform line. |
| **Fails without the fix** | Yes — the helpers do not exist without it, and the rendering cases expect the line removed. |
| **Active** | yes |

### REG-624 — Error codes added for MFA, platform authorization and agreements reached clients as generic codes

| | |
|---|---|
| **Bug class** | `uncatalogued-error-code` |
| **Module** | `services/api/src/common/errors`, `services/api/src/modules/auth`, `services/api/src/modules/contracts` |
| **Bug record** | BUG-3585 |
| **Root cause** | Three TASK-0032 streams (WP-02 platform RBAC, WP-03 MFA, WP-05 agreement guards) each introduced new `AppError` codes — including `CONTRACT_SIGNATURE_FIELD_NOT_EDITABLE` (REG-611) — without registering any of them in `common/errors/error-catalog.ts`. `HttpExceptionFilter` renders `errorCode: 'SYSTEM_UNEXPECTED_ERROR'` for any code the catalogue does not recognise, so a client hitting these new paths could not distinguish the specific failure from an unrelated server fault. |
| **Regression test** | `services/api/src/common/errors/task-0032-error-codes.spec.ts` |
| **Scenario** | Every error code TASK-0032 introduced across MFA, platform authorization and agreements is registered in `error-catalog.ts` and renders its own `errorCode`, never the `SYSTEM_UNEXPECTED_ERROR` fallback. |
| **Proven to fail without the fix** | Yes — the catalogue entries this spec asserts on did not exist before the fix; reverting `error-catalog.ts` to omit them fails the spec. |
| **Fixed** | 2026-09-25, commits `e52a345c`, `bbb61ab5` |
| **Active** | yes |

### REG-625 — The monitoring health headline read Unknown when no email had ever been sent

| | |
|---|---|
| **Bug class** | `ambiguous-absent-vs-inconclusive-status` |
| **Module** | `services/api/src/modules/platform-monitoring` |
| **Bug record** | BUG-3586 |
| **Root cause** | `PlatformHealthService`'s email component reported `'UNKNOWN'` both when a probe was genuinely inconclusive (a timeout) and when there was simply no delivery-log history to sample from — collapsing "never tried" and "tried and could not tell" into one status, unlike every other component in the same service (REG-580's "never fabricate OK, and a timeout is not the same as confirmed down" rule). |
| **Regression test** | `services/api/src/modules/platform-monitoring/platform-health.service.spec.ts` |
| **Scenario** | An environment with zero delivery-log rows reports the email component's dedicated "nothing sent yet" status, distinct from the status a genuinely inconclusive (timed-out) probe reports. |
| **Proven to fail without the fix** | Yes — collapsing the two branches back into one shared `'UNKNOWN'` value fails this spec's case. |
| **Fixed** | 2026-09-25, commit `910fcb50` |
| **Active** | yes |

### REG-626 — The admin monitoring overview's hydration mismatch blanked the page under the global error dialog

| | |
|---|---|
| **Bug class** | `hydration-mismatch-treated-as-fatal` |
| **Module** | `apps/admin` |
| **Bug record** | BUG-3587 |
| **Root cause** | The monitoring overview rendered incident relative times ("2 minutes ago") directly in the shared render path with no hydration guard, so the server's snapshot and the client's first hydration pass — computed moments apart — necessarily disagreed. `ErrorProvider`'s global error boundary treated the resulting React hydration warning as page-fatal and covered the whole page with its blocking error dialog. |
| **Regression test** | `apps/admin/app/_components/monitoring/monitoring-overview.tsx` — no automated test; `apps/admin/jest.config.js` runs no rendering tests, the same constraint as REG-587; verified by direct browser reproduction against the throwaway stack and by code review of the hydration-safe rendering change in this file. |
| **Scenario** | Loading the monitoring overview with at least one incident present never triggers the page-level error dialog; incident relative times still update to reflect elapsed time after the initial render. |
| **Fails without the fix** | Not mechanically (no test harness) — confirmed by live browser reproduction before the fix and its absence after, per the same precedent as REG-587. |
| **Fixed** | 2026-09-25, commit `910fcb50` |
| **Active** | yes |

### REG-627 — A drawn signature inside a signature paragraph vanished from the signed PDF and DOCX

| | |
|---|---|
| **Bug class** | `renderer-flattens-inline-content` |
| **Module** | `services/api/src/modules/contracts` |
| **Bug record** | BUG-3597 |
| **Root cause** | The document structure extractor turned every paragraph into one text block, discarding element children. The evidence renderer places a drawn or uploaded signature image inline where the signature name token was — inside a paragraph in every system template — so the image was dropped from both the PDF and the DOCX. The earlier image test placed its image at the top level and never exercised the paragraph case. |
| **Regression test** | `services/api/src/modules/contracts/contracts.domain.spec.ts` — "keeps a signature image that sits inside a paragraph, with the text on either side": asserts the text-image-text block order, an image object in the PDF and a media entry in the DOCX. |
| **Scenario** | Signing an agreement with a drawn signature produces a signed copy whose signature line shows the drawn mark between the party label and the signer's name and time. |
| **Fails without the fix** | Yes — run against the pre-fix service, the block order is text-only and the test fails. |
| **Fixed** | 2026-09-25, branch `agent/partner-agreements-admin-hardening` (TASK-0032) |
| **Active** | yes |

### REG-628 — Generating a document for a signed agreement rendered from draft values

| | |
|---|---|
| **Bug class** | `second-render-path-diverges` |
| **Module** | `services/api/src/modules/contracts` |
| **Bug record** | BUG-3598 |
| **Root cause** | Only the completion hook asked the document generator to render from signature evidence. The admin "Generate document" action always took the draft-preview path, so a copy of a signed version printed typed names, blanked drawn ones and omitted images and the signature appendix. |
| **Regression test** | `services/api/src/modules/contracts/contracts.agreement-rendering.spec.ts` — "an operator-generated copy of a signed version also renders from the evidence": asserts signer names and signing times from evidence, the appendix, no "Pending", and that the copy is stored as an ordinary generated PDF rather than the immutable signed copy. |
| **Scenario** | Generating a document from admin for an executed agreement downloads a copy matching the stored signed copy. |
| **Fails without the fix** | Yes — against the pre-fix service the generated copy has no evidence and the test fails. |
| **Fixed** | 2026-09-25, branch `agent/partner-agreements-admin-hardening` (TASK-0032) |
| **Active** | yes |

### REG-629 — An unsupported agreement document format returned a 500

| | |
|---|---|
| **Bug class** | `client-input-raised-as-system-fault` |
| **Module** | `services/api/src/modules/contracts` |
| **Bug record** | BUG-3599 |
| **Root cause** | The generate endpoint rejected an unknown format path segment with a plain error, which the exception filter reports as an unexpected system fault. |
| **Regression test** | `services/api/src/modules/contracts/contracts.controller.generate.spec.ts` — an unsupported format is refused as a bad request and nothing is generated. |
| **Scenario** | Requesting an agreement document in an unsupported format returns 400 with the invalid-format code. |
| **Fails without the fix** | Yes — the plain error is not a bad-request exception. |
| **Fixed** | 2026-09-25, branch `agent/partner-agreements-admin-hardening` (TASK-0032) |
| **Active** | yes |

### REG-630 — An individual partner's agreement recorded a PARTNER party

| | |
|---|---|
| **Bug class** | `declared-policy-not-wired` |
| **Module** | `services/api/src/modules/contracts` |
| **Bug record** | ITEM-0203 |
| **Root cause** | The partner type policy declared the counterparty party type per partner type, but the contracts module's default-party inference hard-coded PARTNER for every partner counterparty and never read it. |
| **Regression test** | `services/api/src/modules/contracts/contracts.partner-source.spec.ts` — "records an individual partner as an INDIVIDUAL party and a company as PARTNER". |
| **Scenario** | Creating an agreement for an individual partner records its counterparty party as INDIVIDUAL; for a company partner, PARTNER. |
| **Fails without the fix** | Yes — with PARTNER hard-coded the individual case records PARTNER. |
| **Fixed** | 2026-09-26, branch `agent/backlog-0203-0204-0206` |
| **Active** | yes |

### REG-631 — Platform administrator tiers decided by role literal

| | |
|---|---|
| **Bug class** | `role-literal-authorization` |
| **Module** | `services/api/src/modules/platform-auth` |
| **Bug record** | ITEM-0204 |
| **Root cause** | After ADR-0018 moved platform authorization to permission keys, six decisions still compared role names, which cannot be granted or audited like a permission and drift independently. |
| **Regression test** | `services/api/src/modules/platform-auth/platform-admin-tier.spec.ts` — the holders of the administrator tier, lead management and platform log access are exactly the roles the literal lists named, and a tenant user carrying the same keys is never in the tier. |
| **Scenario** | Only Super Admin, the Owner alias and Platform Admin pass the administrator tier; Presales Manager additionally manages any lead; only Super Admin reads platform log files. |
| **Fails without the fix** | Yes — removing Platform Admin's `platform.administer` grant fails the tier test. |
| **Fixed** | 2026-09-26, branch `agent/backlog-0203-0204-0206` |
| **Active** | yes |

### REG-632 — The dashboard's unresolved-errors tile opened a smaller list than it counted

| | |
|---|---|
| **Bug class** | `tile-and-list-disagree` |
| **Module** | `services/api/src/modules/platform-monitoring` |
| **Bug record** | ITEM-0206 |
| **Root cause** | The operations dashboard counted every incident not resolved or set aside but linked to the "new" view, which lists untriaged incidents only; the error-log page also turned named views into single-status filters, so "investigating" missed FIX_IN_PROGRESS rows its tile counted. |
| **Regression test** | `services/api/src/modules/platform-monitoring/open-incident-view.spec.ts` — the `open` view and the dashboard count use one predicate. |
| **Scenario** | The dashboard's "Errors needing attention" tile opens the Open incidents view, whose rows match the tile's count. |
| **Fails without the fix** | Yes — the dashboard computed its own status list, which the source assertion rejects. |
| **Fixed** | 2026-09-26, branch `agent/backlog-0203-0204-0206` |
| **Active** | yes |

### REG-633 — Concurrent admin edits silently overwrote each other

| | |
|---|---|
| **Bug class** | `lost-update` |
| **Module** | `services/api/src/modules/platform-runtime` |
| **Bug record** | ITEM-0201 |
| **Root cause** | The admin record page sent a `version` with every update, but the editable runtime models carry no version column so the token was always undefined, and `PlatformRuntimeService.update` never compared it. Two operators editing one record overwrote each other without a conflict. |
| **Regression test** | `services/api/src/modules/platform-runtime/runtime-stale-update.spec.ts` — an update from a stale version is refused with 409 and writes nothing; a current one applies and returns the new version; an update without a version is not checked. |
| **Scenario** | Two operators open the same record; the second to save gets a conflict telling them to reload, and the first operator's change survives. |
| **Fails without the fix** | Yes — without the check the stale update reaches the owning service. |
| **Fixed** | 2026-09-26, branch `agent/backlog-0201-concurrency` |
| **Active** | yes |

### REG-634 — Saving agreement document fields skipped the immutability check

| | |
|---|---|
| **Bug class** | `divergent-duplicate-guard` |
| **Module** | `services/api/src/modules/contracts` |
| **Bug record** | BUG-3668 |
| **Root cause** | `saveDocumentFields` never called the shared `assertAgreementEditable`; an executed agreement was refused only because its frozen version had no editable placeholder left. |
| **Regression test** | `services/api/src/modules/contracts/contracts.agreement-immutability.spec.ts` — saving a field on an executed agreement is refused and writes nothing; a draft still saves. |
| **Scenario** | Changing a document field on an executed agreement is refused by the immutability rule. |
| **Fails without the fix** | Yes — without the guard the field is upserted. |
| **Fixed** | 2026-09-26, branch `agent/backlog-0200-e2e` |
| **Active** | yes |

### REG-635 — Deleting a component another package still names

| | |
|---|---|
| **Bug class** | `two-dependency-notions` |
| **Module** | `services/api/src/modules/customization` |
| **Bug record** | BUG-3699 |
| **Root cause** | Deletes checked form layouts and view columns only; references held in other packages' layers (relationships, action bars, Core extensions) were never consulted. |
| **Regression test** | `services/api/test/customization-package-alm.e2e-spec.ts` — "delete safety (B3)": a field named only by a relationship in another package cannot be deleted, and the refusal names the relationship and its package. |
| **Scenario** | Deleting a field that a relationship in another package uses is refused and the field still exists. |
| **Fails without the fix** | Yes — without the layer-reference check the delete succeeds. |
| **Fixed** | 2026-09-26, branch `agent/packages-alm` |
| **Active** | yes |

### REG-636 — Adding a field demoted the package's own module to a reference

| | |
|---|---|
| **Bug class** | `membership-upsert-overwrites-ownership` |
| **Module** | `services/api/src/modules/customization` |
| **Bug record** | BUG-3702 |
| **Root cause** | Module membership was upserted with layerAction reference, overwriting the create row the package held for its own module, so exports shipped fields without their module. |
| **Regression test** | `services/api/test/customization-package-alm.e2e-spec.ts` — "C/D": after a field is added, the package's module row is still create; the DEV → UAT import then installs the module. |
| **Scenario** | A package's own module stays created by the package after fields are added, and the package imports into another environment. |
| **Fails without the fix** | Yes — mutation-checked: restoring the overwrite fails the C/D assertion even with the reader recovery in place. |
| **Fixed** | 2026-09-26, branch `agent/packages-alm` |
| **Active** | yes |

### REG-637 — Export readiness could never report a missing dependency

| | |
|---|---|
| **Bug class** | `inert-check` |
| **Module** | `services/api/src/modules/customization` |
| **Bug record** | BUG-3703 |
| **Root cause** | The readiness check compared declared dependencies that were always empty, so it always reported ready; release validation now computes real ones. |
| **Regression test** | `services/api/test/customization-package-alm.e2e-spec.ts` (release validation reports the Core dependency; import refuses a missing package dependency) and `services/api/src/modules/customization/package-comparison.spec.ts` (MISSING_DEPENDENCY). |
| **Scenario** | A package that needs something it does not carry is flagged before release and blocked at import. |
| **Fails without the fix** | Yes — with dependencies empty neither the release issue nor MISSING_DEPENDENCY appears. |
| **Fixed** | 2026-09-26, branch `agent/packages-alm` |
| **Active** | yes |

### REG-638 — A custom field on a system module had nowhere to store its values

| | |
|---|---|
| **Bug class** | `declared-but-unwired-step` |
| **Module** | `services/api/src/modules/customization` |
| **Bug record** | BUG-3697 |
| **Root cause** | Custom-field storage existed only for custom modules (CustomDataRecord); a field published on Employees had a definition and no value store, so no API accepted a value and no form offered one. Values now live in CustomRecordExtension, written and read through EmployeesService after its own access check. |
| **Regression test** | `services/api/test/custom-field-values.e2e-spec.ts` (publish gating, store and clear, masking, unchanged masked and read-only values, field errors, tenant isolation), `services/api/src/modules/customization/custom-field-values.spec.ts` (the value rules) and `apps/web/lib/runtime/modules/employee-custom-fields.spec.ts` (the employee form reads, places and sends the fields). |
| **Scenario** | QA-EMPLOYEES-001 — a published custom field on Employees stores, validates and shows a value per employee. |
| **Fails without the fix** | Yes — without the storage the e2e has no value to read back, and without the web wiring the form carries no custom field and the payload no customFields. |
| **Fixed** | 2026-09-26, branch `agent/custom-field-values` |
| **Active** | yes |

### REG-639 — A custom field could be added where nothing would ever store it

| | |
|---|---|
| **Bug class** | `declared-but-unwired-step` |
| **Module** | `services/api/src/modules/customization` |
| **Bug record** | BUG-3786 |
| **Root cause** | The registry declared isCustomizable per system table and nothing read it, and about forty modules had no path that stored a custom field value. Every customizable table now has a bound route that stores values (ADR-0024); fifteen that cannot are no longer customizable, and createColumn and package import both refuse a new field on them. |
| **Regression test** | `services/api/src/modules/customization/custom-fields.bindings.spec.ts` (every customizable table has a storing binding; every binding names a real route param), `services/api/test/custom-fields-system-modules.e2e-spec.ts` (the full app over HTTP, including the refusal on a closed table) and `services/api/src/modules/customization/package-comparison.spec.ts` (INCOMPATIBLE on import). |
| **Scenario** | QA-SETTINGS-034 — a custom field on any customizable system module stores, shows and saves its value. |
| **Fails without the fix** | Yes — the bindings spec found two customizable tables with no storing route on its first run, and disabling the interceptor's body rewrite fails 4 of the e2e's 8 cases. |
| **Fixed** | 2026-09-27, branch `agent/custom-fields-followup` |
| **Active** | yes |

### REG-640 — A lookup custom field offered no options

| | |
|---|---|
| **Bug class** | `declared-but-unwired-step` |
| **Module** | `apps/web/lib/runtime` |
| **Bug record** | BUG-3787 |
| **Root cause** | A custom lookup names its target by table key and nothing resolved that key to records; custom modules' adapters had no getLookupOptions at all. A shared resolver now reads the target's own list endpoint, and the API tells it whether the target is a system table and how to label a custom module's rows. |
| **Regression test** | `apps/web/lib/runtime/custom-fields.spec.ts` (source paths, labels, search, and the page wrapper leaving other fields untouched) and `services/api/src/modules/customization/custom-field-values.spec.ts` (lookupTargetIsSystem and the name field). |
| **Scenario** | QA-SETTINGS-035 — a lookup custom field lists and saves a record of its target. |
| **Fails without the fix** | Yes — without the resolver the wrapper returns the adapter unchanged and a custom lookup has no getLookupOptions; the browser pass showed Engineering, Finance and Human Resources where there had been nothing. |
| **Fixed** | 2026-09-27, branch `agent/custom-fields-followup` |
| **Active** | yes |

### REG-641 — Three entity lookups refused the page size and search the form sends

| | |
|---|---|
| **Bug class** | `client-payload-drifts-from-its-dto` |
| **Module** | `services/api/src/modules/organization` |
| **Bug record** | BUG-3800 |
| **Root cause** | The generic record pages ask a lookup's list endpoint for `pageSize` and `search` (BUG-3376), but the business unit list and the payroll calendar and period lists took DTOs without those fields, and the global pipe forbids unknown fields, so every lookup to them answered 400. They now accept both; the response keeps its bare-array shape unless paging is asked for, because the payroll list pages map over it. |
| **Regression test** | `services/api/test/lookup-paging.e2e-spec.ts` (all three endpoints over HTTP with the pipe as in main.ts) and `services/api/src/modules/payroll/payroll-catalog-query.spec.ts` (paging and the unpaged array). |
| **Scenario** | QA-SETTINGS-036 — a lookup to business units, payroll calendars or payroll periods lists and searches its records. |
| **Fails without the fix** | Yes — against the old DTOs each request in the e2e answers 400 with "property pageSize should not exist". |
| **Fixed** | 2026-09-27, branch `agent/custom-fields-screens-and-query` |
| **Active** | yes |

### REG-642 — A tenant admin could create document types and categories every tenant sees

| | |
|---|---|
| **Bug class** | `tenant-filter-missing` |
| **Module** | `services/api/src/modules/documents` |
| **Bug record** | BUG-3809 |
| **Root cause** | The tenant create routes for document types and categories honoured an `isGlobal` flag from the request body and wrote the row with no tenant, and every tenant reads global rows. A tenant route may never write shared data: the flag is now refused with 403 and the row always carries the caller's tenant. |
| **Regression test** | `services/api/test/document-types.e2e-spec.ts` (a tenant cannot create a shared type or category, cannot edit a shared type, and cannot read another tenant's type). |
| **Scenario** | QA-TENANT-066 — a tenant admin cannot publish a document type or category to every tenant. |
| **Fails without the fix** | Yes — with the refusal removed the shared-type case answers 201 and the row is written with no tenant (mutation-checked). |
| **Fixed** | 2026-09-27, branch `agent/custom-fields-screens-and-query` |
| **Active** | yes |

### REG-643 — Claims had no sidebar entry

| | |
|---|---|
| **Bug class** | `declared-but-unwired-step` |
| **Module** | `apps/web/app/(authenticated)/_components` |
| **Bug record** | BUG-3830 |
| **Root cause** | The claims pages (list, detail, and since TASK-0036 create and edit, admin and self-service) were never added to the sidebar catalog in navigation.ts, so they were reachable only by typing the URL. The entry now opens /claims for holders of claims.read-all and My Claims (/me/claims) for claims.read-own holders and self-service users. |
| **Regression test** | `apps/web/app/(authenticated)/_components/navigation.spec.ts` (the Claims navigation entry: full list, own claims, self-service, tenant administrator, neither permission). |
| **Scenario** | QA-SETTINGS-037 — Claims is reachable from the sidebar for each kind of user. |
| **Fails without the fix** | Yes — without the catalog entry every case that expects an entry finds none. |
| **Fixed** | 2026-09-27, branch `agent/claims-navigation` |
| **Active** | yes |

### REG-644 — Customization tiles were hidden behind a role gate

| | |
|---|---|
| **Bug class** | `declared-but-unwired-step` |
| **Module** | `apps/web/app/(authenticated)/settings/_lib` |
| **Bug record** | BUG-3843 |
| **Root cause** | ADR-0013 moved Customization to permission-only authorization in the layout, pages and API, but the settings navigation catalog kept a Global Administrator / System Customizer role gate on Modules, Sidebar Designer, Packages and Publish Center. A System Admin holding every customization key never saw them, so package ALM looked absent. Each item now asks for the key its page gate requires and no role. |
| **Regression test** | `apps/web/app/(authenticated)/settings/_lib/customization-navigation-access.spec.ts` (shown to a non-customizer role holding exactly the page keys; hidden without the page key even for a Global Administrator; no item role-gated). |
| **Scenario** | QA-SETTINGS-038 — Customization tiles follow page permissions, not roles. |
| **Fails without the fix** | Yes — 9 of 10 cases fail against the original catalog. |
| **Fixed** | 2026-10-07, branch `agent/crm-plugin-alm-mfa-claims` |
| **Active** | yes |

### REG-645 — Two-factor authentication had no entry point

| | |
|---|---|
| **Bug class** | `declared-but-unwired-step` |
| **Module** | `apps/web/app/components/security` |
| **Bug record** | BUG-3844 |
| **Root cause** | The self-service MFA card was rendered only at the bottom of My Profile beneath the employee form, and nothing linked to it. The account menu now has a Security entry that deep-links to an anchor every My Profile branch wraps the card in. |
| **Regression test** | `apps/web/app/components/security/account-security-discoverability.spec.ts` (menu link targets the anchor; every card on My Profile sits inside it). |
| **Scenario** | QA-AUTH-021 — Two-factor authentication is reachable from the account menu and admin Settings. |
| **Fails without the fix** | Yes — reverting either the menu or My Profile fails one case. |
| **Fixed** | 2026-10-07, branch `agent/crm-plugin-alm-mfa-claims` |
| **Active** | yes |

### REG-646 — Critical advisories reached the production dependency graph

| | |
|---|---|
| **Bug class** | `dependency-advisory-drift` |
| **Module** | `scripts` |
| **Bug record** | BUG-3862 |
| **Root cause** | Advisories published after the lockfile was committed: a Next.js RCE in next/og, proxy-addr IP spoofing, cross-tenant nodemailer SMTP credential disclosure and new multer DoS. Fixed by upgrading within semver without re-resolving the lockfile, and dispositioning the unfixable mammoth chain at call-site level. |
| **Regression test** | `scripts/check-production-advisories.mjs` (run by CI on every push; fails on any critical or undocumented production advisory, or a stale disposition). |
| **Scenario** | QA-PLATFORM-045 — Production dependency graph has no critical or undocumented advisory. |
| **Fails without the fix** | Yes — at 9714f85b it exits 1 naming next and proxy-addr as critical. |
| **Fixed** | 2026-10-07, branch `agent/security-advisories-2026-10` |
| **Active** | yes |

### REG-647 — Employee responses carried the linked User row whole

| | |
|---|---|
| **Bug class** | `divergent-duplicate-guard` |
| **Module** | `services/api/src/modules/employees` |
| **Bug record** | BUG-3883 |
| **Root cause** | The employee profile passed `employee.user` through raw while the list response mapped it by hand, and the shared include loaded every User column — so the password hash and MFA secrets reached the response, and the BigInt `mfaLastUsedStep` made it 500 for MFA-enrolled users. Now one safe select and one summary mapper. |
| **Regression test** | `services/api/src/modules/employees/employee-user-summary.spec.ts` (select excludes secret columns; summary drops them and serialises with a BigInt present; repository uses the safe select; no raw employee.user passthrough in the module). |
| **Scenario** | QA-TENANT-068 — Employee responses never carry login secrets and load for MFA-enrolled users. |
| **Fails without the fix** | Yes — reverting either the profile mapping or the repository select fails a case. |
| **Fixed** | 2026-10-07, branch `agent/crm-plugin-release-close` |
| **Active** | yes |

### REG-648 — Lead Partner attribution rendered above the record tabs

| | |
|---|---|
| **Bug class** | `declared-but-unwired-control` |
| **Module** | `apps/admin/app/_components/runtime` |
| **Bug record** | BUG-3916 |
| **Root cause** | The lead attribution panel was mounted before RuntimeForm with no activeTab gate, so it sat above the tab strip on every tab. It now has its own Partner tab with the referral fields, mounted only there. |
| **Regression test** | `apps/admin/lib/runtime/runtime-record-panels.spec.ts` (leads detail has a Partner tab holding partnerId; the tab is in the panel allowance; exactly one LeadAttributionPanel mount, gated on the Partner tab). |
| **Scenario** | QA-PLATFORM-046 — Lead Partner attribution lives in its own Partner tab. |
| **Fails without the fix** | Yes — reverting the registry or the record page fails a case. |
| **Fixed** | 2026-10-07, branch `agent/crm-plugin-release-close` |
| **Active** | yes |

### REG-649 — Admin record actions were posted to the id-less runtime route

| | |
|---|---|
| **Bug class** | `cross-workspace-contract-drift` |
| **Module** | `apps/admin/lib/runtime` |
| **Bug record** | BUG-3929 |
| **Root cause** | The admin sent the record id in the body to /<module>/actions/<key>; the API dispatches record actions only from the /<module>/:id/actions/:action route parameter, so 14 actions fell through to "not available". Admin now uses the id route, the API also accepts a body id, and one contract file pins the action set on both sides. |
| **Regression test** | `apps/admin/lib/runtime/record-action-routing.spec.ts` and `services/api/src/modules/platform-runtime/record-action-dispatch.spec.ts` (both read `services/api/src/modules/platform-runtime/record-actions.contract.json`). |
| **Scenario** | QA-PLATFORM-047 — Admin record actions reach their server handler on the id route. |
| **Fails without the fix** | Yes — 17/62 admin and 14/44 API cases fail on the reverted code. |
| **Fixed** | 2026-10-07, branch `agent/partner-module-completion` |
| **Active** | yes |

### REG-650 — Partner delete hid its refusal and erased attribution

| | |
|---|---|
| **Bug class** | `silent-degradation` |
| **Module** | `services/api/src/modules/partners` |
| **Bug record** | BUG-3930 |
| **Root cause** | Admin read the delete refusal from the wrong level of the response, and the deletion rules counted only Restrict relations, so SetNull customer/tenant attribution was erased silently. A generic dependency contract now classifies every Partner relation (a spec fails on an unclassified one), the delete re-checks under a row lock in its transaction, and an admin dialog shows blockers with links. |
| **Regression test** | `services/api/src/modules/partners/partner-dependencies.spec.ts` and `apps/admin/lib/runtime/dependency-delete-model.spec.ts`. |
| **Scenario** | QA-PLATFORM-048 — Partner delete shows every dependency and never erases attribution. |
| **Fails without the fix** | Yes — reclassifying attributed customers as DETACH fails 4 cases. |
| **Fixed** | 2026-10-07, branch `agent/partner-module-completion` |
| **Active** | yes |

### REG-651 — Partner Save persisted nothing behind a success message

| | |
|---|---|
| **Bug class** | `declared-but-unwired-step` |
| **Module** | `scripts/lib` |
| **Bug record** | BUG-3955 |
| **Root cause** | The write-contract generator captured PartialType instead of the wrapped DTO, so partners had zero editable fields and Save sent an empty payload the API accepted. Mapped types are now resolved and an empty edit says No changes to save. |
| **Regression test** | `scripts/runtime-write-contract.test.mjs` and `apps/admin/lib/runtime/runtime-write-contract.spec.ts`. |
| **Scenario** | QA-PLATFORM-049 — Partner edits persist and an empty edit says No changes to save. |
| **Fails without the fix** | Yes — restoring the old regex fails 6 parser tests. |
| **Fixed** | 2026-10-08, branch `agent/partner-module-completion` |
| **Active** | yes |

### REG-652 — Partner status could be written around its state machine

| | |
|---|---|
| **Bug class** | `divergent-duplicate-guard` |
| **Module** | `packages/config` |
| **Bug record** | BUG-3956 |
| **Root cause** | The admin header, the generic runtime status path and four services each decided partner transitions; the header path spread the GET record into the update DTO (400) and would have bypassed partnerTransition. One shared lifecycle table now drives server guards and admin visibility. |
| **Regression test** | `packages/config/partner-lifecycle.test.js` and `services/api/src/modules/partners/partner-status-lifecycle.spec.ts` and `services/api/src/modules/platform-runtime/partner-runtime-status.spec.ts` and `apps/admin/lib/runtime/partner-lifecycle-registry.spec.ts`. |
| **Scenario** | QA-PLATFORM-050 — Partner status changes only through lifecycle actions the server enforces. |
| **Fails without the fix** | Yes — six mutants (create honouring status, activate from-states, qualify guard, header write, signing guard) are each killed. |
| **Fixed** | 2026-10-08, branch `agent/partner-module-completion` |
| **Active** | yes |

### REG-653 — Partner onboarding invitations resent nothing and exposed tokens

| | |
|---|---|
| **Bug class** | `silent-degradation` |
| **Module** | `services/api/src/modules/partner-experience` |
| **Bug record** | BUG-3981 |
| **Root cause** | The invitation email had no token-aware idempotency key so resends were deduplicated after the token rotated, failures were reported as success, the token was returned to the UI and any state could invite. Now keyed on the token hash, state-guarded by the shared lifecycle table, failure rolls back, no token leaves the server, resends are rate-limited. |
| **Regression test** | `services/api/src/modules/partner-experience/partner-onboarding-invitation.spec.ts` and `services/api/test/partner-onboarding-invitation.e2e-spec.ts`. |
| **Scenario** | QA-PLATFORM-051 — Partner onboarding invitation sends, resends and fails safely. |
| **Fails without the fix** | Yes — removing the token-hash key, ignoring delivery status or the closed-state refusal each fails cases. |
| **Fixed** | 2026-10-08, branch `agent/partner-module-completion` |
| **Active** | yes |

### REG-654 — Partner commissions and agreement terms could be rewritten

| | |
|---|---|
| **Bug class** | `silent-degradation` |
| **Module** | `services/api/src/modules/partners` |
| **Bug record** | BUG-3982 |
| **Root cause** | Commissions were editable rows with any status jump and unverified links, and agreements read the partner default at render time so later edits changed agreed terms. Commissions are now a ledger with an enforced lifecycle and server-computed amounts; agreements snapshot commission and currency at creation. |
| **Regression test** | `services/api/src/modules/partners/partner-commission-lifecycle.spec.ts` and `services/api/src/modules/partners/partner-commissions.service.spec.ts` and `services/api/src/modules/contracts/contracts.commission-snapshot.spec.ts`. |
| **Scenario** | QA-PLATFORM-052 — Partner commissions follow their ledger lifecycle and agreements keep their snapshot. |
| **Fails without the fix** | Yes — reverting the snapshot write fails 2 cases; letting PAID be re-approved fails 2. |
| **Fixed** | 2026-10-08, branch `agent/partner-module-completion` |
| **Active** | yes |

### REG-655 — Console-created partners had no usable lifecycle action

| | |
|---|---|
| **Bug class** | `declared-but-unwired-step` |
| **Module** | `packages/config` |
| **Bug record** | BUG-3995 |
| **Root cause** | Create always starts at DRAFT but Create agreement was hidden there and the review actions only work for inquiry partners (they failed with an opaque submission error). Review actions now require an inquiry (shared table + command visibleWhen), Create agreement is offered from DRAFT, and the API returns PARTNER_INQUIRY_REQUIRED. |
| **Regression test** | `packages/config/partner-lifecycle.test.js` and `apps/admin/lib/runtime/command-visibility.spec.ts` and `services/api/src/modules/partners/partner-inquiry-required.spec.ts`. |
| **Scenario** | QA-PLATFORM-053 — Console-created partners follow the agreement-first path and offer no dead review actions. |
| **Fails without the fix** | Yes — disabling the visibleWhen check fails 4 cases; removing the inquiry guard fails 5. |
| **Fixed** | 2026-10-08, branch `agent/partner-module-completion` |
| **Active** | yes |

### REG-656 — A never-invited contact made a partner undeletable

| | |
|---|---|
| **Bug class** | `divergent-duplicate-guard` |
| **Module** | `services/api/src/modules/partners` |
| **Bug record** | BUG-3996 |
| **Root cause** | Delete treated every portal user as blocking while plain contacts are stored as NOT_INVITED portal users, and contacts had no remove action. Never-activated contacts are now removable and cascade with the partner; activated ones still block; labels are pluralised. |
| **Regression test** | `services/api/src/modules/partners/partner-contact-removal.spec.ts` and `services/api/src/modules/partners/partner-dependencies.spec.ts` and `apps/admin/lib/runtime/related-records-model.spec.ts`. |
| **Scenario** | QA-PLATFORM-054 — Never-activated partner contacts can be removed and do not block partner deletion. |
| **Fails without the fix** | Yes — dropping the never-activated filter fails 4 cases; removing the cascade fails 2. |
| **Fixed** | 2026-10-08, branch `agent/partner-module-completion` |
| **Active** | yes |

### REG-657 — Reason-prompted record commands deadlocked in a React transition

| | |
|---|---|
| **Bug class** | `silent-degradation` |
| **Module** | `apps/admin/app/_components/runtime` |
| **Bug record** | BUG-4005 |
| **Root cause** | The command bar ran commands inside a React 19 async transition, which withholds state updates until the action resolves; a command awaiting its reason prompt never showed it. Commands now run as plain async with pendingKey as the busy state. |
| **Regression test** | `apps/admin/lib/runtime/action-bar-no-transition.spec.ts`. |
| **Scenario** | QA-PLATFORM-055 — Reason-prompted record commands open their prompt and run. |
| **Fails without the fix** | Yes — restoring the transition-wrapped command bar fails both cases. |
| **Fixed** | 2026-10-08, branch `agent/partner-module-completion` |
| **Active** | yes |

### REG-658 — Domain refusals on record actions raised the technical error dialog

| | |
|---|---|
| **Bug class** | `silent-degradation` |
| **Module** | `apps/admin/lib` |
| **Bug record** | BUG-4006 |
| **Root cause** | Every failed request raised the blocking dialog unless background-marked, and the runtime adapter dropped any Headers-instance mark by object-spreading it. Reported requests now suppress the dialog for 4xx only; headers merge through Headers. |
| **Regression test** | `apps/admin/lib/reported-request.spec.ts`. |
| **Scenario** | QA-PLATFORM-056 — Domain refusals on record actions stay inline without the technical error dialog. |
| **Fails without the fix** | Yes — restoring the object-spread header merge fails the adapter case. |
| **Fixed** | 2026-10-08, branch `agent/partner-module-completion` |
| **Active** | yes |

### REG-659 — Failed partner activation could not be retried

| | |
|---|---|
| **Bug class** | `incorrect-state-transition` |
| **Module** | `services/api/src/modules/partner-experience` |
| **Bug record** | BUG-4007 |
| **Root cause** | Activation committed ACTIVE and ignored the delivery result. It now stages a credential, compensates a failed send, and commits lifecycle state only after SENT. |
| **Regression test** | `services/api/src/modules/partner-experience/partner-activation.workflow.spec.ts`. |
| **Scenario** | QA-PARTNER-013 — Activation delivery failure keeps the partner retryable. |
| **Fails without the fix** | Yes — the first attempt leaves ACTIVE and the retry is refused. |
| **Fixed** | 2026-10-08, branch `agent/partner-module-completion` |
| **Active** | yes |

### REG-660 — Activation reassigned a different partner's portal identity

| | |
|---|---|
| **Bug class** | `authorization-bypass` |
| **Module** | `services/api/src/modules/partner-experience` |
| **Bug record** | BUG-4008 |
| **Root cause** | An email-keyed upsert treated uniqueness as permission to replace partner ownership. Activation now checks ownership first and constrains credential writes to the owning partner. |
| **Regression test** | `services/api/src/modules/partner-experience/partner-activation.workflow.spec.ts`. |
| **Scenario** | QA-PARTNER-014 — Activation refuses an email owned by another partner. |
| **Fails without the fix** | Yes — the original identity's partnerId and credential change. |
| **Fixed** | 2026-10-08, branch `agent/partner-module-completion` |
| **Active** | yes |

### REG-661 — Stale onboarding compensation invalidated a newer invitation

| | |
|---|---|
| **Bug class** | `lost-update` |
| **Module** | `services/api/src/modules/partner-experience` |
| **Bug record** | BUG-4009 |
| **Root cause** | Failure compensation matched only the application id. It now also matches the token hash issued by that request. |
| **Regression test** | `services/api/src/modules/partner-experience/partner-onboarding-invitation.spec.ts`. |
| **Scenario** | QA-PARTNER-015 — Stale onboarding compensation preserves a newer invitation. |
| **Fails without the fix** | Yes — an older failed request restores its token over the newer delivered token. |
| **Fixed** | 2026-10-08, branch `agent/partner-module-completion` |
| **Active** | yes |

### REG-662 — Partner record polish: empty sections, reachable row actions, partner-scoped lookups, named references

| | |
|---|---|
| **Bug class** | `UX` |
| **Module** | `apps/admin` |
| **Bug record** | BUG-4019 |
| **Root cause** | The runtime had no empty-field rule, no row-actions column and no record-bound lookups, and the commission payload carried ids without names. |
| **Regression test** | `apps/admin/lib/runtime/partner-commission-polish.spec.ts` and `services/api/src/modules/partners/partner-commission-reference-labels.spec.ts`. |
| **Scenario** | QA-PARTNER-016 — Partner record polish. |
| **Fails without the fix** | Yes. Dropping `bind.` from the lookup query or removing `commissionReferenceLabels` fails the specs. |
| **Fixed** | 2026-10-08, branch `agent/partner-module-completion` |
| **Active** | yes |

### REG-663 — Sticky admin chrome scrolled away (html/body overflow-x hidden)

| | |
|---|---|
| **Bug class** | `layout` |
| **Module** | `apps/admin` |
| **Bug record** | BUG-4032 |
| **Root cause** | `overflow-x: hidden` on both html and body made body a non-scrolling scroll container that captured every sticky element. Now `overflow-x: clip`. |
| **Regression test** | `apps/admin/lib/sticky-scroll-container.spec.ts`. |
| **Scenario** | QA-ADMINUX-001 — Sticky console chrome and the agreement Fields & Signatures panel stay in view. |
| **Fails without the fix** | Yes — restoring `overflow-x: hidden` fails both assertions (mutation-tested). |
| **Fixed** | 2026-10-09, branch `agent/admin-ux-cleanup` |
| **Active** | yes |

### REG-664 — Tenants grid identity read as the customer

| | |
|---|---|
| **Bug class** | `UX` |
| **Module** | `apps/admin` |
| **Bug record** | BUG-4033 |
| **Root cause** | The identity column was an unlinked "Name" beside a linked Customer name; related tenant grids inherited a self-referencing Customer column. |
| **Regression test** | `apps/admin/lib/runtime/effective-columns.spec.ts`. |
| **Scenario** | QA-ADMINUX-002 — Tenants grid leads with a linked Tenant identity. |
| **Fails without the fix** | Yes — relabelling the column or removing its link fails the tenant grid semantics cases. |
| **Fixed** | 2026-10-09, branch `agent/admin-ux-cleanup` |
| **Active** | yes |

### REG-665 — Runtime list flashed default columns before the saved view

| | |
|---|---|
| **Bug class** | `UX` |
| **Module** | `apps/admin` |
| **Bug record** | BUG-4034 |
| **Root cause** | Columns were seeded from the definition and replaced after preferences loaded. Now resolved in one step and the table waits behind a skeleton. |
| **Regression test** | `apps/admin/lib/runtime/effective-columns.spec.ts`. |
| **Scenario** | QA-ADMINUX-003 — A runtime list renders only its effective columns. |
| **Fails without the fix** | Yes — the resolver cases fail if saved state is not applied in one step. |
| **Fixed** | 2026-10-09, branch `agent/admin-ux-cleanup` |
| **Active** | yes |

### REG-666 — Monitoring controls that filtered on nothing and a support case that always 404ed

| | |
|---|---|
| **Bug class** | `dead-control` |
| **Module** | `services/api/src/modules/platform-monitoring` |
| **Bug record** | BUG-4035 |
| **Root cause** | Hardcoded filter values no row stores, and the support-case action passed the trace id instead of the incident id. |
| **Regression test** | `services/api/src/modules/platform-monitoring/error-log-query.spec.ts` and `apps/admin/lib/error-log-console.spec.ts`. |
| **Scenario** | QA-MON-001 — Monitoring error-log filters, metrics and detail drawer work against real captured data. |
| **Fails without the fix** | Yes — the platform-tenant, severity-group and metric-scope cases fail against the previous query builder. |
| **Fixed** | 2026-10-09, branch `agent/admin-ux-cleanup` |
| **Active** | yes |

### REG-667 — Subscribe wizard Continue submitted the order from step 5

| | |
|---|---|
| **Bug class** | `UX` |
| **Module** | `apps/landing` |
| **Bug record** | BUG-4052 |
| **Root cause** | Continue and Confirm shared one unkeyed button slot and React mutated it to submit mid-click; Enter bypassed the step guards. |
| **Regression test** | `apps/landing/lib/onboarding-submit-guard.spec.ts` and `apps/landing/lib/onboarding-wizard.spec.ts`; the guard cases fail without the fix. |
| **Scenario** | QA-LANDING-024 — Subscribe wizard Continue never submits the order before the final step. |
| **Fails without the fix** | Yes — the cases named above fail against the previous behaviour. |
| **Fixed** | 2026-10-11, commit 51c80beb on branch `agent/dp-platform-remediation` |
| **Active** | yes |

### REG-668 — Workspace slug suggestion froze after the first keystroke

| | |
|---|---|
| **Bug class** | `UX` |
| **Module** | `apps/landing` |
| **Bug record** | BUG-4053 |
| **Root cause** | The suggestion only ran while the slug was empty and normalisation kept combining marks out of the fold. |
| **Regression test** | `apps/landing/lib/onboarding-wizard.spec.ts` and `services/api/src/modules/billing/services/subscription-order-slug-suggestions.spec.ts`. |
| **Scenario** | QA-LANDING-025 — Subscribe wizard slug suggestion tracks the company name. |
| **Fails without the fix** | Yes — the cases named above fail against the previous behaviour. |
| **Fixed** | 2026-10-11, commit 51c80beb on branch `agent/dp-platform-remediation` |
| **Active** | yes |

### REG-669 — Subscription success page waited on the Stripe webhook alone

| | |
|---|---|
| **Bug class** | `integration-gap` |
| **Module** | `services/api/src/modules/billing` |
| **Bug record** | BUG-4054 |
| **Root cause** | No reconcile on return, session_id dropped, per-hop outbox delay, async payment events unhandled, no public payment email. |
| **Regression test** | `services/api/src/modules/billing/services/payment-recheck.service.spec.ts`, `services/api/src/modules/billing/services/order-activation.service.spec.ts`, `services/api/src/modules/billing/services/payment-confirmed.handler.spec.ts`, `services/api/src/modules/outbox/outbox-worker.service.spec.ts` and `apps/landing/lib/provisioning-view.spec.ts`. |
| **Scenario** | QA-BILLING-045 — Subscription success page reconciles without waiting for the webhook. |
| **Fails without the fix** | Yes — the cases named above fail against the previous behaviour. |
| **Fixed** | 2026-10-11, commit 51c80beb on branch `agent/dp-platform-remediation` |
| **Active** | yes |

### REG-670 — Provisioning request notified as Tenant provisioned with no subject

| | |
|---|---|
| **Bug class** | `UX` |
| **Module** | `services/api/src/modules/platform-events` |
| **Bug record** | BUG-4055 |
| **Root cause** | The notification mapping reused the completed title for the request event and dropped the subject. |
| **Regression test** | `services/api/src/modules/platform-events/platform-notifications.spec.ts` and `services/api/src/modules/platform-events/platform-events.service.spec.ts`. |
| **Scenario** | QA-PLATFORM-057 — Platform notifications title provisioning events correctly and carry a subject. |
| **Fails without the fix** | Yes — the cases named above fail against the previous behaviour. |
| **Fixed** | 2026-10-11, commit 51c80beb on branch `agent/dp-platform-remediation` |
| **Active** | yes |

### REG-671 — Create Agreement from a customer failed for templates needing a primary signer

| | |
|---|---|
| **Bug class** | `missing-mapping` |
| **Module** | `services/api/src/modules/contracts` |
| **Bug record** | BUG-4056 |
| **Root cause** | The source resolver never mapped the customer lead signer to the template primary signer and the admin could not see ineligible sources. |
| **Regression test** | `services/api/src/modules/contracts/source-fills-template.spec.ts`, `services/api/src/modules/contracts/contracts.workflow.spec.ts`, `apps/admin/app/_components/documents/contract-source-eligibility.spec.ts` and `services/api/src/modules/super-admin/platform-lifecycle.lead-signer.spec.ts`. |
| **Scenario** | QA-CONTRACT-015 — Create Agreement from a customer fills the primary signer. |
| **Fails without the fix** | Yes — the cases named above fail against the previous behaviour. |
| **Fixed** | 2026-10-11, commit 51c80beb on branch `agent/dp-platform-remediation` |
| **Active** | yes |

### REG-672 — Account activation reported a false password mismatch after autofill

| | |
|---|---|
| **Bug class** | `UX` |
| **Module** | `apps/web` |
| **Bug record** | BUG-4057 |
| **Root cause** | Controlled state only updated on typed input events, so autofill left stale values; no reveal control existed. |
| **Regression test** | `apps/web/app/components/ui/password-field.spec.ts` and `apps/web/app/activate-account/password-rules.spec.ts`. |
| **Scenario** | QA-AUTH-022 — Account activation accepts autofilled passwords and can reveal them. |
| **Fails without the fix** | Yes — the cases named above fail against the previous behaviour. |
| **Fixed** | 2026-10-11, commit 51c80beb on branch `agent/dp-platform-remediation` |
| **Active** | yes |

### REG-673 — Customer list Owner, Onboarding and Agreements columns empty

| | |
|---|---|
| **Bug class** | `missing-mapping` |
| **Module** | `services/api/src/modules/super-admin` |
| **Bug record** | BUG-4058 |
| **Root cause** | listCustomers never included the owner or counts and never mapped fullName. |
| **Regression test** | `services/api/src/modules/super-admin/customer-partner-filter.spec.ts` and `apps/admin/lib/runtime/customer-list-columns.spec.ts`. |
| **Scenario** | QA-PLATFORM-058 — Customer list Owner, Onboarding and Agreements columns are populated. |
| **Fails without the fix** | Yes — the cases named above fail against the previous behaviour. |
| **Fixed** | 2026-10-11, commit 51c80beb on branch `agent/dp-platform-remediation` |
| **Active** | yes |

### REG-674 — Customer and lead Timeline tabs always empty

| | |
|---|---|
| **Bug class** | `wrong-query-scope` |
| **Module** | `services/api/src/modules/super-admin` |
| **Bug record** | BUG-4059 |
| **Root cause** | Timeline fell through to AuditLog with entityType Customers and the operator tenant id. |
| **Regression test** | `services/api/src/modules/super-admin/platform-lifecycle.customer-timeline.spec.ts`. |
| **Scenario** | QA-PLATFORM-059 — Customer and lead Timeline tabs list recorded events. |
| **Fails without the fix** | Yes — the cases named above fail against the previous behaviour. |
| **Fixed** | 2026-10-11, commit 51c80beb on branch `agent/dp-platform-remediation` |
| **Active** | yes |

### REG-675 — Support case accepted a tenant that does not belong to the customer

| | |
|---|---|
| **Bug class** | `authorization` |
| **Module** | `services/api/src/modules/support-cases` |
| **Bug record** | BUG-4060, BUG-3207 |
| **Root cause** | The lookup carried no customer filter and the API validated each id independently. |
| **Regression test** | `services/api/src/modules/support-cases/support-cases.domain.spec.ts` and `services/api/test/dp-remediation-workflows.e2e-spec.ts`. |
| **Scenario** | QA-PLATFORM-060 — Support case rejects a tenant that does not belong to the customer. |
| **Fails without the fix** | Yes — the cases named above fail against the previous behaviour. |
| **Fixed** | 2026-10-11, commit 51c80beb on branch `agent/dp-platform-remediation` |
| **Active** | yes |

### REG-676 — Support case Escalate always 400 and unvalidated status changes

| | |
|---|---|
| **Bug class** | `contract-mismatch` |
| **Module** | `services/api/src/modules/support-cases` |
| **Bug record** | BUG-4061 |
| **Root cause** | The UI sent a string to an Int field and the service had no transition table. |
| **Regression test** | `services/api/src/modules/support-cases/support-case-lifecycle.spec.ts`, `services/api/src/modules/support-cases/support-cases.domain.spec.ts` and `services/api/test/dp-remediation-workflows.e2e-spec.ts`. |
| **Scenario** | QA-PLATFORM-061 — Support case escalate succeeds and status transitions are validated. |
| **Fails without the fix** | Yes — the cases named above fail against the previous behaviour. |
| **Fixed** | 2026-10-11, commit 51c80beb on branch `agent/dp-platform-remediation` |
| **Active** | yes |

### REG-677 — Admin notification bell kept polling after sign-out

| | |
|---|---|
| **Bug class** | `lifecycle-leak` |
| **Module** | `apps/admin` |
| **Bug record** | BUG-3895 |
| **Root cause** | The poll timer was rescheduled unconditionally, so a 401 never stopped it. |
| **Regression test** | `apps/admin/app/_components/notifications/notification-model.spec.ts`. |
| **Scenario** | QA-PLATFORM-062 — Admin notification bell stops polling after the session ends. |
| **Fails without the fix** | Yes — the cases named above fail against the previous behaviour. |
| **Fixed** | 2026-10-11, commit 51c80beb on branch `agent/dp-platform-remediation` |
| **Active** | yes |

### REG-678 — Admin refused every agreement and plan delete and printed reference ids

| | |
|---|---|
| **Bug class** | `retention-rule-too-coarse` |
| **Module** | `services/api` |
| **Bug record** | BUG-4098 |
| **Root cause** | Evidence retention was enforced per module instead of per record, so draft agreements and never-sold plans could not be deleted; reference fields typed as text printed their UUID. |
| **Regression test** | `services/api/src/modules/contracts/contract-deletion.spec.ts`, `services/api/src/modules/super-admin/plan-lifecycle.spec.ts`, `services/api/src/modules/platform-runtime/generic-delete.spec.ts`, `apps/admin/lib/runtime/reference-display.spec.ts`, `apps/admin/lib/runtime/subgrid-selection.spec.ts`. |
| **Scenario** | QA-PLATFORM-063 — Admin deletes draft agreements and inactive never-sold plans, keeps evidence, and shows names not ids. |
| **Fails without the fix** | Yes — generic-delete expects contracts and plans to reach their deletion services, and the reference/subgrid specs assert the owner lookup and contracts delete capability. |
| **Fixed** | 2026-10-12, branch `agent/admin-delete-and-labels` |
| **Active** | yes |

### REG-679 — Provisioning invented "Owner" surnames and lookups did not link

| | |
|---|---|
| **Bug class** | `placeholder-data` |
| **Module** | `services/api` |
| **Bug record** | BUG-4111 |
| **Root cause** | Provisioning filled a missing surname with "Owner" (and first name with "Workspace"), and lookups linked only when their collection had a record page. |
| **Regression test** | `services/api/src/modules/super-admin/owner-name-repair.spec.ts`, `apps/admin/lib/runtime/lookup-links.spec.ts`. |
| **Scenario** | QA-PLATFORM-064 — Owner names are stored as entered, placeholders are repaired, and every lookup links. |
| **Fails without the fix** | Yes — removing any lookup link fails lookup-links (mutation-tested), and the repair spec asserts empty surnames rather than placeholders. |
| **Fixed** | 2026-10-12, branch `agent/owner-names-and-lookup-links` |
| **Active** | yes |

### REG-680 — A published plan could not be unpublished, archived or deleted

| | |
|---|---|
| **Bug class** | `unreachable-transition` |
| **Module** | `services/api` |
| **Bug record** | BUG-4120 |
| **Root cause** | Plan deletion required an unpublished plan, but no action could change a plan's publication; the governed actions were still a backlog item. |
| **Regression test** | `services/api/src/modules/super-admin/plan-publication.spec.ts`, `services/api/src/modules/platform-runtime/record-action-dispatch.spec.ts`, `apps/admin/lib/runtime/record-action-routing.spec.ts`. |
| **Scenario** | QA-PLATFORM-065 — A published plan can be unpublished, archived and then deleted. |
| **Fails without the fix** | Yes — the dispatch and routing specs read the plans entry of the shared action contract, and the publication spec asserts each transition and refusal. |
| **Fixed** | 2026-10-12, branch `agent/plan-publication-actions` |
| **Active** | yes |

### REG-681 — The agreement template editor broke placeholders, ignored signer roles and could not edit a draft

| | |
|---|---|
| **Bug class** | `editor-corrupts-stored-content` |
| **Module** | `services/api`, `apps/admin` |
| **Bug record** | BUG-4133 |
| **Root cause** | TipTap autolink wrapped typed placeholders in links so no renderer matched them; the lifecycle gate and signer roles were free text nothing validated or read; every save created a new version; Print used a popup that a blocked window silently cancelled; the template proxy did not forward PATCH. |
| **Regression test** | `services/api/src/modules/contracts/agreement-template-lifecycle.spec.ts`, `services/api/src/modules/contracts/contracts.workflow.spec.ts`. |
| **Scenario** | QA-CONTRACTS-001 — A template draft is edited in place, published, and its agreement renders every placeholder. |
| **Fails without the fix** | Yes — with the markup unwrapper or the signer plan disabled, five lifecycle specs fail (mutation-checked 2026-10-12). |
| **Fixed** | 2026-10-12, branch `agent/agreement-templates-hotfix` |
| **Active** | yes |

### REG-682 — Submit for approval asked for the derived agreement version

| | |
|---|---|
| **Bug class** | `derived-value-validated-as-stored` |
| **Module** | `services/api` |
| **Bug record** | BUG-4174 |
| **Root cause** | {{contract.version}} is derived and never stored, but submitApproval validated required placeholders against stored values only, so it reported "Agreement version is required." with nowhere to enter it. |
| **Regression test** | `services/api/src/modules/contracts/agreement-template-lifecycle.spec.ts`. |
| **Scenario** | QA-CONTRACTS-002 — An agreement whose document uses the agreement version can be submitted for approval. |
| **Fails without the fix** | Yes — with the derived row removed from submitApproval the approval specs fail (mutation-checked 2026-10-13). |
| **Fixed** | 2026-10-13, branch `agent/agreement-version-approval` |
| **Active** | yes |

### REG-683 — Executed agreement dropped signers the template had no slot for

| | |
|---|---|
| **Bug class** | `fixed-template-slots-vs-dynamic-signers` |
| **Module** | `services/api/src/modules/contracts` |
| **Bug record** | BUG-4191, BUG-4192 |
| **Root cause** | The executed-copy renderer filled only the signature slots a template names, so a third required signer had evidence but no signature block; previews wrote every counterparty signer to the same slot; PDF paragraphs were flattened, dropping line breaks and bold labels; the appendix printed the internal version-record counter. |
| **Regression test** | `services/api/src/modules/contracts/signature-blocks.spec.ts` |
| **Scenario** | QA-CONTRACTS-003 — Every required signer of an agreement has exactly one signature block. |
| **Fails without the fix** | Yes — with block insertion bypassed in renderSignatureEvidenceTokens, 6 of 18 specs fail (mutation-checked 2026-10-13). |
| **Fixed** | 2026-10-13, branch `agent/contract-signing-multiparty` |
| **Active** | yes |

### REG-684 — An executed agreement could not be activated

| | |
|---|---|
| **Bug class** | `state-machine-missing-transition` |
| **Module** | `services/api/src/modules/contracts` |
| **Bug record** | BUG-4217, BUG-4218 |
| **Root cause** | Signing ends at FULLY_EXECUTED, but activation was allowed only from FULLY_SIGNED; the stored signed copy had no admin surface. |
| **Regression test** | `services/api/src/modules/contracts/contract-activation.spec.ts` |
| **Scenario** | QA-CONTRACTS-004 — A fully executed agreement can be activated and its signed copy downloaded. |
| **Fails without the fix** | Yes — without FULLY_EXECUTED in the forward map the FULLY_EXECUTED case throws. |
| **Fixed** | 2026-10-13, branch `agent/contract-activation-documents` |
| **Active** | yes |

### REG-685 — A route required `recruitment

| | |
|---|---|
| **Bug class** | `permission-never-granted` |
| **Module** | `services/api/src/modules/recruitment` |
| **Bug record** | BUG-4438 |
| **Root cause** | A route required `recruitment.advance`, which no role was granted. |
| **Regression test** | `e2e/tests/flow-m-growth-hiring-workflows.spec.ts` |
| **Scenario** | QA-E2E-001 |
| **Fails without the fix** | Yes - without the grant the recruiter gets 403 on the stage move (GM-R3). |
| **Fixed** | 2026-11-19, branch `agent/growth-demo-monitoring` |
| **Active** | yes |

### REG-686 — Safepay appended ?order_id to a success URL that already had a query string

| | |
|---|---|
| **Bug class** | `url-composition` |
| **Module** | `apps/landing` |
| **Bug record** | BUG-4427 |
| **Root cause** | Safepay appended ?order_id to a success URL that already had a query string. |
| **Regression test** | `apps/landing/lib/provisioning-view.spec.ts` |
| **Scenario** | QA-UNIT-001 |
| **Fails without the fix** | Yes - the bare-UUID assertion fails without parseOnboardingId. |
| **Fixed** | 2026-11-19, branch `agent/growth-demo-monitoring` |
| **Active** | yes |

### REG-687 — Forms sent input the API certainly refuses

| | |
|---|---|
| **Bug class** | `missing-client-validation` |
| **Module** | `apps/web, apps/admin` |
| **Bug record** | BUG-4428 |
| **Root cause** | Forms sent input the API certainly refuses. |
| **Regression test** | `apps/admin/lib/email-format.spec.ts` |
| **Scenario** | QA-UNIT-001 |
| **Fails without the fix** | Yes - malformed addresses pass without the helper. |
| **Fixed** | 2026-11-19, branch `agent/growth-demo-monitoring` |
| **Active** | yes |

### REG-688 — User-correctable 4xx outcomes were queued as incidents

| | |
|---|---|
| **Bug class** | `monitoring-misclassification` |
| **Module** | `services/api/src/modules/error-logs` |
| **Bug record** | BUG-4429 |
| **Root cause** | User-correctable 4xx outcomes were queued as incidents. |
| **Regression test** | `services/api/src/modules/error-logs/expected-protocol-outcome.spec.ts` |
| **Scenario** | QA-UNIT-001 |
| **Fails without the fix** | Yes - the named outcomes classify as NEW without the rules. |
| **Fixed** | 2026-11-19, branch `agent/growth-demo-monitoring` |
| **Active** | yes |

### REG-689 — The onboarding screen did not offer Convert to employee for a draft profile

| | |
|---|---|
| **Bug class** | `unreachable-capability` |
| **Module** | `apps/web/app/(authenticated)/onboarding` |
| **Bug record** | BUG-4446 |
| **Root cause** | The Convert button was gated on there being no linked employee, but Start onboarding always creates a draft employee. |
| **Regression test** | `e2e/tests/flow-o-growth-hiring-browser.spec.ts` |
| **Scenario** | QA-E2E-003 — Growth: recruiter to employee in the browser |
| **Fails without the fix** | Yes — GO-8 clicks the button with no API fallback and the button was absent. |
| **Fixed** | 2026-11-19, branch `agent/growth-demo-monitoring` |
| **Active** | yes |

### REG-690 — Admin dashboard secondary text failed WCAG contrast

| | |
|---|---|
| **Bug class** | `accessibility` |
| **Module** | `apps/admin` |
| **Bug record** | BUG-4439 |
| **Root cause** | slate-400 text on a light surface. |
| **Regression test** | `e2e/tests/flow-e-accessibility-and-layout.spec.ts` |
| **Scenario** | QA-GROWTH-003 — Growth: tenant and platform browser accessibility sweep |
| **Fails without the fix** | Yes — E3 failed on the dashboard card nodes. |
| **Fixed** | 2026-11-19, branch `agent/growth-demo-closure` |
| **Active** | yes |

### REG-691 — A handled server-component refusal was stored as a 500 system fault

| | |
|---|---|
| **Bug class** | `misclassified-outcome` |
| **Module** | `apps/web/app/(authenticated)` |
| **Bug record** | BUG-4440 |
| **Root cause** | The boundary filed a status-stripped failure as 500 SYSTEM_UNEXPECTED_ERROR at ERROR. |
| **Regression test** | `apps/web/app/(authenticated)/_lib/classify-dashboard-error.spec.ts` |
| **Scenario** | QA-GROWTH-004 — Growth: boundary reports and hydration determinism |
| **Fails without the fix** | Yes — clientReportFor did not exist; the report was a 500 ERROR. |
| **Fixed** | 2026-11-19, branch `agent/growth-demo-closure` |
| **Active** | yes |

### REG-692 — A late timesheet week could not be submitted after Save draft

| | |
|---|---|
| **Bug class** | `state-dependent-ui` |
| **Module** | `apps/web/app/(authenticated)/timesheets` |
| **Bug record** | BUG-4457 |
| **Root cause** | Lateness was keyed on status OVERDUE, not the deadline. |
| **Regression test** | `e2e/tests/flow-p-growth-hr-browser.spec.ts` |
| **Scenario** | QA-GROWTH-001 — Growth: HR workflows in the browser |
| **Fails without the fix** | Yes — GP-T1 was refused with a late-reason error. |
| **Fixed** | 2026-11-19, branch `agent/growth-demo-closure` |
| **Active** | yes |

### REG-693 — A project assignment with no end date could not be saved

| | |
|---|---|
| **Bug class** | `payload-shape` |
| **Module** | `apps/web/lib/runtime/modules` |
| **Bug record** | BUG-4458 |
| **Root cause** | An empty date input was forwarded as an empty string. |
| **Regression test** | `e2e/tests/flow-p-growth-hr-browser.spec.ts` |
| **Scenario** | QA-GROWTH-001 — Growth: HR workflows in the browser |
| **Fails without the fix** | Yes — GP-P1 got 400 on the assignment. |
| **Fixed** | 2026-11-19, branch `agent/growth-demo-closure` |
| **Active** | yes |

### REG-694 — HR could not upload a document from the employee record

| | |
|---|---|
| **Bug class** | `missing-grant` |
| **Module** | `services/api/src/common/constants` |
| **Bug record** | BUG-4456 |
| **Root cause** | No grant carried employees.documents.upload for HR, which the upload route checks after HR_MANAGE access resolves. |
| **Regression test** | `services/api/src/common/constants/rbac-matrix.hr-employee-documents.spec.ts` |
| **Scenario** | QA-GROWTH-001 — Growth: HR workflows in the browser (leave, approvals, notifications, projects, timesheets, attendance, documents, settings) |
| **Fails without the fix** | Yes — the key was absent from the HR grant list. |
| **Fixed** | 2026-11-20, branch `agent/growth-demo-closure` |
| **Active** | yes |

### REG-695 — A retried provisioning request created another tenant for the same order

| | |
|---|---|
| **Bug class** | `non-idempotent-retry` |
| **Module** | `services/api/src/modules/super-admin` |
| **Bug record** | BUG-4467 |
| **Root cause** | The order learned its tenant only after the post-creation steps, so a late failure left no marker and the retry created again. |
| **Regression test** | `services/api/src/modules/super-admin/provisioning-requested.handler.spec.ts` |
| **Scenario** | QA-GROWTH-002 — Growth: bank-transfer purchase in the browser (pricing to tenant login, two-person rule, duplicates, retries) |
| **Fails without the fix** | Yes — the retry called provisionTenantForCustomer again and finalization did not run. |
| **Fixed** | 2026-11-20, branch `agent/growth-demo-closure` |
| **Active** | yes |

### REG-696 — Self-service provisioning left no provisioning run, and a retry never recovered the invitation or hostname

| | |
|---|---|
| **Bug class** | `state-not-recorded` |
| **Module** | `services/api/src/modules/super-admin` |
| **Bug record** | BUG-4484 |
| **Root cause** | The self-service handler wrote no TenantProvisioningRun, and its retry guard jumped to the closing steps, so the owner invitation and the hostname were reachable only on the first attempt. |
| **Regression test** | `services/api/src/modules/super-admin/provisioning-requested.handler.spec.ts` |
| **Scenario** | QA-GROWTH-002 — Growth: bank-transfer purchase in the browser (pricing to tenant login, two-person rule, duplicates, retries) |
| **Fails without the fix** | Yes — no run was created and a retry after an invitation or hostname failure completed without issuing either. |
| **Fixed** | 2026-11-20, branch `agent/growth-closure-records` |
| **Active** | yes |

### REG-697 — Saving a draft employee profile promoted it to ACTIVE because the profile API omitted its lifecycle, and an unchanged owner was re-validated

| | |
|---|---|
| **Bug class** | `state-not-recorded` |
| **Module** | `services/api/src/modules/employees` |
| **Bug record** | BUG-4447 |
| **Root cause** | `getProfile` did not publish status, sub status or the draft flag, so the edit form posted its own defaults (ACTIVE / OPEN) back; and `update` re-checked the owner even when it was unchanged, which a recruiter-owned draft fails. |
| **Regression test** | `services/api/src/modules/employees/employee-lifecycle.constants.spec.ts`; `services/api/src/modules/employees/employees.service.spec.ts`; `e2e/tests/flow-o-growth-hiring-browser.spec.ts` GO-7 and GO-8 |
| **Scenario** | QA-E2E-003 — Growth: recruiter to employee in the browser (job, candidate, application, stages, onboarding, conversion) |
| **Fails without the fix** | Yes — the save was refused with "Owner user was not found for this tenant", and once that was removed GO-8 failed with "Employee has already been created". |
| **Fixed** | 2026-11-20, branch `agent/growth-closure-records` |
| **Active** | yes |

### REG-698 — A custom module could not be deleted: its own forms blocked the module, and the last default form could not be deleted

| | |
|---|---|
| **Bug class** | `state-not-recorded` |
| **Module** | `services/api/src/modules/customization` |
| **Bug record** | BUG-4509 |
| **Root cause** | The module delete counted the module's own fields, forms and views as external dependencies, while the form delete refused the last default form. |
| **Regression test** | `services/api/src/modules/customization/delete-module.spec.ts` |
| **Scenario** | QA-RUNTIME-047 |
| **Fails without the fix** | Yes — deleting a module with a form was refused. |
| **Fixed** | 2026-11-21, branch `agent/module-delete-impact` |
| **Active** | yes |

### REG-699 — A timesheet restriction produced a 401 INVALID_TOKEN instead of a 403, and its allow-list never matched the /api prefix

| | |
|---|---|
| **Bug class** | `error-mapping` |
| **Module** | `services/api/src/common/guards` |
| **Bug record** | BUG-4518, BUG-3164 |
| **Root cause** | The guard's catch rewrote the restriction's 403 into a 401, the exception filter did not know the code, and the allow-list was matched without the global /api prefix. |
| **Regression test** | `services/api/test/timesheet-restriction.e2e-spec.ts`; `services/api/src/common/guards/timesheet-restriction-routes.spec.ts`; `apps/web/lib/server-api.spec.ts` |
| **Scenario** | QA-AUTH-023 |
| **Fails without the fix** | Yes — the e2e received 401 where it expects 403, and /api/timesheets was refused. |
| **Fixed** | 2026-11-21, branch `agent/security-timesheet-datajob-followup` |
| **Active** | yes |

### REG-700 — The lookups usage endpoints counted employees across every tenant

| | |
|---|---|
| **Bug class** | `tenant-isolation` |
| **Module** | `services/api/src/modules/lookups` |
| **Bug record** | BUG-3157 |
| **Root cause** | The Employee counts carried no tenantId filter. |
| **Regression test** | `services/api/test/lookups-usage-isolation.e2e-spec.ts` |
| **Scenario** | QA-TENANT-069 |
| **Fails without the fix** | Yes — received 5 (both tenants) where the caller's tenant has 2. |
| **Fixed** | 2026-11-21, branch `agent/security-timesheet-datajob-followup` |
| **Active** | yes |

### REG-701 — A data job left PROCESSING by a dead worker was never recovered

| | |
|---|---|
| **Bug class** | `state-not-recorded` |
| **Module** | `services/api/src/modules/data-management` |
| **Bug record** | BUG-4547 |
| **Root cause** | Job ownership was implicit in the status column, with no lease and no per-row checkpoint. |
| **Regression test** | `services/api/test/data-job-recovery.e2e-spec.ts` |
| **Scenario** | QA-RUNTIME-048 |
| **Fails without the fix** | Yes — without the parking step four tests fail; without the conditional claim the race test fails. |
| **Fixed** | 2026-11-21, branch `agent/security-timesheet-datajob-followup` |
| **Active** | yes |

### REG-702 — A tenant Global Administrator could publish, promote and disable the global desktop agent releases

| | |
|---|---|
| **Bug class** | `tenant-isolation` |
| **Module** | `services/api/src/modules/app-releases` |
| **Bug record** | BUG-4624 |
| **Root cause** | The release mutation routes were guarded only by a permission key, which a tenant Global Administrator holds through the elevated-role bypass; nothing required a platform subject. |
| **Regression test** | `services/api/test/app-release-authority.e2e-spec.ts` |
| **Scenario** | QA-AUTHZ-020 |
| **Fails without the fix** | Yes — 4 of 6 tests fail: disable, promote and publish returned 201 and the management catalogue returned 200 to a tenant administrator. |
| **Fixed** | 2026-11-22, branch `agent/dependency-alert-remediation` |
| **Active** | yes |

### REG-703 — A tenant user's request to a platform-only log route ended the API process

| | |
|---|---|
| **Bug class** | `unhandled-promise` |
| **Module** | `services/api/src/modules/platform-monitoring` |
| **Bug record** | BUG-4625 |
| **Root cause** | The denial audit wrote a tenant user id into a platform foreign key; the call was fire-and-forget with no catch; Node ends the process on an unhandled rejection and nothing caught it. |
| **Regression test** | `services/api/test/platform-tenant-boundary.e2e-spec.ts`; `services/api/src/common/process/unhandled-rejection.spec.ts` |
| **Scenario** | QA-AUTHZ-021 |
| **Fails without the fix** | Yes — a foreign-key violation is raised and no audit row exists. |
| **Fixed** | 2026-11-22, branch `agent/dependency-alert-remediation` |
| **Active** | yes |

### REG-704 — A tenant could quote another customer's reserved plan price

| | |
|---|---|
| **Bug class** | `authorization` |
| **Module** | `services/api/src/modules/billing` |
| **Bug record** | BUG-4638 |
| **Root cause** | The seat-quote read path never applied the plan-eligibility rule that every plan move applies. |
| **Regression test** | `services/api/test/billing-cross-tenant.e2e-spec.ts`; `services/api/src/modules/billing/services/billing-seat-quote.spec.ts` |
| **Scenario** | QA-BILLING-050 |
| **Fails without the fix** | Yes — the route answers 200 with the other customer's unit price. |
| **Fixed** | 2026-11-22, branch `agent/dependency-alert-remediation` |
| **Active** | yes |

### REG-705 — A reserved or out-of-window plan price could be quoted, checked out or ordered by a caller not entitled to it

| | |
|---|---|
| **Bug class** | `authorization` |
| **Module** | `services/api/src/modules/billing` |
| **Bug record** | BUG-4652 |
| **Root cause** | Plan eligibility was applied to plan moves and the public listing only; every path that takes a price id (quote, checkout, public order) had to remember it, and the anonymous guard checked the sales model alone. |
| **Regression test** | `services/api/test/public-purchase-eligibility.e2e-spec.ts`; `services/api/src/modules/billing/public-purchase-eligibility.spec.ts`; `services/api/test/billing-cross-tenant.e2e-spec.ts` |
| **Scenario** | QA-BILLING-051 |
| **Fails without the fix** | Yes — with the guard removed the request is not refused with the 404 (mutation-verified). |
| **Fixed** | 2026-11-22, branch `agent/dependency-alert-remediation` |
| **Active** | yes |

### REG-706 — Reversing a posted payroll journal failed because two unique indexes survived a DROP CONSTRAINT

| | |
|---|---|
| **Bug class** | `migration-no-op` |
| **Module** | `services/api/prisma/migrations` |
| **Bug record** | BUG-4639 |
| **Root cause** | Unique indexes were removed with `DROP CONSTRAINT IF EXISTS`, which matches nothing for an index. |
| **Regression test** | `services/api/test/payroll-cross-tenant.e2e-spec.ts` |
| **Scenario** | QA-PAYROLL-002 |
| **Fails without the fix** | Yes — with a run-pair unique index re-added, five tests fail (mutation-verified). |
| **Fixed** | 2026-11-22, branch `agent/dependency-alert-remediation`, migration 20261122100000 |
| **Active** | yes |

### REG-707 — The forgot-password flow never stores the reset link in the delivery log

| | |
|---|---|
| **Bug class** | `secret-exposure` |
| **Module** | `services/api/src/modules/auth` |
| **Bug record** | BUG-3137 |
| **Root cause** | requestPasswordReset passed the live reset URL in email metadata, which the tenant-readable delivery-log API returns. |
| **Regression test** | `services/api/test/auth-session-hardening.e2e-spec.ts` |
| **Scenario** | QA-AUTH-024 |
| **Fails without the fix** | Yes — mutation-verified. |
| **Fixed** | 2026-11-22, branch `agent/dependency-alert-remediation` |
| **Active** | yes |

### REG-708 — A password reset never reactivates a disabled account

| | |
|---|---|
| **Bug class** | `authorization` |
| **Module** | `services/api/src/modules/auth` |
| **Bug record** | BUG-3138 |
| **Root cause** | resetPassword wrote status ACTIVE unconditionally and never checked the account or tenant status. |
| **Regression test** | `services/api/test/auth-session-hardening.e2e-spec.ts` |
| **Scenario** | QA-AUTH-025 |
| **Fails without the fix** | Yes — mutation-verified. |
| **Fixed** | 2026-11-22, branch `agent/dependency-alert-remediation` |
| **Active** | yes |

### REG-709 — The agent refresh flag cannot extend the absolute session lifetime

| | |
|---|---|
| **Bug class** | `session-lifetime` |
| **Module** | `services/api/src/modules/agent` |
| **Bug record** | BUG-3140 |
| **Root cause** | The client-supplied startNewSession flag skipped both the idle and the absolute expiry checks and minted a fresh 30-day lifetime, on a public route. |
| **Regression test** | `services/api/test/auth-session-hardening.e2e-spec.ts` |
| **Scenario** | QA-AUTH-026 |
| **Fails without the fix** | Yes — mutation-verified. |
| **Fixed** | 2026-11-22, branch `agent/dependency-alert-remediation` |
| **Active** | yes |

### REG-710 — The tenant-resolve cache key carries every selector

| | |
|---|---|
| **Bug class** | `cache-poisoning` |
| **Module** | `services/api/src/modules/tenants` |
| **Bug record** | BUG-3162 |
| **Root cause** | The cache was keyed on the first selector present while the resolver reads several, so slug=victim with host=<attacker domain> cached the attacker tenant under the victim slug. |
| **Regression test** | `services/api/src/modules/tenants/public-tenants-cache-key.spec.ts` |
| **Scenario** | QA-AUTH-027 |
| **Fails without the fix** | Yes — mutation-verified. |
| **Fixed** | 2026-11-22, branch `agent/dependency-alert-remediation` |
| **Active** | yes |

### REG-711 — Terminating an employee writes an audit row

| | |
|---|---|
| **Bug class** | `audit-gap` |
| **Module** | `services/api/src/modules/employees` |
| **Bug record** | BUG-3184 |
| **Root cause** | terminate() updated the status and wrote no audit row, and the coverage spec pattern could not see a method named terminate. |
| **Regression test** | `services/api/test/audit-trail-reads.e2e-spec.ts` |
| **Scenario** | QA-AUDIT-001 |
| **Fails without the fix** | Yes — mutation-verified. |
| **Fixed** | 2026-11-22, branch `agent/dependency-alert-remediation` |
| **Active** | yes |

### REG-712 — Viewing or downloading a document is recorded

| | |
|---|---|
| **Bug class** | `audit-gap` |
| **Module** | `services/api/src/modules/documents` |
| **Bug record** | BUG-3185 |
| **Root cause** | openForView and openForDownload audited nothing. |
| **Regression test** | `services/api/test/audit-trail-reads.e2e-spec.ts` |
| **Scenario** | QA-AUDIT-002 |
| **Fails without the fix** | Yes — mutation-verified. |
| **Fixed** | 2026-11-22, branch `agent/dependency-alert-remediation` |
| **Active** | yes |

### REG-713 — Payroll calculation is claimed atomically

| | |
|---|---|
| **Bug class** | `race-condition` |
| **Module** | `services/api/src/modules/payroll` |
| **Bug record** | BUG-3196 |
| **Root cause** | The run status guard was a plain read, so concurrent requests both calculated and the second clearRunDraftData deleted rows the first was writing; a crashed process left the run CALCULATING forever. |
| **Regression test** | `services/api/test/payroll-cross-tenant.e2e-spec.ts` |
| **Scenario** | QA-PAYROLL-003 |
| **Fails without the fix** | Yes — mutation-verified. |
| **Fixed** | 2026-11-22, branch `agent/dependency-alert-remediation` |
| **Active** | yes |

### REG-714 — Every outbound fetch carries a deadline and Stripe has a bounded timeout

| | |
|---|---|
| **Bug class** | `missing-timeout` |
| **Module** | `services/api/src/modules/lookups` |
| **Bug record** | BUG-3199 |
| **Root cause** | The exchange-rate fetch had no signal, and the Stripe client used the SDK default 80-second timeout. |
| **Regression test** | `services/api/src/common/http/outbound-fetch-has-deadline.spec.ts` |
| **Scenario** | QA-PLATFORM-066 |
| **Fails without the fix** | Yes — mutation-verified. |
| **Fixed** | 2026-11-22, branch `agent/dependency-alert-remediation` |
| **Active** | yes |

### REG-715 — A server-mode table search reaches the backend

| | |
|---|---|
| **Bug class** | `ui-contract` |
| **Module** | `services/api/src/modules/web` |
| **Bug record** | BUG-3176 |
| **Root cause** | In server mode the search box only filtered the rows already on the current page, so a record on another page could never be found and the search appeared to work. |
| **Regression test** | `apps/web/app/components/data-table/data-table-server-search.spec.ts` |
| **Scenario** | QA-RUNTIME-049 |
| **Fails without the fix** | Yes — mutation-verified. |
| **Fixed** | 2026-11-22, branch `agent/dependency-alert-remediation` |
| **Active** | yes |

### REG-716 — Every upload endpoint declares a multipart size limit

| | |
|---|---|
| **Bug class** | `missing-limit` |
| **Module** | `services/api/src/modules/common` |
| **Bug record** | BUG-3179 |
| **Root cause** | Nine of ten upload endpoints had no multipart limit, so a whole file was buffered in memory before the service-level size check ran. |
| **Regression test** | `services/api/src/common/storage/upload-endpoints-have-limits.spec.ts` |
| **Scenario** | QA-PLATFORM-067 |
| **Fails without the fix** | Yes — mutation-verified. |
| **Fixed** | 2026-11-22, branch `agent/dependency-alert-remediation` |
| **Active** | yes |

### REG-717 — Password-reset links are single-use

| | |
|---|---|
| **Bug class** | `token-replay` |
| **Module** | `services/api/src/modules/auth` |
| **Bug record** | BUG-3139 |
| **Root cause** | Tenant reset tokens were stateless and replayable for 24 hours. |
| **Regression test** | `services/api/src/modules/auth/password-reset-single-use.spec.ts` |
| **Scenario** | QA-AUTH-028 |
| **Fails without the fix** | Yes — mutation-verified. |
| **Fixed** | 2026-11-22, branch `agent/dependency-alert-remediation` |
| **Active** | yes |

### REG-718 — Identical GETs within one render are one API call

| | |
|---|---|
| **Bug class** | `duplicate-fetch` |
| **Module** | `services/api/src/modules/web` |
| **Bug record** | BUG-3173 |
| **Root cause** | About 20 pages re-fetched business-unit access and current-employee context that the shell layout had already fetched. |
| **Regression test** | `apps/web/lib/server-api.spec.ts` |
| **Scenario** | QA-RUNTIME-050 |
| **Fails without the fix** | Yes — mutation-verified. |
| **Fixed** | 2026-11-22, branch `agent/dependency-alert-remediation` |
| **Active** | yes |

### REG-719 — Payroll eligibility excludes soft-deleted employees

| | |
|---|---|
| **Bug class** | `eligibility` |
| **Module** | `services/api/src/modules/payroll` |
| **Bug record** | BUG-3202 |
| **Root cause** | Payroll run eligibility never checked Employee.isDeleted. |
| **Regression test** | `services/api/src/modules/payroll/payroll-eligibility-soft-delete.spec.ts` |
| **Scenario** | QA-PAYROLL-004 |
| **Fails without the fix** | Yes — mutation-verified. |
| **Fixed** | 2026-11-22, branch `agent/dependency-alert-remediation` |
| **Active** | yes |

### REG-720 — Storage reads refuse a key outside the caller scope

| | |
|---|---|
| **Bug class** | `idor` |
| **Module** | `services/api/src/modules/common` |
| **Bug record** | BUG-3177 |
| **Root cause** | Two endpoints accepted a caller-supplied storageKey and read it back with no tenant-prefix check. |
| **Regression test** | `services/api/src/common/storage/storage.service.spec.ts` |
| **Scenario** | QA-PLATFORM-068 |
| **Fails without the fix** | Yes — mutation-verified. |
| **Fixed** | 2026-11-22, branch `agent/dependency-alert-remediation` |
| **Active** | yes |

### REG-721 — Anonymous reads are rate limited and the invariant covers them

| | |
|---|---|
| **Bug class** | `missing-rate-limit` |
| **Module** | `services/api/src/common/guards` |
| **Bug record** | BUG-3187 |
| **Root cause** | The rate-limit invariant was written for public writes and looked only at Post, Put, Patch and Delete, so every unprotected public surface that was left turned out to be a read. Five public GET handlers had no guard. |
| **Regression test** | `services/api/src/common/guards/public-write-rate-limit.invariant.spec.ts`; `services/api/test/public-read-rate-limit.e2e-spec.ts` |
| **Scenario** | QA-AUTH-029 |
| **Fails without the fix** | Yes — mutation-verified. |
| **Fixed** | 2026-11-23, branch `agent/dependency-alert-remediation` |
| **Active** | yes |

### REG-722 — A rate-limited request does not cost a database write per rejection

| | |
|---|---|
| **Bug class** | `write-amplification` |
| **Module** | `services/api/src/common/filters` |
| **Bug record** | BUG-3188 |
| **Root cause** | The exception filter persisted an error-log row (a transaction with a find, an update or insert and an occurrence upsert) for every 429 on the request path, so a flood made refusing a request cost more than serving it and filled the error log with identical rows. |
| **Regression test** | `services/api/src/common/filters/http-exception-filter-persistence.spec.ts` |
| **Scenario** | QA-AUTH-030 |
| **Fails without the fix** | Yes — mutation-verified. |
| **Fixed** | 2026-11-23, branch `agent/dependency-alert-remediation` |
| **Active** | yes |

### REG-723 — Unique-violation recovery works inside interactive transactions

| | |
|---|---|
| **Bug class** | `transaction-abort` |
| **Module** | `services/api/src/modules/users` |
| **Bug record** | BUG-3201 |
| **Root cause** | Three call sites inserted, caught a unique violation, and recovered by reading on the same client. Inside an interactive transaction Postgres aborts the whole transaction at the failed statement, so the recovery failed with "current transaction is aborted". Two of them also relied on error.meta.target, which Prisma 7 does not populate. |
| **Regression test** | `services/api/test/identity-concurrent-create.e2e-spec.ts` |
| **Scenario** | QA-PLATFORM-069 |
| **Fails without the fix** | Yes — mutation-verified. |
| **Fixed** | 2026-11-23, branch `agent/dependency-alert-remediation` |
| **Active** | yes |

### REG-724 — The public branding route trusted the stored document; SVG could execute script on the API origin.

| | |
|---|---|
| **Bug class** | `unbounded-trust` |
| **Module** | `services/api/src/modules/tenants` |
| **Bug record** | BUG-3141 |
| **Root cause** | The public branding route trusted the stored document; SVG could execute script on the API origin. |
| **Regression test** | `services/api/src/modules/tenants/public-branding-asset-raster.spec.ts` |
| **Scenario** | QA-AUTHZ-022 |
| **Fails without the fix** | Yes - with image/svg+xml added to the raster allow-list the SVG case fails. |
| **Fixed** | 2026-11-23, branch agent/dependency-alert-remediation |
| **Active** | yes |

### REG-725 — Filter metadata used findMany distinct, which reads every matching audit row into Node.

| | |
|---|---|
| **Bug class** | `unbounded-query` |
| **Module** | `services/api/src/modules/audit` |
| **Bug record** | BUG-3171 |
| **Root cause** | Filter metadata used findMany distinct, which reads every matching audit row into Node. |
| **Regression test** | `services/api/src/modules/audit/audit-filter-metadata.spec.ts` |
| **Scenario** | QA-AUDIT-003 |
| **Fails without the fix** | Yes - the spec asserts groupBy and no findMany. |
| **Fixed** | 2026-11-23, branch agent/dependency-alert-remediation |
| **Active** | yes |

### REG-726 — GET /payslips returned every payslip of the tenant in one response.

| | |
|---|---|
| **Bug class** | `unbounded-query` |
| **Module** | `services/api/src/modules/payslips` |
| **Bug record** | BUG-3172 |
| **Root cause** | GET /payslips returned every payslip of the tenant in one response. |
| **Regression test** | `services/api/src/modules/payslips/payslips.list-bounds.spec.ts` |
| **Scenario** | QA-PAYROLL-005 |
| **Fails without the fix** | Yes - take/skip were absent. |
| **Fixed** | 2026-11-23, branch agent/dependency-alert-remediation |
| **Active** | yes |

### REG-727 — The pg pool ran on defaults, so a saturated pool made every request wait forever for a connection.

| | |
|---|---|
| **Bug class** | `unbounded-query` |
| **Module** | `services/api/src/common/prisma` |
| **Bug record** | BUG-3195 |
| **Root cause** | The pg pool ran on defaults, so a saturated pool made every request wait forever for a connection. |
| **Regression test** | `services/api/src/common/prisma/pool-config.spec.ts` |
| **Scenario** | QA-PLATFORM-070 |
| **Fails without the fix** | Yes - mutated 2026-11-24: defaulting the connect timeout to 0 fails 7 of 10 pool-config tests. Residual: statement_timeout is opt-in and not set (ITEM-0242). |
| **Fixed** | 2026-11-24, commit b7ddb808 |
| **Active** | yes |

### REG-728 — The health endpoint was a static ok payload, so a dead database still reported healthy.

| | |
|---|---|
| **Bug class** | `unbounded-query` |
| **Module** | `services/api/src/common/health` |
| **Bug record** | BUG-3198 |
| **Root cause** | The health endpoint was a static ok payload, so a dead database still reported healthy. |
| **Regression test** | `services/api/src/common/health/readiness.spec.ts` |
| **Scenario** | QA-PLATFORM-071 |
| **Fails without the fix** | Yes - mutated 2026-11-24: forcing ready to true fails 2 of 9 health tests. Residuals: render.yaml healthCheckPath stays /api by design; no per-worker lastTickAt (ITEM-0242). |
| **Fixed** | 2026-11-24, commit b7ddb808 |
| **Active** | yes |

### REG-729 — Nine platform-admin runtime lists fetched whole tables and paged, searched and sorted them in Node.

| | |
|---|---|
| **Bug class** | `unbounded-query` |
| **Module** | `services/api/src/modules/platform-runtime` |
| **Bug record** | BUG-3175 |
| **Root cause** | Each list read its entire table with nested includes, then searched, filtered, sorted and sliced it in memory through paginateRuntimeRecords. |
| **Regression test** | `services/api/src/modules/platform-runtime/runtime-db-query.spec.ts` |
| **Scenario** | QA-PLATFORM-072 |
| **Fails without the fix** | Yes - mutated 2026-11-24: an oversized take fails 2 of 12 runtime-db-query tests. The specs assert Prisma where/orderBy/skip/take arguments, not SQL results. Residuals: no DB e2e; ILIKE not index-assisted; search covers documented columns only; unsupported filters fall back to the whole-table path; my-records uses createdById (ITEM-0243). |
| **Fixed** | 2026-11-24, commit 2088ec4f |
| **Active** | yes |

### REG-730 — Terminating an employee left the linked user able to sign in

| | |
|---|---|
| **Bug class** | `state-not-recorded` |
| **Module** | `services/api/src/modules/employees` |
| **Bug record** | BUG-4774 |
| **Root cause** | `EmployeesService.terminate` only wrote employment status, date and an audit row; nothing touched the user or its refresh tokens. |
| **Regression test** | `services/api/test/employee-access-revocation.e2e-spec.ts` |
| **Scenario** | QA-AUTH-031 |
| **Fails without the fix** | Yes - mutated 2026-11-25 against a real database: removing the under-lock re-check in revokeAccessIfDue and the auth-time effective-date check fails 3 of 11 tests (concurrent rehire, concurrent reschedule, future-dated exit). Residuals: access tokens already issued work on ordinary endpoints for up to one 60 s sweep after a future-dated exit; terminate does not yet cancel approvals or hand off work. |
| **Fixed** | 2026-11-25, branch `agent/dp-master-wp01-baseline` |
| **Active** | yes |

### REG-731 — The workflow Run History page crashed as soon as a workflow had one run

| | |
|---|---|
| **Bug class** | `server-client-boundary` |
| **Module** | `apps/web/app/(authenticated)/settings/approvals` |
| **Bug record** | BUG-4775 |
| **Root cause** | A server component called a date formatter exported from a "use client" module, which React Server Components refuse at render time; with no runs the table never rendered, so the page looked fine. |
| **Regression test** | `apps/web/app/(authenticated)/settings/approvals/_components/workflow-run-history.spec.ts` |
| **Scenario** | QA-WORKFLOW-001 |
| **Fails without the fix** | Yes - mutated 2026-11-25: importing the formatter from the client module again fails 1 of 2 tests. The render itself is verified only in a real browser (QA-WORKFLOW-001). |
| **Fixed** | 2026-11-25, branch `agent/dp-master-wp01-baseline` |
| **Active** | yes |

### REG-732 - The agent tray kept saying monitoring was off after the policy was acknowledged

| | |
|---|---|
| **Bug class** | `state-not-redrawn` |
| **Module** | `apps/agent-desktop` |
| **Bug record** | BUG-4776 |
| **Root cause** | The acknowledgement path refreshed the config but never announced a change, and the tray redraws only on session events. |
| **Regression test** | `apps/agent-desktop/src/main/policy-ack-tray.spec.ts` |
| **Scenario** | QA-AGENT-010 |
| **Fails without the fix** | Yes - the real-Electron journey failed its last check (8 of 9) before the fix; the spec pins the source ordering. The render is verified only in real Electron. |
| **Fixed** | 2026-11-26, branch `agent/dp-master-wp01-baseline` |
| **Active** | yes |

### REG-733 - A business-unit reader could not read a project they created

| | |
|---|---|
| **Bug class** | `scope-excludes-creator` |
| **Module** | `services/api/src/modules/projects` |
| **Bug record** | BUG-4777 |
| **Root cause** | The business-unit, subtree and organisation branches of the project read filter used placement alone. |
| **Regression test** | `services/api/src/modules/projects/projects.service.spec.ts` |
| **Scenario** | QA-PROJECTS-001 |
| **Fails without the fix** | Yes - without the creator clause the scope has one entry and the new test fails. |
| **Fixed** | 2026-11-26, branch `agent/dp-master-wp01-baseline` |
| **Active** | yes |

### REG-740 — A blocker summary disagreed with the list for a routed-to or named owner, and a downtime event could name a deleted employee

| | |
|---|---|
| **Bug class** | `inconsistent-scope` |
| **Module** | `services/api/src/modules/work-items` |
| **Bug record** | BUG-4780, BUG-4782 |
| **Root cause** | The summary kept its own narrower visibility clause after the list and trends moved to one shared clause; the downtime affected-people lookup checked access but not that the employee was live. |
| **Regression test** | `services/api/test/work-downtime-routing.e2e-spec.ts` |
| **Scenario** | QA-WORK-001 |
| **Fails without the fix** | Yes — the summary count was below the list total for the routed-to owner. |
| **Fixed** | 2026-12-18, branch `agent/dp-wp38-s3` |
| **Active** | yes |

### REG-734 - The default budget window of an old or not-yet-started project was refused

| | |
|---|---|
| **Bug class** | `unclamped-default-window` |
| **Module** | `services/api/src/modules/work-intelligence` |
| **Bug record** | BUG-4778 |
| **Root cause** | The default window began at the project start and was validated like an explicit one. |
| **Regression test** | `services/api/test/work-planning.e2e-spec.ts` |
| **Scenario** | QA-PLANNING-001 |
| **Fails without the fix** | Yes - the old project answers 400 without the clamp. |
| **Fixed** | 2026-12-17, branch `agent/dp-wp15-s2` |
| **Active** | yes |

### REG-735 - A forecast used the schedule of an employee who had left

| | |
|---|---|
| **Bug class** | `departed-person-has-capacity` |
| **Module** | `services/api/src/modules/work-intelligence` |
| **Bug record** | BUG-4779 |
| **Root cause** | Capacity came from schedule facts, which exist for a terminated employee. |
| **Regression test** | `services/api/test/work-planning.e2e-spec.ts` |
| **Scenario** | QA-PLANNING-002 |
| **Fails without the fix** | Yes - a date is returned without the employment check. |
| **Fixed** | 2026-12-17, branch `agent/dp-wp15-s2` |
| **Active** | yes |

### REG-741 - A workflow event written after commit could be lost between commit and enqueue

| | |
|---|---|
| **Bug class** | `state-not-recorded` |
| **Module** | `services/api/src/modules/notifications` |
| **Bug record** | BUG-4783 |
| **Root cause** | Producers announced the transition after their transaction committed, so a crash between the two lost the event. |
| **Regression test** | `services/api/test/workflow-transactional-enqueue.e2e-spec.ts` |
| **Scenario** | QA-WORKFLOW-002 |
| **Fails without the fix** | Yes - the event is not written in the producer transaction, so rollback and fault-injection cases cannot hold. |
| **Fixed** | 2026-12-18, branch `agent/dp-wp03-s6` |
| **Active** | yes |

### REG-742 - Overtime, forecast and retainer days were cut at UTC midnight

| | |
|---|---|
| **Bug class** | `utc-day-shortcut` |
| **Module** | `services/api/src/modules/work-intelligence` |
| **Bug record** | BUG-4784 |
| **Root cause** | Evidence minutes were bucketed by the UTC calendar day with no notion of the person's zone or an overnight shift. |
| **Regression test** | `services/api/src/modules/work-intelligence/work-zone.spec.ts` |
| **Scenario** | QA-PLANNING-004 |
| **Fails without the fix** | Yes - mutation M4 (work-day start shifted the wrong way) fails 4 tests; a midnight cut reads 360 invented overtime minutes. |
| **Fixed** | 2026-12-18, branch `agent/dp-wp15-residual` |
| **Active** | yes |

### REG-743 - A slow default-period load overwrote the utilization period the person chose

| | |
|---|---|
| **Bug class** | `stale-response-overwrite` |
| **Module** | `apps/web/app/(authenticated)/work` |
| **Bug record** | BUG-4785 |
| **Root cause** | `load()` had no ordering guard, so the last response to arrive wrote the table and the sources period regardless of which request was newest. |
| **Regression test** | `e2e/tests/flow-w-utilization-and-labor-cost.spec.ts` (sources dialog reads Recognised 6h) |
| **Scenario** | QA-WORK-005 |
| **Fails without the fix** | Not isolated: the product race was fixed with a request-id guard and the test now also waits for the button and the response for its own period; Flow W failed 2 of 10 runs on the dialog before the test wait was added (see ITEM-0257). |
| **Fixed** | 2026-12-19, branch `agent/dp-wp38-res` |
| **Active** | yes |

### REG-744 - Planning page overflowed at 390px and the dialog scroll region was unreachable by keyboard

| | |
|---|---|
| **Bug class** | `responsive-overflow` |
| **Module** | `apps/web/app/components/ui` |
| **Bug record** | BUG-4787 |
| **Root cause** | Auto-sized grid columns grew to their content; the dialog body scrolled without tabIndex. |
| **Regression test** | `e2e/tests/flow-aa-downtime-routing-planning-quality.spec.ts` (planning at 390/768/1280) and Flow W axe test |
| **Scenario** | QA-WORK-006 |
| **Fails without the fix** | Yes - the planning width check failed at 390px (719px wide) before the fix; Flow W run 2 failed axe before the Dialog fix. |
| **Fixed** | 2026-12-19, branch `agent/dp-wp38-res` |
| **Active** | yes |

### REG-745 - A refused optional read on the planning and operations screens raised a blocking error modal

| | |
|---|---|
| **Bug class** | `global-error-modal-on-optional-fetch` |
| **Module** | `apps/web/app/(authenticated)/work` |
| **Bug record** | BUG-4788 |
| **Root cause** | `workRequest` could not send the inline error-handling header, so reads the screen degrades on still escalated a 403 into the global blocking modal. |
| **Regression test** | `e2e/tests/flow-ab-work-modules-journeys.spec.ts` (planning journey asserts no REFERENCE ID modal after Show planning as a manager) |
| **Scenario** | QA-WORK-011 |
| **Fails without the fix** | Yes - the first Flow AB run failed with the modal intercepting the Show planning click. |
| **Fixed** | 2026-12-19, branch `agent/dp-journeys` |
| **Active** | yes |

### REG-746 - Quality list and asset register rendered a server date format different from the tenant format

| | |
|---|---|
| **Bug class** | `ssr-formatting-context-missing` |
| **Module** | `apps/web/app/(authenticated)/work` |
| **Bug record** | BUG-4789 |
| **Root cause** | A client component formatted a date during render with the module default context, which an effect installs and the server therefore lacks. |
| **Regression test** | `e2e/tests/flow-ab-work-modules-journeys.spec.ts` (every journey fails on a console error, which includes a hydration mismatch) |
| **Scenario** | QA-WORK-009 |
| **Fails without the fix** | Yes - run 5 failed on the hydration error with the diff 12/19/2026 against Dec 19, 2026. |
| **Fixed** | 2026-12-19, branch `agent/dp-journeys` |
| **Active** | yes |

### REG-747 - A rotated agent refresh token is dead, and replaying it revokes the device

| | |
|---|---|
| **Bug class** | `token-hash-truncation` |
| **Module** | `services/api/src/modules/agent` |
| **Bug record** | BUG-4790 |
| **Root cause** | bcrypt over the raw JWT only read the first 72 bytes, which are identical for every token of a user, so any token matched any record. |
| **Regression test** | `services/api/test/agent-auth-hardening.e2e-spec.ts` |
| **Scenario** | QA-AGENT-012 |
| **Fails without the fix** | Yes - mutation-verified (see the WP-16.S3 slice evidence). |
| **Fixed** | 2026-12-20, branch `agent/dp-wp16-22` |
| **Active** | yes |

### REG-748 - A revoked agent session stops uploading and an offline restart keeps the credential

| | |
|---|---|
| **Bug class** | `session-classification` |
| **Module** | `apps/agent-desktop/src/main` |
| **Bug record** | BUG-4791 |
| **Root cause** | Errors were classified by message text and any refresh failure deleted the credential; local expiry used the wall clock. |
| **Regression test** | `apps/agent-desktop/src/main/session-manager.spec.ts` |
| **Scenario** | QA-AGENT-013 |
| **Fails without the fix** | Yes - mutation-verified (see the WP-16.S3 slice evidence). |
| **Fixed** | 2026-12-20, branch `agent/dp-wp16-22` |
| **Active** | yes |

### REG-749 - The employee workspace showed sections for modules the plan does not sell and the user cannot read

| | |
|---|---|
| **Bug class** | `ui-scope-ignores-entitlement-and-privilege` |
| **Module** | `services/api/src/modules/dashboard` |
| **Bug record** | BUG-4792 |
| **Root cause** | The Employee view was composed once for every caller; entitlement and privilege filtered only the quick-action links, never the sections or the queries behind them. |
| **Regression test** | `services/api/test/employee-workspace-inbox.e2e-spec.ts` (frontline and ENFORCE-plan cases) and `services/api/src/modules/dashboard/employee-workspace-scope.spec.ts` |
| **Scenario** | QA-TENANT-070 |
| **Fails without the fix** | Yes - mutation of the scope check fails both suites (WP-13.S1 evidence). |
| **Fixed** | 2026-12-20, branch `agent/dp-wp13` |
| **Active** | yes |

### REG-750 - The blocker Route dialog offered no team to any role below global administrator

| | |
|---|---|
| **Bug class** | `ui-permission-backend-mismatch` |
| **Module** | `services/api/src/modules/work-items` |
| **Bug record** | BUG-4786 |
| **Root cause** | The dialog read the general teams list, which needs teams.read, a permission the work module never asked its callers to hold, so the picker was empty for every role that could route a blocker. |
| **Regression test** | `services/api/test/work-blocker-route-teams.e2e-spec.ts` (reach per role, 404/403 parity with the route action, flags on closed blockers) and `apps/web/app/(authenticated)/work/_lib/blockers.spec.ts` |
| **Scenario** | QA-WORK-013 |
| **Fails without the fix** | Yes - mutations of the reach test, the manage check and the open-status flag each fail the e2e suite (WP-18.S2 residual evidence). |
| **Fixed** | 2026-12-20, branch `agent/dp-wp18-res` |
| **Active** | yes |

### REG-751 - A client component formatted a date with the module default instead of the tenant formatting context

| | |
|---|---|
| **Bug class** | `ssr-formatting-context-missing` |
| **Module** | `apps/web` |
| **Bug record** | BUG-4789 |
| **Root cause** | ITEM-0265: 58 client components called formatDate, formatDateTime or formatTime with no context argument, so the first render used a default that an effect replaces later, and two screens could show different formats at once. |
| **Regression test** | `apps/web/app/date-format-sweep.spec.ts` (the ratchet is zero, aliased imports counted) |
| **Scenario** | QA-WORK-009 |
| **Fails without the fix** | Yes - putting one contextless call back into a client file fails the sweep spec (mutation-verified). |
| **Fixed** | 2026-12-20, branch `agent/dp-wp18-res` |
| **Active** | yes |

### REG-752 - The operations center judged every tenant by hard-coded thresholds and cut its days at UTC midnight

| | |
|---|---|
| **Bug class** | `hardcoded-threshold-ignores-tenant-config` |
| **Module** | `services/api/src/modules/work-operations` |
| **Bug record** | BUG-4800 |
| **Root cause** | The alert and reading thresholds were module constants and the thirty-day window was cut on UTC days, so a tenant could not tune an alert and a person on an overnight or far-east schedule was judged on days that never existed on their clock. |
| **Regression test** | `services/api/src/modules/work-operations/operations-rules.spec.ts`, `services/api/src/modules/tenant-settings/work-ops-thresholds.spec.ts` and `services/api/test/work-operations.e2e-spec.ts` |
| **Scenario** | QA-WORK-014 |
| **Fails without the fix** | Yes - seven rule, window and settings mutations and two e2e mutations each fail (WP-18.S2 residual evidence). |
| **Fixed** | 2026-12-20, branch `agent/dp-wp18-res` |
| **Active** | yes |

### REG-753 - A component-less compensation produced a non-taxable Base Compensation line, so the employee was never taxed

| | |
|---|---|
| **Bug class** | `silent-degradation` |
| **Module** | `services/api/src/modules/payroll` |
| **Bug record** | BUG-4793 |
| **Root cause** | The fallback line in buildLineItems was emitted with isTaxable false and no pay component, so no income-tax rule selected it. |
| **Regression test** | `services/api/test/payroll-calculation-golden.e2e-spec.ts` |
| **Scenario** | QA-PAYROLL-006 |
| **Fails without the fix** | Yes - flipping isTaxable back to false fails the BUG-4793 and the oracle tests (WP-10 fix slice mutation M1). |
| **Fixed** | 2026-12-20, branch `agent/dp-wp10-fix` |
| **Active** | yes |

### REG-754 - Reporting-currency totals on the run employee ignored the tax calculated after them

| | |
|---|---|
| **Bug class** | `silent-degradation` |
| **Module** | `services/api/src/modules/tax-rules` |
| **Bug record** | BUG-4794 |
| **Root cause** | The tax step created TAX lines without reporting amounts and recomputed only the base-currency totals, so netPayReporting overstated net by the tax. |
| **Regression test** | `services/api/test/payroll-calculation-golden.e2e-spec.ts` |
| **Scenario** | QA-PAYROLL-007 |
| **Fails without the fix** | Yes - mutations of the reporting net and of the reporting conversion both fail the BUG-4794 test (M2, M9). |
| **Fixed** | 2026-12-20, branch `agent/dp-wp10-fix` |
| **Active** | yes |

### REG-755 - Unpaid leave was deducted by calendar-day overlap, ignoring approved days, half days and the proration basis

| | |
|---|---|
| **Bug class** | `silent-degradation` |
| **Module** | `services/api/src/modules/payroll` |
| **Bug record** | BUG-4795 |
| **Root cause** | buildLeavePayrollInputs counted calendar overlap days over the calendar month and never read LeaveRequest.totalDays or the time-payroll proration basis. |
| **Regression test** | `services/api/test/payroll-calculation-golden.e2e-spec.ts` and `services/api/src/modules/payroll/payroll-leave-days.spec.ts` |
| **Scenario** | QA-PAYROLL-008 |
| **Fails without the fix** | Yes - four mutations (calendar fallback, no proration, no policy basis, doubled amount) fail the e2e and unit tests (M3, M4, M5, M10). |
| **Fixed** | 2026-12-20, branch `agent/dp-wp10-fix` |
| **Active** | yes |

### REG-756 - Tax bracket effective dates were stored and accepted but never used by the calculation

| | |
|---|---|
| **Bug class** | `silent-degradation` |
| **Module** | `services/api/src/modules/tax-rules` |
| **Bug record** | BUG-4798 |
| **Root cause** | The resolver included every bracket without a date filter and the calculation never read effectiveFrom or effectiveTo on brackets. |
| **Regression test** | `services/api/src/modules/tax-rules/tax-rule-bracket-dates.spec.ts` and `services/api/test/payroll-calculation-golden.e2e-spec.ts` |
| **Scenario** | QA-PAYROLL-009 |
| **Fails without the fix** | Yes - removing either bound check or the resolver filter fails the unit and e2e tests (M6, M7, M8). |
| **Fixed** | 2026-12-20, branch `agent/dp-wp10-fix` |
| **Active** | yes |
