import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Prisma, SecurityAccessLevel, SecurityPrivilege } from '@prisma/client';
import { ENTITY_KEYS } from '../../common/constants/rbac-matrix';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { employeeScopeWhere } from '../../common/security/employee-scope';
import { resolveEffectiveAccessLevel } from '../../common/security/rbac-query-scope';
import { AuthAccessService } from '../auth/auth-access.service';
import { DailyUpdatesService } from '../daily-updates/daily-updates.service';
import { ProjectsService } from '../projects/projects.service';
import { WorkUtilizationService } from '../work-intelligence/work-utilization.service';
import { WorkDecisionsService } from '../work-items/work-decisions.service';
import { WorkItemsService } from '../work-items/work-items.service';
import {
  buildCustomerDigest,
  buildExecutiveDigest,
  buildManagerDigest,
  buildProjectDigest,
  type BlockerFact,
  type CustomerFacts,
  type DecisionFact,
  type DigestAudienceName,
  type DigestContent,
  type MilestoneFact,
  type WorkItemFact,
} from './digest-content';
import { localDateInZone } from '../work-items/work-duty-schedule';

/*
 * DP-MASTER WP-29.S1. Reads the facts a digest is made of, UNDER THE SUBSCRIBER'S
 * OWN SCOPE, and decides whether a person may hold a given kind of subscription.
 *
 * The scheduler has no request, so the subscriber's access context is loaded the
 * way the report scheduler loads its owner's (AuthAccessService.loadAccessContext
 * with the tenant id explicit). Every read below then goes through the same service
 * a screen calls, or through the work-item visibility filter those services use, so
 * a digest can never carry a row its subscriber could not already open.
 *
 * The one deliberate exception is the CUSTOMER report. It is an aggregate of whole
 * projects (a count of tasks, not a list of them), allowed only to someone with
 * manage reach over every project in it, and held for explicit approval of its
 * exact content before anything is delivered.
 */
const OPEN_ITEM = ['OPEN', 'IN_PROGRESS', 'BLOCKED', 'IN_REVIEW'] as const;
const LIST_CAP = 100;
const MILESTONE_CAP = 50;
const ITEM_SCAN_CAP = 5000;

export type SubscriptionNarrowing = {
  audience: DigestAudienceName;
  projectId: string | null;
  teamId: string | null;
  customerId: string | null;
};

type Period = { key: string; start: Date; end: Date };

function forbidden(code: string, message: string): never {
  throw new ForbiddenException({ code, message });
}

function invalid(code: string, message: string): never {
  throw new BadRequestException({ code, message });
}

