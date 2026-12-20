import type { TileState } from '../work-dashboards/dashboard-tiles';
import {
  shiftLabel,
  zoneDayKey,
  zonedMidnight,
} from '../work-intelligence/work-zone';

/*
 * DP-MASTER WP-18.S2. The pure rules of the executive operations center: the named
 * thresholds behind each workforce-health alert, how a person's situation is READ
 * (never scored), and how timeline events are ordered. No I/O, so every rule is
 * unit-tested with hand-calculated fixtures.
 *
 * Three promises this file exists to keep:
 *   1. No universal score. Nothing here folds several signals into one number, and
 *      nobody is ranked: rows are ordered by name.
 *   2. No automatic blame. A cause is only ever what a person judged on the blocker
 *      (WorkBlockerCause). Where it is UNDETERMINED the reading says "not judged",
 *      it never defaults to the worker.
 *   3. Missing is not zero. Time with no recognised evidence is "missing evidence",
 *      not idleness, and an alert built on old or partial evidence says so.
 */

/** Alerts and readings look back over this many whole UTC days ending today. */
export const HEALTH_WINDOW_DAYS = 30;

/** Over-allocation looks forward over this many days from now. */
export const ALLOCATION_WINDOW_DAYS = 30;

/** SUSTAINED_OVERTIME: overtime is at least this percent of net capacity... */
export const OVERTIME_ALERT_PERCENT = 10;
/** ...and happened on at least this many distinct days in the window. */
export const OVERTIME_ALERT_MIN_DAYS = 5;

/**
 * MISSING_TIME: at least this percent of net capacity has neither recognised effort
 * nor a recorded blocker or outage behind it...
 */
export const MISSING_TIME_ALERT_PERCENT = 50;
/** ...and the person had at least this much net capacity (five standard days). */
export const MISSING_TIME_MIN_CAPACITY_MINUTES = 5 * 8 * 60;

/** OVER_ALLOCATION: estimated remaining work is at least this percent of net capacity. */
export const OVER_ALLOCATION_ALERT_PERCENT = 110;

/** UNDER_ALLOCATED reading: estimated remaining work is below this percent of net capacity. */
export const UNDER_ALLOCATION_PERCENT = 40;

/** LOW_RECOGNISED_OUTPUT reading: recognised time is below this percent of net capacity. */
export const LOW_OUTPUT_PERCENT = 50;

/** A pending approval older than this is delayed; a blocker open longer than this is aged. */
export const AGED_BLOCKER_DAYS = 7;

/**
 * The window every health figure is read over, in WALL-CLOCK days of one zone: the
 * last `windowDays` calendar days ending today, cut at that zone's own midnights, and
 * the `allocationDays` days ahead from today's midnight. Instants are UTC; labels are
 * the zone's calendar dates. A day is 23, 24 or 25 hours on a daylight-saving change,
 * and an overnight shift is never split at UTC midnight.
 */
export function workZoneWindow(
  now: Date,
  zone: string,
  windowDays: number,
  allocationDays: number,
) {
  const todayLabel = zoneDayKey(now.getTime(), zone);
  const fromLabel = shiftLabel(todayLabel, -(windowDays - 1));
  return {
    zone,
    fromLabel,
    todayLabel,
    from: new Date(zonedMidnight(fromLabel, zone)),
    to: new Date(zonedMidnight(shiftLabel(todayLabel, 1), zone)),
    allocationFrom: new Date(zonedMidnight(todayLabel, zone)),
    allocationTo: new Date(
      zonedMidnight(shiftLabel(todayLabel, allocationDays), zone),
    ),
  };
}

export const ALERT_RULES = [
  'SUSTAINED_OVERTIME',
  'MISSING_TIME',
  'OVER_ALLOCATION',
] as const;
export type AlertRule = (typeof ALERT_RULES)[number];

/**
 * The thresholds one tenant reads its alerts and readings through. Every default is
 * the constant above, so a tenant that never sets anything behaves exactly as before.
 * The values come from the tenant settings (system.workOps*), bounded by
 * OPERATIONS_THRESHOLD_BOUNDS, and are shown beside every alert that used them.
 */
