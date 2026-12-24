import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { SecurityPrivilege } from '@prisma/client';
import { AppError } from '../../common/errors/app-error';
import { PERMISSION_KEYS } from '../../common/constants/permissions';
import { ENTITY_KEYS } from '../../common/constants/rbac-matrix';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { employeeScopeWhere } from '../../common/security/employee-scope';
import { resolveEffectiveAccessLevel } from '../../common/security/rbac-query-scope';
import { ApprovalsService } from '../approvals/approvals.service';
import {
  AGED_APPROVAL_DAYS,
  DAY_MS,
  allowedRoles,
  enumLabel,
  utcDate,
  utilizationStanding,
  type DashboardTile,
  type TileBreakdownEntry,
  type TileDrill,
  type TileState,
} from '../work-dashboards/dashboard-tiles';
import { TenantSettingsResolverService } from '../tenant-settings/tenant-settings-resolver.service';
import { WorkPlanningService } from '../work-intelligence/work-planning.service';
import { WorkUtilizationService } from '../work-intelligence/work-utilization.service';
import { WorkZoneService } from '../work-intelligence/work-zone.service';
import { WorkBlockersService } from '../work-items/work-blockers.service';
import { WorkItemsService } from '../work-items/work-items.service';
import type {
  HealthAlertsQueryDto,
  TimelineQueryDto,
} from './dto/work-operations.dto';
import {
  AGED_BLOCKER_DAYS,
  ALLOCATION_WINDOW_DAYS,
  HEALTH_WINDOW_DAYS,
  addCause,
  emptyCauseCounts,
  missingTime,
  orderTimeline,
  overAllocation,
  readingsFor,
  reviewEventKind,
  sustainedOvertime,
  workZoneWindow,
  type AlertHit,
  type AlertRule,
  type OperationsThresholds,
  type TimelineEvent,
} from './operations-rules';

/*
 * DP-MASTER WP-18.S2. The executive operations center, computed live under the
 * CALLER'S scope from sources that already exist.
 *
 * The rule that keeps a figure honest is the one WP-18.S1 set: a count is the `total`
 * of the very list service the list page calls, with the filter its `drill` carries,
 * so the list and the figure agree by construction. Health alerts are the utilization
 * and workload figures read through named thresholds (operations-rules.ts), each
 * alert carrying the evidence it was raised on. Nothing here is a score, nobody is
 * ranked (people are ordered by name), and a cause is only what a person judged on a
 * blocker. A figure that cannot be read is UNAVAILABLE with a reason, old evidence is
 * STALE, partial evidence is PARTIAL; none is ever a quiet zero.
 */
const OPEN_STATUSES = ['OPEN', 'IN_PROGRESS', 'BLOCKED', 'IN_REVIEW'] as const;
/** People rows one accountability read will build; the rest are reported, not hidden. */
const ACCOUNTABILITY_ROWS = 60;
/** Open blockers read per person to split them by cause. */
const CAUSE_PAGE = 100;
const TIMELINE_DEFAULT_DAYS = 30;
const TIMELINE_MAX_DAYS = 93;
const TIMELINE_SOURCE_CAP = 200;
const FORECAST_PROJECTS = 25;
const CAUSES = [
  'UNDETERMINED',
  'WORKER_CONTROLLABLE',
  'TEAM_CONTROLLABLE',
  'MANAGEMENT',
  'EXTERNAL',
] as const;

type Scope = { kind: string; count: number | null };
type Ctx = { user: AuthenticatedUser; now: Date; asOf: string; scope: Scope };

type TileBody = Partial<
  Pick<DashboardTile, 'value' | 'state' | 'reason' | 'breakdown' | 'drill'>
>;

@Injectable()
export class WorkOperationsService {
  private readonly logger = new Logger(WorkOperationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly items: WorkItemsService,
    private readonly blockers: WorkBlockersService,
    private readonly approvals: ApprovalsService,
    private readonly utilization: WorkUtilizationService,
    private readonly planning: WorkPlanningService,
    private readonly zones: WorkZoneService,
    private readonly settings: TenantSettingsResolverService,
  ) {}

  // ------------------------------------------------------------- scope

  private assertPeopleReach(user: AuthenticatedUser) {
    const allowed = allowedRoles(
      resolveEffectiveAccessLevel(
        user,
        ENTITY_KEYS.EMPLOYEES,
        SecurityPrivilege.READ,
      ),
    );
    if (!allowed.includes('MANAGER')) {
      throw new AppError('WORK_OPERATIONS_REACH_REQUIRED');
    }
    return allowed.includes('EXECUTIVE') ? 'TENANT' : 'REACH';
  }

  private async scopeOf(user: AuthenticatedUser, kind: string): Promise<Scope> {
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
    return { kind, count };
  }

