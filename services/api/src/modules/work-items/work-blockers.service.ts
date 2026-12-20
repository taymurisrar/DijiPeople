import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  Prisma,
  SecurityPrivilege,
  WorkBlockerCause,
  WorkBlockerCategory,
  WorkBlockerStatus,
} from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { employeeScopeWhere } from '../../common/security/employee-scope';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type {
  BlockerTrendsDto,
  ListBlockersDto,
  RaiseBlockerDto,
  RouteBlockerDto,
  RouteTeamsQueryDto,
  UpdateBlockerDto,
} from './dto/work-blocker.dto';
import {
  buildTrends,
  MAX_TREND_DAYS,
  REPEAT_WINDOW_DAYS,
} from './work-blocker-trends';
import { WorkDecisionsService } from './work-decisions.service';
import { WorkItemsService } from './work-items.service';

const TREND_ROW_LIMIT = 20_000;

/*
 * DP-MASTER WP-38.S1. Blockers: why work cannot move, who must act and by when.
 *
 * A blocker belongs to the work item, so who may see or change it is whoever may
 * see or change the item, plus the person it is assigned to (who needs to see it to
 * clear it). The cause of a delay is recorded by people and starts UNDETERMINED;
 * the system never infers one, and a reviewer reclassifies it on the record.
 * Blocked time is reported beside effort and is never subtracted from it.
 */
const AUDIT = {
  RAISED: 'WORK_BLOCKER_RAISED',
  UPDATED: 'WORK_BLOCKER_UPDATED',
  CAUSE: 'WORK_BLOCKER_CAUSE_SET',
  ESCALATED: 'WORK_BLOCKER_ESCALATED',
  RESOLVED: 'WORK_BLOCKER_RESOLVED',
  CANCELLED: 'WORK_BLOCKER_CANCELLED',
  ROUTED: 'WORK_BLOCKER_ROUTED',
} as const;

export const MAX_ESCALATION_LEVEL = 3;

const SELECT = {
  id: true,
  workItemId: true,
  category: true,
  cause: true,
  causeSetById: true,
  reason: true,
  status: true,
  ownerEmployeeId: true,
  dueAt: true,
  raisedById: true,
  raisedAt: true,
  escalationLevel: true,
  escalatedAt: true,
  routedTeamId: true,
  routedQueueId: true,
  routeVersion: true,
  resolvedAt: true,
  resolvedById: true,
  resolution: true,
  owner: { select: { firstName: true, lastName: true } },
  workItem: { select: { title: true, status: true, projectId: true } },
} satisfies Prisma.WorkItemBlockerSelect;

type Row = Prisma.WorkItemBlockerGetPayload<{ select: typeof SELECT }>;

function present(row: Row, now = new Date()) {
  const { owner, workItem, ...rest } = row;
  const end = row.resolvedAt ?? now;
  return {
    ...rest,
    ownerName: owner ? `${owner.firstName} ${owner.lastName}`.trim() : null,
    workItemTitle: workItem.title,
    workItemStatus: workItem.status,
    projectId: workItem.projectId,
    // How long it has been (or was) in the way. Reported, never subtracted from effort.
    openMinutes: Math.max(
      0,
      Math.round((end.getTime() - row.raisedAt.getTime()) / 60_000),
    ),
    overdue:
      row.status === WorkBlockerStatus.OPEN &&
      row.dueAt !== null &&
      row.dueAt < now,
  };
}

function problem(code: string, message: string): never {
  throw new BadRequestException({ code, message });
}

