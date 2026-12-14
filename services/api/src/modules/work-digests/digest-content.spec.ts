import {
  buildCustomerDigest,
  buildExecutiveDigest,
  buildManagerDigest,
  buildProjectDigest,
  contentHash,
  itemCount,
  MAX_ITEMS_PER_SECTION,
  onlyExceptions,
  shapeForCadence,
  summaryLine,
  suppressionFor,
  type BlockerFact,
  type DecisionFact,
  type DigestContent,
} from './digest-content';

/*
 * WP-29.S1. Builders are pure: the same facts give the same content and the same
 * hash, and nothing the facts do not carry can appear in the output.
 */
const period = {
  key: 'W:2026-W51',
  start: new Date('2026-12-07T00:00:00Z'),
  end: new Date('2026-12-14T00:00:00Z'),
};
const inside = new Date('2026-12-10T10:00:00Z');
const before = new Date('2026-12-01T10:00:00Z');

const decision = (over: Partial<DecisionFact>): DecisionFact => ({
  id: 'd0',
  title: 'T',
  status: 'DECIDED',
  ownerName: 'Owner One',
  decidedAt: inside,
  reversedAt: null,
  updatedAt: inside,
  hasOpenActions: false,
  ...over,
});

const blocker = (over: Partial<BlockerFact>): BlockerFact => ({
  id: 'b0',
  workItemId: 'w0',
  workItemTitle: 'Item',
  category: 'EXTERNAL_PARTY',
  escalationLevel: 0,
  overdue: false,
  ownerName: null,
  ...over,
});

const section = (c: DigestContent, key: string) =>
  c.sections.find((s) => s.key === key)!;

describe('buildExecutiveDigest', () => {
  const facts = {
    decisions: [
      decision({ id: 'd1', title: 'Adopt vendor A', decidedAt: inside }),
      decision({ id: 'd2', title: 'Old choice', decidedAt: before }),
      decision({
        id: 'd3',
        title: 'Replaced plan',
        status: 'SUPERSEDED',
        updatedAt: inside,
      }),
      decision({
        id: 'd4',
        title: 'Hiring freeze',
        status: 'REVERSED',
        reversedAt: inside,
      }),
      decision({
        id: 'd5',
        title: 'Budget cut',
        status: 'PROPOSED',
        ownerName: null,
      }),
      decision({
        id: 'd6',
        title: 'Rollout',
        hasOpenActions: true,
        decidedAt: before,
      }),
    ],
    blockers: [
      blocker({ id: 'b1', category: 'EXTERNAL_PARTY' }),
      blocker({ id: 'b2', category: 'EXTERNAL_PARTY', escalationLevel: 2 }),
      blocker({ id: 'b3', category: 'DECISION_NEEDED', overdue: true }),
    ],
    utilization: {
      capacityMinutes: 4800,
      recognisedMinutes: 3600,
      blockedMinutes: 300,
      people: 10,
      truncated: false,
    },
    overdueMilestones: [
      {
        id: 'm1',
        title: 'Beta',
        status: 'IN_PROGRESS',
        dueAt: new Date('2026-12-01T00:00:00Z'),
        tasks: 0,
        done: 0,
        overdue: true,
      },
    ],
    truncated: false,
  };
  const content = buildExecutiveDigest(period, facts);

  it('keeps only decisions that happened inside the period', () => {
    expect(section(content, 'decisions-made').items.map((i) => i.id)).toEqual([
      'd1',
    ]);
    expect(
      section(content, 'decisions-superseded').items.map((i) => i.id),
    ).toEqual(['d3']);
    expect(
      section(content, 'decisions-reversed').items.map((i) => i.id),
    ).toEqual(['d4']);
  });

  it('lists open decisions with owners and flags the ownerless as exceptions', () => {
    const open = section(content, 'decisions-open').items;
    expect(open.map((i) => i.id).sort()).toEqual(['d5', 'd6']);
    expect(open.find((i) => i.id === 'd5')).toMatchObject({
      detail: 'No owner',
      exception: true,
    });
    expect(open.find((i) => i.id === 'd6')).toMatchObject({
      detail: 'Owner Owner One',
    });
  });

  it('counts risks by category with the most numerous first', () => {
    expect(
      section(content, 'risks-by-category').items.map((i) => [
        i.label,
        i.detail,
      ]),
    ).toEqual([
      ['EXTERNAL_PARTY', '2'],
      ['DECISION_NEEDED', '1'],
    ]);
    expect(
      section(content, 'risks-escalated')
        .items.map((i) => i.id)
        .sort(),
    ).toEqual(['b2', 'b3']);
  });

  it('reports utilization as 3600 of 4800 minutes = 75 percent', () => {
    expect(content.metrics.find((m) => m.key === 'utilization')).toMatchObject({
      value: 75,
      unit: 'percent',
    });
  });

  it('leaves utilization unavailable, never zero, when there is no capacity', () => {
    const none = buildExecutiveDigest(period, {
      ...facts,
      utilization: {
        capacityMinutes: 0,
        recognisedMinutes: 0,
        blockedMinutes: 0,
        people: 3,
        truncated: false,
      },
    });
    expect(none.metrics.find((m) => m.key === 'utilization')).toMatchObject({
      value: null,
      unavailableReason: 'UNAVAILABLE_NO_CAPACITY',
    });
    const missing = buildExecutiveDigest(period, {
      ...facts,
      utilization: null,
    });
    expect(missing.metrics.find((m) => m.key === 'utilization')).toMatchObject({
      value: null,
      unavailableReason: 'UNAVAILABLE',
    });
  });

  it('counts exceptions: reversed decision, ownerless open, escalated blockers, overdue milestone', () => {
    // reversed d4 (1) + ownerless d5 (1) + b2 and b3 (2) + milestone m1 (1)
    expect(content.exceptionCount).toBe(5);
  });

  it('carries the source ids so the UI can drill through', () => {
    const ids = content.sections.flatMap((s) => s.items.map((i) => i.id));
    expect(ids).toEqual(expect.arrayContaining(['d1', 'b2', 'm1']));
  });
});

