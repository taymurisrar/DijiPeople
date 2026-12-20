import type { DashboardTile, TileDrill, TileState } from "./dashboards";

/*
 * DP-MASTER WP-18.S2. The shapes the operations center comes back in and the pure
 * rules for showing them. The API computes every figure under the caller's own reach;
 * this file only decides labels and tones. Nothing here ranks or scores a person.
 */
export type Standing = { state: TileState; reason?: string };

export type Overview = {
  asOf: string;
  scope: { kind: string; count: number | null };
  tiles: DashboardTile[];
};

export type AlertRule = "SUSTAINED_OVERTIME" | "MISSING_TIME" | "OVER_ALLOCATION";

export type HealthAlert = Standing & {
  id: string;
  rule: AlertRule;
  employeeId: string;
  name: string;
  evidence: Record<string, number | string | null>;
  explanation: string;
  drill: TileDrill;
};

export type HealthAlerts = Standing & {
  asOf: string;
  window: {
    from: string;
    to: string;
    basis: "WORK_ZONE_DAYS";
    timeZone: string;
    allocationDays: number;
  };
  alerts: HealthAlert[];
  notEvaluated: { noCapacity: number };
  truncated: boolean;
};

export type Reading =
  | "UNDER_ALLOCATED"
  | "LOW_RECOGNISED_OUTPUT"
  | "EXTERNALLY_BLOCKED"
  | "BLOCKER_CAUSE_NOT_JUDGED"
  | "EVIDENCE_MISSING";

export type CauseCounts = {
  workerControllable: number;
  teamControllable: number;
  management: number;
  external: number;
  undetermined: number;
};

export type AccountabilityRow = Standing & {
  employeeId: string;
  name: string;
  overdueWork: { value: number; drill: TileDrill };
  overdueBlockers: { value: number; drill: TileDrill };
  openBlockersOnWork: {
    value: number;
    drill: TileDrill;
    byCause: CauseCounts;
    causeDrills: Record<string, TileDrill>;
  };
  allocation: {
    openItems: number;
    unestimatedItems: number;
    committedMinutes: number;
    loadPercent: number | null;
  } | null;
  utilization: {
    percent: number | null;
    capacityBasis: string;
    drill: TileDrill;
  };
  readings: Reading[];
};

export type Accountability = Standing & {
  asOf: string;
  scope: { kind: string; count: number | null };
  rows: AccountabilityRow[];
};

export type TimelineEventKind =
  | "WORK_ASSIGNED"
  | "WORK_HANDED_OFF"
  | "WORK_STARTED"
  | "WORK_COMPLETED"
  | "BLOCKER_RAISED"
  | "BLOCKER_RESOLVED";

export type Timeline = Standing & {
  asOf: string;
  employee: { id: string; name: string; isSelf: boolean };
  events: Array<{
    key: string;
    kind: TimelineEventKind;
    at: string;
    title: string | null;
  }>;
  total: number;
  notRecorded: string[];
};

export type ForecastRow = Standing & {
  projectId: string;
  projectName: string;
  plannedEnd: string | null;
  remainingMinutes: number;
  unestimatedItems: number;
  forecast:
    | { available: true; earliestDate: string; likelyDate: string | null }
    | { available: false; reason: string };
  againstPlan: string | null;
};

export type Forecast = Standing & { asOf: string; projects: ForecastRow[] };

export const ALERT_RULE_LABELS: Record<AlertRule, string> = {
  SUSTAINED_OVERTIME: "Sustained overtime",
  MISSING_TIME: "Missing time",
  OVER_ALLOCATION: "Over-allocation",
};

export const READING_LABELS: Record<Reading, string> = {
  UNDER_ALLOCATED: "Light plate",
  LOW_RECOGNISED_OUTPUT: "Low recognised output",
  EXTERNALLY_BLOCKED: "Held up outside their control",
  BLOCKER_CAUSE_NOT_JUDGED: "Blocker cause not judged",
  EVIDENCE_MISSING: "Evidence missing or partial",
};

export const EVENT_LABELS: Record<TimelineEventKind, string> = {
  WORK_ASSIGNED: "Work assigned",
  WORK_HANDED_OFF: "Work handed off",
  WORK_STARTED: "Work started",
  WORK_COMPLETED: "Work completed",
  BLOCKER_RAISED: "Blocker raised",
  BLOCKER_RESOLVED: "Blocker resolved",
};

export const AGAINST_PLAN_LABELS: Record<string, string> = {
  NO_PLANNED_END: "No planned end",
  WITHIN_PLANNED_END: "Within the planned end",
  PAST_PLANNED_END_AT_OBSERVED_PACE: "Past the planned end at the observed pace",
  PAST_PLANNED_END_AT_FULL_CAPACITY:
    "Past the planned end even at full capacity",
};

/** Only the readings that carry no judgement of the person read as neutral. */
export function readingTone(reading: Reading): "warning" | "info" | "muted" {
  switch (reading) {
    case "EXTERNALLY_BLOCKED":
      return "info";
    case "EVIDENCE_MISSING":
    case "BLOCKER_CAUSE_NOT_JUDGED":
      return "muted";
    default:
      return "warning";
  }
}

/** A key figure of an alert's evidence, in words. */
export function evidenceSummary(
  rule: AlertRule,
  evidence: Record<string, number | string | null>,
): string {
  const n = (key: string) => Number(evidence[key] ?? 0);
  switch (rule) {
    case "SUSTAINED_OVERTIME":
      return `${n("overtimePercentOfCapacity")}% of capacity past each day's hours, on ${n("overtimeDays")} days`;
    case "MISSING_TIME":
      return `${n("missingPercentOfCapacity")}% of scheduled time with no evidence behind it`;
    case "OVER_ALLOCATION":
      return `${n("loadPercent")}% of net capacity committed (${n("openItems")} open items, ${n("unestimatedItems")} without an estimate)`;
  }
}
