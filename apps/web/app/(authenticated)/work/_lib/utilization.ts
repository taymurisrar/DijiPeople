import { buildWorkloadQuery, formatMinutes } from "./project-work";

/*
 * DP-MASTER WP-15.S1. Authentic utilization on the client: types for what the API
 * returns and the small, pure helpers the screen needs. Minutes are the source of
 * truth; a percent is shown only when the API gave one, and "Unavailable" with its
 * reason is shown when it did not - never 0%.
 */

export type CapacityBasis = "SCHEDULE" | "PARTLY_ASSUMED" | "NO_SCHEDULE";

export type OvertimeFigures = {
  overtimeMinutes: number;
  overtimeDays: number;
  overtimePercentOfCapacity: number | null;
  unavailableReason: "UNAVAILABLE_NO_CAPACITY" | null;
};

export type BillableFigures = {
  billableMinutes: number;
  nonBillableMinutes: number;
  unclassifiedMinutes: number;
  billablePercent: number | null;
  unavailableReason: "UNAVAILABLE_NO_RECOGNISED_TIME" | null;
};

export type UtilizationPerson = {
  employeeId: string;
  name: string;
  capacityMinutes: number;
  capacityBasis: CapacityBasis;
  scheduledMinutes: number;
  leaveMinutes: number;
  holidayMinutes: number;
  /** WP-38.S3: capacity recorded outages took away; already out of capacityMinutes. */
  downtimeMinutes?: number;
  recognisedMinutes: number;
  blockedMinutes: number;
  missingMinutes: number;
  utilizationPercent: number | null;
  unavailableReason: "UNAVAILABLE_NO_CAPACITY" | null;
  overlapsRejected: number;
  overlapRemovedMinutes: number;
  overtime: OvertimeFigures;
  billable: BillableFigures;
  unrecognised: {
    pendingTimesheetMinutes: number;
    unverifiedContributionMinutes: number;
    disputedContributionMinutes: number;
  };
};

export type UtilizationResponse = {
  period: { from: string; to: string };
  people: UtilizationPerson[];
  truncated: boolean;
};

export type SourceRow = {
  id: string;
  kind: "TIMESHEET" | "CONTRIBUTION" | "BLOCKER" | "DOWNTIME";
  label: string | null;
  date: string;
  startsAt: string | null;
  endsAt: string | null;
  verification: string;
  placement: "PLACED" | "HOURS_ONLY";
  minutes: number;
  countedMinutes: number;
  overlapDecision: string;
  billable: boolean;
};

export type UtilizationSources = {
  employeeId: string;
  name: string;
  period: { from: string; to: string };
  figures: {
    capacityMinutes: number;
    recognisedMinutes: number;
    blockedMinutes: number;
    missingMinutes: number;
    utilizationPercent: number | null;
    unavailableReason: string | null;
    capacityBasis: CapacityBasis;
    leaveMinutes: number;
    holidayMinutes: number;
    overlapRemovedMinutes: number;
    overlapsRejected: number;
    overtime: OvertimeFigures & {
      byDay: Record<
        string,
        {
          recognisedMinutes: number;
          capacityMinutes: number;
          overtimeMinutes: number;
          kind: "BEYOND_SCHEDULE" | "OFF_SCHEDULE";
        }
      >;
    };
    billable: BillableFigures;
  };
  reconciles: boolean;
  rows: SourceRow[];
};

export function buildUtilizationQuery(input: {
  from: string;
  to: string;
  teamId?: string;
  employeeId?: string;
}): string {
  const params = new URLSearchParams(buildWorkloadQuery(input));
  params.delete("projectId");
  if (input.teamId) params.set("teamId", input.teamId);
  if (input.employeeId) params.set("employeeId", input.employeeId);
  return params.toString();
}

/** The period is at most 93 days; the API refuses longer, so say so before sending. */
export function validateUtilizationPeriod(input: {
  from: string;
  to: string;
}): string | null {
  if (!input.from || !input.to) return "Choose both dates for the period.";
  if (input.to < input.from) return "The period must end on or after it starts.";
  const days =
    (Date.parse(`${input.to}T00:00:00Z`) - Date.parse(`${input.from}T00:00:00Z`)) /
      86_400_000 +
    1;
  if (days > 93) return "A period covers at most 93 days.";
  return null;
}

export function defaultUtilizationPeriod(now: Date = new Date()): {
  from: string;
  to: string;
} {
  const end = new Date(
    Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()),
  );
  const start = new Date(end.getTime() - 27 * 86_400_000);
  return {
    from: start.toISOString().slice(0, 10),
    to: end.toISOString().slice(0, 10),
  };
}

/**
 * The aggregate the dashboards report: recognised over capacity across the listed
 * people, a whole percent, or null when nobody has any capacity.
 */
export function aggregatePercent(
  people: ReadonlyArray<{ capacityMinutes: number; recognisedMinutes: number }>,
): number | null {
  const capacity = people.reduce((n, p) => n + p.capacityMinutes, 0);
  if (capacity <= 0) return null;
  const recognised = people.reduce((n, p) => n + p.recognisedMinutes, 0);
  return Math.round((recognised / capacity) * 100);
}

export function percentLabel(percent: number | null | undefined): string {
  return percent === null || percent === undefined ? "Unavailable" : `${percent}%`;
}

export const UNAVAILABLE_REASON_LABELS: Record<string, string> = {
  UNAVAILABLE_NO_CAPACITY: "No capacity in this period",
  UNAVAILABLE_NO_RECOGNISED_TIME: "No recognised time",
};

export function unavailableReasonLabel(reason: string | null): string | null {
  if (!reason) return null;
  return UNAVAILABLE_REASON_LABELS[reason] ?? "No denominator";
}

export const CAPACITY_BASIS_LABELS: Record<CapacityBasis, string> = {
  SCHEDULE: "From schedule",
  PARTLY_ASSUMED: "Partly assumed",
  NO_SCHEDULE: "Assumed weekdays, 8h",
};

export const OVERLAP_DECISION_LABELS: Record<string, string> = {
  COUNTED: "Counted",
  PARTLY_COUNTED: "Partly counted",
  NOT_COUNTED_OVERLAP: "Not counted, overlaps",
  NOT_RECOGNISED: "Not recognised",
  BESIDE_EFFORT: "Beside effort",
  REDUCES_CAPACITY: "Reduces capacity",
};

export const SOURCE_KIND_LABELS: Record<SourceRow["kind"], string> = {
  TIMESHEET: "Timesheet",
  CONTRIBUTION: "Contribution",
  BLOCKER: "Blocker",
  DOWNTIME: "Outage",
};

export const VERIFICATION_STATE_LABELS: Record<string, string> = {
  APPROVED: "Approved",
  VERIFIED: "Verified",
  UNVERIFIED: "Unverified",
  DISPUTED: "Disputed",
  PENDING: "Pending approval",
  DRAFT: "Draft",
  RECORDED: "Recorded",
};

export function overlapTone(
  decision: string,
): "good" | "warning" | "muted" | "neutral" {
  if (decision === "COUNTED") return "good";
  if (decision === "PARTLY_COUNTED" || decision === "NOT_COUNTED_OVERLAP")
    return "warning";
  if (decision === "NOT_RECOGNISED" || decision === "BESIDE_EFFORT" || decision === "REDUCES_CAPACITY")
    return "muted";
  return "neutral";
}

export function minutesLabel(minutes: number | null | undefined): string {
  return formatMinutes(minutes);
}
