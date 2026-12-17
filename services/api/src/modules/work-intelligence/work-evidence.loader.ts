import type { PrismaService } from '../../common/prisma/prisma.service';
import {
  mergeIntervals,
  subtractIntervals,
  totalMinutes,
  type Interval,
} from '../contributions/contribution-math';
import { unionMinutes } from './utilization-math';
import type {
  ContributionEvidence,
  TimesheetEvidence,
} from './utilization-math';

/*
 * DP-MASTER WP-15.S1. One tenant-scoped read of everything that evidences a person's
 * time in a period, shared by utilization and labor cost so the two can never
 * disagree about what was recognised.
 *
 * Only APPROVED timesheet entries and VERIFIED, ACTIVE contribution intervals can be
 * recognised. Everything else is loaded to be reported beside the figure, not in it.
 */
const EVIDENCE_LIMIT = 20_000;

export type PersonEvidence = {
  approvedTimesheet: Array<
    TimesheetEvidence & { entryType: string | null; label: string | null }
  >;
  pendingTimesheet: Array<{
    id: string;
    date: Date;
    minutes: number;
    status: string;
  }>;
  verifiedContributions: Array<
    ContributionEvidence & { category: string; workItemTitle: string | null }
  >;
  unverifiedContributions: Array<{
    id: string;
    startsAt: Date;
    endsAt: Date;
    verification: string;
    category: string;
  }>;
  blockerIntervals: Interval[];
  blockerRows: Array<{
    id: string;
    raisedAt: Date;
    resolvedAt: Date | null;
    category: string;
    workItemId: string;
  }>;
  /** Contribution entries that say the person was blocked or down. */
  downtimeIntervals: Interval[];
  /**
   * WP-38.S3: recorded equipment/asset outages that affect this person. Their intervals
   * also sit in downtimeIntervals, so blocked time stays one union with no double
   * count, and are the ONLY intervals that reduce net capacity.
   */
  downtimeEvents: Array<{
    id: string;
    assetName: string;
    kind: string;
    cause: string;
    startsAt: Date;
    endsAt: Date | null;
  }>;
  downtimeEventIntervals: Interval[];
};

const NOT_WORK_TYPES = ['ON_LEAVE', 'HOLIDAY'] as const;

function empty(): PersonEvidence {
  return {
    approvedTimesheet: [],
    pendingTimesheet: [],
    verifiedContributions: [],
    unverifiedContributions: [],
    blockerIntervals: [],
    blockerRows: [],
    downtimeIntervals: [],
    downtimeEvents: [],
    downtimeEventIntervals: [],
  };
}

