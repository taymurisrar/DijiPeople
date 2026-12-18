import type { TileState } from '../work-dashboards/dashboard-tiles';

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

export const ALERT_RULES = [
  'SUSTAINED_OVERTIME',
  'MISSING_TIME',
  'OVER_ALLOCATION',
] as const;
export type AlertRule = (typeof ALERT_RULES)[number];

export const THRESHOLDS = {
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
} as const;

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
export function sustainedOvertime(p: PersonTimeFacts): AlertHit | null {
  if (p.capacityMinutes <= 0 || p.overtimePercentOfCapacity === null) {
    return null;
  }
  if (
    p.overtimePercentOfCapacity < OVERTIME_ALERT_PERCENT ||
    p.overtimeDays < OVERTIME_ALERT_MIN_DAYS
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
export function missingTime(p: PersonTimeFacts): AlertHit | null {
  if (p.capacityMinutes < MISSING_TIME_MIN_CAPACITY_MINUTES) return null;
  const percent = Math.round((p.missingMinutes * 100) / p.capacityMinutes);
  if (percent < MISSING_TIME_ALERT_PERCENT) return null;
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
export function overAllocation(a: AllocationFacts): AlertHit | null {
  if (a.loadPercent === null || a.netCapacityMinutes <= 0) return null;
  if (a.loadPercent < OVER_ALLOCATION_ALERT_PERCENT) return null;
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
export function readingsFor(f: ReadingFacts): Reading[] {
  const out: Reading[] = [];
  const hasCapacity = f.capacityMinutes > 0;
  const outside =
    f.openBlockersOnWork.management + f.openBlockersOnWork.external;
  const under =
    hasCapacity &&
    (f.openItems === 0 ||
      (f.loadPercent !== null && f.loadPercent < UNDER_ALLOCATION_PERCENT));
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
    f.utilizationPercent < LOW_OUTPUT_PERCENT &&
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
  | 'BLOCKER_RESOLVED';

export type TimelineEvent = {
  key: string;
  kind: TimelineEventKind;
  at: string;
  workItemId: string | null;
  title: string | null;
  blockerId: string | null;
};

/** Newest first; the key breaks a tie so the order is the same on every read. */
export function orderTimeline(events: TimelineEvent[]): TimelineEvent[] {
  return [...events].sort((a, b) => {
    if (a.at !== b.at) return a.at < b.at ? 1 : -1;
    return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
  });
}
