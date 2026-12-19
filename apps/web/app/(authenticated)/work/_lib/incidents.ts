/*
 * DP-MASTER WP-37.S2. The pure rules behind the incident, corrective-action and service
 * feedback screens: labels, tones, the exact request bodies the API accepts (an unknown
 * field is a 400) and the queries. No I/O, so each rule is unit-tested directly. The API
 * stays the authority on who may see, investigate, verify or close anything.
 */
import type { Built, Tone } from "./blockers";
import { isoFromLocalDateTime } from "./contributions";

export const INCIDENT_KINDS = ["INCIDENT", "HAZARD", "NEAR_MISS"] as const;
export type IncidentKind = (typeof INCIDENT_KINDS)[number];
export const INCIDENT_KIND_LABELS: Record<IncidentKind, string> = {
  INCIDENT: "Incident",
  HAZARD: "Hazard",
  NEAR_MISS: "Near miss",
};

export const INCIDENT_SEVERITIES = ["LOW", "MEDIUM", "HIGH", "CRITICAL"] as const;
export type IncidentSeverity = (typeof INCIDENT_SEVERITIES)[number];
export const SEVERITY_LABELS: Record<IncidentSeverity, string> = {
  LOW: "Low",
  MEDIUM: "Medium",
  HIGH: "High",
  CRITICAL: "Critical",
};

export const INCIDENT_STATUSES = ["REPORTED", "INVESTIGATING", "CLOSED", "VOIDED"] as const;
export type IncidentStatus = (typeof INCIDENT_STATUSES)[number];
export const STATUS_LABELS: Record<IncidentStatus, string> = {
  REPORTED: "Reported",
  INVESTIGATING: "Investigating",
  CLOSED: "Closed",
  VOIDED: "Voided",
};

export const ACTION_KINDS = ["CORRECTIVE", "PREVENTIVE"] as const;
export type ActionKind = (typeof ACTION_KINDS)[number];
export const ACTION_KIND_LABELS: Record<ActionKind, string> = {
  CORRECTIVE: "Corrective",
  PREVENTIVE: "Preventive",
};

export type ActionStatus = "OPEN" | "COMPLETED" | "VERIFIED" | "CLOSED" | "CANCELLED";
export const ACTION_STATUS_LABELS: Record<ActionStatus, string> = {
  OPEN: "Open",
  COMPLETED: "Awaiting verification",
  VERIFIED: "Verified",
  CLOSED: "Closed",
  CANCELLED: "Cancelled",
};

/** Mirrors `ROOT_CAUSE_CLASSES` in the API's `dto/work-incident.dto.ts`. */
export const ROOT_CAUSE_CLASSES = [
  "WORKER_CONTROLLABLE",
  "TEAM_CONTROLLABLE",
  "MANAGEMENT",
  "EXTERNAL",
] as const;
export type RootCauseClass = (typeof ROOT_CAUSE_CLASSES)[number];
export const ROOT_CAUSE_LABELS: Record<RootCauseClass, string> = {
  WORKER_CONTROLLABLE: "Within the worker's control",
  TEAM_CONTROLLABLE: "Within the team's control",
  MANAGEMENT: "Management or process",
  EXTERNAL: "External",
};

type PersonRef = { employeeId: string; name: string | null } | null;

export type IncidentAction = {
  id: string;
  incidentId: string;
  kind: ActionKind;
  title: string;
  status: ActionStatus;
  dueDate: string;
  overdue: boolean;
  awaitingVerification: boolean;
  reopenCount: number;
  version: number;
  description: string | null;
  owner: PersonRef;
  completionNote: string | null;
  verificationNote: string | null;
  closureNote: string | null;
  cancelReason: string | null;
  incidentTitle?: string;
  incidentSeverity?: IncidentSeverity;
};

export type Incident = {
  id: string;
  kind: IncidentKind;
  severity: IncidentSeverity;
  title: string;
  description: string;
  occurredAt: string;
  assetId: string | null;
  anonymous: boolean;
  status: IncidentStatus;
  reporter: PersonRef;
  reporterHidden: boolean;
  isOwnReport: boolean;
  investigator: PersonRef;
  hasInvestigator: boolean;
  investigationRestricted: boolean;
  findings: string | null;
  rootCause: string | null;
  rootCauseClass: RootCauseClass | null;
  closureNote: string | null;
  reopenCount: number;
  voidReason: string | null;
  voidedByReporter: boolean;
  version: number;
  actionCount: number;
  openActionCount: number;
  overdueActionCount: number;
  actions?: IncidentAction[];
};

