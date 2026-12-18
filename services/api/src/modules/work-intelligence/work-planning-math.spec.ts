import {
  computeBillable,
  computeOvertime,
  dayCovering,
  focusFactorOf,
  forecastDelivery,
  hoursBudget,
  moneyBudget,
  parseSkills,
  skillCoverage,
} from './work-planning-math';

/*
 * DP-MASTER WP-15.S2. Every expected figure below is calculated by hand in the
 * comment above it, not read back from the code under test.
 */
describe('computeOvertime', () => {
  // A shift worker, Mon-Fri 8h (480). Week of 2026-03-02 (Mon) .. 2026-03-08 (Sun).
  const netByDay = {
    '2026-03-02': 480,
    '2026-03-03': 480,
    '2026-03-04': 480,
    '2026-03-05': 480,
    '2026-03-06': 480,
  };

  it('judges each day on its own: a short Wednesday does not pay for a long Monday', () => {
    // Mon 600-480=120 beyond. Tue 480-480=0. Wed 300 < 480 -> 0 (no credit carried).
    // Sat 120 on a day the schedule does not work -> 120 off-schedule.
    // Total 240 over 2 days; 240 / 2400 net capacity = 10%.
    const result = computeOvertime({
      recognisedByDay: {
        '2026-03-02': 600,
        '2026-03-03': 480,
        '2026-03-04': 300,
        '2026-03-07': 120,
      },
      netByDay,
      netCapacityMinutes: 2400,
    });
    expect(result.overtimeMinutes).toBe(240);
    expect(result.overtimeDays).toBe(2);
    expect(result.overtimePercentOfCapacity).toBe(10);
    expect(result.unavailableReason).toBeNull();
    expect(result.byDay['2026-03-02']).toEqual({
      recognisedMinutes: 600,
      capacityMinutes: 480,
      overtimeMinutes: 120,
      kind: 'BEYOND_SCHEDULE',
    });
    expect(result.byDay['2026-03-07'].kind).toBe('OFF_SCHEDULE');
    expect(result.byDay['2026-03-04']).toBeUndefined();
  });

  it('treats work on a holiday or leave day (net capacity 0) as wholly overtime', () => {
    // Thursday is a holiday: net 0, recognised 180 -> 180 overtime, off-schedule.
    const result = computeOvertime({
      recognisedByDay: { '2026-03-05': 180 },
      netByDay: { ...netByDay, '2026-03-05': 0 },
      netCapacityMinutes: 1920,
    });
    expect(result.overtimeMinutes).toBe(180);
    expect(result.byDay['2026-03-05'].kind).toBe('OFF_SCHEDULE');
    // 180 / 1920 = 9.375 -> 9.
    expect(result.overtimePercentOfCapacity).toBe(9);
  });

  it('reports no percentage, with a reason, when there is no capacity at all', () => {
    const result = computeOvertime({
      recognisedByDay: { '2026-03-07': 90 },
      netByDay: {},
      netCapacityMinutes: 0,
    });
    expect(result.overtimeMinutes).toBe(90);
    expect(result.overtimePercentOfCapacity).toBeNull();
    expect(result.unavailableReason).toBe('UNAVAILABLE_NO_CAPACITY');
  });

  it('reports zero overtime, not unavailable, when capacity exists and none was exceeded', () => {
    const result = computeOvertime({
      recognisedByDay: { '2026-03-02': 480 },
      netByDay,
      netCapacityMinutes: 2400,
    });
    expect(result.overtimeMinutes).toBe(0);
    expect(result.overtimePercentOfCapacity).toBe(0);
    expect(result.byDay).toEqual({});
  });
});

describe('computeBillable', () => {
  const rows = [
    { kind: 'TIMESHEET', billable: true, countedMinutes: 360, projectId: 'P1' },
    {
      kind: 'TIMESHEET',
      billable: false,
      countedMinutes: 120,
      projectId: 'P1',
    },
    {
      kind: 'CONTRIBUTION',
      billable: false,
      countedMinutes: 60,
      projectId: 'P2',
    },
    // Fully overlapped: contributes nothing.
    { kind: 'TIMESHEET', billable: true, countedMinutes: 0, projectId: 'P1' },
  ] as const;

  it('splits recognised time into billable, non-billable and unclassified', () => {
    // 360 + 120 + 60 = 540 recognised; 360 / 540 = 66.67 -> 67.
    const result = computeBillable([...rows]);
    expect(result).toMatchObject({
      billableMinutes: 360,
      nonBillableMinutes: 120,
      unclassifiedMinutes: 60,
      billablePercent: 67,
      unavailableReason: null,
    });
  });

  it('never calls a verified contribution billable or non-billable', () => {
    const result = computeBillable([
      {
        kind: 'CONTRIBUTION',
        billable: true,
        countedMinutes: 100,
        projectId: null,
      },
    ]);
    expect(result.billableMinutes).toBe(0);
    expect(result.nonBillableMinutes).toBe(0);
    expect(result.unclassifiedMinutes).toBe(100);
    expect(result.billablePercent).toBe(0);
  });

  it('can be restricted to one project', () => {
    // P1 only: 360 billable + 120 non-billable = 480; 360/480 = 75%.
    const result = computeBillable([...rows], 'P1');
    expect(result.billablePercent).toBe(75);
    expect(result.unclassifiedMinutes).toBe(0);
  });

  it('has no percentage when nothing was recognised', () => {
    const result = computeBillable([]);
    expect(result.billablePercent).toBeNull();
    expect(result.unavailableReason).toBe('UNAVAILABLE_NO_RECOGNISED_TIME');
  });
});

