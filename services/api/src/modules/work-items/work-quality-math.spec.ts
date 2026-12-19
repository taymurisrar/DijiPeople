import {
  figures,
  isSampled,
  rate,
  sampleBucket,
  tally,
  validateReviewSubmission,
  validateRubricDefinition,
  type RubricDefinition,
} from './work-quality-math';

const RUBRIC: RubricDefinition = {
  criteria: [
    { key: 'greeting', label: 'Greeting', required: true },
    { key: 'accuracy', label: 'Accuracy', required: true },
    { key: 'tone', label: 'Tone', required: false },
  ],
};

describe('validateRubricDefinition', () => {
  it('accepts a well-formed rubric', () => {
    expect(validateRubricDefinition(RUBRIC)).toEqual([]);
  });

  it.each([
    [null, 'object'],
    [{ criteria: [] }, 'at least one'],
    [{ criteria: [{ key: 'A', label: 'x', required: true }] }, 'key'],
    [
      {
        criteria: [
          { key: 'a', label: 'x', required: true },
          { key: 'a', label: 'y', required: true },
        ],
      },
      'repeats',
    ],
    [{ criteria: [{ key: 'a', label: '', required: true }] }, 'label'],
    [{ criteria: [{ key: 'a', label: 'x' }] }, 'required'],
    [{ criteria: [{ key: 'a', label: 'x', required: true, w: 1 }] }, 'unknown'],
    [
      { criteria: [{ key: 'a', label: 'x', required: true }], extra: 1 },
      'Unknown',
    ],
  ])('rejects %j', (def, fragment) => {
    const problems = validateRubricDefinition(def);
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.join(' ')).toContain(fragment);
  });
});

describe('sampling', () => {
  it('is a pure function of plan and item', () => {
    expect(sampleBucket('p', 'i')).toBe(sampleBucket('p', 'i'));
    expect(sampleBucket('p', 'i')).toBeGreaterThanOrEqual(0);
    expect(sampleBucket('p', 'i')).toBeLessThan(10_000);
  });

  it('samples everything at 100% and follows the bucket below it', () => {
    for (let n = 0; n < 50; n++)
      expect(isSampled('p', `i${n}`, 100)).toBe(true);
    const b = sampleBucket('p', 'item-x');
    // The item is in at exactly the percentage that first covers its bucket.
    const percent = Math.floor(b / 100) + 1;
    expect(isSampled('p', 'item-x', percent)).toBe(true);
    if (percent > 1) expect(isSampled('p', 'item-x', percent - 1)).toBe(false);
  });

  it('draws close to the stated share over many items', () => {
    let hit = 0;
    for (let n = 0; n < 4000; n++) if (isSampled('plan-a', `w${n}`, 25)) hit++;
    // 25% of 4000 = 1000; the fair-cut tolerance here is four standard deviations.
    expect(hit).toBeGreaterThan(1000 - 110);
    expect(hit).toBeLessThan(1000 + 110);
  });
});

describe('validateReviewSubmission', () => {
  const pass = [
    { key: 'greeting', result: 'PASS' as const },
    { key: 'accuracy', result: 'PASS' as const },
  ];

  it('accepts a clean ACCEPTED review; the optional criterion may be skipped', () => {
    expect(
      validateReviewSubmission(RUBRIC, { outcome: 'ACCEPTED', results: pass }),
    ).toEqual([]);
  });

  it('requires every required criterion to be answered', () => {
    const p = validateReviewSubmission(RUBRIC, {
      outcome: 'ACCEPTED',
      results: [pass[0]],
    });
    expect(p.join(' ')).toContain('"accuracy" is not answered');
  });

  it('refuses a criterion that is not in the pinned version, and a repeat', () => {
    expect(
      validateReviewSubmission(RUBRIC, {
        outcome: 'ACCEPTED',
        results: [...pass, { key: 'nope', result: 'PASS' }],
      }).join(' '),
    ).toContain('not a criterion');
    expect(
      validateReviewSubmission(RUBRIC, {
        outcome: 'ACCEPTED',
        results: [...pass, pass[0]],
      }).join(' '),
    ).toContain('more than once');
  });

  it('does not accept a failed required criterion, but tolerates a failed optional one', () => {
    const failedRequired = [
      { key: 'greeting', result: 'FAIL' as const },
      pass[1],
    ];
    expect(
      validateReviewSubmission(RUBRIC, {
        outcome: 'ACCEPTED',
        results: failedRequired,
      }),
    ).not.toEqual([]);
    expect(
      validateReviewSubmission(RUBRIC, {
        outcome: 'ACCEPTED',
        results: [...pass, { key: 'tone', result: 'FAIL' }],
      }),
    ).toEqual([]);
  });

  it('needs a reason for REWORK and a category for DEFECT; none for ACCEPTED', () => {
    expect(
      validateReviewSubmission(RUBRIC, {
        outcome: 'REWORK',
        results: pass,
      }).join(' '),
    ).toContain('failed criterion');
    expect(
      validateReviewSubmission(RUBRIC, {
        outcome: 'REWORK',
        results: pass,
        note: 'wrong form',
      }),
    ).toEqual([]);
    const failed = [{ key: 'accuracy', result: 'FAIL' as const }, pass[0]];
    expect(
      validateReviewSubmission(RUBRIC, {
        outcome: 'DEFECT',
        results: failed,
      }).join(' '),
    ).toContain('defect category');
    expect(
      validateReviewSubmission(RUBRIC, {
        outcome: 'DEFECT',
        results: failed,
        defectCategoryKey: 'data-entry',
      }),
    ).toEqual([]);
    expect(
      validateReviewSubmission(RUBRIC, {
        outcome: 'ACCEPTED',
        results: pass,
        defectCategoryKey: 'x',
      }).join(' '),
    ).toContain('no defect category');
  });
});

