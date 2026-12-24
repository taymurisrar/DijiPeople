import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, SecurityAccessLevel, SecurityPrivilege } from '@prisma/client';
import { ENTITY_KEYS } from '../../common/constants/rbac-matrix';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { resolveEffectiveAccessLevel } from '../../common/security/rbac-query-scope';
import { ProjectsService } from '../projects/projects.service';
import { scoreOvertimePolicy } from '../time-payroll/overtime-policy-resolver.service';
import { loadCalendarFacts } from '../work-items/work-calendar';
import {
  loadScheduleFacts,
  netCapacity,
} from '../work-items/work-schedule-capacity';
import type { LaborCostQueryDto } from './dto/work-intelligence.dto';
import { costOf, marginOf, type RateWindow } from './labor-rate-math';
import { reconcileEvidence } from './utilization-math';
import {
  capBucket,
  capMinutes,
  premiumForDay,
  windowHoldsWholeBuckets,
  type DayKind,
} from './overtime-premium-math';
import { computeOvertime, moneyBudget } from './work-planning-math';
import { periodBounds } from './retainer-math';
import { WorkRetainersService } from './work-retainers.service';
import {
  personDayStart,
  personZone,
  WorkZoneService,
} from './work-zone.service';
import { zoneDayKey } from './work-zone';
import { loadEvidence } from './work-evidence.loader';
import { parsePeriod } from './work-utilization.service';

/*
 * DP-MASTER WP-15.S1 (M08). Internal labor cost, billable value and margin of one
 * project over a period.
 *
 * Cost = recognised, non-overlapping minutes x the COST rate in force on each day,
 * day by day. A person-day with no rate in force is reported as unrated minutes and
 * is never costed at zero. Billable value uses only approved timesheet minutes whose
 * entry is flagged billable (a contribution entry carries no billable flag, so it is
 * never invented into billable time) at the BILLABLE rate of the day. Currencies are
 * never added together: every total is per currency, and a margin exists for a
 * currency only when both its cost and its value do.
 *
 * Overlap is reconciled across ALL of a person's evidence before any of it is
 * attributed to the project, so a minute booked to two projects is costed once.
 * The response is a project aggregate: it carries no per-person rate or cost.
 */
const MAX_PERIOD_DAYS = 366;
const day10 = (d: Date) => d.toISOString().slice(0, 10);

