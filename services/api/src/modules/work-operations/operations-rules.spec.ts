import {
  LOW_OUTPUT_PERCENT,
  OPERATIONS_THRESHOLD_BOUNDS,
  THRESHOLDS,
  resolveThresholds,
  reviewEventKind,
  workZoneWindow,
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

describe('configurable thresholds (WP-18.S2 residual)', () => {
  it('defaults are exactly the thresholds the center shipped with', () => {
    expect(resolveThresholds({})).toEqual(THRESHOLDS);
    expect(THRESHOLDS.SUSTAINED_OVERTIME).toEqual({
      percentOfCapacityAtLeast: 10,
      daysAtLeast: 5,
    });
    expect(THRESHOLDS.MISSING_TIME).toEqual({
      percentOfCapacityAtLeast: 50,
      capacityMinutesAtLeast: 2_400,
    });
    expect(THRESHOLDS.OVER_ALLOCATION.loadPercentAtLeast).toBe(110);
    expect(THRESHOLDS.readings).toEqual({
      underAllocatedBelowPercent: 40,
      lowOutputBelowPercent: 50,
    });
  });

  it('a stricter tenant overtime percent silences what the default raises', () => {
    // 1 056 of 10 560 minutes is 10 %: a hit at the default, not at 11 %.
    const facts = {
      ...base,
      overtimeMinutes: 1_056,
      overtimeDays: 6,
      overtimePercentOfCapacity: 10,
    };
    expect(sustainedOvertime(facts)).not.toBeNull();
    const strict = resolveThresholds({ overtimePercent: 11 });
    expect(sustainedOvertime(facts, strict)).toBeNull();
    const fewerDays = resolveThresholds({ overtimeMinDays: 7 });
    expect(sustainedOvertime(facts, fewerDays)).toBeNull();
    expect(
      sustainedOvertime(facts, resolveThresholds({ overtimeMinDays: 6 })),
    ).not.toBeNull();
  });

  it('missing time honours its own percent and minimum capacity', () => {
    // 4 949 of 10 000 is 49 % (rounded): no hit at 50, a hit at 40.
    const facts = { ...base, capacityMinutes: 10_000, missingMinutes: 4_949 };
    expect(missingTime(facts)).toBeNull();
    expect(
      missingTime(facts, resolveThresholds({ missingTimePercent: 40 })),
    ).not.toBeNull();
    // 1 000 capacity is under the default 2 400 floor, over a 600 floor.
    const small = { ...base, capacityMinutes: 1_000, missingMinutes: 900 };
    expect(missingTime(small)).toBeNull();
    expect(
      missingTime(
        small,
        resolveThresholds({ missingTimeMinCapacityMinutes: 600 }),
      ),
    ).not.toBeNull();
  });

  it('over-allocation and the two readings move with their thresholds', () => {
    const facts = {
      openItems: 4,
      unestimatedItems: 0,
      committedMinutes: 10_500,
      netCapacityMinutes: 10_000,
      loadPercent: 105,
    };
    expect(overAllocation(facts)).toBeNull();
    expect(
      overAllocation(facts, resolveThresholds({ overAllocationPercent: 105 })),
    ).not.toBeNull();

    const reading = (over: Partial<ReadingFacts>): ReadingFacts => ({
      capacityMinutes: 10_560,
      utilizationPercent: 70,
      loadPercent: 45,
      openItems: 3,
      overdueWork: 0,
      openBlockersOnWork: emptyCauseCounts(),
      evidence: { state: 'OK' },
      ...over,
    });
    expect(readingsFor(reading({}))).toEqual([]);
    expect(
      readingsFor(
        reading({}),
        resolveThresholds({ underAllocationPercent: 50 }),
      ),
    ).toEqual(['UNDER_ALLOCATED']);
    expect(
      readingsFor(reading({ loadPercent: 80, utilizationPercent: 55 })),
    ).toEqual([]);
    expect(
      readingsFor(
        reading({ loadPercent: 80, utilizationPercent: 55 }),
        resolveThresholds({ lowOutputPercent: 60 }),
      ),
    ).toEqual(['LOW_RECOGNISED_OUTPUT']);
  });

  it('refuses a value outside its bounds or not a whole number, keeping the default', () => {
    const bad = resolveThresholds({
      overtimePercent: 0,
      overtimeMinDays: 32,
      missingTimePercent: 101,
      missingTimeMinCapacityMinutes: 59,
      overAllocationPercent: 99,
      underAllocationPercent: 100,
      lowOutputPercent: 1.5,
    });
    expect(bad).toEqual(THRESHOLDS);
    expect(resolveThresholds({ overtimePercent: '15' })).toEqual(THRESHOLDS);
    const edges = resolveThresholds({
      overtimePercent: OPERATIONS_THRESHOLD_BOUNDS.overtimePercent.max,
      overAllocationPercent:
        OPERATIONS_THRESHOLD_BOUNDS.overAllocationPercent.min,
    });
    expect(edges.SUSTAINED_OVERTIME.percentOfCapacityAtLeast).toBe(100);
    expect(edges.OVER_ALLOCATION.loadPercentAtLeast).toBe(100);
  });
});

describe('workZoneWindow (schedule-timezone bucketing)', () => {
  it('cuts days at the zone midnight, not UTC: Karachi 03:30 is already tomorrow', () => {
    // 2026-06-10T22:30Z is 03:30 on 06-11 in UTC+5, mid way through a 22:00-06:00 shift.
    const w = workZoneWindow(
      new Date('2026-06-10T22:30:00.000Z'),
      'Asia/Karachi',
      30,
      30,
    );
    expect(w.todayLabel).toBe('2026-06-11');
    expect(w.fromLabel).toBe('2026-05-13');
    // 05-13 00:00 PKT is 05-12 19:00 UTC; 06-12 00:00 PKT is 06-11 19:00 UTC.
    expect(w.from.toISOString()).toBe('2026-05-12T19:00:00.000Z');
    expect(w.to.toISOString()).toBe('2026-06-11T19:00:00.000Z');
    expect(w.allocationFrom.toISOString()).toBe('2026-06-10T19:00:00.000Z');
    expect(w.allocationTo.toISOString()).toBe('2026-07-10T19:00:00.000Z');
  });

  it('is 719 hours across the New York spring-forward, not 720', () => {
    // DST began 2026-03-08 02:00 local. Today is 03-09, so the window opens 02-08.
    const w = workZoneWindow(
      new Date('2026-03-09T12:00:00.000Z'),
      'America/New_York',
      30,
      30,
    );
    expect(w.fromLabel).toBe('2026-02-08');
    expect(w.from.toISOString()).toBe('2026-02-08T05:00:00.000Z'); // EST, UTC-5
    expect(w.to.toISOString()).toBe('2026-03-10T04:00:00.000Z'); // EDT, UTC-4
    expect((w.to.getTime() - w.from.getTime()) / 3_600_000).toBe(719);
  });

  it('is 721 hours across the fall-back and 720 in a plain month', () => {
    // DST ended 2026-11-01 02:00 local; today 11-02, window opens 10-04.
    const fall = workZoneWindow(
      new Date('2026-11-02T15:00:00.000Z'),
      'America/New_York',
      30,
      30,
    );
    expect(fall.fromLabel).toBe('2026-10-04');
    expect((fall.to.getTime() - fall.from.getTime()) / 3_600_000).toBe(721);
    const plain = workZoneWindow(
      new Date('2026-06-15T12:00:00.000Z'),
      'UTC',
      30,
      30,
    );
    expect((plain.to.getTime() - plain.from.getTime()) / 3_600_000).toBe(720);
  });
});

describe('reviewEventKind', () => {
  it('turns each outcome into one timeline event and ignores anything else', () => {
    expect(reviewEventKind('ACCEPTED')).toBe('REVIEW_ACCEPTED');
    expect(reviewEventKind('REWORK')).toBe('REVIEW_REWORK');
    expect(reviewEventKind('DEFECT')).toBe('REVIEW_DEFECT');
    expect(reviewEventKind(null)).toBeNull();
    expect(reviewEventKind('WAIVED')).toBeNull();
  });
});