describe('quality figures: the denominator is REVIEWED samples', () => {
  // Hand-calculated: 10 sampled; 6 reviewed (3 accepted, 2 rework, 1 defect);
  // 3 pending; 1 waived.
  type Fact = Parameters<typeof tally>[0][number];
  const times = (n: number, fact: Fact): Fact[] =>
    Array.from({ length: n }, () => fact);
  const rows: Fact[] = [
    ...times(3, { status: 'REVIEWED', outcome: 'ACCEPTED' }),
    ...times(2, { status: 'REVIEWED', outcome: 'REWORK' }),
    { status: 'REVIEWED', outcome: 'DEFECT' },
    ...times(3, { status: 'PENDING', outcome: null }),
    { status: 'WAIVED', outcome: null },
  ];

  it('counts pending and waived samples as neither failures nor denominator', () => {
    const c = tally(rows);
    expect(c).toEqual({
      sampled: 10,
      pending: 3,
      waived: 1,
      reviewed: 6,
      accepted: 3,
      rework: 2,
      defect: 1,
    });
    const f = figures(c);
    // 3/6 = 50.0, 2/6 = 33.3, 1/6 = 16.7 - not x/10.
    expect(f.acceptedRate).toEqual({
      available: true,
      percent: 50,
      numerator: 3,
      denominator: 6,
    });
    expect(f.reworkRate).toEqual({
      available: true,
      percent: 33.3,
      numerator: 2,
      denominator: 6,
    });
    expect(f.defectRate).toEqual({
      available: true,
      percent: 16.7,
      numerator: 1,
      denominator: 6,
    });
    // Coverage: 6 reviewed of 9 reviewable (10 sampled less 1 waived) = 66.7.
    expect(f.reviewCoverage).toEqual({
      available: true,
      percent: 66.7,
      numerator: 6,
      denominator: 9,
    });
  });

  it('is Unavailable, not 0% or 100%, when nothing has been reviewed', () => {
    const f = figures(
      tally([
        { status: 'PENDING', outcome: null },
        { status: 'WAIVED', outcome: null },
      ]),
    );
    for (const r of [f.acceptedRate, f.reworkRate, f.defectRate]) {
      expect(r).toEqual({ available: false, reason: 'NO_REVIEWED_SAMPLES' });
    }
    expect(f.reviewCoverage).toEqual({
      available: true,
      percent: 0,
      numerator: 0,
      denominator: 1,
    });
  });

  it('is Unavailable with its own reason when nothing was sampled', () => {
    const f = figures(tally([]));
    expect(f.acceptedRate).toEqual({ available: false, reason: 'NO_SAMPLES' });
    expect(f.reviewCoverage).toEqual({
      available: false,
      reason: 'NO_SAMPLES',
    });
    expect(rate(0, 0, 0)).toEqual({ available: false, reason: 'NO_SAMPLES' });
  });

  it('carries no composite score', () => {
    expect(Object.keys(figures(tally(rows)))).not.toEqual(
      expect.arrayContaining(['score']),
    );
  });
});
