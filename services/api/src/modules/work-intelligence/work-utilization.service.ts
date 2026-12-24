import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { SecurityPrivilege } from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-request.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { employeeScopeWhere } from '../../common/security/employee-scope';
import { loadCalendarFacts } from '../work-items/work-calendar';
import {
  capacityNetOfDowntime,
  type DowntimeCapacity,
} from '../work-items/work-downtime-capacity';
import {
  loadScheduleFacts,
  netCapacity,
} from '../work-items/work-schedule-capacity';
import {
  blockedMinutes,
  loadEvidence,
  unrecognisedFigures,
  type PersonEvidence,
} from './work-evidence.loader';
import {
  computeUtilization,
  reconcileEvidence,
  type Reconciliation,
} from './utilization-math';
import {
  computeBillable,
  computeOvertime,
  type BillableFigures,
  type OvertimeFigures,
} from './work-planning-math';
import {
  personDayStart,
  personZone,
  WorkZoneService,
} from './work-zone.service';
import type {
  UtilizationQueryDto,
  UtilizationSourcesQueryDto,
} from './dto/work-intelligence.dto';

/*
 * DP-MASTER WP-15.S1 (M03, M05). Authentic utilization: what each person's approved
 * time and verified work evidence recognise, against the capacity their own schedule
 * leaves after approved leave and holidays.
 *
 * Whose rows a caller reaches follows their EMPLOYEES access level exactly as
 * workload() does (employeeScopeWhere). Minutes are the source of truth; a percent
 * is a rounded convenience and is null, with a reason, when there is no denominator.
 * There is no activity score and no ranking: this reports evidence, it does not
 * judge people. Rates never appear here.
 */
const MAX_PERIOD_DAYS = 93;
const PEOPLE_LIMIT = 200;

function problem(code: string, message: string): never {
  throw new BadRequestException({ code, message });
}

export function parsePeriod(from: string, to: string, maxDays: number) {
  const start = new Date(from);
  const end = new Date(to);
  if (!(end > start)) {
    problem('WORK_UTILIZATION_PERIOD_INVALID', 'The period is empty.');
  }
  if (end.getTime() - start.getTime() > maxDays * 86_400_000) {
    problem(
      'WORK_UTILIZATION_PERIOD_INVALID',
      `A period covers at most ${maxDays} days.`,
    );
  }
  return { from: start, to: end };
}

type PersonResult = {
  figures: ReturnType<typeof computeUtilization>;
  net: ReturnType<typeof netCapacity>;
  reconciliation: Reconciliation;
  evidence: PersonEvidence;
  unrecognised: ReturnType<typeof unrecognisedFigures>;
  blocked: number;
  /** WP-38.S3: net capacity removed by recorded equipment/asset outages. */
  downtime: DowntimeCapacity;
  overtime: OvertimeFigures;
  billable: BillableFigures;
};