export type OperationsThresholds = {
  windowDays: number;
  allocationWindowDays: number;
  SUSTAINED_OVERTIME: {
    percentOfCapacityAtLeast: number;
    daysAtLeast: number;
  };
  MISSING_TIME: {
    percentOfCapacityAtLeast: number;
    capacityMinutesAtLeast: number;
  };
  OVER_ALLOCATION: { loadPercentAtLeast: number };
  readings: {
    underAllocatedBelowPercent: number;
    lowOutputBelowPercent: number;
  };
};

/** Inclusive bounds a tenant may set each threshold within (also enforced on write). */
export const OPERATIONS_THRESHOLD_BOUNDS = {
  overtimePercent: { min: 1, max: 100 },
  overtimeMinDays: { min: 1, max: 31 },
  missingTimePercent: { min: 1, max: 100 },
  missingTimeMinCapacityMinutes: { min: 60, max: 20_000 },
  overAllocationPercent: { min: 100, max: 500 },
  underAllocationPercent: { min: 1, max: 99 },
  lowOutputPercent: { min: 1, max: 99 },
} as const;

export const THRESHOLDS: OperationsThresholds = {
  windowDays: HEALTH_WINDOW_DAYS,
  allocationWindowDays: ALLOCATION_WINDOW_DAYS,
  SUSTAINED_OVERTIME: {
    percentOfCapacityAtLeast: OVERTIME_ALERT_PERCENT,
    daysAtLeast: OVERTIME_ALERT_MIN_DAYS,
  },
  MISSING_TIME: {
    percentOfCapacityAtLeast: MISSING_TIME_ALERT_PERCENT,
    capacityMinutesAtLeast: MISSING_TIME_MIN_CAPACITY_MINUTES,
  },
  OVER_ALLOCATION: { loadPercentAtLeast: OVER_ALLOCATION_ALERT_PERCENT },
  readings: {
    underAllocatedBelowPercent: UNDER_ALLOCATION_PERCENT,
    lowOutputBelowPercent: LOW_OUTPUT_PERCENT,
  },
};

/** Fills and clamps a raw threshold set; a missing or out-of-range value falls back to the default. */
export function resolveThresholds(
  raw: Partial<Record<keyof typeof OPERATIONS_THRESHOLD_BOUNDS, unknown>>,
): OperationsThresholds {
  const pick = (
    key: keyof typeof OPERATIONS_THRESHOLD_BOUNDS,
    fallback: number,
  ) => {
    const v = raw[key];
    const { min, max } = OPERATIONS_THRESHOLD_BOUNDS[key];
    return typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max
      ? v
      : fallback;
  };
  return {
    ...THRESHOLDS,
    SUSTAINED_OVERTIME: {
      percentOfCapacityAtLeast: pick('overtimePercent', OVERTIME_ALERT_PERCENT),
      daysAtLeast: pick('overtimeMinDays', OVERTIME_ALERT_MIN_DAYS),
    },
    MISSING_TIME: {
      percentOfCapacityAtLeast: pick(
        'missingTimePercent',
        MISSING_TIME_ALERT_PERCENT,
      ),
      capacityMinutesAtLeast: pick(
        'missingTimeMinCapacityMinutes',
        MISSING_TIME_MIN_CAPACITY_MINUTES,
      ),
    },
    OVER_ALLOCATION: {
      loadPercentAtLeast: pick(
        'overAllocationPercent',
        OVER_ALLOCATION_ALERT_PERCENT,
      ),
    },
    readings: {
      underAllocatedBelowPercent: pick(
        'underAllocationPercent',
        UNDER_ALLOCATION_PERCENT,
      ),
      lowOutputBelowPercent: pick('lowOutputPercent', LOW_OUTPUT_PERCENT),
    },
  };
}

/** What the utilization figures for one person say, as far as the alerts read them. */
export type PersonTimeFacts = {
  capacityMinutes: number;
  recognisedMinutes: number;
  missingMinutes: number;
  overtimeMinutes: number;
  overtimeDays: number;
  overtimePercentOfCapacity: number | null;
};