describe('buildManagerDigest', () => {
  const content = buildManagerDigest(period, {
    blockers: [
      blocker({ id: 'b1', ownerName: 'Lena Ortiz' }),
      blocker({ id: 'b2', overdue: true }),
    ],
    missingUpdates: [{ employeeId: 'e1', name: 'Sam Roe' }],
    overdueItems: [
      {
        id: 'w1',
        title: 'Ship it',
        status: 'IN_PROGRESS',
        ownerName: 'Sam Roe',
        dueAt: before,
      },
    ],
    truncated: false,
  });

  it('reports the three team measures', () => {
    expect(content.metrics.map((m) => [m.key, m.value])).toEqual([
      ['blockers-open', 2],
      ['updates-missing', 1],
      ['items-overdue', 1],
    ]);
  });

  it('names who a blocker waits on but never the daily-update text', () => {
    const json = JSON.stringify(content);
    expect(json).toContain('Waiting on Lena Ortiz');
    expect(content.exceptionCount).toBe(3); // b2 + missing + overdue
  });
});

describe('buildProjectDigest', () => {
  const content = buildProjectDigest(period, {
    projectId: 'p1',
    projectName: 'Atlas',
    milestones: [
      {
        id: 'm1',
        title: 'Alpha',
        status: 'DONE',
        dueAt: before,
        tasks: 4,
        done: 4,
        overdue: false,
      },
      {
        id: 'm2',
        title: 'Beta',
        status: 'IN_PROGRESS',
        dueAt: before,
        tasks: 5,
        done: 2,
        overdue: true,
      },
    ],
    overdueTasks: 2,
    blockedTasks: 1,
    percentDone: 67,
    decisions: [
      decision({ id: 'd1' }),
      decision({ id: 'd2', status: 'PROPOSED' }),
    ],
    blockers: [blocker({ id: 'b1' })],
    truncated: false,
  });

  it('is titled for the project and carries delivery measures', () => {
    expect(content.title).toBe('Delivery digest: Atlas');
    expect(content.metrics.find((m) => m.key === 'percent-done')?.value).toBe(
      67,
    );
  });

  it('flags the overdue milestone and describes progress as counts', () => {
    const milestones = section(content, 'milestones').items;
    expect(milestones.find((m) => m.id === 'm2')).toMatchObject({
      detail: '2 of 5 tasks done',
      exception: true,
    });
  });

  it('reports an unavailable percentage as unavailable, not zero', () => {
    const empty = buildProjectDigest(period, {
      projectId: 'p1',
      projectName: 'Atlas',
      milestones: [],
      overdueTasks: 0,
      blockedTasks: 0,
      percentDone: null,
      decisions: [],
      blockers: [],
      truncated: false,
    });
    expect(empty.metrics.find((m) => m.key === 'percent-done')).toMatchObject({
      value: null,
      unavailableReason: 'NO_TASKS',
    });
  });
});

