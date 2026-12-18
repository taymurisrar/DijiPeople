import { addMonthsLabel } from './work-zone';
import { hoursBudget, type HoursBudget } from './work-planning-math';

/*
 * DP-MASTER WP-15.S2 residual 2. Recurring retainer periods and their balance, pure.
 *
 * A period is a whole number of calendar months counted from the anchor date, so a
 * monthly retainer anchored on the 15th runs 15th to 15th and an annual one runs
 * anniversary to anniversary. Boundaries are calendar DATES; the service turns a date
 * into an instant with the effective zone (work-zone.ts), so a period that contains a
 * daylight-saving transition is a day shorter or longer in hours and nothing here
 * has to know. An anchor on the 29th-31st clamps to the end of a shorter month, always
 * computed from the anchor itself so it never drifts.
 *
 * Carry-over is deliberately minimal: none by default, or the previous period's
 * unused hours into the next one, one period only (it never compounds).
 */

export type RetainerPeriodKind =
  | 'MONTHLY'
  | 'QUARTERLY'
  | 'ANNUAL'
  | 'EVERY_N_MONTHS';

export const MAX_INTERVAL_MONTHS = 12;

/** The month count a period kind means; EVERY_N_MONTHS carries its own. */
export function intervalMonthsFor(
  period: RetainerPeriodKind,
  intervalMonths: number | null | undefined,
): number | null {
  if (period === 'MONTHLY') return 1;
  if (period === 'QUARTERLY') return 3;
  if (period === 'ANNUAL') return 12;
  return Number.isInteger(intervalMonths) &&
    intervalMonths! >= 1 &&
    intervalMonths! <= MAX_INTERVAL_MONTHS
    ? intervalMonths!
    : null;
}

export type PeriodBounds = {
  index: number;
  /** Inclusive first date of the period. */
  startLabel: string;
  /** Exclusive: the first date of the next period. */
  endLabel: string;
};

export function periodBounds(
  anchor: string,
  intervalMonths: number,
  index: number,
): PeriodBounds {
  return {
    index,
    startLabel: addMonthsLabel(anchor, index * intervalMonths),
    endLabel: addMonthsLabel(anchor, (index + 1) * intervalMonths),
  };
}

/** The period holding `day`; index is negative for a day before the anchor. */
export function periodOn(
  anchor: string,
  intervalMonths: number,
  day: string,
): PeriodBounds {
  const [ay, am] = anchor.split('-').map(Number);
  const [dy, dm] = day.split('-').map(Number);
  let index = Math.floor(((dy - ay) * 12 + (dm - am)) / intervalMonths);
  while (periodBounds(anchor, intervalMonths, index).startLabel > day)
    index -= 1;
  while (periodBounds(anchor, intervalMonths, index).endLabel <= day)
    index += 1;
  return periodBounds(anchor, intervalMonths, index);
}

export type RetainerBalance =
  | {
      available: true;
      allocatedMinutes: number;
      carriedOverMinutes: number;
      consumedMinutes: number;
      /** Allocation plus carry-over, less consumption; negative when overrun. */
      remainingMinutes: number;
      hours: HoursBudget;
    }
  | { available: false; reason: 'UNAVAILABLE_NO_HOURS_ALLOCATION' };

export function retainerBalance(input: {
  allocatedMinutes: number | null;
  carryOver: 'NONE' | 'UNUSED_HOURS_ONE_PERIOD';
  consumedMinutes: number;
  /**
   * Consumption in the period before this one, or null when there was no earlier
   * period inside the retainer's effective window (nothing to carry).
   */
  previousConsumedMinutes: number | null;
}): RetainerBalance {
  if (input.allocatedMinutes === null || input.allocatedMinutes <= 0)
    return { available: false, reason: 'UNAVAILABLE_NO_HOURS_ALLOCATION' };
  const carried =
    input.carryOver === 'UNUSED_HOURS_ONE_PERIOD' &&
    input.previousConsumedMinutes !== null
      ? Math.max(0, input.allocatedMinutes - input.previousConsumedMinutes)
      : 0;
  const allocation = input.allocatedMinutes + carried;
  return {
    available: true,
    allocatedMinutes: input.allocatedMinutes,
    carriedOverMinutes: carried,
    consumedMinutes: input.consumedMinutes,
    remainingMinutes: allocation - input.consumedMinutes,
    hours: hoursBudget(allocation / 60, input.consumedMinutes),
  };
}

/** True when two effective windows (inclusive dates, null = open) overlap. */
export function windowsCollide(
  a: { effectiveFrom: string; effectiveTo: string | null },
  b: { effectiveFrom: string; effectiveTo: string | null },
): boolean {
  return (
    (a.effectiveTo === null || a.effectiveTo >= b.effectiveFrom) &&
    (b.effectiveTo === null || b.effectiveTo >= a.effectiveFrom)
  );
}
