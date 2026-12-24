---
ID: ADR-0033
aliases: [ADR-0033]
Title: Project labor cost is its own privilege, separate from labor rates
Status: ACCEPTED
CreatedAt: 2026-12-15
UpdatedAt: 2026-12-15
---
# ADR-0033 - Project labor cost is its own privilege, separate from labor rates

## Status

Accepted - 2026-12-15. Owner decision in the DP-MASTER session. Closes ITEM-0251.

## Context

`GET /work-labor-cost/projects/:id` demanded `labor-rates.read` and then resolved the
project through the projects read scope. HR holds the rates but no `projects`
privilege, so HR got a 404 and an empty picker. Granting HR `projects:READ` would have
widened far more than cost.

## Decision

1. New RBAC entity `project-costs` (category Finance) with actions READ and MANAGE and
   legacy keys `project-costs.read` and `project-costs.manage`.
2. `GET /work-labor-cost/projects/:id` requires `project-costs.read`. Holders: global
   admin, system admin (full matrix) and the CEO (READ only). HR and every other role
   hold none by default.
3. `project-costs.manage` is reserved for budgets, retainers and billable-rate work
   (WP-15.S2). Held by the administrators only; the CEO gets READ only.
4. `labor-rates.read` and `labor-rates.manage` stay exactly as they were (HR, CEO read,
   administrators). Rates never appear in the cost response.
5. Held tenant-wide, `project-costs.read` reaches any project of the caller's tenant
   without a separate projects privilege, so a custom role granted only that key reads
   cost but neither rates nor projects. A narrower grant remains inside the projects
   read scope. A cross-tenant id answers 404 either way.
6. The Enterprise `work-intelligence` entitlement still gates the route.

## Consequences

The web Labor Cost page shows the rates panel to `labor-rates.read` holders and the cost
panel to `project-costs.read` holders. Existing tenants receive the new rows when RBAC is
re-bootstrapped (seed:config).