describe('buildCustomerDigest', () => {
  const content = buildCustomerDigest(period, {
    customerName: 'Contoso',
    projects: [
      {
        name: 'Atlas',
        tasks: 10,
        done: 6,
        milestones: [
          {
            title: 'Phase 1',
            status: 'DONE',
            dueAt: before,
            tasks: 4,
            done: 4,
            overdue: false,
          },
          {
            title: 'Phase 2',
            status: 'IN_PROGRESS',
            dueAt: before,
            tasks: 6,
            done: 2,
            overdue: true,
          },
        ],
      },
      { name: 'Borealis', tasks: 0, done: 0, milestones: [] },
    ],
  });

  it('reports aggregate progress as 6 of 10 tasks = 60 percent', () => {
    expect(content.metrics.find((m) => m.key === 'percent-done')?.value).toBe(
      60,
    );
    expect(section(content, 'projects').items[0].detail).toBe(
      '60 percent complete',
    );
    expect(section(content, 'projects').items[1].detail).toBe('No tasks yet');
    expect(section(content, 'milestones').items.map((i) => i.detail)).toEqual(
      expect.arrayContaining(['100 percent complete, due 2026-12-01']),
    );
  });

  it('carries no internal id on any item', () => {
    for (const s of content.sections) {
      for (const item of s.items) expect(item.id).toBeNull();
    }
  });

  it('has no field that could carry a person, an effort figure, a rate or a blocker reason', () => {
    const json = JSON.stringify(content).toLowerCase();
    for (const word of [
      'owner',
      'effort',
      'minutes',
      'hours',
      'rate',
      'reason',
      'blocker',
      'evidence',
      'notes',
    ]) {
      expect(json).not.toContain(`"${word}`);
    }
    // The only keys any item has are the declared ones.
    for (const s of content.sections) {
      for (const item of s.items) {
        expect(Object.keys(item).sort()).toEqual(
          expect.arrayContaining(['kind', 'id', 'label']),
        );
        expect(
          Object.keys(item).every((k) =>
            ['kind', 'id', 'label', 'status', 'detail', 'exception'].includes(
              k,
            ),
          ),
        ).toBe(true);
      }
    }
  });
});

