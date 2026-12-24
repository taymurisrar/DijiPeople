/*
 * WP-31.S1. KPI definitions on the client. The API decides who may read, author or publish and
 * checks every formula; this holds the shapes, the labels and the payload building that give a
 * person a reason before the request is sent. Nothing here turns a result into a score.
 */
export type KpiUnit = "NUMBER" | "PERCENT" | "COUNT" | "MINUTES" | "CURRENCY";
export type KpiAggregation = "SUM" | "AVERAGE" | "MIN" | "MAX" | "LATEST";
export type KpiDirection = "HIGHER_IS_BETTER" | "LOWER_IS_BETTER" | "NEUTRAL";
export type KpiFrequency = "DAILY" | "WEEKLY" | "MONTHLY" | "QUARTERLY" | "ANNUAL";
export type KpiSourceKind = "METRIC_FORMULA" | "MANUAL_ENTRY" | "MEASUREMENT_SOURCE";
export type KpiVersionStatus = "DRAFT" | "PUBLISHED" | "RETIRED";

export const UNIT_LABELS: Record<KpiUnit, string> = {
  NUMBER: "Number",
  PERCENT: "Percent",
  COUNT: "Count",
  MINUTES: "Minutes",
  CURRENCY: "Currency",
};
export const AGGREGATION_LABELS: Record<KpiAggregation, string> = {
  SUM: "Sum",
  AVERAGE: "Average",
  MIN: "Lowest",
  MAX: "Highest",
  LATEST: "Latest",
};
export const DIRECTION_LABELS: Record<KpiDirection, string> = {
  HIGHER_IS_BETTER: "Higher is better",
  LOWER_IS_BETTER: "Lower is better",
  NEUTRAL: "No preference",
};
export const FREQUENCY_LABELS: Record<KpiFrequency, string> = {
  DAILY: "Daily",
  WEEKLY: "Weekly",
  MONTHLY: "Monthly",
  QUARTERLY: "Quarterly",
  ANNUAL: "Annual",
};
export const SOURCE_LABELS: Record<KpiSourceKind, string> = {
  METRIC_FORMULA: "Formula over reporting metrics",
  MANUAL_ENTRY: "Entered by a reviewer",
  MEASUREMENT_SOURCE: "Work, quality or time evidence",
};
export const STATUS_LABELS: Record<KpiVersionStatus, string> = {
  DRAFT: "Draft",
  PUBLISHED: "Published",
  RETIRED: "Retired",
};

export type KpiVersion = {
  id: string;
  version: number;
  status: KpiVersionStatus;
  sourceKind: KpiSourceKind;
  expression: string | null;
  formulaValid: boolean;
  metricKeys: string[];
  unit: KpiUnit;
  aggregation: KpiAggregation;
  direction: KpiDirection;
  frequency: KpiFrequency;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  minSampleSize: number | null;
  evidenceNote: string | null;
  publishedAt: string | null;
  retiredAt: string | null;
};

export type Kpi = {
  id: string;
  key: string;
  name: string;
  description: string | null;
  sensitivity: "STANDARD" | "FINANCIAL";
  isArchived: boolean;
  publishedVersion: number | null;
  hasDraft: boolean;
  current: KpiVersion;
};

export type KpiMetric = { key: string; label: string; unit: KpiUnit; financial: boolean };

export type EvaluationResult =
  | { status: "VALUE"; value: string }
  | { status: "NOT_AVAILABLE"; reason: string; metrics: string[] };

export const REASON_LABELS: Record<string, string> = {
  MISSING_INPUT: "A value is missing",
  INVALID_INPUT: "A value is not a number",
  DIVISION_BY_ZERO: "Divides by zero",
  OVERFLOW: "The number is too large",
  BUDGET_EXCEEDED: "The formula is too heavy to evaluate",
};

export type VersionForm = {
  sourceKind: KpiSourceKind;
  expression: string;
  unit: KpiUnit;
  aggregation: KpiAggregation;
  direction: KpiDirection;
  frequency: KpiFrequency;
  effectiveFrom: string;
  effectiveTo: string;
  minSampleSize: number | null;
  evidenceNote: string;
};

export const blankVersionForm = (): VersionForm => ({
  sourceKind: "METRIC_FORMULA",
  expression: "",
  unit: "NUMBER",
  aggregation: "AVERAGE",
  direction: "NEUTRAL",
  frequency: "MONTHLY",
  effectiveFrom: "",
  effectiveTo: "",
  minSampleSize: null,
  evidenceNote: "",
});

export const formFromVersion = (v: KpiVersion): VersionForm => ({
  sourceKind: v.sourceKind,
  expression: v.expression ?? "",
  unit: v.unit,
  aggregation: v.aggregation,
  direction: v.direction,
  frequency: v.frequency,
  effectiveFrom: v.effectiveFrom ?? "",
  effectiveTo: v.effectiveTo ?? "",
  minSampleSize: v.minSampleSize,
  evidenceNote: v.evidenceNote ?? "",
});

/** The fields the API accepts, with blanks left out so an untouched field is not sent. */
export function versionPayload(form: VersionForm): Record<string, unknown> {
  return {
    sourceKind: form.sourceKind,
    ...(form.sourceKind === "METRIC_FORMULA" ? { expression: form.expression.trim() } : {}),
    unit: form.unit,
    aggregation: form.aggregation,
    direction: form.direction,
    frequency: form.frequency,
    ...(form.effectiveFrom ? { effectiveFrom: form.effectiveFrom } : {}),
    ...(form.effectiveTo ? { effectiveTo: form.effectiveTo } : {}),
    ...(form.minSampleSize !== null ? { minSampleSize: form.minSampleSize } : {}),
    ...(form.evidenceNote.trim() ? { evidenceNote: form.evidenceNote.trim() } : {}),
  };
}

/** A reason before the request is sent; the API repeats every one of these rules. */
export function formProblem(form: VersionForm, name?: string): string | null {
  if (name !== undefined && name.trim().length < 2) return "Give the KPI a name.";
  if (form.sourceKind === "METRIC_FORMULA" && !form.expression.trim()) return "Write a formula.";
  if (form.effectiveFrom && form.effectiveTo && form.effectiveTo < form.effectiveFrom) {
    return "The end date cannot be before the start date.";
  }
  if (form.minSampleSize !== null && (!Number.isInteger(form.minSampleSize) || form.minSampleSize < 1)) {
    return "Use a whole number of observations, at least 1.";
  }
  return null;
}

/** Metric keys a formula mentions, so the preview asks for exactly those values. */
export function metricsIn(version: Pick<KpiVersion, "metricKeys">): string[] {
  return [...version.metricKeys].sort();
}

export function describeResult(result: EvaluationResult, unit: KpiUnit): string {
  if (result.status === "VALUE") {
    return unit === "PERCENT" ? `${result.value}%` : result.value;
  }
  const why = REASON_LABELS[result.reason] ?? "Not available";
  return result.metrics.length ? `Not available: ${why} (${result.metrics.join(", ")})` : `Not available: ${why}`;
}
