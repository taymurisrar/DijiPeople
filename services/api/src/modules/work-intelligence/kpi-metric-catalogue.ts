import type { ReportFieldType } from '../reporting/semantic/semantic.types';
import { REPORT_METRICS } from '../reporting/metrics/metric.registry';
import {
  dim,
  type Dimensions,
  type MetricCatalogue,
} from '../../common/expression';

/*
 * DP-MASTER WP-31.S1. The metrics a KPI formula may read. It is an allow-list derived from the
 * reporting semantic layer's metric registry, never a second registry: a metric appears here
 * only because it is defined there, and only when it is a plain number.
 *
 * Left out on purpose: anything from a desktop source or marked RESTRICTED (private telemetry
 * is never a proxy for performance), and anything that is not a number.
 */
export type KpiMetric = {
  key: string;
  label: string;
  description: string;
  dataSourceKey: string;
  unit: 'NUMBER' | 'PERCENT' | 'COUNT' | 'MINUTES' | 'CURRENCY';
  dimensions: Dimensions;
  financial: boolean;
};

const UNIT_BY_TYPE: Partial<
  Record<ReportFieldType, { unit: KpiMetric['unit']; dimensions: Dimensions }>
> = {
  integer: { unit: 'COUNT', dimensions: dim({ count: 1 }) },
  number: { unit: 'NUMBER', dimensions: dim({}) },
  percent: { unit: 'PERCENT', dimensions: dim({}) },
  duration_minutes: { unit: 'MINUTES', dimensions: dim({ minutes: 1 }) },
  money: { unit: 'CURRENCY', dimensions: dim({ currency: 1 }) },
};

/** What the UI may say a declared unit means; formulas are checked against it at publish. */
export const UNIT_DIMENSIONS: Record<KpiMetric['unit'], Dimensions> = {
  NUMBER: dim({}),
  PERCENT: dim({}),
  COUNT: dim({ count: 1 }),
  MINUTES: dim({ minutes: 1 }),
  CURRENCY: dim({ currency: 1 }),
};

export function isPrivateTelemetry(metric: {
  dataSourceKey: string;
  sensitivity?: string;
}) {
  return (
    metric.dataSourceKey.startsWith('desktop') ||
    metric.sensitivity === 'RESTRICTED'
  );
}

function build(): ReadonlyMap<string, KpiMetric> {
  const out = new Map<string, KpiMetric>();
  for (const metric of REPORT_METRICS.values()) {
    const unit = UNIT_BY_TYPE[metric.valueType];
    if (!unit || isPrivateTelemetry(metric)) continue;
    out.set(metric.key, {
      key: metric.key,
      label: metric.label,
      description: metric.description,
      dataSourceKey: metric.dataSourceKey,
      unit: unit.unit,
      dimensions: unit.dimensions,
      financial: metric.valueType === 'money',
    });
  }
  return out;
}

export const KPI_METRICS: ReadonlyMap<string, KpiMetric> = build();

/** The checker's view, optionally narrowed to what the caller may see. */
export function metricCatalogue(
  options: { includeFinancial: boolean } = { includeFinancial: true },
): MetricCatalogue {
  const view = new Map<
    string,
    { dimensions: Dimensions; financial: boolean }
  >();
  for (const m of KPI_METRICS.values()) {
    if (m.financial && !options.includeFinancial) continue;
    view.set(m.key, { dimensions: m.dimensions, financial: m.financial });
  }
  return view;
}
