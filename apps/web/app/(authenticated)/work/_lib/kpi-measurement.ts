/*
 * WP-31.S3. KPI measurement on the client. The API decides what a source may measure, whether
 * evidence is enough and what a result is; this holds the shapes, the labels for every reason a
 * result can be unavailable, and the payload building. A result that is not available has no
 * value and is never drawn as zero.
 */
export type Basis = "VERIFIED" | "RECORDED";

export type SourceInfo = {
  key: string;
  family: "WORK" | "QUALITY" | "UTILIZATION";
  label: string;
  observation: string;
  unit: "COUNT" | "PERCENT" | "MINUTES";
  basis: Basis;
  supportsComplexity: boolean;
  supportsContext: boolean;
};

export type Binding = {
  id: string;
  definitionVersionId: string;
  sourceKey: string;
  evidenceRequirement: "VERIFIED_ONLY" | "RECORDED_OR_VERIFIED";
  minSampleSize: number;
  complexityMode: "NONE" | "WORK_TYPE_WEIGHTS";
  complexityWeights: Record<string, number> | null;
  contextNormalization: "NONE" | "PER_CAPACITY_HOUR";
};

export type BindingVersion = {
  versionId: string;
  version: number;
  status: "DRAFT" | "PUBLISHED" | "RETIRED";
  sourceKind: "METRIC_FORMULA" | "MANUAL_ENTRY" | "MEASUREMENT_SOURCE";
  binding: Binding | null;
};

export type Measurement = {
  assignmentId: string;
  definitionId: string;
  name: string;
  version: number;
  window: { from: string; to: string };
  source: { key: string; label: string; family: string; observation: string } | null;
  unit: "COUNT" | "PERCENT" | "MINUTES" | "COUNT_PER_CAPACITY_HOUR" | null;
  status: "AVAILABLE" | "NOT_AVAILABLE";
  value: number | null;
  reason: string | null;
  reasonText: string | null;
  sampleSize?: number;
  minSampleSize?: number;
  evidenceBasis?: Basis;
  evidence?: Record<string, number>;
  normalization?: {
    complexity: {
      mode: "NONE" | "WORK_TYPE_WEIGHTS";
      lines: Array<{ workTypeKey: string; weight: number; items: number }>;
      unweightedItems: number;
    } | null;
    context: { mode: string; capacityMinutes: number; capacityBasis: string } | null;
  };
};

export type MeasurementList = {
  employeeId: string | null;
  period: { from: string; to: string };
  measurements: Measurement[];
  hiddenFinancial: number;
};

export const FAMILY_LABELS: Record<SourceInfo["family"], string> = {
  WORK: "Work",
  QUALITY: "Quality",
  UTILIZATION: "Time",
};

export const BASIS_LABELS: Record<Basis, string> = {
  VERIFIED: "Verified",
  RECORDED: "Recorded",
};

export const REASON_LABELS: Record<string, string> = {
  NO_SOURCE_BINDING: "No source",
  SOURCE_RETIRED: "Source retired",
  NO_EVIDENCE: "No evidence",
  INSUFFICIENT_SAMPLE: "Too few observations",
  EVIDENCE_BASIS_NOT_MET: "Not verified",
  NO_CAPACITY_BASIS: "No capacity",
  EVIDENCE_TRUNCATED: "Too much to read",
};

export const EVIDENCE_LABELS: Record<string, string> = {
  completedItems: "Completed items",
  completedWithDueDate: "Completed with a due date",
  onTime: "On time",
  reviewedSamples: "Reviewed samples",
  excludedSelfReviewed: "Self-reviewed, not counted",
  recognisedEntries: "Recognised entries",
  notRecognisedEntries: "Not recognised",
  capacityMinutes: "Capacity (minutes)",
};

export function unitSuffix(unit: Measurement["unit"]): string {
  if (unit === "PERCENT") return "%";
  if (unit === "MINUTES") return " min";
  if (unit === "COUNT_PER_CAPACITY_HOUR") return " per hour";
  return "";
}

export type WeightRow = { workType: string; weight: number | null };

export type BindingForm = {
  sourceKey: string;
  evidenceRequirement: Binding["evidenceRequirement"];
  minSampleSize: number | null;
  weights: WeightRow[];
  perCapacityHour: boolean;
};

export const blankForm = (): BindingForm => ({
  sourceKey: "",
  evidenceRequirement: "VERIFIED_ONLY",
  minSampleSize: null,
  weights: [],
  perCapacityHour: false,
});

export const formFromBinding = (b: Binding): BindingForm => ({
  sourceKey: b.sourceKey,
  evidenceRequirement: b.evidenceRequirement,
  minSampleSize: b.minSampleSize,
  weights: Object.entries(b.complexityWeights ?? {}).map(([workType, weight]) => ({
    workType,
    weight,
  })),
  perCapacityHour: b.contextNormalization === "PER_CAPACITY_HOUR",
});

/** What the user can fix before sending; the API still checks every rule. */
export function formProblem(form: BindingForm, source: SourceInfo | undefined): string | null {
  if (!source) return "Choose a source.";
  if (form.minSampleSize === null || !Number.isInteger(form.minSampleSize) || form.minSampleSize < 1) {
    return "Enter the fewest observations, as a whole number of at least 1.";
  }
  if (form.weights.length) {
    const seen = new Set<string>();
    for (const row of form.weights) {
      const key = row.workType.trim();
      if (!key) return "Name each weighted work type.";
      if (seen.has(key)) return `${key} is listed twice.`;
      seen.add(key);
      if (row.weight === null || row.weight <= 0) return `Give ${key} a weight above zero.`;
    }
  }
  return null;
}

export function bindingPayload(form: BindingForm, source: SourceInfo) {
  const weighted = source.supportsComplexity && form.weights.length > 0;
  return {
    sourceKey: form.sourceKey,
    evidenceRequirement: source.basis === "VERIFIED" ? form.evidenceRequirement : "RECORDED_OR_VERIFIED",
    minSampleSize: form.minSampleSize,
    complexityMode: weighted ? "WORK_TYPE_WEIGHTS" : "NONE",
    complexityWeights: weighted
      ? Object.fromEntries(form.weights.map((r) => [r.workType.trim(), r.weight]))
      : null,
    contextNormalization: source.supportsContext && form.perCapacityHour ? "PER_CAPACITY_HOUR" : "NONE",
  };
}
