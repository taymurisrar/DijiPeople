/*
 * DP-MASTER WP-12.S2. The gap between what a requirement asks of a person and the skill
 * they currently hold. Pure, so the rules are provable without a database.
 *
 * The rule that matters most: a person with NO record of a required skill is never
 * reported as "zero". Until the grace period has run out (or when the requirement is only
 * desired) the answer is UNAVAILABLE - we do not know yet - and only a mandatory
 * requirement whose grace period has elapsed becomes MISSING.
 *
 * Owner decision D-12.2 (adopted default): the grace period counts from the later of the
 * requirement's start and the person's hire date, in whole UTC days.
 */
export type GapStatus = 'MET' | 'BELOW' | 'MISSING' | 'UNAVAILABLE';

export type GapInput = {
  minRank: number;
  isMandatory: boolean;
  graceDays: number;
  requirementStart: Date;
  hireDate: Date;
  today: Date;
  held: { rank: number } | null;
};

export type GapResult = {
  status: GapStatus;
  /** Ranks short of the minimum; null unless the person holds the skill below it. */
  gap: number | null;
  graceEndsOn: string;
};

const DAY = 86_400_000;
const utcDay = (d: Date) =>
  Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());

export function graceEnd(
  requirementStart: Date,
  hireDate: Date,
  graceDays: number,
): number {
  return Math.max(utcDay(requirementStart), utcDay(hireDate)) + graceDays * DAY;
}

export function evaluateGap(input: GapInput): GapResult {
  const end = graceEnd(input.requirementStart, input.hireDate, input.graceDays);
  const graceEndsOn = new Date(end).toISOString().slice(0, 10);
  if (input.held) {
    return input.held.rank >= input.minRank
      ? { status: 'MET', gap: 0, graceEndsOn }
      : { status: 'BELOW', gap: input.minRank - input.held.rank, graceEndsOn };
  }
  if (input.isMandatory && utcDay(input.today) >= end) {
    return { status: 'MISSING', gap: null, graceEndsOn };
  }
  return { status: 'UNAVAILABLE', gap: null, graceEndsOn };
}

/** A spreadsheet cell that could be read as a formula is made inert. */
export function csvCell(value: string | number | null): string {
  const text = value === null ? '' : String(value);
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
