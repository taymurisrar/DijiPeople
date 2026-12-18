import { Prisma } from '@prisma/client';
import type { EvidenceRowResult } from './utilization-math';

/*
 * DP-MASTER WP-15.S2. The arithmetic of overtime, billable minutes, budget burn,
 * skill coverage and the delivery forecast, kept pure so every figure can be
 * reproduced by hand (work-planning-math.spec.ts holds the hand-calculated fixtures).
 *
 * Rules this file exists to enforce:
 *   1. Overtime is judged DAY BY DAY against that day's own net capacity. A short
 *      Tuesday never pays for a long Wednesday, and recognised time on a day the
 *      schedule does not work (rest day, leave, holiday) is entirely overtime.
 *   2. Billable minutes come only from approved timesheet entries flagged billable.
 *      A contribution interval carries no billable flag, so it is reported as
 *      unclassified, never silently billable and never silently non-billable.
 *   3. No denominator, no percentage: every ratio is null with a named reason.
 *   4. A forecast is a range with its assumptions, never a single confident date.
 *      Without estimates, capacity or history it says Unavailable and why.
 */

export type Unavailable<R extends string> = { available: false; reason: R };

/* ------------------------------------------------------------------ overtime */

export type OvertimeDay = {
  recognisedMinutes: number;
  /** That day's net capacity; 0 on a day the schedule does not work. */
  capacityMinutes: number;
  overtimeMinutes: number;
  /** BEYOND_SCHEDULE worked past the day's hours; OFF_SCHEDULE on a day not worked. */
  kind: 'BEYOND_SCHEDULE' | 'OFF_SCHEDULE';
};

export type OvertimeFigures = {
  overtimeMinutes: number;
  overtimeDays: number;
  /** Whole percent of net capacity, or null when there is no capacity to compare. */
  overtimePercentOfCapacity: number | null;
  unavailableReason: 'UNAVAILABLE_NO_CAPACITY' | null;
  byDay: Record<string, OvertimeDay>;
};

export function computeOvertime(input: {
  recognisedByDay: Record<string, number>;
  netByDay: Record<string, number>;
  netCapacityMinutes: number;
}): OvertimeFigures {
  const byDay: Record<string, OvertimeDay> = {};
  let total = 0;
  for (const [day, recognised] of Object.entries(input.recognisedByDay).sort(
    ([a], [b]) => a.localeCompare(b),
  )) {
    const capacity = Math.max(0, input.netByDay[day] ?? 0);
    const overtime = Math.max(0, recognised - capacity);
    if (overtime <= 0) continue;
    total += overtime;
    byDay[day] = {
      recognisedMinutes: recognised,
      capacityMinutes: capacity,
      overtimeMinutes: overtime,
      kind: capacity > 0 ? 'BEYOND_SCHEDULE' : 'OFF_SCHEDULE',
    };
  }
  const hasCapacity = input.netCapacityMinutes > 0;
  return {
    overtimeMinutes: total,
    overtimeDays: Object.keys(byDay).length,
    overtimePercentOfCapacity: hasCapacity
      ? Math.round((total * 100) / input.netCapacityMinutes)
      : null,
    unavailableReason: hasCapacity ? null : 'UNAVAILABLE_NO_CAPACITY',
    byDay,
  };
}

/* ------------------------------------------------------------------ billable */

export type BillableFigures = {
  billableMinutes: number;
  /** Approved timesheet time that is explicitly not billable. */
  nonBillableMinutes: number;
  /** Recognised time that cannot carry a billable flag (verified contributions). */
  unclassifiedMinutes: number;
  /** Whole percent of recognised minutes, or null with a reason. */
  billablePercent: number | null;
  unavailableReason: 'UNAVAILABLE_NO_RECOGNISED_TIME' | null;
};

export function computeBillable(
  rows: Array<
    Pick<
      EvidenceRowResult,
      'kind' | 'billable' | 'countedMinutes' | 'projectId'
    >
  >,
  projectId?: string,
): BillableFigures {
  let billable = 0;
  let nonBillable = 0;
  let unclassified = 0;
  for (const row of rows) {
    if (projectId !== undefined && row.projectId !== projectId) continue;
    if (row.countedMinutes <= 0) continue;
    if (row.kind === 'CONTRIBUTION') unclassified += row.countedMinutes;
    else if (row.billable) billable += row.countedMinutes;
    else nonBillable += row.countedMinutes;
  }
  const recognised = billable + nonBillable + unclassified;
  return {
    billableMinutes: billable,
    nonBillableMinutes: nonBillable,
    unclassifiedMinutes: unclassified,
    billablePercent:
      recognised > 0 ? Math.round((billable * 100) / recognised) : null,
    unavailableReason: recognised > 0 ? null : 'UNAVAILABLE_NO_RECOGNISED_TIME',
  };
}

/* ------------------------------------------------------------------- budgets */

/** The share of a budget consumed at which it is called AT_RISK. */
export const BUDGET_AT_RISK_PERCENT = 80;

export type BudgetStatus = 'WITHIN' | 'AT_RISK' | 'EXCEEDED';

