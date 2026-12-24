/*
 * DP-MASTER WP-14.S5. The pure rules behind asset reports and maintenance schedules: labels,
 * tones and the exact request bodies the API accepts (an unknown field is a 400). Whether
 * someone may close a report or edit a schedule is the API's decision.
 */
import type { Built, Tone } from "./blockers";

export type ReportKind = "LOSS" | "DAMAGE";
export type ReportSeverity = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
export type ReportOutcome =
  | "REPAIRED"
  | "RECOVERED"
  | "REPLACED"
  | "WRITTEN_OFF"
  | "NO_ACTION";
export type MaintenanceType = "PREVENTIVE" | "CORRECTIVE" | "INSPECTION";

export const REPORT_KIND_LABELS: Record<ReportKind, string> = {
  LOSS: "Lost",
  DAMAGE: "Damaged",
};
export const REPORT_SEVERITY_LABELS: Record<ReportSeverity, string> = {
  LOW: "Low",
  MEDIUM: "Medium",
  HIGH: "High",
  CRITICAL: "Critical",
};
export const REPORT_OUTCOME_LABELS: Record<ReportOutcome, string> = {
  REPAIRED: "Repaired",
  RECOVERED: "Recovered",
  REPLACED: "Replaced",
  WRITTEN_OFF: "Written off",
  NO_ACTION: "No action",
};
export const MAINTENANCE_TYPE_LABELS: Record<MaintenanceType, string> = {
  PREVENTIVE: "Preventive",
  CORRECTIVE: "Corrective",
  INSPECTION: "Inspection",
};

const options = <T extends string>(labels: Record<T, string>) =>
  (Object.keys(labels) as T[]).map((value) => ({ value, label: labels[value] }));
export const REPORT_KIND_OPTIONS = options(REPORT_KIND_LABELS);
export const REPORT_SEVERITY_OPTIONS = options(REPORT_SEVERITY_LABELS);
export const MAINTENANCE_TYPE_OPTIONS = options(MAINTENANCE_TYPE_LABELS);

/** Only the outcomes that make sense for the kind of report are offered. */
export function outcomeOptionsFor(kind: ReportKind) {
  return options(REPORT_OUTCOME_LABELS).filter((o) =>
    kind === "LOSS" ? o.value !== "REPAIRED" : o.value !== "RECOVERED",
  );
}

export type AssetReport = {
  id: string;
  assetId: string;
  kind: ReportKind;
  severity: ReportSeverity;
  description: string;
  occurredOn: string;
  status: "OPEN" | "CLOSED";
  outcome: ReportOutcome | null;
  closureNote: string | null;
  incidentId: string | null;
  version: number;
  asset: { key: string; name: string };
};
export type AssetReportPage = { total: number; items: AssetReport[] };

export type MaintenanceSchedule = {
  id: string;
  assetId: string;
  type: MaintenanceType;
  title: string;
  intervalDays: number;
  nextDueOn: string;
  leadDays: number;
  isActive: boolean;
  version: number;
  asset: { key: string; name: string };
};
export type MaintenanceSchedulePage = {
  total: number;
  items: MaintenanceSchedule[];
};

export function reportStatusTone(r: AssetReport): Tone {
  if (r.status === "CLOSED") return "muted";
  return r.severity === "HIGH" || r.severity === "CRITICAL" ? "danger" : "warning";
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function buildReportPayload(input: {
  assetId: string;
  kind: ReportKind;
  severity: ReportSeverity;
  description: string;
  occurredOn: string;
  today: string;
}): Built<{
  assetId: string;
  kind: ReportKind;
  severity: ReportSeverity;
  description: string;
  occurredOn: string;
}> {
  const description = input.description.trim();
  if (!input.assetId) return { ok: false, message: "Choose the asset." };
  if (!DATE.test(input.occurredOn)) {
    return { ok: false, message: "Give the day it happened." };
  }
  if (input.occurredOn > input.today) {
    return { ok: false, message: "It cannot have happened in the future." };
  }
  if (description.length < 10) {
    return { ok: false, message: "Describe what happened in at least 10 characters." };
  }
  if (description.length > 2000) {
    return { ok: false, message: "The description is at most 2000 characters." };
  }
  return {
    ok: true,
    body: {
      assetId: input.assetId,
      kind: input.kind,
      severity: input.severity,
      description,
      occurredOn: input.occurredOn,
    },
  };
}

export function buildClosePayload(input: {
  expectedVersion: number;
  outcome: ReportOutcome | "";
  note: string;
}): Built<{ expectedVersion: number; outcome: ReportOutcome; note: string }> {
  const note = input.note.trim();
  if (!input.outcome) return { ok: false, message: "Choose what became of it." };
  if (note.length < 3) return { ok: false, message: "Add a short note." };
  if (note.length > 1000) {
    return { ok: false, message: "The note is at most 1000 characters." };
  }
  return {
    ok: true,
    body: {
      expectedVersion: input.expectedVersion,
      outcome: input.outcome,
      note,
    },
  };
}

export function buildSchedulePayload(input: {
  assetId: string;
  type: MaintenanceType;
  title: string;
  intervalDays: number | null;
  firstDueOn: string;
  leadDays: number | null;
  today: string;
}): Built<{
  assetId: string;
  type: MaintenanceType;
  title: string;
  intervalDays: number;
  firstDueOn: string;
  leadDays: number;
}> {
  const title = input.title.trim();
  if (!input.assetId) return { ok: false, message: "Choose the asset." };
  if (title.length < 3) return { ok: false, message: "Give the plan a name." };
  if (title.length > 120) {
    return { ok: false, message: "The name is at most 120 characters." };
  }
  const interval = input.intervalDays;
  if (interval === null || !Number.isInteger(interval) || interval < 1 || interval > 3650) {
    return { ok: false, message: "Repeat every 1 to 3650 days." };
  }
  if (!DATE.test(input.firstDueOn)) {
    return { ok: false, message: "Give the first due date." };
  }
  if (input.firstDueOn < input.today) {
    return { ok: false, message: "The first due date cannot be in the past." };
  }
  const lead = input.leadDays ?? 7;
  if (!Number.isInteger(lead) || lead < 0 || lead > 90) {
    return { ok: false, message: "Plan 0 to 90 days ahead." };
  }
  return {
    ok: true,
    body: {
      assetId: input.assetId,
      type: input.type,
      title,
      intervalDays: interval,
      firstDueOn: input.firstDueOn,
      leadDays: lead,
    },
  };
}

export function buildScheduleEditPayload(
  before: MaintenanceSchedule,
  input: { title: string; intervalDays: number | null; leadDays: number | null },
): Built<Record<string, unknown>> {
  const body: Record<string, unknown> = { expectedVersion: before.version };
  const title = input.title.trim();
  if (title.length < 3 || title.length > 120) {
    return { ok: false, message: "Give the plan a name of 3 to 120 characters." };
  }
  if (title !== before.title) body.title = title;
  const interval = input.intervalDays;
  if (interval === null || !Number.isInteger(interval) || interval < 1 || interval > 3650) {
    return { ok: false, message: "Repeat every 1 to 3650 days." };
  }
  if (interval !== before.intervalDays) body.intervalDays = interval;
  const lead = input.leadDays ?? before.leadDays;
  if (!Number.isInteger(lead) || lead < 0 || lead > 90) {
    return { ok: false, message: "Plan 0 to 90 days ahead." };
  }
  if (lead !== before.leadDays) body.leadDays = lead;
  if (Object.keys(body).length === 1) {
    return { ok: false, message: "Nothing was changed." };
  }
  return { ok: true, body };
}
