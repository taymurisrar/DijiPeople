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
  minimumOtMinutes?: number | null;
};

export type DayKind = 'NORMAL' | 'WEEKEND' | 'HOLIDAY';

export function multiplierFor(
  policy: PolicyMultipliers,
  kind: DayKind,
): Prisma.Decimal {
  const pick =
    kind === 'HOLIDAY'
      ? policy.holidayOtMultiplier
      : kind === 'WEEKEND'
        ? policy.weekendOtMultiplier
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
}): PremiumDay {
  const none = {
    eligibleMinutes: 0,
    appliedMinutes: ZERO,
    extraEquivalentMinutes: ZERO,
  };
  const eligible = Math.min(
    Math.max(0, input.overtimeMinutes),
    Math.max(0, input.approvedOvertimeMinutes),
  );
  if (eligible <= 0 || input.personRecognisedMinutes <= 0) return none;
  const minimum = input.policy.minimumOtMinutes ?? 0;
  if (minimum > 0 && eligible < minimum) return none;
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
