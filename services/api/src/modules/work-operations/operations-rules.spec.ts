import {
  LOW_OUTPUT_PERCENT,
  MISSING_TIME_MIN_CAPACITY_MINUTES,
  OVERTIME_ALERT_MIN_DAYS,
  OVERTIME_ALERT_PERCENT,
  OVER_ALLOCATION_ALERT_PERCENT,
  UNDER_ALLOCATION_PERCENT,
  addCause,
  emptyCauseCounts,
  missingTime,
  orderTimeline,
  overAllocation,
  readingsFor,
  sustainedOvertime,
  type ReadingFacts,
  type TimelineEvent,
} from './operations-rules';

/*
 * Hand-calculated fixtures. One standard day is 480 minutes, so a 22-day month of
 * net capacity is 10 560 minutes and 10 % of it is 1 056.
 */
const base = {
  capacityMinutes: 10_560,
  recognisedMinutes: 9_000,
  missingMinutes: 1_000,
  overtimeMinutes: 0,
  overtimeDays: 0,
  overtimePercentOfCapacity: 0 as number | null,
};

describe('sustainedOvertime', () => {
  it('fires at exactly the percent and day thresholds', () => {
    const hit = sustainedOvertime({
      ...base,
      overtimeMinutes: 1_056,
      overtimeDays: OVERTIME_ALERT_MIN_DAYS,
      overtimePercentOfCapacity: OVERTIME_ALERT_PERCENT,
    });
    expect(hit?.rule).toBe('SUSTAINED_OVERTIME');
    expect(hit?.evidence).toEqual({
      overtimeMinutes: 1_056,
      overtimeDays: 5,
      overtimePercentOfCapacity: 10,
      capacityMinutes: 10_560,
    });
  });

  it('does not fire one day short or one percent short', () => {
    expect(
      sustainedOvertime({
        ...base,
        overtimeDays: 4,
        overtimePercentOfCapacity: 40,
      }),
    ).toBeNull();
    expect(
      sustainedOvertime({
        ...base,
        overtimeDays: 9,
        overtimePercentOfCapacity: 9,
      }),
    ).toBeNull();
  });

  it('is not raised without a denominator', () => {
    expect(
      sustainedOvertime({
        ...base,
        capacityMinutes: 0,
        overtimeDays: 9,
        overtimePercentOfCapacity: null,
      }),
    ).toBeNull();
  });
});

describe('missingTime', () => {
  it('fires when half the capacity has no evidence behind it', () => {
    const hit = missingTime({
      ...base,
      capacityMinutes: 10_000,
      missingMinutes: 5_000,
    });
    expect(hit?.evidence.missingPercentOfCapacity).toBe(50);
    expect(hit?.explanation).toMatch(/not proof of idleness/);
  });

  it('does not fire on a short stretch of capacity', () => {
    expect(
      missingTime({
        ...base,
        capacityMinutes: MISSING_TIME_MIN_CAPACITY_MINUTES - 1,
        missingMinutes: MISSING_TIME_MIN_CAPACITY_MINUTES - 1,
      }),
    ).toBeNull();
  });

  it('does not fire just under the percent', () => {
    expect(
      missingTime({ ...base, capacityMinutes: 10_000, missingMinutes: 4_949 }),
    ).toBeNull();
  });
});

describe('overAllocation', () => {
  const facts = {
    openItems: 4,
    unestimatedItems: 1,
    committedMinutes: 6_600,
    netCapacityMinutes: 6_000,
    loadPercent: 110,
  };

  it('fires at the threshold and carries its evidence', () => {
    expect(OVER_ALLOCATION_ALERT_PERCENT).toBe(110);
    expect(overAllocation(facts)?.evidence).toEqual({
      committedMinutes: 6_600,
      netCapacityMinutes: 6_000,
      loadPercent: 110,
      openItems: 4,
      unestimatedItems: 1,
    });
  });

  it('does not fire below it, or with no capacity to compare', () => {
    expect(overAllocation({ ...facts, loadPercent: 109 })).toBeNull();
    expect(
      overAllocation({ ...facts, loadPercent: null, netCapacityMinutes: 0 }),
    ).toBeNull();
  });
});

