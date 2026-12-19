import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { SecurityAccessLevel, SecurityPrivilege } from '@prisma/client';
import { ENTITY_KEYS } from '../../common/constants/rbac-matrix';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { resolveEffectiveAccessLevel } from '../../common/security/rbac-query-scope';
import { loadCalendarFacts } from '../work-items/work-calendar';
import { loadScheduleFacts } from '../work-items/work-schedule-capacity';
import { capacityNetOfDowntime } from '../work-items/work-downtime-capacity';
import { loadOutageIntervals } from '../work-items/work-downtime-intervals';
import { ProjectsService } from '../projects/projects.service';
import type {
  ProjectBudgetQueryDto,
  ProjectForecastQueryDto,
} from './dto/work-intelligence.dto';
import { reconcileEvidence } from './utilization-math';
import { loadEvidence } from './work-evidence.loader';
import {
  computeBillable,
  focusFactorOf,
  forecastDelivery,
  hoursBudget,
  parseSkills,
  skillCoverage,
} from './work-planning-math';
import {
  personDayStart,
  personZone,
  WorkZoneService,
} from './work-zone.service';
import {
  labelAsDate,
  shiftLabel,
  zoneDayKey,
  zonedMidnight,
} from './work-zone';

/*
 * DP-MASTER WP-15.S2. Project budget burn (hours) and the delivery forecast, both on
 * the reconciled foundation of WP-15.S1: minutes are recognised once however many
 * sources evidence them, capacity is the person's own net schedule, and a missing
 * denominator is Unavailable with a reason, never zero.
 *
 * Neither figure here is money. Cost, billable value and the money budgets live behind
 * project-costs.read in WorkLaborCostService (ADR-0033); nothing in this file reads a
 * rate. The caller is held to the projects privilege and to their own reach on
 * projects, so a project outside it is a 404. Both figures aggregate other people's
 * time, so the caller must also reach people beyond themselves (an EMPLOYEES read
 * level above SELF): an employee assigned to a project reads the project, not the
 * burn of everyone else's hours on it.
 */
const MAX_BUDGET_WINDOW_DAYS = 1100;
const DEFAULT_HORIZON_DAYS = 120;
const MAX_HORIZON_DAYS = 366;
const HISTORY_DAYS = 28;
const DAY = 86_400_000;
const OPEN_STATUSES = ['OPEN', 'IN_PROGRESS', 'BLOCKED', 'IN_REVIEW'] as const;
const PEOPLE_LIMIT = 200;
const ITEM_LIMIT = 5_000;

function problem(code: string, message: string): never {
  throw new BadRequestException({ code, message });
}

function utcDay(ms: number): number {
  return Math.floor(ms / DAY) * DAY;
}

/** Aggregating other people's time needs a reach on people wider than one's own. */
export function assertPeopleReach(user: AuthenticatedUser) {
  const level = resolveEffectiveAccessLevel(
    user,
    ENTITY_KEYS.EMPLOYEES,
    SecurityPrivilege.READ,
  );
  if (
    level === SecurityAccessLevel.NONE ||
    level === SecurityAccessLevel.SELF
  ) {
    throw new ForbiddenException({
      code: 'WORK_PLANNING_PEOPLE_REACH_REQUIRED',
      message: 'Project figures aggregate the time of other people.',
    });
  }
}

