/*
 * DP-MASTER WP-31.S1. The rules of a KPI version, kept pure so they are provable without a
 * database. Publication is the gate: a draft may be saved half-finished, a published version
 * has passed every rule here and is never written again.
 */
import {
  checkExpression,
  describeDimensions,
  parseExpression,
  type ExprNode,
  type ExpressionProblem,
  type MetricCatalogue,
} from '../../common/expression';
import { UNIT_DIMENSIONS } from './kpi-metric-catalogue';

export const MAX_KPI_NAME = 120;
export const MAX_KPI_DESCRIPTION = 1000;
export const MAX_KPI_EVIDENCE = 1000;
export const MAX_SAMPLE_SIZE = 100000;

export const KPI_UNITS = [
  'NUMBER',
  'PERCENT',
  'COUNT',
  'MINUTES',
  'CURRENCY',
] as const;
export const KPI_AGGREGATIONS = [
  'SUM',
  'AVERAGE',
  'MIN',
  'MAX',
  'LATEST',
] as const;
export const KPI_DIRECTIONS = [
  'HIGHER_IS_BETTER',
  'LOWER_IS_BETTER',
  'NEUTRAL',
] as const;
export const KPI_FREQUENCIES = [
  'DAILY',
  'WEEKLY',
  'MONTHLY',
  'QUARTERLY',
  'ANNUAL',
] as const;
export const KPI_SOURCE_KINDS = [
  'METRIC_FORMULA',
  'MANUAL_ENTRY',
  'MEASUREMENT_SOURCE',
] as const;
export const KPI_SENSITIVITIES = ['STANDARD', 'FINANCIAL'] as const;

export type VersionDraft = {
  sourceKind: (typeof KPI_SOURCE_KINDS)[number];
  expression: string | null;
  unit: (typeof KPI_UNITS)[number];
  aggregation: (typeof KPI_AGGREGATIONS)[number];
  direction: (typeof KPI_DIRECTIONS)[number];
  frequency: (typeof KPI_FREQUENCIES)[number];
  effectiveFrom: string | null;
  effectiveTo: string | null;
  minSampleSize: number | null;
};

export type FieldProblem = { field: string; message: string };

export type FormulaAnalysis =
  | {
      ok: true;
      ast: ExprNode;
      metrics: string[];
      financial: boolean;
      inferred: string;
    }
  | { ok: false; problems: ExpressionProblem[] };

/** Parse and type-check one formula against a catalogue. */
export function analyseFormula(
  expression: string,
  catalogue: MetricCatalogue,
  declaredUnit?: VersionDraft['unit'],
): FormulaAnalysis {
  const parsed = parseExpression(expression);
  if (!parsed.ok) return { ok: false, problems: parsed.problems };
  const checked = checkExpression(parsed.ast, catalogue);
  if (!checked.ok) return { ok: false, problems: checked.problems };
  if (declaredUnit) {
    const want = UNIT_DIMENSIONS[declaredUnit];
    const mismatch = (['count', 'minutes', 'currency'] as const).some(
      (d) => want[d] !== checked.dims[d],
    );
    if (mismatch) {
      return {
        ok: false,
        problems: [
          {
            code: 'EXPRESSION_UNIT',
            message: `The formula produces ${describeDimensions(checked.dims)}, but the unit is ${declaredUnit.toLowerCase()}.`,
            position: 0,
          },
        ],
      };
    }
  }
  return {
    ok: true,
    ast: parsed.ast,
    metrics: checked.metrics,
    financial: checked.financial,
    inferred: describeDimensions(checked.dims),
  };
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
export function isDay(value: string): boolean {
  if (!DAY.test(value)) return false;
  const d = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** Field-level problems that are about the version's shape, not its formula. */
export function shapeProblems(v: VersionDraft): FieldProblem[] {
  const out: FieldProblem[] = [];
  if (v.sourceKind !== 'METRIC_FORMULA' && v.expression) {
    out.push({
      field: 'expression',
      message:
        v.sourceKind === 'MANUAL_ENTRY'
          ? 'A manually entered measure has no formula.'
          : 'A measure read from a source has no formula.',
    });
  }
  if (v.sourceKind === 'METRIC_FORMULA' && !v.expression?.trim()) {
    out.push({ field: 'expression', message: 'Write a formula.' });
  }
  for (const [field, value] of [
    ['effectiveFrom', v.effectiveFrom],
    ['effectiveTo', v.effectiveTo],
  ] as const) {
    if (value !== null && !isDay(value)) {
      out.push({ field, message: 'Use a real date.' });
    }
  }
  if (
    v.effectiveFrom &&
    v.effectiveTo &&
    isDay(v.effectiveFrom) &&
    isDay(v.effectiveTo) &&
    v.effectiveTo < v.effectiveFrom
  ) {
    out.push({
      field: 'effectiveTo',
      message: 'The end date cannot be before the start date.',
    });
  }
  if (
    v.minSampleSize !== null &&
    (!Number.isInteger(v.minSampleSize) ||
      v.minSampleSize < 1 ||
      v.minSampleSize > MAX_SAMPLE_SIZE)
  ) {
    out.push({
      field: 'minSampleSize',
      message: `Use a whole number from 1 to ${MAX_SAMPLE_SIZE}.`,
    });
  }
  return out;
}

export function normaliseKpiKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}