export type AlertHit = {
  rule: AlertRule;
  evidence: Record<string, number | string | null>;
  explanation: string;
};

/** Sustained overtime: a share of capacity worked past each day's own hours, on many days. */
export function sustainedOvertime(
  p: PersonTimeFacts,
  t: OperationsThresholds = THRESHOLDS,
): AlertHit | null {
  if (p.capacityMinutes <= 0 || p.overtimePercentOfCapacity === null) {
    return null;
  }
  if (
    p.overtimePercentOfCapacity <
      t.SUSTAINED_OVERTIME.percentOfCapacityAtLeast ||
    p.overtimeDays < t.SUSTAINED_OVERTIME.daysAtLeast
  ) {
    return null;
  }
  return {
    rule: 'SUSTAINED_OVERTIME',
    evidence: {
      overtimeMinutes: p.overtimeMinutes,
      overtimeDays: p.overtimeDays,
      overtimePercentOfCapacity: p.overtimePercentOfCapacity,
      capacityMinutes: p.capacityMinutes,
    },
    explanation:
      'Recognised time went past the days own hours on several days. It is a prompt to look at workload, not a judgement of the person.',
  };
}

/** Missing time: capacity nobody can account for. Missing evidence, never idleness. */
export function missingTime(
  p: PersonTimeFacts,
  t: OperationsThresholds = THRESHOLDS,
): AlertHit | null {
  if (p.capacityMinutes < t.MISSING_TIME.capacityMinutesAtLeast) return null;
  const percent = Math.round((p.missingMinutes * 100) / p.capacityMinutes);
  if (percent < t.MISSING_TIME.percentOfCapacityAtLeast) return null;
  return {
    rule: 'MISSING_TIME',
    evidence: {
      missingMinutes: p.missingMinutes,
      missingPercentOfCapacity: percent,
      recognisedMinutes: p.recognisedMinutes,
      capacityMinutes: p.capacityMinutes,
    },
    explanation:
      'This much scheduled time has no approved timesheet or verified evidence and no recorded blocker or outage. That is missing evidence, not proof of idleness.',
  };
}

export type AllocationFacts = {
  openItems: number;
  unestimatedItems: number;
  committedMinutes: number;
  netCapacityMinutes: number;
  loadPercent: number | null;
};

/** Over-allocation: more estimated work remains than the person's own net capacity holds. */
export function overAllocation(
  a: AllocationFacts,
  t: OperationsThresholds = THRESHOLDS,
): AlertHit | null {
  if (a.loadPercent === null || a.netCapacityMinutes <= 0) return null;
  if (a.loadPercent < t.OVER_ALLOCATION.loadPercentAtLeast) return null;
  return {
    rule: 'OVER_ALLOCATION',
    evidence: {
      committedMinutes: a.committedMinutes,
      netCapacityMinutes: a.netCapacityMinutes,
      loadPercent: a.loadPercent,
      openItems: a.openItems,
      unestimatedItems: a.unestimatedItems,
    },
    explanation:
      'The estimated work still to do is more than the schedule, less leave and holidays, can hold. Work with no estimate is counted apart and is not in this figure.',
  };
}

/** Why an alert is not simply current, in words; the state itself comes from standing. */
export type EvidenceStanding = { state: TileState; reason?: string };

export type BlockerCauseCounts = {
  workerControllable: number;
  teamControllable: number;
  management: number;
  external: number;
  undetermined: number;
};

export function emptyCauseCounts(): BlockerCauseCounts {
  return {
    workerControllable: 0,
    teamControllable: 0,
    management: 0,
    external: 0,
    undetermined: 0,
  };
}

export function addCause(counts: BlockerCauseCounts, cause: string) {
  switch (cause) {
    case 'WORKER_CONTROLLABLE':
      counts.workerControllable += 1;
      break;
    case 'TEAM_CONTROLLABLE':
      counts.teamControllable += 1;
      break;
    case 'MANAGEMENT':
      counts.management += 1;
      break;
    case 'EXTERNAL':
      counts.external += 1;
      break;
    default:
      counts.undetermined += 1;
  }
}

