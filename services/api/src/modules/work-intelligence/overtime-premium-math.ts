import { Prisma } from '@prisma/client';

/*
 * DP-MASTER WP-15.S2 residual 3. The premium on ELIGIBLE, APPROVED overtime, pure.
 *
 * Overtime here is recognised work minutes past the day's own net capacity
 * (computeOvertime). It earns a premium only when ALL hold: the person's employment
 * type is overtime-eligible, an active OvertimePolicy resolves for them on that day,
 * and attendance carries APPROVED overtime minutes for that day. The premium minutes
 * are the smaller of the work overtime and the approved overtime, so a policy can
 * never pay for more overtime than work evidence shows, nor work evidence for more
 * than a manager approved.
 *
 * Nothing is costed twice. The day's base minutes are costed once at the base rate
 * (costOf); this returns only the increment, premium minutes x (multiplier - 1), as
 * base-rate-equivalent minutes. A project carries its share of the person's day: the
 * premium is split by that project's share of the day's recognised minutes.
 */

export type PolicyMultipliers = {
  /** OvertimePolicy.rateMultiplier: the fallback for every kind of day. */
  rateMultiplier: Prisma.Decimal | number | string;
  normalOtMultiplier?: Prisma.Decimal | number | string | null;
  weekendOtMultiplier?: Prisma.Decimal | number | string | null;
  holidayOtMultiplier?: Prisma.Decimal | number | string | null;
  nightOtMultiplier?: Prisma.Decimal | number | string | null;
  minimumOtMinutes?: number | null;
  /** OvertimePolicy.maximumOtHours: the most premium overtime per calculation period. */
  maximumOtHours?: Prisma.Decimal | number | string | null;
  /** OvertimePolicy.roundToMinutes: premium minutes are floored to this step. */
  roundToMinutes?: number | null;
};

export type DayKind = 'NORMAL' | 'WEEKEND' | 'HOLIDAY' | 'NIGHT';

export type CalculationPeriod = 'DAILY' | 'WEEKLY' | 'MONTHLY';

/**
 * The bucket a cap is counted in. A week runs Monday to Sunday and a month is the
 * calendar month, both on the person's own work-day key.
 */
export function capBucket(day: string, period: CalculationPeriod): string {
  if (period === 'MONTHLY') return day.slice(0, 7);
  if (period === 'DAILY') return day;
  const at = new Date(`${day}T00:00:00.000Z`);
  const sinceMonday = (at.getUTCDay() + 6) % 7;
  return new Date(at.getTime() - sinceMonday * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

/**
 * True when [fromDay, toDay) starts and ends on bucket boundaries, so a cap counted
 * inside it has seen every day of every bucket it touches.
 */
export function windowHoldsWholeBuckets(
  fromDay: string,
  toDayExclusive: string,
  period: CalculationPeriod,
): boolean {
  if (period === 'DAILY') return true;
  const starts = (day: string) =>
    period === 'MONTHLY' ? day.endsWith('-01') : capBucket(day, period) === day;
  return starts(fromDay) && starts(toDayExclusive);
}

/** Cap in whole minutes, or null when the policy sets none. */
export function capMinutes(policy: PolicyMultipliers): number | null {
  if (policy.maximumOtHours === null || policy.maximumOtHours === undefined)
    return null;
  return Math.floor(
    new Prisma.Decimal(policy.maximumOtHours).times(60).toNumber(),
  );
}

export function multiplierFor(
  policy: PolicyMultipliers,
  kind: DayKind,
): Prisma.Decimal {
  // One multiplier per day, never stacked: a night shift worked on a holiday is paid
  // the holiday multiplier, not holiday times night.
  const pick =
    kind === 'HOLIDAY'
      ? policy.holidayOtMultiplier
      : kind === 'WEEKEND'
        ? policy.weekendOtMultiplier
        : kind === 'NIGHT'
          ? (policy.nightOtMultiplier ?? policy.normalOtMultiplier)
          : policy.normalOtMultiplier;
  return new Prisma.Decimal(pick ?? policy.rateMultiplier);
}

export type PremiumDay = {
  /** Premium minutes for the whole person-day, before the project share. */
  eligibleMinutes: number;
  /** This project's share of those minutes (fractional). */
  appliedMinutes: Prisma.Decimal;
  /** Extra base-rate-equivalent minutes: appliedMinutes x (multiplier - 1). */
  extraEquivalentMinutes: Prisma.Decimal;
};

const ZERO = new Prisma.Decimal(0);

export function premiumForDay(input: {
  overtimeMinutes: number;
  approvedOvertimeMinutes: number;
  projectMinutes: number;
  personRecognisedMinutes: number;
  policy: PolicyMultipliers;
  dayKind: DayKind;
  /** Premium minutes already paid earlier in the same cap bucket. */
  usedInBucketMinutes?: number;
}): PremiumDay {
  const none = {
    eligibleMinutes: 0,
    appliedMinutes: ZERO,
    extraEquivalentMinutes: ZERO,
  };
  const raw = Math.min(
    Math.max(0, input.overtimeMinutes),
    Math.max(0, input.approvedOvertimeMinutes),
  );
  if (raw <= 0 || input.personRecognisedMinutes <= 0) return none;
  const minimum = input.policy.minimumOtMinutes ?? 0;
  if (minimum > 0 && raw < minimum) return none;
  // Rounding floors to the step, so rounding can never pay beyond what was approved.
  const step = input.policy.roundToMinutes ?? 0;
  const rounded = step > 1 ? Math.floor(raw / step) * step : raw;
  const cap = capMinutes(input.policy);
  const eligible =
    cap === null
      ? rounded
      : Math.max(0, Math.min(rounded, cap - (input.usedInBucketMinutes ?? 0)));
  if (eligible <= 0) return none;
  const multiplier = multiplierFor(input.policy, input.dayKind);
  if (multiplier.lte(1)) return none;
  const applied = new Prisma.Decimal(eligible)
    .times(Math.min(input.projectMinutes, input.personRecognisedMinutes))
    .div(input.personRecognisedMinutes);
  return {
    eligibleMinutes: eligible,
    appliedMinutes: applied,
    extraEquivalentMinutes: applied.times(multiplier.minus(1)),
  };
}