describe('hoursBudget', () => {
  // 40 hours = 2400 minutes.
  it('is WITHIN below 80%', () => {
    // 1800/2400 = 75%; remaining 600.
    expect(hoursBudget(40, 1800)).toEqual({
      available: true,
      budgetMinutes: 2400,
      consumedMinutes: 1800,
      remainingMinutes: 600,
      overrunMinutes: 0,
      burnPercent: 75,
      status: 'WITHIN',
    });
  });
  it('is AT_RISK from 80% up to and including the whole budget', () => {
    expect(hoursBudget(40, 1920)).toMatchObject({
      burnPercent: 80,
      status: 'AT_RISK',
    });
    expect(hoursBudget(40, 2400)).toMatchObject({
      burnPercent: 100,
      status: 'AT_RISK',
      remainingMinutes: 0,
    });
  });
  it('is EXCEEDED past the budget and reports the overrun', () => {
    // 2460 - 2400 = 60 over; 2460/2400 = 102.5 -> 103.
    expect(hoursBudget(40, 2460)).toMatchObject({
      status: 'EXCEEDED',
      overrunMinutes: 60,
      remainingMinutes: -60,
      burnPercent: 103,
    });
  });
  it('is unavailable, not zero, when no budget is set', () => {
    for (const none of [null, 0, -5, Number.NaN]) {
      expect(hoursBudget(none, 500)).toEqual({
        available: false,
        reason: 'UNAVAILABLE_NO_BUDGET',
      });
    }
  });
});

describe('moneyBudget', () => {
  it('compares cost with the budget in the budget currency', () => {
    // 800.00 / 1000.00 = 80% -> AT_RISK; remaining 200.00.
    expect(
      moneyBudget('1000', 'USD', [{ currency: 'USD', amount: '800.00' }], 0),
    ).toEqual({
      available: true,
      currency: 'USD',
      budget: '1000.00',
      cost: '800.00',
      remaining: '200.00',
      burnPercent: 80,
      status: 'AT_RISK',
      costIsFloor: false,
    });
  });
  it('marks cost a floor when some minutes had no rate', () => {
    const r = moneyBudget(
      '1000',
      'USD',
      [{ currency: 'USD', amount: '100.00' }],
      120,
    );
    expect(r).toMatchObject({
      available: true,
      costIsFloor: true,
      status: 'WITHIN',
    });
  });
  it('is EXCEEDED when cost passes the budget', () => {
    // 1250.50 / 1000 = 125.05 -> 125; remaining -250.50.
    expect(
      moneyBudget('1000', 'USD', [{ currency: 'USD', amount: '1250.50' }], 0),
    ).toMatchObject({
      status: 'EXCEEDED',
      burnPercent: 125,
      remaining: '-250.50',
    });
  });
  it('never mixes currencies', () => {
    expect(
      moneyBudget('1000', 'USD', [{ currency: 'EUR', amount: '10.00' }], 0),
    ).toEqual({ available: false, reason: 'UNAVAILABLE_CURRENCY_MISMATCH' });
    expect(
      moneyBudget(
        '1000',
        'USD',
        [
          { currency: 'USD', amount: '10.00' },
          { currency: 'EUR', amount: '10.00' },
        ],
        0,
      ),
    ).toEqual({ available: false, reason: 'UNAVAILABLE_CURRENCY_MISMATCH' });
  });
  it('is unavailable without a budget or a budget currency', () => {
    expect(moneyBudget(null, 'USD', [], 0)).toEqual({
      available: false,
      reason: 'UNAVAILABLE_NO_BUDGET',
    });
    expect(moneyBudget('0', 'USD', [], 0)).toEqual({
      available: false,
      reason: 'UNAVAILABLE_NO_BUDGET',
    });
    expect(moneyBudget('500', null, [], 0)).toEqual({
      available: false,
      reason: 'UNAVAILABLE_NO_BUDGET_CURRENCY',
    });
  });
});

