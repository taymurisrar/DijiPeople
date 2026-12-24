import {
  bucketsFor,
  bucketStart,
  buildTrends,
  causeClass,
  findRepeatBlockers,
  mean,
  median,
  type TrendRow,
} from './work-blocker-trends';

const at = (iso: string) => new Date(iso);

let seq = 0;
function row(over: Partial<TrendRow> & { raisedAt: Date }): TrendRow {
  seq += 1;
  return {
    id: `b${String(seq).padStart(3, '0')}`,
    workItemId: `w${seq}`,
    teamId: null,
    category: 'OTHER',
    cause: 'UNDETERMINED',
    status: 'OPEN',
    resolvedAt: null,
    escalationLevel: 0,
    ...over,
  };
}

describe('causeClass', () => {
  it('maps every cause and keeps UNDETERMINED apart', () => {
    expect(causeClass('WORKER_CONTROLLABLE')).toBe('CONTROLLABLE_BY_WORKERS');
    expect(causeClass('TEAM_CONTROLLABLE')).toBe('CONTROLLABLE_BY_WORKERS');
    expect(causeClass('MANAGEMENT')).toBe('EXTERNAL_OR_MANAGEMENT');
    expect(causeClass('EXTERNAL')).toBe('EXTERNAL_OR_MANAGEMENT');
    expect(causeClass('UNDETERMINED')).toBe('UNDETERMINED');
    // Never guessed into a class.
    expect(causeClass('SOMETHING_NEW')).toBe('UNDETERMINED');
  });
});

describe('median and mean', () => {
  it('handles empty, odd and even sets', () => {
    expect(median([])).toBeNull();
    expect(mean([])).toBeNull();
    expect(median([5])).toBe(5);
    expect(median([30, 10, 20])).toBe(20);
    expect(median([10, 20, 30, 41])).toBe(25);
    expect(median([10, 21])).toBe(15.5);
    expect(mean([10, 20, 31])).toBe(20.3);
  });
});

describe('bucket boundaries', () => {
  it('weeks start on Monday in UTC', () => {
    // 2026-12-13 is a Sunday: its week began Monday 2026-12-07.
    expect(bucketStart(at('2026-12-13T23:59:00Z'), 'WEEK').toISOString()).toBe(
      '2026-12-07T00:00:00.000Z',
    );
    expect(bucketStart(at('2026-12-14T00:00:00Z'), 'WEEK').toISOString()).toBe(
      '2026-12-14T00:00:00.000Z',
    );
  });

  it('weeks follow the reporting offset, not UTC', () => {
    // Sunday 23:00 UTC is already Monday 04:00 at +05:00.
    expect(
      bucketStart(at('2026-12-13T23:00:00Z'), 'WEEK', 300).toISOString(),
    ).toBe('2026-12-13T19:00:00.000Z');
    // The same instant at UTC-05:00 is Sunday 18:00: still the week of the 7th.
    expect(
      bucketStart(at('2026-12-13T23:00:00Z'), 'WEEK', -300).toISOString(),
    ).toBe('2026-12-07T05:00:00.000Z');
  });

  it('months span year ends and short months', () => {
    const spans = bucketsFor(
      at('2026-12-15T00:00:00Z'),
      at('2027-03-02T00:00:00Z'),
      'MONTH',
    );
    expect(spans.map((s) => s.start.toISOString())).toEqual([
      '2026-12-01T00:00:00.000Z',
      '2027-01-01T00:00:00.000Z',
      '2027-02-01T00:00:00.000Z',
      '2027-03-01T00:00:00.000Z',
    ]);
    expect(spans[2].end.toISOString()).toBe('2027-03-01T00:00:00.000Z');
    expect(spans[0].partial).toBe(true);
    expect(spans[1].partial).toBe(false);
    expect(spans[3].partial).toBe(true);
  });

  it('buckets partition the period with no gap and no overlap', () => {
    const spans = bucketsFor(
      at('2026-12-02T10:00:00Z'),
      at('2027-01-20T10:00:00Z'),
      'WEEK',
      -480,
    );
    for (let i = 1; i < spans.length; i += 1) {
      expect(spans[i].start.getTime()).toBe(spans[i - 1].end.getTime());
    }
  });
});