@Injectable()
export class WorkUtilizationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly zones: WorkZoneService,
  ) {}

  async utilization(user: AuthenticatedUser, query: UtilizationQueryDto) {
    return (await this.run(user, query)).result;
  }

  /**
   * The aggregate behind a dashboard tile (WP-18.S1): the same people, period and
   * figures as utilization(), plus the newest recognised evidence time so a tile can
   * say when its source is stale. It adds no formula of its own.
   */
  async headline(user: AuthenticatedUser, query: UtilizationQueryDto) {
    const { result, latestEvidenceAt } = await this.run(user, query);
    return {
      people: result.people.map((p) => ({
        employeeId: p.employeeId,
        capacityMinutes: p.capacityMinutes,
        recognisedMinutes: p.recognisedMinutes,
        blockedMinutes: p.blockedMinutes,
        utilizationPercent: p.utilizationPercent,
        capacityBasis: p.capacityBasis,
      })),
      truncated: result.truncated,
      latestEvidenceAt,
    };
  }

  /**
   * The full result plus the newest recognised evidence time (WP-18.S2: the health
   * alerts read overtime and missing time from the same figures the utilization page
   * shows, and say when that evidence is old). It adds no formula of its own.
   */
  async withEvidence(user: AuthenticatedUser, query: UtilizationQueryDto) {
    return this.run(user, query);
  }

  private async run(user: AuthenticatedUser, query: UtilizationQueryDto) {
    const period = parsePeriod(query.from, query.to, MAX_PERIOD_DAYS);
    const scope = employeeScopeWhere(user, SecurityPrivilege.READ);
    const base = {
      period: {
        from: period.from.toISOString(),
        to: period.to.toISOString(),
      },
      definition: DEFINITION,
    };
    if (scope === null) {
      return {
        result: { ...base, people: [], truncated: false },
        latestEvidenceAt: null as string | null,
      };
    }

    const employees = await this.prisma.employee.findMany({
      where: {
        AND: [
          {
            tenantId: user.tenantId,
            isDeleted: false,
            ...(query.employeeId
              ? { id: query.employeeId }
              : { employmentStatus: { not: 'TERMINATED' as const } }),
            ...(query.teamId ? { teamId: query.teamId } : {}),
          },
          scope,
        ],
      },
      select: { id: true, firstName: true, lastName: true },
      orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }, { id: 'asc' }],
      take: PEOPLE_LIMIT + 1,
    });
    const truncatedPeople = employees.length > PEOPLE_LIMIT;
    const people = employees.slice(0, PEOPLE_LIMIT);

    const results = await this.compute(
      user.tenantId,
      people.map((p) => p.id),
      period,
    );
    // The newest recognised evidence, for the freshness of an aggregate (WP-18.S1).
    let latest = 0;
    for (const p of people) {
      const evidence = results.byPerson.get(p.id)!.evidence;
      for (const row of evidence.approvedTimesheet) {
        latest = Math.max(latest, (row.endTime ?? row.date).getTime());
      }
      for (const row of evidence.verifiedContributions) {
        latest = Math.max(latest, row.endsAt.getTime());
      }
    }
    return {
      result: {
        ...base,
        people: people.map((p) => {
          const r = results.byPerson.get(p.id)!;
          return {
            employeeId: p.id,
            name: `${p.firstName} ${p.lastName}`.trim(),
            ...r.figures,
            scheduledMinutes: r.net.scheduledMinutes,
            // Capacity an outage took away (already out of capacityMinutes).
            downtimeMinutes: r.downtime.minutes,
            leaveMinutes: r.net.leaveMinutes,
            holidayMinutes: r.net.holidayMinutes,
            // SCHEDULE, PARTLY_ASSUMED or NO_SCHEDULE: an assumed basis is never hidden.
            capacityBasis: r.net.basis,
            overlapsRejected: r.reconciliation.overlapsRejected,
            overlapRemovedMinutes: r.reconciliation.overlapRemovedMinutes,
            // WP-15.S2: minutes past each day's own capacity, and billable minutes.
            // Minutes only: no rate, no cost, nothing that needs a privilege beyond
            // the utilization it sits beside.
            overtime: summariseOvertime(r.overtime),
            billable: r.billable,
            // Evidence that exists but is not recognised, reported apart.
            unrecognised: r.unrecognised,
          };
        }),
        truncated: truncatedPeople || results.truncated,
      },
      latestEvidenceAt: latest > 0 ? new Date(latest).toISOString() : null,
    };
  }

  /**
   * WP-31.S3: one person's recognised time and capacity for a KPI measurement. It adds no
   * formula of its own and no reach check: the caller has already decided the person is theirs
   * to read. Entries that exist but are not recognised are counted apart, never folded in.
   */
  async figuresFor(
    tenantId: string,
    employeeId: string,
    period: { from: Date; to: Date },
  ) {
    const { byPerson, truncated } = await this.compute(
      tenantId,
      [employeeId],
      period,
    );
    const r = byPerson.get(employeeId)!;
    return {
      capacityMinutes: r.figures.capacityMinutes,
      recognisedMinutes: r.figures.recognisedMinutes,
      utilizationPercent: r.figures.utilizationPercent,
      capacityBasis: r.net.basis,
      recognisedEntries:
        r.evidence.approvedTimesheet.length +
        r.evidence.verifiedContributions.length,
      notRecognisedEntries:
        r.evidence.pendingTimesheet.length +
        r.evidence.unverifiedContributions.length,
      truncated,
    };
  }

  /** Every contributing row behind one person's figures, so each one reconciles. */
  async sources(
    user: AuthenticatedUser,
    employeeId: string,
    query: UtilizationSourcesQueryDto,
  ) {
    const period = parsePeriod(query.from, query.to, MAX_PERIOD_DAYS);
    const scope = employeeScopeWhere(user, SecurityPrivilege.READ);
    const employee =
      scope === null
        ? null
        : await this.prisma.employee.findFirst({
            where: {
              AND: [
                { id: employeeId, tenantId: user.tenantId, isDeleted: false },
                scope,
              ],
            },
            select: { id: true, firstName: true, lastName: true },
          });
    if (!employee) throw new NotFoundException('Employee not found.');

    const { byPerson } = await this.compute(
      user.tenantId,
      [employeeId],
      period,
    );
    const r = byPerson.get(employeeId)!;
    const timesheetById = new Map(
      r.evidence.approvedTimesheet.map((e) => [e.id, e]),
    );
    const contributionById = new Map(
      r.evidence.verifiedContributions.map((e) => [e.id, e]),
    );

    const recognisedRows = r.reconciliation.rows.map((row) => {
      if (row.kind === 'TIMESHEET') {
        const source = timesheetById.get(row.id)!;
        return {
          id: row.id,
          kind: 'TIMESHEET' as const,
          label: source.label,
          date: source.date.toISOString().slice(0, 10),
          startsAt: source.startTime?.toISOString() ?? null,
          endsAt: source.endTime?.toISOString() ?? null,
          verification: 'APPROVED' as const,
          placement: row.placement,
          minutes: row.minutes,
          countedMinutes: row.countedMinutes,
          overlapDecision: row.decision,
          billable: row.billable,
        };
      }
      const source = contributionById.get(row.id)!;
      return {
        id: row.id,
        kind: 'CONTRIBUTION' as const,
        label: source.workItemTitle ?? source.category,
        date: source.startsAt.toISOString().slice(0, 10),
        startsAt: source.startsAt.toISOString(),
        endsAt: source.endsAt.toISOString(),
        verification: 'VERIFIED' as const,
        placement: row.placement,
        minutes: row.minutes,
        countedMinutes: row.countedMinutes,
        overlapDecision: row.decision,
        billable: false,
      };
    });

    const notRecognised = [
      ...r.evidence.pendingTimesheet.map((e) => ({
        id: e.id,
        kind: 'TIMESHEET' as const,
        label: null as string | null,
        date: e.date.toISOString().slice(0, 10),
        startsAt: null as string | null,
        endsAt: null as string | null,
        verification: e.status,
        placement: 'HOURS_ONLY' as const,
        minutes: e.minutes,
        countedMinutes: 0,
        overlapDecision: 'NOT_RECOGNISED' as const,
        billable: false,
      })),
      ...r.evidence.unverifiedContributions.map((e) => ({
        id: e.id,
        kind: 'CONTRIBUTION' as const,
        label: e.category as string | null,
        date: e.startsAt.toISOString().slice(0, 10),
        startsAt: e.startsAt.toISOString() as string | null,
        endsAt: e.endsAt.toISOString() as string | null,
        verification: e.verification,
        placement: 'PLACED' as const,
        minutes: Math.round(
          (e.endsAt.getTime() - e.startsAt.getTime()) / 60_000,
        ),
        countedMinutes: 0,
        overlapDecision: 'NOT_RECOGNISED' as const,
        billable: false,
      })),
    ];

    const blockers = r.evidence.blockerRows.map((b) => ({
      id: b.id,
      kind: 'BLOCKER' as const,
      label: b.category as string | null,
      date: b.raisedAt.toISOString().slice(0, 10),
      startsAt: b.raisedAt.toISOString() as string | null,
      endsAt: b.resolvedAt ? b.resolvedAt.toISOString() : null,
      verification: 'RECORDED',
      placement: 'PLACED' as const,
      minutes: Math.round(
        (Math.min(b.resolvedAt?.getTime() ?? Date.now(), period.to.getTime()) -
          Math.max(b.raisedAt.getTime(), period.from.getTime())) /
          60_000,
      ),
      countedMinutes: 0,
      overlapDecision: 'BESIDE_EFFORT' as const,
      billable: false,
    }));

    const outages = r.evidence.downtimeEvents.map((d) => ({
      id: d.id,
      kind: 'DOWNTIME' as const,
      label: d.assetName as string | null,
      date: d.startsAt.toISOString().slice(0, 10),
      startsAt: d.startsAt.toISOString() as string | null,
      endsAt: d.endsAt ? d.endsAt.toISOString() : null,
      verification: 'RECORDED',
      placement: 'PLACED' as const,
      minutes: Math.max(
        0,
        Math.round(
          (Math.min(d.endsAt?.getTime() ?? Date.now(), period.to.getTime()) -
            Math.max(d.startsAt.getTime(), period.from.getTime())) /
            60_000,
        ),
      ),
      countedMinutes: 0,
      // Reduces net capacity; recognised effort is untouched.
      overlapDecision: 'REDUCES_CAPACITY' as const,
    }));

    return {
      employeeId,
      name: `${employee.firstName} ${employee.lastName}`.trim(),
      period: {
        from: period.from.toISOString(),
        to: period.to.toISOString(),
      },
      figures: {
        ...r.figures,
        capacityBasis: r.net.basis,
        downtimeMinutes: r.downtime.minutes,
        leaveMinutes: r.net.leaveMinutes,
        holidayMinutes: r.net.holidayMinutes,
        overlapRemovedMinutes: r.reconciliation.overlapRemovedMinutes,
        overlapsRejected: r.reconciliation.overlapsRejected,
        overtime: r.overtime,
        billable: r.billable,
      },
      // The recognised rows' counted minutes add up to figures.recognisedMinutes.
      reconciles:
        recognisedRows.reduce((total, row) => total + row.countedMinutes, 0) ===
        r.reconciliation.recognisedMinutes,
      rows: [...recognisedRows, ...notRecognised, ...blockers, ...outages].sort(
        (a, b) =>
          a.date.localeCompare(b.date) ||
          (a.startsAt ?? '').localeCompare(b.startsAt ?? '') ||
          a.id.localeCompare(b.id),
      ),
    };
  }

  private async compute(
    tenantId: string,
    employeeIds: string[],
    period: { from: Date; to: Date },
  ) {
    const [calendar, schedules, evidence] = await Promise.all([
      loadCalendarFacts(
        this.prisma,
        tenantId,
        employeeIds,
        period.from,
        period.to,
      ),
      loadScheduleFacts(
        this.prisma,
        tenantId,
        employeeIds,
        period.from,
        period.to,
      ),
      loadEvidence(this.prisma, tenantId, employeeIds, period.from, period.to),
    ]);
    const byPerson = new Map<string, PersonResult>();
    // WP-15.S2: a person's days are cut on their own work-schedule wall clock (else the
    // tenant's), so an overnight shift stays one working day and overtime is judged
    // per local day, not per UTC day.
    const tenantZone = await this.zones.tenantZone(tenantId);
    for (const id of employeeIds) {
      const zone = personZone(schedules, id, period.from, tenantZone);
      const person = evidence.byEmployee.get(id)!;
      // The one shared capacity formula (planner and workload read it too).
      const { net, downtime, capacityMinutes } = capacityNetOfDowntime({
        from: period.from,
        to: period.to,
        employeeId: id,
        schedule: schedules.get(id),
        calendar,
        intervals: person.downtimeEventIntervals,
        fallbackTimezone: tenantZone,
      });
      const reconciliation = reconcileEvidence({
        from: period.from,
        to: period.to,
        timesheet: person.approvedTimesheet,
        contributions: person.verifiedContributions,
        timeZone: zone,
        dayStartMinutes: personDayStart(schedules, id, period.from),
      });
      const blocked = blockedMinutes(person, period);
      const placed = [
        ...person.approvedTimesheet
          .filter((e) => e.startTime && e.endTime)
          .map((e) => ({
            start: e.startTime!.getTime(),
            end: e.endTime!.getTime(),
          })),
        ...person.verifiedContributions.map((c) => ({
          start: c.startsAt.getTime(),
          end: c.endsAt.getTime(),
        })),
      ];
      byPerson.set(id, {
        net,
        reconciliation,
        evidence: person,
        blocked,
        downtime,
        unrecognised: unrecognisedFigures(person, placed, period),
        overtime: computeOvertime({
          recognisedByDay: reconciliation.byDay,
          netByDay: net.netByDay,
          netCapacityMinutes: net.netMinutes,
        }),
        billable: computeBillable(reconciliation.rows),
        figures: computeUtilization({
          capacityMinutes,
          recognisedMinutes: reconciliation.recognisedMinutes,
          blockedMinutes: blocked,
          downtimeCapacityMinutes: downtime.minutes,
        }),
      });
    }
    return { byPerson, truncated: evidence.truncated };
  }
}