export type Feedback = {
  id: string;
  rating: number;
  category: string | null;
  comment: string;
  anonymous: boolean;
  status: "NEW" | "ACKNOWLEDGED";
  acknowledgeNote: string | null;
  recordedBy: PersonRef;
  createdAt: string;
  version: number;
};

export type Paged<T> = {
  items: T[];
  meta: { page: number; pageSize: number; total: number; averageRating?: number | null };
};

export function severityTone(severity: IncidentSeverity): Tone {
  if (severity === "CRITICAL" || severity === "HIGH") return "danger";
  return severity === "MEDIUM" ? "warning" : "neutral";
}

export function incidentStatusTone(status: IncidentStatus): Tone {
  if (status === "CLOSED") return "good";
  if (status === "VOIDED") return "muted";
  return status === "INVESTIGATING" ? "info" : "warning";
}

export function actionStatusTone(action: Pick<IncidentAction, "status" | "overdue">): Tone {
  if (action.overdue) return "danger";
  if (action.status === "CLOSED" || action.status === "VERIFIED") return "good";
  if (action.status === "CANCELLED") return "muted";
  return action.status === "COMPLETED" ? "info" : "warning";
}

export function reporterLabel(incident: Pick<Incident, "reporter" | "isOwnReport" | "anonymous">) {
  if (incident.isOwnReport) return "You";
  if (incident.reporter) return incident.reporter.name ?? "Employee";
  return incident.anonymous ? "Anonymous" : "Not shown";
}

/** "3.7" for a rated set, an explicit "Unavailable" for none: no records is not a zero. */
export function averageRatingLabel(average: number | null | undefined) {
  return typeof average === "number" ? average.toFixed(1) : "Unavailable";
}

export function buildPageQuery(input: {
  status?: string;
  severity?: string;
  overdue?: boolean;
  page?: number;
  pageSize?: number;
}): string {
  const params = new URLSearchParams();
  if (input.status) params.set("status", input.status);
  if (input.severity) params.set("severity", input.severity);
  if (input.overdue) params.set("overdue", "true");
  params.set("page", String(input.page ?? 1));
  params.set("pageSize", String(input.pageSize ?? 50));
  return params.toString();
}

export function buildReportPayload(input: {
  kind: string;
  severity: string;
  title: string;
  description: string;
  occurredAt: string;
  assetId: string;
  anonymous: boolean;
}): Built<{
  kind: IncidentKind;
  severity: IncidentSeverity;
  title: string;
  description: string;
  occurredAt: string;
  assetId?: string;
  anonymous?: boolean;
}> {
  if (!(INCIDENT_KINDS as readonly string[]).includes(input.kind)) {
    return { ok: false, message: "Choose what kind of report this is." };
  }
  if (!(INCIDENT_SEVERITIES as readonly string[]).includes(input.severity)) {
    return { ok: false, message: "Choose how severe it is." };
  }
  const title = input.title.trim();
  if (title.length < 3) return { ok: false, message: "Give the report a title." };
  const description = input.description.trim();
  if (description.length < 5) return { ok: false, message: "Describe what happened." };
  if (!input.occurredAt) return { ok: false, message: "Say when it happened." };
  const occurredAt = isoFromLocalDateTime(input.occurredAt);
  if (new Date(occurredAt).getTime() > Date.now() + 5 * 60_000) {
    return { ok: false, message: "It cannot have happened in the future." };
  }
  return {
    ok: true,
    body: {
      kind: input.kind as IncidentKind,
      severity: input.severity as IncidentSeverity,
      title,
      description,
      occurredAt,
      ...(input.assetId ? { assetId: input.assetId } : {}),
      ...(input.anonymous ? { anonymous: true } : {}),
    },
  };
}

