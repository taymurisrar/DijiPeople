import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, SecurityPrivilege } from '@prisma/client';
import { TENANT_FEATURE_KEYS } from '../../common/constants/tenant-features';
import { AppError } from '../../common/errors/app-error';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { employeeScopeWhere } from '../../common/security/employee-scope';
import { TenantEntitlementService } from '../../common/security/tenant-entitlement.service';
import { AuditService } from '../audit/audit.service';
import { ProjectsService } from '../projects/projects.service';
import {
  CloseProjectDto,
  ReopenProjectDto,
  StartProjectClosureDto,
} from './dto/project-lifecycle.dto';
import {
  buildWbs,
  canMoveClosure,
  closureChoice,
  type WbsItemInput,
} from './project-lifecycle';
import { assertCanManageProject } from './project-lifecycle-scope';
import { TERMINAL_STATUSES } from './work-item-lifecycle';
import { WorkItemsService } from './work-items.service';

/*
 * DP-MASTER WP-06.S4. The work breakdown structure of a project and its review
 * and closure. A project's status stays the one source of truth for "closed";
 * ProjectClosure is the record of how it got there. Every transition is a
 * compare-and-set on the closure state under a row lock on the project, and
 * audited with before and after.
 */
const OPEN_STATUSES = ['OPEN', 'IN_PROGRESS', 'BLOCKED', 'IN_REVIEW'] as const;
const WBS_CAP = 5000;
const OPEN_LIST_CAP = 200;

