/*
 * DP-MASTER WP-31.S2. The pure rules of KPI assignment: who a KPI may be given to, whether a
 * scorecard's weights add up, whether a target's bands are ordered for the KPI's direction, and
 * how a new scorecard window sits against the ones an employee already has. Nothing here reads
 * the database, so each rule is proven on its own and the service only supplies the facts.
 */

/** The total every scorecard's weights must reach, in percent. */
export const SCORECARD_TOTAL_WEIGHT = 100;
/** Weights carry at most two decimals; they are compared as whole hundredths, never as floats. */
export const WEIGHT_SCALE = 100;
export const MAX_SCORECARD_ITEMS = 20;
export const MAX_BULK_EMPLOYEES = 100;
export const MAX_TARGET_MAGNITUDE = 1e12;

export interface Eligibility {
  levelIds: readonly string[];
  teamIds: readonly string[];
  workProfileIds: readonly string[];
}

export interface EmployeeProfile {
  levelId: string | null;
  teamId: string | null;
  workProfileIds: readonly string[];
}

export function eligibilityIsOpen(rule: Eligibility): boolean {
  return (
    rule.levelIds.length === 0 &&
    rule.teamIds.length === 0 &&
    rule.workProfileIds.length === 0
  );
}

/**
 * Empty on every dimension means everyone; otherwise the dimensions are alternatives, so an
 * employee is eligible when they hold any listed level, team or work profile.
 */
export function isEligible(rule: Eligibility, p: EmployeeProfile): boolean {
  if (eligibilityIsOpen(rule)) return true;
  return (
    (p.levelId !== null && rule.levelIds.includes(p.levelId)) ||
    (p.teamId !== null && rule.teamIds.includes(p.teamId)) ||
    rule.workProfileIds.some((id) => p.workProfileIds.includes(id))
  );
}

/** A weight as whole hundredths, or null when it is not a positive amount with two decimals. */
export function weightToHundredths(weight: number): number | null {
  if (
    !Number.isFinite(weight) ||
    weight <= 0 ||
    weight > SCORECARD_TOTAL_WEIGHT
  )
    return null;
  const scaled = Math.round(weight * WEIGHT_SCALE);
  return Math.abs(scaled - weight * WEIGHT_SCALE) < 1e-6 ? scaled : null;
}

export interface WeightCheck {
  ok: boolean;
  /** Sum in percent, two decimals. */
  total: number;
  expected: number;
  /** Indexes of weights that are not a positive amount with at most two decimals. */
  malformed: number[];
}

export function checkWeights(weights: readonly number[]): WeightCheck {
  const malformed: number[] = [];
  let sum = 0;
  weights.forEach((w, index) => {
    const h = weightToHundredths(w);
    if (h === null) malformed.push(index);
    else sum += h;
  });
  return {
    ok:
      malformed.length === 0 &&
      weights.length > 0 &&
      sum === SCORECARD_TOTAL_WEIGHT * WEIGHT_SCALE,
    total: sum / WEIGHT_SCALE,
    expected: SCORECARD_TOTAL_WEIGHT,
    malformed,
  };
}

export type Direction = 'HIGHER_IS_BETTER' | 'LOWER_IS_BETTER' | 'NEUTRAL';

export interface TargetBands {
  thresholdValue: number | null;
  targetValue: number;
  stretchValue: number | null;
}

/**
 * Bands run from the least acceptable value to the exceptional one, so their order depends on
 * which way is better. A NEUTRAL measure has a goal and no better side, hence no bands.
 * Returns field problems keyed by the field name; empty when the bands are sound.
 */
export function checkTargetBands(
  direction: Direction,
  t: TargetBands,
): Record<string, string> {
  const problems: Record<string, string> = {};
  const inRange = (v: number | null) =>
    v === null || (Number.isFinite(v) && Math.abs(v) <= MAX_TARGET_MAGNITUDE);
  if (!inRange(t.targetValue) || t.targetValue === null)
    problems.targetValue = 'Enter a target within a reasonable range.';
  if (!inRange(t.thresholdValue))
    problems.thresholdValue = 'Enter a threshold within a reasonable range.';
  if (!inRange(t.stretchValue))
    problems.stretchValue = 'Enter a stretch within a reasonable range.';
  if (Object.keys(problems).length) return problems;

  if (direction === 'NEUTRAL') {
    if (t.thresholdValue !== null)
      problems.thresholdValue =
        'A measure with no better side has a target and no threshold.';
    if (t.stretchValue !== null)
      problems.stretchValue =
        'A measure with no better side has a target and no stretch.';
    return problems;
  }
  const up = direction === 'HIGHER_IS_BETTER';
  const before = (a: number, b: number) => (up ? a <= b : a >= b);
  if (t.thresholdValue !== null && !before(t.thresholdValue, t.targetValue))
    problems.thresholdValue = up
      ? 'The threshold cannot be above the target.'
      : 'The threshold cannot be below the target.';
  if (t.stretchValue !== null && !before(t.targetValue, t.stretchValue))
    problems.stretchValue = up
      ? 'The stretch cannot be below the target.'
      : 'The stretch cannot be above the target.';
  return problems;
}

export interface Window {
  from: string;
  /** Null is open-ended. */
  to: string | null;
}

/** Whether two inclusive day windows share a day. Labels are YYYY-MM-DD, so they compare as text. */
export function windowsOverlap(a: Window, b: Window): boolean {
  const aEndsBeforeB = a.to !== null && a.to < b.from;
  const bEndsBeforeA = b.to !== null && b.to < a.from;
  return !aEndsBeforeB && !bEndsBeforeA;
}

export function dayBefore(label: string): string {
  const d = new Date(`${label}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

export interface ExistingWindow extends Window {
  id: string;
}

export interface OverlapPlan {
  /** Existing rows that share a day with the new window. */
  conflicts: string[];
  /** Rows that started before the new window: they end the day before it starts. */
  toEnd: Array<{ id: string; endsOn: string }>;
  /** Rows that start inside or after the new window: they are cancelled, never rewritten. */
  toCancel: string[];
}

/**
 * Resolves a new window against what an employee already has. Nothing is changed here; the
 * plan lists what a caller who chose to replace would have to end or cancel. A row that starts
 * before the new window is ended the day before it, so the past stays as it was.
 */
export function planOverlap(
  incoming: Window,
  existing: readonly ExistingWindow[],
): OverlapPlan {
  const plan: OverlapPlan = { conflicts: [], toEnd: [], toCancel: [] };
  for (const row of existing) {
    if (!windowsOverlap(incoming, row)) continue;
    plan.conflicts.push(row.id);
    if (row.from < incoming.from) {
      plan.toEnd.push({ id: row.id, endsOn: dayBefore(incoming.from) });
    } else {
      plan.toCancel.push(row.id);
    }
  }
  return plan;
}

/**
 * A new scorecard may not start in the past: that would silently change a period that has
 * already been lived. Both labels are tenant-zone calendar days.
 */
export function isRetroactive(effectiveFrom: string, today: string): boolean {
  return effectiveFrom < today;
}

/** Whether an assignment window sits inside the window the published version is in force. */
export function insideVersionWindow(
  window: Window,
  version: { effectiveFrom: string | null; effectiveTo: string | null },
): boolean {
  if (version.effectiveFrom !== null && window.from < version.effectiveFrom)
    return false;
  if (version.effectiveTo !== null) {
    if (window.to === null || window.to > version.effectiveTo) return false;
  }
  return true;
}