@Injectable()
export class WorkDigestContentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authAccess: AuthAccessService,
    private readonly items: WorkItemsService,
    private readonly decisions: WorkDecisionsService,
    private readonly dailyUpdates: DailyUpdatesService,
    private readonly utilization: WorkUtilizationService,
    private readonly projects: ProjectsService,
  ) {}

  /** The subscriber as the request guard would see them; refused if no longer active. */
  async loadSubscriber(
    userId: string,
    tenantId: string,
  ): Promise<AuthenticatedUser> {
    let context: { authUser?: AuthenticatedUser } | null = null;
    try {
      context = (await this.authAccess.loadAccessContext(userId, tenantId, {
        includeEmployee: false,
      })) as { authUser?: AuthenticatedUser };
    } catch (error) {
      if (error instanceof UnauthorizedException) {
        throw new UnauthorizedException(
          'The subscriber can no longer be authorized.',
        );
      }
      throw error;
    }
    if (!context?.authUser || context.authUser.tenantId !== tenantId) {
      throw new UnauthorizedException(
        'The subscriber can no longer be authorized.',
      );
    }
    return context.authUser;
  }

  // -------------------------------------------------------- entitlement

  /** May this person manage this project: write reach AND the project is theirs to read. */
  async canManageProject(
    user: AuthenticatedUser,
    projectId: string,
  ): Promise<boolean> {
    const level = resolveEffectiveAccessLevel(
      user,
      ENTITY_KEYS.PROJECTS,
      SecurityPrivilege.WRITE,
    );
    if (
      level === SecurityAccessLevel.NONE ||
      level === SecurityAccessLevel.SELF ||
      level === SecurityAccessLevel.USER
    ) {
      return false;
    }
    return this.canReadProject(user, projectId);
  }

  async canReadProject(
    user: AuthenticatedUser,
    projectId: string,
  ): Promise<boolean> {
    try {
      await this.projects.findByIdForUser(user, projectId);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Is this person entitled to this kind of subscription? Asked when it is created
   * AND again every time a digest is built, so a person whose role changed stops
   * receiving what they no longer reach.
   */
  async assertEntitled(
    user: AuthenticatedUser,
    narrowing: SubscriptionNarrowing,
  ): Promise<void> {
    if (!user.permissionKeys.includes('work-items.read')) {
      forbidden(
        'WORK_DIGEST_AUDIENCE_FORBIDDEN',
        'You may not read work, so you may not subscribe to a digest of it.',
      );
    }
    const read = resolveEffectiveAccessLevel(
      user,
      ENTITY_KEYS.EMPLOYEES,
      SecurityPrivilege.READ,
    );
    switch (narrowing.audience) {
      case 'EXECUTIVE':
        if (read !== SecurityAccessLevel.TENANT) {
          forbidden(
            'WORK_DIGEST_AUDIENCE_FORBIDDEN',
            'The executive digest needs tenant-wide reach.',
          );
        }
        return;
      case 'MANAGER': {
        if (
          read === SecurityAccessLevel.NONE ||
          read === SecurityAccessLevel.SELF ||
          read === SecurityAccessLevel.USER
        ) {
          forbidden(
            'WORK_DIGEST_AUDIENCE_FORBIDDEN',
            'The manager digest needs team or business-unit reach.',
          );
        }
        if (narrowing.teamId) {
          const scope = employeeScopeWhere(user, SecurityPrivilege.READ);
          const reached = scope
            ? await this.prisma.employee.count({
                where: {
                  AND: [
                    { tenantId: user.tenantId, teamId: narrowing.teamId },
                    scope,
                  ],
                },
              })
            : 0;
          if (reached === 0) {
            forbidden(
              'WORK_DIGEST_AUDIENCE_FORBIDDEN',
              'That team is outside your reach.',
            );
          }
        }
        return;
      }
      case 'PROJECT': {
        if (!narrowing.projectId) {
          invalid('WORK_DIGEST_PROJECT_REQUIRED', 'Choose a project.');
        }
        if (!(await this.canReadProject(user, narrowing.projectId))) {
          forbidden(
            'WORK_DIGEST_AUDIENCE_FORBIDDEN',
            'That project is outside your reach.',
          );
        }
        return;
      }
      case 'CUSTOMER': {
        if (!narrowing.customerId) {
          invalid('WORK_DIGEST_CUSTOMER_REQUIRED', 'Choose a customer.');
        }
        const projectIds = await this.customerProjectIds(
          user.tenantId,
          narrowing,
        );
        if (projectIds.length === 0) {
          invalid(
            'WORK_DIGEST_CUSTOMER_EMPTY',
            'That customer has no projects to report on.',
          );
        }
        for (const projectId of projectIds) {
          if (!(await this.canManageProject(user, projectId))) {
            forbidden(
              'WORK_DIGEST_AUDIENCE_FORBIDDEN',
              'A customer report needs manage reach over every project in it.',
            );
          }
        }
        return;
      }
    }
  }

  /**
   * Customers the caller could subscribe to a report on: every project of the
   * customer is one they may manage. Names only, so a person without access to the
   * customers screen can still pick one.
   */
  async customerOptions(user: AuthenticatedUser) {
    const projects = await this.prisma.project.findMany({
      where: { tenantId: user.tenantId, customerId: { not: null } },
      select: { id: true, customerId: true },
      take: 2000,
    });
    const byCustomer = new Map<string, string[]>();
    for (const p of projects) {
      const list = byCustomer.get(p.customerId as string) ?? [];
      list.push(p.id);
      byCustomer.set(p.customerId as string, list);
    }
    const allowed: string[] = [];
    for (const [customerId, ids] of byCustomer) {
      let ok = true;
      for (const id of ids) {
        if (!(await this.canManageProject(user, id))) {
          ok = false;
          break;
        }
      }
      if (ok) allowed.push(customerId);
    }
    if (allowed.length === 0)
      return { items: [] as Array<{ id: string; name: string }> };
    const rows = await this.prisma.customer.findMany({
      where: { tenantId: user.tenantId, id: { in: allowed } },
      select: { id: true, name: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: 200,
    });
    return { items: rows };
  }

  /** The projects a customer report covers (all of the customer's, or the one chosen). */
  async customerProjectIds(
    tenantId: string,
    narrowing: Pick<SubscriptionNarrowing, 'customerId' | 'projectId'>,
  ): Promise<string[]> {
    if (!narrowing.customerId) return [];
    const rows = await this.prisma.project.findMany({
      where: {
        tenantId,
        customerId: narrowing.customerId,
        ...(narrowing.projectId ? { id: narrowing.projectId } : {}),
      },
      select: { id: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: 200,
    });
    return rows.map((r) => r.id);
  }

  // --------------------------------------------------------------- build

  async build(
    user: AuthenticatedUser,
    narrowing: SubscriptionNarrowing,
    period: Period,
    now: Date,
    timezone: string,
  ): Promise<DigestContent> {
    await this.assertEntitled(user, narrowing);
    switch (narrowing.audience) {
      case 'EXECUTIVE':
        return this.executive(user, period, now);
      case 'MANAGER':
        return this.manager(user, narrowing, period, now, timezone);
      case 'PROJECT':
        return this.project(user, narrowing, period);
      case 'CUSTOMER':
        return this.customer(user, narrowing, period, now);
    }
  }

  private async names(tenantId: string, ids: Array<string | null>) {
    const wanted = [...new Set(ids.filter((id): id is string => !!id))];
    if (wanted.length === 0) return new Map<string, string>();
    const rows = await this.prisma.employee.findMany({
      where: { tenantId, id: { in: wanted } },
      select: { id: true, firstName: true, lastName: true },
    });
    return new Map(
      rows.map((r) => [r.id, `${r.firstName} ${r.lastName}`.trim()]),
    );
  }

  private async decisionFacts(
    user: AuthenticatedUser,
    projectId?: string,
  ): Promise<{ facts: DecisionFact[]; truncated: boolean }> {
    const statuses = ['PROPOSED', 'DECIDED', 'SUPERSEDED', 'REVERSED'] as const;
    const lists = await Promise.all(
      statuses.map((status) =>
        this.decisions.listDecisions(user, {
          status,
          take: LIST_CAP,
          ...(projectId ? { projectId } : {}),
        }),
      ),
    );
    const open = await this.decisions.openActions(user, { take: LIST_CAP });
    const withActions = new Set(open.items.map((d) => d.id));
    const rows = lists.flatMap((l) => l.items);
    const byId = new Map(rows.map((r) => [r.id, r]));
    // An open-actions decision outside this project filter is not this digest's.
    const owners = await this.names(
      user.tenantId,
      [...byId.values()].map((r) => r.ownerEmployeeId),
    );
    return {
      facts: [...byId.values()].map((r) => ({
        id: r.id,
        title: r.title,
        status: r.status,
        ownerName: r.ownerEmployeeId
          ? (owners.get(r.ownerEmployeeId) ?? null)
          : null,
        decidedAt: r.decidedAt,
        reversedAt: r.reversedAt,
        updatedAt: r.updatedAt,
        hasOpenActions: withActions.has(r.id),
      })),
      truncated: lists.some((l) => l.total > LIST_CAP),
    };
  }

  /**
   * Open blockers on work the subscriber can see, or waiting on them: the same rule
   * as WorkBlockersService.list. Narrowed by project or by the people of a team.
   */
  private async blockerFacts(
    user: AuthenticatedUser,
    narrow: { projectId?: string | null; teamId?: string | null },
  ): Promise<{ facts: BlockerFact[]; truncated: boolean }> {
    const visible = await this.items.visibilityFilter(user);
    const now = new Date();
    const rows = await this.prisma.workItemBlocker.findMany({
      where: {
        tenantId: user.tenantId,
        status: 'OPEN',
        // Tenant-wide reach is no restriction at all: an empty relation filter
        // inside an OR is not one Prisma treats as "every row".
        ...(visible !== null && Object.keys(visible).length === 0
          ? {}
          : {
              OR: [
                ...(visible === null ? [] : [{ workItem: visible }]),
                { owner: { userId: user.userId } },
              ],
            }),
        ...(narrow.projectId || narrow.teamId
          ? {
              workItem: {
                ...(narrow.projectId ? { projectId: narrow.projectId } : {}),
                ...(narrow.teamId ? { owner: { teamId: narrow.teamId } } : {}),
              },
            }
          : {}),
      },
      select: {
        id: true,
        workItemId: true,
        category: true,
        escalationLevel: true,
        dueAt: true,
        owner: { select: { firstName: true, lastName: true } },
        workItem: { select: { title: true } },
      },
      orderBy: [
        { escalationLevel: 'desc' },
        { raisedAt: 'asc' },
        { id: 'asc' },
      ],
      take: LIST_CAP + 1,
    });
    return {
      facts: rows.slice(0, LIST_CAP).map((r) => ({
        id: r.id,
        workItemId: r.workItemId,
        workItemTitle: r.workItem.title,
        category: r.category,
        escalationLevel: r.escalationLevel,
        overdue: !!r.dueAt && r.dueAt < now,
        ownerName: r.owner
          ? `${r.owner.firstName} ${r.owner.lastName}`.trim()
          : null,
      })),
      truncated: rows.length > LIST_CAP,
    };
  }

  private async overdueMilestones(
    user: AuthenticatedUser,
    now: Date,
    projectId?: string | null,
  ): Promise<MilestoneFact[]> {
    const visible = await this.items.visibilityFilter(user);
    if (visible === null) return [];
    const rows = await this.prisma.workItem.findMany({
      where: {
        tenantId: user.tenantId,
        kind: 'MILESTONE',
        archivedAt: null,
        status: { in: [...OPEN_ITEM] },
        dueAt: { lt: now },
        AND: [visible],
        ...(projectId ? { projectId } : {}),
      },
      select: { id: true, title: true, status: true, dueAt: true },
      orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
      take: MILESTONE_CAP,
    });
    return rows.map((r) => ({
      ...r,
      tasks: 0,
      done: 0,
      overdue: true,
    }));
  }

  private async executive(
    user: AuthenticatedUser,
    period: Period,
    now: Date,
  ): Promise<DigestContent> {
    const [decisions, blockers, overdueMilestones, utilization] =
      await Promise.all([
        this.decisionFacts(user),
        this.blockerFacts(user, {}),
        this.overdueMilestones(user, now),
        this.utilizationHeadline(user, period),
      ]);
    return buildExecutiveDigest(period, {
      decisions: decisions.facts,
      blockers: blockers.facts,
      utilization,
      overdueMilestones,
      truncated: decisions.truncated || blockers.truncated,
    });
  }

  /** Aggregate only: no person, no per-person figure, and unavailable stays unavailable. */
  private async utilizationHeadline(user: AuthenticatedUser, period: Period) {
    try {
      const result = await this.utilization.utilization(user, {
        from: period.start.toISOString(),
        to: period.end.toISOString(),
      });
      const people = result.people;
      return {
        capacityMinutes: people.reduce((n, p) => n + p.capacityMinutes, 0),
        recognisedMinutes: people.reduce((n, p) => n + p.recognisedMinutes, 0),
        blockedMinutes: people.reduce((n, p) => n + p.blockedMinutes, 0),
        people: people.length,
        truncated: result.truncated,
      };
    } catch {
      return null;
    }
  }

  private async manager(
    user: AuthenticatedUser,
    narrowing: SubscriptionNarrowing,
    period: Period,
    now: Date,
    timezone: string,
  ): Promise<DigestContent> {
    const blockers = await this.blockerFacts(user, {
      teamId: narrowing.teamId,
    });
    // Yesterday's updates, in the subscription's own calendar.
    const yesterday = localDateInZone(
      new Date(period.end.getTime() - 1),
      timezone,
    );
    const missing = await this.dailyUpdates.missing(user, yesterday);
    let missingPeople = missing.people;
    if (narrowing.teamId && missingPeople.length > 0) {
      const inTeam = await this.prisma.employee.findMany({
        where: {
          tenantId: user.tenantId,
          teamId: narrowing.teamId,
          id: { in: missingPeople.map((p) => p.employeeId) },
        },
        select: { id: true },
      });
      const keep = new Set(inTeam.map((e) => e.id));
      missingPeople = missingPeople.filter((p) => keep.has(p.employeeId));
    }
    const overdue = await this.overdueItems(user, now, {
      teamId: narrowing.teamId,
    });
    return buildManagerDigest(period, {
      blockers: blockers.facts,
      missingUpdates: missingPeople,
      overdueItems: overdue.items,
      truncated: blockers.truncated || overdue.truncated,
    });
  }

  private async overdueItems(
    user: AuthenticatedUser,
    now: Date,
    narrow: { teamId?: string | null; projectId?: string | null },
  ): Promise<{ items: WorkItemFact[]; truncated: boolean }> {
    const visible = await this.items.visibilityFilter(user);
    if (visible === null) return { items: [], truncated: false };
    const where: Prisma.WorkItemWhereInput = {
      tenantId: user.tenantId,
      archivedAt: null,
      kind: { not: 'MILESTONE' },
      status: { in: [...OPEN_ITEM] },
      dueAt: { lt: now },
      AND: [visible],
      ...(narrow.projectId ? { projectId: narrow.projectId } : {}),
      ...(narrow.teamId ? { owner: { teamId: narrow.teamId } } : {}),
    };
    const rows = await this.prisma.workItem.findMany({
      where,
      select: {
        id: true,
        title: true,
        status: true,
        dueAt: true,
        owner: { select: { firstName: true, lastName: true } },
      },
      orderBy: [{ dueAt: 'asc' }, { id: 'asc' }],
      take: LIST_CAP + 1,
    });
    return {
      items: rows.slice(0, LIST_CAP).map((r) => ({
        id: r.id,
        title: r.title,
        status: r.status,
        dueAt: r.dueAt,
        ownerName: r.owner
          ? `${r.owner.firstName} ${r.owner.lastName}`.trim()
          : null,
      })),
      truncated: rows.length > LIST_CAP,
    };
  }

  private async project(
    user: AuthenticatedUser,
    narrowing: SubscriptionNarrowing,
    period: Period,
  ): Promise<DigestContent> {
    const projectId = narrowing.projectId as string;
    const [progress, decisions, blockers] = await Promise.all([
      this.items.progress(user, { projectId }),
      this.decisionFacts(user, projectId),
      this.blockerFacts(user, { projectId }),
    ]);
    return buildProjectDigest(period, {
      projectId,
      projectName: progress.project.name,
      milestones: progress.milestones.map((m) => ({
        id: m.id,
        title: m.title,
        status: m.status,
        dueAt: m.dueAt,
        tasks: m.tasks,
        done: m.done,
        overdue: m.overdue,
      })),
      overdueTasks: progress.overdue,
      blockedTasks: progress.tasks.byStatus.BLOCKED ?? 0,
      percentDone: progress.percentDone,
      decisions: decisions.facts,
      blockers: blockers.facts,
      truncated:
        decisions.truncated || blockers.truncated || progress.truncated,
    });
  }

  /**
   * Whole-project aggregates for a customer. Counts and names of projects and
   * milestones only: nobody's name, effort, time, rate or blocker is read here.
   */
  private async customer(
    user: AuthenticatedUser,
    narrowing: SubscriptionNarrowing,
    period: Period,
    now: Date,
  ): Promise<DigestContent> {
    const customer = await this.prisma.customer.findFirst({
      where: { id: narrowing.customerId as string, tenantId: user.tenantId },
      select: { name: true },
    });
    if (!customer) {
      invalid('WORK_DIGEST_CUSTOMER_EMPTY', 'That customer was not found.');
    }
    const projectIds = await this.customerProjectIds(user.tenantId, narrowing);
    const projects = await this.prisma.project.findMany({
      where: { tenantId: user.tenantId, id: { in: projectIds } },
      select: { id: true, name: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    const built: CustomerFacts['projects'] = [];
    for (const project of projects) {
      const rows = await this.prisma.workItem.findMany({
        where: {
          tenantId: user.tenantId,
          projectId: project.id,
          archivedAt: null,
        },
        select: {
          id: true,
          kind: true,
          title: true,
          status: true,
          dueAt: true,
          milestoneId: true,
        },
        take: ITEM_SCAN_CAP,
      });
      const tasks = rows.filter(
        (r) => r.kind !== 'MILESTONE' && r.status !== 'CANCELLED',
      );
      const finished = (s: string) => s === 'DONE' || s === 'CANCELLED';
      built.push({
        name: project.name,
        tasks: tasks.length,
        done: tasks.filter((t) => t.status === 'DONE').length,
        milestones: rows
          .filter((r) => r.kind === 'MILESTONE')
          .sort(
            (a, b) =>
              (a.dueAt?.getTime() ?? Infinity) -
              (b.dueAt?.getTime() ?? Infinity),
          )
          .map((m) => {
            const own = tasks.filter((t) => t.milestoneId === m.id);
            return {
              title: m.title,
              status: m.status,
              dueAt: m.dueAt,
              tasks: own.length,
              done: own.filter((t) => t.status === 'DONE').length,
              overdue: !finished(m.status) && !!m.dueAt && m.dueAt < now,
            };
          }),
      });
    }
    return buildCustomerDigest(period, {
      customerName: customer.name,
      projects: built,
    });
  }
}
