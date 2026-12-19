import { Injectable, Logger } from '@nestjs/common';
import { SecurityPrivilege } from '@prisma/client';
import { AppError } from '../../common/errors/app-error';
import { ENTITY_KEYS } from '../../common/constants/rbac-matrix';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { employeeScopeWhere } from '../../common/security/employee-scope';
import { resolveEffectiveAccessLevel } from '../../common/security/rbac-query-scope';
import { ApprovalsService } from '../approvals/approvals.service';
import { DailyUpdatesService } from '../daily-updates/daily-updates.service';
import { WorkUtilizationService } from '../work-intelligence/work-utilization.service';
import { WorkBlockersService } from '../work-items/work-blockers.service';
import { WorkDecisionsService } from '../work-items/work-decisions.service';
import { WorkDutiesService } from '../work-items/work-duties.service';
import { localDateInZone } from '../work-items/work-duty-schedule';
import type { ListWorkItemsDto } from '../work-items/dto/work-item.dto';
import { WorkItemsService } from '../work-items/work-items.service';
import { WorkRosterService } from '../work-items/work-roster.service';
import {
  AGED_APPROVAL_DAYS,
  COVERAGE_WINDOW_DAYS,
  DAY_MS,
  UTILIZATION_WINDOW_DAYS,
  ageBands,
  allowedRoles,
  basisExplanation,
  defaultRole,
  enumLabel,
  utcDate,
  utilizationStanding,
  type CapacityBasis,
  type DashboardRole,
  type DashboardTile,
  type TileBreakdownEntry,
  type TileDrill,
} from './dashboard-tiles';

/*
 * DP-MASTER WP-18.S1. Role dashboards, computed live from the sources the list pages
 * read, under the CALLER'S scope.
 *
 * The rule that keeps a tile honest: a figure is the `total` of the very service call
 * the list page makes (WorkItemsService.list, WorkBlockersService.list, ...) with the
 * same filter the tile's `drill` carries to that page, so the list's total equals the
 * tile's value by construction. There is no second formula here. A figure that
 * cannot be read for this caller is UNAVAILABLE with a reason, never a zero.
 *
 * Tiles are aggregates only: counts, percents and category names. No person, no rate
 * and no evidence text is ever put in a tile.
 */
const OPEN_STATUSES = ['OPEN', 'IN_PROGRESS', 'BLOCKED', 'IN_REVIEW'] as const;
const OPEN_ACTIONS_CAP = 100;

type Scope = { kind: string; count: number | null };

type Ctx = {
  user: AuthenticatedUser;
  role: DashboardRole;
  now: Date;
  asOf: string;
  scope: Scope;
};

type TileInput = {
  key: string;
  label: string;
  unit?: DashboardTile['unit'];
  drill?: TileDrill | null;
  scope?: Scope;
  /** The permission key the source needs; without it the tile is UNAVAILABLE. */
  needs?: { permission: string; reason: string };
};

type TileBody = Partial<
  Pick<
    DashboardTile,
    | 'value'
    | 'state'
    | 'reason'
    | 'breakdown'
    | 'range'
    | 'explanation'
    | 'basis'
    | 'drill'
  >
>;

@Injectable()
export class WorkDashboardsService {
  private readonly logger = new Logger(WorkDashboardsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly items: WorkItemsService,
    private readonly blockers: WorkBlockersService,
    private readonly decisions: WorkDecisionsService,
    private readonly duties: WorkDutiesService,
    private readonly roster: WorkRosterService,
    private readonly dailyUpdates: DailyUpdatesService,
    private readonly utilization: WorkUtilizationService,
    private readonly approvals: ApprovalsService,
  ) {}

  /** The role views this person's reach allows, and the one shown by default. */
  roles(user: AuthenticatedUser) {
    const allowed = allowedRoles(
      resolveEffectiveAccessLevel(
        user,
        ENTITY_KEYS.EMPLOYEES,
        SecurityPrivilege.READ,
      ),
    );
    return { allowed, default: defaultRole(allowed) };
  }

  async me(user: AuthenticatedUser, requested?: DashboardRole) {
    const { allowed, default: fallback } = this.roles(user);
    const role = requested ?? fallback;
    if (!allowed.includes(role)) {
      throw new AppError('WORK_DASHBOARD_ROLE_FORBIDDEN', {
        message: `Your reach does not allow the ${enumLabel(role)} dashboard.`,
      });
    }
    const now = new Date();
    const scope = await this.roleScope(user, role);
    const ctx: Ctx = { user, role, now, asOf: now.toISOString(), scope };
    const tiles =
      role === 'EXECUTIVE'
        ? await this.executive(ctx)
        : role === 'MANAGER'
          ? await this.manager(ctx)
          : await this.employee(ctx);
    return {
      role,
      availableRoles: allowed,
      asOf: ctx.asOf,
      scope,
      tiles,
    };
  }