@Injectable()
export class WorkLaborCostService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly zones: WorkZoneService,
    private readonly retainers: WorkRetainersService,
  ) {}

  /**
   * project-costs.read held tenant-wide (the CEO and the administrators) reaches any
   * project of the tenant, so the role needs no separate projects privilege to read a
   * project's cost (ADR-0033). A narrower grant is still held to the caller's own
   * reach on projects: 404 for a project outside it. A cross-tenant id is 404 either way.
   */
  private async resolveProject(user: AuthenticatedUser, projectId: string) {
    const level = resolveEffectiveAccessLevel(
      user,
      ENTITY_KEYS.PROJECT_COSTS,
      SecurityPrivilege.READ,
    );
    if (level !== SecurityAccessLevel.TENANT) {
      return this.projects.findByIdForUser(user, projectId);
    }
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, tenantId: user.tenantId },
      select: { name: true },
    });
    if (!project) throw new NotFoundException('Project was not found.');
    return project;
  }

  async project(
    user: AuthenticatedUser,
    projectId: string,
    query: LaborCostQueryDto,
  ) {
    const period = parsePeriod(query.from, query.to, MAX_PERIOD_DAYS);
    const project = await this.resolveProject(user, projectId);
    const tenantId = user.tenantId;

    const dayStart = new Date(
      Date.UTC(
        period.from.getUTCFullYear(),
        period.from.getUTCMonth(),
        period.from.getUTCDate(),
      ),
    );
    const [entries, contributions] = await Promise.all([
      this.prisma.timesheetEntry.findMany({
        where: {
          tenantId,
          projectId,
          approvalStatus: 'APPROVED',
          OR: [
            { date: { gte: dayStart, lt: period.to } },
            { startTime: { lt: period.to }, endTime: { gt: period.from } },
          ],
        },
        select: { employeeId: true },
        distinct: ['employeeId'],
        take: 2000,
      }),
      this.prisma.contributionEntry.findMany({
        where: {
          tenantId,
          state: 'ACTIVE',
          measure: 'INTERVAL',
          verification: 'VERIFIED',
          workItem: { projectId, tenantId },
          startsAt: { lt: period.to },
          endsAt: { gt: period.from },
        },
        select: { employeeId: true },
        distinct: ['employeeId'],
        take: 2000,
      }),
    ]);
    const people = [
      ...new Set([
        ...entries.map((e) => e.employeeId),
        ...contributions.map((c) => c.employeeId),
      ]),
    ];

    const { byEmployee, truncated } = await loadEvidence(
      this.prisma,
      tenantId,
      people,
      period.from,
      period.to,
    );

    // WP-15.S2 residual 3. Overtime premium applies only where the tenant has an
    // active OvertimePolicy; with none, nothing below differs from WP-15.S1 (days are
    // still UTC days and no premium is read or computed).
    const policies = await this.prisma.overtimePolicy.findMany({
      where: {
        tenantId,
        isActive: true,
        effectiveFrom: { lt: period.to },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: dayStart } }],
      },
      select: {
        employeeLevelId: true,
        businessUnitId: true,
        rateMultiplier: true,
        normalOtMultiplier: true,
        weekendOtMultiplier: true,
        holidayOtMultiplier: true,
        nightOtMultiplier: true,
        minimumOtMinutes: true,
        maximumOtHours: true,
        roundToMinutes: true,
        calculationPeriod: true,
        effectiveFrom: true,
        effectiveTo: true,
      },
      take: 200,
    });
    const premium = policies.length
      ? await this.premiumFacts(tenantId, people, period)
      : null;
    const premiumEquivalent = new Map<string, Record<string, Prisma.Decimal>>();
    let premiumAppliedMinutes = new Prisma.Decimal(0);
    // A weekly or monthly cap is counted only over the days this window holds.
    let capWindowPartial = false;

    const costMinutes = new Map<string, Record<string, number>>();
    const billableMinutes = new Map<string, Record<string, number>>();
    let recognised = 0;
    let billable = 0;
    for (const id of people) {
      const person = byEmployee.get(id)!;
      const zone = premium
        ? personZone(premium.schedules, id, period.from, premium.tenantZone)
        : 'UTC';
      const reconciliation = reconcileEvidence({
        from: period.from,
        to: period.to,
        timesheet: person.approvedTimesheet,
        contributions: person.verifiedContributions,
        ...(premium
          ? {
              timeZone: zone,
              dayStartMinutes: personDayStart(
                premium.schedules,
                id,
                period.from,
              ),
            }
          : {}),
      });
      if (premium) {
        const own = premium.employees.get(id);
        const net = netCapacity({
          from: period.from,
          to: period.to,
          employeeId: id,
          schedule: premium.schedules.get(id),
          calendar: premium.calendar,
        });
        const overtime = computeOvertime({
          recognisedByDay: reconciliation.byDay,
          netByDay: net.netByDay,
          netCapacityMinutes: net.netMinutes,
        });
        const projectByDay: Record<string, number> = {};
        for (const r of reconciliation.rows) {
          if (r.projectId !== projectId) continue;
          for (const [d, m] of Object.entries(r.countedByDay)) {
            projectByDay[d] = (projectByDay[d] ?? 0) + m;
          }
        }
        if (own?.overtimeEligible) {
          // Premium minutes already paid per cap bucket, so a cap spans days and the
          // days are walked in order whether or not this project worked on them.
          const usedInBucket = new Map<string, number>();
          for (const [d, o] of Object.entries(overtime.byDay)) {
            const projectMinutes = projectByDay[d] ?? 0;
            const policy = policies
              .filter(
                (p) =>
                  day10(p.effectiveFrom) <= d &&
                  (!p.effectiveTo || day10(p.effectiveTo) >= d),
              )
              .map((p) => ({ p, score: scoreOvertimePolicy(p, own) }))
              .filter((x) => x.score > 0)
              .sort((a, b) => b.score - a.score)[0]?.p;
            const attendance = premium.attendance.get(`${id}|${d}`);
            if (!policy || !attendance) continue;
            const dayKind: DayKind = attendance.isHoliday
              ? 'HOLIDAY'
              : net.netByDay[d] === undefined
                ? 'WEEKEND'
                : attendance.isNightShift
                  ? 'NIGHT'
                  : 'NORMAL';
            const bucket = capBucket(d, policy.calculationPeriod);
            if (
              capMinutes(policy) !== null &&
              !windowHoldsWholeBuckets(
                day10(period.from),
                day10(period.to),
                policy.calculationPeriod,
              )
            ) {
              capWindowPartial = true;
            }
            const result = premiumForDay({
              overtimeMinutes: o.overtimeMinutes,
              approvedOvertimeMinutes: attendance.approvedOvertimeMinutes,
              projectMinutes,
              personRecognisedMinutes: o.recognisedMinutes,
              policy,
              dayKind,
              usedInBucketMinutes: usedInBucket.get(bucket) ?? 0,
            });
            usedInBucket.set(
              bucket,
              (usedInBucket.get(bucket) ?? 0) + result.eligibleMinutes,
            );
            if (result.extraEquivalentMinutes.gt(0)) {
              const byDay = premiumEquivalent.get(id) ?? {};
              byDay[d] = (byDay[d] ?? new Prisma.Decimal(0)).plus(
                result.extraEquivalentMinutes,
              );
              premiumEquivalent.set(id, byDay);
              premiumAppliedMinutes = premiumAppliedMinutes.plus(
                result.appliedMinutes,
              );
            }
          }
        }
      }
      const cost: Record<string, number> = {};
      const value: Record<string, number> = {};
      for (const row of reconciliation.rows) {
        if (row.projectId !== projectId) continue;
        for (const [dayKey, minutes] of Object.entries(row.countedByDay)) {
          cost[dayKey] = (cost[dayKey] ?? 0) + minutes;
          recognised += minutes;
          if (row.kind === 'TIMESHEET' && row.billable) {
            value[dayKey] = (value[dayKey] ?? 0) + minutes;
            billable += minutes;
          }
        }
      }
      costMinutes.set(id, cost);
      billableMinutes.set(id, value);
    }

    const rateRows = people.length
      ? await this.prisma.laborRate.findMany({
          where: {
            tenantId,
            employeeId: { in: people },
            effectiveFrom: { lt: period.to },
            OR: [{ effectiveTo: null }, { effectiveTo: { gte: dayStart } }],
          },
          select: {
            employeeId: true,
            kind: true,
            amount: true,
            currency: true,
            effectiveFrom: true,
            effectiveTo: true,
          },
          take: 10_000,
        })
      : [];
    const ratesFor = (kind: 'COST' | 'BILLABLE') => {
      const map = new Map<string, RateWindow[]>();
      for (const rate of rateRows.filter((r) => r.kind === kind)) {
        const list = map.get(rate.employeeId) ?? [];
        list.push({
          amount: rate.amount,
          currency: rate.currency,
          effectiveFrom: rate.effectiveFrom.toISOString().slice(0, 10),
          effectiveTo: rate.effectiveTo
            ? rate.effectiveTo.toISOString().slice(0, 10)
            : null,
        });
        map.set(rate.employeeId, list);
      }
      return map;
    };

    const cost = costOf(
      costMinutes,
      ratesFor('COST'),
      premium ? premiumEquivalent : undefined,
    );
    const value = costOf(billableMinutes, ratesFor('BILLABLE'));
    // WP-15.S2: the project's own money budgets (already authorised above), tenant-scoped.
    const budgets = await this.prisma.project.findFirst({
      where: { id: projectId, tenantId },
      select: {
        costBudgetAmount: true,
        budgetAmount: true,
        budgetCurrencyCode: true,
        currencyCode: true,
      },
    });
    const budgetCurrency =
      budgets?.budgetCurrencyCode ?? budgets?.currencyCode ?? null;

    return {
      projectId,
      projectName: project.name,
      period: {
        from: period.from.toISOString(),
        to: period.to.toISOString(),
      },
      people: people.length,
      recognisedMinutes: recognised,
      cost: {
        // Minutes on person-days with no COST rate in force; never costed at zero.
        unratedMinutes: cost.unratedMinutes,
        // Includes the overtime premium increment when a policy applied (below).
        byCurrency: cost.byCurrency,
        // WP-15.S2: base minutes are costed once; only the increment is added here.
        overtimePremium: {
          applied: cost.overtimePremium.length > 0,
          policyConfigured: policies.length > 0,
          appliedMinutes: Number(premiumAppliedMinutes.toFixed(2)),
          byCurrency: cost.overtimePremium,
          basis: 'ELIGIBLE_APPROVED_OVERTIME_ONLY_INCREMENT_OVER_BASE_RATE',
          // True when a weekly or monthly cap was counted over a window that does not
          // hold the whole week or month, so earlier or later days were not seen.
          capWindowPartial,
        },
      },
      billable: {
        basis: 'APPROVED_TIMESHEET_BILLABLE_FLAG',
        minutes: billable,
        unratedMinutes: value.unratedMinutes,
        byCurrency: value.byCurrency,
      },
      // One line per currency; margin is null where either side is missing.
      margin: marginOf(cost.byCurrency, value.byCurrency),
      // Internal cost against the cost budget; billable value against the price
      // budget. Neither converts currency, and a cost with unrated minutes is a floor.
      budget: {
        cost: moneyBudget(
          budgets?.costBudgetAmount ?? null,
          budgetCurrency,
          cost.byCurrency,
          cost.unratedMinutes,
        ),
        billableValue: moneyBudget(
          budgets?.budgetAmount ?? null,
          budgetCurrency,
          value.byCurrency,
          value.unratedMinutes,
        ),
      },
      truncated,
    };
  }

  /** Everything the premium needs, loaded once for the people on the project. */
  private async premiumFacts(
    tenantId: string,
    people: string[],
    period: { from: Date; to: Date },
  ) {
    const [tenantZone, calendar, schedules, employees, days] =
      await Promise.all([
        this.zones.tenantZone(tenantId),
        loadCalendarFacts(
          this.prisma,
          tenantId,
          people,
          period.from,
          period.to,
        ),
        loadScheduleFacts(
          this.prisma,
          tenantId,
          people,
          period.from,
          period.to,
        ),
        this.prisma.employee.findMany({
          where: { tenantId, id: { in: people } },
          select: {
            id: true,
            employeeLevelId: true,
            businessUnitId: true,
            employmentTypeRef: { select: { overtimeEligible: true } },
          },
          take: 2000,
        }),
        this.prisma.attendanceDay.findMany({
          where: {
            tenantId,
            employeeId: { in: people },
            attendanceDate: { gte: period.from, lt: period.to },
            approvedOvertimeMinutes: { gt: 0 },
          },
          select: {
            employeeId: true,
            attendanceDate: true,
            approvedOvertimeMinutes: true,
            isHoliday: true,
            shiftTemplate: { select: { isNightShift: true } },
          },
          take: 20_000,
        }),
      ]);
    return {
      tenantZone,
      calendar,
      schedules,
      employees: new Map(
        employees.map((e) => [
          e.id,
          {
            employeeLevelId: e.employeeLevelId,
            businessUnitId: e.businessUnitId,
            overtimeEligible: e.employmentTypeRef?.overtimeEligible === true,
          },
        ]),
      ),
      attendance: new Map(
        days.map((d) => [
          `${d.employeeId}|${d.attendanceDate.toISOString().slice(0, 10)}`,
          {
            approvedOvertimeMinutes: d.approvedOvertimeMinutes,
            isHoliday: d.isHoliday,
            isNightShift: d.shiftTemplate?.isNightShift === true,
          },
        ]),
      ),
    };
  }

  /**
   * WP-15.S2 residual 2: money consumed against the retainer's allocated value for
   * the period holding `asOf`. Enterprise and project-costs.read only; the value and
   * the billable figures it is compared with come from the same costing as project().
   */
  async retainerValue(
    user: AuthenticatedUser,
    projectId: string,
    asOf?: string,
  ) {
    await this.resolveProject(user, projectId);
    const zone = await this.zones.tenantWorkZone(user.tenantId);
    const label = asOf ?? zoneDayKey(Date.now(), zone);
    const { retainer, period } = await this.retainers.resolvePeriod(
      user.tenantId,
      projectId,
      label,
    );
    if (!retainer || !period) {
      return {
        projectId,
        value: {
          available: false as const,
          reason: 'UNAVAILABLE_NO_RETAINER' as const,
        },
      };
    }
    const costed = await this.project(user, projectId, {
      from: period.startsAt.toISOString(),
      to: period.endsAt.toISOString(),
    });
    const bounds = periodBounds(
      retainer.anchorDate.toISOString().slice(0, 10),
      retainer.intervalMonths,
      period.index,
    );
    return {
      projectId,
      period: { startsOn: bounds.startLabel, endsBefore: bounds.endLabel },
      value: moneyBudget(
        retainer.allocatedValue,
        retainer.currency,
        costed.billable.byCurrency,
        costed.billable.unratedMinutes,
      ),
      basis:
        'BILLABLE_VALUE_OF_APPROVED_BILLABLE_TIMESHEET_AT_THE_BILLABLE_RATE',
    };
  }
}
