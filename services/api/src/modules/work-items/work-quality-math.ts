import { createHash } from 'crypto';

/*
 * DP-MASTER WP-37.S1. The arithmetic of quality contracts, with no database in it so
 * every rule is provable by hand.
 *
 * Three rules this file exists to keep:
 *   1. A rate is a share of REVIEWED samples. A sample nobody has reviewed yet (or one
 *      a reviewer waived) is not a failure and is not in the denominator.
 *   2. A rate whose denominator is zero is Unavailable, with a reason. It is never 0%
 *      and never 100%.
 *   3. There is no composite score. Accepted, rework and defect are reported side by
 *      side, each against the same denominator.
 */

export const CRITERION_RESULTS = ['PASS', 'FAIL', 'NOT_APPLICABLE'] as const;
export type CriterionResult = (typeof CRITERION_RESULTS)[number];
export const QUALITY_OUTCOMES = ['ACCEPTED', 'REWORK', 'DEFECT'] as const;
export type QualityOutcome = (typeof QUALITY_OUTCOMES)[number];

export type RubricCriterion = { key: string; label: string; required: boolean };
export type RubricDefinition = { criteria: RubricCriterion[] };
export type CriterionScore = { key: string; result: CriterionResult };

const KEY = /^[a-z][a-z0-9_-]{0,39}$/;
export const MAX_CRITERIA = 50;

/** Structural problems with a rubric definition; empty means valid. */
export function validateRubricDefinition(definition: unknown): string[] {
  if (
    typeof definition !== 'object' ||
    definition === null ||
    Array.isArray(definition)
  ) {
    return ['The definition must be an object with a criteria list.'];
  }
  const extra = Object.keys(definition).filter((k) => k !== 'criteria');
  if (extra.length) return [`Unknown field: ${extra[0]}.`];
  const criteria = (definition as { criteria?: unknown }).criteria;
  if (!Array.isArray(criteria) || criteria.length === 0) {
    return ['A rubric needs at least one criterion.'];
  }
  if (criteria.length > MAX_CRITERIA) {
    return [`A rubric holds at most ${MAX_CRITERIA} criteria.`];
  }
  const problems: string[] = [];
  const seen = new Set<string>();
  criteria.forEach((raw: unknown, i) => {
    const at = `Criterion ${i + 1}`;
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      problems.push(`${at} must be an object.`);
      return;
    }
    const c = raw as Record<string, unknown>;
    const unknown = Object.keys(c).filter(
      (k) => !['key', 'label', 'required'].includes(k),
    );
    if (unknown.length)
      problems.push(`${at} has an unknown field: ${unknown[0]}.`);
    if (typeof c.key !== 'string' || !KEY.test(c.key)) {
      problems.push(
        `${at} needs a key of lowercase letters, digits, - or _ (max 40).`,
      );
    } else if (seen.has(c.key)) {
      problems.push(`${at} repeats the key "${c.key}".`);
    } else {
      seen.add(c.key);
    }
    if (
      typeof c.label !== 'string' ||
      c.label.trim().length < 1 ||
      c.label.length > 200
    ) {
      problems.push(`${at} needs a label of 1 to 200 characters.`);
    }
    if (typeof c.required !== 'boolean') {
      problems.push(`${at} must say whether it is required.`);
    }
  });
  return problems;
}

/** The share of buckets a plan draws, in basis points: 10% = 1000. */
export const BUCKETS = 10_000;

/**
 * A work item's place on a plan's dice, 0..9999. A pure function of (plan, item), so
 * the same finished work is always in or out of the sample, whoever draws and however
 * often. It is not secret: a sample is a fair cut, not a hidden one.
 */
export function sampleBucket(planId: string, workItemId: string): number {
  const digest = createHash('sha256')
    .update(`${planId}:${workItemId}`)
    .digest();
  return digest.readUInt32BE(0) % BUCKETS;
}

export function isSampled(
  planId: string,
  workItemId: string,
  ratePercent: number,
): boolean {
  return sampleBucket(planId, workItemId) < Math.round(ratePercent * 100);
}

/**
 * What a reviewer may submit against a pinned version. Returns problems (empty = valid).
 *  - every key must belong to the version; none twice;
 *  - every REQUIRED criterion must be answered;
 *  - ACCEPTED cannot carry a failed required criterion, and carries no defect category;
 *  - REWORK and DEFECT need a failed criterion or a note saying why;
 *  - DEFECT needs a category.
 */
