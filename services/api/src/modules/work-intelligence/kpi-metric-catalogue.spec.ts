import { REPORT_METRICS } from '../reporting/metrics/metric.registry';
import {
  KPI_METRICS,
  isPrivateTelemetry,
  metricCatalogue,
} from './kpi-metric-catalogue';
import { analyseFormula, normaliseKpiKey, shapeProblems } from './kpi-rules';

describe('KPI metric catalogue', () => {
  it('is derived from the reporting registry, never a second one', () => {
    expect(KPI_METRICS.size).toBeGreaterThan(10);
    for (const key of KPI_METRICS.keys()) {
      expect(REPORT_METRICS.has(key)).toBe(true);
    }
  });

  it('never offers private telemetry as a measure', () => {
    for (const metric of REPORT_METRICS.values()) {
      if (isPrivateTelemetry(metric)) {
        expect(KPI_METRICS.has(metric.key)).toBe(false);
      }
    }
    expect([...KPI_METRICS.keys()].some((k) => k.startsWith('desktop'))).toBe(
      false,
    );
    expect(REPORT_METRICS.size).toBeGreaterThan(KPI_METRICS.size);
  });

  it('can hide financial metrics from a caller without the right', () => {
    const all = metricCatalogue({ includeFinancial: true });
    const narrowed = metricCatalogue({ includeFinancial: false });
    const financial = [...KPI_METRICS.values()].filter((m) => m.financial);
    for (const m of financial) {
      expect(all.has(m.key)).toBe(true);
      expect(narrowed.has(m.key)).toBe(false);
    }
  });

  it('checks a formula against the live catalogue and the declared unit', () => {
    const [first] = [...KPI_METRICS.values()].filter((m) => m.unit === 'COUNT');
    const catalogue = metricCatalogue();
    expect(analyseFormula(`${first.key} * 2`, catalogue, 'COUNT').ok).toBe(
      true,
    );
    const wrong = analyseFormula(`${first.key} * 2`, catalogue, 'MINUTES');
    expect(wrong.ok).toBe(false);
    if (!wrong.ok) expect(wrong.problems[0].code).toBe('EXPRESSION_UNIT');
    const ratio = analyseFormula(
      `ratio(${first.key}, ${first.key}) * 100`,
      catalogue,
      'PERCENT',
    );
    expect(ratio.ok).toBe(true);
  });
});

describe('KPI rules', () => {
  const base = {
    sourceKind: 'METRIC_FORMULA' as const,
    expression: '1',
    unit: 'NUMBER' as const,
    aggregation: 'AVERAGE' as const,
    direction: 'NEUTRAL' as const,
    frequency: 'MONTHLY' as const,
    effectiveFrom: null,
    effectiveTo: null,
    minSampleSize: null,
  };

  it('accepts a plain version', () => {
    expect(shapeProblems(base)).toEqual([]);
  });

  it.each([
    [{ expression: null }, 'expression'],
    [{ sourceKind: 'MANUAL_ENTRY' as const }, 'expression'],
    [{ effectiveFrom: '2026-02-30' }, 'effectiveFrom'],
    [{ effectiveFrom: 'soon' }, 'effectiveFrom'],
    [{ effectiveFrom: '2026-05-02', effectiveTo: '2026-05-01' }, 'effectiveTo'],
    [{ minSampleSize: 0 }, 'minSampleSize'],
    [{ minSampleSize: 1.5 }, 'minSampleSize'],
    [{ minSampleSize: 1_000_000 }, 'minSampleSize'],
  ])('refuses %j on %s', (patch, field) => {
    expect(shapeProblems({ ...base, ...patch }).map((p) => p.field)).toContain(
      field,
    );
  });

  it('normalises keys the same way every time', () => {
    expect(normaliseKpiKey('  First-Call Resolution %  ')).toBe(
      'first-call-resolution',
    );
    expect(normaliseKpiKey('!!!')).toBe('');
    expect(normaliseKpiKey('x'.repeat(100)).length).toBe(60);
  });
});
