/*
 * WP-13.S5. Service cases on the client. The API decides who sees which case, what the requester is
 * shown (no internal notes, handlers only as "the service team") and what the clock says; this holds the
 * shapes and labels.
 */
export type CaseStatus = "OPEN" | "IN_PROGRESS" | "PENDING_REQUESTER" | "RESOLVED" | "CLOSED" | "CANCELLED";
export type SlaState = "NONE" | "ON_TRACK" | "DUE_SOON" | "BREACHED" | "PAUSED" | "MET";

export const STATUS_LABELS: Record<CaseStatus, string> = {
  OPEN: "Open",
  IN_PROGRESS: "In progress",
  PENDING_REQUESTER: "Waiting for requester",
  RESOLVED: "Resolved",
  CLOSED: "Closed",
  CANCELLED: "Cancelled",
};

export const SLA_LABELS: Record<SlaState, string> = {
  NONE: "No service level",
  ON_TRACK: "On track",
  DUE_SOON: "Due soon",
  BREACHED: "Past due",
  PAUSED: "Paused",
  MET: "Met",
};

export const statusTone = (s: CaseStatus) =>
  s === "OPEN" ? "warning" : s === "IN_PROGRESS" ? "info" : s === "PENDING_REQUESTER" ? "neutral" : s === "RESOLVED" ? "good" : "muted";

export const slaTone = (s: SlaState) =>
  s === "BREACHED" ? "danger" : s === "DUE_SOON" ? "warning" : s === "ON_TRACK" || s === "MET" ? "good" : "muted";

export type CaseRow = {
  id: string;
  caseNumber: number;
  subject: string;
  status: CaseStatus;
  submittedAt: string;
  sla: { state: SlaState; dueAt: string | null };
  requester?: string | null;
  owner?: string | null;
  ownedByMe?: boolean;
  queue?: { id: string; name: string } | null;
  escalationLevel?: number;
};

export type CaseAttachment = {
  id: string;
  fileName: string;
  mimeType: string | null;
  sizeInBytes: number | null;
  createdAt: string;
  visibility?: "REQUESTER" | "INTERNAL";
  uploadedBy?: string | null;
};

export type CaseEvent = {
  id: string;
  kind: string;
  body: string | null;
  createdAt: string;
  by: string | null;
  visibility?: "REQUESTER" | "INTERNAL";
  byRequester?: boolean;
};

export type FormField = { key: string; label: string; type: string };

export type CaseDetail = {
  id: string;
  caseNumber: number;
  subject: string;
  status: CaseStatus;
  submittedAt: string;
  resolvedAt: string | null;
  closedAt: string | null;
  resolution: string | null;
  sla: { state: SlaState; dueAt: string | null; targetMinutes: number | null };
  request: { typeName: string; itemName: string; form: FormField[]; answers: Record<string, string | number | boolean> } | null;
  attachments: CaseAttachment[];
  events: CaseEvent[];
  assigned?: boolean;
  can?: { comment: boolean; confirm: boolean; reopen: boolean; attach: boolean };
  requester?: string | null;
  owner?: { id: string; name: string | null } | null;
  queue?: { id: string; name: string } | null;
  escalationLevel?: number;
};

export type QueueRow = {
  id: string;
  name: string;
  description: string | null;
  isDefault: boolean;
  isActive: boolean;
  startMinute: number;
  endMinute: number;
  caseCount: number;
  typeIds: string[];
  members: { userId: string; name: string | null; role: "HANDLER" | "LEAD" }[];
};

export type Options = {
  types: { id: string; name: string; queueId: string | null }[];
  people: { id: string; name: string }[];
};

export const EVENT_LABELS: Record<string, string> = {
  SUBMITTED: "Submitted",
  ROUTED: "Routed",
  ASSIGNED: "Assigned",
  STATUS_CHANGED: "Status changed",
  COMMENT: "Comment",
  SLA_PAUSED: "Service clock paused",
  SLA_RESUMED: "Service clock resumed",
  SLA_BREACHED: "Service level missed",
  ESCALATED: "Escalated",
  ATTACHMENT_ADDED: "File added",
  RESOLVED: "Resolved",
  REOPENED: "Reopened",
  CLOSED: "Closed",
  CANCELLED: "Cancelled",
};

/** "09:00" for 540. */
export const minuteLabel = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** 540 for "09:00"; null when it is not a time. */
export const parseMinute = (v: string): number | null => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(v.trim());
  if (!m) return null;
  const n = Number(m[1]) * 60 + Number(m[2]);
  return Number(m[1]) <= 24 && Number(m[2]) < 60 ? n : null;
};
