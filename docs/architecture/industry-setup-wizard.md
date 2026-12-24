# Industry and work-profile setup wizard

> **Last verified:** 2026-12-20 · **Verified against commit:** 30de6bee plus the DP-MASTER WP-25.S1 change
>
> Slice WP-25.S1. The wizard is composition over existing mechanisms. It adds no
> table, no permission key, no plan, no price and no per-industry code branch.

## What it does

`Settings > Apps & Modules > Industry Setup` (`/settings/industry-setup`) lets a
tenant administrator pick one of seven industry packs (general services,
healthcare, BPO and contact centre, manufacturing, real estate, retail and
hospitality, professional services), tick the work profiles and modules to run,
review a diff, and apply it.

| Part | Written through | Plan ceiling |
|---|---|---|
| Modules | `TenantSettingsService.updateTenantFeatures` (tenant feature overrides) | A module the plan does not include is reported `not-entitled` and is never written. Turning one off is a normal override. |
| Industry | the existing `organization.industry` tenant setting | A different existing value is kept unless the user chooses to replace it. |
| Work units and profiles | `WorkComponentsService.apply` (the work-profile import writer) | Needs Work Management on, and `work-profiles.manage` (the same test the work-profiles controller makes, elevated roles included). |

The pack contents live in `services/api/src/modules/customization/industry-wizard/industry-packs.ts`;
the pure planner in `industry-wizard.ts`; the HTTP surface is
`IndustryWizardController` (`GET /industry-wizard/catalog`, `POST /industry-wizard/preview`,
`POST /industry-wizard/apply`), registered in `CustomizationModule`.

## Rules the planner enforces

1. **Preview first.** An apply carries the fingerprint of the diff the user was
   shown. A workspace that changed since, or a missing preview, is a 409
   (`INDUSTRY_SETUP_STALE`) and writes nothing.
2. **Idempotent.** The same selection after an apply plans zero changes and the
   apply is a no-op (no write, no audit row).
3. **Never destroys customisation.** A profile whose published definition
   differs from the pack is `customised-kept`; a unit of another kind is a
   `conflict`; neither is written. Nothing is deleted or deactivated.
4. **Never changes plan or price.** The subscription is not read for writing and
   no pricing is returned. Wizard modules are the plan's own modules.
5. **Tenant scoped.** Every read and write takes `user.tenantId`; the body cannot
   carry a tenant (unknown fields are a 400).
6. **Permissions.** Preview needs `settings.read` + the settings read privilege;
   apply needs `settings.update` + the settings configure privilege. Both systems
   are required. No new permission key was added.

## Defaults adopted for this slice

The slice entry lists no open owner decisions. Defaults taken, all reversible:

- Seven packs exactly as named in the master plan; profiles are generic roles
  (nurse, agent, operator, field agent, store associate, consultant, service
  staff) with duty, count and timed work types and no client or patient data.
- Units are namespaced `wiz.` so they cannot collide silently with tenant units.
- The wizard never disables a module on its own: turning one off is an explicit
  tick-off in the screen, applied through the same overrides as Apps & Modules
  (decision D03, independent enable/disable within entitlements).
- The baseline feature (`data-import-export`) is not managed by the wizard.
- No marketing, pricing or plan claim appears anywhere in the screen.

## Tests

`industry-wizard.spec.ts` (pure planner), `test/industry-wizard.e2e-spec.ts`
(real database and HTTP: cross-tenant, both permission systems, stale preview,
idempotent re-apply, customisation kept, plan and price unchanged, audit) and
`e2e/tests/flow-wp25-industry-setup.spec.ts` (authenticated browser journey at
390, 768 and 1280 px with axe). Scenario: QA-SETTINGS-039.
