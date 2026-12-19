import { unionMinutes } from '../work-intelligence/utilization-math';

/*
 * DP-MASTER WP-38.S2. Accountability trends for blockers - pure arithmetic, no I/O.
 *
 * Three rules from ADR-0031 are encoded here and nowhere else:
 *
 *  - A cause is never inferred. UNDETERMINED is its own bucket in every breakdown and
 *    is never reallocated into another one, however much that would tidy the picture.
 *  - Blocked time is reported BESIDE effort. This module never sees effort, so it
 *    cannot net the two; the figure is the minutes a blocker was in the way, clipped to
 *    the period with the same helper utilization uses, so one blocker's minutes read
 *    identically in /work-blockers/trends and in /work-utilization blockedMinutes.
 *  - Nothing here names a person. A figure is about a cause, a category or a bucket.
 */

export const BLOCKER_CAUSE_ORDER = [
  'UNDETERMINED',
  'WORKER_CONTROLLABLE',
  'TEAM_CONTROLLABLE',
  'MANAGEMENT',
  'EXTERNAL',
] as const;
export type BlockerCause = (typeof BLOCKER_CAUSE_ORDER)[number];

export const BLOCKER_CATEGORY_ORDER = [
  'WAITING_ON_PERSON',
  'WAITING_ON_APPROVAL',
  'EQUIPMENT_OR_SYSTEM_DOWNTIME',
  'EXTERNAL_PARTY',
  'MATERIAL_OR_STOCK',
  'DECISION_NEEDED',
  'ACCESS_OR_TOOLING',
  'OTHER',
] as const;

/**
 * The split a reader of the trends actually asks about: was this delay within the
 * hands of the people doing the work, or did it sit with management or outside the
 * organisation? A cause nobody has judged yet is a third class and stays one.
 */
export const CAUSE_CLASS_ORDER = [
  'CONTROLLABLE_BY_WORKERS',
  'EXTERNAL_OR_MANAGEMENT',
  'UNDETERMINED',
] as const;
export type CauseClass = (typeof CAUSE_CLASS_ORDER)[number];

export function causeClass(cause: string): CauseClass {
  switch (cause) {
    case 'WORKER_CONTROLLABLE':
    case 'TEAM_CONTROLLABLE':
      return 'CONTROLLABLE_BY_WORKERS';
    case 'MANAGEMENT':
    case 'EXTERNAL':
      return 'EXTERNAL_OR_MANAGEMENT';
    default:
      // UNDETERMINED, and anything this module does not recognise: never guessed.
      return 'UNDETERMINED';
  }
}

export type TrendBucket = 'WEEK' | 'MONTH';
export const REPEAT_WINDOW_DAYS = 30;
const MINUTE = 60_000;
const DAY = 86_400_000;
export const MAX_TREND_DAYS = 365;
const REPEAT_ID_LIMIT = 50;

export type TrendRow = {
  id: string;
  workItemId: string;
  teamId: string | null;
  category: string;
  cause: string;
  status: 'OPEN' | 'RESOLVED' | 'CANCELLED';
  raisedAt: Date;
  resolvedAt: Date | null;
  escalationLevel: number;
};

/** Start of the bucket containing `at`, in a fixed offset from UTC. Weeks start Monday. */
export function bucketStart(
  at: Date,
  bucket: TrendBucket,
  utcOffsetMinutes = 0,
): Date {
  const local = new Date(at.getTime() + utcOffsetMinutes * MINUTE);
  let startLocal: number;
  if (bucket === 'MONTH') {
    startLocal = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1);
  } else {
    const midnight = Date.UTC(
      local.getUTCFullYear(),
      local.getUTCMonth(),
      local.getUTCDate(),
    );
    const sinceMonday = (local.getUTCDay() + 6) % 7;
    startLocal = midnight - sinceMonday * DAY;
  }
  return new Date(startLocal - utcOffsetMinutes * MINUTE);
}

export function nextBucketStart(
  start: Date,
  bucket: TrendBucket,
  utcOffsetMinutes = 0,
): Date {
  if (bucket === 'WEEK') {
    // A calendar week in a fixed offset is always seven days.
    return new Date(start.getTime() + 7 * DAY);
  }
  const local = new Date(start.getTime() + utcOffsetMinutes * MINUTE);
  return new Date(
    Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + 1, 1) -
      utcOffsetMinutes * MINUTE,
  );
}

export type BucketSpan = { start: Date; end: Date; partial: boolean };

