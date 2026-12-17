import { Injectable, NotFoundException } from '@nestjs/common';
import { SecurityAccessLevel, SecurityPrivilege } from '@prisma/client';
import { ENTITY_KEYS } from '../../common/constants/rbac-matrix';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { resolveEffectiveAccessLevel } from '../../common/security/rbac-query-scope';
import { ProjectsService } from '../projects/projects.service';
import type { LaborCostQueryDto } from './dto/work-intelligence.dto';
import { costOf, marginOf, type RateWindow } from './labor-rate-math';
import { reconcileEvidence } from './utilization-math';
import { moneyBudget } from './work-planning-math';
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

@Injectable()
export class WorkLaborCostService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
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

    const costMinutes = new Map<string, Record<string, number>>();
    const billableMinutes = new Map<string, Record<string, number>>();
    let recognised = 0;
    let billable = 0;
    for (const id of people) {
      const person = byEmployee.get(id)!;
      const reconciliation = reconcileEvidence({
        from: period.from,
        to: period.to,
        timesheet: person.approvedTimesheet,
        contributions: person.verifiedContributions,
      });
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

    const cost = costOf(costMinutes, ratesFor('COST'));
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
        byCurrency: cost.byCurrency,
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
}
