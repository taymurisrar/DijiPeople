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

1. New RBAC entity `project-lifecycle` (category Operations) with two action-level
   privileges (amended 2026-12-15: one `MANAGE` privilege could not preserve what a
   custom role held). CREATE, legacy key `project-lifecycle.create`, creates a template.
   WRITE, legacy key `project-lifecycle.update`, edits a template, applies one, and
   starts, closes or reopens closure. MANAGE is not used by this entity. (The WBS is read-only and keeps `projects.read` and
   `work-items.read`; no WBS edit route sat behind the old keys.)
2. Holders: global admin and system admin (tenant-wide) and the Manager, holding both
   CREATE and WRITE at `PARENT_CHILD_BUSINESS_UNIT`. HR and every other role hold none by default.
3. The guard admits any holder; the service decides scope. A holder below TENANT may act
   only on projects where `Project.projectManagerEmployeeId` is their own employee, and
   may edit only templates whose `createdById` is their user. Tenant-wide is decided by the
   privilege matching the action (CREATE for creating a template, WRITE otherwise); holding
   one at TENANT never widens the other. Account, delivery and
   approval managers do not qualify. Violations answer 403
   `PROJECT_LIFECYCLE_OUT_OF_SCOPE`.
4. Shared templates: applying a template copies it into work items on the project at
   apply time (no live reference); editing a template changes the template row only and
   never mutates an applied project. Project templates have no revision table. Editing a
   seeded template or someone else's needs the tenant-wide privilege.
5. No silent revocation and no widening: permission bootstrap is action-level. A custom
   role holding `projects.create` with an explicit `projects:CREATE` row above NONE gets
   `project-lifecycle.create` (key and CREATE privilege) at that row's level; one holding
   `projects.update` with an explicit `projects:WRITE` row above NONE gets
   `project-lifecycle.update` (key and WRITE privilege) at that row's level. The two are
   independent, never wider than the matching projects row, and never grant the other
   action, so a create-only role cannot apply or close and an update-only role cannot
   create a template (additive, `skipDuplicates`, tenant-scoped). System roles that held the old keys are the administrators,
   who also bypass as elevated roles.
6. ITEM-0254 part 2: System Admin held no `work-items` keys and reached the routes only
   through the elevated-role bypass; it now holds `work-items.read` and `work-items.write`.
7. Template create and update responses also return the server-computed `canEdit`, as the
   list and detail reads do.
8. Entitlements are unchanged: `work-management` on the controllers and `projects` in the
   services.
