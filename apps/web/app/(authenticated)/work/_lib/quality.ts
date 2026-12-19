/*
 * DP-MASTER WP-37.S1. The pure rules behind quality review: labels, the exact request
 * bodies the API accepts (an unknown field is a 400) and how a rate is shown. A rate
 * the API calls unavailable is shown as unavailable with its reason, never as 0%.
 * No I/O, so each rule is unit-tested directly. The API stays the authority on who may
 * review, whose reviews are visible and which samples are counted.
 */
import type { Built, Tone } from "./blockers";

export const QUALITY_OUTCOMES = ["ACCEPTED", "REWORK", "DEFECT"] as const;
export type QualityOutcome = (typeof QUALITY_OUTCOMES)[number];

export const OUTCOME_LABELS: Record<QualityOutcome, string> = {
  ACCEPTED: "Accepted",
  REWORK: "Rework",
  DEFECT: "Defect",
};

export const CRITERION_RESULTS = ["PASS", "FAIL", "NOT_APPLICABLE"] as const;
export type CriterionResult = (typeof CRITERION_RESULTS)[number];
export const RESULT_LABELS: Record<CriterionResult, string> = {
  PASS: "Pass",
  FAIL: "Fail",
  NOT_APPLICABLE: "Not applicable",
};

export type ReviewStatus = "PENDING" | "REVIEWED" | "WAIVED";
export const STATUS_LABELS: Record<ReviewStatus, string> = {
  PENDING: "Waiting for review",
  REVIEWED: "Reviewed",
  WAIVED: "Waived",
};

export type Criterion = { key: string; label: string; required: boolean };

export type QualityReview = {
  id: string;
  workItemId: string;
  status: ReviewStatus;
  outcome: QualityOutcome | null;
  defectCategoryKey: string | null;
  note: string | null;
  waivedReason: string | null;
  subjectName: string | null;
  version: number;
  createdAt: string;
  reviewedAt: string | null;
  workItem: { id: string; title: string };
  plan: { key: string; name: string } | null;
  rubric: { id: string; key: string; name: string; version: number; criteria: Criterion[] };
};

export type ReviewsPage = { items: QualityReview[]; total: number; page: number; pageSize: number };

export type Rate =
  | { available: true; percent: number; numerator: number; denominator: number }
  | { available: false; reason: "NO_SAMPLES" | "NO_REVIEWED_SAMPLES" };

export type Figures = {
  sampled: number;
  pending: number;
  waived: number;
  reviewed: number;
  accepted: number;
  rework: number;
  defect: number;
  acceptedRate: Rate;
  reworkRate: Rate;
  defectRate: Rate;
  reviewCoverage: Rate;
};

export type QualityMetrics = {
  period: { from: string; to: string };
  overall: Figures;
  groupBy: string | null;
  groups: Array<Figures & { key: string; label: string }>;
  defectCategories: Array<{ key: string; name: string; count: number; share: Rate }>;
};

export type QualityPlan = {
  id: string;
  key: string;
  name: string;
  ratePercent: number;
  isActive: boolean;
  rubric: { key: string; name: string };
};

export type DefectCategory = { id: string; key: string; name: string; isActive: boolean };

export const GROUP_OPTIONS = [
  { value: "", label: "No grouping" },
  { value: "plan", label: "By sampling plan" },
  { value: "rubric", label: "By rubric" },
  { value: "workType", label: "By work type" },
  { value: "team", label: "By team" },
] as const;

export function unavailableReason(reason: "NO_SAMPLES" | "NO_REVIEWED_SAMPLES"): string {
  return reason === "NO_SAMPLES" ? "No samples in this period" : "No reviewed samples yet";
}

/** The figure a tile shows: the percentage, or the word Unavailable. */
export function rateValue(rate: Rate): string {
  return rate.available ? `${rate.percent}%` : "Unavailable";
}

/** What stands behind the figure: its denominator, or why there is none. */
export function rateDetail(rate: Rate): string {
  return rate.available
    ? `${rate.numerator} of ${rate.denominator} reviewed`
    : unavailableReason(rate.reason);
}

export function outcomeTone(outcome: QualityOutcome | null): Tone {
  if (outcome === "ACCEPTED") return "good";
  if (outcome === "REWORK") return "warning";
  if (outcome === "DEFECT") return "danger";
  return "muted";
}

export function buildMetricsQuery(
  range: { from: string; to: string },
  groupBy: string,
): string {
  const params = new URLSearchParams();
  params.set("from", new Date(`${range.from}T00:00:00.000Z`).toISOString());
  // The end date is included whole.
  params.set(
    "to",
    new Date(new Date(`${range.to}T00:00:00.000Z`).getTime() + 86_400_000).toISOString(),
  );
  if (groupBy) params.set("groupBy", groupBy);
  return params.toString();
}

export function buildReviewsQuery(input: { status?: ReviewStatus | ""; page?: number }): string {
  const params = new URLSearchParams();
  if (input.status) params.set("status", input.status);
  params.set("page", String(input.page ?? 1));
  params.set("pageSize", "25");
  return params.toString();
}

export function buildSubmitPayload(input: {
  version: number;
  criteria: Criterion[];
  results: Record<string, string>;
  outcome: string;
  defectCategoryKey: string;
  note: string;
}): Built<{
  expectedVersion: number;
  outcome: QualityOutcome;
  results: Array<{ key: string; result: CriterionResult }>;
  defectCategoryKey?: string;
  note?: string;
}> {
  if (!(QUALITY_OUTCOMES as readonly string[]).includes(input.outcome)) {
    return { ok: false, message: "Choose an outcome." };
  }
  const results: Array<{ key: string; result: CriterionResult }> = [];
  for (const c of input.criteria) {
    const result = input.results[c.key];
    if (!result) {
      if (c.required) return { ok: false, message: `Answer "${c.label}".` };
      continue;
    }
    results.push({ key: c.key, result: result as CriterionResult });
  }
  if (input.outcome === "DEFECT" && !input.defectCategoryKey) {
    return { ok: false, message: "Choose a defect category." };
  }
  if (input.outcome === "ACCEPTED" && input.defectCategoryKey) {
    return { ok: false, message: "An accepted sample has no defect category." };
  }
  return {
    ok: true,
    body: {
      expectedVersion: input.version,
      outcome: input.outcome as QualityOutcome,
      results,
      ...(input.defectCategoryKey ? { defectCategoryKey: input.defectCategoryKey } : {}),
      ...(input.note.trim() ? { note: input.note.trim() } : {}),
    },
  };
}

export function buildWaivePayload(
  version: number,
  reason: string,
): Built<{ expectedVersion: number; reason: string }> {
  return reason.trim().length < 3
    ? { ok: false, message: "Say why it is being waived." }
    : { ok: true, body: { expectedVersion: version, reason: reason.trim() } };
}

export function buildDrawPayload(range: { from: string; to: string }): { from: string; to: string } {
  const q = new URLSearchParams(buildMetricsQuery(range, ""));
  return { from: q.get("from") as string, to: q.get("to") as string };
}