@Injectable()
export class ProjectLifecycleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly projects: ProjectsService,
    private readonly workItems: WorkItemsService,
    private readonly entitlements: TenantEntitlementService,
  ) {}

  private async assertProjectsEntitled(user: AuthenticatedUser, route: string) {
    await this.entitlements.assertEntitled(
      user.tenantId,
      [TENANT_FEATURE_KEYS.PROJECTS],
      route,
    );
  }

  // -------------------------------------------------------------------------
  // WBS
  // -------------------------------------------------------------------------

  async wbs(user: AuthenticatedUser, projectId: string) {
    await this.assertProjectsEntitled(user, 'GET /projects/:projectId/wbs');
    const project = await this.projects.findByIdForUser(user, projectId);
    const tenantId = user.tenantId;
    const visible = await this.workItems.visibilityFilter(user);
    const base = { tenantId, projectId, archivedAt: null };

    const rows =
      visible === null
        ? []
        : await this.prisma.workItem.findMany({
            where: { ...base, AND: [visible] },
            select: {
              id: true,
              kind: true,
              title: true,
              status: true,
              ownerEmployeeId: true,
              owner: { select: { firstName: true, lastName: true } },
              parentId: true,
              milestoneId: true,
              dueAt: true,
              contributors: { select: { estimateMinutes: true } },
            },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            take: WBS_CAP,
          });
    const totals = await this.prisma.workItem.groupBy({
      by: ['milestoneId'],
      where: { ...base, kind: { not: 'MILESTONE' } },
      _count: { _all: true },
    });

    const items: WbsItemInput[] = rows.map((row) => {
      const estimates = row.contributors
        .map((c) => c.estimateMinutes)
        .filter((v): v is number => typeof v === 'number');
      return {
        id: row.id,
        kind: row.kind,
        title: row.title,
        status: row.status,
        ownerEmployeeId: row.ownerEmployeeId,
        ownerName: row.owner
          ? `${row.owner.firstName} ${row.owner.lastName}`.trim()
          : null,
        parentId: row.parentId,
        milestoneId: row.milestoneId,
        dueAt: row.dueAt,
        estimateMinutes: estimates.length
          ? estimates.reduce((a, b) => a + b, 0)
          : null,
      };
    });

    // Items the caller may not see are only ever counted, per phase.
    const visibleByPhase = new Map<string, number>();
    for (const item of items) {
      if (item.kind === 'MILESTONE') continue;
      const key = item.milestoneId ?? '';
      visibleByPhase.set(key, (visibleByPhase.get(key) ?? 0) + 1);
    }
    const hiddenByPhase = new Map<string, number>();
    for (const group of totals) {
      const key = group.milestoneId ?? '';
      const hidden = group._count._all - (visibleByPhase.get(key) ?? 0);
      if (hidden > 0) hiddenByPhase.set(key, hidden);
    }
    const allMilestones = await this.prisma.workItem.count({
      where: { ...base, kind: 'MILESTONE' },
    });
    const visibleMilestones = items.filter(
      (i) => i.kind === 'MILESTONE',
    ).length;

    const ids = items.map((item) => item.id);
    const dependencies = ids.length
      ? await this.prisma.workItemDependency.findMany({
          where: { tenantId, workItemId: { in: ids } },
          select: { workItemId: true, dependsOnId: true },
        })
      : [];
    const prerequisiteIds = [
      ...new Set(dependencies.map((d) => d.dependsOnId)),
    ];
    const prerequisiteRows =
      prerequisiteIds.length && visible !== null
        ? await this.prisma.workItem.findMany({
            where: { tenantId, id: { in: prerequisiteIds }, AND: [visible] },
            select: { id: true, title: true, status: true },
          })
        : [];
    const prerequisites = new Map(
      prerequisiteRows.map((row) => [
        row.id,
        { title: row.title, status: row.status },
      ]),
    );
    // A prerequisite outside the project can be finished without being visible
    // to the caller; its status is still needed to decide "blocked".
    const unseen = prerequisiteIds.filter((id) => !prerequisites.has(id));
    const unseenRows = unseen.length
      ? await this.prisma.workItem.findMany({
          where: { tenantId, id: { in: unseen } },
          select: { id: true, status: true },
        })
      : [];
    const unseenFinished = new Set(
      unseenRows
        .filter((row) => TERMINAL_STATUSES.includes(row.status as never))
        .map((row) => row.id),
    );
    const effectiveDependencies = dependencies.filter(
      (d) => !unseenFinished.has(d.dependsOnId),
    );

    const phases = buildWbs({
      items,
      dependencies: effectiveDependencies,
      prerequisites,
      hiddenByPhase,
    });
    const hiddenItems =
      [...hiddenByPhase.values()].reduce((a, b) => a + b, 0) +
      Math.max(allMilestones - visibleMilestones, 0);
    return {
      project: { id: project.id, name: project.name, status: project.status },
      phases,
      hiddenItems,
      truncated: rows.length === WBS_CAP,
    };
  }

  // -------------------------------------------------------------------------
  // Closure
  // -------------------------------------------------------------------------

  /** The closure record plus what is still open, for the closing dialog. */
  async closureSummary(user: AuthenticatedUser, projectId: string) {
    await this.assertProjectsEntitled(user, 'GET /projects/:projectId/closure');
    const project = await this.projects.findByIdForUser(user, projectId);
    const tenantId = user.tenantId;
    const [closure, openCount, byStatus, open, warnings] = await Promise.all([
      this.prisma.projectClosure.findFirst({
        where: { projectId, tenantId },
      }),
      this.prisma.workItem.count({
        where: this.openWhere(tenantId, projectId),
      }),
      this.prisma.workItem.groupBy({
        by: ['status'],
        where: this.openWhere(tenantId, projectId),
        _count: { _all: true },
      }),
      this.prisma.workItem.findMany({
        where: this.openWhere(tenantId, projectId),
        select: {
          id: true,
          kind: true,
          title: true,
          status: true,
          owner: { select: { firstName: true, lastName: true } },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: OPEN_LIST_CAP,
      }),
      this.timesheetWarnings(tenantId, projectId),
    ]);
    return {
      project: { id: project.id, name: project.name, status: project.status },
      closure,
      openItems: {
        count: openCount,
        byStatus: Object.fromEntries(
          byStatus.map((g) => [g.status, g._count._all]),
        ),
        items: open.map((item) => ({
          id: item.id,
          kind: item.kind,
          title: item.title,
          status: item.status,
          ownerName: item.owner
            ? `${item.owner.firstName} ${item.owner.lastName}`.trim()
            : null,
        })),
        truncated: openCount > open.length,
      },
      warnings,
    };
  }

  async start(
    user: AuthenticatedUser,
    projectId: string,
    dto: StartProjectClosureDto,
  ) {
    await this.assertProjectsEntitled(
      user,
      'POST /projects/:projectId/closure/start',
    );
    await assertCanManageProject(
      this.prisma,
      user,
      await this.projects.findByIdForUser(user, projectId),
    );
    const tenantId = user.tenantId;
    return this.prisma.$transaction(async (tx) => {
      const status = await this.lockProject(tx, user, projectId);
      const before = await tx.projectClosure.findFirst({
        where: { projectId, tenantId },
      });
      const from = before?.status ?? 'NONE';
      if (!canMoveClosure(from, 'IN_REVIEW') || status === 'CLOSED') {
        throw new AppError('PROJECT_CLOSURE_STATE');
      }
      const open = await tx.workItem.count({
        where: this.openWhere(tenantId, projectId),
      });
      const closure = before
        ? await tx.projectClosure.update({
            where: { projectId },
            data: {
              status: 'IN_REVIEW',
              openItemsAtClose: open,
              ...(dto.reviewNote !== undefined
                ? { reviewNote: dto.reviewNote }
                : {}),
            },
          })
        : await tx.projectClosure.create({
            data: {
              tenantId,
              projectId,
              status: 'IN_REVIEW',
              openItemsAtClose: open,
              reviewNote: dto.reviewNote ?? null,
            },
          });
      await this.audit.log(
        {
          tenantId,
          actorUserId: user.userId,
          action: 'PROJECT_CLOSURE_STARTED',
          entityType: 'Project',
          entityId: projectId,
          beforeSnapshot: { closure: from, projectStatus: status },
          afterSnapshot: { closure: closure.status, openItems: open },
        },
        tx,
      );
      return { closure, openItems: open };
    });
  }

  async close(
    user: AuthenticatedUser,
    projectId: string,
    dto: CloseProjectDto,
  ) {
    await this.assertProjectsEntitled(
      user,
      'POST /projects/:projectId/closure/close',
    );
    await assertCanManageProject(
      this.prisma,
      user,
      await this.projects.findByIdForUser(user, projectId),
    );
    const tenantId = user.tenantId;
    const choice = closureChoice(dto);
    if (choice === 'CONFLICT') {
      throw new AppError('VALIDATION_FAILED', {
        message: 'Choose either to reassign the open work or to cancel it.',
      });
    }
    if (choice.mode === 'REASSIGN') {
      const target = await this.prisma.employee.findFirst({
        where: { id: choice.employeeId, tenantId },
        select: { id: true, employmentStatus: true },
      });
      if (!target || target.employmentStatus === 'TERMINATED') {
        throw new AppError('VALIDATION_FAILED', {
          message: 'The person to reassign the open work to was not found.',
        });
      }
      await this.workItems.assertInWriteScope(user, target.id);
    }

    return this.prisma.$transaction(
      async (tx) => {
        const projectStatus = await this.lockProject(tx, user, projectId);
        const before = await tx.projectClosure.findFirst({
          where: { projectId, tenantId },
        });
        const from = before?.status ?? 'NONE';
        if (!canMoveClosure(from, 'CLOSED') || projectStatus === 'CLOSED') {
          throw new AppError('PROJECT_CLOSURE_STATE');
        }

        const open = await tx.workItem.findMany({
          where: this.openWhere(tenantId, projectId),
          select: {
            id: true,
            status: true,
            ownerEmployeeId: true,
            respondedAt: true,
            contributors: { select: { employeeId: true } },
          },
        });
        if (open.length && choice.mode === 'NONE') {
          throw new AppError('PROJECT_CLOSE_OPEN_ITEMS', {
            details: { openItems: open.length },
          });
        }
        if (open.length) {
          await this.assertReachable(tx, user, open);
        }

        const now = new Date();
        let reassigned = 0;
        let cancelled = 0;
        if (open.length && choice.mode === 'REASSIGN') {
          for (const item of open) {
            if (item.ownerEmployeeId === choice.employeeId) continue;
            await tx.workItem.update({
              where: { id: item.id },
              data: {
                ownerEmployeeId: choice.employeeId,
                respondedAt: item.respondedAt ?? now,
                updatedById: user.userId,
              },
            });
            await tx.workItemOwnerChange.create({
              data: {
                tenantId,
                workItemId: item.id,
                fromEmployeeId: item.ownerEmployeeId,
                toEmployeeId: choice.employeeId,
                reason: 'Project closed',
                changedById: user.userId,
              },
            });
            reassigned += 1;
          }
        }
        if (open.length && choice.mode === 'CANCEL') {
          const result = await tx.workItem.updateMany({
            where: {
              tenantId,
              id: { in: open.map((item) => item.id) },
              status: { in: [...OPEN_STATUSES] },
            },
            data: {
              status: 'CANCELLED',
              completedAt: null,
              updatedById: user.userId,
            },
          });
          cancelled = result.count;
        }

        const data = {
          status: 'CLOSED' as const,
          reviewNote: dto.reviewNote.trim(),
          openItemsAtClose: open.length,
          reassignedItems: reassigned,
          closedById: user.userId,
          closedAt: now,
        };
        // Compare-and-set: only a closure that is still in a closable state is
        // moved, so of two simultaneous closes exactly one writes.
        let moved: number;
        if (before) {
          moved = (
            await tx.projectClosure.updateMany({
              where: {
                projectId,
                tenantId,
                status: { in: ['IN_REVIEW', 'REOPENED'] },
              },
              data,
            })
          ).count;
        } else {
          await tx.projectClosure.create({
            data: { tenantId, projectId, ...data },
          });
          moved = 1;
        }
        if (moved !== 1) throw new AppError('PROJECT_CLOSURE_STATE');

        // The project's own status is what everything else reads.
        await tx.project.updateMany({
          where: { id: projectId, tenantId },
          data: { status: 'CLOSED', updatedById: user.userId },
        });
        const warnings = await this.timesheetWarnings(tenantId, projectId, tx);
        await this.audit.log(
          {
            tenantId,
            actorUserId: user.userId,
            action: 'PROJECT_CLOSED',
            entityType: 'Project',
            entityId: projectId,
            beforeSnapshot: { closure: from, projectStatus },
            afterSnapshot: {
              closure: 'CLOSED',
              projectStatus: 'CLOSED',
              openItemsAtClose: open.length,
              reassignedItems: reassigned,
              cancelledItems: cancelled,
              reassignedTo:
                choice.mode === 'REASSIGN' ? choice.employeeId : null,
              reviewNote: dto.reviewNote.trim(),
            },
          },
          tx,
        );
        const closure = await tx.projectClosure.findFirstOrThrow({
          where: { projectId, tenantId },
        });
        return {
          closure,
          reassignedItems: reassigned,
          cancelledItems: cancelled,
          warnings,
        };
      },
      { timeout: 30_000, maxWait: 15_000 },
    );
  }

  async reopen(
    user: AuthenticatedUser,
    projectId: string,
    dto: ReopenProjectDto,
  ) {
    await this.assertProjectsEntitled(
      user,
      'POST /projects/:projectId/closure/reopen',
    );
    await assertCanManageProject(
      this.prisma,
      user,
      await this.projects.findByIdForUser(user, projectId),
    );
    const tenantId = user.tenantId;
    return this.prisma.$transaction(async (tx) => {
      const projectStatus = await this.lockProject(tx, user, projectId);
      const before = await tx.projectClosure.findFirst({
        where: { projectId, tenantId },
      });
      const from = before?.status ?? 'NONE';
      if (!canMoveClosure(from, 'REOPENED')) {
        throw new AppError('PROJECT_CLOSURE_STATE');
      }
      const moved = await tx.projectClosure.updateMany({
        where: { projectId, tenantId, status: 'CLOSED' },
        data: { status: 'REOPENED' },
      });
      if (moved.count !== 1) throw new AppError('PROJECT_CLOSURE_STATE');
      await tx.project.updateMany({
        where: { id: projectId, tenantId },
        data: { status: 'ACTIVE', updatedById: user.userId },
      });
      await this.audit.log(
        {
          tenantId,
          actorUserId: user.userId,
          action: 'PROJECT_REOPENED',
          entityType: 'Project',
          entityId: projectId,
          beforeSnapshot: { closure: from, projectStatus },
          afterSnapshot: {
            closure: 'REOPENED',
            projectStatus: 'ACTIVE',
            reason: dto.reason ?? null,
          },
        },
        tx,
      );
      return tx.projectClosure.findFirstOrThrow({
        where: { projectId, tenantId },
      });
    });
  }

  // -------------------------------------------------------------------------

  private openWhere(
    tenantId: string,
    projectId: string,
  ): Prisma.WorkItemWhereInput {
    return {
      tenantId,
      projectId,
      archivedAt: null,
      status: { in: [...OPEN_STATUSES] },
    };
  }

  /**
   * Row-locks the project inside the tenant and returns its status. The caller's
   * right to run this project's lifecycle is re-checked against the LOCKED row
   * (ADR-0034): the project manager may have changed since the early check, and a
   * scoped holder must not close a project that was reassigned away from them.
   */
  private async lockProject(
    tx: Prisma.TransactionClient,
    user: AuthenticatedUser,
    projectId: string,
  ) {
    const rows = await tx.$queryRaw<
      { status: string; projectManagerEmployeeId: string | null }[]
    >`
      SELECT "status"::text AS "status", "projectManagerEmployeeId"
      FROM "Project"
      WHERE "id" = ${projectId} AND "tenantId" = ${user.tenantId}
      FOR UPDATE`;
    const row = rows[0];
    if (!row) throw new NotFoundException('Project not found.');
    await assertCanManageProject(tx, user, row);
    return row.status;
  }

  /**
   * Closing changes work owned by other people, so every open item must belong
   * to someone the caller may write for (or to nobody). One the caller cannot
   * reach stops the close rather than being changed behind their back.
   */
  private async assertReachable(
    tx: Prisma.TransactionClient,
    user: AuthenticatedUser,
    open: ReadonlyArray<{
      ownerEmployeeId: string | null;
      contributors: ReadonlyArray<{ employeeId: string }>;
    }>,
  ) {
    const scope = employeeScopeWhere(user, SecurityPrivilege.WRITE);
    if (scope === null) {
      throw new NotFoundException('Project not found.');
    }
    if (Object.keys(scope).length === 0) return;
    const people = new Set<string>();
    for (const item of open) {
      if (item.ownerEmployeeId) people.add(item.ownerEmployeeId);
      for (const c of item.contributors) people.add(c.employeeId);
    }
    if (!people.size) return;
    const reachable = await tx.employee.findMany({
      where: {
        AND: [{ tenantId: user.tenantId, id: { in: [...people] } }, scope],
      },
      select: { id: true },
    });
    const ok = new Set(reachable.map((row) => row.id));
    const unreachable = open.filter(
      (item) =>
        (item.ownerEmployeeId && !ok.has(item.ownerEmployeeId)) ||
        item.contributors.some((c) => !ok.has(c.employeeId)),
    );
    if (unreachable.length) {
      throw new AppError('PROJECT_CLOSE_OPEN_ITEMS', {
        message: `${unreachable.length} open work item(s) belong to people you cannot change work for.`,
        details: { unreachableItems: unreachable.length },
      });
    }
  }

  /** Timesheet time not yet approved against this project: reported, not blocking. */
  private async timesheetWarnings(
    tenantId: string,
    projectId: string,
    db: Prisma.TransactionClient | PrismaService = this.prisma,
  ) {
    // taskId is a plain id on the entry, not a relation, so the project's items
    // are looked up first.
    const items = await db.workItem.findMany({
      where: { tenantId, projectId },
      select: { id: true },
      take: WBS_CAP,
    });
    const openEntries = await db.timesheetEntry.count({
      where: {
        tenantId,
        approvalStatus: { in: ['DRAFT', 'PENDING'] },
        OR: [{ projectId }, { taskId: { in: items.map((item) => item.id) } }],
      },
    });
    return { openTimesheetEntries: openEntries };
  }
}