export type HoursBudget =
  | {
      available: true;
      budgetMinutes: number;
      consumedMinutes: number;
      /** Negative when the budget is overrun. */
      remainingMinutes: number;
      overrunMinutes: number;
      burnPercent: number;
      status: BudgetStatus;
    }
  | Unavailable<'UNAVAILABLE_NO_BUDGET'>;

export function hoursBudget(
  budgetHours: number | null,
  consumedMinutes: number,
): HoursBudget {
  if (budgetHours === null || !Number.isFinite(budgetHours) || budgetHours <= 0)
    return { available: false, reason: 'UNAVAILABLE_NO_BUDGET' };
  const budgetMinutes = Math.round(budgetHours * 60);
  const burn = Math.round((consumedMinutes * 100) / budgetMinutes);
  return {
    available: true,
    budgetMinutes,
    consumedMinutes,
    remainingMinutes: budgetMinutes - consumedMinutes,
    overrunMinutes: Math.max(0, consumedMinutes - budgetMinutes),
    burnPercent: burn,
    status:
      consumedMinutes > budgetMinutes
        ? 'EXCEEDED'
        : burn >= BUDGET_AT_RISK_PERCENT
          ? 'AT_RISK'
          : 'WITHIN',
  };
}

export type MoneyBudget =
  | {
      available: true;
      currency: string;
      budget: string;
      cost: string;
      remaining: string;
      burnPercent: number;
      status: BudgetStatus;
      /** True when some minutes had no cost rate: the cost is a floor, not a total. */
      costIsFloor: boolean;
    }
  | Unavailable<
      | 'UNAVAILABLE_NO_BUDGET'
      | 'UNAVAILABLE_NO_BUDGET_CURRENCY'
      | 'UNAVAILABLE_CURRENCY_MISMATCH'
    >;

/**
 * Cost against a monetary budget. Currencies are never converted: a cost in another
 * currency than the budget's is a mismatch, not a number. Cost in two currencies is
 * also a mismatch, because adding them would be a guess.
 */
export function moneyBudget(
  budgetAmount: Prisma.Decimal | string | number | null,
  budgetCurrency: string | null,
  cost: Array<{ currency: string; amount: string }>,
  unratedMinutes: number,
): MoneyBudget {
  if (budgetAmount === null || new Prisma.Decimal(budgetAmount).lte(0))
    return { available: false, reason: 'UNAVAILABLE_NO_BUDGET' };
  if (!budgetCurrency)
    return { available: false, reason: 'UNAVAILABLE_NO_BUDGET_CURRENCY' };
  const foreign = cost.some((c) => c.currency !== budgetCurrency);
  if (foreign)
    return { available: false, reason: 'UNAVAILABLE_CURRENCY_MISMATCH' };
  const budget = new Prisma.Decimal(budgetAmount);
  const spent = new Prisma.Decimal(
    cost.find((c) => c.currency === budgetCurrency)?.amount ?? 0,
  );
  const burn = Math.round(spent.div(budget).times(100).toNumber());
  return {
    available: true,
    currency: budgetCurrency,
    budget: budget.toFixed(2),
    cost: spent.toFixed(2),
    remaining: budget.minus(spent).toFixed(2),
    burnPercent: burn,
    status: spent.gt(budget)
      ? 'EXCEEDED'
      : burn >= BUDGET_AT_RISK_PERCENT
        ? 'AT_RISK'
        : 'WITHIN',
    costIsFloor: unratedMinutes > 0,
  };
}

/* ------------------------------------------------------------------- skills */

const MAX_SKILLS = 20;
const MAX_SKILL_LENGTH = 60;

/** One skill name as stored and matched: trimmed, lower case, single spaces. */
export function normaliseSkill(text: string): string | null {
  const skill = text.trim().toLowerCase().replace(/\s+/g, ' ');
  return skill && skill.length <= MAX_SKILL_LENGTH ? skill : null;
}

/** `requiredSkills` is free text. Split it, normalise case, de-duplicate, bound it. */
export function parseSkills(text: string | null | undefined): string[] {
  const seen = new Set<string>();
  for (const part of (text ?? '').split(/[,;\n/|]+/)) {
    const skill = part.trim().toLowerCase().replace(/\s+/g, ' ');
    if (skill && skill.length <= MAX_SKILL_LENGTH) seen.add(skill);
    if (seen.size >= MAX_SKILLS) break;
  }
  return [...seen];
}

export type SkillCoverage =
  | {
      available: true;
      skills: Array<{
        skill: string;
        qualifiedPeople: number;
        /** Of those, people whose skill a verifier confirmed (the rest are claims). */
        verifiedPeople: number;
        /** Net capacity of the people who hold this skill; people are not split. */
        netMinutes: number;
      }>;
      /** Skills nobody holds: a gap, reported rather than hidden. */
      gaps: string[];
    }
  | Unavailable<
      | 'UNAVAILABLE_NO_REQUIRED_SKILLS'
      | 'UNAVAILABLE_NO_PEOPLE'
      /** Nobody on the work has any skill recorded: unknown, which is not a gap. */
      | 'UNAVAILABLE_NO_SKILL_RECORDS'
    >;