describe('readingsFor', () => {
  const facts = (over: Partial<ReadingFacts> = {}): ReadingFacts => ({
    capacityMinutes: 10_000,
    utilizationPercent: 80,
    loadPercent: 90,
    openItems: 3,
    overdueWork: 0,
    openBlockersOnWork: emptyCauseCounts(),
    evidence: { state: 'OK' },
    ...over,
  });

  it('reads a light plate as under-allocated and nothing else', () => {
    expect(UNDER_ALLOCATION_PERCENT).toBe(40);
    expect(
      readingsFor(facts({ loadPercent: 39, utilizationPercent: 20 })),
    ).toEqual(['UNDER_ALLOCATED']);
  });

  it('reads nobody with no open work and scheduled time as under-allocated', () => {
    expect(readingsFor(facts({ openItems: 0, loadPercent: null }))).toContain(
      'UNDER_ALLOCATED',
    );
  });

  it('reads low recognised output only when work is assigned and nothing explains it', () => {
    expect(LOW_OUTPUT_PERCENT).toBe(50);
    expect(readingsFor(facts({ utilizationPercent: 49 }))).toEqual([
      'LOW_RECOGNISED_OUTPUT',
    ]);
    expect(readingsFor(facts({ utilizationPercent: 50 }))).toEqual([]);
  });

  it('keeps an external blocker apart from low output', () => {
    const counts = emptyCauseCounts();
    addCause(counts, 'EXTERNAL');
    const out = readingsFor(
      facts({
        utilizationPercent: 10,
        overdueWork: 2,
        openBlockersOnWork: counts,
      }),
    );
    expect(out).toEqual(['EXTERNALLY_BLOCKED']);
    expect(out).not.toContain('LOW_RECOGNISED_OUTPUT');
  });

  it('never assumes a cause nobody judged', () => {
    const counts = emptyCauseCounts();
    addCause(counts, 'UNDETERMINED');
    const out = readingsFor(
      facts({ utilizationPercent: 10, openBlockersOnWork: counts }),
    );
    expect(out).toEqual(['BLOCKER_CAUSE_NOT_JUDGED']);
  });

  it('a worker-controllable blocker is counted but never turns into a reading about the person', () => {
    const counts = emptyCauseCounts();
    addCause(counts, 'WORKER_CONTROLLABLE');
    expect(readingsFor(facts({ openBlockersOnWork: counts }))).toEqual([]);
  });

  it('withholds low output when the evidence is old or partial', () => {
    const out = readingsFor(
      facts({ utilizationPercent: 5, evidence: { state: 'STALE' } }),
    );
    expect(out).toEqual(['EVIDENCE_MISSING']);
  });

  it('says nothing about a person with no capacity', () => {
    expect(
      readingsFor(
        facts({ capacityMinutes: 0, utilizationPercent: null, openItems: 0 }),
      ),
    ).toEqual([]);
  });
});

describe('addCause', () => {
  it('counts each judged cause apart and files the unknown as undetermined', () => {
    const c = emptyCauseCounts();
    for (const cause of [
      'WORKER_CONTROLLABLE',
      'TEAM_CONTROLLABLE',
      'MANAGEMENT',
      'EXTERNAL',
      'EXTERNAL',
      'UNDETERMINED',
      'SOMETHING_NEW',
    ]) {
      addCause(c, cause);
    }
    expect(c).toEqual({
      workerControllable: 1,
      teamControllable: 1,
      management: 1,
      external: 2,
      undetermined: 2,
    });
  });
});

describe('orderTimeline', () => {
  const ev = (key: string, at: string): TimelineEvent => ({
    key,
    kind: 'WORK_ASSIGNED',
    at,
    workItemId: null,
    title: null,
    blockerId: null,
  });

  it('is newest first and stable on ties', () => {
    const out = orderTimeline([
      ev('b', '2026-01-02T00:00:00.000Z'),
      ev('a', '2026-01-02T00:00:00.000Z'),
      ev('c', '2026-01-03T00:00:00.000Z'),
      ev('d', '2026-01-01T00:00:00.000Z'),
    ]);
    expect(out.map((e) => e.key)).toEqual(['c', 'a', 'b', 'd']);
  });
});
