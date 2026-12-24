import {
  DEFAULT_SCALE,
  effectiveRank,
  levelFor,
  rankOfLegacy,
  readScale,
  scaleProblems,
} from './skill-scale';

describe('skill proficiency scale', () => {
  it('the default has five ranked levels and maps legacy values to ranks 1, 2, 4, 5', () => {
    expect(DEFAULT_SCALE.map((l) => l.rank)).toEqual([1, 2, 3, 4, 5]);
    expect(rankOfLegacy(DEFAULT_SCALE, 'BEGINNER')).toBe(1);
    expect(rankOfLegacy(DEFAULT_SCALE, 'INTERMEDIATE')).toBe(2);
    expect(rankOfLegacy(DEFAULT_SCALE, 'ADVANCED')).toBe(4);
    expect(rankOfLegacy(DEFAULT_SCALE, 'EXPERT')).toBe(5);
  });

  it('a stored rank wins over the legacy value, and null falls back to it', () => {
    expect(
      effectiveRank(DEFAULT_SCALE, {
        proficiencyRank: 3,
        proficiency: 'BEGINNER',
      }),
    ).toBe(3);
    expect(
      effectiveRank(DEFAULT_SCALE, {
        proficiencyRank: null,
        proficiency: 'ADVANCED',
      }),
    ).toBe(4);
  });

  it('a custom scale that omits a legacy value falls back to the nearest lower level', () => {
    const scale = [
      { rank: 1, label: 'A', mapsTo: 'BEGINNER' as const },
      { rank: 2, label: 'B', mapsTo: 'EXPERT' as const },
    ];
    expect(rankOfLegacy(scale, 'ADVANCED')).toBe(1);
    expect(levelFor(scale, 2)?.label).toBe('B');
    expect(levelFor(scale, 3)).toBeNull();
  });

  it('readScale returns the default for a missing or broken row', () => {
    expect(readScale(null)).toEqual([...DEFAULT_SCALE]);
    expect(readScale([{ rank: 'x' }])).toEqual([...DEFAULT_SCALE]);
  });

  it.each([
    [[{ rank: 1, label: 'A', mapsTo: 'BEGINNER' }], 'levels'],
    [
      [
        { rank: 1, label: 'A', mapsTo: 'BEGINNER' },
        { rank: 3, label: 'B', mapsTo: 'EXPERT' },
      ],
      'levels.1.rank',
    ],
    [
      [
        { rank: 1, label: 'A', mapsTo: 'BEGINNER' },
        { rank: 2, label: ' a ', mapsTo: 'EXPERT' },
      ],
      'levels.1.label',
    ],
    [
      [
        { rank: 1, label: 'A', mapsTo: 'EXPERT' },
        { rank: 2, label: 'B', mapsTo: 'BEGINNER' },
      ],
      'levels.1.mapsTo',
    ],
  ])('refuses %j on %s', (levels, field) => {
    expect(scaleProblems(levels).map((p) => p.field)).toContain(field);
  });

  it('accepts a well-formed scale', () => {
    expect(scaleProblems(DEFAULT_SCALE)).toEqual([]);
  });
});
