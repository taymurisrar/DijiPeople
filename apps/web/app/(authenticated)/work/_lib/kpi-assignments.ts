/*
 * WP-31.S2. KPI assignment on the client. The API decides who may assign, whether the weights
 * total 100, whether the bands are ordered and whether dates overlap; this holds the shapes and
 * the payload building so the screen can show a running total before the request is sent.
 */
export type AssignmentState = "ACTIVE" | "UPCOMING" | "ENDED" | "CANCELLED";

export const STATE_LABELS: Record<AssignmentState, string> = {
  ACTIVE: "Active",
  UPCOMING: "Upcoming",
  ENDED: "Ended",
  CANCELLED: "Cancelled",
};

export type KpiAssignment = {
  id: string;
  employeeId: string;
  employeeName: string;
  definitionId: string;
  key: string;
  name: string;
  sensitivity: "STANDARD" | "FINANCIAL";
  version: number;
  unit: string;
  direction: "HIGHER_IS_BETTER" | "LOWER_IS_BETTER" | "NEUTRAL";
  weight: number;
  effectiveFrom: string;
  effectiveTo: string | null;
  state: AssignmentState;
  target: {
    thresholdValue: number | null;
    targetValue: number | null;
    stretchValue: number | null;
  } | null;
};

export type AssignmentList = {
  asOf: string;
  assignments: KpiAssignment[];
  totals: Array<{ employeeId: string; total: number; complete: boolean }>;
  expectedTotal: number;
  hiddenFinancial: number;
  outOfScopeCount: number;
  canAssign: boolean;
};

export type EligibilityOption = { id: string; name: string };
export type Eligibility = {
  levelIds: string[];
  teamIds: string[];
  workProfileIds: string[];
};
export type EligibilityView = {
  definitionId: string;
  name: string;
  eligibility: Eligibility;
  options: {
    levels: EligibilityOption[];
    teams: EligibilityOption[];
    workProfiles: EligibilityOption[];
  };
};

export type ScorecardRow = {
  definitionId: string;
  weight: number | null;
  targetValue: number | null;
  thresholdValue: number | null;
  stretchValue: number | null;
};

export const blankRow = (): ScorecardRow => ({
  definitionId: "",
  weight: null,
  targetValue: null,
  thresholdValue: null,
  stretchValue: null,
});

export const rowFromAssignment = (a: KpiAssignment): ScorecardRow => ({
  definitionId: a.definitionId,
  weight: a.weight,
  targetValue: a.target?.targetValue ?? null,
  thresholdValue: a.target?.thresholdValue ?? null,
  stretchValue: a.target?.stretchValue ?? null,
});

/** Weights as whole hundredths so a running total never drifts the way floats do. */
export function totalWeight(rows: readonly ScorecardRow[]): number {
  return (
    rows.reduce((sum, r) => sum + Math.round((r.weight ?? 0) * 100), 0) / 100
  );
}

export function scorecardProblem(
  rows: readonly ScorecardRow[],
  expected: number,
  from: string,
): string | null {
  if (!from) return "Choose when the scorecard starts.";
  if (rows.length === 0) return "Add at least one KPI.";
  if (rows.some((r) => !r.definitionId)) return "Choose a KPI for every row.";
  const ids = rows.map((r) => r.definitionId);
  if (new Set(ids).size !== ids.length) return "Each KPI can appear once.";
  if (rows.some((r) => !r.weight || r.weight <= 0)) return "Enter a weight for every row.";
  if (rows.some((r) => r.targetValue === null)) return "Enter a target for every row.";
  const total = totalWeight(rows);
  if (total !== expected) return `The weights total ${total}; they must total ${expected}.`;
  return null;
}

export function scorecardPayload(
  rows: readonly ScorecardRow[],
  from: string,
  to: string,
  replace: boolean,
) {
  return {
    effectiveFrom: from,
    ...(to ? { effectiveTo: to } : {}),
    ...(replace ? { replaceOverlapping: true } : {}),
    items: rows.map((r) => ({
      definitionId: r.definitionId,
      weight: r.weight,
      targetValue: r.targetValue,
      ...(r.thresholdValue !== null ? { thresholdValue: r.thresholdValue } : {}),
      ...(r.stretchValue !== null ? { stretchValue: r.stretchValue } : {}),
    })),
  };
}

/** The API's refusal for a window that already holds a scorecard. */
export const isOverlapMessage = (message: string) =>
  message.includes("already has a scorecard");
