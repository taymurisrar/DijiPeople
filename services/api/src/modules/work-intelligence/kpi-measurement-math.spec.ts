import {
  decide,
  metDueDate,
  overlapDays,
  percentOf,
  perCapacityHour,
  weightedCompleted,
} from './kpi-measurement-math';

const base = {
  sampleSize: 10,
  minSampleSize: 5,
  basis: 'VERIFIED' as const,
  requirement: 'VERIFIED_ONLY' as const,
  valueGap: null,
};

describe('decide', () => {
  it('is available at exactly the minimum sample', () => {
    expect(decide({ ...base, sampleSize: 5 })).toEqual({ status: 'AVAILABLE' });
  });

  it('withholds the value one observation below the minimum', () => {
    expect(decide({ ...base, sampleSize: 4 })).toEqual({
      status: 'NOT_AVAILABLE',
      reason: 'INSUFFICIENT_SAMPLE',
    });
  });

  it('no observations is no evidence, distinct from a small sample', () => {
    expect(decide({ ...base, sampleSize: 0 })).toEqual({
      status: 'NOT_AVAILABLE',
      reason: 'NO_EVIDENCE',
    });
    expect(decide({ ...base, sampleSize: 0, minSampleSize: 1 })).toEqual({
      status: 'NOT_AVAILABLE',
      reason: 'NO_EVIDENCE',
    });
  });

  it('recorded evidence never satisfies a verified requirement', () => {
    expect(decide({ ...base, basis: 'RECORDED' })).toEqual({
      status: 'NOT_AVAILABLE',
      reason: 'EVIDENCE_BASIS_NOT_MET',
    });
    expect(
      decide({
        ...base,
        basis: 'RECORDED',
        requirement: 'RECORDED_OR_VERIFIED',
      }),
    ).toEqual({ status: 'AVAILABLE' });
  });

  it('a value the arithmetic could not produce is unavailable, not zero', () => {
    expect(decide({ ...base, valueGap: 'NO_CAPACITY_BASIS' })).toEqual({
      status: 'NOT_AVAILABLE',
      reason: 'NO_CAPACITY_BASIS',
    });
  });

  it('checks the basis before the sample', () => {
    expect(decide({ ...base, basis: 'RECORDED', sampleSize: 0 })).toEqual({
      status: 'NOT_AVAILABLE',
      reason: 'EVIDENCE_BASIS_NOT_MET',
    });
  });

  it('checks the sample before a gap in the value', () => {
    expect(
      decide({ ...base, sampleSize: 2, valueGap: 'NO_CAPACITY_BASIS' }),
    ).toEqual({ status: 'NOT_AVAILABLE', reason: 'INSUFFICIENT_SAMPLE' });
  });
});

describe('weightedCompleted', () => {
  const items = [
    { workTypeKey: 'surgery', count: 2 },
    { workTypeKey: 'review', count: 3 },
    { workTypeKey: null, count: 1 },
  ];

  it('counts plainly without weights', () => {
    const r = weightedCompleted(items, 'NONE', null);
    expect(r.value).toBe(6);
    expect(r.sampleSize).toBe(6);
    expect(r.applied).toEqual({ mode: 'NONE', lines: [], unweightedItems: 0 });
  });

  it('weights by work type, shows each line and counts unlisted items as one', () => {
    const r = weightedCompleted(items, 'WORK_TYPE_WEIGHTS', { surgery: 3.5 });
    // 2*3.5 + 3 + 1
    expect(r.value).toBe(11);
    expect(r.sampleSize).toBe(6);
    expect(r.applied.lines).toEqual([
      { workTypeKey: 'surgery', weight: 3.5, items: 2 },
    ]);
    expect(r.applied.unweightedItems).toBe(4);
  });

  it('rounds the weighted total to two decimals', () => {
    const r = weightedCompleted(
      [{ workTypeKey: 'a', count: 3 }],
      'WORK_TYPE_WEIGHTS',
      { a: 0.33 },
    );
    expect(r.value).toBe(0.99);
  });
});

describe('perCapacityHour', () => {
  it('divides by hours of capacity', () => {
    expect(perCapacityHour(12, 480)).toBe(1.5);
  });
  it('has no value without capacity, and never divides by zero', () => {
    expect(perCapacityHour(12, 0)).toBeNull();
    expect(perCapacityHour(12, -5)).toBeNull();
    expect(perCapacityHour(12, Number.NaN)).toBeNull();
  });
});

describe('percentOf', () => {
  it('is a percent to one decimal', () => {
    expect(percentOf(1, 3)).toBe(33.3);
    expect(percentOf(2, 3)).toBe(66.7);
    expect(percentOf(3, 3)).toBe(100);
  });
  it('has no value without a whole', () => {
    expect(percentOf(0, 0)).toBeNull();
  });
  it('zero of something is a real zero', () => {
    expect(percentOf(0, 4)).toBe(0);
  });
});

describe('metDueDate', () => {
  const due = new Date('2026-03-01T10:00:00Z');
  it('exactly at the due instant is on time', () => {
    expect(metDueDate(due, due)).toBe(true);
  });
  it('a millisecond late is not', () => {
    expect(metDueDate(new Date(due.getTime() + 1), due)).toBe(false);
  });
});

describe('overlapDays', () => {
  it('clips to the overlap', () => {
    expect(
      overlapDays(
        { from: '2026-03-01', to: '2026-03-31' },
        { from: '2026-03-10', to: '2026-04-15' },
      ),
    ).toEqual({ from: '2026-03-10', to: '2026-03-31' });
  });
  it('an open-ended window ends where the other does', () => {
    expect(
      overlapDays(
        { from: '2026-03-01', to: '2026-03-31' },
        { from: '2026-01-01', to: null },
      ),
    ).toEqual({ from: '2026-03-01', to: '2026-03-31' });
  });
  it('is null when the windows do not meet', () => {
    expect(
      overlapDays(
        { from: '2026-03-01', to: '2026-03-31' },
        { from: '2026-04-01', to: null },
      ),
    ).toBeNull();
  });
  it('touching on one day overlaps by that day', () => {
    expect(
      overlapDays(
        { from: '2026-03-01', to: '2026-03-31' },
        { from: '2026-03-31', to: null },
      ),
    ).toEqual({ from: '2026-03-31', to: '2026-03-31' });
  });
});
