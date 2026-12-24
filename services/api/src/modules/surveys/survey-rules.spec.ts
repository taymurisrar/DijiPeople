import {
  MIN_RESPONDENTS_FLOOR,
  buildResults,
  canRemind,
  checkAnswers,
  effectiveThreshold,
  partitionVisible,
  questionsProblem,
  shuffled,
  statementFor,
  type QuestionDef,
  type ResponseRow,
} from './survey-rules';

const Q: QuestionDef[] = [
  {
    id: 'q1',
    position: 1,
    prompt: 'Rate',
    type: 'SCALE',
    required: true,
    options: null,
  },
  {
    id: 'q2',
    position: 2,
    prompt: 'Pick',
    type: 'CHOICE',
    required: false,
    options: ['A', 'B'],
  },
  {
    id: 'q3',
    position: 3,
    prompt: 'Say',
    type: 'TEXT',
    required: false,
    options: null,
  },
];

describe('effectiveThreshold', () => {
  it('never goes below the floor and takes the stricter of snapshot and tenant setting', () => {
    expect(effectiveThreshold(5, 5)).toBe(5);
    expect(effectiveThreshold(5, 8)).toBe(8);
    expect(effectiveThreshold(8, 5)).toBe(8);
    expect(effectiveThreshold(1, 1)).toBe(MIN_RESPONDENTS_FLOOR);
  });
});

describe('statements', () => {
  it('say whether identity is kept and never promise more than is true', () => {
    const anonymous = statementFor('ANONYMOUS', 5);
    expect(anonymous).toMatch(/^Anonymous\./);
    expect(anonymous).toContain('5 or more');
    expect(anonymous).toContain('direct access to the database');
    const confidential = statementFor('CONFIDENTIAL', 7);
    expect(confidential).toMatch(/^Confidential, not anonymous/);
    expect(confidential).toContain('saved with your name');
    expect(confidential).not.toMatch(/^Anonymous/);
  });
});

describe('questionsProblem', () => {
  it('needs questions, within the cap for the kind', () => {
    expect(questionsProblem([], 'SURVEY')).toMatch(/at least one/);
    const many = Array.from({ length: 6 }, () => ({
      prompt: 'x',
      type: 'TEXT' as const,
    }));
    expect(questionsProblem(many, 'PULSE')).toMatch(/at most 5/);
    expect(questionsProblem(many, 'SURVEY')).toBeNull();
  });
  it('checks choice options', () => {
    const q = (options?: string[]) => [
      { prompt: 'p', type: 'CHOICE' as const, options },
    ];
    expect(questionsProblem(q(['a']), 'SURVEY')).toMatch(/at least two/);
    expect(questionsProblem(q(['a', 'A']), 'SURVEY')).toMatch(/differ/);
    expect(questionsProblem(q(['a', ' ']), 'SURVEY')).toMatch(/empty/);
    expect(questionsProblem(q(['a', 'b']), 'SURVEY')).toBeNull();
    expect(
      questionsProblem(
        [{ prompt: 'p', type: 'TEXT', options: ['a'] }],
        'SURVEY',
      ),
    ).toMatch(/only a choice/);
  });
});

describe('checkAnswers', () => {
  it('accepts valid answers and drops empty optional ones', () => {
    expect(
      checkAnswers(Q, [
        { questionId: 'q1', value: 4 },
        { questionId: 'q2', value: '' },
        { questionId: 'q3', value: '  fine \u0000 ' },
      ]),
    ).toEqual({ ok: true, answers: { q1: 4, q3: 'fine' } });
  });
  it('refuses an unknown or repeated question, a missing required answer and bad values', () => {
    expect(checkAnswers(Q, [{ questionId: 'zz', value: 1 }])).toMatchObject({
      ok: false,
    });
    expect(
      checkAnswers(Q, [
        { questionId: 'q1', value: 1 },
        { questionId: 'q1', value: 2 },
      ]),
    ).toMatchObject({ ok: false });
    expect(checkAnswers(Q, [{ questionId: 'q2', value: 'A' }])).toMatchObject({
      ok: false,
      message: 'Question 1 needs an answer.',
    });
    for (const bad of [0, 6, 2.5, '3', true]) {
      expect(checkAnswers(Q, [{ questionId: 'q1', value: bad }])).toMatchObject(
        { ok: false },
      );
    }
    expect(
      checkAnswers(Q, [
        { questionId: 'q1', value: 3 },
        { questionId: 'q2', value: 'C' },
      ]),
    ).toMatchObject({ ok: false });
    expect(
      checkAnswers(Q, [
        { questionId: 'q1', value: 3 },
        { questionId: 'q3', value: 'x'.repeat(2001) },
      ]),
    ).toMatchObject({ ok: false });
  });
});

describe('canRemind', () => {
  it('allows the first reminder and one a day after', () => {
    const now = new Date('2026-01-10T00:00:00Z');
    expect(canRemind(null, now)).toBe(true);
    expect(canRemind(new Date('2026-01-09T00:00:01Z'), now)).toBe(false);
    expect(canRemind(new Date('2026-01-09T00:00:00Z'), now)).toBe(true);
  });
});