  /**
   * Whole WALL-CLOCK days ending today in the tenant's work-schedule zone (else the
   * tenant zone), cut at that zone's own midnights, so a day is 23, 24 or 25 hours on
   * a daylight-saving change and an overnight shift is not split at UTC midnight. The
   * instants stay UTC; the labels are the zone's calendar dates, which is what the
   * utilization page's date inputs read. Each person's own days inside the window are
   * cut on their schedule zone by the utilization service itself.
   */
  private async healthWindow(tenantId: string, now: Date) {
    const zone = await this.zones.tenantWorkZone(tenantId);
    return workZoneWindow(
      now,
      zone,
      HEALTH_WINDOW_DAYS,
      ALLOCATION_WINDOW_DAYS,
    );
  }

  private thresholds(tenantId: string): Promise<OperationsThresholds> {
    return this.settings.getWorkOperationsThresholds(tenantId);
  }

  // ------------------------------------------------------------- tile plumbing

  private async tile(
    ctx: Ctx,
    input: {
      key: string;
      label: string;
      drill?: TileDrill | null;
      scope?: Scope;
      unit?: DashboardTile['unit'];
      needsAny?: { permissions: string[]; reason: string };
    },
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
      input.needsAny &&
      !input.needsAny.permissions.some((k) =>
        ctx.user.permissionKeys.includes(k),
      )
    ) {
      return { ...base, state: 'UNAVAILABLE', reason: input.needsAny.reason };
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
        `Operations tile ${input.key} could not be read: ${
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

  private workTotal(
    user: AuthenticatedUser,
    filter: Record<string, string | boolean | number>,
  ) {
    return this.items
      .list(user, { ...filter, take: 1 } as never)
      .then((page) => page.total);
  }

  private reachDrill(filter: Record<string, string>): TileDrill {
    return { route: '/work', query: { scope: 'reach', ...filter } };
  }

  // ------------------------------------------------------------- overview

  async overview(user: AuthenticatedUser) {
    const kind = this.assertPeopleReach(user);
    const now = new Date();
    const scope = await this.scopeOf(user, kind);
    const ctx: Ctx = { user, now, asOf: now.toISOString(), scope };
    const tiles = await Promise.all([
      this.approvalDelays(ctx),
      this.blockedWork(ctx),
      this.unassignedWork(ctx),
      this.agedBlockers(ctx),
      this.blockersByCause(ctx),
      this.healthAlertTile(ctx),
    ]);
    return { asOf: ctx.asOf, scope, tiles };
  }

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
    return this.tile(
      ctx,
      {
        key: 'approval_delays',
        label: `Approvals pending over ${AGED_APPROVAL_DAYS} days`,
        scope: { kind: 'APPROVALS_IN_REACH', count: null },
        drill: {
          route: '/approvals',
          query: { status: 'PENDING', submittedBefore },
        },
        needsAny: {
          permissions: keys,
          reason: 'You do not have access to approvals.',
        },
      },
      async () => {
        const aged = await this.approvals.list(ctx.user, {
          status: 'PENDING',
          submittedBefore,
          pageSize: 1,
        });
        // Where the delay sits: one entry per kind of request, each the total of the
        // approvals list with that module filter. Only the module names are read
        // tenant-wide; every count below them goes through the caller's own scope.
        const moduleKeys = await this.prisma.approvalRequest.findMany({
          where: {
            tenantId: ctx.user.tenantId,
            status: 'PENDING',
            submittedAtUtc: { lt: new Date(submittedBefore) },
          },
          distinct: ['moduleKey'],
          select: { moduleKey: true },
          orderBy: { moduleKey: 'asc' },
          take: 50,
        });
        const breakdown: TileBreakdownEntry[] = [];
        for (const { moduleKey } of moduleKeys) {
          const total = (
            await this.approvals.list(ctx.user, {
              status: 'PENDING',
              submittedBefore,
              moduleKey,
              pageSize: 1,
            })
          ).total;
          if (total > 0) {
            breakdown.push({
              key: `module:${moduleKey}`,
              label: enumLabel(moduleKey),
              value: total,
              drill: {
                route: '/approvals',
                query: { status: 'PENDING', submittedBefore, moduleKey },
              },
            });
          }
        }
        return { value: aged.total, breakdown };
      },
    );
  }

  private blockedWork(ctx: Ctx) {
    return this.tile(
      ctx,
      {
        key: 'blocked_work',
        label: 'Work marked blocked',
        drill: this.reachDrill({ status: 'BLOCKED' }),
      },
      async () => ({
        value: await this.workTotal(ctx.user, { status: 'BLOCKED' }),
      }),
    );
  }

  private unassignedWork(ctx: Ctx) {
    return this.tile(
      ctx,
      {
        key: 'unassigned_work',
        label: 'Open work nobody owns',
        drill: this.reachDrill({ open: 'true', unassigned: 'true' }),
      },
      async () => ({
        value: await this.workTotal(ctx.user, { open: true, unassigned: true }),
      }),
    );
  }

  private agedBlockers(ctx: Ctx) {
    const raisedTo = new Date(
      ctx.now.getTime() - AGED_BLOCKER_DAYS * DAY_MS,
    ).toISOString();
    return this.tile(
      ctx,
      {
        key: 'aged_blockers',
        label: `Blockers open over ${AGED_BLOCKER_DAYS} days`,
        drill: {
          route: '/work/blockers',
          query: { status: 'OPEN', raisedTo },
        },
      },
      async () => ({
        value: (
          await this.blockers.list(ctx.user, {
            status: 'OPEN',
            raisedTo,
            take: 1,
          })
        ).total,
      }),
    );
  }

  /**
   * Open blockers by who or what the delay was JUDGED to be down to. UNDETERMINED is
   * shown as its own entry: until a person names a cause, nothing is assumed.
   */
  private blockersByCause(ctx: Ctx) {
    return this.tile(
      ctx,
      {
        key: 'blockers_by_cause',
        label: 'Open blockers by judged cause',
        drill: { route: '/work/blockers', query: { status: 'OPEN' } },
      },
      async () => {
        const total = (
          await this.blockers.list(ctx.user, { status: 'OPEN', take: 1 })
        ).total;
        const breakdown: TileBreakdownEntry[] = [];
        for (const cause of CAUSES) {
          breakdown.push({
            key: `cause:${cause}`,
            label: enumLabel(cause),
            value: (
              await this.blockers.list(ctx.user, {
                status: 'OPEN',
                cause,
                take: 1,
              })
            ).total,
            drill: {
              route: '/work/blockers',
              query: { status: 'OPEN', cause },
            },
          });
        }
        return { value: total, breakdown };
      },
    );
  }

  private healthAlertTile(ctx: Ctx) {
    return this.tile(
      ctx,
      {
        key: 'health_alerts',
        label: 'Workforce health alerts',
        drill: { route: '/work/operations', query: { section: 'alerts' } },
      },
      async () => {
        const result = await this.alerts(ctx.user, ctx.now, {});
        if (result.state === 'UNAVAILABLE') {
          return {
            state: 'UNAVAILABLE' as const,
            reason: result.reason,
          };
        }
        return {
          value: result.alerts.length,
          state: result.state,
          ...(result.reason ? { reason: result.reason } : {}),
          breakdown: (
            ['SUSTAINED_OVERTIME', 'MISSING_TIME', 'OVER_ALLOCATION'] as const
          ).map((rule) => ({
            key: `rule:${rule}`,
            label: enumLabel(rule),
            value: result.alerts.filter((a) => a.rule === rule).length,
            drill: {
              route: '/work/operations',
              query: { section: 'alerts', rule },
            },
          })),
        };
      },
    );
  }

  // ------------------------------------------------------------- health alerts

  async healthAlerts(user: AuthenticatedUser, query: HealthAlertsQueryDto) {
    const now = new Date();
    const result = await this.alerts(user, now, query);
    const kind =
      resolveEffectiveAccessLevel(
        user,
        ENTITY_KEYS.EMPLOYEES,
        SecurityPrivilege.READ,
      ) === 'TENANT'
        ? 'TENANT'
        : 'REACH';
    return {
      asOf: now.toISOString(),
      scope: await this.scopeOf(user, kind),
      ...result,
    };
  }

  /**
   * The alert rules over the people in the caller's reach. The utilization and
   * workload services decide who is covered and what each figure is; this only reads
   * them through the named thresholds.
   */
  private async alerts(
    user: AuthenticatedUser,
    now: Date,
    query: { employeeId?: string; rule?: AlertRule },
  ) {
    const win = await this.healthWindow(user.tenantId, now);
    const thresholds = await this.thresholds(user.tenantId);
    const { from, to } = win;
    const { result, latestEvidenceAt } = await this.utilization.withEvidence(
      user,
      {
        from: from.toISOString(),
        to: to.toISOString(),
        ...(query.employeeId ? { employeeId: query.employeeId } : {}),
      },
    );
    const people = result.people;
    const window = {
      from: win.fromLabel,
      to: win.todayLabel,
      basis: 'WORK_ZONE_DAYS' as const,
      timeZone: win.zone,
      allocationDays: ALLOCATION_WINDOW_DAYS,
    };
    const whole = utilizationStanding({
      people: people.length,
      capacityMinutes: people.reduce((n, p) => n + p.capacityMinutes, 0),
      recognisedMinutes: people.reduce((n, p) => n + p.recognisedMinutes, 0),
      unscheduled: people.filter((p) => p.capacityBasis !== 'SCHEDULE').length,
      truncated: result.truncated,
      latestEvidenceAt: latestEvidenceAt ? new Date(latestEvidenceAt) : null,
      now,
    });
    const empty = {
      window,
      thresholds,
      alerts: [] as Alert[],
      notEvaluated: { noCapacity: 0 },
      truncated: result.truncated,
    };
    if (whole.state === 'UNAVAILABLE') {
      return {
        ...empty,
        state: 'UNAVAILABLE' as TileState,
        reason: whole.reason,
      };
    }

    const load = await this.allocation(
      user,
      win,
      new Set(people.map((p) => p.employeeId)),
    );
    const alerts: Alert[] = [];
    let noCapacity = 0;
    for (const p of people) {
      const standing = utilizationStanding({
        people: 1,
        capacityMinutes: p.capacityMinutes,
        recognisedMinutes: p.recognisedMinutes,
        unscheduled: p.capacityBasis !== 'SCHEDULE' ? 1 : 0,
        truncated: result.truncated,
        latestEvidenceAt: latestEvidenceAt ? new Date(latestEvidenceAt) : null,
        now,
      });
      if (standing.state === 'UNAVAILABLE') noCapacity += 1;
      const facts = {
        capacityMinutes: p.capacityMinutes,
        recognisedMinutes: p.recognisedMinutes,
        missingMinutes: p.missingMinutes,
        overtimeMinutes: p.overtime.overtimeMinutes,
        overtimeDays: p.overtime.overtimeDays,
        overtimePercentOfCapacity: p.overtime.overtimePercentOfCapacity,
      };
      const hits: Array<{
        hit: AlertHit;
        state: TileState;
        reason?: string;
        route: string;
        drillQuery: Record<string, string>;
      }> = [];
      const utilDrill = {
        route: '/work/utilization',
        drillQuery: {
          from: window.from,
          to: window.to,
          employeeId: p.employeeId,
        },
      };
      if (standing.state !== 'UNAVAILABLE') {
        for (const hit of [
          sustainedOvertime(facts, thresholds),
          missingTime(facts, thresholds),
        ]) {
          if (hit) {
            hits.push({
              hit,
              state: standing.state,
              ...(standing.reason ? { reason: standing.reason } : {}),
              ...utilDrill,
            });
          }
        }
      }
      const slot = load.get(p.employeeId);
      if (slot) {
        const over = overAllocation(slot, thresholds);
        if (over) {
          const reasons: string[] = [];
          if (slot.unestimatedItems > 0) {
            reasons.push(
              `${slot.unestimatedItems} open ${slot.unestimatedItems === 1 ? 'item has' : 'items have'} no estimate and ${slot.unestimatedItems === 1 ? 'is' : 'are'} not in this figure.`,
            );
          }
          if (slot.capacityBasis !== 'SCHEDULE') {
            reasons.push('Capacity is partly or wholly assumed.');
          }
          hits.push({
            hit: over,
            state: reasons.length ? 'PARTIAL' : 'OK',
            ...(reasons.length ? { reason: reasons.join(' ') } : {}),
            route: '/work/utilization',
            drillQuery: utilDrill.drillQuery,
          });
        }
      }
      for (const h of hits) {
        if (query.rule && h.hit.rule !== query.rule) continue;
        alerts.push({
          id: `${h.hit.rule}:${p.employeeId}`,
          rule: h.hit.rule,
          employeeId: p.employeeId,
          name: p.name,
          state: h.state,
          ...(h.reason ? { reason: h.reason } : {}),
          evidence: h.hit.evidence,
          threshold: thresholds[h.hit.rule],
          explanation: h.hit.explanation,
          drill: { route: h.route, query: h.drillQuery },
        });
      }
    }
    // By rule then name: alerts are findings about workload, never a ranking of people.
    alerts.sort(
      (a, b) =>
        a.rule.localeCompare(b.rule) ||
        a.name.localeCompare(b.name) ||
        a.employeeId.localeCompare(b.employeeId),
    );
    return {
      ...empty,
      alerts,
      notEvaluated: { noCapacity },
      state: whole.state,
      ...(whole.reason ? { reason: whole.reason } : {}),
    };
  }

  /** Estimated work still to do against net capacity over the days ahead, for the people given. */
  private async allocation(
    user: AuthenticatedUser,
    win: { allocationFrom: Date; allocationTo: Date },
    reach: Set<string>,
  ) {
    const from = win.allocationFrom;
    const to = win.allocationTo;
    const workload = await this.items.workload(user, {
      from: from.toISOString(),
      to: to.toISOString(),
    });
    const out = new Map<
      string,
      {
        openItems: number;
        unestimatedItems: number;
        committedMinutes: number;
        netCapacityMinutes: number;
        loadPercent: number | null;
        capacityBasis: string;
      }
    >();
    for (const p of workload.people as Array<{
      employeeId: string;
      openItems: number;
      unestimatedItems: number;
      committedMinutes: number;
      netCapacityMinutes?: number;
      loadPercent?: number | null;
      capacityBasis?: string;
    }>) {
      // A contributor outside the caller's reach can sit on an item the caller sees;
      // their load is not the caller's to read.
      if (!reach.has(p.employeeId)) continue;
      out.set(p.employeeId, {
        openItems: p.openItems,
        unestimatedItems: p.unestimatedItems,
        committedMinutes: p.committedMinutes,
        netCapacityMinutes: p.netCapacityMinutes ?? 0,
        loadPercent: p.loadPercent ?? null,
        capacityBasis: p.capacityBasis ?? 'SCHEDULE',
      });
    }
    return out;
  }

  // ------------------------------------------------------------- accountability

  /**
   * Who holds what within the caller's reach: overdue work, overdue blockers and the
   * open blockers on each person's work split by the cause a person judged. Rows are
   * in name order; there is no score and no rank. Each figure is the total of a list
   * (its `drill` reproduces it). The `readings` keep underallocation, low recognised
   * output and an external blocker apart, and withhold any that would need a judgement
   * nobody has made.
   */
  async accountability(user: AuthenticatedUser) {
    const kind = this.assertPeopleReach(user);
    const now = new Date();
    const scope = await this.scopeOf(user, kind);
    const win = await this.healthWindow(user.tenantId, now);
    const thresholds = await this.thresholds(user.tenantId);
    const { from, to } = win;
    const { result, latestEvidenceAt } = await this.utilization.withEvidence(
      user,
      { from: from.toISOString(), to: to.toISOString() },
    );
    const all = [...result.people].sort(
      (a, b) =>
        a.name.localeCompare(b.name) ||
        a.employeeId.localeCompare(b.employeeId),
    );
    const people = all.slice(0, ACCOUNTABILITY_ROWS);
    const ids = people.map((p) => p.employeeId);
    const load = await this.allocation(user, win, new Set(ids));

    // Which people can have anything to count at all; a person in none of these sets
    // has nothing open, so their lists are not read one by one.
    const [workOwners, blockerOwners, blockedWorkOwners] = await Promise.all([
      this.prisma.workItem.groupBy({
        by: ['ownerEmployeeId'],
        where: {
          tenantId: user.tenantId,
          archivedAt: null,
          status: { in: [...OPEN_STATUSES] },
          ownerEmployeeId: { in: ids },
        },
      }),
      this.prisma.workItemBlocker.groupBy({
        by: ['ownerEmployeeId'],
        where: {
          tenantId: user.tenantId,
          status: 'OPEN',
          ownerEmployeeId: { in: ids },
        },
      }),
      this.prisma.workItemBlocker.findMany({
        where: {
          tenantId: user.tenantId,
          status: 'OPEN',
          workItem: { ownerEmployeeId: { in: ids } },
        },
        select: { workItem: { select: { ownerEmployeeId: true } } },
        take: 5000,
      }),
    ]);
    const hasWork = new Set(
      workOwners.map((r) => r.ownerEmployeeId).filter((x): x is string => !!x),
    );
    const hasBlockerToClear = new Set(
      blockerOwners
        .map((r) => r.ownerEmployeeId)
        .filter((x): x is string => !!x),
    );
    const hasBlockedWork = new Set(
      blockedWorkOwners
        .map((r) => r.workItem.ownerEmployeeId)
        .filter((x): x is string => !!x),
    );

    const latest = latestEvidenceAt ? new Date(latestEvidenceAt) : null;
    const rows: Array<Record<string, unknown>> = [];
    for (const p of people) {
      const standing = utilizationStanding({
        people: 1,
        capacityMinutes: p.capacityMinutes,
        recognisedMinutes: p.recognisedMinutes,
        unscheduled: p.capacityBasis !== 'SCHEDULE' ? 1 : 0,
        truncated: result.truncated,
        latestEvidenceAt: latest,
        now,
      });
      const overdueWork = hasWork.has(p.employeeId)
        ? (
            await this.items.list(user, {
              ownerEmployeeId: p.employeeId,
              pastDue: true,
              take: 1,
            } as never)
          ).total
        : 0;
      const overdueBlockers = hasBlockerToClear.has(p.employeeId)
        ? (
            await this.blockers.list(user, {
              ownerEmployeeId: p.employeeId,
              overdue: true,
              take: 1,
            })
          ).total
        : 0;
      const causes = emptyCauseCounts();
      let onWorkTotal = 0;
      let onWorkTruncated = false;
      if (hasBlockedWork.has(p.employeeId)) {
        const page = await this.blockers.list(user, {
          workOwnerEmployeeId: p.employeeId,
          status: 'OPEN',
          take: CAUSE_PAGE,
        });
        onWorkTotal = page.total;
        onWorkTruncated = page.total > page.items.length;
        for (const b of page.items) addCause(causes, b.cause);
      }
      const slot = load.get(p.employeeId);
      const readings = readingsFor(
        {
          capacityMinutes: p.capacityMinutes,
          utilizationPercent: p.utilizationPercent,
          loadPercent: slot?.loadPercent ?? null,
          openItems: slot?.openItems ?? 0,
          overdueWork,
          openBlockersOnWork: causes,
          evidence: { state: standing.state, reason: standing.reason },
        },
        thresholds,
      );
      const reasons = [
        ...(standing.reason ? [standing.reason] : []),
        ...(onWorkTruncated
          ? [
              `Only the first ${CAUSE_PAGE} open blockers on this person's work are split by cause.`,
            ]
          : []),
      ];
      rows.push({
        employeeId: p.employeeId,
        name: p.name,
        state:
          onWorkTruncated && standing.state === 'OK'
            ? 'PARTIAL'
            : standing.state,
        ...(reasons.length ? { reason: reasons.join(' ') } : {}),
        overdueWork: {
          value: overdueWork,
          drill: {
            route: '/work',
            query: {
              scope: 'reach',
              pastDue: 'true',
              ownerEmployeeId: p.employeeId,
            },
          },
        },
        overdueBlockers: {
          value: overdueBlockers,
          drill: {
            route: '/work/blockers',
            query: { overdue: 'true', ownerEmployeeId: p.employeeId },
          },
        },
        openBlockersOnWork: {
          value: onWorkTotal,
          drill: {
            route: '/work/blockers',
            query: { status: 'OPEN', workOwnerEmployeeId: p.employeeId },
          },
          byCause: causes,
          causeDrills: Object.fromEntries(
            CAUSES.map((cause) => [
              cause,
              {
                route: '/work/blockers',
                query: {
                  status: 'OPEN',
                  workOwnerEmployeeId: p.employeeId,
                  cause,
                },
              },
            ]),
          ),
        },
        allocation: slot
          ? {
              openItems: slot.openItems,
              unestimatedItems: slot.unestimatedItems,
              committedMinutes: slot.committedMinutes,
              loadPercent: slot.loadPercent,
            }
          : null,
        utilization: {
          percent: p.utilizationPercent,
          capacityBasis: p.capacityBasis,
          drill: {
            route: '/work/utilization',
            query: {
              from: win.fromLabel,
              to: win.todayLabel,
              employeeId: p.employeeId,
            },
          },
        },
        readings,
      });
    }
    const truncated = result.truncated || all.length > ACCOUNTABILITY_ROWS;
    return {
      asOf: now.toISOString(),
      scope,
      ordering: 'NAME' as const,
      window: {
        from: win.fromLabel,
        to: win.todayLabel,
        basis: 'WORK_ZONE_DAYS' as const,
        timeZone: win.zone,
      },
      thresholds,
      state: (truncated ? 'PARTIAL' : 'OK') as TileState,
      ...(truncated
        ? {
            reason:
              `${all.length > ACCOUNTABILITY_ROWS ? `The first ${ACCOUNTABILITY_ROWS} of ${all.length} people are listed. ` : ''}More people are in reach than one report can cover.`.trim(),
          }
        : {}),
      rows,
    };
  }

  // ------------------------------------------------------------- timeline

  /**
   * One person's events, newest first: work assigned to or handed off by them, work
   * they started and completed, blockers raised or resolved on their work. Only work
   * the caller may see appears, and only a person in the caller's reach (their own
   * included) can be read; anyone else is not found. Status changes other than start
   * and completion are not recorded as events, and the response says so.
   */
  async timeline(user: AuthenticatedUser, query: TimelineQueryDto) {
    const own = await this.prisma.employee.findFirst({
      where: { tenantId: user.tenantId, userId: user.userId, isDeleted: false },
      select: { id: true },
    });
    const targetId = query.employeeId ?? own?.id ?? null;
    if (!targetId) {
      throw new NotFoundException('No employee record is linked to you.');
    }
    const scope = employeeScopeWhere(user, SecurityPrivilege.READ);
    const target =
      scope === null
        ? null
        : await this.prisma.employee.findFirst({
            where: {
              AND: [
                { id: targetId, tenantId: user.tenantId, isDeleted: false },
                scope,
              ],
            },
            select: { id: true, firstName: true, lastName: true },
          });
    if (!target) throw new NotFoundException('Employee not found.');

    const now = new Date();
    const to = query.to ? new Date(query.to) : now;
    const from = query.from
      ? new Date(query.from)
      : new Date(to.getTime() - TIMELINE_DEFAULT_DAYS * DAY_MS);
    if (
      !(to > from) ||
      to.getTime() - from.getTime() > TIMELINE_MAX_DAYS * DAY_MS
    ) {
      throw new AppError('WORK_OPERATIONS_PERIOD_INVALID');
    }
    const visible = await this.items.visibilityFilter(user);
    const events: TimelineEvent[] = [];
    let truncated = false;
    if (visible !== null) {
      // A review is a judgement about a person: it appears only for a caller who may
      // read work quality, and only for work the caller can already see.
      const mayReadReviews = user.permissionKeys.includes(
        PERMISSION_KEYS.WORK_QUALITY_READ,
      );
      const [changes, touched, raised, resolved, reviews] = await Promise.all([
        this.prisma.workItemOwnerChange.findMany({
          where: {
            tenantId: user.tenantId,
            createdAt: { gte: from, lt: to },
            OR: [{ toEmployeeId: target.id }, { fromEmployeeId: target.id }],
            workItem: visible,
          },
          select: {
            id: true,
            fromEmployeeId: true,
            toEmployeeId: true,
            createdAt: true,
            workItem: { select: { id: true, title: true } },
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          take: TIMELINE_SOURCE_CAP,
        }),
        this.prisma.workItem.findMany({
          where: {
            tenantId: user.tenantId,
            ownerEmployeeId: target.id,
            AND: [visible],
            OR: [
              { startedAt: { gte: from, lt: to } },
              { completedAt: { gte: from, lt: to } },
            ],
          },
          select: {
            id: true,
            title: true,
            startedAt: true,
            completedAt: true,
          },
          orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
          take: TIMELINE_SOURCE_CAP,
        }),
        this.blockers.list(user, {
          workOwnerEmployeeId: target.id,
          raisedFrom: from.toISOString(),
          raisedTo: to.toISOString(),
          take: 100,
        }),
        this.blockers.list(user, {
          workOwnerEmployeeId: target.id,
          resolvedFrom: from.toISOString(),
          resolvedTo: to.toISOString(),
          take: 100,
        }),
        mayReadReviews
          ? this.prisma.workQualityReview.findMany({
              where: {
                tenantId: user.tenantId,
                subjectEmployeeId: target.id,
                status: 'REVIEWED',
                outcome: { not: null },
                reviewedAt: { gte: from, lt: to },
                workItem: visible,
              },
              select: {
                id: true,
                outcome: true,
                reviewedAt: true,
                workItem: { select: { id: true, title: true } },
              },
              orderBy: [{ reviewedAt: 'desc' }, { id: 'asc' }],
              take: TIMELINE_SOURCE_CAP,
            })
          : Promise.resolve([]),
      ]);
      truncated =
        changes.length >= TIMELINE_SOURCE_CAP ||
        touched.length >= TIMELINE_SOURCE_CAP ||
        reviews.length >= TIMELINE_SOURCE_CAP ||
        raised.total > raised.items.length ||
        resolved.total > resolved.items.length;
      for (const c of changes) {
        if (c.toEmployeeId === target.id) {
          events.push({
            key: `assigned:${c.id}`,
            kind: 'WORK_ASSIGNED',
            at: c.createdAt.toISOString(),
            workItemId: c.workItem.id,
            title: c.workItem.title,
            blockerId: null,
          });
        }
        if (c.fromEmployeeId === target.id) {
          events.push({
            key: `handoff:${c.id}`,
            kind: 'WORK_HANDED_OFF',
            at: c.createdAt.toISOString(),
            workItemId: c.workItem.id,
            title: c.workItem.title,
            blockerId: null,
          });
        }
      }
      for (const w of touched) {
        if (w.startedAt && w.startedAt >= from && w.startedAt < to) {
          events.push({
            key: `started:${w.id}`,
            kind: 'WORK_STARTED',
            at: w.startedAt.toISOString(),
            workItemId: w.id,
            title: w.title,
            blockerId: null,
          });
        }
        if (w.completedAt && w.completedAt >= from && w.completedAt < to) {
          events.push({
            key: `completed:${w.id}`,
            kind: 'WORK_COMPLETED',
            at: w.completedAt.toISOString(),
            workItemId: w.id,
            title: w.title,
            blockerId: null,
          });
        }
      }
      for (const r of reviews) {
        const kind = reviewEventKind(r.outcome);
        if (!kind || !r.reviewedAt) continue;
        events.push({
          key: `review:${r.id}`,
          kind,
          at: r.reviewedAt.toISOString(),
          workItemId: r.workItem.id,
          title: r.workItem.title,
          blockerId: null,
          reviewId: r.id,
        });
      }
      for (const b of raised.items) {
        events.push({
          key: `raised:${b.id}`,
          kind: 'BLOCKER_RAISED',
          at: new Date(b.raisedAt).toISOString(),
          workItemId: b.workItemId,
          title: b.workItemTitle ?? null,
          blockerId: b.id,
        });
      }
      for (const b of resolved.items) {
        if (!b.resolvedAt) continue;
        events.push({
          key: `resolved:${b.id}`,
          kind: 'BLOCKER_RESOLVED',
          at: new Date(b.resolvedAt).toISOString(),
          workItemId: b.workItemId,
          title: b.workItemTitle ?? null,
          blockerId: b.id,
        });
      }
    }
    const ordered = orderTimeline(events);
    const take = query.take ?? 100;
    return {
      asOf: now.toISOString(),
      employee: {
        id: target.id,
        name: `${target.firstName} ${target.lastName}`.trim(),
        isSelf: target.id === own?.id,
      },
      period: { from: from.toISOString(), to: to.toISOString() },
      state: (truncated ? 'PARTIAL' : 'OK') as TileState,
      ...(truncated
        ? { reason: 'More events exist than one read can carry.' }
        : {}),
      total: ordered.length,
      events: ordered.slice(0, take),
      // Said plainly rather than implied by silence.
      notRecorded: [
        'STATUS_CHANGES_OTHER_THAN_START_AND_COMPLETION',
        ...(user.permissionKeys.includes(PERMISSION_KEYS.WORK_QUALITY_READ)
          ? []
          : ['REVIEW_OUTCOMES_NEED_WORK_QUALITY_READ']),
      ],
    };
  }

  // ------------------------------------------------------------- forecast

  /**
   * Delivery forecast per project with open work in reach (Enterprise: it reads the
   * work-intelligence planning forecast, which stays the one formula). A range with
   * its assumptions, set beside the project's planned end; without estimates or
   * capacity it is UNAVAILABLE with the reason, never a date.
   */
  async forecast(user: AuthenticatedUser) {
    const now = new Date();
    const visible = await this.items.visibilityFilter(user);
    const grouped =
      visible === null
        ? []
        : await this.prisma.workItem.groupBy({
            by: ['projectId'],
            where: {
              tenantId: user.tenantId,
              archivedAt: null,
              projectId: { not: null },
              status: { in: [...OPEN_STATUSES] },
              kind: { not: 'MILESTONE' },
              AND: [visible],
            },
            orderBy: { projectId: 'asc' },
            take: FORECAST_PROJECTS + 1,
          });
    const ids = grouped
      .map((g) => g.projectId)
      .filter((x): x is string => !!x)
      .slice(0, FORECAST_PROJECTS);
    const projects = ids.length
      ? await this.prisma.project.findMany({
          where: { tenantId: user.tenantId, id: { in: ids } },
          select: { id: true, name: true, endDate: true },
        })
      : [];
    const meta = new Map(projects.map((p) => [p.id, p]));
    const rows: Array<
      { projectName: string; projectId: string } & Record<string, unknown>
    > = [];
    let unreadable = 0;
    for (const id of ids) {
      let f: Awaited<ReturnType<WorkPlanningService['forecast']>>;
      try {
        f = await this.planning.forecast(user, id, {});
      } catch {
        // Not a project this caller may read: it is left out, and counted.
        unreadable += 1;
        continue;
      }
      const end = meta.get(id)?.endDate
        ? utcDate(meta.get(id)!.endDate!)
        : null;
      const available = f.forecast.available;
      const earliest = f.forecast.available ? f.forecast.earliestDate : null;
      const likely = f.forecast.available ? f.forecast.likelyDate : null;
      let againstPlan:
        | 'NO_PLANNED_END'
        | 'PAST_PLANNED_END_AT_FULL_CAPACITY'
        | 'PAST_PLANNED_END_AT_OBSERVED_PACE'
        | 'WITHIN_PLANNED_END'
        | null = null;
      if (available) {
        if (!end) againstPlan = 'NO_PLANNED_END';
        else if (earliest && earliest > end) {
          againstPlan = 'PAST_PLANNED_END_AT_FULL_CAPACITY';
        } else if (likely && likely > end) {
          againstPlan = 'PAST_PLANNED_END_AT_OBSERVED_PACE';
        } else againstPlan = 'WITHIN_PLANNED_END';
      }
      rows.push({
        projectId: id,
        projectName: meta.get(id)?.name ?? '',
        plannedEnd: end,
        openItems: f.openItems,
        unestimatedItems: f.unestimatedItems,
        blockedRemainingMinutes: f.blockedRemainingMinutes,
        remainingMinutes: f.remainingMinutes,
        forecast: f.forecast,
        assumptions: f.assumptions,
        againstPlan,
        state: (!available
          ? 'UNAVAILABLE'
          : f.truncated || f.unestimatedItems > 0
            ? 'PARTIAL'
            : 'OK') as TileState,
        ...(!available
          ? { reason: 'There are no estimates or capacity to forecast from.' }
          : f.unestimatedItems > 0
            ? {
                reason: `${f.unestimatedItems} open ${f.unestimatedItems === 1 ? 'item has' : 'items have'} no estimate and ${f.unestimatedItems === 1 ? 'is' : 'are'} left out.`,
              }
            : {}),
        drill: { route: '/work/planning', query: { projectId: id } },
      });
    }
    rows.sort(
      (a, b) =>
        a.projectName.localeCompare(b.projectName) ||
        a.projectId.localeCompare(b.projectId),
    );
    return {
      asOf: now.toISOString(),
      ordering: 'NAME' as const,
      state: (grouped.length > FORECAST_PROJECTS
        ? 'PARTIAL'
        : 'OK') as TileState,
      ...(grouped.length > FORECAST_PROJECTS
        ? {
            reason: `Only the first ${FORECAST_PROJECTS} projects with open work are forecast.`,
          }
        : {}),
      unreadableProjects: unreadable,
      projects: rows,
    };
  }
}

type Alert = {
  id: string;
  rule: AlertRule;
  employeeId: string;
  name: string;
  state: TileState;
  reason?: string;
  evidence: Record<string, number | string | null>;
  threshold: OperationsThresholds[AlertRule];
  explanation: string;
  drill: TileDrill;
};