  // ------------------------------------------------------------- scope

  private async ownEmployeeId(user: AuthenticatedUser) {
    const row = await this.prisma.employee.findFirst({
      where: { tenantId: user.tenantId, userId: user.userId, isDeleted: false },
      select: { id: true },
    });
    return row?.id ?? null;
  }

  /** Who the role view covers: the number is how many people it reached, never who. */
  private async roleScope(
    user: AuthenticatedUser,
    role: DashboardRole,
  ): Promise<Scope> {
    if (role === 'EMPLOYEE') {
      return { kind: 'SELF', count: (await this.ownEmployeeId(user)) ? 1 : 0 };
    }
    const scope = employeeScopeWhere(user, SecurityPrivilege.READ);
    const count =
      scope === null
        ? 0
        : await this.prisma.employee.count({
            where: {
              AND: [
                {
                  tenantId: user.tenantId,
                  isDeleted: false,
                  employmentStatus: { not: 'TERMINATED' as const },
                },
                scope,
              ],
            },
          });
    return { kind: role === 'EXECUTIVE' ? 'TENANT' : 'REACH', count };
  }

  // ------------------------------------------------------------- tile plumbing

  private async tile(
    ctx: Ctx,
    input: TileInput,
    body: () => Promise<TileBody>,
  ): Promise<DashboardTile> {
    const base: DashboardTile = {
      key: input.key,
      label: input.label,
      value: null,
      unit: input.unit ?? 'count',
      asOf: ctx.asOf,
      scope: input.scope ?? ctx.scope,
      state: 'OK',
      drill: input.drill ?? null,
    };
    if (
      input.needs &&
      !ctx.user.permissionKeys.includes(input.needs.permission)
    ) {
      return { ...base, state: 'UNAVAILABLE', reason: input.needs.reason };
    }
    try {
      const out = await body();
      return {
        ...base,
        ...out,
        value: out.value === undefined ? null : out.value,
        state: out.state ?? 'OK',
        drill: out.drill === undefined ? base.drill : out.drill,
      };
    } catch (error) {
      // A source that fails must not take the page down, and must not read as zero.
      this.logger.warn(
        `Dashboard tile ${input.key} could not be read: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
      return {
        ...base,
        state: 'UNAVAILABLE',
        reason: 'This figure could not be read right now.',
      };
    }
  }

  private async workTotal(
    user: AuthenticatedUser,
    filter: Partial<ListWorkItemsDto>,
  ) {
    const page = await this.items.list(user, {
      ...filter,
      take: 1,
    } as ListWorkItemsDto);
    return page.total;
  }

  private toQuery(filter: Record<string, string | boolean | undefined>) {
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(filter)) {
      if (value === undefined || value === false) continue;
      out[key] = value === true ? 'true' : value;
    }
    return out;
  }

  /** A list-page drill: `scope=reach` is what turns My Work into the wider list. */
  private workDrill(
    ctx: Ctx,
    filter: Record<string, string | boolean | undefined>,
  ): TileDrill {
    return {
      route: '/work',
      query: this.toQuery({
        ...(ctx.role === 'EMPLOYEE' ? {} : { scope: 'reach' }),
        ...filter,
      }),
    };
  }

  // ------------------------------------------------------------- shared tiles

  private backlog(ctx: Ctx, label: string, mine: boolean) {
    const filter = { open: true as const, ...(mine ? { mine: true } : {}) };
    return this.tile(
      ctx,
      {
        key: mine ? 'my_open_tasks' : 'backlog_open',
        label,
        drill: this.workDrill(ctx, { open: true }),
      },
      async () => {
        const total = await this.workTotal(ctx.user, filter);
        const breakdown: TileBreakdownEntry[] = [];
        for (const status of OPEN_STATUSES) {
          breakdown.push({
            key: `status:${status}`,
            label: enumLabel(status),
            value: await this.workTotal(ctx.user, {
              status,
              ...(mine ? { mine: true } : {}),
            }),
            drill: this.workDrill(ctx, { status }),
          });
        }
        for (const band of ageBands(ctx.now)) {
          breakdown.push({
            key: band.key,
            label: band.label,
            value: await this.workTotal(ctx.user, {
              ...filter,
              ...band.filter,
            }),
            drill: this.workDrill(ctx, { open: true, ...band.filter }),
          });
        }
        return { value: total, breakdown };
      },
    );
  }

  private pastDue(ctx: Ctx, label: string, mine: boolean) {
    return this.tile(
      ctx,
      {
        key: mine ? 'my_overdue_tasks' : 'overdue_work',
        label,
        drill: this.workDrill(ctx, { pastDue: true }),
      },
      async () => ({
        value: await this.workTotal(ctx.user, {
          pastDue: true,
          ...(mine ? { mine: true } : {}),
        }),
      }),
    );
  }

  private slaBreaches(ctx: Ctx) {
    return this.tile(
      ctx,
      {
        key: 'sla_breaches',
        label: 'SLA breaches',
        drill: this.workDrill(ctx, { overdue: true }),
      },
      async () => ({
        value: await this.workTotal(ctx.user, { overdue: true }),
      }),
    );
  }

  private openBlockers(ctx: Ctx, label: string, mine: boolean) {
    return this.tile(
      ctx,
      {
        key: mine ? 'my_blockers' : 'open_blockers',
        label,
        drill: {
          route: '/work/blockers',
          query: this.toQuery({ status: 'OPEN', mine }),
        },
      },
      async () => {
        const total = (
          await this.blockers.list(ctx.user, {
            status: 'OPEN',
            take: 1,
            ...(mine ? { mine: true } : {}),
          })
        ).total;
        if (mine) return { value: total };
        const to = ctx.now;
        const from = new Date(to.getTime() - 30 * DAY_MS);
        const summary = await this.blockers.summary(ctx.user, {
          from: from.toISOString(),
          to: to.toISOString(),
        });
        const groups = (
          rows: Array<Record<string, unknown>>,
          field: 'category' | 'cause',
        ): TileBreakdownEntry[] =>
          rows.map((g) => ({
            key: `${field}:${String(g[field])}`,
            label: enumLabel(String(g[field])),
            value: Number(g.open),
            drill: null,
          }));
        const breakdown = [
          ...groups(summary.byCategory, 'category'),
          ...groups(summary.byCause, 'cause'),
        ].filter((entry) => entry.value > 0);
        // The breakdown reads blockers on work in reach; the list also holds ones
        // that wait on this person for work outside it. Say so rather than hide it.
        const partial =
          summary.open !== total ||
          ('truncated' in summary && summary.truncated === true);
        return {
          value: total,
          breakdown,
          ...(partial
            ? {
                state: 'PARTIAL' as const,
                reason:
                  'Some open blockers are not in the category and cause breakdown.',
              }
            : {}),
        };
      },
    );
  }

  private overdueBlockers(ctx: Ctx) {
    return this.tile(
      ctx,
      {
        key: 'overdue_blockers',
        label: 'Blockers past their due date',
        drill: {
          route: '/work/blockers',
          query: { overdue: 'true' },
        },
      },
      async () => ({
        value: (await this.blockers.list(ctx.user, { overdue: true, take: 1 }))
          .total,
      }),
    );
  }

  private utilizationTile(ctx: Ctx, label: string) {
    // Whole UTC days ending today, as the utilization page reads a date-input period:
    // [first day 00:00, the day after today 00:00).
    const today = new Date(utcDate(ctx.now) + 'T00:00:00.000Z');
    const from = new Date(
      today.getTime() - (UTILIZATION_WINDOW_DAYS - 1) * DAY_MS,
    );
    const to = new Date(today.getTime() + DAY_MS);
    const drillQuery: Record<string, string> = {
      from: utcDate(from),
      to: utcDate(today),
    };
    return this.tile(
      ctx,
      {
        key: 'utilization',
        label,
        unit: 'percent',
        drill: {
          route: '/work/utilization',
          query: drillQuery,
        },
      },
      async () => {
        const own =
          ctx.role === 'EMPLOYEE' ? await this.ownEmployeeId(ctx.user) : null;
        if (own) drillQuery.employeeId = own;
        if (ctx.role === 'EMPLOYEE' && !own) {
          return {
            state: 'UNAVAILABLE' as const,
            reason: 'No employee record is linked to your account.',
          };
        }
        const result = await this.utilization.headline(ctx.user, {
          from: from.toISOString(),
          to: to.toISOString(),
          ...(own ? { employeeId: own } : {}),
        });
        const people = result.people;
        const capacity = people.reduce((n, p) => n + p.capacityMinutes, 0);
        const recognised = people.reduce((n, p) => n + p.recognisedMinutes, 0);
        const standing = utilizationStanding({
          people: people.length,
          capacityMinutes: capacity,
          recognisedMinutes: recognised,
          unscheduled: people.filter((p) => p.capacityBasis !== 'SCHEDULE')
            .length,
          truncated: result.truncated,
          latestEvidenceAt: result.latestEvidenceAt
            ? new Date(result.latestEvidenceAt)
            : null,
          now: ctx.now,
        });
        const percents = people
          .map((p) => p.utilizationPercent)
          .filter((p): p is number => p !== null);
        const out: TileBody = {
          value: standing.value,
          state: standing.state,
          ...(standing.reason ? { reason: standing.reason } : {}),
        };
        if (ctx.role === 'MANAGER') {
          out.range = percents.length
            ? { min: Math.min(...percents), max: Math.max(...percents) }
            : null;
        }
        if (ctx.role === 'EMPLOYEE' && people[0]) {
          const basis = people[0].capacityBasis as CapacityBasis;
          out.basis = basis;
          out.explanation = basisExplanation(basis);
        }
        return out;
      },
    );
  }

  private coverage(ctx: Ctx) {
    const from = utcDate(ctx.now);
    const to = utcDate(
      new Date(ctx.now.getTime() + (COVERAGE_WINDOW_DAYS - 1) * DAY_MS),
    );
    return this.tile(
      ctx,
      {
        key: 'roster_coverage',
        label: 'Days with nobody rostered',
        unit: 'days',
        drill: {
          route: '/work/roster',
          query: { from, to, minimum: '1' },
        },
        needs: {
          permission: 'roster.manage',
          reason: 'Roster coverage needs roster management access.',
        },
      },
      async () => {
        // Coverage counts people the caller may change; without that reach there is
        // nobody to count and every day would read as short.
        if (employeeScopeWhere(ctx.user, SecurityPrivilege.WRITE) === null) {
          return {
            state: 'UNAVAILABLE' as const,
            reason:
              'Roster coverage needs write reach over the people it covers.',
          };
        }
        if (ctx.scope.count === 0) {
          return {
            state: 'UNAVAILABLE' as const,
            reason: 'There are no people in reach to roster.',
          };
        }
        const result = await this.roster.coverage(ctx.user, {
          from,
          to,
          minimum: 1,
        });
        return { value: result.days.filter((d) => d.short).length };
      },
    );
  }

  // ------------------------------------------------------------- roles

  private async executive(ctx: Ctx): Promise<DashboardTile[]> {
    return Promise.all([
      this.tile(
        ctx,
        {
          key: 'open_decisions',
          label: 'Open decisions',
          drill: { route: '/work/decisions', query: { status: 'PROPOSED' } },
        },
        async () => ({
          value: (
            await this.decisions.listDecisions(ctx.user, {
              status: 'PROPOSED',
              take: 1,
            })
          ).total,
        }),
      ),
      this.tile(
        ctx,
        {
          key: 'decisions_open_actions',
          label: 'Decisions with open actions',
          drill: { route: '/work/decisions', query: { openActions: 'true' } },
        },
        async () => {
          const page = await this.decisions.openActions(ctx.user, {
            take: OPEN_ACTIONS_CAP,
          });
          const overdue = page.items.reduce(
            (n, d) => n + d.openActions.filter((a) => a.overdue).length,
            0,
          );
          const truncated = page.total > page.items.length;
          return {
            value: page.total,
            breakdown: [
              {
                key: 'overdue_actions',
                label: 'Overdue actions',
                value: overdue,
                drill: null,
              },
            ],
            ...(truncated
              ? {
                  state: 'PARTIAL' as const,
                  reason: `Overdue actions are counted from the first ${OPEN_ACTIONS_CAP} decisions.`,
                }
              : {}),
          };
        },
      ),
      this.openBlockers(ctx, 'Open blockers', false),
      this.overdueBlockers(ctx),
      this.backlog(ctx, 'Open backlog', false),
      this.slaBreaches(ctx),
      this.pastDue(ctx, 'Work past its due date', false),
      this.utilizationTile(ctx, 'Utilization'),
      this.approvalDelays(ctx),
      this.coverage(ctx),
    ]);
  }

  private async manager(ctx: Ctx): Promise<DashboardTile[]> {
    return Promise.all([
      this.backlog(ctx, 'Team backlog', false),
      this.pastDue(ctx, 'Team work past its due date', false),
      this.slaBreaches(ctx),
      this.openBlockers(ctx, 'Team blockers', false),
      this.overdueBlockers(ctx),
      this.missingUpdates(ctx),
      this.utilizationTile(ctx, 'Team utilization'),
      this.coverage(ctx),
    ]);
  }

  private async employee(ctx: Ctx): Promise<DashboardTile[]> {
    return Promise.all([
      this.backlog(ctx, 'My open work', true),
      this.pastDue(ctx, 'My work past its due date', true),
      this.utilizationTile(ctx, 'My utilization'),
      this.openBlockers(ctx, 'Blockers waiting on me', true),
      this.tile(
        ctx,
        {
          key: 'my_handovers',
          label: 'Open handovers I can see',
          scope: { kind: 'HANDOVERS_VISIBLE', count: null },
          drill: { route: '/work/duties', query: { status: 'OPEN' } },
        },
        async () => ({
          value: (
            await this.duties.listHandovers(ctx.user, {
              status: 'OPEN',
              take: 1,
            })
          ).total,
        }),
      ),
      this.myDailyUpdate(ctx),
    ]);
  }

  // ------------------------------------------------------------- others

  private approvalDelays(ctx: Ctx) {
    const keys = [
      'approvals.read',
      'approvals.readOwn',
      'approvals.readAssigned',
      'approvals.readTeam',
      'approvals.manage',
    ];
    const submittedBefore = new Date(
      ctx.now.getTime() - AGED_APPROVAL_DAYS * DAY_MS,
    ).toISOString();
    const manage = ctx.user.permissionKeys.includes('approvals.manage');
    return this.tile(
      ctx,
      {
        key: 'approval_delays',
        label: `Approvals pending over ${AGED_APPROVAL_DAYS} days`,
        scope: { kind: manage ? 'TENANT' : 'APPROVALS_IN_REACH', count: null },
        drill: {
          route: '/approvals',
          query: { status: 'PENDING', submittedBefore },
        },
      },
      async () => {
        if (!keys.some((k) => ctx.user.permissionKeys.includes(k))) {
          return {
            state: 'UNAVAILABLE' as const,
            reason: 'You do not have access to approvals.',
          };
        }
        const aged = await this.approvals.list(ctx.user, {
          status: 'PENDING',
          submittedBefore,
          pageSize: 1,
        });
        const pending = await this.approvals.list(ctx.user, {
          status: 'PENDING',
          pageSize: 1,
        });
        return {
          value: aged.total,
          breakdown: [
            {
              key: 'pending',
              label: 'All pending approvals',
              value: pending.total,
              drill: { route: '/approvals', query: { status: 'PENDING' } },
            },
          ],
        };
      },
    );
  }

  private async tenantTimezone(tenantId: string) {
    return (await this.dailyUpdates.getPolicy(tenantId)).timezone;
  }

  private missingUpdates(ctx: Ctx) {
    return this.tile(
      ctx,
      {
        key: 'missing_updates',
        label: 'Missing daily updates',
        needs: {
          permission: 'daily-updates.read',
          reason: 'You do not have access to daily updates.',
        },
      },
      async () => {
        const zone = await this.tenantTimezone(ctx.user.tenantId);
        const date = localDateInZone(
          new Date(ctx.now.getTime() - DAY_MS),
          zone,
        );
        const missing = await this.dailyUpdates.missing(ctx.user, date);
        const drill = {
          route: '/work/daily-updates',
          query: { date },
        };
        if (!missing.due) {
          return {
            drill,
            state: 'UNAVAILABLE' as const,
            reason: `No update was due for ${date}, or daily updates are not turned on.`,
          };
        }
        return { drill, value: missing.people.length };
      },
    );
  }

  private myDailyUpdate(ctx: Ctx) {
    return this.tile(
      ctx,
      {
        key: 'my_daily_update',
        label: 'My daily update today',
        needs: {
          permission: 'daily-updates.read',
          reason: 'You do not have access to daily updates.',
        },
        drill: { route: '/work/daily-update', query: {} },
      },
      async () => {
        const own = await this.ownEmployeeId(ctx.user);
        if (!own) {
          return {
            state: 'UNAVAILABLE' as const,
            reason: 'No employee record is linked to your account.',
          };
        }
        const zone = await this.tenantTimezone(ctx.user.tenantId);
        const date = localDateInZone(ctx.now, zone);
        const page = await this.dailyUpdates.list(ctx.user, {
          employeeId: own,
          from: date,
          to: date,
          take: 1,
        });
        const status = page.items[0]?.status;
        const submitted = status === 'SUBMITTED' || status === 'ACKNOWLEDGED';
        return {
          value: submitted ? 1 : 0,
          explanation: submitted
            ? `Submitted for ${date}.`
            : status === 'DRAFT'
              ? `A draft exists for ${date} and is not submitted.`
              : `Nothing has been started for ${date}.`,
        };
      },
    );
  }
}
