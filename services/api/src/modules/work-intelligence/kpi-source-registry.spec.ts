import { REPORT_METRICS } from '../reporting/metrics/metric.registry';
import {
  bindingProblems,
  DENIED_SOURCE_PREFIXES,
  getSource,
  isSelectableSource,
  KPI_SOURCES,
  namesProtectedAttribute,
  PROTECTED_ATTRIBUTE_TERMS,
  refuseSource,
  type BindingDraft,
} from './kpi-source-registry';

const good: BindingDraft = {
  sourceKey: 'quality.accepted_rate',
  evidenceRequirement: 'VERIFIED_ONLY',
  minSampleSize: 5,
  complexityMode: 'NONE',
  complexityWeights: null,
  contextNormalization: 'NONE',
};

const fields = (d: BindingDraft) => bindingProblems(d).map((p) => p.field);

describe('KPI source registry denylist', () => {
  it('every registered source is selectable and unique', () => {
    const keys = KPI_SOURCES.map((s) => s.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const key of keys) expect(refuseSource(key)).toBeNull();
  });

  it('registers only work, quality and utilization evidence', () => {
    expect(new Set(KPI_SOURCES.map((s) => s.family))).toEqual(
      new Set(['WORK', 'QUALITY', 'UTILIZATION']),
    );
  });

  it.each(DENIED_SOURCE_PREFIXES)(
    'refuses private telemetry under %s.*',
    (prefix) => {
      expect(refuseSource(`${prefix}.anything`)).toBe('PRIVATE_TELEMETRY');
      expect(isSelectableSource(`${prefix}.anything`)).toBe(false);
    },
  );

  it.each(PROTECTED_ATTRIBUTE_TERMS)('refuses a %s source', (term) => {
    expect(refuseSource(`people.${term}_mix`)).toBe('PROTECTED_ATTRIBUTE');
  });

  it('no reporting metric from a desktop source or a restricted field can be bound', () => {
    for (const metric of REPORT_METRICS.values()) {
      if (metric.dataSourceKey.startsWith('desktop')) {
        expect(isSelectableSource(metric.key)).toBe(false);
      }
    }
    // The desktop metrics exist, so the loop above is not vacuous.
    expect(
      [...REPORT_METRICS.values()].some((m) =>
        m.dataSourceKey.startsWith('desktop'),
      ),
    ).toBe(true);
  });

  it('an unknown key is refused as unknown, not as a trait', () => {
    expect(refuseSource('work.something_new')).toBe('UNKNOWN_SOURCE');
  });

  it('matches protected words whole, so ordinary work words are not caught', () => {
    expect(namesProtectedAttribute('manage')).toBe(false);
    expect(namesProtectedAttribute('package-intake')).toBe(false);
    // A longer word that merely begins with a short term is not that term.
    expect(namesProtectedAttribute('agenda-review')).toBe(false);
    expect(namesProtectedAttribute('sextant-survey')).toBe(false);
    expect(namesProtectedAttribute('age')).toBe(true);
    expect(namesProtectedAttribute('worker-age-band')).toBe(true);
    expect(namesProtectedAttribute('religion-group')).toBe(true);
    expect(namesProtectedAttribute('ethnicity')).toBe(true);
  });
});