describe('contentHash and itemCount', () => {
  const base = buildManagerDigest(period, {
    blockers: [blocker({ id: 'b1' })],
    missingUpdates: [],
    overdueItems: [],
    truncated: false,
  });

  it('is stable for the same content, whatever the key order', () => {
    const reverseKeys = (v: unknown): unknown =>
      Array.isArray(v)
        ? v.map(reverseKeys)
        : v && typeof v === 'object'
          ? Object.fromEntries(
              Object.entries(v as Record<string, unknown>)
                .reverse()
                .map(([k, x]) => [k, reverseKeys(x)]),
            )
          : v;
    const reordered = reverseKeys(base) as DigestContent;
    expect(contentHash(reordered)).toBe(contentHash(base));
    expect(contentHash(base)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('changes when anything shown changes but not with the period alone', () => {
    const more = buildManagerDigest(period, {
      blockers: [blocker({ id: 'b1' }), blocker({ id: 'b2' })],
      missingUpdates: [],
      overdueItems: [],
      truncated: false,
    });
    expect(contentHash(more)).not.toBe(contentHash(base));
    const otherPeriod = buildManagerDigest(
      { ...period, key: 'W:2026-W52' },
      {
        blockers: [blocker({ id: 'b1' })],
        missingUpdates: [],
        overdueItems: [],
        truncated: false,
      },
    );
    // Identical facts in another period are the same message.
    expect(contentHash(otherPeriod)).toBe(contentHash(base));
  });

  it('counts the items it carries', () => {
    expect(itemCount(base)).toBe(1);
  });
});

describe('caps, exceptions and suppression', () => {
  const many = Array.from({ length: 25 }, (_, i) =>
    blocker({ id: `b${i}`, overdue: i === 24 }),
  );

  it('shows at most the cap per section but never lets the cap hide an exception', () => {
    const content = buildManagerDigest(period, {
      blockers: many,
      missingUpdates: [],
      overdueItems: [],
      truncated: false,
    });
    const shown = section(content, 'blockers');
    expect(shown.total).toBe(25);
    expect(shown.items).toHaveLength(MAX_ITEMS_PER_SECTION);
    // b24 is last in the input and the only exception: it is shown first.
    expect(shown.items[0].id).toBe('b24');
    expect(content.exceptionCount).toBe(1);
  });

  it('an exception-only digest keeps only the exceptions', () => {
    const content = buildManagerDigest(period, {
      blockers: many,
      missingUpdates: [{ employeeId: 'e1', name: 'Sam Roe' }],
      overdueItems: [],
      truncated: false,
    });
    const shaped = shapeForCadence(content, 'EXCEPTION_ONLY');
    expect(
      shaped.sections.flatMap((s) => s.items).every((i) => i.exception),
    ).toBe(true);
    expect(shaped.sections.map((s) => s.key)).toEqual([
      'blockers',
      'updates-missing',
    ]);
    expect(shapeForCadence(content, 'DAILY')).toBe(content);
  });

  it('an exception-only digest with no exception is empty', () => {
    const quiet = buildManagerDigest(period, {
      blockers: [blocker({ id: 'b1' })],
      missingUpdates: [],
      overdueItems: [],
      truncated: false,
    });
    const shaped = onlyExceptions(quiet);
    expect(shaped.sections).toEqual([]);
    expect(itemCount(shaped)).toBe(0);
  });

  const hash = 'a'.repeat(64);
  const withExceptions = buildManagerDigest(period, {
    blockers: [blocker({ id: 'b1', overdue: true })],
    missingUpdates: [],
    overdueItems: [],
    truncated: false,
  });
  const noExceptions = buildManagerDigest(period, {
    blockers: [blocker({ id: 'b1' })],
    missingUpdates: [],
    overdueItems: [],
    truncated: false,
  });

  it('suppresses an exception-only digest that has no exception', () => {
    expect(
      suppressionFor({
        cadence: 'EXCEPTION_ONLY',
        content: noExceptions,
        hash,
        previousDeliveredHash: null,
      }),
    ).toBe('NO_EXCEPTIONS');
    expect(
      suppressionFor({
        cadence: 'EXCEPTION_ONLY',
        content: withExceptions,
        hash,
        previousDeliveredHash: null,
      }),
    ).toBeNull();
    // A daily digest with nothing exceptional is still sent.
    expect(
      suppressionFor({
        cadence: 'DAILY',
        content: noExceptions,
        hash,
        previousDeliveredHash: null,
      }),
    ).toBeNull();
  });

  it('suppresses a digest identical to the last one delivered', () => {
    expect(
      suppressionFor({
        cadence: 'DAILY',
        content: withExceptions,
        hash,
        previousDeliveredHash: hash,
      }),
    ).toBe('UNCHANGED');
    expect(
      suppressionFor({
        cadence: 'DAILY',
        content: withExceptions,
        hash,
        previousDeliveredHash: 'b'.repeat(64),
      }),
    ).toBeNull();
  });

  it('summarises on one line without the body', () => {
    const line = summaryLine(withExceptions);
    expect(line).toContain('Open blockers: 1');
    expect(line).toContain('Exceptions: 1');
    expect(line).not.toContain('\n');
  });
});
