/*
 * DP-MASTER WP-38.S2. The pure rules behind a blocker's linked decisions and
 * actions and the accountability trends. Labels, tones, the exact request
 * bodies the API accepts (an unknown field is a 400) and the shaping of figures
 * for the tables. No I/O, so each rule is unit-tested directly. The API stays
 * the authority: it decides what the caller may see, whether a decision may
 * resolve a blocker, and every figure.
 *
 * Two rules from ADR-0031 show up as words here. A cause nobody has judged is
 * "Cause not determined" and is never folded into another row; blocked time is
 * shown beside effort and never subtracted from it.
 */
import { BLOCKER_CAUSES, formatBlockedDuration, type BlockerCause } from "./blockers";
import type { Tone } from "./blockers";

export const DECISION_STATUS_LABELS: Record<string, string> = {
  PROPOSED: "Proposed",
  DECIDED: "Decided",
  SUPERSEDED: "Superseded",
  REVERSED: "Reversed",
};

export function decisionStatusLabel(status: string): string {
  return DECISION_STATUS_LABELS[status] ?? status;
}

export function decisionStatusTone(status: string): Tone {
  if (status === "DECIDED") return "good";
  if (status === "PROPOSED") return "info";
  if (status === "REVERSED") return "danger";
  return "muted";
}

export const ACTION_STATUS_LABELS: Record<string, string> = {
  OPEN: "Open",
  IN_PROGRESS: "In progress",
  BLOCKED: "Blocked",
  IN_REVIEW: "In review",
  DONE: "Done",
  CANCELLED: "Cancelled",
};

export function actionStatusLabel(status: string): string {
  return ACTION_STATUS_LABELS[status] ?? status;
}

export function actionStatusTone(status: string, overdue: boolean): Tone {
  if (status === "DONE") return "good";
  if (status === "CANCELLED") return "muted";
  return overdue ? "danger" : "warning";
}

export type LinkedAction = {
  workItemId: string;
  title: string;
  status: string;
  dueAt: string | null;
  ownerEmployeeId: string | null;
  ownerName: string | null;
  open: boolean;
  overdue: boolean;
};

export type LinkedDecision = {
  id: string;
  title: string;
  decision: string;
  status: string;
  decidedAt: string;
  ownerEmployeeId: string | null;
  ownerName: string | null;
  openActionCount: number;
  actions: LinkedAction[];
};

export type BlockerLinks = {
  blockerId: string;
  decisions: LinkedDecision[];
  hiddenDecisions: number;
  hiddenActions: number;
};

/** Hidden things are counted, never named: "2 not visible". */
export function notVisibleLabel(count: number, noun: string): string | null {
  if (count <= 0) return null;
  return `${count} ${noun}${count === 1 ? "" : "s"} not visible`;
}

/** Only a decided decision can resolve a blocker; the API checks the rest. */
export function resolvingDecisions(links: BlockerLinks | null): LinkedDecision[] {
  return (links?.decisions ?? []).filter((d) => d.status === "DECIDED");
}

export function openActionsLabel(decision: Pick<LinkedDecision, "openActionCount">): string {
  return decision.openActionCount === 0
    ? "All actions done"
    : decision.openActionCount === 1
      ? "1 action still open"
      : `${decision.openActionCount} actions still open`;
}

export function buildResolveByDecisionPayload(input: {
  resolution: string;
  decisionId: string;
}): { ok: true; body: { resolution: string; resolvedByDecisionId?: string } } | { ok: false; message: string } {
  const text = input.resolution.trim();
  if (text.length < 3) {
    return { ok: false, message: "Enter a resolution (at least 3 characters)." };
  }
  return {
    ok: true,
    body: {
      resolution: text,
      ...(input.decisionId ? { resolvedByDecisionId: input.decisionId } : {}),
    },
  };
}

/* ------------------------------------------------------------------ trends */

export const TREND_BUCKETS = ["WEEK", "MONTH"] as const;
export type TrendBucketKind = (typeof TREND_BUCKETS)[number];
export const TREND_BUCKET_LABELS: Record<TrendBucketKind, string> = {
  WEEK: "Week",
  MONTH: "Month",
};

export const MAX_TREND_DAYS = 365;

export type TrendBreakdownRow<K extends string = string> = {
  key: K;
  count: number;
  blockedMinutes: number;
};

