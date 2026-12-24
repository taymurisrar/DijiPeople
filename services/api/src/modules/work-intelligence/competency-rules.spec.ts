import {
  evaluateCompetencyGap,
  levelProblems,
  normaliseCompetencyKey,
  strictestProfile,
} from './competency-rules';

const ladder = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    rank: i + 1,
    label: `L${i + 1}`,
    descriptor: `Does the work at level ${i + 1}.`,
  }));

describe('competency level descriptors', () => {
  it('accepts a contiguous ladder', () => {
    expect(levelProblems(ladder(2))).toEqual([]);
    expect(levelProblems(ladder(10))).toEqual([]);
  });

  it('rejects too few and too many levels', () => {
    expect(levelProblems(ladder(1))).toHaveLength(1);
    expect(levelProblems(ladder(11))).toHaveLength(1);
  });

  it('rejects a gap or a duplicate in the numbering', () => {
    const gapped = [ladder(3)[0], ladder(3)[2]];
    expect(levelProblems(gapped)).toContain(
      'Levels must be numbered 1, 2, 3 without gaps.',
    );
    const dup = [ladder(2)[0], ladder(2)[0]];
    expect(levelProblems(dup).length).toBeGreaterThan(0);
  });

  it('rejects an empty name or description', () => {
    const levels = ladder(2);
    levels[1] = { ...levels[1], label: '  ', descriptor: '' };
    expect(levelProblems(levels)).toEqual([
      'Level 2 needs a name.',
      'Level 2 needs a description.',
    ]);
  });
});

describe('competency gap', () => {
  it('is an input, not a rating: no evidence is not zero', () => {
    expect(evaluateCompetencyGap(3, null)).toEqual({
      status: 'NOT_EVIDENCED',
      gap: null,
    });
  });

  it('meets at and above the expected rung, falls below by the difference', () => {
    expect(evaluateCompetencyGap(3, { rank: 3 })).toEqual({
      status: 'MET',
      gap: 0,
    });
    expect(evaluateCompetencyGap(3, { rank: 5 }).status).toBe('MET');
    expect(evaluateCompetencyGap(4, { rank: 1 })).toEqual({
      status: 'BELOW',
      gap: 3,
    });
  });

  it('lets the higher expectation govern when two profiles ask for one competency', () => {
    expect(
      strictestProfile([{ requiredRank: 2 }, { requiredRank: 4 }]),
    ).toEqual({ requiredRank: 4 });
    expect(strictestProfile([])).toBeNull();
  });
});

describe('competency key', () => {
  it('makes one slug of different spellings', () => {
    expect(normaliseCompetencyKey('  Customer   Focus! ')).toBe(
      'customer-focus',
    );
    expect(normaliseCompetencyKey('customer-focus')).toBe('customer-focus');
    expect(normaliseCompetencyKey('!!!')).toBe('');
  });
});