describe('skills', () => {
  it('splits, lowercases and de-duplicates free text', () => {
    expect(parseSkills(' React; Node.js, react / SQL\nsql ')).toEqual([
      'react',
      'node.js',
      'sql',
    ]);
    expect(parseSkills(null)).toEqual([]);
    expect(parseSkills(' , ; ')).toEqual([]);
  });

  it('counts qualified people and their net capacity, and names the gaps', () => {
    // react: A (2400) + B (1200) = 3600 over 2 people; sql: A only 2400; go: nobody.
    const result = skillCoverage(
      ['react', 'sql', 'go'],
      [
        {
          id: 'A',
          skills: ['react', 'sql'],
          verifiedSkills: ['react'],
          netMinutes: 2400,
        },
        { id: 'B', skills: ['react'], netMinutes: 1200 },
      ],
    );
    expect(result).toEqual({
      available: true,
      skills: [
        {
          skill: 'react',
          qualifiedPeople: 2,
          verifiedPeople: 1,
          netMinutes: 3600,
        },
        {
          skill: 'sql',
          qualifiedPeople: 1,
          verifiedPeople: 0,
          netMinutes: 2400,
        },
        { skill: 'go', qualifiedPeople: 0, verifiedPeople: 0, netMinutes: 0 },
      ],
      gaps: ['go'],
    });
  });

  it('is unavailable, not a gap, when nobody has any skill recorded', () => {
    // Unknown skills must not read as "nobody is qualified".
    expect(
      skillCoverage(
        ['react'],
        [
          { id: 'A', skills: [], netMinutes: 2400 },
          { id: 'B', skills: [], netMinutes: 1200 },
        ],
      ),
    ).toEqual({ available: false, reason: 'UNAVAILABLE_NO_SKILL_RECORDS' });
  });

  it('is unavailable without requirements or people', () => {
    expect(
      skillCoverage([], [{ id: 'A', skills: ['x'], netMinutes: 1 }]),
    ).toEqual({
      available: false,
      reason: 'UNAVAILABLE_NO_REQUIRED_SKILLS',
    });
    expect(skillCoverage(['x'], [])).toEqual({
      available: false,
      reason: 'UNAVAILABLE_NO_PEOPLE',
    });
  });
});

describe('delivery forecast', () => {
  const days = (n: number, minutes = 480) =>
    Object.fromEntries(
      Array.from({ length: n }, (_, i) => [`2026-04-0${i + 1}`, minutes]),
    );

  it('finds the first day cumulative capacity covers the remaining work', () => {
    // 480 < 600 <= 960: the second day. At factor 0.5: 240, 480, 720 -> third day.
    expect(dayCovering(days(3), 600, 1)).toBe('2026-04-02');
    expect(dayCovering(days(3), 600, 0.5)).toBe('2026-04-03');
    expect(dayCovering(days(3), 5000, 1)).toBeNull();
    expect(dayCovering(days(3), 0, 1)).toBeNull();
  });

  it('is the date the LAST person finishes, as a range with a stated assumption', () => {
    // A: 600 min over 480/day -> earliest d2; at 0.5 -> d3.
    // B: 400 min -> earliest d1; at 0.8: 384 < 400, 768 -> d2.
    // Project: earliest max(d2,d1)=d2; likely max(d3,d2)=d3.
    const result = forecastDelivery([
      { id: 'A', remainingMinutes: 600, netByDay: days(3), focusFactor: 0.5 },
      { id: 'B', remainingMinutes: 400, netByDay: days(3), focusFactor: 0.8 },
    ]);
    expect(result).toEqual({
      available: true,
      earliestDate: '2026-04-02',
      likelyDate: '2026-04-03',
      likelyUnavailableReason: null,
      remainingMinutes: 1000,
    });
  });

  it('gives no likely date when any person has no history to learn a pace from', () => {
    const result = forecastDelivery([
      { id: 'A', remainingMinutes: 600, netByDay: days(3), focusFactor: null },
    ]);
    expect(result).toMatchObject({
      available: true,
      earliestDate: '2026-04-02',
      likelyDate: null,
      likelyUnavailableReason: 'UNAVAILABLE_NO_HISTORY',
    });
  });

  it('is unavailable when nothing is estimated', () => {
    expect(
      forecastDelivery([
        { id: 'A', remainingMinutes: 0, netByDay: days(3), focusFactor: 1 },
      ]),
    ).toEqual({ available: false, reason: 'UNAVAILABLE_NO_ESTIMATES' });
    expect(forecastDelivery([])).toEqual({
      available: false,
      reason: 'UNAVAILABLE_NO_ESTIMATES',
    });
  });

  it("is unavailable, not the other people's date, when one person cannot finish in the horizon", () => {
    expect(
      forecastDelivery([
        { id: 'A', remainingMinutes: 100, netByDay: days(3), focusFactor: 1 },
        { id: 'B', remainingMinutes: 9999, netByDay: days(3), focusFactor: 1 },
      ]),
    ).toEqual({
      available: false,
      reason: 'UNAVAILABLE_NO_CAPACITY_IN_HORIZON',
    });
  });

  it('learns a focus factor from recognised over net capacity, capped at one', () => {
    // 1200 / 1920 = 0.625.
    expect(focusFactorOf(1200, 1920)).toBe(0.625);
    expect(focusFactorOf(3000, 1920)).toBe(1);
    expect(focusFactorOf(0, 1920)).toBeNull();
    expect(focusFactorOf(100, 0)).toBeNull();
  });
});