export async function loadEvidence(
  prisma: PrismaService,
  tenantId: string,
  employeeIds: string[],
  from: Date,
  to: Date,
  now = new Date(),
): Promise<{ byEmployee: Map<string, PersonEvidence>; truncated: boolean }> {
  const byEmployee = new Map<string, PersonEvidence>();
  for (const id of employeeIds) byEmployee.set(id, empty());
  if (!employeeIds.length) return { byEmployee, truncated: false };

  const dayStart = new Date(
    Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()),
  );
  const [entries, contributions, blockers, outages] = await Promise.all([
    prisma.timesheetEntry.findMany({
      where: {
        tenantId,
        employeeId: { in: employeeIds },
        approvalStatus: { in: ['APPROVED', 'PENDING', 'DRAFT'] },
        OR: [
          { entryType: null },
          { entryType: { notIn: [...NOT_WORK_TYPES] } },
        ],
        AND: [
          {
            OR: [
              { date: { gte: dayStart, lt: to } },
              { startTime: { lt: to }, endTime: { gt: from } },
            ],
          },
        ],
      },
      select: {
        id: true,
        employeeId: true,
        date: true,
        startTime: true,
        endTime: true,
        hours: true,
        billableFlag: true,
        projectId: true,
        approvalStatus: true,
        entryType: true,
        description: true,
        project: { select: { name: true } },
      },
      orderBy: [{ date: 'asc' }, { id: 'asc' }],
      take: EVIDENCE_LIMIT,
    }),
    prisma.contributionEntry.findMany({
      where: {
        tenantId,
        employeeId: { in: employeeIds },
        state: 'ACTIVE',
        measure: 'INTERVAL',
        verification: { in: ['VERIFIED', 'UNVERIFIED', 'DISPUTED'] },
        startsAt: { lt: to },
        endsAt: { gt: from },
      },
      select: {
        id: true,
        employeeId: true,
        startsAt: true,
        endsAt: true,
        verification: true,
        category: true,
        workItem: { select: { projectId: true, title: true } },
      },
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      take: EVIDENCE_LIMIT,
    }),
    prisma.workItemBlocker.findMany({
      where: {
        tenantId,
        status: { not: 'CANCELLED' },
        raisedAt: { lt: to },
        OR: [{ resolvedAt: null }, { resolvedAt: { gte: from } }],
        workItem: {
          OR: [
            { ownerEmployeeId: { in: employeeIds } },
            { contributors: { some: { employeeId: { in: employeeIds } } } },
          ],
        },
      },
      select: {
        id: true,
        category: true,
        raisedAt: true,
        resolvedAt: true,
        workItemId: true,
        workItem: {
          select: {
            ownerEmployeeId: true,
            contributors: { select: { employeeId: true } },
          },
        },
      },
      take: 5_000,
    }),
    prisma.workDowntimeEvent.findMany({
      where: {
        tenantId,
        status: 'ACTIVE',
        startsAt: { lt: to },
        OR: [{ endsAt: null }, { endsAt: { gt: from } }],
        affectedEmployeeIds: { hasSome: employeeIds },
      },
      select: {
        id: true,
        assetName: true,
        kind: true,
        cause: true,
        startsAt: true,
        endsAt: true,
        affectedEmployeeIds: true,
      },
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      take: 5_000,
    }),
  ]);

  for (const row of outages) {
    const interval = {
      start: row.startsAt.getTime(),
      end: (row.endsAt ?? now).getTime(),
    };
    for (const id of row.affectedEmployeeIds) {
      const person = byEmployee.get(id);
      if (!person) continue;
      person.downtimeEventIntervals.push(interval);
      person.downtimeIntervals.push(interval);
      person.downtimeEvents.push({
        id: row.id,
        assetName: row.assetName,
        kind: row.kind,
        cause: row.cause,
        startsAt: row.startsAt,
        endsAt: row.endsAt,
      });
    }
  }

  for (const row of entries) {
    const person = byEmployee.get(row.employeeId);
    if (!person) continue;
    const minutes = Math.round(Number(row.hours) * 60);
    if (row.approvalStatus === 'APPROVED') {
      person.approvedTimesheet.push({
        id: row.id,
        date: row.date,
        startTime: row.startTime,
        endTime: row.endTime,
        minutes,
        billable: row.billableFlag,
        projectId: row.projectId,
        entryType: row.entryType,
        label: row.project?.name ?? row.description ?? null,
      });
    } else {
      person.pendingTimesheet.push({
        id: row.id,
        date: row.date,
        minutes,
        status: row.approvalStatus,
      });
    }
  }

  for (const row of contributions) {
    const person = byEmployee.get(row.employeeId);
    if (!person) continue;
    const interval = {
      start: row.startsAt!.getTime(),
      end: row.endsAt!.getTime(),
    };
    if (row.category === 'DOWNTIME' || row.category === 'BLOCKED') {
      person.downtimeIntervals.push(interval);
    } else if (row.verification === 'VERIFIED') {
      person.verifiedContributions.push({
        id: row.id,
        startsAt: row.startsAt!,
        endsAt: row.endsAt!,
        projectId: row.workItem?.projectId ?? null,
        category: row.category,
        workItemTitle: row.workItem?.title ?? null,
      });
    } else {
      person.unverifiedContributions.push({
        id: row.id,
        startsAt: row.startsAt!,
        endsAt: row.endsAt!,
        verification: row.verification,
        category: row.category,
      });
    }
  }

  for (const row of blockers) {
    const people = new Set<string>(
      [
        row.workItem.ownerEmployeeId,
        ...row.workItem.contributors.map((c) => c.employeeId),
      ].filter((id): id is string => !!id),
    );
    for (const id of people) {
      const person = byEmployee.get(id);
      if (!person) continue;
      person.blockerIntervals.push({
        start: row.raisedAt.getTime(),
        end: (row.resolvedAt ?? now).getTime(),
      });
      person.blockerRows.push({
        id: row.id,
        raisedAt: row.raisedAt,
        resolvedAt: row.resolvedAt,
        category: row.category,
        workItemId: row.workItemId,
      });
    }
  }

  return {
    byEmployee,
    truncated:
      entries.length === EVIDENCE_LIMIT ||
      contributions.length === EVIDENCE_LIMIT ||
      blockers.length === 5_000 ||
      outages.length === 5_000,
  };
}

/**
 * Minutes of evidence that is NOT recognised, reported beside the figure: pending
 * timesheet hours as entered, and unverified or disputed intervals that no
 * recognised placed evidence already covers.
 */
export function unrecognisedFigures(
  person: PersonEvidence,
  recognisedPlaced: Interval[],
  period: { from: Date; to: Date },
) {
  const from = period.from.getTime();
  const to = period.to.getTime();
  const covered = mergeIntervals(recognisedPlaced);
  const clip = (i: Interval): Interval | null => {
    const start = Math.max(i.start, from);
    const end = Math.min(i.end, to);
    return end > start ? { start, end } : null;
  };
  const left = (verification: string) =>
    totalMinutes(
      subtractIntervals(
        mergeIntervals(
          person.unverifiedContributions
            .filter((c) => c.verification === verification)
            .map((c) =>
              clip({ start: c.startsAt.getTime(), end: c.endsAt.getTime() }),
            )
            .filter((i): i is Interval => i !== null),
        ),
        covered,
      ),
    );
  const dayStart = Date.UTC(
    period.from.getUTCFullYear(),
    period.from.getUTCMonth(),
    period.from.getUTCDate(),
  );
  return {
    pendingTimesheetMinutes: person.pendingTimesheet
      .filter((e) => e.date.getTime() >= dayStart && e.date.getTime() < to)
      .reduce((total, e) => total + e.minutes, 0),
    unverifiedContributionMinutes: left('UNVERIFIED'),
    disputedContributionMinutes: left('DISPUTED'),
  };
}

/** Blocked time (blockers plus blocked/downtime evidence): a union, clipped. */
export function blockedMinutes(
  person: PersonEvidence,
  period: { from: Date; to: Date },
) {
  return unionMinutes(
    [...person.blockerIntervals, ...person.downtimeIntervals],
    period,
  );
}
