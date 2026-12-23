import {
  checkTargetBands,
  checkWeights,
  dayBefore,
  insideVersionWindow,
  isEligible,
  isRetroactive,
  planOverlap,
  weightToHundredths,
  windowsOverlap,
} from './kpi-assignment-rules';

const open = { levelIds: [], teamIds: [], workProfileIds: [] };

describe('eligibility', () => {
  it('is open when no dimension is listed', () => {
    expect(
      isEligible(open, { levelId: null, teamId: null, workProfileIds: [] }),
    ).toBe(true);
  });
  it('matches any listed dimension, and only those', () => {
    const rule = { levelIds: ['L1'], teamIds: ['T1'], workProfileIds: ['W1'] };
    const none = { levelId: null, teamId: null, workProfileIds: [] };
    expect(isEligible(rule, { ...none, levelId: 'L1' })).toBe(true);
    expect(isEligible(rule, { ...none, teamId: 'T1' })).toBe(true);
    expect(isEligible(rule, { ...none, workProfileIds: ['W9', 'W1'] })).toBe(
      true,
    );
    expect(isEligible(rule, { ...none, levelId: 'L2', teamId: 'T2' })).toBe(
      false,
    );
    expect(isEligible(rule, none)).toBe(false);
  });
  it('is not open when only one dimension is listed', () => {
    const none = {
      levelId: null,
      teamId: null,
      workProfileIds: [] as string[],
    };
    expect(isEligible({ ...open, teamIds: ['T1'] }, none)).toBe(false);
    expect(isEligible({ ...open, workProfileIds: ['W1'] }, none)).toBe(false);
    expect(isEligible({ ...open, levelIds: ['L1'] }, none)).toBe(false);
  });
});

describe('weights', () => {
  it('totals 100 exactly, in hundredths, with no float drift', () => {
    expect(checkWeights([33.33, 33.33, 33.34]).ok).toBe(true);
    expect(checkWeights([0.1, 0.2, 99.7]).ok).toBe(true);
    expect(checkWeights([50, 49.99]).ok).toBe(false);
    expect(checkWeights([50, 50.01]).ok).toBe(false);
    expect(checkWeights([50, 49.99]).total).toBe(99.99);
  });
  it('refuses an empty scorecard and malformed weights', () => {
    expect(checkWeights([]).ok).toBe(false);
    expect(checkWeights([100, 0]).malformed).toEqual([1]);
    expect(checkWeights([-5, 105]).malformed).toEqual([0, 1]);
    expect(checkWeights([33.333, 66.667]).malformed).toEqual([0, 1]);
    expect(weightToHundredths(100)).toBe(10000);
    expect(weightToHundredths(100.01)).toBeNull();
    expect(weightToHundredths(Number.NaN)).toBeNull();
  });
});

describe('target bands', () => {
  const t = (a: number | null, b: number, c: number | null) => ({
    thresholdValue: a,
    targetValue: b,
    stretchValue: c,
  });
  it('orders ascending when higher is better', () => {
    expect(checkTargetBands('HIGHER_IS_BETTER', t(80, 90, 100))).toEqual({});
    expect(
      checkTargetBands('HIGHER_IS_BETTER', t(95, 90, null)),
    ).toHaveProperty('thresholdValue');
    expect(
      checkTargetBands('HIGHER_IS_BETTER', t(null, 90, 85)),
    ).toHaveProperty('stretchValue');
    expect(checkTargetBands('HIGHER_IS_BETTER', t(90, 90, 90))).toEqual({});
  });
  it('orders descending when lower is better', () => {
    expect(checkTargetBands('LOWER_IS_BETTER', t(10, 5, 2))).toEqual({});
    expect(checkTargetBands('LOWER_IS_BETTER', t(3, 5, null))).toHaveProperty(
      'thresholdValue',
    );
    expect(checkTargetBands('LOWER_IS_BETTER', t(null, 5, 8))).toHaveProperty(
      'stretchValue',
    );
  });
  it('gives a neutral measure a target and nothing else', () => {
    expect(checkTargetBands('NEUTRAL', t(null, 5, null))).toEqual({});
    expect(checkTargetBands('NEUTRAL', t(1, 5, null))).toHaveProperty(
      'thresholdValue',
    );
    expect(checkTargetBands('NEUTRAL', t(null, 5, 9))).toHaveProperty(
      'stretchValue',
    );
  });
  it('refuses a value out of range', () => {
    expect(checkTargetBands('NEUTRAL', t(null, 1e13, null))).toHaveProperty(
      'targetValue',
    );
    expect(
      checkTargetBands('NEUTRAL', t(null, Number.NaN, null)),
    ).toHaveProperty('targetValue');
  });
});

describe('windows', () => {
  const w = (from: string, to: string | null) => ({ from, to });
  it('overlap on any shared day, ends inclusive', () => {
    expect(
      windowsOverlap(w('2027-01-01', '2027-01-31'), w('2027-01-31', null)),
    ).toBe(true);
    expect(
      windowsOverlap(w('2027-01-01', '2027-01-30'), w('2027-01-31', null)),
    ).toBe(false);
    expect(
      windowsOverlap(w('2027-02-01', null), w('2027-01-01', '2027-01-31')),
    ).toBe(false);
    expect(windowsOverlap(w('2027-01-01', null), w('2030-01-01', null))).toBe(
      true,
    );
  });
  it('plans to end what started earlier and cancel what starts inside', () => {
    const plan = planOverlap(w('2027-03-01', '2027-03-31'), [
      { id: 'a', from: '2027-01-01', to: null },
      { id: 'b', from: '2027-03-10', to: '2027-03-20' },
      { id: 'c', from: '2027-03-01', to: null },
      { id: 'd', from: '2026-01-01', to: '2026-12-31' },
    ]);
    expect(plan.conflicts).toEqual(['a', 'b', 'c']);
    expect(plan.toEnd).toEqual([{ id: 'a', endsOn: '2027-02-28' }]);
    expect(plan.toCancel).toEqual(['b', 'c']);
  });
  it('steps back across month and year ends', () => {
    expect(dayBefore('2027-01-01')).toBe('2026-12-31');
    expect(dayBefore('2028-03-01')).toBe('2028-02-29');
  });
  it('treats an earlier start as retroactive and today as fine', () => {
    expect(isRetroactive('2027-01-01', '2027-01-02')).toBe(true);
    expect(isRetroactive('2027-01-02', '2027-01-02')).toBe(false);
  });
  it('keeps a window inside the version window', () => {
    const v = { effectiveFrom: '2027-01-01', effectiveTo: '2027-12-31' };
    expect(insideVersionWindow(w('2027-02-01', '2027-06-30'), v)).toBe(true);
    expect(insideVersionWindow(w('2027-01-01', '2027-12-31'), v)).toBe(true);
    expect(insideVersionWindow(w('2026-12-31', '2027-06-30'), v)).toBe(false);
    expect(insideVersionWindow(w('2027-02-01', null), v)).toBe(false);
    expect(insideVersionWindow(w('2027-02-01', '2028-01-01'), v)).toBe(false);
    expect(
      insideVersionWindow(w('2027-02-01', null), {
        effectiveFrom: null,
        effectiveTo: null,
      }),
    ).toBe(true);
  });
});