/** The list view carries the totals; the per-day split is in the sources view. */
function summariseOvertime(o: OvertimeFigures) {
  const { byDay: _byDay, ...totals } = o;
  return totals;
}

const DEFINITION = {
  denominator:
    'NET_CAPACITY_FROM_OWN_SCHEDULE_LESS_LEAVE_HOLIDAYS_AND_RECORDED_OUTAGES',
  recognised: 'NON_OVERLAPPING_APPROVED_TIMESHEET_AND_VERIFIED_CONTRIBUTIONS',
  blocked: 'BESIDE_EFFORT_NEVER_SUBTRACTED_FROM_IT',
  downtime:
    'RECORDED_OUTAGES_REMOVE_WORKING_MINUTES_FROM_NET_CAPACITY_AS_A_UNION_NEVER_FROM_RECOGNISED_EFFORT',
  missing: 'CAPACITY_NOT_RECOGNISED_AND_NOT_BLOCKED_MISSING_EVIDENCE_NOT_IDLE',
  rounding: 'WHOLE_PERCENT_MINUTES_ARE_THE_SOURCE_OF_TRUTH',
  overtime:
    'RECOGNISED_MINUTES_PAST_EACH_DAYS_OWN_NET_CAPACITY_NEVER_CAPPED_DAYS_ARE_THE_SCHEDULE_ZONE_WALL_CLOCK',
  billable: 'APPROVED_TIMESHEET_BILLABLE_FLAG_CONTRIBUTIONS_ARE_UNCLASSIFIED',
} as const;