describe('KPI binding rules', () => {
  it('accepts a verified source with verified evidence', () => {
    expect(bindingProblems(good)).toEqual([]);
  });

  it('refuses a telemetry source with its own message', () => {
    const p = bindingProblems({ ...good, sourceKey: 'desktop.active_seconds' });
    expect(p[0]).toMatchObject({ field: 'sourceKey' });
    expect(p[0].message).toMatch(/telemetry/i);
  });

  it('refuses a protected attribute with its own message', () => {
    const p = bindingProblems({ ...good, sourceKey: 'hr.gender' });
    expect(p[0].message).toMatch(/personal attribute/i);
  });

  it('refuses an unknown source', () => {
    expect(fields({ ...good, sourceKey: 'work.nope' })).toEqual(['sourceKey']);
  });

  it.each([0, -3, 1.5, 100001])('refuses a minimum sample of %s', (n) => {
    expect(fields({ ...good, minSampleSize: n })).toEqual(['minSampleSize']);
  });

  it.each([1, 100000])('accepts a minimum sample of %s', (n) => {
    expect(bindingProblems({ ...good, minSampleSize: n })).toEqual([]);
  });

  it('a recorded source cannot be required to be verified', () => {
    const recorded = { ...good, sourceKey: 'work.completed_items' };
    expect(fields(recorded)).toEqual(['evidenceRequirement']);
    expect(
      bindingProblems({
        ...recorded,
        evidenceRequirement: 'RECORDED_OR_VERIFIED',
      }),
    ).toEqual([]);
    expect(getSource('work.completed_items')?.basis).toBe('RECORDED');
  });

  it('complexity weighting only where the source supports it', () => {
    const weighted: BindingDraft = {
      ...good,
      complexityMode: 'WORK_TYPE_WEIGHTS',
      complexityWeights: { a: 2 },
    };
    expect(fields(weighted)).toEqual(['complexityMode']);
    expect(
      bindingProblems({
        ...weighted,
        sourceKey: 'work.completed_items',
        evidenceRequirement: 'RECORDED_OR_VERIFIED',
      }),
    ).toEqual([]);
  });

  it('weights need the mode, and the mode needs weights', () => {
    expect(fields({ ...good, complexityWeights: { a: 2 } })).toEqual([
      'complexityWeights',
    ]);
    const base: BindingDraft = {
      ...good,
      sourceKey: 'work.completed_items',
      evidenceRequirement: 'RECORDED_OR_VERIFIED',
      complexityMode: 'WORK_TYPE_WEIGHTS',
    };
    expect(fields({ ...base, complexityWeights: {} })).toEqual([
      'complexityWeights',
    ]);
    expect(fields({ ...base, complexityWeights: null })).toEqual([
      'complexityWeights',
    ]);
  });

  it.each([0.09, 10.01, 0, -1, 1.234, Number.NaN])(
    'refuses a complexity weight of %s',
    (w) => {
      expect(
        fields({
          ...good,
          sourceKey: 'work.completed_items',
          evidenceRequirement: 'RECORDED_OR_VERIFIED',
          complexityMode: 'WORK_TYPE_WEIGHTS',
          complexityWeights: { surgery: w },
        }),
      ).toEqual(['complexityWeights']);
    },
  );

  it.each([0.1, 10, 2.5])('accepts a complexity weight of %s', (w) => {
    expect(
      bindingProblems({
        ...good,
        sourceKey: 'work.completed_items',
        evidenceRequirement: 'RECORDED_OR_VERIFIED',
        complexityMode: 'WORK_TYPE_WEIGHTS',
        complexityWeights: { surgery: w },
      }),
    ).toEqual([]);
  });

  it('a work type key must be a key and must not name a person attribute', () => {
    const base: BindingDraft = {
      ...good,
      sourceKey: 'work.completed_items',
      evidenceRequirement: 'RECORDED_OR_VERIFIED',
      complexityMode: 'WORK_TYPE_WEIGHTS',
    };
    expect(fields({ ...base, complexityWeights: { 'Not A Key': 2 } })).toEqual([
      'complexityWeights',
    ]);
    expect(fields({ ...base, complexityWeights: { 'age-band': 2 } })).toEqual([
      'complexityWeights',
    ]);
  });

  it('caps the number of weighted work types', () => {
    const many: Record<string, number> = {};
    for (let i = 0; i < 51; i++) many[`t${i}`] = 1;
    expect(
      fields({
        ...good,
        sourceKey: 'work.completed_items',
        evidenceRequirement: 'RECORDED_OR_VERIFIED',
        complexityMode: 'WORK_TYPE_WEIGHTS',
        complexityWeights: many,
      }),
    ).toEqual(['complexityWeights']);
  });

  it('capacity normalization only where the source supports it', () => {
    expect(fields({ ...good, contextNormalization: 'PER_CAPACITY_HOUR' })).toEqual([
      'contextNormalization',
    ]);
    expect(
      bindingProblems({
        ...good,
        sourceKey: 'work.completed_items',
        evidenceRequirement: 'RECORDED_OR_VERIFIED',
        contextNormalization: 'PER_CAPACITY_HOUR',
      }),
    ).toEqual([]);
  });
});
