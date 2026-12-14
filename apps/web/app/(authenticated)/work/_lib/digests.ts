/*
 * DP-MASTER WP-29.S1. The pure rules behind the digests screen: the audiences,
 * cadences and statuses and their labels, which narrowing fields an audience takes,
 * the exact request bodies the API accepts (it answers an unknown field with a 400),
 * and where an item in a digest leads. No I/O, so each rule is unit-tested directly.
 * The API stays the authority on who may hold which audience and who may approve.
 */

export const DIGEST_AUDIENCES = [
  "EXECUTIVE",
  "MANAGER",
  "PROJECT",
  "CUSTOMER",
] as const;
export type DigestAudience = (typeof DIGEST_AUDIENCES)[number];

export const DIGEST_CADENCES = [
  "DAILY",
  "WEEKLY",
  "MONTHLY",
  "EXCEPTION_ONLY",
] as const;
export type DigestCadence = (typeof DIGEST_CADENCES)[number];

export const DIGEST_CHANNELS = ["IN_APP", "EMAIL"] as const;
export type DigestChannel = (typeof DIGEST_CHANNELS)[number];

export const DIGEST_STATUSES = [
  "PENDING_APPROVAL",
  "READY",
  "DELIVERED",
  "SUPPRESSED",
  "FAILED",
] as const;
export type DigestStatus = (typeof DIGEST_STATUSES)[number];

export const AUDIENCE_LABELS: Record<DigestAudience, string> = {
  EXECUTIVE: "Executive",
  MANAGER: "Manager",
  PROJECT: "Project",
  CUSTOMER: "Customer report",
};

export const CADENCE_LABELS: Record<DigestCadence, string> = {
  DAILY: "Daily",
  WEEKLY: "Weekly",
  MONTHLY: "Monthly",
  EXCEPTION_ONLY: "Exceptions only",
};

export const CHANNEL_LABELS: Record<DigestChannel, string> = {
  IN_APP: "In app",
  EMAIL: "Email",
};

export const STATUS_LABELS: Record<DigestStatus, string> = {
  PENDING_APPROVAL: "Awaiting approval",
  READY: "Ready",
  DELIVERED: "Delivered",
  SUPPRESSED: "Suppressed",
  FAILED: "Failed",
};

export const SUPPRESSION_LABELS: Record<string, string> = {
  NO_EXCEPTIONS: "No exceptions this period",
  UNCHANGED: "Unchanged since the last digest",
};

export function statusTone(
  status: DigestStatus,
): "good" | "muted" | "danger" | "warning" | "info" {
  switch (status) {
    case "DELIVERED":
      return "good";
    case "FAILED":
      return "danger";
    case "PENDING_APPROVAL":
      return "warning";
    case "SUPPRESSED":
      return "muted";
    default:
      return "info";
  }
}

export const WEEKDAY_OPTIONS = [
  { value: "1", label: "Monday" },
  { value: "2", label: "Tuesday" },
  { value: "3", label: "Wednesday" },
  { value: "4", label: "Thursday" },
  { value: "5", label: "Friday" },
  { value: "6", label: "Saturday" },
  { value: "7", label: "Sunday" },
];

export const DIGEST_PAGE_SIZE = 10;

export type Page<T> = { items: T[]; total: number };

export type Subscription = {
  id: string;
  userId: string;
  audience: DigestAudience;
  cadence: DigestCadence;
  channel: DigestChannel;
  projectId: string | null;
  teamId: string | null;
  customerId: string | null;
  sendWeekdays: number[];
  sendMinutes: number;
  timezone: string;
  isActive: boolean;
  subscriberName: string | null;
  projectName: string | null;
  teamName: string | null;
  customerName: string | null;
};

export type DigestRun = {
  id: string;
  subscriptionId: string;
  periodKey: string;
  periodStart: string;
  periodEnd: string;
  status: DigestStatus;
  contentHash: string | null;
  itemCount: number;
  requiresApproval: boolean;
  approvedById: string | null;
  approvedAt: string | null;
  deliveredAt: string | null;
  failureReason: string | null;
  createdAt: string;
  audience: DigestAudience;
  cadence: DigestCadence;
  channel: DigestChannel;
  subscriberUserId: string;
  subscriberName: string | null;
  suppressionReason?: string | null;
};

export type DigestItem = {
  kind: "DECISION" | "BLOCKER" | "WORK_ITEM" | "MILESTONE" | "PROJECT" | "EMPLOYEE";
  id: string | null;
  label: string;
  status?: string | null;
  detail?: string | null;
  exception?: boolean;
};

export type DigestSection = {
  key: string;
  title: string;
  total: number;
  items: DigestItem[];
};

export type DigestMetric = {
  key: string;
  label: string;
  value: number | null;
  unit?: "count" | "percent" | "minutes";
  unavailableReason?: string | null;
};

