import { nextWorkDayBoundary, zoneWorkDayKey } from './work-zone';
import {
  mergeIntervals,
  subtractIntervals,
  totalMinutes,
  type Interval,
} from '../contributions/contribution-math';

/*
 * DP-MASTER WP-15.S1 (M02, M03). The arithmetic of authentic utilization, kept pure
 * so every figure can be reproduced by hand.
 *
 * Rules this file exists to enforce, each tested directly in utilization-math.spec.ts:
 *   1. The same minute of a person's life is recognised once, however many sources
 *      evidence it. Approved timesheet time and VERIFIED contribution intervals are
 *      merged as a union, never added.
 *   2. A timesheet entry that names only hours (no start and end) cannot be placed
 *      on the clock, so it cannot be proven to overlap anything. It is counted in
 *      full, and verified contribution time on the same day is taken to corroborate
 *      it until those hours are used up: the contribution adds time only beyond them.
 *   3. A quantity is never converted into time; only intervals and hours are here.
 *   4. No denominator, no percentage: utilization is null with a reason, never 0.
 *   5. Blocked time sits BESIDE recognised effort. It is never subtracted from it.
 */

const MINUTE = 60_000;
const DAY = 86_400_000;

export type TimesheetEvidence = {
  id: string;
  /** The entry's own date (UTC calendar day); used when no clock times exist. */
  date: Date;
  startTime: Date | null;
  endTime: Date | null;
  /** Entered hours converted to minutes; the figure for an hours-only entry. */
  minutes: number;
  billable: boolean;
  projectId: string | null;
};

export type ContributionEvidence = {
  id: string;
  startsAt: Date;
  endsAt: Date;
  projectId: string | null;
};

export type OverlapDecision =
  | 'COUNTED'
  | 'PARTLY_COUNTED'
  | 'NOT_COUNTED_OVERLAP';

export type EvidenceRowResult = {
  id: string;
  kind: 'TIMESHEET' | 'CONTRIBUTION';
  /** PLACED has clock times; HOURS_ONLY is a timesheet entry with a day and hours. */
  placement: 'PLACED' | 'HOURS_ONLY';
  projectId: string | null;
  billable: boolean;
  /** Minutes the row itself evidences inside the period. */
  minutes: number;
  /** Minutes of it that survived reconciliation. */
  countedMinutes: number;
  countedByDay: Record<string, number>;
  decision: OverlapDecision;
};

export type Reconciliation = {
  recognisedMinutes: number;
  /** Minutes evidenced more than once and therefore removed. */
  overlapRemovedMinutes: number;
  /** Rows that lost any of their minutes to another row. */
  overlapsRejected: number;
  byDay: Record<string, number>;
  rows: EvidenceRowResult[];
};