/** Every bucket that overlaps [from, to), in order. The first and last may be partial. */
export function bucketsFor(
  from: Date,
  to: Date,
  bucket: TrendBucket,
  utcOffsetMinutes = 0,
): BucketSpan[] {
  const spans: BucketSpan[] = [];
  let start = bucketStart(from, bucket, utcOffsetMinutes);
  while (start < to) {
    const end = nextBucketStart(start, bucket, utcOffsetMinutes);
    spans.push({ start, end, partial: start < from || end > to });
    start = end;
  }
  return spans;
}

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const value =
    sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return Math.round(value * 10) / 10;
}

export function mean(values: number[]): number | null {
  if (!values.length) return null;
  const sum = values.reduce((total, v) => total + v, 0);
  return Math.round((sum / values.length) * 10) / 10;
}

export type RepeatReason = 'SAME_WORK_ITEM' | 'SAME_CATEGORY_SAME_TEAM';

/**
 * A blocker is a repeat when an earlier, non-cancelled one sits within 30 days on the
 * same work item, or in the same category on the same team. Only the nearest earlier
 * blocker in each group needs checking: if the nearest is outside the window, every
 * earlier one is too. Same work item takes precedence, so each repeat counts once.
 */
export function findRepeatBlockers(
  rows: TrendRow[],
): Map<string, { reason: RepeatReason; previousId: string }> {
  const live = rows
    .filter((r) => r.status !== 'CANCELLED')
    .sort(
      (a, b) =>
        a.raisedAt.getTime() - b.raisedAt.getTime() || a.id.localeCompare(b.id),
    );
  const window = REPEAT_WINDOW_DAYS * DAY;
  const lastByItem = new Map<string, TrendRow>();
  const lastByTeamCategory = new Map<string, TrendRow>();
  const found = new Map<string, { reason: RepeatReason; previousId: string }>();
  for (const row of live) {
    const sameItem = lastByItem.get(row.workItemId);
    const teamKey = row.teamId ? `${row.teamId}\u0000${row.category}` : null;
    const sameTeam = teamKey ? lastByTeamCategory.get(teamKey) : undefined;
    if (
      sameItem &&
      row.raisedAt.getTime() - sameItem.raisedAt.getTime() <= window
    ) {
      found.set(row.id, { reason: 'SAME_WORK_ITEM', previousId: sameItem.id });
    } else if (
      sameTeam &&
      row.raisedAt.getTime() - sameTeam.raisedAt.getTime() <= window
    ) {
      found.set(row.id, {
        reason: 'SAME_CATEGORY_SAME_TEAM',
        previousId: sameTeam.id,
      });
    }
    lastByItem.set(row.workItemId, row);
    if (teamKey) lastByTeamCategory.set(teamKey, row);
  }
  return found;
}

type Counted = { count: number; blockedMinutes: number };
type Breakdown<K extends string> = Array<{ key: K } & Counted>;

function blank<K extends string>(order: readonly K[]): Map<K, Counted> {
  return new Map(order.map((k) => [k, { count: 0, blockedMinutes: 0 }]));
}

function rows<K extends string>(map: Map<K, Counted>): Breakdown<K> {
  return [...map.entries()].map(([key, v]) => ({ key, ...v }));
}

export type TrendFigures = {
  raised: number;
  open: number;
  resolved: number;
  cancelled: number;
  escalated: number;
  escalationLevels: number;
  meanResolutionMinutes: number | null;
  medianResolutionMinutes: number | null;
  blockedMinutes: number;
  byCause: Breakdown<BlockerCause>;
  byCategory: Breakdown<(typeof BLOCKER_CATEGORY_ORDER)[number]>;
  byCauseClass: Breakdown<CauseClass>;
};

/** Minutes the blocker was in the way inside [from, to): one interval, one rounding. */
export function blockerMinutesWithin(
  row: Pick<TrendRow, 'raisedAt' | 'resolvedAt' | 'status'>,
  from: Date,
  to: Date,
  now: Date,
): number {
  if (row.status === 'CANCELLED') return 0;
  return unionMinutes(
    [
      {
        start: row.raisedAt.getTime(),
        end: (row.resolvedAt ?? now).getTime(),
      },
    ],
    { from, to },
  );
}