export type TrendFigures = {
  raised: number;
  open: number;
  resolved: number;
  cancelled: number;
  escalated: number;
  escalationLevels: number;
  meanResolutionMinutes: number | null;
  medianResolutionMinutes: number | null;
  blockedMinutes: number;
  byCause: TrendBreakdownRow<BlockerCause>[];
  byCategory: TrendBreakdownRow[];
  byCauseClass: TrendBreakdownRow[];
};

export type TrendBucketRow = TrendFigures & {
  start: string;
  end: string;
  partial: boolean;
};

export type BlockerTrends = {
  period: { from: string; to: string };
  bucket: TrendBucketKind;
  totals: TrendFigures;
  buckets: TrendBucketRow[];
  repeat: {
    count: number;
    sameWorkItem: number;
    sameCategorySameTeam: number;
    ids: string[];
    idsTruncated: boolean;
  };
  truncated: boolean;
};

export function defaultTrendPeriod(now: Date = new Date()): { from: string; to: string } {
  const end = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  const start = new Date(end.getTime() - 83 * 86_400_000);
  return { from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10) };
}

export function validateTrendPeriod(input: { from: string; to: string }): string | null {
  if (!input.from || !input.to) return "Choose both dates for the period.";
  if (input.to < input.from) return "The period must end on or after it starts.";
  const days =
    (Date.parse(`${input.to}T00:00:00Z`) - Date.parse(`${input.from}T00:00:00Z`)) /
      86_400_000 +
    1;
  if (days > MAX_TREND_DAYS) return `Choose a period of at most ${MAX_TREND_DAYS} days.`;
  return null;
}

/**
 * The period is inclusive of its last day, so the API's exclusive end is the
 * morning after it. Dates are UTC days, as the summary and the workload are.
 */
export function buildTrendsQuery(input: {
  from: string;
  to: string;
  bucket: TrendBucketKind;
}): string {
  const params = new URLSearchParams();
  params.set("from", `${input.from}T00:00:00.000Z`);
  const end = new Date(Date.parse(`${input.to}T00:00:00Z`) + 86_400_000);
  params.set("to", end.toISOString());
  params.set("bucket", input.bucket);
  return params.toString();
}

/** One bucket's label: its first day, with "(partial)" where the period cuts it. */
export function bucketLabel(row: Pick<TrendBucketRow, "start" | "partial">): string {
  const day = row.start.slice(0, 10);
  return row.partial ? `${day} (partial)` : day;
}

export const CAUSE_CLASS_LABELS: Record<string, string> = {
  CONTROLLABLE_BY_WORKERS: "Controllable by workers or team",
  EXTERNAL_OR_MANAGEMENT: "External or management",
  UNDETERMINED: "Cause not determined",
};

export function causeClassLabel(key: string): string {
  return CAUSE_CLASS_LABELS[key] ?? key;
}

export function causeClassTone(key: string): Tone {
  if (key === "UNDETERMINED") return "warning";
  if (key === "CONTROLLABLE_BY_WORKERS") return "danger";
  return "info";
}

/** "Not available" with the reason when a figure has nothing to be computed from. */
export function resolutionLabel(minutes: number | null): string {
  return minutes === null ? "Unavailable: nothing resolved in the period" : formatBlockedDuration(minutes);
}

export type TrendDetailRow = {
  key: string;
  group: "Cause" | "Category";
  count: number;
  blockedMinutes: number;
};

/** Every cause in a fixed order so an absent one reads zero rather than vanishing. */
export function orderedTrendCauses(
  rows: TrendBreakdownRow<BlockerCause>[],
): TrendBreakdownRow<BlockerCause>[] {
  return BLOCKER_CAUSES.map(
    (cause) => rows.find((r) => r.key === cause) ?? { key: cause, count: 0, blockedMinutes: 0 },
  );
}

/** True when the period had no blockers raised, resolved or open: nothing to compute from. */
export function trendsAreEmpty(trends: Pick<BlockerTrends, "totals">): boolean {
  const t = trends.totals;
  return t.raised === 0 && t.resolved === 0 && t.cancelled === 0 && t.blockedMinutes === 0;
}

export function repeatDrillQuery(ids: readonly string[]): string {
  const params = new URLSearchParams();
  params.set("ids", ids.join(","));
  params.set("take", "100");
  return params.toString();
}
