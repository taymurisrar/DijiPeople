import { csvCell, evaluateGap, graceEnd } from './skill-gap';

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);
const base = {
  minRank: 3,
  isMandatory: true,
  graceDays: 30,
  requirementStart: d('2026-01-01'),
  hireDate: d('2025-06-01'),
};

describe('skill gap', () => {
  it('meets when the held rank reaches the minimum, and is below by the rank difference', () => {
    expect(
      evaluateGap({ ...base, today: d('2026-03-01'), held: { rank: 3 } }),
    ).toMatchObject({ status: 'MET', gap: 0 });
    expect(
      evaluateGap({ ...base, today: d('2026-03-01'), held: { rank: 5 } }),
    ).toMatchObject({ status: 'MET', gap: 0 });
    expect(
      evaluateGap({ ...base, today: d('2026-03-01'), held: { rank: 1 } }),
    ).toMatchObject({ status: 'BELOW', gap: 2 });
  });

  it('with no record it is UNAVAILABLE, never a zero level, until a mandatory grace period elapses', () => {
    // Grace runs from the later of requirement start (2026-01-01) and hire (2025-06-01):
    // 2026-01-01 + 30 days = 2026-01-31.
    expect(graceEnd(base.requirementStart, base.hireDate, 30)).toBe(
      Date.UTC(2026, 0, 31),
    );
    const before = evaluateGap({ ...base, today: d('2026-01-30'), held: null });
    expect(before).toMatchObject({ status: 'UNAVAILABLE', gap: null });
    expect(before.graceEndsOn).toBe('2026-01-31');
    expect(
      evaluateGap({ ...base, today: d('2026-01-31'), held: null }),
    ).toMatchObject({ status: 'MISSING', gap: null });
  });

  it('a later hire date moves the grace end', () => {
    const result = evaluateGap({
      ...base,
      hireDate: d('2026-03-01'),
      today: d('2026-03-15'),
      held: null,
    });
    expect(result).toMatchObject({ status: 'UNAVAILABLE' });
    expect(result.graceEndsOn).toBe('2026-03-31');
  });

  it('a desired requirement without a record is never MISSING', () => {
    expect(
      evaluateGap({
        ...base,
        isMandatory: false,
        today: d('2027-01-01'),
        held: null,
      }),
    ).toMatchObject({ status: 'UNAVAILABLE', gap: null });
  });

  it('neutralises formula cells and quotes separators in CSV', () => {
    expect(csvCell('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(csvCell('-2+3')).toBe("'-2+3");
    expect(csvCell('Lee, Ann')).toBe('"Lee, Ann"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell(null)).toBe('');
    expect(csvCell(4)).toBe('4');
  });
});