export type DigestContent = {
  title: string;
  period: { key: string; start: string; end: string };
  metrics: DigestMetric[];
  sections: DigestSection[];
  exceptionCount: number;
  truncated: boolean;
};

export type DigestRunDetail = DigestRun & { content: DigestContent | null };

/** Which narrowing a subscription of this audience takes. */
export function narrowingFor(audience: DigestAudience) {
  return {
    project: audience === "PROJECT" || audience === "CUSTOMER",
    projectRequired: audience === "PROJECT",
    team: audience === "MANAGER",
    customer: audience === "CUSTOMER",
  };
}

export function minutesToTime(minutes: number): string {
  const safe = Math.min(1439, Math.max(0, Math.trunc(minutes)));
  return `${String(Math.floor(safe / 60)).padStart(2, "0")}:${String(safe % 60).padStart(2, "0")}`;
}

/** "08:30" to 510; null when it is not a time of day. */
export function timeToMinutes(time: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(time);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

export type SubscriptionInput = {
  audience: DigestAudience;
  cadence: DigestCadence;
  channel: DigestChannel;
  projectId: string;
  teamId: string;
  customerId: string;
  weekdays: string[];
  time: string;
  timezone: string;
};

export function isValidTimezone(zone: string): boolean {
  if (!zone.trim()) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

export function validateSubscriptionInput(
  input: SubscriptionInput,
): string | null {
  const need = narrowingFor(input.audience);
  if (need.projectRequired && !input.projectId) return "Choose a project.";
  if (input.audience === "CUSTOMER" && !input.customerId) {
    return "Choose a customer.";
  }
  if (timeToMinutes(input.time) === null) return "Enter a time of day.";
  if (!isValidTimezone(input.timezone)) return "Choose a valid timezone.";
  return null;
}

export function buildCreatePayload(input: SubscriptionInput) {
  const need = narrowingFor(input.audience);
  return {
    audience: input.audience,
    cadence: input.cadence,
    channel: input.channel,
    ...(need.project && input.projectId ? { projectId: input.projectId } : {}),
    ...(need.team && input.teamId ? { teamId: input.teamId } : {}),
    ...(need.customer && input.customerId
      ? { customerId: input.customerId }
      : {}),
    sendWeekdays: input.weekdays.map(Number).sort((a, b) => a - b),
    sendMinutes: timeToMinutes(input.time) ?? 480,
    timezone: input.timezone.trim(),
  };
}

/** Audience and narrowing are fixed once made; only the schedule and channel change. */
export function buildUpdatePayload(input: SubscriptionInput) {
  return {
    cadence: input.cadence,
    channel: input.channel,
    sendWeekdays: input.weekdays.map(Number).sort((a, b) => a - b),
    sendMinutes: timeToMinutes(input.time) ?? 480,
    timezone: input.timezone.trim(),
  };
}

export function subscriptionToInput(s: Subscription): SubscriptionInput {
  return {
    audience: s.audience,
    cadence: s.cadence,
    channel: s.channel,
    projectId: s.projectId ?? "",
    teamId: s.teamId ?? "",
    customerId: s.customerId ?? "",
    weekdays: s.sendWeekdays.map(String),
    time: minutesToTime(s.sendMinutes),
    timezone: s.timezone,
  };
}

/** What a subscription is about, as one line: its audience and what it is narrowed to. */
export function subscriptionTitle(s: Subscription): string {
  const base = AUDIENCE_LABELS[s.audience];
  const narrowed = s.projectName ?? s.teamName ?? s.customerName;
  return narrowed ? `${base}: ${narrowed}` : base;
}

/** Where an item of a digest leads, for the reader who may open it. Null = no destination. */
export function sourceHref(item: DigestItem): string | null {
  if (!item.id) return null;
  switch (item.kind) {
    case "DECISION":
      return `/work/decisions?open=${encodeURIComponent(item.id)}`;
    case "BLOCKER":
      return "/work/blockers";
    case "MILESTONE":
    case "WORK_ITEM":
      return "/work";
    case "PROJECT":
      return `/projects/${encodeURIComponent(item.id)}`;
    case "EMPLOYEE":
      return "/work/daily-updates";
    default:
      return null;
  }
}

export function metricText(metric: DigestMetric): string {
  if (metric.value === null) return "Unavailable";
  return metric.unit === "percent" ? `${metric.value}%` : String(metric.value);
}

export function buildRunsQuery(input: {
  scope?: "own" | "managed" | "approvals";
  status?: DigestStatus | "";
  skip?: number;
}): string {
  const params = new URLSearchParams();
  params.set("scope", input.scope ?? "own");
  if (input.status) params.set("status", input.status);
  params.set("take", String(DIGEST_PAGE_SIZE));
  if (input.skip) params.set("skip", String(input.skip));
  return params.toString();
}