export const READINGS = [
  'UNDER_ALLOCATED',
  'LOW_RECOGNISED_OUTPUT',
  'EXTERNALLY_BLOCKED',
  'BLOCKER_CAUSE_NOT_JUDGED',
  'EVIDENCE_MISSING',
] as const;
export type Reading = (typeof READINGS)[number];

export type ReadingFacts = {
  capacityMinutes: number;
  utilizationPercent: number | null;
  /** From the allocation window; null when the person has no net capacity there. */
  loadPercent: number | null;
  openItems: number;
  overdueWork: number;
  openBlockersOnWork: BlockerCauseCounts;
  /** The utilization evidence standing of the person. */
  evidence: EvidenceStanding;
};

/**
 * How a person's situation reads, as a set of plain statements and never a score. The
 * three things a manager must tell apart are kept apart:
 *   UNDER_ALLOCATED        the plate is light: too little work is assigned.
 *   LOW_RECOGNISED_OUTPUT  work is assigned and nothing external explains why little
 *                          recognised time exists.
 *   EXTERNALLY_BLOCKED     overdue work sits behind an open blocker a person judged
 *                          to be management or external.
 * A reading that would need a judgement nobody has made is withheld: an undetermined
 * blocker produces BLOCKER_CAUSE_NOT_JUDGED instead of an assumption, and evidence
 * that is old or partial produces EVIDENCE_MISSING instead of LOW_RECOGNISED_OUTPUT.
 */
export function readingsFor(
  f: ReadingFacts,
  t: OperationsThresholds = THRESHOLDS,
): Reading[] {
  const out: Reading[] = [];
  const hasCapacity = f.capacityMinutes > 0;
  const outside =
    f.openBlockersOnWork.management + f.openBlockersOnWork.external;
  const under =
    hasCapacity &&
    (f.openItems === 0 ||
      (f.loadPercent !== null &&
        f.loadPercent < t.readings.underAllocatedBelowPercent));
  if (under) out.push('UNDER_ALLOCATED');
  if (f.overdueWork > 0 && outside > 0) out.push('EXTERNALLY_BLOCKED');
  if (f.openBlockersOnWork.undetermined > 0) {
    out.push('BLOCKER_CAUSE_NOT_JUDGED');
  }
  if (hasCapacity && f.evidence.state !== 'OK') out.push('EVIDENCE_MISSING');
  if (
    hasCapacity &&
    !under &&
    f.evidence.state === 'OK' &&
    f.utilizationPercent !== null &&
    f.utilizationPercent < t.readings.lowOutputBelowPercent &&
    outside === 0 &&
    f.openBlockersOnWork.undetermined === 0
  ) {
    out.push('LOW_RECOGNISED_OUTPUT');
  }
  return out;
}

export type TimelineEventKind =
  | 'WORK_ASSIGNED'
  | 'WORK_HANDED_OFF'
  | 'WORK_STARTED'
  | 'WORK_COMPLETED'
  | 'BLOCKER_RAISED'
  | 'BLOCKER_RESOLVED'
  | 'REVIEW_ACCEPTED'
  | 'REVIEW_REWORK'
  | 'REVIEW_DEFECT';

export type TimelineEvent = {
  key: string;
  kind: TimelineEventKind;
  at: string;
  workItemId: string | null;
  title: string | null;
  blockerId: string | null;
  /** Review events only: the id of the quality review behind the event. */
  reviewId?: string | null;
};

/** The timeline event a reviewed sample becomes; a waived or pending one is not an event. */
export function reviewEventKind(
  outcome: string | null,
): TimelineEventKind | null {
  switch (outcome) {
    case 'ACCEPTED':
      return 'REVIEW_ACCEPTED';
    case 'REWORK':
      return 'REVIEW_REWORK';
    case 'DEFECT':
      return 'REVIEW_DEFECT';
    default:
      return null;
  }
}

/** Newest first; the key breaks a tie so the order is the same on every read. */
export function orderTimeline(events: TimelineEvent[]): TimelineEvent[] {
  return [...events].sort((a, b) => {
    if (a.at !== b.at) return a.at < b.at ? 1 : -1;
    return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
  });
}
