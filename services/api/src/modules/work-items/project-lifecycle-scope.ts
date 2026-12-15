import { Prisma, SecurityAccessLevel, SecurityPrivilege } from '@prisma/client';
import { ENTITY_KEYS } from '../../common/constants/rbac-matrix';
import { AppError } from '../../common/errors/app-error';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { resolveEffectiveAccessLevel } from '../../common/security/rbac-query-scope';

/*
 * ITEM-0254 (ADR-0034). project-lifecycle has two action-level privileges behind
 * project templates, apply-template and closure: CREATE (create a template) and
 * WRITE (edit a template, apply one, start/close/reopen closure). Each is checked
 * at two levels:
 *
 *   - the guard admits any holder of the privilege at any access level;
 *   - this file decides what that holder may actually touch. A holder whose level is
 *     TENANT (the administrators, or a custom role given it tenant-wide) acts on
 *     every project and every template. Any lower level is project-scoped: the
 *     caller may act only on projects they manage, and edit only templates they
 *     created.
 *
 * "Manages" is Project.projectManagerEmployeeId, the project's manager field. The
 * account, delivery and approval managers deliberately do not qualify: they are
 * commercial or approving roles, not the person who runs the plan and closes it.
 */
/**
 * Tenant-wide is decided by the privilege that matches the action: CREATE for
 * creating a template, WRITE (the default) for everything else. Holding one at
 * TENANT never makes the other tenant-wide.
 */
export function holdsTenantWideLifecycle(
  user: AuthenticatedUser,
  privilege:
    | typeof SecurityPrivilege.CREATE
    | typeof SecurityPrivilege.WRITE = SecurityPrivilege.WRITE,
): boolean {
  return (
    resolveEffectiveAccessLevel(
      user,
      ENTITY_KEYS.PROJECT_LIFECYCLE,
      privilege,
    ) === SecurityAccessLevel.TENANT
  );
}

function outOfScope(): never {
  throw new AppError('PROJECT_LIFECYCLE_OUT_OF_SCOPE');
}

/**
 * Refuses unless the caller may run the lifecycle of this project. The project must
 * already have been resolved through the projects module's own read scope (a project
 * the caller cannot see answers 404 there), so this only narrows further.
 */
export async function assertCanManageProject(
  prisma: PrismaService | Prisma.TransactionClient,
  user: AuthenticatedUser,
  project: { projectManagerEmployeeId?: string | null },
): Promise<void> {
  if (holdsTenantWideLifecycle(user)) return;
  if (!project.projectManagerEmployeeId) outOfScope();
  const me = await prisma.employee.findFirst({
    where: {
      tenantId: user.tenantId,
      userId: user.userId,
      isDeleted: false,
      deletedAt: null,
    },
    select: { id: true },
  });
  if (!me || me.id !== project.projectManagerEmployeeId) outOfScope();
}

/**
 * A template is shared by every project that can apply it, so changing one is wider
 * than changing a project. A project-scoped holder may edit only a template they
 * created; seeded and other people's templates need the tenant-wide privilege.
 * Applying never mutates anything shared: apply copies the template into work items
 * on the project, so an edit reaches future applications only.
 */
export function canEditTemplate(
  user: AuthenticatedUser,
  template: { createdById: string | null },
): boolean {
  if (holdsTenantWideLifecycle(user)) return true;
  return !!template.createdById && template.createdById === user.userId;
}

export function assertCanEditTemplate(
  user: AuthenticatedUser,
  template: { createdById: string | null },
): void {
  if (!canEditTemplate(user, template)) outOfScope();
}