describe('repeat blockers', () => {
  it('flags the same work item within 30 days, then the same category on one team', () => {
    const a = row({
      raisedAt: at('2026-12-01T09:00:00Z'),
      workItemId: 'w-same',
    });
    const b = row({
      raisedAt: at('2026-12-20T09:00:00Z'),
      workItemId: 'w-same',
    });
    const c = row({
      raisedAt: at('2026-12-21T09:00:00Z'),
      teamId: 't1',
      category: 'MATERIAL_OR_STOCK',
    });
    const d = row({
      raisedAt: at('2026-12-30T09:00:00Z'),
      teamId: 't1',
      category: 'MATERIAL_OR_STOCK',
    });
    const other = row({
      raisedAt: at('2026-12-31T09:00:00Z'),
      teamId: 't1',
      category: 'OTHER',
    });
    const found = findRepeatBlockers([a, b, c, d, other]);
    expect(found.get(b.id)).toEqual({
      reason: 'SAME_WORK_ITEM',
      previousId: a.id,
    });
    expect(found.get(d.id)).toEqual({
      reason: 'SAME_CATEGORY_SAME_TEAM',
      previousId: c.id,
    });
    expect(found.has(a.id)).toBe(false);
    expect(found.has(c.id)).toBe(false);
    expect(found.has(other.id)).toBe(false);
  });

  it('31 days apart is not a repeat, and a cancelled blocker does not count', () => {
    const first = row({
      raisedAt: at('2026-11-01T00:00:00Z'),
      workItemId: 'w-x',
    });
    const late = row({
      raisedAt: at('2026-12-02T00:00:01Z'),
      workItemId: 'w-x',
    });
    expect(findRepeatBlockers([first, late]).size).toBe(0);
    const cancelled = row({
      raisedAt: at('2026-12-01T00:00:00Z'),
      workItemId: 'w-y',
      status: 'CANCELLED',
    });
    const next = row({
      raisedAt: at('2026-12-05T00:00:00Z'),
      workItemId: 'w-y',
    });
    expect(findRepeatBlockers([cancelled, next]).size).toBe(0);
  });

  it('a team-less blocker never matches on team', () => {
    const a = row({ raisedAt: at('2026-12-01T00:00:00Z'), category: 'OTHER' });
    const b = row({ raisedAt: at('2026-12-02T00:00:00Z'), category: 'OTHER' });
    expect(findRepeatBlockers([a, b]).size).toBe(0);
  });
});

