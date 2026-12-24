import type { BindingDraft, EvidenceBasis } from './kpi-source-registry';

/*
 * DP-MASTER WP-31.S3. The arithmetic of a measurement, with no database in it so every rule is
 * provable by hand.
 *
 * Rules this file exists to keep:
 *   1. A result is either AVAILABLE with a value, or NOT_AVAILABLE with a typed reason and no
 *      value. There is no third state and no zero standing in for "we do not know".
 *   2. Below the minimum sample size the value is withheld, not shown small.
 *   3. Evidence below the required basis never counts: a recorded figure is not a verified one.
 *   4. Normalization is explicit: the weights and the divisor that were applied are returned
 *      beside the value, never folded into it silently.
 *   5. There is no score and no rank here; this is an input for a human reviewer.
 */

export type NotAvailableReason =
  | 'NO_SOURCE_BINDING'
  | 'SOURCE_RETIRED'
  | 'NO_EVIDENCE'
  | 'INSUFFICIENT_SAMPLE'
  | 'EVIDENCE_BASIS_NOT_MET'
  | 'NO_CAPACITY_BASIS'
  | 'EVIDENCE_TRUNCATED';

export const NOT_AVAILABLE_TEXT: Record<NotAvailableReason, string> = {
  NO_SOURCE_BINDING: 'This measure is not bound to a measurement source.',
  SOURCE_RETIRED: 'The measurement source is no longer approved.',
  NO_EVIDENCE: 'There is no evidence in this period.',
  INSUFFICIENT_SAMPLE: 'There are fewer observations than the minimum.',
  EVIDENCE_BASIS_NOT_MET:
    'The evidence available is not verified, and verified evidence is required.',
  NO_CAPACITY_BASIS: 'There is no scheduled capacity to measure against.',
  EVIDENCE_TRUNCATED:
    'There is more evidence than can be read at once; narrow the period.',
};

export type Outcome =
  | { status: 'AVAILABLE' }
  | { status: 'NOT_AVAILABLE'; reason: NotAvailableReason };

/**
 * Decide whether a computed figure may be shown. `valueGap` is the reason the arithmetic itself
 * could not produce a number (for example no capacity to divide by) and only matters once the
 * sample is large enough to have produced one.
 */
export function decide(input: {
  sampleSize: number;
  minSampleSize: number;
  basis: EvidenceBasis;
  requirement: BindingDraft['evidenceRequirement'];
  valueGap: NotAvailableReason | null;
}): Outcome {
  if (input.requirement === 'VERIFIED_ONLY' && input.basis !== 'VERIFIED') {
    return { status: 'NOT_AVAILABLE', reason: 'EVIDENCE_BASIS_NOT_MET' };
  }
  if (input.sampleSize <= 0) {
    return { status: 'NOT_AVAILABLE', reason: 'NO_EVIDENCE' };
  }
  if (input.sampleSize < input.minSampleSize) {
    return { status: 'NOT_AVAILABLE', reason: 'INSUFFICIENT_SAMPLE' };
  }
  if (input.valueGap) {
    return { status: 'NOT_AVAILABLE', reason: input.valueGap };
  }
  return { status: 'AVAILABLE' };
}

const round = (n: number, places: number) => {
  const f = 10 ** places;
  return Math.round((n + Number.EPSILON) * f) / f;
};

export type WorkTypeCount = { workTypeKey: string | null; count: number };

export type ComplexityApplied = {
  mode: 'NONE' | 'WORK_TYPE_WEIGHTS';
  /** What each work type counted for, so a reader can redo the sum. */
  lines: Array<{ workTypeKey: string; weight: number; items: number }>;
  /** Items whose type had no weight; they count as 1 and are listed here. */
  unweightedItems: number;
};

/** Items completed, optionally weighted by an explicit work-type weight (unlisted types count 1). */
export function weightedCompleted(
  items: WorkTypeCount[],
  mode: 'NONE' | 'WORK_TYPE_WEIGHTS',
  weights: Record<string, number> | null,
): { value: number; sampleSize: number; applied: ComplexityApplied } {
  const sampleSize = items.reduce((n, i) => n + i.count, 0);
  if (mode === 'NONE' || !weights) {
    return {
      value: sampleSize,
      sampleSize,
      applied: { mode: 'NONE', lines: [], unweightedItems: 0 },
    };
  }
  let total = 0;
  let unweighted = 0;
  const lines = new Map<string, { weight: number; items: number }>();
  for (const item of items) {
    const w = item.workTypeKey ? weights[item.workTypeKey] : undefined;
    if (w === undefined) {
      total += item.count;
      unweighted += item.count;
      continue;
    }
    total += item.count * w;
    const line = lines.get(item.workTypeKey as string) ?? {
      weight: w,
      items: 0,
    };
    line.items += item.count;
    lines.set(item.workTypeKey as string, line);
  }
  return {
    value: round(total, 2),
    sampleSize,
    applied: {
      mode: 'WORK_TYPE_WEIGHTS',
      lines: [...lines.entries()]
        .map(([workTypeKey, l]) => ({ workTypeKey, ...l }))
        .sort((a, b) => a.workTypeKey.localeCompare(b.workTypeKey)),
      unweightedItems: unweighted,
    },
  };
}

/** Value per hour of scheduled capacity, or null with no denominator (never divided by zero). */
export function perCapacityHour(
  value: number,
  capacityMinutes: number,
): number | null {
  if (!Number.isFinite(capacityMinutes) || capacityMinutes <= 0) return null;
  return round(value / (capacityMinutes / 60), 2);
}

/** Share of `part` in `whole` as a percent to one decimal; null when there is no whole. */
export function percentOf(part: number, whole: number): number | null {
  if (whole <= 0) return null;
  return round((part / whole) * 100, 1);
}

/** Does a completed item meet its due date? Completed exactly at the due instant is on time. */
export function metDueDate(completedAt: Date, dueAt: Date): boolean {
  return completedAt.getTime() <= dueAt.getTime();
}

export type DayWindow = { from: string; to: string };

/** The overlap of two inclusive day windows (YYYY-MM-DD compares as text), or null when disjoint. */
export function overlapDays(
  a: { from: string; to: string | null },
  b: { from: string; to: string | null },
): DayWindow | null {
  const from = a.from > b.from ? a.from : b.from;
  const ends = [a.to, b.to].filter((d): d is string => d !== null);
  if (ends.length === 0) return null;
  const to = ends.reduce((m, d) => (d < m ? d : m));
  return from <= to ? { from, to } : null;
}