describe('partitionVisible', () => {
  const cuts = (...n: number[]) => n.map((v, i) => ({ key: `d${i}`, n: v }));

  it('shows every cut at or above the threshold when nothing is hidden', () => {
    expect(partitionVisible(cuts(6, 5), 5)).toEqual({
      shown: ['d1', 'd0'],
      hidden: [],
      hiddenN: 0,
    });
  });

  it('hides a small cut together with the smallest shown one when it alone would be the remainder', () => {
    // 4 hidden is smaller than 5, so it is the total minus the shown cuts: fold the 5 in as well.
    expect(partitionVisible(cuts(6, 5, 4), 5)).toEqual({
      shown: ['d0'],
      hidden: ['d2', 'd1'],
      hiddenN: 9,
    });
  });

  it('hides one more cut when the hidden remainder alone would reveal a small group', () => {
    // 6, 5 and one person: the one person would be total minus the two shown.
    const out = partitionVisible(cuts(6, 5, 1), 5);
    expect(out.shown).toEqual(['d0']);
    expect(out.hidden.sort()).toEqual(['d1', 'd2']);
    expect(out.hiddenN).toBe(6);
  });

  it('hides a whole partition that is too small to split', () => {
    const out = partitionVisible(cuts(2, 2), 5);
    expect(out.shown).toEqual([]);
    expect(out.hiddenN).toBe(0);
    const single = partitionVisible(cuts(7, 2), 5);
    expect(single.shown).toEqual([]);
  });

  it('leaves nothing to difference: shown cuts cover the threshold and any remainder does too', () => {
    // Exhaustive over small partitions with threshold 3 and 4.
    for (const T of [3, 4, 5]) {
      const sizes = Array.from({ length: 8 }, (_, i) => i);
      const walk = (prefix: number[], depth: number) => {
        if (depth === 0) {
          const out = partitionVisible(cuts(...prefix), T);
          const byKey = new Map(cuts(...prefix).map((c) => [c.key, c.n]));
          for (const key of out.shown)
            expect(byKey.get(key)).toBeGreaterThanOrEqual(T);
          const remainder = [...byKey.entries()]
            .filter(([k]) => !out.shown.includes(k))
            .reduce((s, [, n]) => s + n, 0);
          if (out.shown.length > 0 || remainder === 0) {
            expect(remainder === 0 || remainder >= T).toBe(true);
          }
          if (out.shown.length === 0)
            expect(out.hiddenN === 0 || out.hiddenN >= T).toBe(true);
          return;
        }
        for (const s of sizes) walk([...prefix, s], depth - 1);
      };
      walk([], 3);
    }
  });
});

describe('buildResults', () => {
  const row = (
    department: string | null,
    a: Record<string, number | string>,
  ): ResponseRow => ({
    departmentId: department,
    answers: a,
  });
  const names = new Map([
    ['d1', 'Finance'],
    ['d2', 'Support'],
    ['d3', 'Ops'],
  ]);

  it('suppresses a question answered by fewer than the threshold', () => {
    const rows = [
      row(null, { q1: 3 }),
      row(null, { q1: 4 }),
      row(null, { q1: 5, q3: 'one' }),
    ];
    const out = buildResults({
      questions: Q,
      responses: rows,
      threshold: 3,
      collectDepartment: false,
      departmentNames: names,
    });
    expect(out[0]).toMatchObject({
      suppressed: false,
      n: 3,
      stats: { n: 3, mean: 4 },
    });
    expect(out[2]).toEqual({
      id: 'q3',
      position: 3,
      prompt: 'Say',
      type: 'TEXT',
      suppressed: true,
      n: null,
    });
  });

  it('lists free text without identity, only at or above the threshold', () => {
    const rows = ['a', 'b', 'c'].map((t) => row('d1', { q1: 3, q3: t }));
    const out = buildResults({
      questions: Q,
      responses: rows,
      threshold: 3,
      collectDepartment: true,
      departmentNames: names,
    });
    expect(out[2].texts?.sort()).toEqual(['a', 'b', 'c']);
    expect(out[2].groups).toBeUndefined();
    expect(JSON.stringify(out[2])).not.toContain('d1');
  });

  it('cuts by department with complementary suppression and never names a hidden department', () => {
    const rows = [
      ...Array.from({ length: 6 }, () => row('d1', { q1: 5 })),
      ...Array.from({ length: 5 }, () => row('d2', { q1: 1 })),
      row('d3', { q1: 3 }),
    ];
    const [first] = buildResults({
      questions: Q,
      responses: rows,
      threshold: 5,
      collectDepartment: true,
      departmentNames: names,
    });
    expect(first.n).toBe(12);
    expect(first.groups?.map((g) => g.department)).toEqual(['Finance']);
    expect(first.otherGroups).toMatchObject({ n: 6 });
    expect(first.groupsSuppressed).toBe(true);
    expect(JSON.stringify(first)).not.toContain('Ops');
    expect(JSON.stringify(first)).not.toContain('Support');
  });

  it('adds no cut when the survey does not collect departments', () => {
    const rows = Array.from({ length: 6 }, () => row('d1', { q1: 2 }));
    const [first] = buildResults({
      questions: Q,
      responses: rows,
      threshold: 5,
      collectDepartment: false,
      departmentNames: names,
    });
    expect(first.groups).toBeUndefined();
    expect(first.stats).toMatchObject({ n: 6, mean: 2 });
  });

  it('counts a choice per option', () => {
    const rows = ['A', 'A', 'B', 'A', 'B'].map((v) =>
      row(null, { q1: 3, q2: v }),
    );
    const out = buildResults({
      questions: Q,
      responses: rows,
      threshold: 5,
      collectDepartment: false,
      departmentNames: names,
    });
    expect(out[1].stats).toEqual({
      n: 5,
      counts: [
        { option: 'A', count: 3 },
        { option: 'B', count: 2 },
      ],
    });
  });
});

describe('shuffled', () => {
  it('keeps every item and does not mutate its input', () => {
    const input = [1, 2, 3, 4, 5, 6, 7, 8];
    const out = shuffled(input);
    expect(out.slice().sort()).toEqual(input);
    expect(input).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });
});