export function dayKeyOf(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function startOfUtcDay(ms: number): number {
  return Math.floor(ms / DAY) * DAY;
}

/**
 * The pieces of [start, end) cut at each midnight of the zone (UTC unless a zone is
 * given, WP-15.S2: the effective work-schedule zone) and clipped to the period.
 */
function splitByDay(
  start: number,
  end: number,
  from: number,
  to: number,
  zone = 'UTC',
  dayStart = 0,
): Array<{ day: string; interval: Interval }> {
  const s = Math.max(start, from);
  const e = Math.min(end, to);
  const pieces: Array<{ day: string; interval: Interval }> = [];
  let cursor = s;
  while (cursor < e) {
    const next = Math.min(
      zone === 'UTC' && dayStart === 0
        ? startOfUtcDay(cursor) + DAY
        : nextWorkDayBoundary(cursor, zone, dayStart),
      e,
    );
    pieces.push({
      day:
        zone === 'UTC' && dayStart === 0
          ? dayKeyOf(cursor)
          : zoneWorkDayKey(cursor, zone, dayStart),
      interval: { start: cursor, end: next },
    });
    cursor = next;
  }
  return pieces;
}

const sumMs = (intervals: Interval[]) =>
  intervals.reduce((total, i) => total + (i.end - i.start), 0);

type Work = {
  id: string;
  kind: 'TIMESHEET' | 'CONTRIBUTION';
  placement: 'PLACED' | 'HOURS_ONLY';
  projectId: string | null;
  billable: boolean;
  evidencedMs: number;
  countedMs: number;
  countedMsByDay: Map<string, number>;
};

export function reconcileEvidence(input: {
  from: Date;
  to: Date;
  timesheet: TimesheetEvidence[];
  contributions: ContributionEvidence[];
  /** IANA zone the days are cut in; UTC when absent (the WP-15.S1 behaviour). */
  timeZone?: string;
  /**
   * Minutes after local midnight at which a work day begins (default 0). An overnight
   * schedule sets it to the shift's end so one shift is one day, not two.
   */
  dayStartMinutes?: number;
}): Reconciliation {
  const zone = input.timeZone ?? 'UTC';
  const dayStart = input.dayStartMinutes ?? 0;
  const from = input.from.getTime();
  const to = input.to.getTime();

  type Piece = { work: Work; interval: Interval };
  const days = new Map<
    string,
    { ts: Piece[]; hoursOnly: Array<{ work: Work; ms: number }>; con: Piece[] }
  >();
  const dayBucket = (day: string) => {
    let bucket = days.get(day);
    if (!bucket) {
      bucket = { ts: [], hoursOnly: [], con: [] };
      days.set(day, bucket);
    }
    return bucket;
  };
  const works: Work[] = [];

  const newWork = (
    id: string,
    kind: Work['kind'],
    placement: Work['placement'],
    projectId: string | null,
    billable: boolean,
  ): Work => {
    const work: Work = {
      id,
      kind,
      placement,
      projectId,
      billable,
      evidencedMs: 0,
      countedMs: 0,
      countedMsByDay: new Map(),
    };
    works.push(work);
    return work;
  };

  for (const entry of [...input.timesheet].sort((a, b) =>
    a.id.localeCompare(b.id),
  )) {
    const placed =
      entry.startTime && entry.endTime && entry.endTime > entry.startTime;
    const work = newWork(
      entry.id,
      'TIMESHEET',
      placed ? 'PLACED' : 'HOURS_ONLY',
      entry.projectId,
      entry.billable,
    );
    if (placed) {
      for (const piece of splitByDay(
        entry.startTime!.getTime(),
        entry.endTime!.getTime(),
        from,
        to,
        zone,
        dayStart,
      )) {
        work.evidencedMs += piece.interval.end - piece.interval.start;
        dayBucket(piece.day).ts.push({ work, interval: piece.interval });
      }
    } else {
      const day = startOfUtcDay(entry.date.getTime());
      // Inside the period by calendar day, like the capacity loop.
      if (day >= startOfUtcDay(from) && day < to && entry.minutes > 0) {
        const ms = entry.minutes * MINUTE;
        work.evidencedMs += ms;
        dayBucket(dayKeyOf(day)).hoursOnly.push({ work, ms });
      }
    }
  }
  for (const entry of [...input.contributions].sort((a, b) =>
    a.id.localeCompare(b.id),
  )) {
    const work = newWork(
      entry.id,
      'CONTRIBUTION',
      'PLACED',
      entry.projectId,
      false,
    );
    for (const piece of splitByDay(
      entry.startsAt.getTime(),
      entry.endsAt.getTime(),
      from,
      to,
      zone,
      dayStart,
    )) {
      work.evidencedMs += piece.interval.end - piece.interval.start;
      dayBucket(piece.day).con.push({ work, interval: piece.interval });
    }
  }

  const byDayMs = new Map<string, number>();
  const credit = (work: Work, day: string, ms: number) => {
    if (ms <= 0) return;
    work.countedMs += ms;
    work.countedMsByDay.set(day, (work.countedMsByDay.get(day) ?? 0) + ms);
    byDayMs.set(day, (byDayMs.get(day) ?? 0) + ms);
  };

  for (const [day, bucket] of days) {
    let covered: Interval[] = [];
    // Placed timesheet time first: approved effort is the base the rest corroborates.
    const orderedTs = [...bucket.ts].sort(
      (a, b) =>
        a.interval.start - b.interval.start ||
        a.work.id.localeCompare(b.work.id),
    );
    for (const piece of orderedTs) {
      credit(
        piece.work,
        day,
        sumMs(subtractIntervals([piece.interval], covered)),
      );
      covered = mergeIntervals([...covered, piece.interval]);
    }
    let budget = 0;
    for (const hours of bucket.hoursOnly) {
      credit(hours.work, day, hours.ms);
      budget += hours.ms;
    }
    const orderedCon = [...bucket.con].sort(
      (a, b) =>
        a.interval.start - b.interval.start ||
        a.work.id.localeCompare(b.work.id),
    );
    for (const piece of orderedCon) {
      const fresh = sumMs(subtractIntervals([piece.interval], covered));
      const absorbed = Math.min(fresh, budget);
      budget -= absorbed;
      credit(piece.work, day, fresh - absorbed);
      covered = mergeIntervals([...covered, piece.interval]);
    }
  }

  const rows: EvidenceRowResult[] = works.map((work) => {
    const minutes = Math.round(work.evidencedMs / MINUTE);
    const countedMinutes = Math.round(work.countedMs / MINUTE);
    const countedByDay: Record<string, number> = {};
    for (const [day, ms] of work.countedMsByDay) {
      countedByDay[day] = Math.round(ms / MINUTE);
    }
    let decision: OverlapDecision = 'COUNTED';
    if (work.countedMs === 0 && work.evidencedMs > 0)
      decision = 'NOT_COUNTED_OVERLAP';
    else if (work.countedMs < work.evidencedMs) decision = 'PARTLY_COUNTED';
    return {
      id: work.id,
      kind: work.kind,
      placement: work.placement,
      projectId: work.projectId,
      billable: work.billable,
      minutes,
      countedMinutes,
      countedByDay,
      decision,
    };
  });

  const byDay: Record<string, number> = {};
  let recognised = 0;
  for (const [day, ms] of [...byDayMs.entries()].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    byDay[day] = Math.round(ms / MINUTE);
    recognised += byDay[day];
  }
  const evidenced = rows.reduce((total, row) => total + row.minutes, 0);
  return {
    recognisedMinutes: recognised,
    overlapRemovedMinutes: Math.max(0, evidenced - recognised),
    overlapsRejected: rows.filter((row) => row.decision !== 'COUNTED').length,
    byDay,
    rows,
  };
}

/** Minutes in the union of the intervals, each clipped to the period. */
export function unionMinutes(
  intervals: Interval[],
  period: { from: Date; to: Date },
): number {
  const clipped = intervals
    .map((i) => ({
      start: Math.max(i.start, period.from.getTime()),
      end: Math.min(i.end, period.to.getTime()),
    }))
    .filter((i) => i.end > i.start);
  return totalMinutes(mergeIntervals(clipped));
}

export type UtilizationFigures = {
  capacityMinutes: number;
  recognisedMinutes: number;
  blockedMinutes: number;
  /** Capacity not recognised and not blocked. Missing evidence, not idleness. */
  missingMinutes: number;
  /** Whole percent, or null when there is no denominator. May exceed 100. */
  utilizationPercent: number | null;
  unavailableReason: 'UNAVAILABLE_NO_CAPACITY' | null;
};

export function computeUtilization(input: {
  capacityMinutes: number;
  recognisedMinutes: number;
  blockedMinutes: number;
  /**
   * WP-38.S3: capacity already removed by recorded outages. capacityMinutes is net of
   * it, and blockedMinutes still contains those same outage minutes, so they are taken
   * off the blocked side of "missing" - an outage minute is gone from capacity once,
   * not twice. The reported blockedMinutes is unchanged.
   */
  downtimeCapacityMinutes?: number;
}): UtilizationFigures {
  const capacity = Math.max(0, Math.round(input.capacityMinutes));
  const recognised = Math.max(0, Math.round(input.recognisedMinutes));
  const blocked = Math.max(0, Math.round(input.blockedMinutes));
  const alreadyRemoved = Math.max(
    0,
    Math.round(input.downtimeCapacityMinutes ?? 0),
  );
  const hasCapacity = Number.isFinite(capacity) && capacity > 0;
  return {
    capacityMinutes: capacity,
    recognisedMinutes: recognised,
    blockedMinutes: blocked,
    missingMinutes: Math.max(
      0,
      capacity - recognised - Math.max(0, blocked - alreadyRemoved),
    ),
    utilizationPercent: hasCapacity
      ? Math.round((recognised / capacity) * 100)
      : null,
    unavailableReason: hasCapacity ? null : 'UNAVAILABLE_NO_CAPACITY',
  };
}
