import { Prisma } from '@prisma/client';

/*
 * DP-MASTER WP-15.S1 (M08). Effective-dated labor rates and the cost arithmetic.
 *
 * Money is Decimal throughout and rounded once, at the end, to two places. A day
 * with no rate in force is reported as unrated minutes; it is never costed at zero,
 * because "no rate" and "free" are different statements. Currencies are never added
 * to each other: every total is per currency.
 */

export type RateWindow = {
  id?: string;
  amount: Prisma.Decimal | string | number;
  currency: string;
  /** Inclusive calendar date, YYYY-MM-DD (UTC). */
  effectiveFrom: string;
  /** Inclusive; null = open ended. */
  effectiveTo: string | null;
};

const DAY = 86_400_000;

export const MAX_RATE_PER_HOUR = 1_000_000;

/** `date` shifted by whole days, as YYYY-MM-DD. */
export function shiftDay(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) + days * DAY)
    .toISOString()
    .slice(0, 10);
}

export function windowsOverlap(
  a: Pick<RateWindow, 'effectiveFrom' | 'effectiveTo'>,
  b: Pick<RateWindow, 'effectiveFrom' | 'effectiveTo'>,
): boolean {
  const aEndsBeforeBStarts =
    a.effectiveTo !== null && a.effectiveTo < b.effectiveFrom;
  const bEndsBeforeAStarts =
    b.effectiveTo !== null && b.effectiveTo < a.effectiveFrom;
  return !aEndsBeforeBStarts && !bEndsBeforeAStarts;
}

export type RateChangePlan =
  | { ok: true; endPrevious: { id: string; effectiveTo: string } | null }
  | { ok: false; reason: 'OVERLAP' | 'BEFORE_OPEN_RATE' | 'INVALID_WINDOW' };

/**
 * A new rate begins on `next.effectiveFrom`. An open-ended rate that began earlier
 * is ended the day before, in the same transaction, so the old window is preserved
 * and nothing is rewritten. Anything else that overlaps is refused.
 */
export function planRateChange(
  existing: Array<RateWindow & { id: string }>,
  next: Pick<RateWindow, 'effectiveFrom' | 'effectiveTo'>,
): RateChangePlan {
  if (next.effectiveTo !== null && next.effectiveTo < next.effectiveFrom) {
    return { ok: false, reason: 'INVALID_WINDOW' };
  }
  let endPrevious: { id: string; effectiveTo: string } | null = null;
  for (const row of existing) {
    if (!windowsOverlap(row, next)) continue;
    // Only an open-ended rate that began strictly before the new one, and only when
    // the new rate is itself open ended, is ended rather than refused.
    if (
      row.effectiveTo === null &&
      row.effectiveFrom < next.effectiveFrom &&
      next.effectiveTo === null &&
      !endPrevious
    ) {
      endPrevious = {
        id: row.id,
        effectiveTo: shiftDay(next.effectiveFrom, -1),
      };
      continue;
    }
    return {
      ok: false,
      reason:
        row.effectiveFrom >= next.effectiveFrom
          ? 'BEFORE_OPEN_RATE'
          : 'OVERLAP',
    };
  }
  return { ok: true, endPrevious };
}

/** The rate in force on a day, or null. Windows never overlap, so there is one. */
export function rateOn(rates: RateWindow[], day: string): RateWindow | null {
  return (
    rates.find(
      (r) =>
        r.effectiveFrom <= day &&
        (r.effectiveTo === null || r.effectiveTo >= day),
    ) ?? null
  );
}

export type CostResult = {
  /**
   * Per currency, hourly amount x hours, rounded once to two places. When overtime
   * premium applies it is INCLUDED here (base once + increment), still rounded once.
   */
  byCurrency: Array<{ currency: string; amount: string; minutes: number }>;
  /** Minutes on days where no rate was in force. */
  unratedMinutes: number;
  /**
   * WP-15.S2: the overtime premium increment inside byCurrency (total less base, so
   * the two always add up). Empty when no premium was applied.
   */
  overtimePremium: Array<{ currency: string; amount: string }>;
};

/**
 * minutesByDay[person] : day -> minutes; ratesByPerson : that person's rates.
 *
 * `premiumEquivalent` is optional: person -> day -> extra base-rate-equivalent minutes
 * (overtime minutes x (multiplier - 1)). The base minutes of that day are costed once at
 * the rate in force; only the increment is added on top, never the minutes again at
 * the full multiplied rate. A day without a rate adds no premium (its minutes are
 * already reported as unrated).
 */
export function costOf(
  minutesByPerson: Map<string, Record<string, number>>,
  ratesByPerson: Map<string, RateWindow[]>,
  premiumEquivalent?: Map<string, Record<string, Prisma.Decimal>>,
): CostResult {
  const totals = new Map<
    string,
    { raw: Prisma.Decimal; premium: Prisma.Decimal; minutes: number }
  >();
  let unrated = 0;
  for (const [person, byDay] of minutesByPerson) {
    const rates = ratesByPerson.get(person) ?? [];
    for (const [day, minutes] of Object.entries(byDay)) {
      if (minutes <= 0) continue;
      const rate = rateOn(rates, day);
      if (!rate) {
        unrated += minutes;
        continue;
      }
      const bucket = totals.get(rate.currency) ?? {
        raw: new Prisma.Decimal(0),
        premium: new Prisma.Decimal(0),
        minutes: 0,
      };
      // hourly amount x minutes, divided by 60 only once the sum is known.
      bucket.raw = bucket.raw.plus(
        new Prisma.Decimal(rate.amount).times(minutes),
      );
      const extra = premiumEquivalent?.get(person)?.[day];
      if (extra && extra.gt(0)) {
        bucket.premium = bucket.premium.plus(
          new Prisma.Decimal(rate.amount).times(extra),
        );
      }
      bucket.minutes += minutes;
      totals.set(rate.currency, bucket);
    }
  }
  const money = (raw: Prisma.Decimal) =>
    raw.div(60).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
  const sorted = [...totals.entries()].sort(([x], [y]) => x.localeCompare(y));
  return {
    byCurrency: sorted.map(([currency, bucket]) => ({
      currency,
      amount: money(bucket.raw.plus(bucket.premium)).toFixed(2),
      minutes: bucket.minutes,
    })),
    unratedMinutes: unrated,
    overtimePremium: sorted
      .filter(([, bucket]) => bucket.premium.gt(0))
      .map(([currency, bucket]) => ({
        currency,
        amount: money(bucket.raw.plus(bucket.premium))
          .minus(money(bucket.raw))
          .toFixed(2),
      })),
  };
}

export type MarginLine = {
  currency: string;
  cost: string | null;
  billableValue: string | null;
  /** null when either side is missing for that currency. */
  margin: string | null;
};

export function marginOf(
  cost: CostResult['byCurrency'],
  value: CostResult['byCurrency'] | null,
): MarginLine[] {
  const currencies = new Set([
    ...cost.map((c) => c.currency),
    ...(value ?? []).map((v) => v.currency),
  ]);
  return [...currencies].sort().map((currency) => {
    const c = cost.find((x) => x.currency === currency)?.amount ?? null;
    const v = value?.find((x) => x.currency === currency)?.amount ?? null;
    return {
      currency,
      cost: c,
      billableValue: v,
      margin:
        c !== null && v !== null
          ? new Prisma.Decimal(v).minus(c).toFixed(2)
          : null,
    };
  });
}