/** Reasons and evidence notes are required, and meaningful (the API requires five characters). */
export function buildNotePayload<K extends string>(
  key: K,
  value: string,
  prompt: string,
): Built<Record<K, string>> {
  const trimmed = value.trim();
  return trimmed.length < 5
    ? { ok: false, message: prompt }
    : { ok: true, body: { [key]: trimmed } as Record<K, string> };
}

export function buildAssignPayload(employeeId: string): Built<{ employeeId: string }> {
  return employeeId
    ? { ok: true, body: { employeeId } }
    : { ok: false, message: "Choose the investigator." };
}

export function buildInvestigationPayload(input: {
  findings: string;
  rootCause: string;
  rootCauseClass: string;
}): Built<{ findings?: string; rootCause?: string; rootCauseClass?: RootCauseClass }> {
  const findings = input.findings.trim();
  const rootCause = input.rootCause.trim();
  if (!findings && !rootCause && !input.rootCauseClass) {
    return { ok: false, message: "Record the findings or the root cause." };
  }
  if (input.rootCauseClass && !(ROOT_CAUSE_CLASSES as readonly string[]).includes(input.rootCauseClass)) {
    return { ok: false, message: "Choose who could control the cause." };
  }
  return {
    ok: true,
    body: {
      ...(findings ? { findings } : {}),
      ...(rootCause ? { rootCause } : {}),
      ...(input.rootCauseClass ? { rootCauseClass: input.rootCauseClass as RootCauseClass } : {}),
    },
  };
}

export function buildActionPayload(input: {
  kind: string;
  title: string;
  description: string;
  ownerEmployeeId: string;
  dueDate: string;
}): Built<{
  kind: ActionKind;
  title: string;
  description?: string;
  ownerEmployeeId: string;
  dueDate: string;
}> {
  if (!(ACTION_KINDS as readonly string[]).includes(input.kind)) {
    return { ok: false, message: "Choose corrective or preventive." };
  }
  if (input.title.trim().length < 3) return { ok: false, message: "Name the action." };
  if (!input.ownerEmployeeId) return { ok: false, message: "Choose who owns it." };
  if (!input.dueDate) return { ok: false, message: "Say when it is due." };
  return {
    ok: true,
    body: {
      kind: input.kind as ActionKind,
      title: input.title.trim(),
      ...(input.description.trim() ? { description: input.description.trim() } : {}),
      ownerEmployeeId: input.ownerEmployeeId,
      dueDate: new Date(`${input.dueDate}T00:00:00.000Z`).toISOString(),
    },
  };
}

export function buildCloseIncidentPayload(input: {
  closureNote: string;
  noActionJustification: string;
}): Built<{ closureNote: string; noActionJustification?: string }> {
  const closureNote = input.closureNote.trim();
  if (closureNote.length < 5) return { ok: false, message: "Record how it was resolved." };
  const justification = input.noActionJustification.trim();
  return {
    ok: true,
    body: { closureNote, ...(justification ? { noActionJustification: justification } : {}) },
  };
}

export function buildFeedbackPayload(input: {
  rating: string;
  category: string;
  comment: string;
  anonymous: boolean;
}): Built<{ rating: number; category?: string; comment: string; anonymous?: boolean }> {
  const rating = Number(input.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    return { ok: false, message: "Rate it from 1 to 5." };
  }
  if (input.comment.trim().length < 3) return { ok: false, message: "Add a comment." };
  return {
    ok: true,
    body: {
      rating,
      ...(input.category.trim() ? { category: input.category.trim() } : {}),
      comment: input.comment.trim(),
      ...(input.anonymous ? { anonymous: true } : {}),
    },
  };
}

/** What a caller may do with one action, from its status. The API still decides. */
export function actionSteps(
  action: Pick<IncidentAction, "status">,
  caps: { canManage: boolean },
): Array<"verify" | "close" | "cancel" | "reopen"> {
  if (!caps.canManage) return [];
  switch (action.status) {
    case "OPEN":
      return ["cancel"];
    case "COMPLETED":
      return ["verify", "reopen", "cancel"];
    case "VERIFIED":
      return ["close", "reopen"];
    case "CLOSED":
      return ["reopen"];
    default:
      return [];
  }
}
