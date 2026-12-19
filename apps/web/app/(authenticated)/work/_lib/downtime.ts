/*
 * DP-MASTER WP-38.S3. The pure rules behind equipment and asset downtime: labels, the
 * exact request bodies the API accepts (an unknown field is a 400) and the query. No
 * I/O, so each rule is unit-tested directly. The API stays the authority on who may
 * record, close or void an outage and on whose people it may name.
 */
import { BLOCKER_CAUSES, type BlockerCause, type Built, type Tone } from "./blockers";
import { isoFromLocalDateTime } from "./contributions";

/** Mirrors `DOWNTIME_KINDS` in the API's `dto/work-downtime.dto.ts`. */
export const DOWNTIME_KINDS = [
  "EQUIPMENT_FAILURE",
  "PLANNED_MAINTENANCE",
  "SYSTEM_OUTAGE",
  "UTILITY_OR_FACILITY",
  "OTHER",
] as const;
export type DowntimeKind = (typeof DOWNTIME_KINDS)[number];

export const DOWNTIME_KIND_LABELS: Record<DowntimeKind, string> = {
  EQUIPMENT_FAILURE: "Equipment failure",
  PLANNED_MAINTENANCE: "Planned maintenance",
  SYSTEM_OUTAGE: "System outage",
  UTILITY_OR_FACILITY: "Utility or facility",
  OTHER: "Other",
};

export const DOWNTIME_STATUSES = ["ACTIVE", "VOIDED"] as const;
export type DowntimeStatus = (typeof DOWNTIME_STATUSES)[number];

export const DOWNTIME_REVIEW_STATUSES = ["PENDING_REVIEW", "CONFIRMED", "REJECTED"] as const;
export type DowntimeReviewStatus = (typeof DOWNTIME_REVIEW_STATUSES)[number];

export const DOWNTIME_REVIEW_LABELS: Record<DowntimeReviewStatus, string> = {
  PENDING_REVIEW: "Pending review",
  CONFIRMED: "Confirmed",
  REJECTED: "Rejected",
};

export function reviewLabel(status: string): string {
  return DOWNTIME_REVIEW_LABELS[status as DowntimeReviewStatus] ?? status;
}

export function reviewTone(status: string): Tone {
  if (status === "PENDING_REVIEW") return "warning";
  if (status === "REJECTED") return "danger";
  return "good";
}

export function kindLabel(kind: string): string {
  return DOWNTIME_KIND_LABELS[kind as DowntimeKind] ?? kind;
}

export function downtimeStatusTone(event: Pick<DowntimeEvent, "status" | "ongoing">): Tone {
  if (event.status === "VOIDED") return "muted";
  return event.ongoing ? "warning" : "neutral";
}

export type DowntimeEvent = {
  id: string;
  assetName: string;
  assetCode: string | null;
  assetId: string | null;
  kind: DowntimeKind;
  cause: BlockerCause;
  reason: string;
  startsAt: string;
  endsAt: string | null;
  scheduleId: string | null;
  scheduleName: string | null;
  status: DowntimeStatus;
  reviewStatus: DowntimeReviewStatus;
  reviewedAt: string | null;
  reviewNote: string | null;
  voidReason: string | null;
  ongoing: boolean;
  durationMinutes: number;
  affectedCount: number;
  affectedHidden: number;
  affected: Array<{ employeeId: string; name: string }>;
  version: number;
};

export type DowntimePage = { items: DowntimeEvent[]; total: number };

export type DowntimeSummary = {
  period: { from: string; to: string };
  events: number;
  totalMinutes: number;
  byCause: Array<{ cause: BlockerCause; events: number; minutes: number }>;
  byKind: Array<{ kind: DowntimeKind; events: number; minutes: number }>;
  truncated: boolean;
};

export const DOWNTIME_NOTE =
  "An outage takes capacity from the schedule. It is never subtracted from recognised effort, and no cause is assigned until a reviewer records one.";

/** A report waits for a reviewer who is not named on it. */
export function isPendingReview(
  event: Pick<DowntimeEvent, "status" | "reviewStatus">,
): boolean {
  return event.status === "ACTIVE" && event.reviewStatus === "PENDING_REVIEW";
}

export function isActiveEvent(event: Pick<DowntimeEvent, "status">): boolean {
  return event.status === "ACTIVE";
}

export function buildDowntimeQuery(input: {
  status?: DowntimeStatus | "";
  ongoing?: boolean;
  reviewStatus?: DowntimeReviewStatus | "";
  skip?: number;
}): string {
  const params = new URLSearchParams();
  if (input.status) params.set("status", input.status);
  if (input.ongoing) params.set("ongoing", "true");
  if (input.reviewStatus) params.set("reviewStatus", input.reviewStatus);
  if (input.skip) params.set("skip", String(input.skip));
  params.set("take", "50");
  return params.toString();
}