export function skillCoverage(
  required: string[],
  people: Array<{
    id: string;
    skills: string[];
    /** Subset of `skills` a verifier confirmed; absent means none are. */
    verifiedSkills?: string[];
    netMinutes: number;
  }>,
): SkillCoverage {
  if (!required.length)
    return { available: false, reason: 'UNAVAILABLE_NO_REQUIRED_SKILLS' };
  if (!people.length)
    return { available: false, reason: 'UNAVAILABLE_NO_PEOPLE' };
  // A requirement can only be called a gap when someone's skills are actually known.
  if (!people.some((p) => p.skills.length > 0))
    return { available: false, reason: 'UNAVAILABLE_NO_SKILL_RECORDS' };
  const skills = required.map((skill) => {
    const holders = people.filter((p) => p.skills.includes(skill));
    return {
      skill,
      qualifiedPeople: holders.length,
      verifiedPeople: holders.filter((p) => p.verifiedSkills?.includes(skill))
        .length,
      netMinutes: holders.reduce((sum, p) => sum + p.netMinutes, 0),
    };
  });
  return {
    available: true,
    skills,
    gaps: skills.filter((s) => s.qualifiedPeople === 0).map((s) => s.skill),
  };
}

/* ------------------------------------------------------------------ forecast */

export type ForecastPerson = {
  id: string;
  /** Estimated minutes still to do for this person. */
  remainingMinutes: number;
  /** Net capacity per future day (YYYY-MM-DD), from the person's own schedule. */
  netByDay: Record<string, number>;
  /**
   * Recognised / net capacity over the trailing window, capped at 1; null when the
   * window has no capacity or no recognised time to learn it from.
   */
  focusFactor: number | null;
};

export type ForecastUnavailableReason =
  | 'UNAVAILABLE_NO_ESTIMATES'
  | 'UNAVAILABLE_NO_CAPACITY_IN_HORIZON';

export type DeliveryForecast =
  | {
      available: true;
      /** Every person's remaining estimate fits their net capacity by this day. */
      earliestDate: string;
      /** The same at the person's observed focus factor; null when unlearnable. */
      likelyDate: string | null;
      likelyUnavailableReason: 'UNAVAILABLE_NO_HISTORY' | null;
      remainingMinutes: number;
    }
  | Unavailable<ForecastUnavailableReason>;

/** First day on which cumulative capacity x factor reaches `needed`, or null. */
export function dayCovering(
  netByDay: Record<string, number>,
  needed: number,
  factor: number,
): string | null {
  if (needed <= 0) return null;
  let cumulative = 0;
  for (const day of Object.keys(netByDay).sort()) {
    cumulative += netByDay[day] * factor;
    if (cumulative >= needed) return day;
  }
  return null;
}

/**
 * Remaining estimated work against forward net capacity, person by person (one
 * person's spare time cannot do another person's work), the project finishing when
 * the last person does. Items nobody estimated are not guessed: the caller counts
 * them and tells the reader the forecast covers only what is estimated.
 */
export function forecastDelivery(people: ForecastPerson[]): DeliveryForecast {
  const loaded = people.filter((p) => p.remainingMinutes > 0);
  const remaining = loaded.reduce((sum, p) => sum + p.remainingMinutes, 0);
  if (!loaded.length)
    return { available: false, reason: 'UNAVAILABLE_NO_ESTIMATES' };

  let earliest: string | null = null;
  let likely: string | null = null;
  let likelyKnown = true;
  let beyond = 0;
  for (const person of loaded) {
    const e = dayCovering(person.netByDay, person.remainingMinutes, 1);
    if (!e) {
      beyond += 1;
      continue;
    }
    if (!earliest || e > earliest) earliest = e;
    if (person.focusFactor === null || person.focusFactor <= 0) {
      likelyKnown = false;
    } else {
      const l = dayCovering(
        person.netByDay,
        person.remainingMinutes,
        person.focusFactor,
      );
      if (!l) likelyKnown = false;
      else if (!likely || l > likely) likely = l;
    }
  }
  // One person who cannot finish in the horizon means the project date is unknown,
  // not "the other people's date".
  if (beyond > 0 || !earliest)
    return { available: false, reason: 'UNAVAILABLE_NO_CAPACITY_IN_HORIZON' };
  return {
    available: true,
    earliestDate: earliest,
    likelyDate: likelyKnown ? likely : null,
    likelyUnavailableReason: likelyKnown ? null : 'UNAVAILABLE_NO_HISTORY',
    remainingMinutes: remaining,
  };
}

/** Recognised over net capacity, capped at 1, or null when either is missing. */
export function focusFactorOf(
  recognisedMinutes: number,
  netCapacityMinutes: number,
): number | null {
  if (netCapacityMinutes <= 0 || recognisedMinutes <= 0) return null;
  return Math.min(1, recognisedMinutes / netCapacityMinutes);
}
