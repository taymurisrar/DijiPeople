/*
 * DP-MASTER WP-15.S2. Project budget burn and the delivery forecast on the client:
 * the shapes the API returns and the labels for them. Minutes and dates are shown as
 * received; an Unavailable figure always carries its reason as text, never a zero.
 */

export type Unavailable<R extends string = string> = {
  available: false;
  reason: R;
};

export type BudgetStatus = "WITHIN" | "AT_RISK" | "EXCEEDED";

export type HoursBudget =
  | {
      available: true;
      budgetMinutes: number;
      consumedMinutes: number;
      remainingMinutes: number;
      overrunMinutes: number;
      burnPercent: number;
      status: BudgetStatus;
    }
  | Unavailable;

export type BillableFigures = {
  billableMinutes: number;
  nonBillableMinutes: number;
  unclassifiedMinutes: number;
  billablePercent: number | null;
  unavailableReason: string | null;
};

export type ProjectBudget = {
  projectId: string;
  projectName: string;
  billingType: string;
  window: { from: string; to: string; basis: string };
  budgetBasis: string;
  people: number;
  hours: HoursBudget;
  billable: BillableFigures;
  truncated: boolean;
};

export type DeliveryForecast =
  | {
      available: true;
      earliestDate: string;
      likelyDate: string | null;
      likelyUnavailableReason: string | null;
      remainingMinutes: number;
    }
  | Unavailable;

export type SkillCoverage =
  | {
      available: true;
      skills: Array<{
        skill: string;
        qualifiedPeople: number;
        verifiedPeople: number;
        netMinutes: number;
      }>;
      gaps: string[];
    }
  | Unavailable;

export type RetainerBalance =
  | {
      available: true;
      allocatedMinutes: number;
      carriedOverMinutes: number;
      consumedMinutes: number;
      remainingMinutes: number;
      hours: HoursBudget;
    }
  | Unavailable;

export type RetainerConsumption = {
  projectId: string;
  projectName: string;
  zone: string;
  retainer:
    | Unavailable
    | {
        available: true;
        period: { startsOn: string; endsBefore: string; lengthHours: number };
        carryOver: string;
        balance: RetainerBalance;
      };
  truncated?: boolean;
};

/** Present only for a caller who holds project-costs.read on an Enterprise tenant. */
export type RetainerValue = {
  value:
    | Unavailable
    | {
        available: true;
        currency: string;
        budget: string;
        cost: string;
        remaining: string;
        burnPercent: number;
        status: BudgetStatus;
        costIsFloor: boolean;
      };
};

export type ProjectForecast = {
  projectId: string;
  projectName: string;
  startsOn: string;
  horizonDays: number;
  openItems: number;
  unestimatedItems: number;
  blockedRemainingMinutes: number;
  remainingMinutes: number;
  assumptions: string[];
  forecast: DeliveryForecast;
  skills: SkillCoverage;
  truncated: boolean;
};

export const BUDGET_STATUS_LABELS: Record<BudgetStatus, string> = {
  WITHIN: "Within budget",
  AT_RISK: "At risk",
  EXCEEDED: "Exceeded",
};

export const BUDGET_BASIS_LABELS: Record<string, string> = {
  LIFE_TO_DATE_CONSUMPTION_AGAINST_TOTAL_BUDGET_HOURS:
    "Project life to date, against total budget hours",
  WINDOW_CONSUMPTION_AGAINST_TOTAL_BUDGET_HOURS:
    "This window, against total budget hours",
  BUDGET_HOURS_TAKEN_AS_ALLOWANCE_FOR_THE_WINDOW:
    "Retainer: budget hours taken as this window's allowance",
};

export const UNAVAILABLE_LABELS: Record<string, string> = {
  UNAVAILABLE_NO_BUDGET: "No budget set",
  UNAVAILABLE_NO_ESTIMATES: "No estimated work remains",
  UNAVAILABLE_NO_CAPACITY_IN_HORIZON: "Work does not fit the horizon",
  UNAVAILABLE_NO_HISTORY: "No recent work to learn a pace from",
  UNAVAILABLE_NO_RECOGNISED_TIME: "No recognised time",
  UNAVAILABLE_NO_CAPACITY: "No capacity in this period",
  UNAVAILABLE_NO_BUDGET_CURRENCY: "No budget currency",
  UNAVAILABLE_CURRENCY_MISMATCH: "Cost is in another currency",
  UNAVAILABLE_NO_REQUIRED_SKILLS: "The project lists no required skills",
  UNAVAILABLE_NO_PEOPLE: "Nobody is assigned estimated work",
  UNAVAILABLE_NO_SKILL_RECORDS: "No skills are recorded for these people",
  UNAVAILABLE_NO_RETAINER: "No retainer in force",
  UNAVAILABLE_NO_HOURS_ALLOCATION: "No hours allocated",
};

export function unavailableLabel(reason: string | null | undefined): string {
  return (reason && UNAVAILABLE_LABELS[reason]) || "Unavailable";
}

export const ASSUMPTION_LABELS: Record<string, string> = {
  ONLY_ESTIMATED_WORK_IS_FORECAST: "Only estimated work is forecast",
  BLOCKED_WORK_IS_ASSUMED_TO_CLEAR: "Blocked work is assumed to clear",
  EACH_PERSON_WORKS_ONLY_THEIR_OWN_REMAINING_ESTIMATE:
    "Each person works only their own remaining estimate",
  CAPACITY_IS_THE_PERSONS_OWN_SCHEDULE_LESS_LEAVE_AND_HOLIDAYS:
    "Capacity is each person's schedule less leave and holidays",
  // WP-38.S3: recorded equipment outages now also reduce capacity.
  CAPACITY_IS_THE_PERSONS_OWN_SCHEDULE_LESS_LEAVE_HOLIDAYS_AND_RECORDED_OUTAGES:
    "Capacity is each person's schedule less leave, holidays and recorded equipment outages",
  DAYS_ARE_THE_TENANT_WALL_CLOCK_DAYS_NOT_UTC_DAYS:
    "Days follow the tenant's local clock",
  SKILL_COVERAGE_IS_REPORTED_BESIDE_THE_DATE_NOT_USED_TO_REASSIGN_WORK:
    "Skill coverage is shown beside the date and does not move work",
};

export function budgetTone(
  status: BudgetStatus,
): "good" | "warning" | "danger" {
  return status === "WITHIN"
    ? "good"
    : status === "AT_RISK"
      ? "warning"
      : "danger";
}

export function buildBudgetQuery(input: {
  from?: string;
  to?: string;
}): string {
  const params = new URLSearchParams();
  if (input.from && input.to) {
    params.set("from", `${input.from}T00:00:00.000Z`);
    // The window's last day is included: the API's end is exclusive.
    const end = new Date(`${input.to}T00:00:00.000Z`);
    end.setUTCDate(end.getUTCDate() + 1);
    params.set("to", end.toISOString());
  }
  return params.toString();
}

/** Both ends or neither; a window the API would refuse is refused here first. */
export function validateBudgetWindow(input: {
  from: string;
  to: string;
}): string | null {
  if (!input.from && !input.to) return null;
  if (!input.from || !input.to) return "Choose both dates, or neither.";
  if (input.to < input.from)
    return "The window must end on or after it starts.";
  const days =
    (Date.parse(`${input.to}T00:00:00Z`) -
      Date.parse(`${input.from}T00:00:00Z`)) /
      86_400_000 +
    1;
  return days > 1100 ? "A window covers at most 1100 days." : null;
}