export function buildDowntimeSummaryQuery(range: { from: string; to: string }): string {
  const params = new URLSearchParams();
  params.set("from", new Date(`${range.from}T00:00:00.000Z`).toISOString());
  // The end date is included whole.
  params.set(
    "to",
    new Date(new Date(`${range.to}T00:00:00.000Z`).getTime() + 86_400_000).toISOString(),
  );
  return params.toString();
}

export function buildRecordDowntimePayload(input: {
  /** A register asset; when chosen the API takes the name and code from it. */
  assetId?: string;
  assetName: string;
  assetCode: string;
  kind: string;
  reason: string;
  startsAt: string;
  endsAt: string;
  scheduleId: string;
  employeeIds: string[];
}): Built<{
  assetId?: string;
  assetName?: string;
  assetCode?: string;
  kind: DowntimeKind;
  reason: string;
  startsAt: string;
  endsAt?: string;
  scheduleId?: string;
  employeeIds: string[];
}> {
  const assetName = input.assetName.trim();
  if (!input.assetId && assetName.length < 2) {
    return { ok: false, message: "Name the asset." };
  }
  if (!(DOWNTIME_KINDS as readonly string[]).includes(input.kind)) {
    return { ok: false, message: "Choose what kind of outage it was." };
  }
  if (input.reason.trim().length < 3) {
    return { ok: false, message: "Say what happened." };
  }
  if (!input.startsAt) return { ok: false, message: "Say when it started." };
  const startsAt = isoFromLocalDateTime(input.startsAt);
  const endsAt = input.endsAt ? isoFromLocalDateTime(input.endsAt) : undefined;
  if (endsAt && !(endsAt > startsAt)) {
    return { ok: false, message: "It must end after it started." };
  }
  if (!input.employeeIds.length) {
    return { ok: false, message: "Choose the people the outage stopped." };
  }
  return {
    ok: true,
    body: {
      ...(input.assetId
        ? { assetId: input.assetId }
        : {
            assetName,
            ...(input.assetCode.trim() ? { assetCode: input.assetCode.trim() } : {}),
          }),
      kind: input.kind as DowntimeKind,
      reason: input.reason.trim(),
      startsAt,
      ...(endsAt ? { endsAt } : {}),
      ...(input.scheduleId ? { scheduleId: input.scheduleId } : {}),
      employeeIds: input.employeeIds,
    },
  };
}

/** An employee's own report: it names the reporter and covers an outage that has ended. */
export function buildReportDowntimePayload(input: {
  assetName: string;
  assetCode: string;
  kind: string;
  reason: string;
  startsAt: string;
  endsAt: string;
}): Built<{
  assetName: string;
  assetCode?: string;
  kind: DowntimeKind;
  reason: string;
  startsAt: string;
  endsAt: string;
}> {
  const assetName = input.assetName.trim();
  if (assetName.length < 2) return { ok: false, message: "Name the asset." };
  if (!(DOWNTIME_KINDS as readonly string[]).includes(input.kind)) {
    return { ok: false, message: "Choose what kind of outage it was." };
  }
  if (input.reason.trim().length < 3) return { ok: false, message: "Say what happened." };
  if (!input.startsAt) return { ok: false, message: "Say when it started." };
  if (!input.endsAt) return { ok: false, message: "Say when it ended." };
  const startsAt = isoFromLocalDateTime(input.startsAt);
  const endsAt = isoFromLocalDateTime(input.endsAt);
  if (!(endsAt > startsAt)) return { ok: false, message: "It must end after it started." };
  return {
    ok: true,
    body: {
      assetName,
      ...(input.assetCode.trim() ? { assetCode: input.assetCode.trim() } : {}),
      kind: input.kind as DowntimeKind,
      reason: input.reason.trim(),
      startsAt,
      endsAt,
    },
  };
}

export function buildConfirmPayload(note: string): Built<{ note?: string }> {
  return { ok: true, body: note.trim() ? { note: note.trim() } : {} };
}

export function buildRejectPayload(note: string): Built<{ note: string }> {
  return note.trim().length < 3
    ? { ok: false, message: "Say why it is being rejected." }
    : { ok: true, body: { note: note.trim() } };
}

export function buildCloseDowntimePayload(endsAt: string, startsAt: string): Built<{ endsAt: string }> {
  if (!endsAt) return { ok: false, message: "Say when it ended." };
  const end = isoFromLocalDateTime(endsAt);
  if (!(end > startsAt)) return { ok: false, message: "It must end after it started." };
  return { ok: true, body: { endsAt: end } };
}

export function buildVoidPayload(reason: string): Built<{ reason: string }> {
  return reason.trim().length < 3
    ? { ok: false, message: "Say why it is being voided." }
    : { ok: true, body: { reason: reason.trim() } };
}

export function buildDowntimeCausePayload(input: {
  cause: string;
  note: string;
}): Built<{ cause: BlockerCause; note?: string }> {
  if (!(BLOCKER_CAUSES as readonly string[]).includes(input.cause)) {
    return { ok: false, message: "Choose a cause." };
  }
  return {
    ok: true,
    body: {
      cause: input.cause as BlockerCause,
      ...(input.note.trim() ? { note: input.note.trim() } : {}),
    },
  };
}
