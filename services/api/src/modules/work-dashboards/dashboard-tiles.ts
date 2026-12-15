import { SecurityAccessLevel } from '@prisma/client';

/*
 * DP-MASTER WP-18.S1. The pure rules behind the role dashboards: which role views a
 * reach allows, how a tile's standing is decided, and the time windows. No I/O, so
 * each rule is unit-tested directly; the service only gathers the numbers.
 *
 * A dashboard never invents a figure. A number that cannot be computed is
 * UNAVAILABLE with a reason, one older than its documented threshold is STALE, and
 * one computed from part of the people it should cover is PARTIAL. None of them is
 * ever shown as a quiet zero.
 */
export const DASHBOARD_ROLES = ['EXECUTIVE', 'MANAGER', 'EMPLOYEE'] as const;
export type DashboardRole = (typeof DASHBOARD_ROLES)[number];

export const TILE_STATES = ['OK', 'UNAVAILABLE', 'STALE', 'PARTIAL'] as const;
export type TileState = (typeof TILE_STATES)[number];

/** Utilization is read over this rolling window ending now. */
export const UTILIZATION_WINDOW_DAYS = 30;
/** Evidence newer than this is current; the newest item older than this makes a figure STALE. */
export const STALE_EVIDENCE_DAYS = 7;
/** A pending approval older than this counts as delayed. */
export const AGED_APPROVAL_DAYS = 3;
/** Coverage is read over today and the following days. */
export const COVERAGE_WINDOW_DAYS = 7;
export const DAY_MS = 86_400_000;

export type CapacityBasis = 'SCHEDULE' | 'PARTLY_ASSUMED' | 'NO_SCHEDULE';

export type TileDrill = {
  /** The existing list page the figure reconciles to. */
  route: string;
  query: Record<string, string>;
};

export type TileBreakdownEntry = {
  key: string;
  label: string;
  value: number;
  drill: TileDrill | null;
};

export type DashboardTile = {
  key: string;
  label: string;
  value: number | null;
  unit: 'count' | 'percent' | 'days';
  asOf: string;
  scope: { kind: string; count: number | null };
  state: TileState;
  reason?: string;
  drill: TileDrill | null;
  breakdown?: TileBreakdownEntry[];
  /** Lowest and highest person figure behind an aggregate percent. */
  range?: { min: number; max: number } | null;
  /** How the figure was computed, in words (own utilization). */
  explanation?: string;
  /** SCHEDULE, PARTLY_ASSUMED or NO_SCHEDULE for a utilization tile of one person. */
  basis?: CapacityBasis;
};

/**
 * The role views a person's reach on employees allows. Everyone may see their own;
 * a manager view needs reach beyond oneself; an executive view needs tenant-wide
 * reach, the same bar as the executive digest.
 */
export function allowedRoles(
  level: SecurityAccessLevel | null | undefined,
): DashboardRole[] {
  const out: DashboardRole[] = [];
  if (level === SecurityAccessLevel.TENANT) out.push('EXECUTIVE');
  if (
    level &&
    level !== SecurityAccessLevel.NONE &&
    level !== SecurityAccessLevel.SELF &&
    level !== SecurityAccessLevel.USER
  ) {
    out.push('MANAGER');
  }
  out.push('EMPLOYEE');
  return out;
}

/** The highest view the reach allows. */
export function defaultRole(allowed: readonly DashboardRole[]): DashboardRole {
  return allowed[0] ?? 'EMPLOYEE';
}

export type EvidenceFacts = {
  people: number;
  capacityMinutes: number;
  recognisedMinutes: number;
  /** People whose capacity is partly assumed or missing a schedule. */
  unscheduled: number;
  truncated: boolean;
  latestEvidenceAt: Date | null;
  now: Date;
};

/** The standing of a utilization figure and the reason, in words, when it is not OK. */
export function utilizationStanding(facts: EvidenceFacts): {
  state: TileState;
  reason?: string;
  value: number | null;
} {
  if (facts.people === 0) {
    return {
      state: 'UNAVAILABLE',
      value: null,
      reason: 'There are no people in reach to report on.',
    };
  }
  if (facts.capacityMinutes <= 0) {
    return {
      state: 'UNAVAILABLE',
      value: null,
      reason:
        'No scheduled capacity exists for this period, so there is nothing to divide by.',
    };
  }
  const value = Math.round(
    (facts.recognisedMinutes / facts.capacityMinutes) * 100,
  );
  const reasons: string[] = [];
  const cutoff = facts.now.getTime() - STALE_EVIDENCE_DAYS * DAY_MS;
  const stale =
    facts.latestEvidenceAt === null ||
    facts.latestEvidenceAt.getTime() < cutoff;
  if (stale) {
    reasons.push(
      facts.latestEvidenceAt === null
        ? `No recognised evidence exists in the period.`
        : `The newest recognised evidence is older than ${STALE_EVIDENCE_DAYS} days.`,
    );
  }
  const partial = facts.unscheduled > 0 || facts.truncated;
  if (facts.unscheduled > 0) {
    reasons.push(
      `${facts.unscheduled} of ${facts.people} ${facts.people === 1 ? 'person has' : 'people have'} no schedule or an assumed one.`,
    );
  }
  if (facts.truncated) {
    reasons.push('More people are in reach than one report can cover.');
  }
  return {
    value,
    state: stale ? 'STALE' : partial ? 'PARTIAL' : 'OK',
    ...(reasons.length ? { reason: reasons.join(' ') } : {}),
  };
}

/** One person's basis in words. */
export function basisExplanation(basis: CapacityBasis): string {
  switch (basis) {
    case 'SCHEDULE':
      return 'Capacity comes from your own schedule, less approved leave and holidays. Recognised work is your approved timesheet time and verified evidence, counted once where they overlap.';
    case 'PARTLY_ASSUMED':
      return 'Capacity comes from your schedule, but some days have no stated hours and a standard day is assumed for them. Recognised work is your approved timesheet time and verified evidence.';
    case 'NO_SCHEDULE':
      return 'You have no schedule, so a standard Monday to Friday week is assumed for capacity. Recognised work is your approved timesheet time and verified evidence.';
  }
}

/** Age bands of the open backlog, as explicit instants so a list filter reproduces them. */
export function ageBands(now: Date) {
  const sevenDaysAgo = new Date(now.getTime() - 7 * DAY_MS).toISOString();
  const thirtyDaysAgo = new Date(now.getTime() - 30 * DAY_MS).toISOString();
  return [
    {
      key: 'age:LT_7D',
      label: 'Opened in the last 7 days',
      filter: { createdAfter: sevenDaysAgo },
    },
    {
      key: 'age:D7_30',
      label: 'Opened 7 to 30 days ago',
      filter: { createdAfter: thirtyDaysAgo, createdBefore: sevenDaysAgo },
    },
    {
      key: 'age:GT_30D',
      label: 'Opened over 30 days ago',
      filter: { createdBefore: thirtyDaysAgo },
    },
  ] as const;
}

/** `YYYY-MM-DD` of an instant in UTC; roster dates are calendar dates. */
export function utcDate(instant: Date): string {
  return instant.toISOString().slice(0, 10);
}

/** Humanise an enum value for a label. */
export function enumLabel(value: string): string {
  const spaced = value.toLowerCase().replace(/_/g, ' ');
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}