function figures(
  all: TrendRow[],
  raisedIn: (row: TrendRow) => boolean,
  resolvedIn: (row: TrendRow) => boolean,
  window: { from: Date; to: Date },
  now: Date,
): TrendFigures {
  const cohort = all.filter((r) => raisedIn(r) && r.status !== 'CANCELLED');
  const cancelled = all.filter(
    (r) => raisedIn(r) && r.status === 'CANCELLED',
  ).length;
  const resolved = all.filter(
    (r) => r.status === 'RESOLVED' && r.resolvedAt && resolvedIn(r),
  );
  const minutes = resolved.map((r) =>
    Math.max(
      0,
      Math.round((r.resolvedAt!.getTime() - r.raisedAt.getTime()) / MINUTE),
    ),
  );
  const byCause = blank<BlockerCause>(BLOCKER_CAUSE_ORDER);
  const byCategory = blank(BLOCKER_CATEGORY_ORDER);
  const byClass = blank<CauseClass>(CAUSE_CLASS_ORDER);
  const bump = <K extends string>(map: Map<K, Counted>, key: K, n: number) => {
    const slot = map.get(key) ?? { count: 0, blockedMinutes: 0 };
    slot.count += 1;
    slot.blockedMinutes += n;
    map.set(key, slot);
  };
  let blocked = 0;
  for (const row of cohort) {
    bump(
      byCause,
      (BLOCKER_CAUSE_ORDER as readonly string[]).includes(row.cause)
        ? (row.cause as BlockerCause)
        : 'UNDETERMINED',
      0,
    );
    bump(byCategory, row.category as never, 0);
    bump(byClass, causeClass(row.cause), 0);
  }
  // Time is not a cohort: a blocker raised last month that is still open keeps
  // counting inside this window. It is attributed by cause and category all the same.
  for (const row of all) {
    const n = blockerMinutesWithin(row, window.from, window.to, now);
    if (n === 0) continue;
    blocked += n;
    const cause = (BLOCKER_CAUSE_ORDER as readonly string[]).includes(row.cause)
      ? (row.cause as BlockerCause)
      : 'UNDETERMINED';
    byCause.get(cause)!.blockedMinutes += n;
    const cat = byCategory.get(row.category as never) ?? {
      count: 0,
      blockedMinutes: 0,
    };
    cat.blockedMinutes += n;
    byCategory.set(row.category as never, cat);
    byClass.get(causeClass(row.cause))!.blockedMinutes += n;
  }
  return {
    raised: cohort.length,
    open: cohort.filter((r) => r.status === 'OPEN').length,
    resolved: resolved.length,
    cancelled,
    escalated: cohort.filter((r) => r.escalationLevel > 0).length,
    escalationLevels: cohort.reduce((t, r) => t + r.escalationLevel, 0),
    meanResolutionMinutes: mean(minutes),
    medianResolutionMinutes: median(minutes),
    blockedMinutes: blocked,
    byCause: rows(byCause),
    byCategory: rows(byCategory),
    byCauseClass: rows(byClass),
  };
}

export type BuiltTrends = {
  totals: TrendFigures;
  buckets: Array<
    TrendFigures & { start: string; end: string; partial: boolean }
  >;
  repeat: {
    count: number;
    sameWorkItem: number;
    sameCategorySameTeam: number;
    ids: string[];
    idsTruncated: boolean;
  };
};

/**
 * Every figure from one list of rows. `rows` may reach back 30 days before `from` so
 * repeats are judged against what came before the period; those earlier rows never
 * enter a raised count because that is decided by `raisedAt` inside the period.
 */
export function buildTrends(input: {
  rows: TrendRow[];
  from: Date;
  to: Date;
  bucket: TrendBucket;
  utcOffsetMinutes?: number;
  now: Date;
}): BuiltTrends {
  const { rows: all, from, to, now } = input;
  const offset = input.utcOffsetMinutes ?? 0;
  const inPeriod = (d: Date) => d >= from && d < to;
  const totals = figures(
    all,
    (r) => inPeriod(r.raisedAt),
    (r) => !!r.resolvedAt && inPeriod(r.resolvedAt),
    { from, to },
    now,
  );
  const buckets = bucketsFor(from, to, input.bucket, offset).map((span) => {
    const lo = new Date(Math.max(span.start.getTime(), from.getTime()));
    const hi = new Date(Math.min(span.end.getTime(), to.getTime()));
    const within = (d: Date) => d >= lo && d < hi;
    return {
      start: span.start.toISOString(),
      end: span.end.toISOString(),
      partial: span.partial,
      ...figures(
        all,
        (r) => within(r.raisedAt),
        (r) => !!r.resolvedAt && within(r.resolvedAt),
        { from: lo, to: hi },
        now,
      ),
    };
  });
  const repeats = findRepeatBlockers(all);
  const repeated = all
    .filter((r) => inPeriod(r.raisedAt) && repeats.has(r.id))
    .sort(
      (a, b) =>
        a.raisedAt.getTime() - b.raisedAt.getTime() || a.id.localeCompare(b.id),
    );
  const sameItem = repeated.filter(
    (r) => repeats.get(r.id)!.reason === 'SAME_WORK_ITEM',
  ).length;
  return {
    totals,
    buckets,
    repeat: {
      count: repeated.length,
      sameWorkItem: sameItem,
      sameCategorySameTeam: repeated.length - sameItem,
      ids: repeated.slice(0, REPEAT_ID_LIMIT).map((r) => r.id),
      idsTruncated: repeated.length > REPEAT_ID_LIMIT,
    },
  };
}