export function validateReviewSubmission(
  definition: RubricDefinition,
  input: {
    outcome: QualityOutcome;
    results: CriterionScore[];
    defectCategoryKey?: string | null;
    note?: string | null;
  },
): string[] {
  const problems: string[] = [];
  const byKey = new Map(definition.criteria.map((c) => [c.key, c]));
  const answered = new Map<string, CriterionResult>();
  for (const r of input.results) {
    if (!byKey.has(r.key)) {
      problems.push(`"${r.key}" is not a criterion of this rubric version.`);
    } else if (answered.has(r.key)) {
      problems.push(`"${r.key}" is answered more than once.`);
    } else {
      answered.set(r.key, r.result);
    }
  }
  for (const c of definition.criteria) {
    if (c.required && !answered.has(c.key)) {
      problems.push(`The required criterion "${c.key}" is not answered.`);
    }
  }
  const failedRequired = definition.criteria.some(
    (c) => c.required && answered.get(c.key) === 'FAIL',
  );
  const anyFailed = [...answered.values()].some((v) => v === 'FAIL');
  const hasNote = (input.note ?? '').trim().length > 0;
  if (input.outcome === 'ACCEPTED') {
    if (failedRequired) {
      problems.push(
        'A sample with a failed required criterion is not accepted.',
      );
    }
    if (input.defectCategoryKey) {
      problems.push('An accepted sample has no defect category.');
    }
  } else {
    if (!anyFailed && !hasNote) {
      problems.push('Name a failed criterion or say why in the note.');
    }
    if (input.outcome === 'DEFECT' && !input.defectCategoryKey) {
      problems.push('A defect needs a defect category.');
    }
  }
  return problems;
}

export type Counts = {
  /** Every sample drawn in the cohort, whatever has happened to it since. */
  sampled: number;
  pending: number;
  waived: number;
  reviewed: number;
  accepted: number;
  rework: number;
  defect: number;
};

export const EMPTY_COUNTS: Counts = {
  sampled: 0,
  pending: 0,
  waived: 0,
  reviewed: 0,
  accepted: 0,
  rework: 0,
  defect: 0,
};

export type UnavailableReason = 'NO_SAMPLES' | 'NO_REVIEWED_SAMPLES';

export type Rate =
  | { available: true; percent: number; numerator: number; denominator: number }
  | { available: false; reason: UnavailableReason };

/**
 * numerator / denominator as a percentage to one decimal, or Unavailable. `sampled`
 * lets the reason say whether nothing was sampled or nothing has been reviewed yet.
 */
export function rate(
  numerator: number,
  denominator: number,
  sampled: number,
): Rate {
  if (denominator <= 0) {
    return {
      available: false,
      reason: sampled <= 0 ? 'NO_SAMPLES' : 'NO_REVIEWED_SAMPLES',
    };
  }
  return {
    available: true,
    percent: Math.round((numerator / denominator) * 1000) / 10,
    numerator,
    denominator,
  };
}

export type QualityFigures = Counts & {
  acceptedRate: Rate;
  reworkRate: Rate;
  defectRate: Rate;
  /**
   * Of the samples that can still be reviewed (not waived), the share that has been.
   * Tells a reader how much of the sample the other rates stand on.
   */
  reviewCoverage: Rate;
};

export function figures(counts: Counts): QualityFigures {
  const reviewable = counts.sampled - counts.waived;
  return {
    ...counts,
    acceptedRate: rate(counts.accepted, counts.reviewed, counts.sampled),
    reworkRate: rate(counts.rework, counts.reviewed, counts.sampled),
    defectRate: rate(counts.defect, counts.reviewed, counts.sampled),
    reviewCoverage: rate(counts.reviewed, reviewable, counts.sampled),
  };
}

export type ReviewFact = {
  status: 'PENDING' | 'REVIEWED' | 'WAIVED';
  outcome: QualityOutcome | null;
};

/** Folds review rows into counts. A REVIEWED row without an outcome is not counted. */
export function tally(rows: ReviewFact[]): Counts {
  const c = { ...EMPTY_COUNTS };
  for (const r of rows) {
    c.sampled += 1;
    if (r.status === 'PENDING') c.pending += 1;
    else if (r.status === 'WAIVED') c.waived += 1;
    else if (r.outcome) {
      c.reviewed += 1;
      if (r.outcome === 'ACCEPTED') c.accepted += 1;
      else if (r.outcome === 'REWORK') c.rework += 1;
      else c.defect += 1;
    }
  }
  return c;
}