describe('buildTrends', () => {
  const from = at('2026-12-07T00:00:00Z'); // Monday
  const to = at('2026-12-21T00:00:00Z');
  const now = at('2026-12-22T00:00:00Z');

  const fixture = () => [
    // Week 1: resolved after 60 minutes, a reviewer called it external.
    row({
      raisedAt: at('2026-12-08T10:00:00Z'),
      resolvedAt: at('2026-12-08T11:00:00Z'),
      status: 'RESOLVED',
      cause: 'EXTERNAL',
      category: 'EQUIPMENT_OR_SYSTEM_DOWNTIME',
    }),
    // Week 1: resolved after 180 minutes, UNDETERMINED, escalated twice.
    row({
      raisedAt: at('2026-12-09T09:00:00Z'),
      resolvedAt: at('2026-12-09T12:00:00Z'),
      status: 'RESOLVED',
      cause: 'UNDETERMINED',
      escalationLevel: 2,
    }),
    // Raised in week 1, resolved in week 2: 20 hours from Fri 22:00 to Sat 18:00.
    row({
      raisedAt: at('2026-12-11T22:00:00Z'),
      resolvedAt: at('2026-12-14T08:00:00Z'),
      status: 'RESOLVED',
      cause: 'WORKER_CONTROLLABLE',
    }),
    // Week 2, still open at `now`.
    row({
      raisedAt: at('2026-12-15T00:00:00Z'),
      cause: 'MANAGEMENT',
      category: 'WAITING_ON_APPROVAL',
    }),
    // Cancelled: reported apart, never in a cause or in time.
    row({
      raisedAt: at('2026-12-16T00:00:00Z'),
      status: 'CANCELLED',
      cause: 'EXTERNAL',
    }),
    // Before the period: only its open time and repeat history matter.
    row({
      raisedAt: at('2026-12-01T00:00:00Z'),
      resolvedAt: at('2026-12-07T01:00:00Z'),
      status: 'RESOLVED',
      cause: 'TEAM_CONTROLLABLE',
    }),
  ];

  const built = () =>
    buildTrends({ rows: fixture(), from, to, bucket: 'WEEK', now });

  it('counts the cohort raised in the period, by hand', () => {
    const { totals } = built();
    expect(totals.raised).toBe(4); // cancelled and pre-period excluded
    expect(totals.cancelled).toBe(1);
    expect(totals.open).toBe(1);
    // Resolved inside the period, whenever they were raised: the three above plus
    // the one raised on the 1st that was resolved at 01:00 on the 7th.
    expect(totals.resolved).toBe(4);
    expect(totals.escalated).toBe(1);
    expect(totals.escalationLevels).toBe(2);
  });

  it('mean and median resolution minutes match the hand calculation', () => {
    const { totals } = built();
    // 60, 180, 3480 (Fri 22:00 -> Mon 08:00 = 58h) and 8700 (1st 00:00 -> 7th 01:00).
    const minutes = [
      60,
      180,
      (at('2026-12-14T08:00:00Z').getTime() -
        at('2026-12-11T22:00:00Z').getTime()) /
        60_000,
      (at('2026-12-07T01:00:00Z').getTime() -
        at('2026-12-01T00:00:00Z').getTime()) /
        60_000,
    ];
    expect(totals.meanResolutionMinutes).toBe(
      Math.round((minutes.reduce((a, b) => a + b, 0) / 4) * 10) / 10,
    );
    expect(totals.medianResolutionMinutes).toBe(
      median(minutes.sort((a, b) => a - b)),
    );
    expect(minutes[2]).toBe(3480);
  });

  it('keeps UNDETERMINED as its own bucket and never reallocates it', () => {
    const { totals } = built();
    const cause = Object.fromEntries(totals.byCause.map((c) => [c.key, c]));
    expect(cause.UNDETERMINED.count).toBe(1);
    expect(cause.EXTERNAL.count).toBe(1); // the cancelled EXTERNAL one is not here
    expect(cause.WORKER_CONTROLLABLE.count).toBe(1);
    expect(cause.MANAGEMENT.count).toBe(1);
    expect(cause.TEAM_CONTROLLABLE.count).toBe(0);
    const cls = Object.fromEntries(totals.byCauseClass.map((c) => [c.key, c]));
    expect(cls.UNDETERMINED.count).toBe(1);
    expect(cls.CONTROLLABLE_BY_WORKERS.count).toBe(1);
    expect(cls.EXTERNAL_OR_MANAGEMENT.count).toBe(2);
    // The classes partition the cohort.
    expect(totals.byCauseClass.reduce((n, c) => n + c.count, 0)).toBe(
      totals.raised,
    );
  });

  it('blocked minutes are per-blocker intervals clipped to the period, open ones to now', () => {
    const { totals } = built();
    const minutes =
      60 + // 08 10:00-11:00
      180 + // 09 09:00-12:00
      3480 + // 11 22:00 -> 14 08:00
      6 * 24 * 60 + // open 15 00:00, clipped to the period end 21 00:00, not to now
      60; // raised before the period: only 07 00:00-01:00 falls inside it
    expect(totals.blockedMinutes).toBe(minutes);
    expect(minutes).toBe(12_420);
    // The cancelled one adds nothing.
  });

  it('buckets partition the cohort counts', () => {
    const b = built();
    expect(b.buckets).toHaveLength(2);
    expect(b.buckets.reduce((n, x) => n + x.raised, 0)).toBe(b.totals.raised);
    expect(b.buckets.reduce((n, x) => n + x.resolved, 0)).toBe(
      b.totals.resolved,
    );
    expect(b.buckets.reduce((n, x) => n + x.cancelled, 0)).toBe(
      b.totals.cancelled,
    );
    expect(b.buckets[0].raised).toBe(3);
    expect(b.buckets[1].raised).toBe(1);
    expect(b.buckets[0].partial).toBe(false);
  });

  it('drops no minute at a bucket edge', () => {
    const b = built();
    expect(b.buckets.reduce((n, x) => n + x.blockedMinutes, 0)).toBe(
      b.totals.blockedMinutes,
    );
  });

  it('reports repeats with drill ids over the period only', () => {
    const rows = [
      row({
        raisedAt: at('2026-11-20T00:00:00Z'),
        workItemId: 'w-r',
        status: 'RESOLVED',
        resolvedAt: at('2026-11-20T01:00:00Z'),
      }),
      row({ raisedAt: at('2026-12-08T00:00:00Z'), workItemId: 'w-r' }),
      row({ raisedAt: at('2026-12-09T00:00:00Z'), workItemId: 'w-r' }),
    ];
    const r = buildTrends({ rows, from, to, bucket: 'WEEK', now }).repeat;
    expect(r.count).toBe(2);
    expect(r.sameWorkItem).toBe(2);
    expect(r.sameCategorySameTeam).toBe(0);
    expect(r.ids).toEqual([rows[1].id, rows[2].id]);
  });

  it('reports an empty period without inventing figures', () => {
    const b = buildTrends({ rows: [], from, to, bucket: 'MONTH', now });
    expect(b.totals.raised).toBe(0);
    expect(b.totals.meanResolutionMinutes).toBeNull();
    expect(b.totals.medianResolutionMinutes).toBeNull();
    expect(b.totals.byCause).toHaveLength(5);
  });
});
