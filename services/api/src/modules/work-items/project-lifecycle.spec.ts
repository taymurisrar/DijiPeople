import {
  buildWbs,
  canMoveClosure,
  closureChoice,
  hasCycle,
  TemplateDefinitionError,
  validateTemplateDefinition,
  type WbsItemInput,
} from './project-lifecycle';

function problems(raw: unknown): string[] {
  try {
    validateTemplateDefinition(raw);
  } catch (error) {
    if (error instanceof TemplateDefinitionError) return error.problems;
    throw error;
  }
  return [];
}

describe('validateTemplateDefinition', () => {
  const good = {
    phases: [
      {
        name: ' Plan ',
        offsetDays: 5,
        tasks: [{ title: 'Scope', estimateMinutes: 60 }, { title: 'Budget' }],
      },
      { name: 'Build', tasks: [{ title: 'Build it', dependsOn: [0, 1] }] },
    ],
  };

  it('accepts and normalises a valid definition', () => {
    const result = validateTemplateDefinition(good);
    expect(result.phases[0]?.name).toBe('Plan');
    expect(result.phases[1]?.tasks[0]?.dependsOn).toEqual([0, 1]);
  });

  it('refuses a dependency cycle', () => {
    const cyclic = {
      phases: [
        {
          name: 'A',
          tasks: [
            { title: 'one', dependsOn: [2] },
            { title: 'two', dependsOn: [0] },
            { title: 'three', dependsOn: [1] },
          ],
        },
      ],
    };
    expect(problems(cyclic)).toEqual([
      'The task dependencies make tasks wait on each other.',
    ]);
  });

  it('refuses a self dependency and an index that does not exist', () => {
    const out = problems({
      phases: [
        {
          name: 'A',
          tasks: [
            { title: 'one', dependsOn: [0] },
            { title: 'two', dependsOn: [9] },
          ],
        },
      ],
    });
    expect(out).toHaveLength(2);
    expect(out[0]).toContain('cannot depend on itself');
    expect(out[1]).toContain('does not exist');
  });

  it('bounds phases, tasks, titles and estimates', () => {
    expect(problems({ phases: [] })).toHaveLength(1);
    expect(
      problems({
        phases: Array.from({ length: 31 }, () => ({ name: 'p', tasks: [] })),
      }),
    ).toHaveLength(1);
    expect(
      problems({
        phases: [{ name: 'p', tasks: [{ title: 'x'.repeat(201) }] }],
      }),
    ).toHaveLength(1);
    expect(
      problems({
        phases: [{ name: 'p', tasks: [{ title: 'ok', estimateMinutes: 0 }] }],
      }),
    ).toHaveLength(1);
    expect(
      problems({
        phases: Array.from({ length: 4 }, () => ({
          name: 'p',
          tasks: Array.from({ length: 100 }, () => ({ title: 't' })),
        })),
      }),
    ).toEqual(['A template has at most 300 tasks.']);
  });

  it('rejects non-objects without throwing a raw error', () => {
    expect(problems(null)).toHaveLength(1);
    expect(problems({ phases: [5] })).toHaveLength(1);
    expect(problems({ phases: [{ name: 'p', tasks: 'x' }] })).toHaveLength(1);
  });
});

describe('hasCycle', () => {
  it('finds a cycle reachable from any node and ignores a diamond', () => {
    const diamond = new Map([
      [0, [1, 2]],
      [1, [3]],
      [2, [3]],
    ]);
    expect(hasCycle(diamond, 4)).toBe(false);
    const loop = new Map([
      [0, [1]],
      [1, [2]],
      [2, [1]],
    ]);
    expect(hasCycle(loop, 3)).toBe(true);
  });
});

function item(partial: Partial<WbsItemInput> & { id: string }): WbsItemInput {
  return {
    kind: 'TASK',
    title: partial.id,
    status: 'OPEN',
    ownerEmployeeId: null,
    ownerName: null,
    parentId: null,
    milestoneId: null,
    dueAt: null,
    estimateMinutes: null,
    ...partial,
  };
}

