---
ID: ADR-0034
aliases: [ADR-0034]
Title: Project lifecycle is a narrow, project-scoped privilege
Status: ACCEPTED
CreatedAt: 2026-12-15
UpdatedAt: 2026-12-15
---
# ADR-0034 - Project lifecycle is a narrow, project-scoped privilege

## Status

Accepted - 2026-12-15. Owner decision in the DP-MASTER session. Closes ITEM-0254.

## Context

Project templates, apply-template and closure (start, close, reopen) were gated by
`projects.update` and `projects.create`, which only the administrators held in practice,
so a manager could not run the lifecycle of their own project.

## Decision

1. New RBAC entity `project-lifecycle` (category Operations), action MANAGE, legacy key
   `project-lifecycle.manage`. It gates template create and update, apply-template, and
   closure start, close and reopen. (The WBS is read-only and keeps `projects.read` and
   `work-items.read`; no WBS edit route sat behind the old keys.)
2. Holders: global admin and system admin (tenant-wide) and the Manager at
   `PARENT_CHILD_BUSINESS_UNIT`. HR and every other role hold none by default.
3. The guard admits any holder; the service decides scope. A holder below TENANT may act
   only on projects where `Project.projectManagerEmployeeId` is their own employee, and
   may edit only templates whose `createdById` is their user. Account, delivery and
   approval managers do not qualify. Violations answer 403
   `PROJECT_LIFECYCLE_OUT_OF_SCOPE`.
4. Shared templates: applying a template copies it into work items on the project at
   apply time (no live reference); editing a template changes the template row only and
   never mutates an applied project. Project templates have no revision table. Editing a
   seeded template or someone else's needs the tenant-wide privilege.
5. No silent revocation: permission bootstrap gives every custom role that held
   `projects.update` or `projects.create` the new key at its own access level (additive,
   idempotent, tenant-scoped). System roles that held the old keys are the administrators,
   who also bypass as elevated roles.
6. ITEM-0254 part 2: System Admin held no `work-items` keys and reached the routes only
   through the elevated-role bypass; it now holds `work-items.read` and `work-items.write`.
7. Entitlements are unchanged: `work-management` on the controllers and `projects` in the
   services.