@Injectable()
export class WorkBlockersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly items: WorkItemsService,
    private readonly decisions: WorkDecisionsService,
  ) {}

  private async visibleBlocker(user: AuthenticatedUser, id: string) {
    const row = await this.prisma.workItemBlocker.findFirst({
      where: { id, tenantId: user.tenantId },
      select: SELECT,
    });
    if (!row) throw new NotFoundException('Blocker was not found.');
    // Reading it needs reading the work item, or being the person it waits on.
    try {
      await this.items.findOne(user, row.workItemId);
    } catch {
      const mine = await this.ownsBlocker(user, row);
      if (!mine) throw new NotFoundException('Blocker was not found.');
    }
    return row;
  }

  /** WP-38.S3: a member of the team the blocker is routed to (the caller's own access context). */
  private isRoutedMember(user: AuthenticatedUser, row: Row) {
    return (
      !!row.routedTeamId &&
      (user.accessContext?.teamIds ?? []).includes(row.routedTeamId)
    );
  }

  /** Reading: a blocker routed to a team is the team's to see, as one that names a person is theirs. */
  private async ownsBlocker(user: AuthenticatedUser, row: Row) {
    if (this.isRoutedMember(user, row)) return true;
    return this.isBlockerOwner(user, row);
  }

  /** The person the blocker waits on - NOT merely a member of the routed team. */
  private async isBlockerOwner(user: AuthenticatedUser, row: Row) {
    if (!row.ownerEmployeeId) return false;
    const employee = await this.prisma.employee.findFirst({
      where: {
        id: row.ownerEmployeeId,
        tenantId: user.tenantId,
        userId: user.userId,
      },
      select: { id: true },
    });
    return !!employee;
  }

  /**
   * MANAGE a blocker: reroute it, change its owner, resolve or cancel it. Only the
   * person it waits on, someone with write authority over the item (in-reach managers,
   * HR, administrators). A routed-team member is deliberately NOT enough (WP-38.S3 owner
   * decision B): a team that receives a blocker may work it, not reassign or close it.
   */
  private async canManage(user: AuthenticatedUser, row: Row) {
    try {
      await this.items.assertWrite(user, row.workItemId);
      return true;
    } catch {
      return this.isBlockerOwner(user, row);
    }
  }

  /**
   * 404 for someone who cannot manage and is not on the routed team (nothing to say);
   * 403 for a routed-team member, who can see it and must be told why they cannot.
   */
  private async assertManage(user: AuthenticatedUser, row: Row) {
    if (await this.canManage(user, row)) return;
    if (this.isRoutedMember(user, row)) {
      throw new ForbiddenException({
        code: 'WORK_BLOCKER_MANAGE_RESTRICTED',
        message:
          'Routing, ownership and resolution are for the blocker owner, a manager in reach, HR or an administrator.',
      });
    }
    throw new NotFoundException('Blocker was not found.');
  }

  /** WORK a blocker: status updates (escalate, restate), which a routed-team member may do. */
  private async canWork(user: AuthenticatedUser, row: Row) {
    return (await this.canManage(user, row)) || this.isRoutedMember(user, row);
  }

  async raise(
    user: AuthenticatedUser,
    workItemId: string,
    dto: RaiseBlockerDto,
  ) {
    await this.items.assertWrite(user, workItemId);
    if (dto.ownerEmployeeId)
      await this.assertEmployee(user.tenantId, dto.ownerEmployeeId);
    const raiser = await this.prisma.employee.findFirst({
      where: { tenantId: user.tenantId, userId: user.userId },
      select: { id: true },
    });
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "WorkItem"
        WHERE "id" = ${workItemId} AND "tenantId" = ${user.tenantId}
        FOR UPDATE`;
      if (!locked.length) throw new NotFoundException('Work item not found.');
      const item = await tx.workItem.findFirstOrThrow({
        where: { id: workItemId, tenantId: user.tenantId },
        select: { status: true, archivedAt: true },
      });
      if (
        item.archivedAt ||
        item.status === 'DONE' ||
        item.status === 'CANCELLED'
      ) {
        throw new ConflictException({
          code: 'WORK_BLOCKER_ITEM_FINISHED',
          message: 'A finished or archived work item cannot be blocked.',
        });
      }
      const created = await tx.workItemBlocker.create({
        data: {
          tenantId: user.tenantId,
          workItemId,
          category: dto.category as WorkBlockerCategory,
          reason: dto.reason.trim(),
          ownerEmployeeId: dto.ownerEmployeeId ?? null,
          dueAt: dto.dueAt ? new Date(dto.dueAt) : null,
          raisedById: raiser?.id ?? null,
          // Never inferred. A reporter may offer their own view, on the record.
          ...(dto.cause
            ? {
                cause: dto.cause as WorkBlockerCause,
                causeSetById: user.userId,
              }
            : {}),
        },
        select: SELECT,
      });
      // The Kanban column follows the truth: an item being worked is now blocked.
      if (item.status === 'IN_PROGRESS') {
        await tx.workItem.update({
          where: { id: workItemId },
          data: { status: 'BLOCKED', updatedById: user.userId },
        });
      }
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.RAISED,
          entityType: 'WorkItemBlocker',
          entityId: created.id,
          afterSnapshot: {
            ...present(created),
            workItemStatusBefore: item.status,
          },
        },
        tx,
      );
      return present(created);
    });
  }

  async forItem(user: AuthenticatedUser, workItemId: string) {
    await this.items.findOne(user, workItemId); // 404 unless visible
    const rows = await this.prisma.workItemBlocker.findMany({
      where: { tenantId: user.tenantId, workItemId },
      select: SELECT,
      orderBy: { raisedAt: 'desc' },
      take: 200,
    });
    return this.named(user, rows);
  }

  /**
   * Blockers on work I can see, or ones that wait on me. Tenant-wide reach (an empty
   * filter) restricts nothing: an empty relation filter inside an OR matched no row at
   * all, so a tenant-wide reader was shown no blockers. The list and the trends share
   * this one clause, which is what makes their figures reconcile.
   */
  private async accessWhere(
    user: AuthenticatedUser,
  ): Promise<Prisma.WorkItemBlockerWhereInput> {
    const visible = await this.items.visibilityFilter(user);
    if (visible !== null && Object.keys(visible).length === 0) return {};
    const teamIds = user.accessContext?.teamIds ?? [];
    return {
      OR: [
        ...(visible === null ? [] : [{ workItem: visible }]),
        { owner: { userId: user.userId } },
        ...(teamIds.length ? [{ routedTeamId: { in: teamIds } }] : []),
      ],
    };
  }

  async list(user: AuthenticatedUser, query: ListBlockersDto) {
    const access = await this.accessWhere(user);
    const own = query.mine
      ? await this.prisma.employee.findFirst({
          where: { tenantId: user.tenantId, userId: user.userId },
          select: { id: true },
        })
      : null;
    if (query.mine && !own) return { items: [], total: 0 };
    const where: Prisma.WorkItemBlockerWhereInput = {
      tenantId: user.tenantId,
      ...access,
      ...(query.raisedFrom || query.raisedTo
        ? {
            raisedAt: {
              ...(query.raisedFrom ? { gte: new Date(query.raisedFrom) } : {}),
              ...(query.raisedTo ? { lt: new Date(query.raisedTo) } : {}),
            },
          }
        : {}),
      ...(query.resolvedFrom || query.resolvedTo
        ? {
            resolvedAt: {
              ...(query.resolvedFrom
                ? { gte: new Date(query.resolvedFrom) }
                : {}),
              ...(query.resolvedTo ? { lt: new Date(query.resolvedTo) } : {}),
            },
          }
        : {}),
      ...(query.ids?.length ? { id: { in: query.ids } } : {}),
      ...(query.status ? { status: query.status as WorkBlockerStatus } : {}),
      ...(query.mine ? { ownerEmployeeId: own?.id } : {}),
      ...(query.overdue
        ? { status: WorkBlockerStatus.OPEN, dueAt: { lt: new Date() } }
        : {}),
      ...(query.workItemId ? { workItemId: query.workItemId } : {}),
      ...(query.projectId || query.workOwnerEmployeeId
        ? {
            workItem: {
              ...(query.projectId ? { projectId: query.projectId } : {}),
              ...(query.workOwnerEmployeeId
                ? { ownerEmployeeId: query.workOwnerEmployeeId }
                : {}),
            },
          }
        : {}),
      ...(query.ownerEmployeeId
        ? { ownerEmployeeId: query.ownerEmployeeId }
        : {}),
      ...(query.cause ? { cause: query.cause as WorkBlockerCause } : {}),
      ...(query.routedTeamId ? { routedTeamId: query.routedTeamId } : {}),
      ...(query.routedQueueId ? { routedQueueId: query.routedQueueId } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.workItemBlocker.findMany({
        where,
        select: SELECT,
        orderBy: [{ raisedAt: 'desc' }, { id: 'asc' }],
        take: query.take ?? 50,
        skip: query.skip ?? 0,
      }),
      this.prisma.workItemBlocker.count({ where }),
    ]);
    return { items: await this.named(user, rows), total };
  }

  /**
   * BUG-4786. What the caller may DO with each blocker, derived here from the same
   * rules the write endpoints enforce (canManage / isRoutedMember), so the screen
   * offers an action exactly when the server would accept it. The flags are a courtesy
   * to the UI; every action is checked again when it is taken.
   */
  private async actionFlags(user: AuthenticatedUser, rows: Row[]) {
    const own = await this.prisma.employee.findFirst({
      where: { tenantId: user.tenantId, userId: user.userId },
      select: { id: true },
    });
    const writable = new Map<string, boolean>();
    await Promise.all(
      [...new Set(rows.map((r) => r.workItemId))].map(async (id) => {
        try {
          await this.items.assertWrite(user, id);
          writable.set(id, true);
        } catch {
          writable.set(id, false);
        }
      }),
    );
    return (row: Row) => {
      const canManage =
        writable.get(row.workItemId) === true ||
        (!!own && row.ownerEmployeeId === own.id);
      const open = row.status === WorkBlockerStatus.OPEN;
      return {
        canManage,
        canRoute: canManage && open,
        canWork: (canManage || this.isRoutedMember(user, row)) && open,
      };
    };
  }

  /**
   * BUG-4786. The teams the caller may route THIS blocker to: active teams in the
   * caller's own reach only, never the tenant's team list. Reach is the work item's
   * team, the caller's own teams, and the teams of the people the caller may read; a
   * tenant-wide reader reaches every active team, as they reach every person. Id and
   * name only. A caller who cannot manage the blocker gets 404 or 403 exactly as the
   * route action itself would answer.
   */
  async routeTeams(user: AuthenticatedUser, query: RouteTeamsQueryDto) {
    const blocker = await this.visibleBlocker(user, query.blockerId);
    await this.assertManage(user, blocker);
    const scope = employeeScopeWhere(user, SecurityPrivilege.READ);
    const item = await this.prisma.workItem.findFirst({
      where: { id: blocker.workItemId, tenantId: user.tenantId },
      select: { teamId: true },
    });
    const reachable = new Set<string>(user.accessContext?.teamIds ?? []);
    if (item?.teamId) reachable.add(item.teamId);
    let everyTeam = false;
    if (scope !== null) {
      if (Object.keys(scope).length === 0) {
        everyTeam = true;
      } else {
        const groups = await this.prisma.employee.groupBy({
          by: ['teamId'],
          where: {
            AND: [
              {
                tenantId: user.tenantId,
                isDeleted: false,
                teamId: { not: null },
              },
              scope,
            ],
          },
        });
        for (const g of groups) if (g.teamId) reachable.add(g.teamId);
      }
    }
    const q = query.q?.trim();
    const teams = await this.prisma.team.findMany({
      where: {
        tenantId: user.tenantId,
        isActive: true,
        ...(everyTeam ? {} : { id: { in: [...reachable] } }),
        ...(q ? { name: { contains: q, mode: 'insensitive' as const } } : {}),
      },
      select: { id: true, name: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: query.take ?? 50,
    });
    return { items: teams };
  }

  /** Rows as presented, with the names of the team and queue each is routed to. */
  private async named(user: AuthenticatedUser, rows: Row[]) {
    const tenantId = user.tenantId;
    const flagsOf = await this.actionFlags(user, rows);
    const teamIds = [
      ...new Set(
        rows.map((r) => r.routedTeamId).filter((x): x is string => !!x),
      ),
    ];
    const queueIds = [
      ...new Set(
        rows.map((r) => r.routedQueueId).filter((x): x is string => !!x),
      ),
    ];
    const teams: Array<{ id: string; name: string }> = teamIds.length
      ? await this.prisma.team.findMany({
          where: { tenantId, id: { in: teamIds } },
          select: { id: true, name: true },
        })
      : [];
    const queues: Array<{ id: string; name: string }> = queueIds.length
      ? await this.prisma.workQueue.findMany({
          where: { tenantId, id: { in: queueIds } },
          select: { id: true, name: true },
        })
      : [];
    const teamName = new Map(teams.map((t) => [t.id, t.name]));
    const queueName = new Map(queues.map((q) => [q.id, q.name]));
    return rows.map((row) => ({
      ...present(row),
      ...flagsOf(row),
      routedTeamName: row.routedTeamId
        ? (teamName.get(row.routedTeamId) ?? null)
        : null,
      routedQueueName: row.routedQueueId
        ? (queueName.get(row.routedQueueId) ?? null)
        : null,
    }));
  }

  /**
   * WP-38.S3: hand an open blocker to the team, queue or person who can clear it, with
   * a due date, on the record. Whoever may act on the blocker may reroute it, so an
   * owner who cannot clear it can pass it on and say why; the history keeps every hand
   * it passed through. A field left out is unchanged, null clears it. The cause is not
   * touched: routing is about who clears a blocker, never about who is to blame.
   */
  async route(user: AuthenticatedUser, id: string, dto: RouteBlockerDto) {
    const before = await this.visibleBlocker(user, id);
    await this.assertManage(user, before);
    if (before.status !== WorkBlockerStatus.OPEN) {
      throw new ConflictException({
        code: 'WORK_BLOCKER_NOT_OPEN',
        message: 'Only an open blocker can be routed.',
      });
    }
    const next = {
      teamId: dto.teamId === undefined ? before.routedTeamId : dto.teamId,
      queueId: dto.queueId === undefined ? before.routedQueueId : dto.queueId,
      ownerEmployeeId:
        dto.ownerEmployeeId === undefined
          ? before.ownerEmployeeId
          : dto.ownerEmployeeId,
      dueAt:
        dto.dueAt === undefined
          ? before.dueAt
          : dto.dueAt === null
            ? null
            : new Date(dto.dueAt),
    };
    if (
      next.teamId === before.routedTeamId &&
      next.queueId === before.routedQueueId &&
      next.ownerEmployeeId === before.ownerEmployeeId &&
      (next.dueAt?.getTime() ?? null) === (before.dueAt?.getTime() ?? null)
    ) {
      throw new ConflictException({
        code: 'WORK_BLOCKER_ROUTE_UNCHANGED',
        message: 'That is where the blocker already is.',
      });
    }
    if (next.teamId) {
      const team = await this.prisma.team.findFirst({
        where: { id: next.teamId, tenantId: user.tenantId, isActive: true },
        select: { id: true },
      });
      if (!team) problem('WORK_BLOCKER_ROUTE_TEAM_INVALID', 'Team not found.');
    }
    if (next.queueId) {
      const queue = await this.prisma.workQueue.findFirst({
        where: { id: next.queueId, tenantId: user.tenantId, isActive: true },
        select: { id: true, teamId: true },
      });
      if (!queue)
        problem('WORK_BLOCKER_ROUTE_QUEUE_INVALID', 'Queue not found.');
      if (queue.teamId && next.teamId && queue.teamId !== next.teamId) {
        problem(
          'WORK_BLOCKER_ROUTE_MISMATCH',
          'That queue belongs to another team.',
        );
      }
    }
    if (next.ownerEmployeeId) {
      const owner = await this.prisma.employee.findFirst({
        where: {
          id: next.ownerEmployeeId,
          tenantId: user.tenantId,
          isDeleted: false,
        },
        select: { id: true, teamId: true },
      });
      if (!owner)
        problem('WORK_BLOCKER_EMPLOYEE_INVALID', 'Employee not found.');
      if (next.teamId && owner.teamId && owner.teamId !== next.teamId) {
        problem(
          'WORK_BLOCKER_ROUTE_MISMATCH',
          'That person is not on the team the blocker is routed to.',
        );
      }
    }
    return this.prisma.$transaction(async (tx) => {
      // Compare-and-set on the route version: two reroutes at once land once.
      const moved = await tx.workItemBlocker.updateMany({
        where: {
          id,
          tenantId: user.tenantId,
          status: WorkBlockerStatus.OPEN,
          routeVersion: before.routeVersion,
        },
        data: {
          routedTeamId: next.teamId,
          routedQueueId: next.queueId,
          ownerEmployeeId: next.ownerEmployeeId,
          dueAt: next.dueAt,
          routeVersion: { increment: 1 },
        },
      });
      if (moved.count !== 1) {
        throw new ConflictException({
          code: 'WORK_BLOCKER_CHANGED',
          message:
            'The blocker changed while you were routing it. Reload and try again.',
        });
      }
      await tx.workBlockerReroute.create({
        data: {
          tenantId: user.tenantId,
          blockerId: id,
          fromTeamId: before.routedTeamId,
          fromQueueId: before.routedQueueId,
          fromOwnerEmployeeId: before.ownerEmployeeId,
          fromDueAt: before.dueAt,
          toTeamId: next.teamId,
          toQueueId: next.queueId,
          toOwnerEmployeeId: next.ownerEmployeeId,
          toDueAt: next.dueAt,
          reason: dto.reason.trim(),
          routedByUserId: user.userId,
        },
      });
      const after = await tx.workItemBlocker.findFirstOrThrow({
        where: { id, tenantId: user.tenantId },
        select: SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.ROUTED,
          entityType: 'WorkItemBlocker',
          entityId: id,
          beforeSnapshot: {
            routedTeamId: before.routedTeamId,
            routedQueueId: before.routedQueueId,
            ownerEmployeeId: before.ownerEmployeeId,
            dueAt: before.dueAt,
          },
          afterSnapshot: {
            routedTeamId: after.routedTeamId,
            routedQueueId: after.routedQueueId,
            ownerEmployeeId: after.ownerEmployeeId,
            dueAt: after.dueAt,
            reason: dto.reason.trim(),
          },
        },
        tx,
      );
      return present(after);
    });
  }

  /** Every hand a blocker has passed through, oldest first. */
  async routing(user: AuthenticatedUser, id: string) {
    await this.visibleBlocker(user, id);
    const rows = await this.prisma.workBlockerReroute.findMany({
      where: { tenantId: user.tenantId, blockerId: id },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 200,
    });
    const teamIds = new Set<string>();
    const queueIds = new Set<string>();
    const employeeIds = new Set<string>();
    const userIds = new Set<string>();
    for (const r of rows) {
      for (const t of [r.fromTeamId, r.toTeamId]) if (t) teamIds.add(t);
      for (const q of [r.fromQueueId, r.toQueueId]) if (q) queueIds.add(q);
      for (const e of [r.fromOwnerEmployeeId, r.toOwnerEmployeeId])
        if (e) employeeIds.add(e);
      userIds.add(r.routedByUserId);
    }
    const [teams, queues, people, byUser] = await Promise.all([
      this.prisma.team.findMany({
        where: { tenantId: user.tenantId, id: { in: [...teamIds] } },
        select: { id: true, name: true },
      }),
      this.prisma.workQueue.findMany({
        where: { tenantId: user.tenantId, id: { in: [...queueIds] } },
        select: { id: true, name: true },
      }),
      this.prisma.employee.findMany({
        where: { tenantId: user.tenantId, id: { in: [...employeeIds] } },
        select: { id: true, firstName: true, lastName: true },
      }),
      this.prisma.employee.findMany({
        where: { tenantId: user.tenantId, userId: { in: [...userIds] } },
        select: { userId: true, firstName: true, lastName: true },
      }),
    ]);
    const teamName = new Map(teams.map((t) => [t.id, t.name]));
    const queueName = new Map(queues.map((q) => [q.id, q.name]));
    const personName = new Map(
      people.map((p) => [p.id, `${p.firstName} ${p.lastName}`.trim()]),
    );
    const routerName = new Map(
      byUser.map((p) => [p.userId, `${p.firstName} ${p.lastName}`.trim()]),
    );
    const nm = (map: Map<string, string>, key: string | null) =>
      key ? (map.get(key) ?? null) : null;
    return {
      blockerId: id,
      items: rows.map((r) => ({
        id: r.id,
        at: r.createdAt.toISOString(),
        reason: r.reason,
        routedByName: routerName.get(r.routedByUserId) ?? null,
        from: {
          teamId: r.fromTeamId,
          teamName: nm(teamName, r.fromTeamId),
          queueId: r.fromQueueId,
          queueName: nm(queueName, r.fromQueueId),
          ownerEmployeeId: r.fromOwnerEmployeeId,
          ownerName: nm(personName, r.fromOwnerEmployeeId),
          dueAt: r.fromDueAt?.toISOString() ?? null,
        },
        to: {
          teamId: r.toTeamId,
          teamName: nm(teamName, r.toTeamId),
          queueId: r.toQueueId,
          queueName: nm(queueName, r.toQueueId),
          ownerEmployeeId: r.toOwnerEmployeeId,
          ownerName: nm(personName, r.toOwnerEmployeeId),
          dueAt: r.toDueAt?.toISOString() ?? null,
        },
      })),
    };
  }

  async update(user: AuthenticatedUser, id: string, dto: UpdateBlockerDto) {
    const before = await this.visibleBlocker(user, id);
    if (!(await this.canWork(user, before)))
      throw new NotFoundException('Blocker was not found.');
    if (
      dto.ownerEmployeeId !== undefined &&
      !(await this.canManage(user, before))
    ) {
      throw new ForbiddenException({
        code: 'WORK_BLOCKER_OWNER_RESTRICTED',
        message:
          'Only the blocker owner, a manager in reach, HR or an administrator can change its owner.',
      });
    }
    if (before.status !== WorkBlockerStatus.OPEN) {
      throw new ConflictException({
        code: 'WORK_BLOCKER_NOT_OPEN',
        message: 'Only an open blocker can be changed.',
      });
    }
    if (dto.ownerEmployeeId)
      await this.assertEmployee(user.tenantId, dto.ownerEmployeeId);
    return this.prisma.$transaction(async (tx) => {
      const after = await tx.workItemBlocker.update({
        where: { id },
        data: {
          ...(dto.ownerEmployeeId !== undefined
            ? { ownerEmployeeId: dto.ownerEmployeeId }
            : {}),
          ...(dto.dueAt !== undefined ? { dueAt: new Date(dto.dueAt) } : {}),
          ...(dto.category !== undefined
            ? { category: dto.category as WorkBlockerCategory }
            : {}),
          ...(dto.reason !== undefined ? { reason: dto.reason.trim() } : {}),
        },
        select: SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.UPDATED,
          entityType: 'WorkItemBlocker',
          entityId: id,
          beforeSnapshot: present(before),
          afterSnapshot: present(after),
        },
        tx,
      );
      return present(after);
    });
  }

  /** Record WHO the delay is attributable to, on the record. Never automatic. */
  async setCause(
    user: AuthenticatedUser,
    id: string,
    cause: string,
    note?: string,
  ) {
    const before = await this.visibleBlocker(user, id);
    // Only someone with authority over the work may judge a cause; the person the
    // blocker waits on cannot clear their own name by reclassifying it.
    try {
      await this.items.assertWrite(user, before.workItemId);
    } catch {
      throw new ForbiddenException({
        code: 'WORK_BLOCKER_CAUSE_FORBIDDEN',
        message:
          'Only someone with authority over this work can set the cause.',
      });
    }
    if (before.ownerEmployeeId && (await this.isBlockerOwner(user, before))) {
      throw new ForbiddenException({
        code: 'WORK_BLOCKER_CAUSE_SELF',
        message: 'The person a blocker waits on cannot set its cause.',
      });
    }
    // Nor can someone whose own work is being delayed: a cause is a judgement by
    // a reviewer, not by a party to it. (They may state their view when raising.)
    const party = await this.prisma.workItem.findFirst({
      where: {
        id: before.workItemId,
        tenantId: user.tenantId,
        OR: [
          { owner: { userId: user.userId } },
          { contributors: { some: { employee: { userId: user.userId } } } },
        ],
      },
      select: { id: true },
    });
    if (party) {
      throw new ForbiddenException({
        code: 'WORK_BLOCKER_CAUSE_PARTY',
        message:
          'A cause is set by a reviewer, not by someone doing the delayed work.',
      });
    }
    return this.prisma.$transaction(async (tx) => {
      const after = await tx.workItemBlocker.update({
        where: { id },
        data: { cause: cause as WorkBlockerCause, causeSetById: user.userId },
        select: SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.CAUSE,
          entityType: 'WorkItemBlocker',
          entityId: id,
          beforeSnapshot: {
            cause: before.cause,
            causeSetById: before.causeSetById,
          },
          afterSnapshot: { cause: after.cause, note: note ?? null },
        },
        tx,
      );
      return present(after);
    });
  }

  async escalate(user: AuthenticatedUser, id: string, note?: string) {
    const before = await this.visibleBlocker(user, id);
    if (!(await this.canWork(user, before)))
      throw new NotFoundException('Blocker was not found.');
    if (before.status !== WorkBlockerStatus.OPEN) {
      throw new ConflictException({
        code: 'WORK_BLOCKER_NOT_OPEN',
        message: 'Only an open blocker can be escalated.',
      });
    }
    if (before.escalationLevel >= MAX_ESCALATION_LEVEL) {
      throw new ConflictException({
        code: 'WORK_BLOCKER_MAX_ESCALATION',
        message: `A blocker can be escalated at most ${MAX_ESCALATION_LEVEL} times.`,
      });
    }
    return this.prisma.$transaction(async (tx) => {
      // Compare-and-set on the level, so two people escalating at once raise it once.
      const moved = await tx.workItemBlocker.updateMany({
        where: {
          id,
          tenantId: user.tenantId,
          status: WorkBlockerStatus.OPEN,
          escalationLevel: before.escalationLevel,
        },
        data: { escalationLevel: { increment: 1 }, escalatedAt: new Date() },
      });
      if (moved.count !== 1) {
        throw new ConflictException({
          code: 'WORK_BLOCKER_CHANGED',
          message:
            'The blocker changed while you were escalating it. Reload and try again.',
        });
      }
      const after = await tx.workItemBlocker.findFirstOrThrow({
        where: { id },
        select: SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: AUDIT.ESCALATED,
          entityType: 'WorkItemBlocker',
          entityId: id,
          beforeSnapshot: { escalationLevel: before.escalationLevel },
          afterSnapshot: {
            escalationLevel: after.escalationLevel,
            note: note ?? null,
          },
        },
        tx,
      );
      return present(after);
    });
  }

  /**
   * Resolving WITHOUT a decision is unchanged. Naming one claims "this was resolved by
   * a decision", and that claim is refused while any action the decision set in motion
   * is still open (WP-38.S2): a corrective action nobody has done is not a resolution.
   */
  async resolve(
    user: AuthenticatedUser,
    id: string,
    resolution: string,
    resolvedByDecisionId?: string,
  ) {
    if (resolvedByDecisionId) {
      const before = await this.visibleBlocker(user, id);
      await this.assertManage(user, before);
      await this.decisions.assertResolvesBlocker(
        user,
        id,
        resolvedByDecisionId,
      );
    }
    return this.close(
      user,
      id,
      WorkBlockerStatus.RESOLVED,
      resolution,
      resolvedByDecisionId,
    );
  }

  async cancel(user: AuthenticatedUser, id: string, reason: string) {
    return this.close(user, id, WorkBlockerStatus.CANCELLED, reason);
  }

  /** The decisions and actions recorded against one blocker, as far as the caller may see. */
  async links(user: AuthenticatedUser, id: string) {
    await this.visibleBlocker(user, id);
    return {
      blockerId: id,
      ...(await this.decisions.linkedToBlocker(user, id)),
    };
  }

  /**
   * WP-38.S2. Counts and times by bucket, cause and category over exactly the blockers
   * the list shows this caller. The cause of a delay is whatever a reviewer recorded -
   * UNDETERMINED is reported as its own bucket and never reallocated - and blocked
   * minutes sit beside effort, never netted out of it. No figure names a person.
   */
  async trends(user: AuthenticatedUser, query: BlockerTrendsDto) {
    const from = new Date(query.from);
    const to = new Date(query.to);
    if (!(to > from))
      problem('WORK_BLOCKER_PERIOD_INVALID', 'The period is empty.');
    if (to.getTime() - from.getTime() > MAX_TREND_DAYS * 86_400_000) {
      problem(
        'WORK_BLOCKER_PERIOD_INVALID',
        `Trends cover at most ${MAX_TREND_DAYS} days.`,
      );
    }
    const access = await this.accessWhere(user);
    const history = new Date(from.getTime() - REPEAT_WINDOW_DAYS * 86_400_000);
    const rows = await this.prisma.workItemBlocker.findMany({
      where: {
        AND: [
          { tenantId: user.tenantId },
          access,
          {
            raisedAt: { lt: to },
            OR: [
              { raisedAt: { gte: history } },
              { resolvedAt: null },
              { resolvedAt: { gte: from } },
            ],
          },
        ],
      },
      select: {
        id: true,
        workItemId: true,
        category: true,
        cause: true,
        status: true,
        raisedAt: true,
        resolvedAt: true,
        escalationLevel: true,
        workItem: { select: { teamId: true } },
      },
      orderBy: [{ raisedAt: 'asc' }, { id: 'asc' }],
      take: TREND_ROW_LIMIT,
    });
    const built = buildTrends({
      rows: rows.map(({ workItem, ...row }) => ({
        ...row,
        teamId: workItem.teamId,
      })),
      from,
      to,
      bucket: query.bucket,
      utcOffsetMinutes: query.utcOffsetMinutes,
      now: new Date(),
    });
    return {
      period: { from: from.toISOString(), to: to.toISOString() },
      bucket: query.bucket,
      utcOffsetMinutes: query.utcOffsetMinutes ?? 0,
      definition: {
        cause:
          'RECORDED_BY_A_REVIEWER_NEVER_INFERRED_UNDETERMINED_IS_ITS_OWN_BUCKET',
        blockedMinutes: 'BESIDE_EFFORT_NEVER_SUBTRACTED_FROM_IT',
        blockedMinutesBasis:
          'SUM_OF_EACH_BLOCKER_INTERVAL_CLIPPED_TO_THE_PERIOD',
        raised: 'BLOCKERS_RAISED_IN_THE_PERIOD_EXCLUDING_CANCELLED',
        repeat: `SAME_WORK_ITEM_OR_SAME_CATEGORY_ON_THE_SAME_TEAM_WITHIN_${REPEAT_WINDOW_DAYS}_DAYS`,
      },
      ...built,
      truncated: rows.length === TREND_ROW_LIMIT,
    };
  }

  private async close(
    user: AuthenticatedUser,
    id: string,
    status: 'RESOLVED' | 'CANCELLED',
    text: string,
    resolvedByDecisionId?: string,
  ) {
    const before = await this.visibleBlocker(user, id);
    await this.assertManage(user, before);
    const closer = await this.prisma.employee.findFirst({
      where: { tenantId: user.tenantId, userId: user.userId },
      select: { id: true },
    });
    return this.prisma.$transaction(async (tx) => {
      // Only an OPEN blocker closes, and only once: concurrent closers collapse here.
      const closed = await tx.workItemBlocker.updateMany({
        where: { id, tenantId: user.tenantId, status: WorkBlockerStatus.OPEN },
        data: {
          status,
          resolvedAt: new Date(),
          resolvedById: closer?.id ?? null,
          resolution: text.trim(),
        },
      });
      if (closed.count !== 1) {
        throw new ConflictException({
          code: 'WORK_BLOCKER_NOT_OPEN',
          message: 'This blocker is already closed.',
        });
      }
      // The last open blocker going away frees the item to move again.
      const stillOpen = await tx.workItemBlocker.count({
        where: {
          tenantId: user.tenantId,
          workItemId: before.workItemId,
          status: WorkBlockerStatus.OPEN,
        },
      });
      if (stillOpen === 0) {
        await tx.workItem.updateMany({
          where: {
            id: before.workItemId,
            tenantId: user.tenantId,
            status: 'BLOCKED',
          },
          data: { status: 'IN_PROGRESS', updatedById: user.userId },
        });
      }
      const after = await tx.workItemBlocker.findFirstOrThrow({
        where: { id },
        select: SELECT,
      });
      await this.audit.log(
        {
          tenantId: user.tenantId,
          actorUserId: user.userId,
          action: status === 'RESOLVED' ? AUDIT.RESOLVED : AUDIT.CANCELLED,
          entityType: 'WorkItemBlocker',
          entityId: id,
          beforeSnapshot: { status: before.status },
          afterSnapshot: {
            status: after.status,
            resolution: after.resolution,
            ...(resolvedByDecisionId ? { resolvedByDecisionId } : {}),
          },
        },
        tx,
      );
      return present(after);
    });
  }

  /**
   * Blocked time by category and by cause for the work the caller can see. Worker-
   * controllable delay is reported apart from management, team and external delay
   * and from the not-yet-judged, so an outage or an approval that sat for a week is
   * never read as an employee's low output.
   */
  async summary(
    user: AuthenticatedUser,
    query: { from: string; to: string; projectId?: string },
  ) {
    const from = new Date(query.from);
    const to = new Date(query.to);
    if (!(to > from))
      problem('WORK_BLOCKER_PERIOD_INVALID', 'The period is empty.');
    if (to.getTime() - from.getTime() > 366 * 86_400_000) {
      problem(
        'WORK_BLOCKER_PERIOD_INVALID',
        'A summary covers at most a year.',
      );
    }
    const access = await this.accessWhere(user);
    const now = new Date();
    const rows = await this.prisma.workItemBlocker.findMany({
      where: {
        AND: [
          { tenantId: user.tenantId },
          // The one clause the list and the trends use, so the three reconcile.
          access,
          ...(query.projectId
            ? [{ workItem: { projectId: query.projectId } }]
            : []),
          {
            status: { not: WorkBlockerStatus.CANCELLED },
            raisedAt: { lt: to },
            OR: [{ resolvedAt: null }, { resolvedAt: { gte: from } }],
          },
        ],
      },
      select: {
        category: true,
        cause: true,
        status: true,
        raisedAt: true,
        resolvedAt: true,
        dueAt: true,
      },
      take: 5000,
    });
    // Minutes the blocker was in the way DURING the period only.
    const minutesIn = (row: (typeof rows)[number]) => {
      const start = Math.max(row.raisedAt.getTime(), from.getTime());
      const end = Math.min((row.resolvedAt ?? now).getTime(), to.getTime());
      return Math.max(0, Math.round((end - start) / 60_000));
    };
    const group = (key: 'category' | 'cause') => {
      const map = new Map<
        string,
        { count: number; open: number; minutes: number }
      >();
      for (const row of rows) {
        const g = map.get(row[key]) ?? { count: 0, open: 0, minutes: 0 };
        g.count += 1;
        if (row.status === WorkBlockerStatus.OPEN) g.open += 1;
        g.minutes += minutesIn(row);
        map.set(row[key], g);
      }
      return [...map.entries()]
        .map(([name, g]) => ({ [key]: name, ...g }))
        .sort((a, b) => b.minutes - a.minutes);
    };
    return {
      period: { from: from.toISOString(), to: to.toISOString() },
      blockers: rows.length,
      open: rows.filter((r) => r.status === WorkBlockerStatus.OPEN).length,
      overdue: rows.filter(
        (r) => r.status === WorkBlockerStatus.OPEN && r.dueAt && r.dueAt < now,
      ).length,
      byCategory: group('category'),
      byCause: group('cause'),
      truncated: rows.length === 5000,
    };
  }

  private async assertEmployee(tenantId: string, employeeId: string) {
    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId, tenantId },
      select: { id: true },
    });
    if (!employee)
      problem('WORK_BLOCKER_EMPLOYEE_INVALID', 'Employee not found.');
  }
}