describe('buildWbs', () => {
  it('rolls progress up per phase, leaving cancelled work out of the denominator', () => {
    const items = [
      item({ id: 'm1', kind: 'MILESTONE', dueAt: new Date('2026-01-01') }),
      item({ id: 'a', milestoneId: 'm1', status: 'DONE', estimateMinutes: 60 }),
      item({
        id: 'b',
        milestoneId: 'm1',
        status: 'IN_PROGRESS',
        estimateMinutes: 30,
      }),
      item({ id: 'c', milestoneId: 'm1', status: 'CANCELLED' }),
      item({ id: 'd', milestoneId: 'm1', status: 'DONE', parentId: 'b' }),
    ];
    const [phase] = buildWbs({
      items,
      dependencies: [],
      prerequisites: new Map(),
      hiddenByPhase: new Map(),
    });
    // live = a, b, d (c is cancelled); done = a, d  ->  2 of 3 = 67
    expect(phase?.progress).toEqual({
      total: 4,
      counted: 3,
      done: 2,
      percent: 67,
      estimateMinutes: 90,
    });
    // d is a subtask of b, so it nests under b and not at the top of the phase.
    expect(phase?.tasks.map((t) => t.id)).toEqual(['a', 'b', 'c']);
    expect(phase?.tasks[1]?.children.map((t) => t.id)).toEqual(['d']);
  });

  it('reports null, not zero, for a phase with nothing to measure', () => {
    const [phase] = buildWbs({
      items: [item({ id: 'm', kind: 'MILESTONE' })],
      dependencies: [],
      prerequisites: new Map(),
      hiddenByPhase: new Map(),
    });
    expect(phase?.progress.percent).toBeNull();
  });

  it('names unfinished visible prerequisites and only counts hidden ones', () => {
    const items = [
      item({ id: 'm', kind: 'MILESTONE' }),
      item({ id: 'a', milestoneId: 'm', title: 'Draft' }),
      item({ id: 'b', milestoneId: 'm', title: 'Review' }),
      item({ id: 'c', milestoneId: 'm', title: 'Publish' }),
    ];
    const phases = buildWbs({
      items,
      dependencies: [
        { workItemId: 'b', dependsOnId: 'a' },
        { workItemId: 'c', dependsOnId: 'a' },
        { workItemId: 'c', dependsOnId: 'secret' },
        { workItemId: 'c', dependsOnId: 'finished' },
      ],
      prerequisites: new Map([
        ['a', { title: 'Draft', status: 'IN_PROGRESS' }],
        ['finished', { title: 'Old', status: 'DONE' }],
      ]),
      hiddenByPhase: new Map(),
    });
    const [b, c] = [phases[0]?.tasks[1], phases[0]?.tasks[2]];
    expect(b?.blockedBy).toEqual([
      { id: 'a', title: 'Draft', status: 'IN_PROGRESS' },
    ]);
    expect(c?.blockedBy.map((p) => p.title)).toEqual(['Draft']);
    expect(c?.blockedByHidden).toBe(1);
  });

  it('keeps work under an unseen phase unnamed and counts hidden items', () => {
    const phases = buildWbs({
      items: [item({ id: 'mine', milestoneId: 'hidden-phase' })],
      dependencies: [],
      prerequisites: new Map(),
      hiddenByPhase: new Map([['hidden-phase', 3]]),
    });
    expect(phases).toHaveLength(1);
    expect(phases[0]).toMatchObject({
      name: null,
      hidden: true,
      hiddenItems: 3,
    });
  });
});

describe('closure rules', () => {
  it('treats reassign and cancel as alternatives', () => {
    expect(closureChoice({})).toEqual({ mode: 'NONE' });
    expect(closureChoice({ cancelOpen: true })).toEqual({ mode: 'CANCEL' });
    expect(closureChoice({ reassignOpenTo: 'e1' })).toEqual({
      mode: 'REASSIGN',
      employeeId: 'e1',
    });
    expect(closureChoice({ reassignOpenTo: 'e1', cancelOpen: true })).toBe(
      'CONFLICT',
    );
  });

  it('only reopens a closed project and never closes twice', () => {
    expect(canMoveClosure('NONE', 'CLOSED')).toBe(true);
    expect(canMoveClosure('IN_REVIEW', 'CLOSED')).toBe(true);
    expect(canMoveClosure('CLOSED', 'CLOSED')).toBe(false);
    expect(canMoveClosure('CLOSED', 'IN_REVIEW')).toBe(false);
    expect(canMoveClosure('CLOSED', 'REOPENED')).toBe(true);
    expect(canMoveClosure('IN_REVIEW', 'REOPENED')).toBe(false);
    expect(canMoveClosure('REOPENED', 'CLOSED')).toBe(true);
  });
});