@Injectable()
export class WorkPlanningService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly zones: WorkZoneService,
  ) {}

  /**
   * Hours consumed against the project's budget hours, and how much of it is
   * billable. With no window given the project's whole life is read (its start
   * date, else its earliest approved time, up to now). A window that is given is
   * compared with the same budget: for a RETAINER that is the allowance for that
   * window, and the response says so rather than pretending a period exists.
   */
  async budget(
    user: AuthenticatedUser,
    projectId: string,
    query: ProjectBudgetQueryDto,
  ) {
    assertPeopleReach(user);
    const project = await this.projects.findByIdForUser(user, projectId);
    const tenantId = user.tenantId;
    const row = await this.prisma.project.findFirst({
      where: { id: projectId, tenantId },
      select: {
        name: true,
        billingType: true,
        budgetHours: true,
        startDate: true,
      },
    });
    if (!row) problem('WORK_PLANNING_PROJECT_NOT_FOUND', 'Project not found.');

    const explicit = !!(query.from && query.to);
    if (!!query.from !== !!query.to) {
      problem(
        'WORK_PLANNING_PERIOD_INVALID',
        'Give both ends of the window, or neither.',
      );
    }
    let from: Date;
    let capped = false;
    const to = query.to ? new Date(query.to) : new Date();
    if (query.from) {
      from = new Date(query.from);
    } else {
      // BUG-QA: an old project, or one not yet started, must not turn the default
      // life-to-date read into a 400. Start at the earliest of the project's start and
      // its first approved time, never after the day before 'to', never further back
      // than the longest window the API reads.
      const earliest = await this.prisma.timesheetEntry.aggregate({
        where: { tenantId, projectId, approvalStatus: 'APPROVED' },
        _min: { date: true },
      });
      const known = [row.startDate, earliest._min.date]
        .filter((d): d is Date => d !== null)
        .map((d) => utcDay(d.getTime()));
      let start = known.length ? Math.min(...known) : to.getTime() - DAY;
      start = Math.min(start, utcDay(to.getTime() - DAY));
      const floor = utcDay(to.getTime() - MAX_BUDGET_WINDOW_DAYS * DAY) + DAY;
      if (start < floor) {
        start = floor;
        capped = true;
      }
      from = new Date(start);
    }
    if (!(to > from)) {
      problem('WORK_PLANNING_PERIOD_INVALID', 'The window is empty.');
    }
    if (to.getTime() - from.getTime() > MAX_BUDGET_WINDOW_DAYS * DAY) {
      problem(
        'WORK_PLANNING_PERIOD_INVALID',
        `A window covers at most ${MAX_BUDGET_WINDOW_DAYS} days.`,
      );
    }

    const people = await this.peopleOnProject(tenantId, projectId, from, to);
    const { byEmployee, truncated } = await loadEvidence(
      this.prisma,
      tenantId,
      people,
      from,
      to,
    );
    let consumed = 0;
    const rows: ReturnType<typeof reconcileEvidence>['rows'] = [];
    for (const id of people) {
      const person = byEmployee.get(id)!;
      const reconciliation = reconcileEvidence({
        from,
        to,
        timesheet: person.approvedTimesheet,
        contributions: person.verifiedContributions,
      });
      for (const r of reconciliation.rows) {
        if (r.projectId !== projectId) continue;
        rows.push(r);
        consumed += r.countedMinutes;
      }
    }

    const billable = computeBillable(rows, projectId);
    return {
      projectId,
      projectName: project.name,
      billingType: row.billingType,
      window: {
        from: from.toISOString(),
        to: to.toISOString(),
        basis: explicit
          ? 'REQUESTED_WINDOW'
          : capped
            ? 'PROJECT_LIFE_TO_DATE_CAPPED_AT_LONGEST_WINDOW'
            : 'PROJECT_LIFE_TO_DATE',
      },
      // A retainer's period is not modelled: a requested window is read as the
      // allowance period, and the response says that is what it did.
      budgetBasis:
        row.billingType === 'RETAINER' && explicit
          ? 'BUDGET_HOURS_TAKEN_AS_ALLOWANCE_FOR_THE_WINDOW'
          : explicit
            ? 'WINDOW_CONSUMPTION_AGAINST_TOTAL_BUDGET_HOURS'
            : 'LIFE_TO_DATE_CONSUMPTION_AGAINST_TOTAL_BUDGET_HOURS',
      people: people.length,
      hours: hoursBudget(
        row.budgetHours === null ? null : Number(row.budgetHours),
        consumed,
      ),
      billable,
      truncated,
    };
  }

  /**
   * When the estimated work still open on a project fits the net capacity of the
   * people it is assigned to. A range, never a point: the earliest date assumes every
   * net minute is used on this work; the likely date applies each person's own
   * recognised-to-capacity pace over the last four weeks. Items nobody estimated are
   * counted and left out, never guessed, and blocked work is reported beside.
   */
  async forecast(
    user: AuthenticatedUser,
    projectId: string,
    query: ProjectForecastQueryDto,
  ) {
    assertPeopleReach(user);
    const project = await this.projects.findByIdForUser(user, projectId);
    const tenantId = user.tenantId;
    const horizonDays = query.horizonDays ?? DEFAULT_HORIZON_DAYS;
    if (horizonDays > MAX_HORIZON_DAYS) {
      problem(
        'WORK_PLANNING_PERIOD_INVALID',
        `A horizon covers at most ${MAX_HORIZON_DAYS} days.`,
      );
    }
    const asOf = query.asOf ? new Date(query.asOf) : new Date();
    // WP-15.S2: "tomorrow" is the next day on the TENANT's wall clock, not the next
    // UTC day. The capacity loop counts calendar labels, so the window is held as
    // labels (UTC-midnight Dates) and the evidence window as real zoned instants.
    const tenantZone = await this.zones.tenantZone(tenantId);
    const startsOnLabel = shiftLabel(zoneDayKey(asOf.getTime(), tenantZone), 1);
    const startsOn = labelAsDate(startsOnLabel);
    const horizonEnd = new Date(startsOn.getTime() + horizonDays * DAY);
    const historyFrom = new Date(startsOn.getTime() - HISTORY_DAYS * DAY);
    const startsOnInstant = new Date(zonedMidnight(startsOnLabel, tenantZone));
    const historyFromInstant = new Date(
      zonedMidnight(shiftLabel(startsOnLabel, -HISTORY_DAYS), tenantZone),
    );

    const items = await this.prisma.workItem.findMany({
      where: {
        tenantId,
        projectId,
        archivedAt: null,
        status: { in: [...OPEN_STATUSES] },
        kind: { not: 'MILESTONE' },
      },
      select: {
        id: true,
        status: true,
        contributors: {
          select: {
            employeeId: true,
            estimateMinutes: true,
            actualMinutes: true,
          },
        },
      },
      take: ITEM_LIMIT + 1,
    });
    const itemsTruncated = items.length > ITEM_LIMIT;

    const remaining = new Map<string, number>();
    let blockedRemaining = 0;
    let unestimatedItems = 0;
    for (const item of items.slice(0, ITEM_LIMIT)) {
      const estimated = item.contributors.filter(
        (c) => c.estimateMinutes !== null,
      );
      if (!estimated.length) {
        unestimatedItems += 1;
        continue;
      }
      for (const c of estimated) {
        const left = Math.max(0, c.estimateMinutes! - (c.actualMinutes ?? 0));
        if (left <= 0) continue;
        remaining.set(c.employeeId, (remaining.get(c.employeeId) ?? 0) + left);
        if (item.status === 'BLOCKED') blockedRemaining += left;
      }
    }

    const ids = [...remaining.keys()].slice(0, PEOPLE_LIMIT);
    const peopleTruncated = remaining.size > PEOPLE_LIMIT;
    const base = {
      projectId,
      projectName: project.name,
      startsOn: startsOn.toISOString().slice(0, 10),
      horizonDays,
      openItems: Math.min(items.length, ITEM_LIMIT),
      unestimatedItems,
      blockedRemainingMinutes: blockedRemaining,
      assumptions: [
        'ONLY_ESTIMATED_WORK_IS_FORECAST',
        'BLOCKED_WORK_IS_ASSUMED_TO_CLEAR',
        'EACH_PERSON_WORKS_ONLY_THEIR_OWN_REMAINING_ESTIMATE',
        'CAPACITY_IS_THE_PERSONS_OWN_SCHEDULE_LESS_LEAVE_HOLIDAYS_AND_RECORDED_OUTAGES',
        'DAYS_ARE_THE_TENANT_WALL_CLOCK_DAYS_NOT_UTC_DAYS',
        'SKILL_COVERAGE_IS_REPORTED_BESIDE_THE_DATE_NOT_USED_TO_REASSIGN_WORK',
      ],
      truncated: itemsTruncated || peopleTruncated,
    };
    if (!ids.length) {
      return {
        ...base,
        remainingMinutes: 0,
        forecast: {
          available: false as const,
          reason: 'UNAVAILABLE_NO_ESTIMATES' as const,
        },
        skills: {
          available: false as const,
          reason: 'UNAVAILABLE_NO_PEOPLE' as const,
        },
      };
    }

    const [calendar, schedules, history, outages] =
      await Promise.all([
        loadCalendarFacts(this.prisma, tenantId, ids, historyFrom, horizonEnd),
        loadScheduleFacts(this.prisma, tenantId, ids, historyFrom, horizonEnd),
        loadEvidence(
          this.prisma,
          tenantId,
          ids,
          historyFromInstant,
          startsOnInstant,
        ),
        // Recorded outages over the horizon, read exactly as /work-utilization reads them.
        loadOutageIntervals(
          this.prisma,
          tenantId,
          ids,
          historyFrom,
          horizonEnd,
        ),
      ]);

    // A person who has left, or whose record is deleted, has no capacity to forecast
    // with: their remaining work makes the forecast Unavailable rather than assuming
    // their old schedule still runs (BUG-QA).
    const working = new Set(
      (
        await this.prisma.employee.findMany({
          where: {
            tenantId,
            id: { in: ids },
            isDeleted: false,
            employmentStatus: { not: 'TERMINATED' },
          },
          select: { id: true },
        })
      ).map((e) => e.id),
    );

    const people = ids.map((id) => {
      const future = capacityNetOfDowntime({
        from: startsOn,
        to: horizonEnd,
        employeeId: id,
        schedule: schedules.get(id),
        calendar,
        intervals: outages.get(id) ?? [],
        fallbackTimezone: tenantZone,
      });
      // The pace is measured against the capacity the person actually had, outages out.
      const past = capacityNetOfDowntime({
        from: historyFrom,
        to: startsOn,
        employeeId: id,
        schedule: schedules.get(id),
        calendar,
        intervals: outages.get(id) ?? [],
        fallbackTimezone: tenantZone,
      });
      const evidence = history.byEmployee.get(id)!;
      const recognised = reconcileEvidence({
        from: historyFromInstant,
        to: startsOnInstant,
        timesheet: evidence.approvedTimesheet,
        contributions: evidence.verifiedContributions,
        timeZone: personZone(schedules, id, startsOn, tenantZone),
        dayStartMinutes: personDayStart(schedules, id, startsOn),
      }).recognisedMinutes;
      return {
        id,
        remainingMinutes: remaining.get(id) ?? 0,
        netByDay: working.has(id) ? future.capacityByDay : {},
        focusFactor: focusFactorOf(recognised, past.capacityMinutes),
      };
    });

    return {
      ...base,
      remainingMinutes: people.reduce((s, p) => s + p.remainingMinutes, 0),
      forecast: forecastDelivery(people),
      // WP-15.S2 residual 1: the skills the project needs against the people doing
      // the work. Beside the date, not folded into it: a gap is named, never a zero.
      skills: await this.skillsFor(tenantId, projectId, startsOn, people),
      truncated: base.truncated || history.truncated,
    };
  }

  private async skillsFor(
    tenantId: string,
    projectId: string,
    on: Date,
    people: Array<{ id: string; netByDay: Record<string, number> }>,
  ) {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, tenantId },
      select: { requiredSkills: true },
    });
    const required = parseSkills(project?.requiredSkills);
    if (!required.length) {
      return skillCoverage(required, []);
    }
    const rows = await this.prisma.employeeSkill.findMany({
      where: {
        tenantId,
        employeeId: { in: people.map((p) => p.id) },
        verificationStatus: { not: 'REVOKED' },
        effectiveFrom: { lte: on },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: on } }],
      },
      select: { employeeId: true, skill: true, verificationStatus: true },
      take: 5000,
    });
    return skillCoverage(
      required,
      people.map((p) => {
        const own = rows.filter((r) => r.employeeId === p.id);
        return {
          id: p.id,
          skills: own.map((r) => r.skill),
          verifiedSkills: own
            .filter((r) => r.verificationStatus === 'VERIFIED')
            .map((r) => r.skill),
          netMinutes: Object.values(p.netByDay).reduce((a, b) => a + b, 0),
        };
      }),
    );
  }

  async peopleOnProject(
    tenantId: string,
    projectId: string,
    from: Date,
    to: Date,
  ): Promise<string[]> {
    const dayStart = new Date(utcDay(from.getTime()));
    const [entries, contributions] = await Promise.all([
      this.prisma.timesheetEntry.findMany({
        where: {
          tenantId,
          projectId,
          approvalStatus: 'APPROVED',
          OR: [
            { date: { gte: dayStart, lt: to } },
            { startTime: { lt: to }, endTime: { gt: from } },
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
          startsAt: { lt: to },
          endsAt: { gt: from },
        },
        select: { employeeId: true },
        distinct: ['employeeId'],
        take: 2000,
      }),
    ]);
    return [
      ...new Set([
        ...entries.map((e) => e.employeeId),
        ...contributions.map((c) => c.employeeId),
      ]),
    ];
  }
}
